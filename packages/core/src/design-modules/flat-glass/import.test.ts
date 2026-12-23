import { describe, expect, it } from 'vitest';
import { rect } from '../../geometry/ring.js';
import { solveById } from '../registry.js';
import { IN } from './fixtures.test-support.js';
import { flatInputFromImport } from './import.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { FlatGlassInput } from './schema.js';

const source = { kind: 'dxf' as const, fileKey: 'ab'.repeat(32), fileName: 'kitchen.dxf' };
const opts = {
  glass: { type: 'clear', thicknessTicks: IN / 4 },
  edgework: 'pencil' as const,
  source,
};

describe('flatInputFromImport', () => {
  it('1 piece with 1 hole and 1 cut-out → custom piece dxf-1, feature h1, cutout c1, source kept', () => {
    const outer = rect(24 * IN, 30 * IN).outer;
    const cut = rect(4 * IN, 2 * IN, { x: 10 * IN, y: 14 * IN }).outer;
    const input = flatInputFromImport(
      [
        {
          outer,
          cutouts: [cut],
          holes: [{ center: { x: 6 * IN, y: 6 * IN }, diameterTicks: IN / 2 }],
        },
      ],
      opts,
    );
    expect(input).toEqual({
      mode: 'pieces',
      source,
      pieces: [
        {
          id: 'dxf-1',
          qty: 1,
          shape: { kind: 'custom', outer },
          sizeFrom: 'glass',
          glass: opts.glass,
          edgework: 'pencil',
          features: [
            { kind: 'hole', id: 'h1', center: { x: 6 * IN, y: 6 * IN }, diameterTicks: IN / 2 },
          ],
          cutouts: [{ kind: 'ring', id: 'c1', ring: cut }],
        },
      ],
    });
    expect(FlatGlassInput.parse(input)).toEqual(input);
    const r = solveById('flat-glass', input, {
      rules: FLAT_DEFAULT_RULES,
      catalog: { cutouts: new Map(), hardware: new Map() },
      units: 'imperial',
    });
    expect(r.diagnostics).toEqual([]);
    expect(r.panels[0]?.shape.holes).toHaveLength(1);
  });

  it('numbers several pieces dxf-1, dxf-2 and leaves source out when there is none', () => {
    const outer = rect(IN, IN).outer;
    const input = flatInputFromImport(
      [
        { outer, cutouts: [], holes: [] },
        { outer, cutouts: [], holes: [] },
      ],
      { glass: opts.glass, edgework: 'flat-polish' },
    );
    expect(input.mode === 'pieces' && input.pieces.map((p) => p.id)).toEqual(['dxf-1', 'dxf-2']);
    expect('source' in input).toBe(false);
  });
});
