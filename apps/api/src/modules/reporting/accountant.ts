import type { AccountantExport, AccountantFile, AccountantQuery } from '@openglazier/contracts';
import { addDays } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { accountantCsv, accountantHtml } from '@openglazier/documents';
import { accountantExport, previousQuarter } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import type { PdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { todayIn } from '../../shared/today.js';
import { ledgerDocuments, ledgerPayments, ledgerTaxLines, openBalances } from '../billing/index.js';
import { companyBranding } from '../sales/index.js';

/** Before any document: the closing list needs every issued invoice's number and name. */
const EPOCH = '1900-01-01';

export interface AccountantService {
  get(q: AccountantQuery): Promise<AccountantExport>;
  csv(q: AccountantQuery, file: AccountantFile): Promise<{ text: string; filename: string }>;
  pdf(q: AccountantQuery): Promise<{ bytes: Uint8Array; filename: string }>;
}

/** docs/contracts/accountant.md v1: the ledger of one period, read in one snapshot. */
export function createAccountantService(deps: {
  prisma: PrismaClient;
  storage: ObjectStorage;
  pdf: PdfRenderer;
  clock: () => Date;
}): AccountantService {
  const { prisma, clock } = deps;
  async function get({ from, to }: AccountantQuery): Promise<AccountantExport> {
    const now = clock();
    // One snapshot, so a payment committed mid-export cannot break a tie.
    return prisma.$transaction(
      async (tx) => {
        const timezone =
          (await tx.companyProfile.findFirst({ select: { timezone: true } }))?.timezone ??
          'America/Edmonton';
        const period =
          from !== undefined && to !== undefined
            ? { from, to }
            : previousQuarter(todayIn(timezone, now));
        const documents = await ledgerDocuments(tx, period.from, period.to);
        const taxLines = await ledgerTaxLines(tx, period.from, period.to);
        const payments = await ledgerPayments(tx, period.from, period.to);
        const opening = await openBalances(tx, addDays(period.from, -1));
        const closing = await openBalances(tx, period.to);
        // shortcut: loads every document up to `to` for numbers and names, page it if exports get slow.
        const names = new Map((await ledgerDocuments(tx, EPOCH, period.to)).map((d) => [d.id, d]));
        return accountantExport({
          ...period,
          timezone,
          generatedAt: now.toISOString(),
          documents,
          taxLines,
          payments,
          openingAr: opening.reduce((s, o) => s.add(o.balance), Money.zero()),
          closing: closing.map((o) => {
            const d = names.get(o.invoiceId);
            // Every invoice issued on or before `to` is in `names`; a miss is a bug, not data.
            if (d === undefined)
              throw new Error(`ledger: no document row for invoice ${o.invoiceId}`);
            return {
              invoiceId: o.invoiceId,
              number: d.number,
              customerName: d.customerName,
              issuedOn: d.issuedOn,
              dueOn: o.dueOn,
              balance: o.balance,
            };
          }),
        });
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  const name = (e: AccountantExport) => `accountant-${e.from}-${e.to}`;
  return {
    get,
    async csv(q, file) {
      const e = await get(q);
      return { text: accountantCsv(e, file), filename: `${name(e)}-${file}` };
    },
    async pdf(q) {
      const e = await get(q);
      const html = accountantHtml(await companyBranding(prisma, deps.storage), e);
      return { bytes: await deps.pdf.render(html), filename: `${name(e)}.pdf` };
    },
  };
}
