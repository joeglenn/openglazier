import type { DesignResult } from '@openglazier/core/design-engine';
import type { RailingInput } from '@openglazier/core/design-modules';
import { nextId, setIn } from './flat-form.js';

type Run = RailingInput['runs'][number];

const IN = 8128;

export interface RailingField {
  /** The input path: `height.valueTicks`, `runs.1.length.valueTicks`, `runs.1.rake.riseTicks` … */
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  readonly optional: false;
}

const field = (key: string, label: string, ticks: number): RailingField => ({
  key,
  label,
  ticks,
  optional: false,
});

/** The lengths the owner types, in site-measuring order. */
export function fieldsOf(input: RailingInput): readonly RailingField[] {
  return [
    field('height.valueTicks', 'Guard height', input.height.valueTicks),
    ...input.runs.flatMap((r, i) => {
      const at = `runs.${String(i)}`;
      if (r.kind === 'gate')
        return [field(`${at}.opening.valueTicks`, `Gate ${r.id} opening`, r.opening.valueTicks)];
      return [
        field(`${at}.length.valueTicks`, `Run ${r.id} length`, r.length.valueTicks),
        ...(r.rake
          ? [
              field(`${at}.rake.riseTicks`, `${r.id} stair rise`, r.rake.riseTicks),
              field(`${at}.rake.goingTicks`, `${r.id} stair going`, r.rake.goingTicks),
            ]
          : []),
      ];
    }),
  ];
}

/** The input with the length at `key` changed; a stale key changes nothing. */
export function setField(input: RailingInput, key: string, ticks: number | undefined) {
  return setIn(input, key.split('.'), ticks ?? 0) as RailingInput;
}

const m = (valueTicks: number) => ({ valueTicks, accuracy: 'accurate' as const });

/** A new panels run or gate at index `at`, named with the next free id (R4, G1 …). */
export function addRun(input: RailingInput, kind: Run['kind'], at: number): RailingInput {
  const ids = input.runs.map((r) => r.id);
  const run: Run =
    kind === 'gate'
      ? {
          kind,
          id: nextId('G', ids),
          opening: m(36 * IN),
          hinge: 'start',
          selfClosing: true,
          turnDeg: 0,
        }
      : { kind, id: nextId('R', ids), length: m(96 * IN), turnDeg: 0 };
  const runs = [...input.runs];
  runs.splice(at, 0, run);
  return { ...input, runs };
}

export function removeRun(input: RailingInput, at: number): RailingInput {
  if (input.runs.length === 1) return input;
  return { ...input, runs: input.runs.filter((_, i) => i !== at) };
}

/** Run `at` swapped with its neighbour (`by` −1 earlier, +1 later); the ends stay put. */
export function moveRun(input: RailingInput, at: number, by: -1 | 1): RailingInput {
  const a = input.runs[at];
  const b = input.runs[at + by];
  if (!a || !b) return input;
  const runs = [...input.runs];
  runs[at] = b;
  runs[at + by] = a;
  return { ...input, runs };
}

/** Display only (never hashed): the stair angle, e.g. "32.5°". */
export const rakeDegrees = (rise: number, going: number) =>
  `${((Math.atan2(rise, going) * 180) / Math.PI).toFixed(1)}°`;

/**
 * One result per run (mark = run id), its panels turned to face the front so a run's elevation is
 * never seen edge-on: each transform keeps its height and its distance along the run's heading.
 */
export function runElevations(r: DesignResult) {
  const transforms = new Map(r.scene.panels.map((s) => [s.panelId, s]));
  const marks = [...new Set(r.panels.map((p) => p.id.split('-')[0] ?? p.id))];
  return marks.map((mark) => {
    const panels = r.panels.filter((p) => (p.id.split('-')[0] ?? p.id) === mark);
    const scene = panels.flatMap((p) => {
      const s = transforms.get(p.id);
      if (!s) return [];
      // Column 0 is the run's heading in world x/z; column 3 the panel's origin.
      const [hx = 1, , hz = 0] = s.transform;
      const along = (s.transform[12] ?? 0) * hx + (s.transform[14] ?? 0) * hz;
      // prettier-ignore
      const transform = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, along, s.transform[13] ?? 0, 0, 1];
      return [{ panelId: p.id, transform }];
    });
    return { mark, result: { ...r, panels, scene: { panels: scene } } };
  });
}
