import {
  CardDeclinedError,
  type CardPreview,
  type ChargeResult,
  type PaymentGateway,
} from '../domain/payment-gateway.js';
import { createStripeGateway } from './stripe-gateway.js';

export const FAKE_WEBHOOK_SECRET = 'whsec_test_fake';

export interface FakeGateway extends PaymentGateway {
  /** ConfirmationToken id → the card behind it (tests add their own). */
  readonly cards: Map<string, CardPreview>;
  /** One per idempotency key, as Stripe keeps them. */
  readonly charges: Map<
    string,
    ChargeResult & { readonly amountCents: bigint; readonly surchargeCents: bigint }
  >;
  readonly refunds: {
    paymentRef: string;
    amountCents: bigint;
    idempotencyKey: string;
    refundRef: string;
  }[];
  /** Knobs for the next charges. */
  readonly next: {
    status: ChargeResult['status'];
    declined: string | null;
    refuseSurcharge: boolean;
  };
}

export const VISA_CREDIT: CardPreview = {
  funding: 'credit',
  brand: 'visa',
  last4: '4242',
  country: 'CA',
  state: 'AB',
  postalCode: 'T2P 1J9',
};

/**
 * In-memory card processor for tests and the mock stack. Webhooks verify for real: `parseEvent`
 * is the Stripe adapter's, keyed with FAKE_WEBHOOK_SECRET (no network).
 */
export function createFakeGateway(): FakeGateway {
  const cards = new Map<string, CardPreview>([
    ['ctoken_visacredit', VISA_CREDIT],
    ['ctoken_visadebit', { ...VISA_CREDIT, funding: 'debit', last4: '5556' }],
  ]);
  const charges: FakeGateway['charges'] = new Map();
  const refunds: FakeGateway['refunds'] = [];
  const next: FakeGateway['next'] = { status: 'succeeded', declined: null, refuseSurcharge: false };
  const real = createStripeGateway({
    secretKey: 'sk_test_fake',
    publishableKey: 'pk_test_fake',
    webhookSecret: FAKE_WEBHOOK_SECRET,
  });
  let n = 0;
  return {
    mode: 'test',
    publishableKey: 'pk_test_fake',
    cards,
    charges,
    refunds,
    next,
    previewCard(id) {
      const card = cards.get(id);
      return card ? Promise.resolve(card) : Promise.reject(new Error(`no such token ${id}`));
    },
    ensureCustomer: (c) => Promise.resolve(c.stripeCustomerId ?? `cus_fake_${c.id.slice(-8)}`),
    customerSession: (id) => Promise.resolve(`cuss_secret_${id}`),
    charge(i) {
      const seen = charges.get(i.idempotencyKey);
      if (seen) return Promise.resolve(seen);
      if (next.declined !== null) return Promise.reject(new CardDeclinedError(next.declined));
      const dropped = next.refuseSurcharge && i.surchargeCents > 0n;
      const surchargeCents = dropped ? 0n : i.surchargeCents;
      n += 1;
      const paymentRef = `pi_fake_${String(n)}`;
      const r = {
        status: next.status,
        clientSecret: next.status === 'requires_action' ? `${paymentRef}_secret` : null,
        paymentRef,
        applied:
          next.status === 'succeeded'
            ? {
                paymentRef,
                invoiceId: i.invoiceId,
                amountCents: i.amountCents,
                surchargeCents,
                funding: i.card.funding,
                brand: i.card.brand,
                last4: i.card.last4,
                receivedAt: new Date(),
              }
            : null,
        surchargeDropped: dropped,
        amountCents: i.amountCents,
        surchargeCents,
      };
      charges.set(i.idempotencyKey, r);
      return Promise.resolve(r);
    },
    refund(i) {
      const seen = refunds.find((r) => r.idempotencyKey === i.idempotencyKey);
      if (seen) return Promise.resolve({ refundRef: seen.refundRef });
      const refundRef = `re_fake_${String(refunds.length + 1)}`;
      refunds.push({ ...i, refundRef });
      return Promise.resolve({ refundRef });
    },
    parseEvent: (raw, signature) => real.parseEvent(raw, signature),
  };
}
