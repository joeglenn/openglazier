import { DEFAULT_RULES, type Panel, type SolveContext } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  solveById,
  TEMPLATE_20x30,
} from '@openglazier/core/design-modules';
import { rect, type CutoutDef } from '@openglazier/core/geometry';
import { describe, expect, it } from 'vitest';
import { drawPanelSvg, type DrawingOptions } from './svg.js';

const IN = 8128;
const ctx: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const [panel20x30] = solveById('test-panel', TEMPLATE_20x30, ctx).panels;
if (!panel20x30) throw new Error('test-panel gave no panel');
const opts: DrawingOptions = { units: 'imperial', showCutouts: true };
const slot: CutoutDef = { id: 'slot', name: 'Slot', shape: rect(4 * IN, IN) };

const featured: Panel = {
  ...panel20x30,
  id: 'p<2>',
  edgework: ['flat-polish', 'none', 'pencil', 'none'],
  features: [
    { kind: 'hole', id: 'h1', center: { x: 3 * IN, y: 27 * IN }, diameterTicks: IN / 2 },
    {
      kind: 'notch',
      id: 'n1',
      edge: 0,
      offsetTicks: 2 * IN,
      widthTicks: 2 * IN,
      depthTicks: IN,
      radiusTicks: IN / 4,
    },
    { kind: 'cutout', id: 'k1', defId: 'slot', at: { x: 8 * IN, y: 10 * IN }, rotation: 90 },
  ],
};

describe('drawPanelSvg', () => {
  it('golden SVG for the 20"×30" template', async () => {
    await expect(drawPanelSvg(panel20x30, opts)).toMatchFileSnapshot('__golden__/20x30.svg');
  });

  it('the drawing labels the cut size with formatCut', () => {
    const svg = drawPanelSvg(panel20x30, opts);
    expect(svg).toContain('>20"<');
    expect(svg).toContain('>30"<');
    expect(drawPanelSvg(panel20x30, { ...opts, units: 'metric' })).toContain('>508 mm<');
  });

  it('cut sizes round down', () => {
    const p = { ...panel20x30, cutSize: { widthTicks: 20 * IN + 254, heightTicks: 30 * IN } };
    expect(drawPanelSvg(p, opts)).toContain('>20"<');
  });

  it('draws arcs, holes dimensioned from the nearest corner, notches, cutouts and the edgework legend', () => {
    const svg = drawPanelSvg(featured, { ...opts, cutouts: new Map([['slot', slot]]) });
    // A notch makes the outline come from clipping, which tessellates arcs; without one, arcs stay true.
    const arched: Panel = {
      ...featured,
      shape: {
        outer: {
          vertices: panel20x30.shape.outer.vertices.map((v, i) => ({
            ...v,
            bulge: i === 2 ? 0.25 : 0,
          })),
        },
        holes: [rect(IN, IN, { x: 10 * IN, y: 20 * IN }).outer],
      },
    };
    const archedSvg = drawPanelSvg({ ...arched, features: [] }, opts);
    expect(archedSvg).toMatch(/ A [\d.]+ [\d.]+ 0 0 0 /);
    expect(archedSvg.match(/class="cut"/g)).toHaveLength(2);
    expect(drawPanelSvg(arched, opts)).not.toMatch(/ A /);
    expect(svg).toContain('<circle class="hole"');
    expect(svg).toContain('>Hole 1: ⌀1/2" @ 3", 3"<'); // top-left corner of a 20" × 30" panel
    expect(svg).toContain('class="cutout"');
    expect(svg).toContain('>Edge 1: flat-polish<');
    expect(svg).toContain('>Edge 3: pencil<');
    expect(svg).not.toContain('Edge 2');
    expect(svg).toContain('p&lt;2&gt;');
  });

  it('normalises rings first, so a duplicate vertex draws no zero-length segment', () => {
    const [a, b, c, d] = rect(IN, IN, { x: 5 * IN, y: 5 * IN }).outer.vertices;
    if (!a || !b || !c || !d) throw new Error('need 4 vertices');
    const p: Panel = {
      ...panel20x30,
      shape: { ...panel20x30.shape, holes: [{ vertices: [a, a, d, c, c, b] }] },
    };
    const paths = [...drawPanelSvg(p, opts).matchAll(/ d="([^"]*)"/g)].map((m) => m[1] ?? '');
    for (const path of paths) {
      const points = path.match(/-?[\d.]+ -?[\d.]+/g) ?? [];
      points.forEach((pt, i) => {
        expect(pt).not.toBe(points[i + 1]);
      });
    }
    expect(paths).toHaveLength(2);
  });

  it('showCutouts: false (or an unknown def) leaves cutouts off', () => {
    expect(
      drawPanelSvg(featured, { ...opts, showCutouts: false, cutouts: new Map([['slot', slot]]) }),
    ).not.toContain('class="cutout"');
    expect(drawPanelSvg(featured, opts)).not.toContain('class="cutout"');
  });
});

