export type DxfReadErrorCode =
  | 'DXF_EMPTY'
  | 'DXF_IS_DWG'
  | 'DXF_BINARY_UNSUPPORTED'
  | 'DXF_CORRUPT'
  | 'DXF_TOO_BIG'
  | 'DXF_BLOCK_RECURSION';

/** A whole-file failure: the file can't be read at all (per-entity problems are diagnostics). */
export class DxfReadError extends Error {
  constructor(
    readonly code: DxfReadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DxfReadError';
  }
}

export const DXF_LIMITS = {
  bytes: 10 * 2 ** 20,
  entities: 50_000,
  vertices: 200_000,
  blockDepth: 8,
  splinePoints: 10_000,
} as const;
