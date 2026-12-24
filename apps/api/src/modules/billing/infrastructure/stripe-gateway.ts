import type { CardFunding } from '@openglazier/contracts';
import Stripe from 'stripe';
import { AppError, ExternalServiceError } from '../../../shared/errors.js';
import {
  BadSignatureError,
  CardDeclinedError,
  type CardPreview,
  type ChargeResult,
  type GatewayEvent,
  type GatewayPayment,
  type PaymentGateway,
} from '../domain/payment-gateway.js';

/** Stripe's surcharge fields are a public preview (plan Research). TODO(real-data): confirm the name in test mode (Task 11 Step 0). */
export const SURCHARGE_API_VERSION = '2026-03-25.preview';
const TOLERANCE_S = 300;

/** A declined card keeps Stripe's customer-facing message; anything else is Stripe being down or refusing us. */
function fromStripe(err: unknown): Error {
  if (err instanceof AppError || !(err instanceof Stripe.errors.StripeError)) {
    return err instanceof Error ? err : new Error(String(err));
  }
  if (err instanceof Stripe.errors.StripeCardError) return new CardDeclinedError(err.message);
  const retriable =
    err instanceof Stripe.errors.StripeConnectionError ||
    err instanceof Stripe.errors.StripeAPIError ||
    err instanceof Stripe.errors.StripeRateLimitError;
  return new ExternalServiceError('Stripe', retriable, err.message, { cause: err });
}
const guarded =
  <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
  async (...a: A): Promise<R> => {
    try {
      return await f(...a);
    } catch (err) {
      throw fromStripe(err);
    }
  };

const FUNDING: readonly string[] = ['credit', 'debit', 'prepaid'];
const funding = (f: string | null | undefined): CardFunding =>
  f && FUNDING.includes(f) ? (f as CardFunding) : 'unknown';

const orNull = (s: string | undefined) => (s === undefined || s === '' ? null : s);

/** Card facts we wrote into the intent's metadata at charge time, so the webhook needs no API call. */
function paymentOf(pi: Stripe.PaymentIntent, at: Date): GatewayPayment | null {
  const m = pi.metadata;
  if (!m['invoiceId'] || !/^\d+$/.test(m['amountCents'] ?? '')) return null;
  const surcharge = BigInt(
    (pi.amount_details as { surcharge?: { amount?: number } } | undefined)?.surcharge?.amount ?? 0,
  );
  const amount = BigInt(pi.amount_received) - surcharge;
  const asked = `${m['amountCents'] ?? ''}+${m['surchargeCents'] ?? '0'}`;
  const got = `${amount.toString()}+${surcharge.toString()}`;
  return {
    paymentRef: pi.id,
    invoiceId: m['invoiceId'],
    amountCents: amount,
    surchargeCents: surcharge,
    funding: funding(m['funding']),
    brand: orNull(m['brand']),
    last4: orNull(m['last4']),
    receivedAt: at,
    ...(asked === got ? {} : { check: `asked for ${asked} ¢, Stripe received ${got} ¢` }),
  };
}

/** Maps a verified Stripe event to what billing applies; every other type is ignored. */
export function mapEvent(e: Stripe.Event): GatewayEvent {
  const at = new Date(e.created * 1000);
  const ref = (pi: string | { id: string } | null) =>
    typeof pi === 'string' ? pi : (pi?.id ?? '');
  const live = (r: Stripe.Refund) => r.status !== 'failed' && r.status !== 'canceled';
  const refundOf = (r: Stripe.Refund) => ({
    refundRef: r.id,
    amountCents: BigInt(r.amount),
    at: new Date(r.created * 1000),
  });
  const ignored = { kind: 'ignored', eventId: e.id, type: e.type } as const;
  if (e.type === 'payment_intent.succeeded') {
    const payment = paymentOf(e.data.object, at);
    return payment ? { kind: 'payment', eventId: e.id, payment } : ignored;
  }
  if (e.type === 'refund.created') {
    const r = e.data.object;
    return live(r)
      ? { kind: 'refund', eventId: e.id, paymentRef: ref(r.payment_intent), refunds: [refundOf(r)] }
      : ignored;
  }
  if (e.type === 'charge.refunded') {
    const c = e.data.object;
    return {
      kind: 'refund',
      eventId: e.id,
      paymentRef: ref(c.payment_intent),
      refunds: (c.refunds?.data ?? []).filter(live).map(refundOf),
    };
  }
  if (e.type === 'charge.dispute.created') {
    const d = e.data.object;
    return { kind: 'dispute', eventId: e.id, paymentRef: ref(d.payment_intent), reason: d.reason };
  }
  return ignored;
}

