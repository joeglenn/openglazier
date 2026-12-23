import type { QuoteSnapshot } from '@openglazier/contracts';
import { formatCut, Money } from '@openglazier/core/units';
import { renderSVG } from 'uqr';
import { esc } from './escape.js';
import { layout, longDate, type Branding } from './layout.js';

/** What a priced section needs: a quote option, or an invoice's own lines. */
export interface Section {
  readonly label: string;
  readonly lines: QuoteSnapshot['options'][number]['lines'];
  readonly subtotal: { cents: string };
  readonly taxes: readonly { readonly name: string; readonly amount: { cents: string } }[];
  readonly total: { cents: string };
}
type Doc = Pick<QuoteSnapshot, 'units' | 'presentation'>;

export const money = (m: { cents: string }): string => esc(Money.fromJSON(m).format());

function itemRows(q: Doc, o: Section): string {
  return o.lines
    .map((l) => {
      const dims = q.presentation.showDimensions
        ? l.dimensions
            .map(
              (d) =>
                `<div class="muted">${esc(`${formatCut(d.widthTicks, 16, q.units)} × ${formatCut(d.heightTicks, 16, q.units)}`)}</div>`,
            )
            .join('')
        : '';
      return `<tr><td>${esc(l.description)}${dims}</td><td class="num">${String(l.qty)}</td><td class="num">${money(l.unitPrice)}</td><td class="num">${money(l.amount)}</td></tr>`;
    })
    .join('');
}

export function optionSection(q: Doc, o: Section): string {
  const itemised = q.presentation.mode === 'itemised';
  const head = itemised
    ? '<tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr>'
    : '<tr><th>Description</th><th class="num">Amount</th></tr>';
  const rows = itemised
    ? itemRows(q, o)
    : `<tr><td>${esc(o.label)}</td><td class="num">${money(o.subtotal)}</td></tr>`;
  const span = itemised ? 3 : 1;
  const foot = (label: string, amount: { cents: string }, cls = '') =>
    `<tr${cls}><td colspan="${String(span)}" class="num">${esc(label)}</td><td class="num">${money(amount)}</td></tr>`;
  return `<section><h2>${esc(o.label)}</h2>
<table><thead>${head}</thead><tbody>${rows}</tbody>
<tfoot>${foot('Subtotal', o.subtotal)}${o.taxes.map((t) => foot(t.name, t.amount)).join('')}${foot('Total', o.total, ' class="total"')}</tfoot></table></section>`;
}

/** The customer-facing quote, from the frozen snapshot only (no cost, no margin). */
export function quoteHtml(
  q: QuoteSnapshot,
  b: Branding,
  opts: { readonly portalUrl: string | null; readonly draft: boolean },
): string {
  const date = (iso: string) => longDate(iso, b.timezone);
  const number = `${q.number}-R${String(q.revNo)}`;
  const c = q.customer;
  const body = `${opts.draft ? '<div class="watermark">DRAFT — not sent</div>' : ''}
<h1>Quote ${esc(number)}</h1>
<div class="cols">
<div><div class="muted">Prepared for</div><strong>${esc(c.name)}</strong>${[
    c.billingAddress,
    c.email,
    c.phone,
  ]
    .map((s) => (s ? `<div>${esc(s)}</div>` : ''))
    .join('')}</div>
${q.site ? `<div><div class="muted">Site</div><div>${esc(q.site.address)}</div></div>` : ''}
<div><div class="muted">Job</div><div>${esc(q.jobTitle)}</div><div class="muted">Issued ${date(q.issuedAt)} · valid until ${date(q.expiresAt)}</div></div>
</div>
${q.coverNote ? `<p class="pre">${esc(q.coverNote)}</p>` : ''}
${q.options.map((o) => optionSection(q, o)).join('\n')}
${q.presentation.showTerms && q.terms ? `<h2>Terms</h2><p class="pre">${esc(q.terms)}</p>` : ''}
${
  opts.portalUrl
    ? `<div class="portal">${renderSVG(opts.portalUrl)}<div><strong>View and accept online</strong><div><a href="${esc(opts.portalUrl)}">${esc(opts.portalUrl)}</a></div></div></div>`
    : ''
}`;
  return layout(b, `Quote ${number}`, body);
}
