import type { Panel } from '@openglazier/core/design-engine';
import { rect, type CutoutDef, type Ring } from '@openglazier/core/geometry';
import dxfParser from 'dxf-parser';
import { describe, expect, it } from 'vitest';
import { writeDxf } from './writer.js';

const IN = 8128;
// dxf-parser's CJS build exports the class itself, but its types describe an ES module namespace.
const DxfParser = dxfParser as unknown as typeof dxfParser.default;

const panel20x30WithArch: Panel = {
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
    holes: [],
  },
  glass: { type: 'clear', thicknessTicks: 3048 },
  edgework: [],
  features: [
    { kind: 'hole', id: 'h1', center: { x: 3 * IN, y: 3 * IN }, diameterTicks: IN / 2 },
    { kind: 'cutout', id: 'k1', defId: 'slot', at: { x: 8 * IN, y: 10 * IN }, rotation: 0 },
  ],
  cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN + 254 },
};
const cutouts = new Map<string, CutoutDef>([
  ['slot', { id: 'slot', name: 'Slot', shape: rect(4 * IN, IN) }],
]);

interface ParsedEntity {
  readonly type: string;
  readonly layer: string;
  readonly vertices?: readonly { x: number; y: number; bulge?: number }[];
  readonly center?: { x: number; y: number };
  readonly radius?: number;
  readonly text?: string;
}

function parse(dxf: string): readonly ParsedEntity[] {
  const parsed = new DxfParser().parseSync(dxf) as unknown as { entities: ParsedEntity[] } | null;
  if (!parsed) throw new Error('dxf-parser returned nothing');
  return parsed.entities;
}

function maxVertexErrorTicks(e: ParsedEntity | undefined, ring: Ring): number {
  const got = e?.vertices ?? [];
  expect(got).toHaveLength(ring.vertices.length);
  return Math.max(
    ...ring.vertices.map((v, i) => {
      const g = got[i] ?? { x: Infinity, y: Infinity };
      expect(g.bulge ?? 0).toBeCloseTo(v.bulge, 6);
      return Math.max(Math.abs(g.x * IN - v.x), Math.abs(g.y * IN - v.y));
    }),
  );
}

describe('writeDxf', () => {
  it('round-trips through dxf-parser within 1 tick', () => {
    const entities = parse(writeDxf([panel20x30WithArch], { includeCutouts: true, cutouts }));
    const poly = entities.find((e) => e.layer === 'CUT');
    expect(poly?.type).toBe('LWPOLYLINE');
    expect(maxVertexErrorTicks(poly, panel20x30WithArch.shape.outer)).toBeLessThanOrEqual(1);
    const hole = entities.find((e) => e.layer === 'HOLES');
    expect([hole?.type, hole?.center, hole?.radius]).toEqual(['CIRCLE', { x: 3, y: 3 }, 0.25]);
    expect(entities.find((e) => e.layer === 'CUTOUTS')?.vertices).toHaveLength(4);
    expect(entities.find((e) => e.layer === 'TEXT')?.text).toBe('p1 20" x 30"');
  });

  it('declares inches and the five layers', () => {
    const dxf = writeDxf([panel20x30WithArch], { includeCutouts: true });
    expect(dxf).toMatch(/\$INSUNITS\n70\n1\n/);
    expect(dxf).toMatch(/\$ACADVER\n1\nAC1015\n/);
    // ezdxf's audit repairs a LAYER table head without a handle (fix 110).
    expect(dxf).toMatch(/0\nTABLE\n2\nLAYER\n5\n\w+\n/);
    for (const layer of ['CUT', 'HOLES', 'CUTOUTS', 'DIMS', 'TEXT'])
      expect(dxf).toContain(`LAYER\n2\n${layer}\n`);
  });

  it('includeCutouts:false writes no CUTOUTS entities', () => {
    const entities = parse(writeDxf([panel20x30WithArch], { includeCutouts: false, cutouts }));
    expect(entities.filter((e) => e.layer === 'CUTOUTS')).toEqual([]);
  });

  it('a ring with a duplicate vertex writes no zero-length segment', () => {
    const [a, b, c, d] = panel20x30WithArch.shape.outer.vertices;
    if (!a || !b || !c || !d) throw new Error('need 4 vertices');
    const dup: Panel = {
      ...panel20x30WithArch,
      features: [],
      shape: { outer: { vertices: [a, b, b, c, d, a] }, holes: [{ vertices: [b, b] }] },
    };
    const entities = parse(writeDxf([dup], { includeCutouts: true }));
    const polys = entities.filter((e) => e.type === 'LWPOLYLINE');
    expect(polys).toHaveLength(1);
    const v = polys[0]?.vertices ?? [];
    expect(v).toHaveLength(4);
    v.forEach((p, i) => {
      const q = v[(i + 1) % v.length];
      expect(p.x === q?.x && p.y === q.y).toBe(false);
    });
  });

  it('lays several panels out side by side without overlap', () => {
    const entities = parse(
      writeDxf([panel20x30WithArch, { ...panel20x30WithArch, id: 'p2' }], {
        includeCutouts: false,
      }),
    );
    const cuts = entities.filter((e) => e.layer === 'CUT');
    const minX = (e: ParsedEntity | undefined) => Math.min(...(e?.vertices ?? []).map((v) => v.x));
    expect(minX(cuts[1])).toBeGreaterThan(20);
  });

  it('golden DXF for the 20"×30" template', async () => {
    const plain: Panel = { ...panel20x30WithArch, shape: rect(20 * IN, 30 * IN), features: [] };
    await expect(writeDxf([plain], { includeCutouts: true })).toMatchFileSnapshot(
      '__golden__/20x30.dxf',
    );
  });
});
