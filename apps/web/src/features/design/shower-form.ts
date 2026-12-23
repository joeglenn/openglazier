import type { Panel } from '@openglazier/core/design-engine';
import type { ShowerInput } from '@openglazier/core/design-modules';
import { parseLength, type UnitSystem } from '@openglazier/core/units';

type Measure = NonNullable<ShowerInput['opening']['widthTop']>;
type OpeningKey = 'widthTop' | 'widthMid' | 'widthBottom' | 'heightLeft' | 'heightRight';

export type ShowerSection = 'opening' | 'glass' | 'door' | 'fittings';

export interface ShowerField {
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  /** Blank leaves the measure out (the solver reports what it still needs). */
  readonly optional: boolean;
  readonly section: ShowerSection;
  /** What a blank field means; every optional field has one. */
  readonly placeholder?: string;
  readonly description?: string;
}

const OPENING: readonly [OpeningKey, string, string, string?][] = [
  [
    'widthTop',
    'Width at top',
    'optional',
    'Wall to wall, measured at three heights; any one will do.',
  ],
  ['widthMid', 'Width at middle', 'optional'],
  ['widthBottom', 'Width at bottom', 'optional'],
  [
    'heightLeft',
    'Height at left',
    'optional — uses glass height',
    'Only when the curb is out of level.',
  ],
  ['heightRight', 'Height at right', 'optional — uses glass height'],
];

/** The measures a template's shape asks for, in site-measuring order. */
export function fieldsOf(input: ShowerInput): readonly ShowerField[] {
  const k = input.kneeWall;
  return [
    ...OPENING.map(([key, label, placeholder, description]) => ({
      key,
      label,
      ticks: input.opening[key]?.valueTicks,
      optional: true,
      section: 'opening' as const,
      placeholder,
      ...(description === undefined ? {} : { description }),
    })),
    {
      key: 'finishedHeight',
      label: 'Glass height',
      ticks: input.opening.finishedHeightTicks,
      optional: false,
      section: 'glass',
      description: 'Curb to the top of the glass.',
    },
    ...input.elements.flatMap((e): ShowerField[] => {
      if (e.kind === 'door')
        return [
          {
            key: `door:${e.id}`,
            label: 'Door width',
            ticks: e.widthTicks,
            optional: true,
            section: 'door',
            placeholder: 'auto',
            description: 'Blank: the standard door width, or what the panels leave.',
          },
        ];
      if (e.kind === 'return')
        return [
          {
            key: `return:${e.id}`,
            label: `Return ${e.id} depth`,
            ticks: e.depth?.valueTicks,
            optional: true,
            section: 'opening',
            placeholder: 'needed — measure the return',
          },
        ];
      if (e.kind === 'transom')
        return [
          {
            key: `transom:${e.id}`,
            label: 'Transom height',
            ticks: e.height.valueTicks,
            optional: false,
            section: 'glass',
          },
        ];
      return [];
    }),
    ...(k
      ? [
          {
            key: 'kneeHeight',
            label: 'Knee wall height',
            ticks: k.height.valueTicks,
            optional: false,
            section: 'opening' as const,
          },
          {
            key: 'kneeThickness',
            label: 'Knee wall thickness',
            ticks: k.thickness.valueTicks,
            optional: false,
            section: 'opening' as const,
          },
        ]
      : []),
  ];
}

type Override = NonNullable<ShowerInput['fittings']>[number];
const FIT_PROPS = [
  ['fromBottomTicks', 'from bottom', 'rule position'],
  ['fromTopTicks', 'from top', 'rule position'],
  ['notchWidth', 'notch width', 'no notch'],
  ['notchDepth', 'notch depth', 'no notch'],
] as const;

/** Hinge positions per door and clamp positions per fixed panel or return, each with a notch. */
export function fittingFields(input: ShowerInput): readonly ShowerField[] {
  if (input.system === 'sliding-bypass' || input.system === 'sliding-barn') return [];
  return input.elements.flatMap((e) => {
    const role =
      e.kind === 'door' ? 'hinge' : e.kind === 'fixed' || e.kind === 'return' ? 'clamp' : null;
    if (role === null) return [];
    const o = input.fittings?.find((x) => x.panelId === e.id && x.role === role);
    const value = {
      fromBottomTicks: o?.fromBottomTicks,
      fromTopTicks: o?.fromTopTicks,
      notchWidth: o?.notch?.widthTicks,
      notchDepth: o?.notch?.depthTicks,
    };
    return FIT_PROPS.map(([prop, label, placeholder]) => ({
      key: `fit:${e.id}:${role}:${prop}`,
      label: `${role === 'hinge' ? 'Hinges' : 'Clamps'} on ${e.id}: ${label}`,
      ticks: value[prop],
      optional: true,
      section: 'fittings' as const,
      placeholder,
      ...(prop === 'fromBottomTicks'
        ? { description: 'To the centre of the end fitting; along the curb, from the left.' }
        : {}),
    }));
  });
}

