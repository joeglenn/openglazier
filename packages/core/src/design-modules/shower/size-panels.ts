import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { JunctionKind, RuleSet } from '../../design-engine/rules.js';
import type { Panel } from '../../design-engine/validation.js';
import { gapTicks, paramTicks, type GapKey } from './rules.js';
import type { ShowerElement, ShowerInput } from './schema.js';
import { runOf, type Junction, type Topology } from './topology.js';

export interface SizedPanel {
  readonly id: string;
  readonly role: Panel['role'];
  /** Where the panel's local x = 0 sits, from the start of its run (the left wall for the front run). */
  readonly xTicks: number;
  /** The glass bottom above the curb's lowest point (a transom: above its slot's bottom). */
  readonly yTicks: number;
  readonly widthTicks: number;
  readonly heightTicks: number;
}

export interface Sized {
  readonly panels: readonly SizedPanel[];
  readonly diagnostics: readonly Diagnostic[];
}

/** The smallest width given, so a straight cut never runs oversize anywhere up the wall. */
export function openingWidth(input: ShowerInput): number | undefined {
  const { widthTop, widthMid, widthBottom } = input.opening;
  const given = [widthTop, widthMid, widthBottom].flatMap((w) => (w ? [w.valueTicks] : []));
  return given.length ? Math.min(...given) : undefined;
}

const touches = (j: Junction, id: string) => j.leftId === id || j.rightId === id;
const setWidth = (e: ShowerElement) => ('widthTicks' in e ? e.widthTicks : undefined);
const roleOf = (e: ShowerElement): Panel['role'] => e.kind;

export const gapKey = (input: ShowerInput): GapKey => ({
  hardwareStyle: input.hardwareStyleId,
  glassTicks: input.glass.thicknessTicks,
});

/** The top line under a header (its gap taken off), else the finished height. */
export function glassHeight(input: ShowerInput, rules: RuleSet, sink: Diagnostic[]): number {
  const header = input.system === 'frameless' ? 0 : gapTicks(rules, 'header', sink, gapKey(input));
  return input.opening.finishedHeightTicks - header;
}

