import type { PaymentMethod } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { esc } from './escape.js';
import { balanceLine } from './invoice.js';
import { calendarDate, layout, type Branding } from './layout.js';
import { money } from './quote.js';

const METHOD: Record<PaymentMethod, string> = {
  card: 'Card',
  cash: 'Cash',
  cheque: 'Cheque',
  etransfer: 'Interac e-Transfer',
  other: 'Other',
};

/** One payment's receipt; the card surcharge is its own line because it is not subject to GST (CRA GI-200). */
export function receiptHtml(
  r: {
    readonly invoiceNumber: string;
    readonly receivedOn: string;
    readonly method: PaymentMethod;
    readonly card: { readonly brand: string; readonly last4: string } | null;
    readonly amount: { cents: string };
    readonly surcharge: { cents: string };
    readonly balanceAfter: { cents: string };
    readonly customerName: string;
  },
  b: Branding,
): string {
  const surcharge = Money.fromJSON(r.surcharge);
  const paidBy = r.card
    ? `${r.card.brand.charAt(0).toUpperCase()}${r.card.brand.slice(1)} ending ${r.card.last4}`
    : METHOD[r.method];
  const row = (label: string, amount: { cents: string }, cls = '') =>
    `<tr${cls}><td>${esc(label)}</td><td class="num">${money(amount)}</td></tr>`;
  const title = `Receipt for ${r.invoiceNumber}`;
  const body = `<h1>${esc(title)}</h1>
<div class="cols">
<div><div class="muted">Received from</div><strong>${esc(r.customerName)}</strong></div>
<div><div class="muted">Date</div><div>${calendarDate(r.receivedOn)}</div><div class="muted">Paid by</div><div>${esc(paidBy)}</div></div>
</div>
<table><tbody>${row(`Payment on ${r.invoiceNumber}`, r.amount)}${
    surcharge.isZero() ? '' : row('Credit card surcharge (not subject to GST)', r.surcharge)
  }</tbody>
<tfoot>${row('Total charged', Money.fromJSON(r.amount).add(surcharge).toJSON(), ' class="total"')}</tfoot></table>
<p class="num"><strong>${balanceLine(r.balanceAfter, 'Balance remaining')}</strong></p>`;
  return layout(b, title, body);
}
