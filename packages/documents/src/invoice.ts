import type { InvoiceSnapshot } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { renderSVG } from 'uqr';
import { esc } from './escape.js';
import { calendarDate, layout, type Branding } from './layout.js';
import { money, optionSection } from './quote.js';

const KIND_LABEL: Record<InvoiceSnapshot['kind'], string> = {
  deposit: 'Deposit',
  progress: 'Progress invoice',
  final: 'Final invoice',
  credit: 'Credit note',
};

/** "Balance due $x", or "Credit owing $x" when a payment race overpaid the document. */
export function balanceLine(balance: { cents: string }, label = 'Balance due'): string {
  const m = Money.fromJSON(balance);
  return m.isNegative() ? `Credit owing ${money(m.neg().toJSON())}` : `${label} ${money(balance)}`;
}

/** From the frozen snapshot only. Credit notes print "Credit note CN-000003 for INV-000012" and negative amounts. */
export function invoiceHtml(
  s: InvoiceSnapshot,
  b: Branding,
  opts: {
    readonly portalUrl: string | null;
    readonly draft: boolean;
    readonly balance: { cents: string } | null;
  },
): string {
  const credit = s.kind === 'credit';
  const title = credit
    ? `Credit note ${s.number}${s.creditedNumber ? ` for ${s.creditedNumber}` : ''}`
    : `Invoice ${s.number}`;
  const terms =
    s.dueOn === null
      ? ''
      : s.termsDays === 0
        ? 'Due on receipt'
        : `Net ${String(s.termsDays)} — due ${calendarDate(s.dueOn)}`;
  const c = s.customer;
  const body = `${opts.draft ? '<div class="watermark">DRAFT — not issued</div>' : ''}
<h1>${esc(title)}</h1>
<div class="cols">
<div><div class="muted">Bill to</div><strong>${esc(c.name)}</strong>${[
    c.billingAddress,
    c.email,
    c.phone,
  ]
    .map((x) => (x ? `<div>${esc(x)}</div>` : ''))
    .join('')}</div>
${s.site ? `<div><div class="muted">Site</div><div>${esc(s.site.address)}</div></div>` : ''}
<div><div class="muted">Job</div><div>${esc(s.jobTitle)}</div>${s.quoteNumber ? `<div class="muted">Quote ${esc(s.quoteNumber)}</div>` : ''}<div class="muted">Date ${calendarDate(s.issuedOn)}</div>${terms ? `<div><strong>${esc(terms)}</strong></div>` : ''}</div>
</div>
${optionSection(s, { ...s, label: KIND_LABEL[s.kind] })}
${s.totalInvoicedOnJob ? `<p class="num">Total invoiced on this job <strong>${money(s.totalInvoicedOnJob)}</strong></p>` : ''}
${opts.balance ? `<p class="num"><strong>${balanceLine(opts.balance)}</strong></p>` : ''}
${s.notes ? `<p class="pre">${esc(s.notes)}</p>` : ''}
${s.presentation.showTerms && s.terms ? `<h2>Terms</h2><p class="pre">${esc(s.terms)}</p>` : ''}
${
  opts.portalUrl
    ? `<div class="portal">${renderSVG(opts.portalUrl)}<div><strong>${credit ? 'View online' : 'View and pay online'}</strong><div><a href="${esc(opts.portalUrl)}">${esc(opts.portalUrl)}</a></div></div></div>`
    : ''
}`;
  return layout(b, title, body);
}
