import { EDGEWORK_KINDS, MAX_COORD_TICKS } from '@openglazier/core/geometry';
import { z } from 'zod';

export const LAYER_ROLES = ['outline', 'holes', 'cutouts', 'ignore'] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];
export type DxfUnit = 'in' | 'ft' | 'mm' | 'cm' | 'm';

export const UNIT_TICKS: Readonly<Record<DxfUnit, number>> = {
  in: 8128,
  ft: 97_536,
  mm: 320,
  cm: 3200,
  m: 320_000,
};
/** $INSUNITS codes we read; anything else (0 = unitless) is unknown. */
export const INSUNITS: ReadonlyMap<number, DxfUnit> = new Map([
  [1, 'in'],
  [2, 'ft'],
  [4, 'mm'],
  [5, 'cm'],
  [6, 'm'],
]);

export const DxfImportProfile = z.object({
  units: z.enum(['auto', 'in', 'ft', 'mm', 'cm', 'm']).default('auto'),
  /** Case-insensitive, `*` is a wildcard, the first match wins. */
  layers: z
    .array(z.object({ match: z.string().min(1).max(255), role: z.enum(LAYER_ROLES) }))
    .max(100)
    .default([]),
  defaultRole: z.enum(LAYER_ROLES).default('outline'),
  joinToleranceTicks: z.int().min(1).max(2032).default(127),
  extendCornersTicks: z.int().min(0).max(8128).default(0),
  minHoleDiameterTicks: z.int().min(0).max(8128).default(1016),
  glass: z
    .object({ type: z.string().min(1), thicknessTicks: z.int().positive().max(MAX_COORD_TICKS) })
    .default({ type: 'clear', thicknessTicks: 3048 }),
  edgework: z.enum(EDGEWORK_KINDS).default('flat-polish'),
});
export type DxfImportProfile = z.infer<typeof DxfImportProfile>;

/** What `writeDxf` emits. */
export const OPENGLAZIER_DXF_PROFILE: DxfImportProfile = DxfImportProfile.parse({
  units: 'auto',
  layers: [
    { match: 'CUT', role: 'outline' },
    { match: 'HOLES', role: 'holes' },
    { match: 'CUTOUTS', role: 'cutouts' },
    { match: 'DIMS', role: 'ignore' },
    { match: 'TEXT', role: 'ignore' },
  ],
  defaultRole: 'ignore',
});

/**
 * SYNTHETIC: a Flexijet / Proliner export with user-named layers; corners up to 1/2" short are
 * extended (FlexiCAD straightened edges). TODO(real-data): tune from the owner's exports (IN-3).
 */
export const LASER_MEASURE_PROFILE: DxfImportProfile = DxfImportProfile.parse({
  layers: [
    { match: 'DIM*', role: 'ignore' },
    { match: 'TEXT*', role: 'ignore' },
  ],
  extendCornersTicks: 4064,
});

/**
 * Layer name → role under `profile`, memoised per layer.
 * shortcut: globs become regexes; a profile pattern with many `*`s can backtrack on a long layer
 * name. Profiles are the owner's own; write a linear glob matcher if they ever come from a file.
 */
export function layerRoles(profile: DxfImportProfile): (layer: string) => LayerRole {
  const rules = profile.layers.map(({ match, role }) => {
    const glob = match.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*');
    return { re: new RegExp(`^${glob}$`, 'is'), role };
  });
  const memo = new Map<string, LayerRole>();
  return (layer) => {
    let role = memo.get(layer);
    if (role === undefined) {
      role = rules.find(({ re }) => re.test(layer))?.role ?? profile.defaultRole;
      memo.set(layer, role);
    }
    return role;
  };
}
