import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { createStripeGateway, mapEvent } from './infrastructure/stripe-gateway.js';
import { BadSignatureError } from './domain/payment-gateway.js';
import { signed, stripeEvent } from './webhook.test-support.js';

const SECRET = 'whsec_unit';
const gw = createStripeGateway({
  secretKey: 'sk_test_x',
  publishableKey: 'pk_test_x',
  webhookSecret: SECRET,
});

const succeeded = (pi: object) =>
  stripeEvent('payment_intent.succeeded', {
    id: 'pi_1',
    object: 'payment_intent',
    amount: 77118,
    amount_received: 77118,
    amount_details: { surcharge: { amount: 1807 } },
    metadata: {
      invoiceId: '01900000-0000-7000-8000-0000000000aa',
      amountCents: '75311',
      surchargeCents: '1807',
      funding: 'credit',
      brand: 'visa',
      last4: '4242',
    },
    ...pi,
  });

describe('stripe gateway (no network)', () => {
  it('maps a payment_intent.succeeded fixture: invoice part, surcharge, funding, brand, last4', () => {
    const e = mapEvent(succeeded({}) as Stripe.Event);
    expect(e).toEqual({
      kind: 'payment',
      eventId: 'evt_payment_intent.succeeded',
      payment: {
        paymentRef: 'pi_1',
        invoiceId: '01900000-0000-7000-8000-0000000000aa',
        amountCents: 75311n,
        surchargeCents: 1807n,
        funding: 'credit',
        brand: 'visa',
        last4: '4242',
        receivedAt: new Date(1_800_000_000_000),
      },
    });
  });

  it('a surcharge that differs from the metadata still applies what Stripe received and flags it', () => {
    const e = mapEvent(succeeded({ amount_details: {}, amount_received: 77118 }) as Stripe.Event);
    expect(
      e.kind === 'payment' && [e.payment.amountCents, e.payment.surchargeCents, e.payment.check],
    ).toEqual([77118n, 0n, 'asked for 75311+1807 ¢, Stripe received 77118+0 ¢']);
  });

  it('an intent we did not create (no invoiceId) and other types are ignored', () => {
    expect(mapEvent(succeeded({ metadata: {} }) as Stripe.Event).kind).toBe('ignored');
    expect(mapEvent(stripeEvent('customer.created', {}) as Stripe.Event).kind).toBe('ignored');
  });

  it('refund.created and charge.refunded map to refunds of the charged total; failed refunds are dropped', () => {
    const r = {
      id: 're_1',
      object: 'refund',
      amount: 30720,
      created: 1_800_000_100,
      payment_intent: 'pi_1',
      status: 'succeeded',
    };
    expect(mapEvent(stripeEvent('refund.created', r) as Stripe.Event)).toEqual({
      kind: 'refund',
      eventId: 'evt_refund.created',
      paymentRef: 'pi_1',
      refunds: [{ refundRef: 're_1', amountCents: 30720n, at: new Date(1_800_000_100_000) }],
    });
    const charge = {
      payment_intent: 'pi_1',
      refunds: { data: [r, { ...r, id: 're_2', status: 'failed' }] },
    };
    const m = mapEvent(stripeEvent('charge.refunded', charge) as Stripe.Event);
    expect(m.kind === 'refund' && m.refunds.map((x) => x.refundRef)).toEqual(['re_1']);
    const d = mapEvent(
      stripeEvent('charge.dispute.created', {
        payment_intent: 'pi_1',
        reason: 'fraudulent',
      }) as Stripe.Event,
    );
    expect(d).toEqual({
      kind: 'dispute',
      eventId: 'evt_charge.dispute.created',
      paymentRef: 'pi_1',
      reason: 'fraudulent',
    });
  });

  it('parseEvent verifies the signature on the raw body: right secret passes; wrong secret, a changed body and 301 s old fail', () => {
    const body = JSON.stringify(succeeded({}));
    expect(gw.parseEvent(Buffer.from(body), signed(body, SECRET)).kind).toBe('payment');
    expect(() => gw.parseEvent(Buffer.from(body), signed(body, 'whsec_other'))).toThrow(
      BadSignatureError,
    );
    expect(() => gw.parseEvent(Buffer.from(`${body} `), signed(body, SECRET))).toThrow(
      BadSignatureError,
    );
    const old = Math.floor(Date.now() / 1000) - 301;
    expect(() => gw.parseEvent(Buffer.from(body), signed(body, SECRET, old))).toThrow(
      BadSignatureError,
    );
    expect(() => gw.parseEvent(Buffer.from(body), '')).toThrow(BadSignatureError);
  });
});