function setFitting(input: ShowerInput, key: string, ticks: number | undefined): ShowerInput {
  const [, panelId = '', role, prop] = key.split(':');
  if (role !== 'hinge' && role !== 'clamp') return input;
  const list = input.fittings ?? [];
  const at = list.findIndex((x) => x.panelId === panelId && x.role === role);
  const { notch, ...old }: Override = list[at] ?? { panelId, role };
  let next: Override = old;
  if (prop === 'fromBottomTicks' || prop === 'fromTopTicks') {
    const { fromBottomTicks, fromTopTicks, ...base } = old;
    const ends = { fromBottomTicks, fromTopTicks, [prop]: ticks };
    next = {
      ...base,
      ...(ends.fromBottomTicks === undefined ? {} : { fromBottomTicks: ends.fromBottomTicks }),
      ...(ends.fromTopTicks === undefined ? {} : { fromTopTicks: ends.fromTopTicks }),
      ...(notch ? { notch } : {}),
    };
  } else {
    // A notch needs both sides; whichever is typed first starts a square one.
    const w = prop === 'notchWidth' ? ticks : (notch?.widthTicks ?? ticks);
    const d = prop === 'notchDepth' ? ticks : (notch?.depthTicks ?? ticks);
    if (w !== undefined && d !== undefined)
      next = { ...old, notch: { widthTicks: w, depthTicks: d } };
  }
  const keep = next.fromBottomTicks !== undefined || next.fromTopTicks !== undefined || next.notch;
  const others = list.filter((_, i) => i !== at);
  return { ...input, fittings: keep ? [...others, next] : others };
}

/** Keeps a measure's accuracy flag; a new measure is accurate. */
const measure = (old: Measure | undefined, valueTicks: number): Measure => ({
  accuracy: old?.accuracy ?? 'accurate',
  valueTicks,
});

/** The input with one field changed; `ticks` undefined clears an optional measure. */
export function setField(input: ShowerInput, key: string, ticks: number | undefined): ShowerInput {
  const [kind, id] = key.split(':');
  if (kind === 'fit') return setFitting(input, key, ticks);
  if (kind === 'finishedHeight') {
    return { ...input, opening: { ...input.opening, finishedHeightTicks: ticks ?? 0 } };
  }
  const opening = OPENING.find(([k]) => k === key)?.[0];
  if (opening) {
    const { [opening]: old, ...rest } = input.opening;
    return {
      ...input,
      opening: ticks === undefined ? rest : { ...rest, [opening]: measure(old, ticks) },
    };
  }
  if (input.kneeWall && (key === 'kneeHeight' || key === 'kneeThickness')) {
    const part = key === 'kneeHeight' ? 'height' : 'thickness';
    const kneeWall = { ...input.kneeWall, [part]: measure(input.kneeWall[part], ticks ?? 0) };
    return { ...input, kneeWall };
  }
  const elements = input.elements.map((e) => {
    if (e.id !== id) return e;
    if (e.kind === 'door') {
      if (ticks !== undefined) return { ...e, widthTicks: ticks };
      const door = { ...e };
      delete door.widthTicks; // no width: the door takes the default or the remainder
      return door;
    }
    if (e.kind === 'return') {
      const { depth, ...ret } = e;
      return ticks === undefined ? ret : { ...ret, depth: measure(depth, ticks) };
    }
    if (e.kind === 'transom') return { ...e, height: measure(e.height, ticks ?? 0) };
    return e;
  });
  return { ...input, elements };
}

/** Field text → ticks; bare numbers are inches or millimetres per the install's units. */
export function parseField(
  text: string,
  units: UnitSystem,
  optional: boolean,
): { readonly ticks: number | undefined } | { readonly error: string } {
  if (optional && text.trim() === '') return { ticks: undefined };
  const r = parseLength(text, units === 'metric' ? 'mm' : 'in');
  return r.ok ? { ticks: r.value.ticks } : { error: r.error.message };
}

/** How the cut list names an outline: a straight cut, or glass that follows the walls. */
export function shapeOf(p: Panel): 'rectangle' | 'trapezoid' | 'shaped' {
  const v = p.shape.outer.vertices;
  const [bl, br, tr, tl] = v;
  if (!bl || !br || !tr || !tl || v.length !== 4 || v.some((x) => x.bulge !== 0)) return 'shaped';
  const square = bl.y === br.y && tr.y === tl.y && bl.x === tl.x && br.x === tr.x;
  return square ? 'rectangle' : 'trapezoid';
}
