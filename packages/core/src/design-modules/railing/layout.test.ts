import { describe, expect, it } from 'vitest';
import { along, headingOf } from '../shower/scene.js';
import {
  DECK_2_CORNERS,
  DECK_POSTS,
  IN,
  MM,
  POOL_FENCE_GATE,
  R,
  STAIR_LANDING,
  m,
  railing,
} from './fixtures.test-support.js';
import { layoutRuns } from './layout.js';

const widths = (r: ReturnType<typeof layoutRuns>) =>
  r.runs.map((s) => s.panels.map((p) => [p.id, p.along, p.widthTicks]));

describe('layoutRuns', () => {
  it('deck with 2 corners (R1 120" wall→, 90°, R2 96", 90°, R3 120" →wall), base shoe: 2 × 59 1/2", 2 × 47 3/8", 2 × 59 1/2" (roadmap exit)', () => {
    const r = layoutRuns(DECK_2_CORNERS, R);
    expect(r.diagnostics).toEqual([]);
    expect(widths(r)).toEqual([
      [
        ['R1-1', 2032, 483616],
        ['R1-2', 487680, 483616],
      ], // 120" − 1/4" − 1/2" = 969264; (969264 − 2032) / 2
      [
        ['R2-1', 4064, 385064],
        ['R2-2', 391160, 385064],
      ], // 96" − 2 × 1/2" = 772160; (772160 − 2032) / 2
      [
        ['R3-1', 4064, 483616],
        ['R3-2', 489712, 483616],
      ],
    ]);
    expect(r.runs.map((s) => [s.start, s.end])).toEqual([
      [
        { x: 0, y: 0 },
        { x: 975360, y: 0 },
      ],
      [
        { x: 975360, y: 0 },
        { x: 975360, y: 780288 },
      ],
      [
        { x: 975360, y: 780288 },
        { x: 0, y: 780288 },
      ],
    ]);
    expect(r.runs.map((s) => s.ends)).toEqual([
      ['wall', 'corner'],
      ['corner', 'corner'],
      ['corner', 'wall'],
    ]);
  });

  it('stair: R1 48" level wall→ (47 1/4") then R2 99" up 7/11, free end → 2 × 49 1/8" (399288); R2 rises 63" (512064)', () => {
    const r = layoutRuns(STAIR_LANDING, R);
    expect(r.diagnostics).toEqual([]);
    // R1: 48" − 1/4" wall − 1/2" joint = 384048 (47 1/4"); R2: 99" − 1/2" = 800608, (800608 − 2032) / 2.
    expect(widths(r)).toEqual([
      [['R1-1', 2032, 384048]],
      [
        ['R2-1', 4064, 399288],
        ['R2-2', 405384, 399288],
      ],
    ]);
    expect(r.runs.map((s) => [s.startElevTicks, s.riseTicks, s.ends])).toEqual([
      [0, 0, ['wall', 'joint']],
      [0, 512064, ['joint', 'free']], // 99" × 7 / 11 = 63"
    ]);
  });

  it('a down rake falls and the next run starts at its end elevation', () => {
    const down = railing({
      ...STAIR_LANDING,
      runs: [
        {
          kind: 'panels',
          id: 'R2',
          length: m(99 * IN),
          rake: { riseTicks: 7 * IN, goingTicks: 11 * IN, direction: 'down' },
        },
        { kind: 'panels', id: 'R3', length: m(48 * IN) },
      ],
    });
    expect(layoutRuns(down, R).runs.map((s) => [s.startElevTicks, s.riseTicks])).toEqual([
      [0, -512064],
      [-512064, 0],
    ]);
  });

  it('pool fence: R1 3000 mm wall→ 3 × 315056, gate 1000 mm → 313600 glass, R2 2000 mm → 2 × 316800', () => {
    // Plan correction: the plan had 3 × 314666 (2 ticks left), which takes a 10 mm wall gap; the
    // wall gap is 1/4" (2032): 960000 − 2032 − 0 (the gate owns its gaps) = 957968,
    // n = ⌈(957968 + 6400) / (384000 + 6400)⌉ = 3, (957968 − 2 × 6400) / 3 = 315056 exactly.
    const r = layoutRuns(POOL_FENCE_GATE, R);
    expect(r.diagnostics).toEqual([]);
    expect(widths(r)).toEqual([
      [
        ['R1-1', 2032, 315056],
        ['R1-2', 323488, 315056],
        ['R1-3', 644944, 315056],
      ],
      [['G1', 3200, 313600]], // 320000 − 10 mm hinge − 10 mm latch, hinge at the start
      [
        ['R2-1', 0, 316800],
        ['R2-2', 323200, 316800],
      ], // (640000 − 6400) / 2
    ]);
    expect(r.runs.map((s) => [s.kind, s.ends])).toEqual([
      ['panels', ['wall', 'gate']],
      ['gate', ['joint', 'joint']],
      ['panels', ['gate', 'free']],
    ]);
    expect(r.runs[2]?.start).toEqual({ x: 1280 * 1000, y: 0 }); // (3000 + 1000) mm
  });

  it('a gate hinged at its end puts the latch gap first', () => {
    const g = railing({
      ...POOL_FENCE_GATE,
      runs: [{ kind: 'gate', id: 'G1', opening: m(1000 * MM), hinge: 'end' }],
    });
    expect(widths(layoutRuns(g, R))).toEqual([[['G1', 3200, 313600]]]);
  });

  it('post-clamp: an L of 96" + 96" free ends, 1 corner → posts at both ends and the corner; panel widths hand-calculated', () => {
    // Each end: half a 1 1/2" post + 1/4" = 1"; between panels 1 1/2" + 2 × 1/4" = 2".
    // 96" − 2 × 1" = 764032; n = ⌈(764032 + 16256) / (390144 + 16256)⌉ = 2; (764032 − 16256) / 2 = 46".
    const r = layoutRuns(DECK_POSTS, R);
    expect(r.diagnostics).toEqual([]);
    expect(widths(r)).toEqual([
      [
        ['R1-1', 8128, 373888],
        ['R1-2', 398272, 373888],
      ],
      [
        ['R2-1', 8128, 373888],
        ['R2-2', 398272, 373888],
      ],
    ]);
  });

  it('post-clamp next to a gate: the post stands wholly on the panels side', () => {
    const r = layoutRuns(railing({ ...POOL_FENCE_GATE, system: 'post-clamp' }), R);
    // R1: 3000 mm − 1/4" wall − (1 1/2" post + 1/4") = 943744; joint 2"; n = ⌈960000 / 406400⌉ = 3;
    // (943744 − 2 × 16256) / 3 = 303744.
    expect(widths(r)[0]).toEqual([
      ['R1-1', 2032, 303744],
      ['R1-2', 322032, 303744],
      ['R1-3', 642032, 303744],
    ]);
    expect(widths(r)[2]?.[0]).toEqual(['R2-1', 14224, expect.any(Number)]);
  });

  it('a run shorter than its end gaps → RUN_TOO_SHORT, no panels, never a negative width', () => {
    const short = railing({
      ...DECK_2_CORNERS,
      runs: [
        { kind: 'panels', id: 'R1', length: m(IN / 8) }, // under its 1/4" wall gap
        { kind: 'gate', id: 'G1', opening: m(5000), hinge: 'start' },
        { kind: 'panels', id: 'R3', length: m(0) },
      ],
    });
    const r = layoutRuns(short, R);
    expect(widths(r)).toEqual([[], [], []]);
    expect(r.diagnostics.filter((d) => d.code === 'RUN_TOO_SHORT').map((d) => d.severity)).toEqual([
      'error',
      'error',
      'error',
    ]);
    expect(r.diagnostics.filter((d) => d.code === 'MEASURE_MISSING')).toHaveLength(1);
  });

  it('a turn of 45° puts R2 on headingOf(45) with nearest-tick points', () => {
    const r = layoutRuns(
      railing({
        ...DECK_2_CORNERS,
        runs: [
          { kind: 'panels', id: 'R1', length: m(96 * IN), turnDeg: 45 },
          { kind: 'panels', id: 'R2', length: m(96 * IN) },
        ],
      }),
      R,
    );
    const h = headingOf(45);
    expect(r.runs[1]?.heading).toEqual(h);
    expect(r.runs[1]?.end).toEqual(along({ x: 780288, y: 0 }, h, 780288));
    expect(r.runs[1]?.end).toEqual({ x: 1332035, y: 551747 });
  });

  it('2438.4 mm on an imperial install gives exactly the 96" layout', () => {
    const metric = railing({
      ...DECK_2_CORNERS,
      runs: DECK_2_CORNERS.runs.map((x) =>
        x.id === 'R2' && x.kind === 'panels' ? { ...x, length: m(2438.4 * MM) } : x,
      ),
    });
    expect(layoutRuns(metric, R)).toEqual(layoutRuns(DECK_2_CORNERS, R));
  });

  it('approximate measures warn once per measure', () => {
    const r = layoutRuns(railing({ ...POOL_FENCE_GATE, height: m(1800 * MM, 'approximate') }), R);
    expect(r.diagnostics.map((d) => [d.code, d.target?.measureId])).toEqual([
      ['MEASURE_APPROXIMATE', 'height'],
    ]);
  });
});
