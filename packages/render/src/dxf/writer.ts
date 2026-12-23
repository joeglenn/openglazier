import type { Panel } from '@openglazier/core/design-engine';
import {
  bbox,
  normalise,
  placeCutout,
  type CutoutDef,
  type Ring,
} from '@openglazier/core/geometry';
import { formatCut, TICKS_PER_INCH } from '@openglazier/core/units';
import { cutOutline } from '../outline.js';

export interface DxfOptions {
  readonly includeCutouts: boolean;
  /** Needed to draw cutouts; without a def a cutout is left off. */
  readonly cutouts?: ReadonlyMap<string, CutoutDef>;
}

const LAYERS = [
  ['CUT', 7],
  ['HOLES', 1],
  ['CUTOUTS', 3],
  ['DIMS', 5],
  ['TEXT', 2],
] as const;
type Layer = (typeof LAYERS)[number][0];

/** Gap between panels laid out side by side: 4". */
const GAP_TICKS = 4 * TICKS_PER_INCH;
const inch = (ticks: number) => (ticks / TICKS_PER_INCH).toFixed(6);

/** Group-code/value pairs, one per line, as DXF wants. */
const pairs = (...kv: readonly (string | number)[]) => kv.join('\n');

function polyline(layer: Layer, r: Ring, dx: number): string | undefined {
  const { vertices } = normalise({ outer: r, holes: [] }).outer;
  // After dedupe a ring needs 3 vertices, or 2 joined by arcs; anything less is degenerate.
  if (vertices.length < (vertices.some((v) => v.bulge !== 0) ? 2 : 3)) return undefined;
  return pairs(
    0,
    'LWPOLYLINE',
    8,
    layer,
    100,
    'AcDbEntity',
    100,
    'AcDbPolyline',
    90,
    vertices.length,
    70,
    1,
    ...vertices.flatMap((v) => [
      10,
      inch(v.x + dx),
      20,
      inch(v.y),
      ...(v.bulge === 0 ? [] : [42, v.bulge.toFixed(9)]),
    ]),
  );
}

function panelEntities(p: Panel, dx: number, opts: DxfOptions): string[] {
  const b = bbox(p.shape);
  const out = [
    polyline('CUT', cutOutline(p), dx),
    ...p.shape.holes.map((h) => polyline('CUT', h, dx)),
  ];
  for (const f of p.features) {
    if (f.kind === 'hole') {
      out.push(
        pairs(
          0,
          'CIRCLE',
          8,
          'HOLES',
          10,
          inch(f.center.x + dx),
          20,
          inch(f.center.y),
          40,
          inch(f.diameterTicks / 2),
        ),
      );
    }
    const def = f.kind === 'cutout' && opts.includeCutouts ? opts.cutouts?.get(f.defId) : undefined;
    if (f.kind === 'cutout' && def) out.push(polyline('CUTOUTS', placeCutout(f, def).outer, dx));
  }
  const label = `${p.id} ${formatCut(p.cutSize.widthTicks)} x ${formatCut(p.cutSize.heightTicks)}`;
  out.push(
    pairs(
      0,
      'TEXT',
      8,
      'TEXT',
      10,
      inch(b.minX + dx),
      20,
      inch(b.minY - TICKS_PER_INCH),
      40,
      '0.5',
      1,
      label,
    ),
  );
  return out.filter((e) => e !== undefined);
}

/**
 * DXF R2000 in inches, finished size only (O9 shortcut). Panels sit side by side along x.
 * shortcut: no handles, CLASSES or OBJECTS sections and nothing on DIMS yet; add them if a CAM
 * package rejects the file.
 */
export function writeDxf(panels: readonly Panel[], opts: DxfOptions): string {
  let x = 0;
  const entities = panels.flatMap((p) => {
    const b = bbox(p.shape);
    const dx = x - b.minX;
    x += b.maxX - b.minX + GAP_TICKS;
    return panelEntities(p, dx, opts);
  });
  return `${pairs(
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    1,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'TABLES',
    0,
    'TABLE',
    2,
    'LAYER',
    70,
    LAYERS.length,
    ...LAYERS.flatMap(([name, colour]) => [
      0,
      'LAYER',
      2,
      name,
      70,
      0,
      62,
      colour,
      6,
      'CONTINUOUS',
    ]),
    0,
    'ENDTAB',
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
    ...entities,
    0,
    'ENDSEC',
    0,
    'EOF',
  )}\n`;
}