/** The Stripe adapter: PaymentIntents confirmed server-side from a Payment Element ConfirmationToken. */
export function createStripeGateway(o: {
  readonly secretKey: string;
  readonly publishableKey: string;
  readonly webhookSecret: string;
}): PaymentGateway {
  const stripe = new Stripe(o.secretKey);

  async function create(
    i: Parameters<PaymentGateway['charge']>[0],
    surcharge: bigint,
    key: string,
  ): Promise<Stripe.PaymentIntent> {
    const params: Stripe.PaymentIntentCreateParams = {
      amount: Number(i.amountCents + surcharge),
      currency: 'cad',
      customer: i.stripeCustomerId,
      confirmation_token: i.confirmationTokenId,
      confirm: true,
      return_url: i.returnUrl,
      metadata: {
        invoiceId: i.invoiceId,
        amountCents: i.amountCents.toString(),
        surchargeCents: surcharge.toString(),
        funding: i.card.funding,
        brand: i.card.brand ?? '',
        last4: i.card.last4 ?? '',
      },
      payment_method_options: { card: { require_cvc_recollection: true } },
    };
    if (surcharge === 0n) return stripe.paymentIntents.create(params, { idempotencyKey: key });
    // Not in the SDK's types yet (preview): amount_details.surcharge with Stripe's own cap check.
    const withSurcharge = {
      ...params,
      amount_details: { surcharge: { amount: Number(surcharge), enforce_validation: 'enabled' } },
    } as unknown as Stripe.PaymentIntentCreateParams;
    return stripe.paymentIntents.create(withSurcharge, {
      idempotencyKey: key,
      apiVersion: SURCHARGE_API_VERSION,
    });
  }

  return {
    mode: o.secretKey.startsWith('sk_live_') ? 'live' : 'test',
    publishableKey: o.publishableKey,

    previewCard: guarded(async (id: string): Promise<CardPreview> => {
      const t = await stripe.confirmationTokens.retrieve(id);
      const card = t.payment_method_preview?.card;
      const a = t.payment_method_preview?.billing_details.address;
      return {
        funding: funding(card?.funding),
        brand: card?.brand ?? null,
        last4: card?.last4 ?? null,
        country: a?.country ?? null,
        state: a?.state ?? null,
        postalCode: a?.postal_code ?? null,
      };
    }),

    ensureCustomer: guarded(async (c: Parameters<PaymentGateway['ensureCustomer']>[0]) => {
      if (c.stripeCustomerId) return c.stripeCustomerId;
      const created = await stripe.customers.create(
        { name: c.name, ...(c.email ? { email: c.email } : {}), metadata: { customerId: c.id } },
        { idempotencyKey: `customer:${c.id}` },
      );
      return created.id;
    }),

    customerSession: guarded(async (customer: string) => {
      const s = await stripe.customerSessions.create({
        customer,
        components: {
          payment_element: {
            enabled: true,
            features: {
              payment_method_redisplay: 'enabled',
              payment_method_save: 'enabled',
              payment_method_remove: 'enabled',
            },
          },
        },
      });
      return s.client_secret;
    }),

    charge: guarded(async (i: Parameters<PaymentGateway['charge']>[0]): Promise<ChargeResult> => {
      let pi: Stripe.PaymentIntent;
      let dropped = false;
      try {
        pi = await create(i, i.surchargeCents, i.idempotencyKey);
      } catch (err) {
        // The account may not have the surcharge preview: charge less than shown, and say so.
        if (!(err instanceof Stripe.errors.StripeInvalidRequestError) || i.surchargeCents === 0n) {
          throw err;
        }
        dropped = true;
        pi = await create(i, 0n, `${i.idempotencyKey}:plain`);
      }
      const status =
        pi.status === 'succeeded'
          ? 'succeeded'
          : pi.status === 'processing'
            ? 'processing'
            : 'requires_action';
      return {
        status,
        clientSecret: status === 'requires_action' ? pi.client_secret : null,
        paymentRef: pi.id,
        applied: status === 'succeeded' ? paymentOf(pi, new Date()) : null,
        surchargeDropped: dropped,
      };
    }),

    refund: guarded(async (i: Parameters<PaymentGateway['refund']>[0]) => {
      const r = await stripe.refunds.create(
        { payment_intent: i.paymentRef, amount: Number(i.amountCents) },
        { idempotencyKey: i.idempotencyKey },
      );
      return { refundRef: r.id };
    }),

    parseEvent(raw, signature) {
      let e: Stripe.Event;
      try {
        e = stripe.webhooks.constructEvent(raw, signature, o.webhookSecret, TOLERANCE_S);
      } catch {
        throw new BadSignatureError();
      }
      return mapEvent(e);
    },
  };
}
