import { describe, expect, it } from 'vitest';
import { formatCut } from '../../units/format.js';
import {
  DECK_2_CORNERS,
  DECK_STANDOFF,
  IN,
  POOL_FENCE_GATE,
  R,
  STAIR_LANDING,
  m,
  railing,
} from './fixtures.test-support.js';
import { layoutRuns } from './layout.js';
import { sizePanels } from './panels.js';
import type { RailingInput } from './schema.js';

const size = (input: RailingInput, rules = R) =>
  sizePanels(input, layoutRuns(input, rules).runs, rules);
const outline = (input: RailingInput, id: string) =>
  size(input)
    .panels.find((p) => p.id === id)
    ?.shape.outer.vertices.map((v) => [v.x, v.y]);

describe('sizePanels', () => {
  it('exit deck glass: 6 panels 41 1/2" high (337312): 43" − 1" cap − 1/2" setting block', () => {
    const r = size(DECK_2_CORNERS);
    expect(r.diagnostics).toEqual([]);
    expect(
      r.panels.map((p) => [p.id, p.role, p.cutSize.widthTicks, p.cutSize.heightTicks]),
    ).toEqual([
      ['R1-1', 'fixed', 483616, 337312],
      ['R1-2', 'fixed', 483616, 337312],
      ['R2-1', 'fixed', 385064, 337312],
      ['R2-2', 'fixed', 385064, 337312],
      ['R3-1', 'fixed', 483616, 337312],
      ['R3-2', 'fixed', 483616, 337312],
    ]);
    expect(r.panels[0]).toMatchObject({
      runId: 'R1',
      along: 2032,
      bottomElevTicks: 4064,
      glass: { type: 'clear', thicknessTicks: 4064 },
      edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
      features: [],
    });
  });

  it('stair panel R2-1: dy 254092, outline as specified, cut size 49 1/8" × 65 3/4" (Review Focus 7)', () => {
    // dy = floor(399288 × 56896 / 89408) = floor(254092.36); glass 36" − 1" − 1/2" = 280416.
    expect(outline(STAIR_LANDING, 'R2-1')).toEqual([
      [0, 0],
      [399288, 254092],
      [399288, 254092 + 280416],
      [0, 280416],
    ]);
    const p = size(STAIR_LANDING).panels.find((x) => x.id === 'R2-1');
    expect(p?.cutSize).toEqual({ widthTicks: 399288, heightTicks: 534508 });
    expect([formatCut(399288), formatCut(534508)]).toEqual(['49 1/8"', '65 3/4"']);
    // R2 starts at 0; R2-1's left edge is 1/2" up the rake: round(4064 × 7 / 11) + 1/2" block.
    expect(p?.bottomElevTicks).toBe(2586 + 4064);
  });

  it('a down rake mirrors the outline and its local origin is the low corner', () => {
    const down = railing({
      ...STAIR_LANDING,
      runs: [
        { kind: 'panels', id: 'R1', length: m(48 * IN) },
        {
          kind: 'panels',
          id: 'R2',
          length: m(99 * IN),
          rake: { riseTicks: 7 * IN, goingTicks: 11 * IN, direction: 'down' },
        },
      ],
    });
    expect(outline(down, 'R2-1')).toEqual([
      [0, 254092],
      [399288, 0],
      [399288, 280416],
      [0, 254092 + 280416],
    ]);
    // R2-1 spans 4064 … 403352 along; its right edge is round(403352 × 7 / 11) = 256679 down.
    expect(size(down).panels.find((x) => x.id === 'R2-1')?.bottomElevTicks).toBe(-256679 + 4064);
  });

  it('pool gate glass is 313600 × 560000 (980 × 1750 mm) and a door; no cap means no drop', () => {
    const g = size(POOL_FENCE_GATE).panels.find((p) => p.id === 'G1');
    expect([g?.role, g?.cutSize]).toEqual(['door', { widthTicks: 313600, heightTicks: 560000 }]);
  });

  it('standoff glass runs 6" below the deck, so it is taller than the guard less its cap', () => {
    expect(size(DECK_STANDOFF).panels[0]?.cutSize.heightTicks).toBe(43 * IN - IN + 6 * IN);
  });

  it('no glass height left → PANEL_TOO_SMALL once and no panels', () => {
    const r = size(railing({ ...DECK_2_CORNERS, height: m(IN) }));
    expect(r.panels).toEqual([]);
    expect(r.diagnostics.map((d) => [d.severity, d.code])).toEqual([['error', 'PANEL_TOO_SMALL']]);
  });
});
