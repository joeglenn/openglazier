import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { BomLine, LabourLine } from '../../design-engine/spi.js';
import { validate, type Measure, type Panel } from '../../design-engine/validation.js';
import { rect } from '../../geometry/ring.js';
import { toTicks } from '../../units/length.js';
import { paramTicks } from '../shower/rules.js';
import { addCutouts } from './cutouts.js';
import type { CutoutInput, FlatGlassInput, OUTLET_KINDS } from './schema.js';

/** SYNTHETIC outlet and switch cut-outs. TODO(real-data): the owner's electrician sizes. */
export const OUTLET_SIZES: Readonly<
  Record<(typeof OUTLET_KINDS)[number], { w: number; h: number }>
> = {
  'single-gang': { w: 20320, h: 34544 }, // 2 1/2" × 4 1/4"
  'double-gang': { w: 34544, h: 34544 }, // 4 1/4" × 4 1/4"
};

/** SYNTHETIC install minutes per wall panel. TODO(real-data): the owner's labour table. */
const WALL_PANEL_MINUTES = 45;

const error = (code: string, message: string, featureIds?: readonly string[]): Diagnostic => ({
  severity: 'error',
  code,
  message,
  ...(featureIds ? { target: { featureIds } } : {}),
});

/**
 * Glass walls, mirror walls and backsplashes: the wall split into panels left to right, with end
 * and joint gaps, outlet cut-outs and the fixing hardware.
 * shortcut: rectangular walls only; an out-of-level wall is drawn as custom pieces until the owner asks.
 */
export function solveWall(
  input: Extract<FlatGlassInput, { mode: 'wall' }>,
  rules: RuleSet,
): {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
  readonly placements: readonly {
    readonly panelId: string;
    readonly x: number;
    readonly y: number;
  }[];
} {
  const { wall } = input;
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `flat.${key}`, diagnostics);
  const [edge, joint, top, bottom] = [
    p('wallEdgeGapTicks'),
    p('jointGapTicks'),
    p('topGapTicks'),
    p('bottomGapTicks'),
  ];
  const W = wall.width.valueTicks;
  const n = typeof wall.panels === 'number' ? wall.panels : wall.panels.length;
  const clearance = 2 * edge + (n - 1) * joint;
  const widths =
    typeof wall.panels === 'number'
      ? Array<number>(n).fill(toTicks((W - clearance) / n, 'down'))
      : wall.panels.map((m) => m.valueTicks);
  const height = toTicks(wall.height.valueTicks - top - bottom, 'down');
  const ids = widths.map((_, i) => `p${String(i + 1)}`);
  const measures: Measure[] = [
    { id: 'wall.width', label: 'Wall width', ...wall.width },
    { id: 'wall.height', label: 'Wall height', ...wall.height },
    ...(typeof wall.panels === 'number'
      ? []
      : wall.panels.map((m, i) => ({
          id: `${ids[i] ?? ''}.width`,
          label: `Panel ${String(i + 1)} width`,
          ...m,
        }))),
  ];
  if (height <= 0 || widths.some((w) => w <= 0)) {
    diagnostics.push(
      error('PANEL_TOO_SMALL', 'The wall is smaller than its gaps; there is no glass to cut'),
    );
    return { panels: [], hardware: [], labour: [], diagnostics, placements: [] };
  }

  const placements = widths.map((_, i) => ({
    panelId: ids[i] ?? '',
    x: edge + widths.slice(0, i).reduce((s, w) => s + w + joint, 0),
    y: bottom,
  }));
  const cutouts = new Map<string, CutoutInput[]>();
  for (const o of wall.outlets) {
    const { w, h } = OUTLET_SIZES[o.kind];
    const x0 = o.center.x - Math.floor(w / 2);
    const y0 = o.center.y - Math.floor(h / 2);
    if (x0 < 0 || y0 < 0 || x0 + w > W || y0 + h > wall.height.valueTicks) {
      diagnostics.push(error('OUTLET_OUTSIDE_WALL', `Outlet ${o.id} is not on the wall`, [o.id]));
      continue;
    }
    // An outlet across a joint, two panels or a wall end would leave a sliver of glass at the cut.
    const at = placements.find((pl, i) => pl.x <= x0 && x0 + w <= pl.x + (widths[i] ?? 0));
    if (!at) {
      diagnostics.push(
        error('OUTLET_ON_JOINT', `Outlet ${o.id} crosses a panel joint; move it onto one panel`, [
          o.id,
        ]),
      );
      continue;
    }
    const local = { x: o.center.x - at.x, y: o.center.y - at.y };
    const list = cutouts.get(at.panelId) ?? [];
    list.push({ id: o.id, kind: 'rect', center: local, widthTicks: w, heightTicks: h });
    cutouts.set(at.panelId, list);
  }

  const panels = widths.map((w, i): Panel => {
    const id = ids[i] ?? '';
    const outline = rect(w, height);
    const cut = addCutouts(outline, cutouts.get(id) ?? [], input.glass, rules, id);
    diagnostics.push(...cut.diagnostics);
    return {
      id,
      role: 'lite',
      shape: cut.shape,
      glass: input.glass,
      edgework: outline.outer.vertices.map(() => input.edgework),
      features: [],
      cutSize: { widthTicks: w, heightTicks: height },
    };
  });

  const clipEdges = { clips: 2, 'j-channel': 1, adhesive: 0 }[wall.fixing];
  const spacing = clipEdges ? p('clipSpacingTicks') : 0;
  const clips = widths.reduce(
    (s, w) => s + clipEdges * Math.max(2, spacing > 0 ? Math.ceil(w / spacing) : 0),
    0,
  );
  const hardware: BomLine[] = [
    ...(wall.fixing === 'j-channel'
      ? [{ sku: 'GENERIC-J-CHANNEL', qty: 1, lengthTicks: W - 2 * edge }]
      : []),
    ...(clips ? [{ sku: 'GENERIC-MIRROR-CLIP', qty: clips }] : []),
  ];
  diagnostics.push(
    ...validate(panels, {
      rules,
      requiredMeasures: [],
      measures,
      sumChecks:
        typeof wall.panels === 'number'
          ? []
          : [
              {
                totalId: 'wall.width',
                partIds: ids.map((id) => `${id}.width`),
                clearanceTicks: clearance,
              },
            ],
    }),
  );
  return {
    panels,
    hardware,
    labour: [{ code: 'flat.install.wall-panel', minutes: WALL_PANEL_MINUTES * n }],
    diagnostics,
    placements,
  };
}
