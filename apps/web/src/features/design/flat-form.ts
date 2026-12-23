import type { FlatGlassInput, Piece } from '@openglazier/core/design-modules';

const IN = 8128;
type Pieces = Extract<FlatGlassInput, { mode: 'pieces' }>;
type Wall = Extract<FlatGlassInput, { mode: 'wall' }>;
type Shape = Piece['shape'];
export type ShapeKind = Exclude<Shape['kind'], 'custom'>;

export interface FlatField {
  /** The value's JSON path in the input, e.g. `wall.width.valueTicks` or `pieces.0.features.1.center.x`. */
  readonly key: string;
  readonly label: string;
  readonly ticks: number | undefined;
  readonly optional: boolean;
  /** `wall`, `outlets` or `pieces.<index>`. */
  readonly section: string;
}

const field = (section: string, key: string, label: string, ticks: number): FlatField => ({
  key: `${section === 'outlets' ? 'wall.outlets' : section}.${key}`,
  label,
  ticks,
  optional: false,
  section,
});

function shapeFields(s: Shape, section: string): FlatField[] {
  const f = (key: string, label: string, ticks: number) =>
    field(section, `shape.${key}`, label, ticks);
  switch (s.kind) {
    case 'rect':
      return [
        f('width.valueTicks', 'Width', s.width.valueTicks),
        f('height.valueTicks', 'Height', s.height.valueTicks),
      ];
    case 'radius-corners':
      return [
        f('width.valueTicks', 'Width', s.width.valueTicks),
        f('height.valueTicks', 'Height', s.height.valueTicks),
        f('radiusTicks', 'Corner radius', s.radiusTicks),
      ];
    case 'arch-top':
      return [
        f('width.valueTicks', 'Width', s.width.valueTicks),
        f('height.valueTicks', 'Height at the sides', s.height.valueTicks),
        f('rise.valueTicks', 'Arch rise', s.rise.valueTicks),
      ];
    case 'circle':
      return [f('diameter.valueTicks', 'Diameter', s.diameter.valueTicks)];
    case 'custom':
      return []; // drawn or imported: the outline is read-only here
  }
}

/** Every length the owner can type, in form order. */
export function fieldsOf(input: FlatGlassInput): readonly FlatField[] {
  if (input.mode === 'wall') {
    const { wall } = input;
    return [
      field('wall', 'width.valueTicks', 'Wall width', wall.width.valueTicks),
      field('wall', 'height.valueTicks', 'Wall height', wall.height.valueTicks),
      ...wall.outlets.flatMap((o, i) => [
        field('outlets', `${String(i)}.center.x`, `Outlet ${o.id} from the left`, o.center.x),
        field('outlets', `${String(i)}.center.y`, `Outlet ${o.id} from the bottom`, o.center.y),
      ]),
    ];
  }
  return input.pieces.flatMap((p, i) => {
    const section = `pieces.${String(i)}`;
    return [
      ...shapeFields(p.shape, section),
      ...p.features.flatMap((h, j) =>
        h.kind === 'hole'
          ? [
              field(
                section,
                `features.${String(j)}.center.x`,
                `Hole ${h.id} from the left`,
                h.center.x,
              ),
              field(
                section,
                `features.${String(j)}.center.y`,
                `Hole ${h.id} from the bottom`,
                h.center.y,
              ),
              field(
                section,
                `features.${String(j)}.diameterTicks`,
                `Hole ${h.id} diameter`,
                h.diameterTicks,
              ),
            ]
          : [],
      ),
      ...p.cutouts.flatMap((c, j) =>
        c.kind === 'rect'
          ? [
              field(
                section,
                `cutouts.${String(j)}.center.x`,
                `Cut-out ${c.id} centre from the left`,
                c.center.x,
              ),
              field(
                section,
                `cutouts.${String(j)}.center.y`,
                `Cut-out ${c.id} centre from the bottom`,
                c.center.y,
              ),
              field(
                section,
                `cutouts.${String(j)}.widthTicks`,
                `Cut-out ${c.id} width`,
                c.widthTicks,
              ),
              field(
                section,
                `cutouts.${String(j)}.heightTicks`,
                `Cut-out ${c.id} height`,
                c.heightTicks,
              ),
            ]
          : [],
      ),
    ];
  });
}

/** `v` with the number at `path` replaced; a path that is not there (stale key) changes nothing. */
export function setIn(v: unknown, path: readonly string[], value: number): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (Array.isArray(v))
    return v.map((x: unknown, i) => (String(i) === head ? setIn(x, rest, value) : x));
  if (typeof v !== 'object' || v === null || !(head in v)) return v;
  const o = v as Record<string, unknown>;
  return { ...o, [head]: setIn(o[head], rest, value) };
}

