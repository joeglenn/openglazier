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
const MARGIN = 48; // 3", room for the dimensions and legend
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

const text = (x: number, y: number, s: string, extra = '') =>
  `<text x="${X(x)}" y="${Y(y)}"${extra}>${esc(s)}</text>`;

/** Shop drawing: outline, holes, cutouts, overall cut-size dimensions, hole callouts, edgework legend. */
export function drawPanelSvg(p: Panel, opts: DrawingOptions): string {
  const b = bbox(p.shape);
  const m = MARGIN * TICKS_PER_UNIT;
  const midX = (b.minX + b.maxX) / 2;
  const midY = (b.minY + b.maxY) / 2;
  const dimY = b.minY - m / 2;
  const dimX = b.minX - m / 2;
  const els: string[] = [
    `<path class="cut" d="${pathData(cutOutline(p))}"/>`,
    ...normalise(p.shape).holes.map((h) => `<path class="cut" d="${pathData(h)}"/>`),
  ];

  for (const f of p.features) {
    if (f.kind === 'hole') {
      const { x, y } = f.center;
      const dx = Math.min(x - b.minX, b.maxX - x);
      const dy = Math.min(y - b.minY, b.maxY - y);
      els.push(
        `<circle class="hole" cx="${X(x)}" cy="${Y(y)}" r="${num(f.diameterTicks / 2)}"/>`,
        text(
          x,
          y + f.diameterTicks,
          `⌀${formatMeasured(f.diameterTicks, 32, opts.units)} @ ${formatMeasured(dx, 32, opts.units)}, ${formatMeasured(dy, 32, opts.units)}`,
          ' class="callout"',
        ),
      );
    }
    const def = f.kind === 'cutout' && opts.showCutouts ? opts.cutouts?.get(f.defId) : undefined;
    if (f.kind === 'cutout' && def) {
      els.push(`<path class="cutout" d="${pathData(placeCutout(f, def).outer)}"/>`);
    }
  }

  els.push(
    `<line class="dim" x1="${X(b.minX)}" y1="${Y(dimY)}" x2="${X(b.maxX)}" y2="${Y(dimY)}"/>`,
    text(
      midX,
      dimY,
      formatCut(p.cutSize.widthTicks, 16, opts.units),
      ' class="dim" text-anchor="middle"',
    ),
    `<line class="dim" x1="${X(dimX)}" y1="${Y(b.minY)}" x2="${X(dimX)}" y2="${Y(b.maxY)}"/>`,
    text(
      dimX,
      midY,
      formatCut(p.cutSize.heightTicks, 16, opts.units),
      ` class="dim" text-anchor="middle" transform="rotate(-90 ${X(dimX)} ${Y(midY)})"`,
    ),
    text(b.minX, b.maxY + m / 2, `Panel ${p.id}`, ' class="title"'),
    ...p.edgework.flatMap((kind, i) =>
      kind === 'none'
        ? []
        : [
            text(
              b.maxX + m / 8,
              b.maxY - i * 10 * TICKS_PER_UNIT,
              `Edge ${i + 1}: ${kind}`,
              ' class="legend"',
            ),
          ],
    ),
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X(b.minX - m)} ${Y(b.maxY + m)} ${num(b.maxX - b.minX + 2 * m)} ${num(b.maxY - b.minY + 2 * m)}" font-size="8">`,
    '  <style>.cut,.hole,.cutout,.dim{fill:none;stroke:black}</style>',
    ...els.map((e) => `  ${e}`),
    '</svg>',
    '',
  ].join('\n');
}
