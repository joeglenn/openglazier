import type { DesignResult } from '@openglazier/core/design-engine';
import { bbox } from '@openglazier/core/geometry';
import { formatCut, formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { esc } from './escape.js';
import { layout, type Branding } from './layout.js';

/**
 * One design's install sheet: the job, the installer's notes, plan and elevation, the finished glass
 * sizes, the hardware to bring (no prices) and where each fitting sits on its glass. View SVGs come
 * from our own render package (labels already escaped) and are embedded as-is.
 */
export function installSheetHtml(
  b: Branding,
  o: {
    readonly name: string;
    readonly installNotes: string;
    readonly job: {
      readonly number: string;
      readonly title: string;
      readonly customer: string;
      readonly site: string | null;
      readonly access: string;
    } | null;
    readonly units: UnitSystem;
    readonly result: Pick<DesignResult, 'panels' | 'hardware' | 'scene'>;
    readonly views: { readonly plan: string; readonly elevation: string };
  },
): string {
  const cut = (t: number) => esc(formatCut(t, 16, o.units));
  const at = (t: number) => esc(formatMeasured(t, 16, o.units));
  const { panels, hardware, scene } = o.result;
  const glass = panels
    .map(
      (p) =>
        `<tr><td>${esc(p.id)}</td><td>${esc(p.role)}</td><td>${cut(p.cutSize.widthTicks)} × ${cut(p.cutSize.heightTicks)}</td><td>${esc(p.glass.type)} ${cut(p.glass.thicknessTicks)}</td></tr>`,
    )
    .join('');
  const rows = new Map<string, { label: string; qty: number; lengthTicks?: number }>();
  for (const h of hardware) {
    const label = h.finish === undefined ? h.sku : `${h.sku} ${h.finish}`;
    const key = `${label}\u0000${String(h.lengthTicks)}`;
    const row = rows.get(key) ?? {
      label,
      qty: 0,
      ...(h.lengthTicks === undefined ? {} : { lengthTicks: h.lengthTicks }),
    };
    row.qty += h.qty;
    rows.set(key, row);
  }
  const kit = [...rows.values()]
    .map(
      (r) =>
        `<tr><td>${esc(r.label)}</td><td class="num">${String(r.qty)}</td><td>${r.lengthTicks === undefined ? '' : cut(r.lengthTicks)}</td></tr>`,
    )
    .join('');
  const locations = scene.panels
    .flatMap((s) => {
      const p = panels.find((x) => x.id === s.panelId);
      if (!p) return [];
      const box = bbox(p.shape);
      return (s.fittings ?? []).map(
        (f) =>
          `<tr><td>${esc(p.id)}</td><td>${esc(f.role)}</td><td>${at(f.at.x - box.minX)}</td><td>${at(f.at.y - box.minY)}</td></tr>`,
      );
    })
    .join('');
  const j = o.job;
  const title = `Install sheet: ${o.name}`;
  const body = `<h1>${esc(title)}</h1>
<div class="cols">
${
  j
    ? `<div><div class="muted">Job ${esc(j.number)}</div><strong>${esc(j.title)}</strong><div>${esc(j.customer)}</div></div>
${j.site ? `<div><div class="muted">Site</div><div>${esc(j.site)}</div></div>` : ''}`
    : '<div class="muted">Not on a job yet</div>'
}
</div>
${j?.access ? `<h2>Access</h2><p class="pre">${esc(j.access)}</p>` : ''}
${o.installNotes ? `<h2>Installation notes</h2><p class="pre">${esc(o.installNotes)}</p>` : ''}
<section style="display: flex; gap: 1rem; align-items: flex-start"><figure style="flex: 3"><figcaption>Elevation (■ = fitting)</figcaption>${o.views.elevation}</figure><figure style="flex: 2"><figcaption>Plan</figcaption>${o.views.plan}</figure></section>
<h2>Finished glass sizes</h2><table><thead><tr><th>Panel</th><th>Role</th><th>Size (W × H)</th><th>Glass</th></tr></thead><tbody>${glass}</tbody></table>
${kit ? `<h2>Hardware</h2><table><thead><tr><th>Item</th><th class="num">Qty</th><th>Length</th></tr></thead><tbody>${kit}</tbody></table>` : ''}
${locations ? `<h2>Hardware locations</h2><p class="muted">Centre of each fitting, from the bottom-left corner of its glass.</p><table><thead><tr><th>Panel</th><th>Fitting</th><th>From left</th><th>Up from bottom</th></tr></thead><tbody>${locations}</tbody></table>` : ''}`;
  return layout(b, title, body);
}