export function sizePanels(input: ShowerInput, topo: Topology, rules: RuleSet): Sized {
  const diagnostics: Diagnostic[] = [];
  const key = gapKey(input);
  const gap = (kind: JunctionKind, joint?: GapKey['joint']) =>
    gapTicks(rules, kind, diagnostics, { ...key, joint });
  const thickness = input.glass.thicknessTicks;
  /** A junction's gap on one side of it, with what its return joint and closing angle add. */
  const jointGap = (j: Junction | undefined, side: 'front' | 'return'): number => {
    if (!j) return 0;
    const els = topo.elements.filter((e) => touches(j, e.id));
    const ret = els.find((e) => e.kind === 'return');
    const joint =
      ret?.kind === 'return' && j.kind.startsWith('glass-glass') ? ret.joint : undefined;
    const door = els.find((e) => e.kind === 'door');
    const angle =
      door?.kind === 'door' && j.kind.startsWith('hinge') ? door.closingAngleDeg : undefined;
    const butted =
      (joint === 'butt' && side === 'return') || (joint === 'overlap' && side === 'front');
    return (
      gap(j.kind, joint) +
      (butted ? thickness : 0) +
      (angle === undefined
        ? 0
        : paramTicks(rules, `shower.closingAngleGapTicks.${String(angle)}`, diagnostics))
    );
  };
  const semi = input.system !== 'frameless';
  const bottomGap = (e: ShowerElement) => gap(e.kind === 'door' ? 'under-door' : 'panel-bottom');
  const topGap = (e: ShowerElement) =>
    gap(e.kind === 'door' ? (semi ? 'door-header' : 'door-top') : semi ? 'header' : 'panel-top');
  const finished = input.opening.finishedHeightTicks;
  const heightOf = (e: ShowerElement) => finished - topGap(e) - bottomGap(e);
  const run = runOf(topo.elements);
  const front = run.filter((e) => e.kind !== 'return');
  const width = openingWidth(input);
  const panels: SizedPanel[] = [];
  const keep = (p: SizedPanel) => {
    if (p.widthTicks > 0 && p.heightTicks > 0) panels.push(p);
    else
      diagnostics.push({
        severity: 'error',
        code: 'PANEL_TOO_SMALL',
        message: `Panel ${p.id} has no glass left after the gaps`,
        target: { panelId: p.id },
      });
  };

  if (front.length > 0 && width !== undefined) {
    const joints = topo.junctions.filter((j) => front.some((e) => touches(j, e.id)));
    const usable = width - joints.reduce((s, j) => s + jointGap(j, 'front'), 0);
    const flexFixed = front.filter((e) => e.kind !== 'door' && setWidth(e) === undefined);
    const flex =
      flexFixed.length > 0
        ? flexFixed
        : front.filter((e) => e.kind === 'door' && setWidth(e) === undefined);
    const isFlex = (e: ShowerElement) => flex.some((f) => f.id === e.id);
    const doorWidth = () => paramTicks(rules, 'shower.doorWidthTicks', diagnostics);
    const fixedWidth = (e: ShowerElement) =>
      isFlex(e) ? 0 : (setWidth(e) ?? (e.kind === 'door' ? doorWidth() : 0));
    const remainder = usable - front.reduce((s, e) => s + fixedWidth(e), 0);
    const extra = flex.length ? ((remainder % flex.length) + flex.length) % flex.length : 0;
    const share = flex.length ? (remainder - extra) / flex.length : 0;
    const widths = new Map(
      front.map((e) => [
        e.id,
        isFlex(e) ? share + (e.id === flex[0]?.id ? extra : 0) : fixedWidth(e),
      ]),
    );
    const tooWide = flex.length ? share <= 0 : remainder < 0;
    if (tooWide) {
      // No glass is sized for a run that does not fit: a door wider than its opening is oversize glass.
      diagnostics.push({
        severity: 'error',
        code: 'DOOR_WIDER_THAN_OPENING',
        message: 'The door and the set panel widths do not fit the opening minus its gaps',
      });
    } else {
      if (flex.length === 0 && remainder > 0) {
        diagnostics.push({
          severity: 'error',
          code: 'WIDTHS_DONT_FILL_OPENING',
          message: `The set widths leave ${String(remainder)} ticks of the opening unfilled`,
        });
      }
      let x = jointGap(joints[0], 'front');
      for (const e of front) {
        const w = widths.get(e.id) ?? 0;
        if (w > 0) {
          keep({
            id: e.id,
            role: roleOf(e),
            xTicks: x,
            yTicks: bottomGap(e),
            widthTicks: w,
            heightTicks: heightOf(e),
          });
        }
        x +=
          w +
          jointGap(
            joints.find((j) => j.leftId === e.id),
            'front',
          );
      }
    }
  }

  for (const e of run) {
    if (e.kind !== 'return' || !e.depth?.valueTicks) continue; // missing or 0": topology reported it
    const joints = topo.junctions.filter((j) => touches(j, e.id));
    keep({
      id: e.id,
      role: 'return',
      xTicks: jointGap(joints[0], 'return'),
      yTicks: bottomGap(e),
      widthTicks: e.depth.valueTicks - joints.reduce((s, j) => s + jointGap(j, 'return'), 0),
      heightTicks: heightOf(e),
    });
  }

  if (width !== undefined) {
    for (const e of topo.elements) {
      if (e.kind !== 'transom') continue;
      // An operable transom turns inside its slot, clear of it all round.
      const c = e.operable ? paramTicks(rules, 'shower.transomClearanceTicks', diagnostics) : 0;
      const slot = (xTicks: number, widthTicks: number) => {
        keep({
          id: e.id,
          role: 'transom',
          xTicks: xTicks + c,
          yTicks: c,
          widthTicks: widthTicks - 2 * c,
          heightTicks: e.height.valueTicks - 2 * c,
        });
      };
      if (e.overId !== undefined) {
        const door = panels.find((p) => p.id === e.overId && p.role === 'door');
        if (door) {
          slot(door.xTicks, door.widthTicks);
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'TRANSOM_NOT_OVER_A_DOOR',
            message: `Transom ${e.id} is stacked over ${e.overId}, which is not a door in this shower`,
            target: { panelId: e.id },
          });
        }
        continue;
      }
      const wallGap = gap('wall-glass');
      slot(wallGap, width - 2 * wallGap);
    }
  }
  return { panels, diagnostics };
}
