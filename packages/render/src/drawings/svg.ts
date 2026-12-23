import type { Panel } from '@openglazier/core/design-engine';
import {
  arcOf,
  bbox,
  edges,
  normalise,
  placeCutout,
  type CutoutDef,
  type Ring,
} from '@openglazier/core/geometry';
import { formatCut, formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { cutOutline } from '../outline.js';

export interface DrawingOptions {
  readonly units: UnitSystem;
  readonly showCutouts: boolean;
  /** Needed to draw cutouts; without a def a cutout is left off. */
  readonly cutouts?: ReadonlyMap<string, CutoutDef>;
}

/** 1 SVG unit = 1/16". */
export const TICKS_PER_UNIT = 508;
export const num = (ticks: number) =>
  String(Math.round((ticks / TICKS_PER_UNIT) * 1000) / 1000 || 0);
// SVG y runs down; ours runs up.
const X = num;
const Y = (ticks: number) => num(-ticks);

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function pathData(r: Ring): string {
  const [first] = r.vertices;
  if (!first) return '';
  const segments = edges(r.vertices).map(([a, b]) => {
    if (a.bulge === 0) return `L ${X(b.x)} ${Y(b.y)}`;
    const radius = num(arcOf(a, b, a.bulge).r);
    // Flipping y turns counter-clockwise (bulge > 0) into SVG's negative sweep.
    return `A ${radius} ${radius} 0 ${Math.abs(a.bulge) > 1 ? 1 : 0} ${a.bulge > 0 ? 0 : 1} ${X(b.x)} ${Y(b.y)}`;
  });
  // Z draws the closing edge when it is straight.
  if (r.vertices.at(-1)?.bulge === 0) segments.pop();
  return `M ${X(first.x)} ${Y(first.y)} ${segments.join(' ')} Z`;
}

/**
 * Shop drawing: outline, holes, cutouts, overall cut-size dimensions, hole callouts, edgework legend.
 * Text scales with the panel (1/20 of its larger side) and the viewBox grows to hold every label,
 * so a small panel or a drawing shrunk into a PDF stays readable and nothing is cut off.
 */
export function drawPanelSvg(p: Panel, opts: DrawingOptions): string {
  const b = bbox(p.shape);
  const fs = Math.max(b.maxX - b.minX, b.maxY - b.minY, 16 * TICKS_PER_UNIT) / 20;
  const wide = b.maxX - b.minX >= b.maxY - b.minY;
  const midX = (b.minX + b.maxX) / 2;
  const ext = { minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY };
  const grow = (x0: number, x1: number, y0: number, y1: number) => {
    ext.minX = Math.min(ext.minX, x0);
    ext.maxX = Math.max(ext.maxX, x1);
    ext.minY = Math.min(ext.minY, y0);
    ext.maxY = Math.max(ext.maxY, y1);
  };
  /** A label with its baseline at y, `k` em of the drawing's text; its box (~0.6 em a character) joins the extent. */
  const text = (
    x: number,
    y: number,
    s: string,
    cls: string,
    anchor: 'start' | 'middle' | 'end',
    k = 1,
  ) => {
    const len = 0.6 * k * fs * s.length;
    const x0 = x - { start: 0, middle: len / 2, end: len }[anchor];
    grow(x0, x0 + len, y - 0.2 * k * fs, y + 0.8 * k * fs);
    const a = anchor === 'start' ? '' : ` text-anchor="${anchor}"`;
    const size = k === 1 ? '' : ` font-size="${num(k * fs)}"`;
    return `<text x="${X(x)}" y="${Y(y)}" class="${cls}"${a}${size}>${esc(s)}</text>`;
  };

  const midY = (b.minY + b.maxY) / 2;
  const dimY = b.minY - fs;
  const dimX = b.minX - fs;
  const els: string[] = [
    `<path class="cut" d="${pathData(cutOutline(p))}"/>`,
    ...normalise(p.shape).holes.map((h) => `<path class="cut" d="${pathData(h)}"/>`),
  ];
  // Edgework, then each hole by its number: a list never overlaps, however close the holes are.
  const notes = p.edgework.flatMap((kind, i) =>
    kind === 'none' ? [] : [`Edge ${String(i + 1)}: ${kind}`],
  );

  let holes = 0;
  for (const f of p.features) {
    if (f.kind === 'hole') {
      const { x, y } = f.center;
      const r = f.diameterTicks / 2;
      const dx = Math.min(x - b.minX, b.maxX - x);
      const dy = Math.min(y - b.minY, b.maxY - y);
      const n = String(++holes);
      notes.push(
        `Hole ${n}: ⌀${formatMeasured(f.diameterTicks, 32, opts.units)} @ ${formatMeasured(dx, 32, opts.units)}, ${formatMeasured(dy, 32, opts.units)}`,
      );
      const right = x > midX; // the number reads into the glass, not off its edge
      els.push(
        `<circle class="hole" cx="${X(x)}" cy="${Y(y)}" r="${num(r)}"/>`,
        text(right ? x - r : x + r, y + r, n, 'callout', right ? 'end' : 'start', 0.6),
      );
    }
    const def = f.kind === 'cutout' && opts.showCutouts ? opts.cutouts?.get(f.defId) : undefined;
    if (f.kind === 'cutout' && def) {
      els.push(`<path class="cutout" d="${pathData(placeCutout(f, def).outer)}"/>`);
    }
  }

  const height = formatCut(p.cutSize.heightTicks, 16, opts.units);
  // Rotated -90° about its baseline point: it reads upward, its glyphs rising to the left.
  const hx = dimX - 0.3 * fs;
  grow(
    hx - 0.8 * fs,
    hx + 0.2 * fs,
    midY - 0.3 * fs * height.length,
    midY + 0.3 * fs * height.length,
  );
  els.push(
    `<line class="dim" x1="${X(b.minX)}" y1="${Y(dimY)}" x2="${X(b.maxX)}" y2="${Y(dimY)}"/>`,
    text(midX, dimY - 1.1 * fs, formatCut(p.cutSize.widthTicks, 16, opts.units), 'dim', 'middle'),
    `<line class="dim" x1="${X(dimX)}" y1="${Y(b.minY)}" x2="${X(dimX)}" y2="${Y(b.maxY)}"/>`,
    `<text x="${X(hx)}" y="${Y(midY)}" class="dim" text-anchor="middle" transform="rotate(-90 ${X(hx)} ${Y(midY)})">${esc(height)}</text>`,
    // Above the panel and any hole number poking over its top edge.
    text(b.minX, ext.maxY + 0.4 * fs, `Panel ${p.id}`, 'title', 'start'),
    // Beside a tall panel, under a wide one: the drawing stays near the panel's own shape.
    ...notes.map((note, i) =>
      wide
        ? text(b.minX, b.minY - (3.5 + 1.2 * i) * fs, note, 'legend', 'start')
        : text(b.maxX + fs, b.maxY - (i + 1) * 1.2 * fs, note, 'legend', 'start'),
    ),
  );

  const pad = fs / 2;
  const [w, h] = [num(ext.maxX - ext.minX + 2 * pad), num(ext.maxY - ext.minY + 2 * pad)];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X(ext.minX - pad)} ${Y(ext.maxY + pad)} ${w} ${h}" width="${w}" height="${h}" font-size="${num(fs)}">`,
    // Lines thicken with the drawing too, so a scaled-down door is not drawn in hairlines.
    `  <style>.cut,.hole,.cutout,line.dim{fill:none;stroke:black;stroke-width:${num(fs / 16)}}</style>`,
    ...els.map((e) => `  ${e}`),
    '</svg>',
    '',
  ].join('\n');
}
