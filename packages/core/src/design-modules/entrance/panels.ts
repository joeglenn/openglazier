import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { Panel } from '../../design-engine/validation.js';
import { rect } from '../../geometry/ring.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import type { RunSlot } from './layout.js';
import type { EntranceInput } from './schema.js';

export interface PlacedPanel extends Panel {
  readonly kind: 'fixed' | 'door' | 'slider' | 'transom' | 'fin';
  /** Left edge along the run, ticks (a fin: its joint's centre line). */
  readonly x: number;
  /** Bottom above the finished floor, ticks. */
  readonly y: number;
}

const ROLE = {
  fixed: 'fixed',
  fin: 'fixed',
  door: 'door',
  slider: 'slider',
  transom: 'transom',
} as const;

/**
 * Glass sizes from the run: full-height fixed lites and fins, doors under the transom (or the
 * head), the transom over the doors, and sliders lapping their clear opening. Every gap is an exact
 * subtraction; only the layout's shared remainder divides.
 */
export function sizePanels(
  input: EntranceInput,
  slots: readonly RunSlot[],
  rules: RuleSet,
): { readonly panels: readonly PlacedPanel[]; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `entrance.${key}`, diagnostics);
  const error = (code: string, message: string, panelId?: string) => {
    diagnostics.push({
      severity: 'error',
      code,
      message,
      ...(panelId ? { target: { panelId } } : {}),
    });
  };
  const H = input.opening.height.valueTicks;
  // A door height above the head would size the door taller than the opening.
  const Hd = Math.min(input.transom?.doorHeight.valueTicks ?? H, H);
  const fixedDeduct = p('fixedHeightDeductTicks');
  const fixedH = H - fixedDeduct;
  const fixedY = toTicks(fixedDeduct / 2, 'up');
  const panels: PlacedPanel[] = [];
  const add = (
    id: string,
    kind: PlacedPanel['kind'],
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    if (w <= 0 || h <= 0) {
      error('PANEL_TOO_SMALL', `There is no glass left for ${id} after its gaps`, id);
      return;
    }
    panels.push({
      id,
      role: ROLE[kind],
      kind,
      x,
      y,
      shape: rect(w, h),
      glass: input.glass,
      edgework: [input.edgework, input.edgework, input.edgework, input.edgework],
      features: [],
      cutSize: { widthTicks: w, heightTicks: h },
    });
  };

  for (const s of slots) {
    if (s.kind === 'fixed') {
      add(s.id, 'fixed', s.x, fixedY, s.widthTicks, fixedH);
    } else if (s.kind === 'door') {
      const floor = p('floorGapTicks');
      const h = Hd - floor - p('headGapTicks');
      if (s.widthTicks > p('maxDoorWidthTicks'))
        error('DOOR_TOO_WIDE', `Door ${s.id} is wider than its patch fittings allow`, s.id);
      if (h > p('maxDoorHeightTicks'))
        error('DOOR_TOO_TALL', `Door ${s.id} is taller than its patch fittings allow`, s.id);
      add(s.id, 'door', s.x, floor, s.widthTicks, h);
    } else {
      const lap = p('sliderOverlapTicks');
      const w = s.widthTicks + 2 * lap;
      if (w > p('sliderMaxWidthTicks'))
        error('SLIDER_TOO_WIDE', `Slider ${s.id} is wider than its track allows`, s.id);
      add(s.id, 'slider', s.x - lap, 0, w, H - p('sliderHeightDeductTicks'));
    }
  }

  const els = input.elements;
  const slot = (i: number) => slots.find((s) => s.id === els[i]?.id);
  if (input.transom) {
    const doors = els.flatMap((e, i) => (e.kind === 'door' ? [i] : []));
    const [first, last] = [doors[0], doors.at(-1)];
    if (first === undefined || last === undefined) {
      error('TRANSOM_WITHOUT_DOOR', 'A transom spans the doors; this run has no door');
    } else if (last - first + 1 !== doors.length) {
      error('TRANSOM_DOORS_NOT_CONTIGUOUS', 'A transom spans one group of doors side by side');
    } else {
      const joint = p('jointGapTicks');
      const wall = p('wallGapTicks');
      const [l, r] = [slot(first - 1), slot(last + 1)];
      const left = first === 0 ? wall : l ? l.x + l.widthTicks + joint : undefined;
      const end = input.opening.width.valueTicks - wall;
      const right = last === els.length - 1 ? end : r ? r.x - joint : undefined;
      // An undefined end is a neighbour the layout already rejected; an over-full run
      // (OPENING_TOO_NARROW) must not push the transom past the wall.
      if (left !== undefined && right !== undefined) {
        const w = Math.min(right, end) - left;
        add('transom', 'transom', left, Hd, w, H - Hd - p('transomTopDeductTicks'));
      }
    }
  }

  for (const fin of input.fins) {
    const i = els.findIndex((e) => e.id === fin.afterId);
    if (i === -1) {
      error(
        'FIN_UNKNOWN_ELEMENT',
        `Fin ${fin.id} is after ${fin.afterId}, which is not in this run`,
        fin.id,
      );
      continue;
    }
    if (els[i]?.kind !== 'fixed' || els[i + 1]?.kind !== 'fixed') {
      error(
        'FIN_NOT_AT_FIXED_JOINT',
        `Fin ${fin.id} must stand at a joint between two fixed lites`,
        fin.id,
      );
      continue;
    }
    const [l, r] = [slot(i), slot(i + 1)];
    if (!l || !r) continue;
    const joint = r.x - (l.x + l.widthTicks);
    const x = l.x + l.widthTicks + toTicks(joint / 2, 'down');
    add(fin.id, 'fin', x, fixedY, fin.depthTicks - p('jointGapTicks'), fixedH);
  }
  return { panels, diagnostics };
}
