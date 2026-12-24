import Stripe from 'stripe';

/** A SYNTHETIC Stripe event envelope (id `evt_<type>` unless given), created at a fixed instant. */
export const stripeEvent = (type: string, object: object, id = `evt_${type}`) => ({
  id,
  object: 'event',
  type,
  created: 1_800_000_000,
  livemode: false,
  api_version: '2026-12-16.endive',
  data: { object },
});

/** The Stripe-Signature header Stripe would send for `body`, signed now (or at `timestamp`). */
export const signed = (body: string, secret: string, timestamp?: number): string =>
  Stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret,
    ...(timestamp === undefined ? {} : { timestamp }),
  });
