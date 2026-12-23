import type { EntranceInput } from '@openglazier/core/design-modules';
import { nextId } from './flat-form.js';

type EntranceElement = EntranceInput['elements'][number];

const IN = 8128;

export interface EntranceField {
  /** `opening.width`, `transom.doorHeight`, `elements.1.widthTicks`, `fins.0.depthTicks` … */
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  /** Blank: the lite or door shares what the run leaves. */
  readonly optional: boolean;
}

const NAME = { fixed: 'Lite', door: 'Door', slider: 'Slider' } as const;
const PREFIX = { fixed: 'f', door: 'd', slider: 'sl' } as const;

/** The lengths the owner types, in site-measuring order. */
export function fieldsOf(input: EntranceInput): readonly EntranceField[] {
  return [
    {
      key: 'opening.width',
      label: 'Opening width',
      ticks: input.opening.width.valueTicks,
      optional: false,
    },
    {
      key: 'opening.height',
      label: 'Opening height',
      ticks: input.opening.height.valueTicks,
      optional: false,
    },
    ...(input.transom
      ? [
          {
            key: 'transom.doorHeight',
            label: 'Door height (to the transom)',
            ticks: input.transom.doorHeight.valueTicks,
            optional: false,
          },
        ]
      : []),
    ...input.elements.map((e, i) =>
      e.kind === 'slider'
        ? {
            key: `elements.${String(i)}.clearWidthTicks`,
            label: `Slider ${e.id} clear opening`,
            ticks: e.clearWidthTicks,
            optional: false,
          }
        : {
            key: `elements.${String(i)}.widthTicks`,
            label: `${NAME[e.kind]} ${e.id} width`,
            ticks: e.widthTicks,
            optional: true,
          },
    ),
    ...input.fins.map((f, i) => ({
      key: `fins.${String(i)}.depthTicks`,
      label: `Fin ${f.id} depth`,
      ticks: f.depthTicks,
      optional: false,
    })),
  ];
}

/** The input with the length at `key` changed; `undefined` clears an optional width. */
export function setField(
  input: EntranceInput,
  key: string,
  ticks: number | undefined,
): EntranceInput {
  const value = ticks ?? 0;
  if (key === 'opening.width' || key === 'opening.height') {
    const k = key === 'opening.width' ? 'width' : 'height';
    return {
      ...input,
      opening: { ...input.opening, [k]: { ...input.opening[k], valueTicks: value } },
    };
  }
  if (key === 'transom.doorHeight') {
    if (!input.transom) return input;
    return {
      ...input,
      transom: { doorHeight: { ...input.transom.doorHeight, valueTicks: value } },
    };
  }
  const [list, index, prop] = key.split('.');
  const i = Number(index);
  if (list === 'fins') {
    return {
      ...input,
      fins: input.fins.map((f, j) => (j === i ? { ...f, depthTicks: value } : f)),
    };
  }
  if (list !== 'elements') return input;
  const elements = input.elements.map((e, j): EntranceElement => {
    if (j !== i) return e;
    if (e.kind === 'slider')
      return prop === 'clearWidthTicks' ? { ...e, clearWidthTicks: value } : e;
    if (ticks !== undefined) return { ...e, widthTicks: ticks };
    const shared = { ...e };
    delete shared.widthTicks; // no width: shares the remainder of the run
    return shared;
  });
  return { ...input, elements };
}

const freshElement = (kind: EntranceElement['kind'], id: string): EntranceElement => {
  if (kind === 'door')
    return {
      kind,
      id,
      pivotSide: 'left',
      closer: 'floor-spring',
      action: 'double',
      lock: true,
    };
  if (kind === 'slider') return { kind, id, clearWidthTicks: 36 * IN, parkSide: 'left' };
  return { kind, id };
};

/** A new element of `kind` at index `at`, named with the next free id (f1, d2, sl1 …). */
export function addElement(
  input: EntranceInput,
  kind: EntranceElement['kind'],
  at: number,
): EntranceInput {
  const ids = [...input.elements, ...input.fins].map((e) => e.id);
  const elements = [...input.elements];
  elements.splice(at, 0, freshElement(kind, nextId(PREFIX[kind], ids)));
  return { ...input, elements };
}

/** Without element `at`, and without the fins that stood at its joint. */
export function removeElement(input: EntranceInput, at: number): EntranceInput {
  const gone = input.elements[at];
  if (!gone || input.elements.length === 1) return input;
  return {
    ...input,
    elements: input.elements.filter((_, i) => i !== at),
    fins: input.fins.filter((f) => f.afterId !== gone.id),
  };
}

/** Element `at` swapped with its neighbour (`by` −1 left, +1 right); the ends stay put. */
export function moveElement(input: EntranceInput, at: number, by: -1 | 1): EntranceInput {
  const a = input.elements[at];
  const b = input.elements[at + by];
  if (!a || !b) return input;
  const elements = [...input.elements];
  elements[at] = b;
  elements[at + by] = a;
  return { ...input, elements };
}
