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
  '.cut{fill:#dff3ea;stroke:black}.hw{fill:#222}';
const HW = 8 * TICKS_PER_UNIT; // half a 1" fitting marker

function extent(points: readonly Vec2[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return xs.length
    ? { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    : { minX: 0, maxX: 0, minY: 0, maxY: 0 };
}

/** `scale` grows the text and glass lines for drawings much larger than a shower. */
function svg(points: readonly Vec2[], els: readonly string[], scale = 1): string {
  const { minX, maxX, minY, maxY } = extent(points);
  const [w, h] = [num(maxX - minX + 2 * MARGIN), num(maxY - minY + 2 * MARGIN)];
  // width/height give the drawing an intrinsic aspect ratio, so an <img> scales it whole.
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X(minX - MARGIN)} ${Y(maxY + MARGIN)} ${w} ${h}" width="${w}" height="${h}" font-size="${String(Math.round(40 * scale))}">`,
    `  <style>${STYLE}${scale > 1 ? `.glass{stroke-width:${String(Math.round(6 * scale))}}` : ''}</style>`,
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
    if (!h || h.axis[0].x !== h.axis[1].x) continue; // a top-hung transom swings out of the plan
    const len = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y);
    // The hinge axis is in panel-local x; local 0 is the segment's `from` end.
    const [pivot, free] = h.axis[0].x <= len / 2 ? [s.from, s.to] : [s.to, s.from];
    const deg = h.swingDeg ?? 90;
    const a = (deg * Math.PI) / 180;
    const [vx, vy] = [free.x - pivot.x, free.y - pivot.y];
    const turn = (t: number) => ({
      x: pivot.x + vx * Math.cos(t) - vy * Math.sin(t),
      y: pivot.y + vx * Math.sin(t) + vy * Math.cos(t),
    });
    const open = turn(a);
    // Points along the sweep, so the view holds the arc's bulge as well as its ends.
    for (let k = 1; k <= 8; k++) points.push(turn((a * k) / 8));
    // The y flip turns a counter-clockwise swing into SVG's negative sweep.
    els.push(
      `<line class="swing" x1="${X(pivot.x)}" y1="${Y(pivot.y)}" x2="${X(open.x)}" y2="${Y(open.y)}"/>`,
      `<path class="swing" d="M ${X(free.x)} ${Y(free.y)} A ${num(len)} ${num(len)} 0 0 ${deg > 0 ? 0 : 1} ${X(open.x)} ${Y(open.y)}"/>`,
    );
  }
  // Sized for a shower up to 60" across; a deck or fence plan scales up so it stays readable.
  const e = extent([...points, ...(r.plan.labels ?? []).map((l) => l.at)]);
  const scale = Math.max(1, Math.max(e.maxX - e.minX, e.maxY - e.minY) / (60 * TICKS_PER_INCH));
  const em = 40 * scale * TICKS_PER_UNIT;
  for (const l of r.plan.labels ?? []) {
    // The text's box (one em tall above the baseline, about an em wide), so it stays in view.
    points.push({ x: l.at.x - em / 2, y: l.at.y }, { x: l.at.x + em / 2, y: l.at.y + em });
    els.push(
      `<text class="label" x="${X(l.at.x)}" y="${Y(l.at.y)}" text-anchor="middle">${esc(l.text)}</text>`,
    );
  }
  return svg(points, els, scale);
}

/** Front view: each panel's cut outline seen from the room, with its cut size if it faces front. */
export function drawElevationSvg(r: DesignResult, opts: ViewOptions): string {
  const placed = new Map(r.scene.panels.map((s) => [s.panelId, s]));
  const points: Vec2[] = [];
  const els: string[] = [];
  const marks: string[] = [];
  const labels: { x: number; y: number; w: number; h: number; lines: [string, string] }[] = [];
  for (const p of r.panels) {
    const s = placed.get(p.id);
    if (!s) continue;
    const m = s.transform;
    const [m0 = 1, m1 = 0, , , m4 = 0, m5 = 1] = m;
    const [tx = 0, ty = 0] = [m[12], m[13]].map((v) => (v ?? 0) * TICKS_PER_INCH);
    // Column-major 4×4 in inches; drop z to look from the front.
    const front = (v: Vec2) => ({ x: m0 * v.x + m4 * v.y + tx, y: m1 * v.x + m5 * v.y + ty });
    const pts = tessellate(cutOutline(p)).map(front);
    points.push(...pts);
    els.push(`<path class="cut" d="M ${pts.map((v) => `${X(v.x)} ${Y(v.y)}`).join(' L ')} Z"/>`);
    for (const f of s.fittings ?? []) {
      const c = front(f.at);
      marks.push(
        `<rect class="hw" x="${X(c.x - HW)}" y="${Y(c.y + HW)}" width="${num(2 * HW)}" height="${num(2 * HW)}"/>`,
      );
    }
    if (Math.abs(m0) < 0.5) continue; // seen edge-on: no room for a label
    const xs = pts.map((v) => v.x);
    const ys = pts.map((v) => v.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    labels.push({
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      w: x1 - x0,
      h: y1 - y0,
      lines: [
        formatCut(p.cutSize.widthTicks, 16, opts.units),
        `× ${formatCut(p.cutSize.heightTicks, 16, opts.units)}`,
      ],
    });
  }
  els.push(...marks); // over every outline, so a neighbour never hides a fitting
  // Text scales with the drawing (1/16 of its larger side), shrunk only to fit its panel: two
  // lines at ~0.6 em per character.
  const e = extent(points);
  const big = Math.max(e.maxX - e.minX, e.maxY - e.minY) / 16;
  for (const l of labels) {
    const chars = Math.max(...l.lines.map((t) => t.length));
    const fs = Math.min(big, (0.9 * l.w) / (0.6 * chars), l.h / 2.6);
    const [x, size] = [X(l.x), num(fs)];
    els.push(
      `<text class="dim" x="${x}" y="${Y(l.y)}" font-size="${size}" text-anchor="middle">` +
        `<tspan x="${x}" dy="-0.2em">${esc(l.lines[0])}</tspan><tspan x="${x}" dy="1.2em">${esc(l.lines[1])}</tspan></text>`,
    );
  }
  return svg(points, els);
}
