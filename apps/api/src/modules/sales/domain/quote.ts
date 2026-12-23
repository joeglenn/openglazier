import type { QuoteFlag, QuoteStatus, QuotingSettings } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import type { PriceOptions } from '@openglazier/pricing';
import { ConflictError, DomainError } from '../../../shared/errors.js';

export class RevisionLockedError extends ConflictError {
  constructor() {
    super(
      'This revision was sent and can no longer change. Revise the quote to edit it.',
      undefined,
      'REVISION_LOCKED',
    );
  }
}

export class QuoteExpiredError extends ConflictError {
  constructor() {
    super('This quote has expired. Ask for an updated quote.', undefined, 'QUOTE_EXPIRED');
  }
}

export const quoteEmpty = (message: string): DomainError => new DomainError('QUOTE_EMPTY', message);
export const designHasErrors = (): DomainError =>
  new DomainError('DESIGN_HAS_ERRORS', 'A design on this quote has errors. Fix it before sending.');
export const noPriceBook = (): DomainError =>
  new DomainError('NO_PRICE_BOOK', 'There is no active price book. Import one to price designs.');

export const staleQuote = (id: string): ConflictError =>
  new ConflictError('This quote was changed on another device. Reload it to see the latest.', {
    entity: 'Quote',
    id,
  });

export function assertDraft(rev: { readonly sentAt: Date | null }): void {
  if (rev.sentAt !== null) throw new RevisionLockedError();
}

/** SYNTHETIC until the owner sets them. TODO(real-data): the owner's markup and labour rate. */
export const QUOTING_DEFAULTS: QuotingSettings = {
  markupBp: '5000',
  minMarginBp: '2500',
  labourRatePerHour: { cents: '8500' },
  validDays: 30,
  followUpDays: 3,
  overdueForSendingDays: 2,
  priceBookStaleMonths: 12,
  defaultTaxCodes: ['GST'],
};

export const toPriceOptions = (
  s: QuotingSettings,
  customerLevelBp: number | null,
): PriceOptions => ({
  strategy: { kind: 'cost-plus', markupBp: BigInt(s.markupBp) },
  minMarginBp: BigInt(s.minMarginBp),
  labourRatePerHour: Money.fromJSON(s.labourRatePerHour),
  customerLevelBp: customerLevelBp === null ? undefined : BigInt(customerLevelBp),
});

const DAY_MS = 86_400_000;

export function quoteFlags(
  q: {
    readonly status: QuoteStatus;
    readonly sentAt: Date | null;
    readonly draftSince: Date | null;
  },
  s: QuotingSettings,
  now: Date,
): QuoteFlag[] {
  const over = (from: Date | null, days: number) =>
    from !== null && from.getTime() + days * DAY_MS < now.getTime();
  const flags: QuoteFlag[] = [];
  if (q.status === 'DRAFT' && over(q.draftSince, s.overdueForSendingDays)) {
    flags.push('overdue-for-sending');
  }
  if ((q.status === 'SENT' || q.status === 'VIEWED') && over(q.sentAt, s.followUpDays)) {
    flags.push('follow-up-due');
  }
  return flags;
}