// The owner saw panel labels cut off and too small to read once a drawing was scaled into a PDF.
const viewBox = (svg: string) => {
  const m = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
  const [x = 0, y = 0, w = 0, h = 0] = (m?.slice(1) ?? []).map(Number);
  return { x, y, w, h };
};
const fontSize = (svg: string) => Number(/<svg [^>]*font-size="([\d.]+)"/.exec(svg)?.[1]);
/** Every text's box at ~0.6 em a character, ascent 0.8 em, descent 0.2 em; rotate(-90) turns it. */
const textBoxes = (svg: string) => {
  const root = fontSize(svg);
  return [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"([^>]*)>([^<]*)<\/text>/g)].map(
    ([, xs, ys, attrs = '', body = '']) => {
      const [x, y] = [Number(xs), Number(ys)];
      const fs = Number(/font-size="([\d.]+)"/.exec(attrs)?.[1] ?? root);
      const len = 0.6 * fs * body.replace(/&[a-z]+;/g, '_').length;
      const shift = /text-anchor="(\w+)"/.exec(attrs)?.[1];
      const [a, b] =
        shift === 'middle' ? [-len / 2, len / 2] : shift === 'end' ? [-len, 0] : [0, len];
      return attrs.includes('rotate(-90')
        ? { body, x0: x - 0.8 * fs, x1: x + 0.2 * fs, y0: y - b, y1: y - a }
        : { body, x0: x + a, x1: x + b, y0: y - 0.8 * fs, y1: y + 0.2 * fs };
    },
  );
};
const entrancePanels = DESIGN_MODULES.entrance
  .templates()
  .flatMap((t) =>
    solveById('entrance', t.input, { ...ctx, rules: DESIGN_DEFAULT_RULES }).panels.map(
      (p) => [`${t.id} ${p.id}`, p] as const,
    ),
  );
const small: Panel = {
  ...panel20x30,
  shape: rect(4 * IN, 3 * IN),
  cutSize: { widthTicks: 4 * IN, heightTicks: 3 * IN },
  features: [{ kind: 'hole', id: 'h1', center: { x: 3 * IN, y: IN }, diameterTicks: IN / 2 }],
};
const CASES: readonly (readonly [string, Panel])[] = [
  ['20x30', panel20x30],
  ['featured', featured],
  ['4" × 3" with a hole by its edge', small],
  ...entrancePanels,
];

describe('drawPanelSvg fits its labels', () => {
  it.each(CASES)('%s: every label is inside the viewBox, with a matching size', (_, p) => {
    const svg = drawPanelSvg(p, opts);
    const vb = viewBox(svg);
    const boxes = textBoxes(svg);
    expect(boxes.length).toBeGreaterThan(2);
    const out = boxes.filter(
      (t) => t.x0 < vb.x || t.x1 > vb.x + vb.w || t.y0 < vb.y || t.y1 > vb.y + vb.h,
    );
    expect(out.map((t) => t.body)).toEqual([]);
    // width/height give every engine the drawing's aspect ratio, so an <img> never crops it.
    expect(svg).toContain(`width="${String(vb.w)}" height="${String(vb.h)}"`);
    // Dimension lines are stroked; their text is filled, not outlined.
    expect(svg).toContain('line.dim{fill:none');
  });

  it.each(CASES)('%s: the text is large for the drawing', (_, p) => {
    const svg = drawPanelSvg(p, opts);
    const { w, h } = viewBox(svg);
    // At least 1/32 of the drawing: ~9 px when it is drawn 300 px across.
    expect(fontSize(svg)).toBeGreaterThanOrEqual(Math.max(w, h) / 32);
  });
});
