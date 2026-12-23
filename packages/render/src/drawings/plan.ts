import type { DesignResult } from '@openglazier/core/design-engine';
import { tessellate, type Vec2 } from '@openglazier/core/geometry';
import { TICKS_PER_INCH, formatCut, type UnitSystem } from '@openglazier/core/units';
import { cutOutline } from '../outline.js';
import { TICKS_PER_UNIT, esc, num } from './svg.js';

export interface ViewOptions {
  readonly units: UnitSystem;
}

const MARGIN = 24 * TICKS_PER_UNIT; // 1½"
// SVG y runs down; ours runs up (elevation) or back into the shower (plan, so the room is below).
const X = num;
const Y = (ticks: number) => num(-ticks);
const STYLE =
  '.glass{stroke:#0b3d4f;stroke-width:6}.swing{fill:none;stroke:#555;stroke-dasharray:6 4}' +
  '.cut{fill:#dff3ea;stroke:black}';

function svg(points: readonly Vec2[], els: readonly string[]): string {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, maxX, minY, maxY] = xs.length
    ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    : [0, 0, 0, 0];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X(minX - MARGIN)} ${Y(maxY + MARGIN)} ${num(maxX - minX + 2 * MARGIN)} ${num(maxY - minY + 2 * MARGIN)}" font-size="40">`,
    `  <style>${STYLE}</style>`,
    ...els.map((e) => `  ${e}`),
    '</svg>',
    '',
  ].join('\n');
}

/** Top view: a line per panel and each door's swing arc, from its hinge to fully open. */
export function drawPlanSvg(r: DesignResult): string {
  const hinges = new Map(r.scene.panels.flatMap((s) => (s.hinge ? [[s.panelId, s.hinge]] : [])));
  const points: Vec2[] = [];
  const els: string[] = [];
  for (const s of r.plan.segments) {
    points.push(s.from, s.to);
    els.push(
      `<line class="glass" x1="${X(s.from.x)}" y1="${Y(s.from.y)}" x2="${X(s.to.x)}" y2="${Y(s.to.y)}"/>`,
    );
    const h = hinges.get(s.panelId);
    if (!h) continue;
    const len = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y);
    // The hinge axis is in panel-local x; local 0 is the segment's `from` end.
    const [pivot, free] = h.axis[0].x <= len / 2 ? [s.from, s.to] : [s.to, s.from];
    const deg = h.swingDeg ?? 90;
    const a = (deg * Math.PI) / 180;
    const [vx, vy] = [free.x - pivot.x, free.y - pivot.y];
    const open = {
      x: pivot.x + vx * Math.cos(a) - vy * Math.sin(a),
      y: pivot.y + vx * Math.sin(a) + vy * Math.cos(a),
    };
    points.push(open);
    // The y flip turns a counter-clockwise swing into SVG's negative sweep.
    els.push(
      `<line class="swing" x1="${X(pivot.x)}" y1="${Y(pivot.y)}" x2="${X(open.x)}" y2="${Y(open.y)}"/>`,
      `<path class="swing" d="M ${X(free.x)} ${Y(free.y)} A ${num(len)} ${num(len)} 0 0 ${deg > 0 ? 0 : 1} ${X(open.x)} ${Y(open.y)}"/>`,
    );
  }
  return svg(points, els);
}

/** Front view: each panel's cut outline seen from the room, with its cut size if it faces front. */
export function drawElevationSvg(r: DesignResult, opts: ViewOptions): string {
  const transforms = new Map(r.scene.panels.map((s) => [s.panelId, s.transform]));
  const points: Vec2[] = [];
  const els: string[] = [];
  for (const p of r.panels) {
    const m = transforms.get(p.id);
    if (!m) continue;
    const [m0 = 1, m1 = 0, , , m4 = 0, m5 = 1] = m;
    const [tx = 0, ty = 0] = [m[12], m[13]].map((v) => (v ?? 0) * TICKS_PER_INCH);
    // Column-major 4×4 in inches; drop z to look from the front.
    const pts = tessellate(cutOutline(p)).map((v) => ({
      x: m0 * v.x + m4 * v.y + tx,
      y: m1 * v.x + m5 * v.y + ty,
    }));
    points.push(...pts);
    els.push(`<path class="cut" d="M ${pts.map((v) => `${X(v.x)} ${Y(v.y)}`).join(' L ')} Z"/>`);
    if (Math.abs(m0) < 0.5) continue; // seen edge-on: no room for a label
    const xs = pts.map((v) => v.x);
    const ys = pts.map((v) => v.y);
    const size = `${formatCut(p.cutSize.widthTicks, 16, opts.units)} × ${formatCut(p.cutSize.heightTicks, 16, opts.units)}`;
    els.push(
      `<text class="dim" x="${X((Math.min(...xs) + Math.max(...xs)) / 2)}" y="${Y((Math.min(...ys) + Math.max(...ys)) / 2)}" text-anchor="middle">${esc(size)}</text>`,
    );
  }
  return svg(points, els);
}
