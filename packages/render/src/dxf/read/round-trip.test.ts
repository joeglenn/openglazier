import type { Panel } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  solveById,
} from '@openglazier/core/design-modules';
import { bbox, normalise, rect, type Ring } from '@openglazier/core/geometry';
import { describe, expect, it } from 'vitest';
import { cutOutline } from '../../outline.js';
import { writeDxf } from '../writer.js';
import { OPENGLAZIER_DXF_PROFILE, readDxf } from './index.js';

const IN = 8128;
const ctx = {
  rules: DESIGN_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
} as const;
const opts = { includeCutouts: true, cutouts: GENERIC_SHOWER_CATALOG.cutouts } as const;

/** Each vertex within `ticks`, each bulge within 1e-9, same order. */
function expectRingWithin(got: Ring | undefined, want: Ring, ticks: number) {
  expect(got?.vertices).toHaveLength(want.vertices.length);
  want.vertices.forEach((w, i) => {
    const g = got?.vertices[i] ?? { x: NaN, y: NaN, bulge: NaN };
    expect(Math.abs(g.x - w.x), `vertex ${String(i)} x`).toBeLessThanOrEqual(ticks);
    expect(Math.abs(g.y - w.y), `vertex ${String(i)} y`).toBeLessThanOrEqual(ticks);
    expect(Math.abs(g.bulge - w.bulge), `vertex ${String(i)} bulge`).toBeLessThanOrEqual(1e-9);
  });
}

/** writeDxf → readDxf on every panel: outline, shape holes, drilled holes and catalogue cut-outs. */
function expectRoundTrip(panels: readonly Panel[]) {
  const read = readDxf(writeDxf(panels, opts), OPENGLAZIER_DXF_PROFILE);
  expect(read.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(read.pieces).toHaveLength(panels.length);
  panels.forEach((p, i) => {
    const piece = read.pieces[i];
    const outline = cutOutline(p);
    const { minX, minY } = bbox({ outer: outline, holes: [] });
    const move = (r: Ring): Ring => ({
      vertices: r.vertices.map((v) => ({ ...v, x: v.x - minX, y: v.y - minY })),
    });
    expectRingWithin(piece?.outer, normalise({ outer: move(outline), holes: [] }).outer, 1);
    const holes = p.features.flatMap((f) =>
      f.kind === 'hole'
        ? [
            {
              center: { x: f.center.x - minX, y: f.center.y - minY },
              diameterTicks: f.diameterTicks,
            },
          ]
        : [],
    );
    expect(piece?.holes).toEqual(holes);
    const cutouts = p.features.filter((f) => f.kind === 'cutout' && opts.cutouts.has(f.defId));
    expect(piece?.cutouts).toHaveLength(p.shape.holes.length + cutouts.length);
  });
}

const templatePanels = (moduleId: 'flat-glass' | 'shower' | 'entrance' | 'railing') =>
  DESIGN_MODULES[moduleId].templates().map((t) => {
    const r = solveById(moduleId, t.input, ctx);
    return [t.id, r.panels] as const;
  });

describe('writeDxf → readDxf round trip', () => {
  it('outer with a bulge, a shape hole, a drilled hole and a catalogue cut-out, within 1 tick', () => {
    const panel: Panel = {
      id: 'p1',
      role: 'lite',
      shape: {
        outer: {
          vertices: [
            { x: 0, y: 0, bulge: 0 },
            { x: 20 * IN, y: 0, bulge: 0 },
            { x: 20 * IN, y: 30 * IN, bulge: 0.5 },
            { x: 0, y: 30 * IN, bulge: 0 },
          ],
        },
        holes: [
          {
            vertices: [
              { x: 12 * IN, y: 20 * IN, bulge: 0 },
              { x: 12 * IN, y: 22 * IN, bulge: 0 },
              { x: 16 * IN, y: 22 * IN, bulge: 0 },
              { x: 16 * IN, y: 20 * IN, bulge: 0 },
            ],
          },
        ],
      },
      glass: { type: 'clear', thicknessTicks: 3048 },
      edgework: [],
      features: [
        { kind: 'hole', id: 'h1', center: { x: 3 * IN, y: 3 * IN }, diameterTicks: IN / 2 },
        { kind: 'cutout', id: 'k1', defId: 'slot', at: { x: 8 * IN, y: 10 * IN }, rotation: 0 },
      ],
      cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
    };
    const cutouts = new Map([['slot', { id: 'slot', name: 'Slot', shape: rect(4 * IN, IN) }]]);
    const [p, ...rest] = readDxf(
      writeDxf([panel], { includeCutouts: true, cutouts }),
      OPENGLAZIER_DXF_PROFILE,
    ).pieces;
    expect(rest).toEqual([]);
    expectRingWithin(p?.outer, normalise(panel.shape).outer, 1);
    expect(p?.holes).toEqual([{ center: { x: 3 * IN, y: 3 * IN }, diameterTicks: IN / 2 }]);
    expect(p?.cutouts).toHaveLength(2); // the shape hole (CUT, nested) and the slot (CUTOUTS)
  });

  it.each(templatePanels('flat-glass'))('flat-glass template %s', (_, panels) => {
    expectRoundTrip(panels);
  });

  it.each(templatePanels('shower'))('shower template %s', (_, panels) => {
    expectRoundTrip(panels);
  });

  it.each(templatePanels('entrance'))('entrance template %s', (_, panels) => {
    expectRoundTrip(panels);
  });

  it.each(templatePanels('railing'))('railing template %s', (_, panels) => {
    expectRoundTrip(panels);
  });

  it('golden DXF of the railing exit template (audited by scripts/dxf-audit.sh)', async () => {
    const panels = templatePanels('railing').find(([t]) => t === 'deck-2-corners')?.[1];
    expect(panels).toHaveLength(6);
    await expect(writeDxf(panels ?? [], opts)).toMatchFileSnapshot(
      '../__golden__/railing-deck-2-corners.dxf',
    );
  });

  it('golden DXF of the entrance exit template (audited by scripts/dxf-audit.sh)', async () => {
    const panels = templatePanels('entrance').find(([t]) => t === 'door-2-sidelites-transom')?.[1];
    expect(panels).toHaveLength(4);
    await expect(writeDxf(panels ?? [], opts)).toMatchFileSnapshot(
      '../__golden__/entrance-door-2-sidelites-transom.dxf',
    );
  });

  it.each(['arch-top-mirror', 'backsplash-96x18', 'sneeze-guard-48x30'])(
    'golden DXF of flat template %s',
    async (id) => {
      const panels = templatePanels('flat-glass').find(([t]) => t === id)?.[1] ?? [];
      expect(panels.length).toBeGreaterThan(0);
      await expect(writeDxf(panels, opts)).toMatchFileSnapshot(`../__golden__/flat-${id}.dxf`);
    },
  );
});
