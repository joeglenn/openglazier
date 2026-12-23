import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import { validate } from '../../design-engine/validation.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import type { EntranceElement, EntranceInput } from './schema.js';

export interface RunSlot {
  readonly id: string;
  readonly kind: EntranceElement['kind'];
  /** Left edge along the run from the left wall, ticks. */
  readonly x: number;
  readonly widthTicks: number;
}

const error = (code: string, message: string): Diagnostic => ({ severity: 'error', code, message });

/** The run's measures, for validate(); a 0 measure counts as not measured. */
function measureDiagnostics(input: EntranceInput, rules: RuleSet): readonly Diagnostic[] {
  const all = [
    { id: 'opening.width', label: 'Opening width', ...input.opening.width },
    { id: 'opening.height', label: 'Opening height', ...input.opening.height },
    ...(input.transom
      ? [{ id: 'transom.doorHeight', label: 'Door height', ...input.transom.doorHeight }]
      : []),
  ];
  return validate([], {
    rules,
    requiredMeasures: all.map((x) => x.id),
    measures: all.filter((x) => x.valueTicks > 0),
  });
}

/**
 * Splits the opening width into a slot per element, left to right. Gaps: none at a slider (its
 * clear opening is measured edge to edge), a door gap beside a door, a wall gap at a wall and a
 * joint gap between fixed lites. Width-less lites share the rest, rounded down (never oversize).
 */
export function layoutRun(
  input: EntranceInput,
  rules: RuleSet,
): { readonly slots: readonly RunSlot[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `entrance.${key}`, diagnostics);
  const [wallGap, jointGap, doorGap, doorWidth] = [
    p('wallGapTicks'),
    p('jointGapTicks'),
    p('doorGapTicks'),
    p('doorWidthTicks'),
  ];
  const els = input.elements;
  const gap = (l: EntranceElement | undefined, r: EntranceElement | undefined) =>
    l?.kind === 'slider' || r?.kind === 'slider'
      ? 0
      : l?.kind === 'door' || r?.kind === 'door'
        ? doorGap
        : l && r
          ? jointGap
          : wallGap;
  const given = (e: EntranceElement) =>
    e.kind === 'slider'
      ? e.clearWidthTicks
      : e.kind === 'door'
        ? (e.widthTicks ?? doorWidth)
        : e.widthTicks;
  const gaps = [...els.map((e, i) => gap(els[i - 1], e)), gap(els.at(-1), undefined)];
  const used = els.reduce(
    (s, e) => s + (given(e) ?? 0),
    gaps.reduce((s, g) => s + g, 0),
  );
  const rest = input.opening.width.valueTicks - used;
  const sharing = els.filter((e) => given(e) === undefined).length;

  let share = 0;
  let dropFixed = false;
  if (rest < 0) {
    diagnostics.push(
      error('OPENING_TOO_NARROW', 'The doors, given widths and gaps are wider than the opening'),
    );
    dropFixed = true;
  } else if (sharing > 0) {
    share = toTicks(rest / sharing, 'down');
    if (share <= 0) {
      diagnostics.push(error('PANEL_TOO_SMALL', 'No width is left for the lites without a width'));
    }
  } else if (rest > rules.validation.sumToleranceTicks) {
    diagnostics.push(
      error('WIDTHS_DONT_FILL_OPENING', 'The given widths and gaps are narrower than the opening'),
    );
  }

  const slots: RunSlot[] = [];
  let x = 0;
  els.forEach((e, i) => {
    x += gaps[i] ?? 0;
    const w = dropFixed && e.kind === 'fixed' ? 0 : (given(e) ?? share);
    if (w > 0) slots.push({ id: e.id, kind: e.kind, x, widthTicks: w });
    x += w;
  });
  diagnostics.push(...measureDiagnostics(input, rules));
  return { slots, diagnostics };
}