/** The input with the length at `key` (a `fieldsOf` key) changed. */
export function setField(
  input: FlatGlassInput,
  key: string,
  ticks: number | undefined,
): FlatGlassInput {
  return setIn(input, key.split('.'), ticks ?? 0) as FlatGlassInput;
}

/** `prefix` + the first number no id uses: p1, p2 … */
export function nextId(prefix: string, ids: readonly string[]): string {
  let n = 1;
  while (ids.includes(`${prefix}${String(n)}`)) n++;
  return `${prefix}${String(n)}`;
}

const m = (valueTicks: number) => ({ valueTicks, accuracy: 'accurate' as const });

/** `kind` sized from `old`'s width and height where it has them. */
function shapeOfKind(kind: ShapeKind, old?: Shape): Shape {
  const w = old && 'width' in old ? old.width : old?.kind === 'circle' ? old.diameter : m(24 * IN);
  const h =
    old && 'height' in old ? old.height : old?.kind === 'circle' ? old.diameter : m(36 * IN);
  switch (kind) {
    case 'rect':
      return { kind, width: w, height: h };
    case 'circle':
      return { kind, diameter: w };
    case 'arch-top':
      return { kind, width: w, height: h, rise: m(Math.floor(w.valueTicks / 6)) };
    case 'radius-corners':
      return { kind, width: w, height: h, radiusTicks: IN };
  }
}

const pieces = (
  input: FlatGlassInput,
  fn: (ps: Pieces['pieces']) => Pieces['pieces'],
): FlatGlassInput => (input.mode === 'pieces' ? { ...input, pieces: fn(input.pieces) } : input);
const onPiece = (input: FlatGlassInput, index: number, fn: (p: Piece) => Piece) =>
  pieces(input, (ps) => ps.map((p, i) => (i === index ? fn(p) : p)));

/** A new 1/4" clear piece of `kind`, polished, after the others. */
export function addPiece(input: FlatGlassInput, kind: ShapeKind): FlatGlassInput {
  return pieces(input, (ps) => [
    ...ps,
    {
      id: nextId(
        'p',
        ps.map((p) => p.id),
      ),
      qty: 1,
      shape: shapeOfKind(kind),
      sizeFrom: 'glass',
      glass: { type: 'clear', thicknessTicks: IN / 4 },
      edgework: 'flat-polish',
      features: [],
      cutouts: [],
    },
  ]);
}

/** A piece from the panel library, with an id that is free in this design. */
export function addLibraryPiece(input: FlatGlassInput, piece: Piece): FlatGlassInput {
  return pieces(input, (ps) => [
    ...ps,
    {
      ...piece,
      id: nextId(
        'p',
        ps.map((p) => p.id),
      ),
    },
  ]);
}

export function setShapeKind(
  input: FlatGlassInput,
  index: number,
  kind: ShapeKind,
): FlatGlassInput {
  return onPiece(input, index, (p) => ({ ...p, shape: shapeOfKind(kind, p.shape) }));
}

/** A 1/2" hole 2" in from the piece's bottom-left corner. */
export function addHole(input: FlatGlassInput, index: number): FlatGlassInput {
  return onPiece(input, index, (p) => {
    const id = nextId(
      'h',
      [...p.features, ...p.cutouts].map((f) => f.id),
    );
    const hole = {
      kind: 'hole' as const,
      id,
      center: { x: 2 * IN, y: 2 * IN },
      diameterTicks: IN / 2,
    };
    return { ...p, features: [...p.features, hole] };
  });
}

/** A 2" × 2" rectangular cut-out centred 4" in from the bottom-left corner. */
export function addCutout(input: FlatGlassInput, index: number): FlatGlassInput {
  return onPiece(input, index, (p) => {
    const id = nextId(
      'c',
      [...p.features, ...p.cutouts].map((f) => f.id),
    );
    const cut = {
      kind: 'rect' as const,
      id,
      center: { x: 4 * IN, y: 4 * IN },
      widthTicks: 2 * IN,
      heightTicks: 2 * IN,
    };
    return { ...p, cutouts: [...p.cutouts, cut] };
  });
}

/** An outlet at the middle of the wall (the solver says if that lands on a joint). */
export function addOutlet(
  input: FlatGlassInput,
  kind: 'single-gang' | 'double-gang',
): FlatGlassInput {
  if (input.mode !== 'wall') return input;
  const { wall } = input;
  const outlet = {
    id: nextId(
      'o',
      wall.outlets.map((o) => o.id),
    ),
    kind,
    center: { x: Math.floor(wall.width.valueTicks / 2), y: Math.floor(wall.height.valueTicks / 2) },
  };
  return { ...input, wall: { ...wall, outlets: [...wall.outlets, outlet] } } satisfies Wall;
}
