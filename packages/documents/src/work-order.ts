import type { WorkOrder } from '@openglazier/contracts';
import { formatCut, type UnitSystem } from '@openglazier/core/units';
import { esc } from './escape.js';
import { calendarDate, layout, type Branding } from './layout.js';

const KIND = { measure: 'Measure', install: 'Installation', service: 'Service' } as const;

/**
 * The work order as the installation report (O4): job header, notes, glass list, hardware picking
 * list with tick boxes, and a plan and elevation per design. View SVGs come from our own render
 * package (labels already escaped) and are embedded as-is.
 */
export function workOrderHtml(
  wo: WorkOrder,
  b: Branding,
  o: {
    readonly job: {
      readonly number: string;
      readonly title: string;
      readonly customer: string;
      readonly site: string | null;
      readonly access: string;
    };
    readonly units: UnitSystem;
    readonly glass: readonly {
      readonly item: string;
      readonly panelId: string;
      readonly widthTicks: number;
      readonly heightTicks: number;
      readonly glass: string;
    }[];
    readonly picking: readonly {
      readonly sku: string;
      readonly qty: number;
      readonly lengthTicks: number | null;
    }[];
    readonly views: readonly {
      readonly item: string;
      readonly plan: string;
      readonly elevation: string;
    }[];
  },
): string {
  const cut = (t: number) => formatCut(t, 16, o.units);
  const j = o.job;
  const title = `${KIND[wo.kind]} work order ${wo.number}`;
  const glass = o.glass
    .map(
      (g) =>
        `<tr><td>${esc(g.item)}</td><td>${esc(g.panelId)}</td><td>${esc(`${cut(g.widthTicks)} × ${cut(g.heightTicks)}`)}</td><td>${esc(g.glass)}</td></tr>`,
    )
    .join('');
  const picking = o.picking
    .map(
      (p) =>
        `<tr><td>☐</td><td>${esc(p.sku)}</td><td class="num">${String(p.qty)}</td><td>${p.lengthTicks === null ? '' : esc(cut(p.lengthTicks))}</td></tr>`,
    )
    .join('');
  const views = o.views
    .map(
      (v) =>
        `<section class="views"><h2>${esc(v.item)}</h2><div class="cols"><figure><figcaption>Plan</figcaption>${v.plan}</figure><figure><figcaption>Elevation</figcaption>${v.elevation}</figure></div></section>`,
    )
    .join('');
  const body = `<h1>${esc(title)}</h1>
<div class="cols">
<div><div class="muted">Job ${esc(j.number)}</div><strong>${esc(j.title)}</strong><div>${esc(j.customer)}</div></div>
${j.site ? `<div><div class="muted">Site</div><div>${esc(j.site)}</div></div>` : ''}
<div><div class="muted">Scheduled</div><div>${wo.scheduledFor ? calendarDate(wo.scheduledFor) : 'Not scheduled'}</div></div>
</div>
${j.access ? `<h2>Access</h2><p class="pre">${esc(j.access)}</p>` : ''}
${wo.notes ? `<h2>Notes</h2><p class="pre">${esc(wo.notes)}</p>` : ''}
${glass ? `<h2>Glass</h2><table><thead><tr><th>Item</th><th>Panel</th><th>Cut size</th><th>Glass</th></tr></thead><tbody>${glass}</tbody></table>` : ''}
${picking ? `<h2>Hardware picking list</h2><table><thead><tr><th></th><th>SKU</th><th class="num">Qty</th><th>Length</th></tr></thead><tbody>${picking}</tbody></table>` : ''}
${views}`;
  return layout(b, title, body);
}
