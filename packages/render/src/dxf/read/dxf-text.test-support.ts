/** Builds DXF text from code/value pairs, one per line. */
export type Pair = readonly [number | string, number | string];

const text = (pairs: readonly Pair[]) => `${pairs.flat().join('\n')}\n`;
export const dxf = (...pairs: readonly Pair[]): string => text(pairs);

// concat, not spread: the cap tests build files with hundreds of thousands of pairs.
const wrap = (name: string, pairs: readonly Pair[]): Pair[] =>
  (
    [
      [0, 'SECTION'],
      [2, name],
    ] as Pair[]
  ).concat(pairs, [[0, 'ENDSEC']]);
export const section = (name: string, ...pairs: readonly Pair[]): Pair[] => wrap(name, pairs);

/** A whole file: optional $INSUNITS, BLOCKS as name → [base, pairs], and ENTITIES pairs. */
export function dxfFile(
  entities: readonly Pair[],
  opts: { insUnits?: number; blocks?: Record<string, readonly Pair[]> } = {},
): string {
  const header =
    opts.insUnits === undefined ? [] : section('HEADER', [9, '$INSUNITS'], [70, opts.insUnits]);
  const blocks = Object.entries(opts.blocks ?? {}).flatMap(([name, body]): Pair[] => [
    [0, 'BLOCK'],
    [8, '0'],
    [2, name],
    [70, 0],
    [10, 0],
    [20, 0],
    ...body,
    [0, 'ENDBLK'],
  ]);
  return text(header.concat(wrap('BLOCKS', blocks), wrap('ENTITIES', entities), [[0, 'EOF']]));
}

export const line = (layer: string, x1: number, y1: number, x2: number, y2: number): Pair[] => [
  [0, 'LINE'],
  [8, layer],
  [10, x1],
  [20, y1],
  [11, x2],
  [21, y2],
];

export const circle = (
  layer: string,
  x: number,
  y: number,
  r: number,
  extra: readonly Pair[] = [],
): Pair[] => [[0, 'CIRCLE'], [8, layer], [10, x], [20, y], [40, r], ...extra];

/** A closed LWPOLYLINE; each vertex is [x, y] or [x, y, bulge]. */
export const lwpoly = (
  layer: string,
  pts: readonly (readonly number[])[],
  extra: readonly Pair[] = [],
): Pair[] => [
  [0, 'LWPOLYLINE'],
  [8, layer],
  [90, pts.length],
  [70, 1],
  ...extra,
  ...pts.flatMap(([x = 0, y = 0, b]): Pair[] => [
    [10, x],
    [20, y],
    ...(b === undefined ? [] : [[42, b] as Pair]),
  ]),
];

/** Centre and radius of a CIRCLE path (two points joined by half circles). */
export function circleOf(p: { readonly points: readonly { x: number; y: number }[] } | undefined) {
  const [a, b] = p?.points ?? [];
  if (!a || !b) return undefined;
  const r = Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / 2;
  return [(a.x + b.x) / 2, (a.y + b.y) / 2, r].map((v) => Number(v.toFixed(9)) + 0);
}
