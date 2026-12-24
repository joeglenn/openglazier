import type { CardFunding } from '@openglazier/contracts';
import { AppError } from '../../../shared/errors.js';

export class BadSignatureError extends AppError {
  readonly status = 400;

  constructor() {
    super('BAD_SIGNATURE', 'The webhook signature did not verify.');
  }
}

/** The processor declined the card; the message is the one it shows customers. */
export class CardDeclinedError extends AppError {
  readonly status = 402;

  constructor(message: string) {
    super('CARD_DECLINED', message);
  }
}

/** The card behind a Payment Element ConfirmationToken: never the number, only what the surcharge rules need. */
export interface CardPreview {
  readonly funding: CardFunding;
  readonly brand: string | null;
  readonly last4: string | null;
  readonly country: string | null;
  readonly state: string | null;
  readonly postalCode: string | null;
}

/** A PaymentIntent that succeeded, as the pay route or the webhook sees it. */
export interface GatewayPayment {
  readonly paymentRef: string;
  readonly invoiceId: string;
  /** The invoice part; the surcharge is separate (not taxed, CRA GI-200). */
  readonly amountCents: bigint;
  readonly surchargeCents: bigint;
  readonly funding: CardFunding;
  readonly brand: string | null;
  readonly last4: string | null;
  readonly receivedAt: Date;
  /** Set when the gateway's numbers disagree with what we asked for; the service pins a note. */
  readonly check?: string;
}

export type GatewayEvent =
  | { readonly kind: 'payment'; readonly eventId: string; readonly payment: GatewayPayment }
  | {
      readonly kind: 'refund';
      readonly eventId: string;
      readonly paymentRef: string;
      readonly refunds: readonly {
        readonly refundRef: string;
        /** Of the total charged: the service splits it into invoice part and surcharge. */
        readonly amountCents: bigint;
        readonly at: Date;
      }[];
    }
  | {
      readonly kind: 'dispute';
      readonly eventId: string;
      readonly paymentRef: string;
      readonly reason: string;
    }
  | { readonly kind: 'ignored'; readonly eventId: string; readonly type: string };

export interface ChargeResult {
  readonly status: 'succeeded' | 'processing' | 'requires_action';
  readonly clientSecret: string | null;
  readonly paymentRef: string;
  /** Present when the charge already succeeded. */
  readonly applied: GatewayPayment | null;
  /** The gateway refused the surcharge and charged without it. */
  readonly surchargeDropped: boolean;
}

/** The card processor port (Stripe in production, a fake in tests). */
export interface PaymentGateway {
  readonly mode: 'test' | 'live';
  readonly publishableKey: string;
  previewCard(confirmationTokenId: string): Promise<CardPreview>;
  ensureCustomer(c: {
    readonly id: string;
    readonly name: string;
    readonly email: string | null;
    readonly stripeCustomerId: string | null;
  }): Promise<string>;
  customerSession(stripeCustomerId: string): Promise<string>;
  /** Throws CardDeclinedError with the processor's customer-facing message; may charge without the surcharge. */
  charge(i: {
    readonly invoiceId: string;
    readonly amountCents: bigint;
    readonly surchargeCents: bigint;
    readonly stripeCustomerId: string;
    readonly confirmationTokenId: string;
    /** From previewCard: kept on the intent's metadata for the webhook. */
    readonly card: CardPreview;
    readonly returnUrl: string;
    readonly idempotencyKey: string;
  }): Promise<ChargeResult>;
  /** `amountCents` is the total to return (invoice part + surcharge share). */
  refund(i: {
    readonly paymentRef: string;
    readonly amountCents: bigint;
    readonly idempotencyKey: string;
  }): Promise<{ readonly refundRef: string }>;
  /** Verifies the signature (300 s tolerance) on the raw body and maps the event; throws BadSignatureError. */
  parseEvent(raw: Buffer, signature: string): GatewayEvent;
}
