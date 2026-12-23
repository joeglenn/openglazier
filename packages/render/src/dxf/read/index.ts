import type { ImportedPiece } from '@openglazier/core/design-modules';
import type { Diagnostic } from '@openglazier/core/geometry';
import { TICKS_PER_INCH } from '@openglazier/core/units';
import { toPaths, type Path } from './entities.js';
import { readGroups } from './groups.js';
import { buildLoops, type Loop } from './loops.js';
import { nestPieces } from './pieces.js';
import {
  INSUNITS,
  UNIT_TICKS,
  layerRoles,
  type DxfImportProfile,
  type DxfUnit,
  type LayerRole,
} from './profile.js';

export { DxfReadError, DXF_LIMITS, type DxfReadErrorCode } from './errors.js';
export {
  DxfImportProfile,
  LASER_MEASURE_PROFILE,
  LAYER_ROLES,
  OPENGLAZIER_DXF_PROFILE,
  type DxfUnit,
  type LayerRole,
} from './profile.js';

export interface DxfPreview {
  readonly units: { readonly declared: DxfUnit | null; readonly used: DxfUnit | null };
  readonly layers: readonly {
    readonly name: string;
    readonly role: LayerRole;
    readonly entities: Readonly<Record<string, number>>;
  }[];
  readonly pieces: readonly ImportedPiece[];
  readonly diagnostics: readonly Diagnostic[];
}

/** DXF text → pieces in ticks, per the profile's units and layer roles. Throws DxfReadError only. */
export function readDxf(text: string, profile: DxfImportProfile): DxfPreview {
  const file = readGroups(text);
  const declared = INSUNITS.get(file.insUnits ?? 0) ?? null;
  const used = profile.units === 'auto' ? declared : profile.units;
  const role = layerRoles(profile);
  const read = toPaths(file, used ? UNIT_TICKS[used] : TICKS_PER_INCH);
  const layers = [...read.counts].map(([name, byType]) => ({
    name,
    role: role(name),
    entities: Object.fromEntries(byType),
  }));
  const diagnostics: Diagnostic[] = read.diagnostics
    .filter((d) => role(d.layer) !== 'ignore')
    .map(({ severity, code, message }) => ({ severity, code, message }));
  const units = { declared, used };
  if (!used) {
    diagnostics.push({
      severity: 'error',
      code: 'DXF_UNITS_UNKNOWN',
      message: 'The file does not say whether it is in inches or millimetres; choose the units.',
    });
    return { units, layers, pieces: [], diagnostics };
  }

  const byRole = new Map<Exclude<LayerRole, 'ignore'>, Path[]>();
  for (const p of read.paths) {
    const r = role(p.layer);
    if (r === 'ignore') continue;
    const list = byRole.get(r);
    if (list) list.push(p);
    else byRole.set(r, [p]);
  }
  const loopOpts = {
    ...profile,
    units: used === 'in' || used === 'ft' ? 'imperial' : 'metric',
  } as const;
  const loops: { role: Exclude<LayerRole, 'ignore'>; loop: Loop }[] = [];
  // Ends join only within one role, so a hole's line never closes an outline.
  for (const [r, paths] of byRole) {
    const built = buildLoops(paths, UNIT_TICKS[used], loopOpts);
    for (const d of built.diagnostics) diagnostics.push(d);
    for (const loop of built.loops) loops.push({ role: r, loop });
  }
  const nested = nestPieces(loops, loopOpts);
  for (const d of nested.diagnostics) diagnostics.push(d);
  return { units, layers, pieces: nested.pieces, diagnostics };
}
