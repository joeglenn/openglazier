import type { PurchaseOrder } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { esc } from './escape.js';
import { calendarDate, layout, longDate, type Branding } from './layout.js';

const money = (m: Money) => esc(m.format());

const CHECKS = [
  ['drawingsConfirmed', 'Drawings confirmed'],
  ['noApproximateMeasures', 'No approximate measures'],
  ['quantitiesChecked', 'Quantities checked'],
] as const;

/** The supplier's copy of a purchase order. `drawings`: line id → that glass line's panel SVG. */
export function purchaseOrderHtml(
  po: PurchaseOrder,
  b: Branding,
  o: { readonly site: string | null; readonly drawings: ReadonlyMap<string, string> },
): string {
  const rows = po.lines
    .map((l) => {
      const unit = Money.fromJSON(l.unitCost);
      return `<tr><td class="num">${String(l.qty)}</td><td>${esc(l.description)}</td><td class="num">${money(unit)}</td><td class="num">${money(unit.mulFrac(BigInt(l.qty), 1n))}</td></tr>`;
    })
    .join('');
  const glass = po.lines.filter((l) => l.kind === 'glass');
  // Drawings come from our own render package, whose labels are already escaped.
  const drawings = glass
    .map((l) => {
      const svg = o.drawings.get(l.id);
      return svg ? `<figure><figcaption>${esc(l.description)}</figcaption>${svg}</figure>` : '';
    })
    .join('');
  const ticks = CHECKS.map(
    ([k, label]) => `<div>${po.selfCheck?.[k] ? '☑' : '☐'} ${esc(label)}</div>`,
  ).join('');
  const watermark =
    po.status === 'DRAFT' ? 'DRAFT — not sent' : po.status === 'CANCELLED' ? 'CANCELLED' : null;
  const body = `${watermark ? `<div class="watermark">${watermark}</div>` : ''}
<h1>Purchase order ${esc(po.number)}</h1>
<div class="cols">
<div><div class="muted">Supplier</div><strong>${esc(po.supplierName)}</strong>${po.supplierEmail ? `<div>${esc(po.supplierEmail)}</div>` : ''}</div>
${po.jobNumber ? `<div><div class="muted">Job</div><div>${esc(po.jobNumber)}</div></div>` : ''}
${o.site ? `<div><div class="muted">Site</div><div>${esc(o.site)}</div></div>` : ''}
<div><div class="muted">Expected</div><div>${po.expectedAt ? calendarDate(po.expectedAt) : 'Not set'}</div><div class="muted">${po.sentAt ? `Sent ${longDate(po.sentAt, b.timezone)}` : 'Not sent'}</div></div>
</div>
${po.notes ? `<p class="pre">${esc(po.notes)}</p>` : ''}
<table><thead><tr><th class="num">Qty</th><th>Description</th><th class="num">Unit cost</th><th class="num">Amount</th></tr></thead>
<tbody>${rows}</tbody>
<tfoot><tr class="total"><td colspan="3" class="num">Total</td><td class="num">${money(Money.fromJSON(po.total))}</td></tr></tfoot></table>
<h2>Self-check</h2>${ticks}${po.sentAt && po.selfCheck ? `<div class="muted">Checked before sending, ${longDate(po.sentAt, b.timezone)}</div>` : ''}
${glass.length > 0 ? `<h2>Glass</h2><p>Glass diagrams: see the attached DXF.</p>${drawings}` : ''}`;
  return layout(b, `Purchase order ${po.number}`, body);
}
