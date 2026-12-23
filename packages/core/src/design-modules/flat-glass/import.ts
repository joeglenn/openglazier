import type { EdgeworkKind } from '../../geometry/features.js';
import type { FlatGlassInput, ImportedPiece } from './schema.js';

/** One custom piece per imported outline: cut-outs as rings c1…, drilled holes as features h1…. */
export function flatInputFromImport(
  pieces: readonly ImportedPiece[],
  opts: {
    readonly glass: { readonly type: string; readonly thicknessTicks: number };
    readonly edgework: EdgeworkKind;
    readonly source?: FlatGlassInput['source'];
  },
): FlatGlassInput {
  const n = (prefix: string, i: number) => `${prefix}${String(i + 1)}`;
  return {
    mode: 'pieces',
    ...(opts.source ? { source: opts.source } : {}),
    pieces: pieces.map((p, i) => ({
      id: n('dxf-', i),
      qty: 1,
      shape: { kind: 'custom', outer: p.outer },
      sizeFrom: 'glass',
      glass: { ...opts.glass },
      edgework: opts.edgework,
      features: p.holes.map((h, j) => ({ kind: 'hole', id: n('h', j), ...h })),
      cutouts: p.cutouts.map((ring, j) => ({ kind: 'ring', id: n('c', j), ring })),
    })),
  };
}
