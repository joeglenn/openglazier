import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { JunctionKind } from '../../design-engine/rules.js';
import type { MeasureInput, ShowerElement, ShowerInput } from './schema.js';

export interface Junction {
  readonly leftId: string; // an element id or 'wall-left'
  readonly rightId: string; // an element id or 'wall-right'
  readonly kind: JunctionKind;
}

export interface Topology {
  readonly elements: ShowerInput['elements'];
  readonly junctions: readonly Junction[];
  readonly diagnostics: readonly Diagnostic[];
}

interface Wall {
  readonly kind: 'wall';
  readonly id: 'wall-left' | 'wall-right';
}
type Node = ShowerElement | Wall;
type Door = Extract<ShowerElement, { kind: 'door' }>;

const SLIDING = new Set(['sliding-bypass', 'sliding-barn']);

/** Elements in the left-to-right run; transoms sit above it. */
export const runOf = (els: readonly ShowerElement[]) => els.filter((e) => e.kind !== 'transom');

const angleKind = (deg: number): JunctionKind => {
  const [nearest] = ([90, 135, 180] as const).toSorted(
    (a, b) => Math.abs(deg - a) - Math.abs(deg - b),
  );
  return `glass-glass-${nearest ?? 90}`;
};

/** The door at this junction whose hinge side faces it, if any. */
function hingeAt(l: Node, r: Node): { door: Door; other: Node } | undefined {
  if (r.kind === 'door' && r.hingeSide === 'left') return { door: r, other: l };
  if (l.kind === 'door' && l.hingeSide === 'right') return { door: l, other: r };
  return undefined;
}

function kindOf(l: Node, r: Node): JunctionKind {
  const hinge = hingeAt(l, r);
  if (hinge) return hinge.other.kind === 'wall' ? 'hinge-wall' : 'hinge-glass';
  if (l.kind === 'wall' || r.kind === 'wall') return 'wall-glass';
  const ret = r.kind === 'return' ? r : l.kind === 'return' ? l : undefined;
  if (ret) return angleKind(ret.angleDeg);
  if (l.kind === 'slider' && r.kind === 'slider') return 'slider-overlap';
  if (l.kind === 'door' || r.kind === 'door') return 'door-panel';
  return 'glass-glass-180';
}

const error = (code: string, message: string, target: Diagnostic['target']): Diagnostic => ({
  severity: 'error',
  code,
  message,
  ...(target ? { target } : {}),
});

function hingeDiagnostic(l: Node, r: Node): Diagnostic[] {
  const hinge = hingeAt(l, r);
  if (!hinge) return [];
  const { door, other } = hinge;
  const target = { panelId: door.id };
  if (other.kind === 'door') {
    return [
      error('DOORS_HINGED_TOGETHER', `Door ${door.id} is hinged on door ${other.id}`, target),
    ];
  }
  if ((door.hingeOn === 'wall') !== (other.kind === 'wall')) {
    return [
      error(
        'DOOR_HINGED_ON_NOTHING',
        `Door ${door.id} hinges on ${door.hingeOn}, but its ${door.hingeSide} side is ${other.kind === 'wall' ? 'a wall' : `glass ${other.id}`}`,
        target,
      ),
    ];
  }
  return [];
}

function systemDiagnostics(input: ShowerInput): Diagnostic[] {
  const run = runOf(input.elements);
  const sliding = SLIDING.has(input.system);
  // shortcut: sliding systems take sliders only (no fixed panels, returns or transoms); add mixes when a job needs one.
  const mismatched = input.elements
    .filter((e) => (sliding ? e.kind !== 'slider' : e.kind === 'slider'))
    .map((e) =>
      error('SYSTEM_ELEMENT_MISMATCH', `A ${e.kind} does not belong in a ${input.system} shower`, {
        panelId: e.id,
      }),
    );
  const sliders = run.filter((e) => e.kind === 'slider').length;
  const count =
    input.system === 'sliding-bypass' && sliders !== 2
      ? [
          error(
            'SLIDER_NEEDS_TWO_PANELS',
            'A bypass slider needs exactly two sliding panels',
            undefined,
          ),
        ]
      : input.system === 'sliding-barn' && sliders !== 1
        ? [error('BARN_NEEDS_ONE_PANEL', 'A barn slider has exactly one sliding panel', undefined)]
        : [];
  return [...mismatched, ...count];
}

function measureDiagnostics(input: ShowerInput): Diagnostic[] {
  const { widthTop, widthMid, widthBottom } = input.opening;
  const missing = (measureId: string) =>
    error('MEASURE_MISSING', `Measure ${measureId} is required`, { measureId });
  const front = runOf(input.elements).some((e) => e.kind !== 'return');
  return [
    ...(front && !widthTop && !widthMid && !widthBottom ? [missing('opening.width')] : []),
    ...input.elements.flatMap((e) => {
      if (e.kind !== 'return') return [];
      if (!e.depth) return [missing(`${e.id}.depth`)];
      if (e.depth.valueTicks === 0) {
        return [error('RETURN_ZERO_WIDTH', `Return ${e.id} has a 0" depth`, { panelId: e.id })];
      }
      return [];
    }),
  ];
}

export function buildTopology(input: ShowerInput): Topology {
  const nodes: Node[] = [
    { kind: 'wall', id: 'wall-left' },
    ...runOf(input.elements),
    { kind: 'wall', id: 'wall-right' },
  ];
  const pairs = nodes.slice(1).map((r, i) => [nodes[i] ?? r, r] as const);
  return {
    elements: input.elements,
    junctions: pairs.map(([l, r]) => ({ leftId: l.id, rightId: r.id, kind: kindOf(l, r) })),
    diagnostics: [
      ...pairs.flatMap(([l, r]) => hingeDiagnostic(l, r)),
      ...systemDiagnostics(input),
      ...measureDiagnostics(input),
    ],
  };
}

/** Every measure the input gives, with the id diagnostics target. */
export function measuresOf(
  input: ShowerInput,
): readonly { readonly id: string; readonly measure: MeasureInput }[] {
  const out: { id: string; measure: MeasureInput }[] = [];
  const add = (id: string, measure: MeasureInput | undefined) => {
    if (measure) out.push({ id, measure });
  };
  const o = input.opening;
  add('opening.widthTop', o.widthTop);
  add('opening.widthMid', o.widthMid);
  add('opening.widthBottom', o.widthBottom);
  add('opening.heightLeft', o.heightLeft);
  add('opening.heightRight', o.heightRight);
  for (const e of input.elements) {
    if (e.kind === 'return') add(`${e.id}.depth`, e.depth);
    if (e.kind === 'transom') add(`${e.id}.height`, e.height);
  }
  const k = input.kneeWall;
  if (k) {
    add('kneeWall.height', k.height);
    add('kneeWall.thickness', k.thickness);
    k.steps.forEach((s, i) => {
      add(`kneeWall.steps.${String(i)}.height`, s.height);
      add(`kneeWall.steps.${String(i)}.thickness`, s.thickness);
    });
  }
  return out;
}
