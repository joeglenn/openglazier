import { AppError, ConflictError, DomainError } from '../../../shared/errors.js';

/** An issued document never changes (Review Focus 4): corrections are credit notes or refunds. */
export class InvoiceIssuedError extends AppError {
  readonly status = 409;

  constructor() {
    super(
      'INVOICE_ISSUED',
      'This document was issued and can no longer change. Issue a credit note to correct it.',
    );
  }
}

export const staleInvoice = (id: string): ConflictError =>
  new ConflictError('This invoice was changed on another device. Reload it to see the latest.', {
    entity: 'Invoice',
    id,
  });

export const noAcceptedQuote = (): DomainError =>
  new DomainError('NO_ACCEPTED_QUOTE', 'This job has no accepted quote to invoice from.');
export const nothingToInvoice = (): DomainError =>
  new DomainError('NOTHING_TO_INVOICE', 'The accepted option has nothing to invoice.');
export const emptyInvoice = (): DomainError =>
  new DomainError('EMPTY_INVOICE', 'Add a line before issuing.');
export const notIssued = (): DomainError =>
  new DomainError('NOT_ISSUED', 'Issue the invoice first.');
export const creditExceeds = (): DomainError =>
  new DomainError(
    'CREDIT_EXCEEDS_INVOICE',
    'Credit notes cannot add up to more than the invoice they credit.',
  );

/** Prisma `@db.Date` columns are UTC midnights. */
export const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);
export const dbDate = (s: string): Date => new Date(`${s}T00:00:00Z`);
/** Calendar days from `a` to `b` (both YYYY-MM-DD). */
export const daysBetween = (a: string, b: string): number =>
  (Date.parse(b) - Date.parse(a)) / 86_400_000;

/** "March 31, 2027", as the documents print dates. */
export const longDay = (s: string): string =>
  new Intl.DateTimeFormat('en-CA', { dateStyle: 'long', timeZone: 'UTC' }).format(dbDate(s));
