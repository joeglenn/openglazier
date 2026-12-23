import { z } from 'zod';
import { EDGEWORK_KINDS } from '../../geometry/features.js';
import { MAX_COORD_TICKS, type Ring, type Vec2 } from '../../geometry/types.js';
import { MeasureInput } from '../shower/schema.js';

const coord = z.int().min(-MAX_COORD_TICKS).max(MAX_COORD_TICKS);
const size = z.int().positive().max(MAX_COORD_TICKS);
const id = z.string().min(1);
const Vec2Input = z.object({ x: coord, y: coord });
const Edgework = z.enum(EDGEWORK_KINDS);
const unique = (xs: readonly { id: string }[]) => new Set(xs.map((x) => x.id)).size === xs.length;

export const RingInput: z.ZodType<Ring> = z.object({
  vertices: z
    .array(z.object({ x: coord, y: coord, bulge: z.number().min(-100).max(100) }))
    .max(5000)
    .refine(
      (v) => v.length >= 3 || (v.length === 2 && v.some((p) => p.bulge !== 0)),
      'a ring needs 3 vertices, or 2 joined by an arc',
    ),
});

export const CutoutInput = z.discriminatedUnion('kind', [
  z.object({
    id,
    kind: z.literal('rect'),
    center: Vec2Input,
    widthTicks: size,
    heightTicks: size,
    cornerRadiusTicks: z.int().nonnegative().max(MAX_COORD_TICKS).optional(),
  }),
  z.object({ id, kind: z.literal('ring'), ring: RingInput }),
]);
export type CutoutInput = z.infer<typeof CutoutInput>;

/** geometry's Feature without 'cutout' (flat-glass cut-outs become shape holes). */
export const FeatureInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hole'), id, center: Vec2Input, diameterTicks: size }),
  z.object({
    kind: z.literal('notch'),
    id,
    edge: z.int().nonnegative(),
    offsetTicks: z.int().nonnegative().max(MAX_COORD_TICKS),
    widthTicks: size,
    depthTicks: size,
    radiusTicks: z.int().nonnegative().max(MAX_COORD_TICKS),
  }),
  z.object({ kind: z.literal('corner-clip'), id, corner: z.int().nonnegative(), legTicks: size }),
]);
export type FeatureInput = z.infer<typeof FeatureInput>;

export const PieceShape = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rect'), width: MeasureInput, height: MeasureInput }),
  z.object({ kind: z.literal('circle'), diameter: MeasureInput }),
  /** `height` at the sides; a segmental arch of `rise` on top (at most a half circle). */
  z
    .object({
      kind: z.literal('arch-top'),
      width: MeasureInput,
      height: MeasureInput,
      rise: MeasureInput,
    })
    .refine((s) => 2 * s.rise.valueTicks <= s.width.valueTicks, {
      error: 'the rise can be at most half the width',
      path: ['rise'],
    }),
  z
    .object({
      kind: z.literal('radius-corners'),
      width: MeasureInput,
      height: MeasureInput,
      radiusTicks: z.int().nonnegative().max(MAX_COORD_TICKS),
    })
    .refine((s) => 2 * s.radiusTicks <= Math.min(s.width.valueTicks, s.height.valueTicks), {
      error: 'the corner radius can be at most half the short side',
      path: ['radiusTicks'],
    }),
  /** Drawn or imported. A clockwise ring is turned CCW, and edge indices (edgework, notches, corner clips) count along the CCW ring. */
  z.object({ kind: z.literal('custom'), outer: RingInput }),
]);
export type PieceShape = z.infer<typeof PieceShape>;

const Glass = z.object({ type: id, thicknessTicks: size });

export const Piece = z
  .object({
    id,
    label: z.string().max(200).optional(),
    qty: z.int().min(1).max(50).default(1),
    shape: PieceShape,
    sizeFrom: z.enum(['glass', 'opening']).default('glass'),
    glass: Glass,
    grid: z.object({ cols: z.int().min(1).max(20), rows: z.int().min(1).max(20) }).optional(),
    edgework: z.union([Edgework, z.array(Edgework).max(5000)]).default('flat-polish'),
    features: z.array(FeatureInput).max(200).default([]),
    cutouts: z.array(CutoutInput).max(200).default([]),
  })
  .refine((p) => p.sizeFrom === 'glass' || p.shape.kind !== 'custom', {
    error: 'opening sizes need a rect, circle, arch-top or radius-corners shape',
    path: ['sizeFrom'],
  })
  .refine((p) => unique([...p.features, ...p.cutouts]), {
    error: 'feature and cut-out ids must be unique',
    path: ['features'],
  });
export type Piece = z.infer<typeof Piece>;

export const OUTLET_KINDS = ['single-gang', 'double-gang'] as const;

export const WallInput = z.object({
  width: MeasureInput,
  height: MeasureInput,
  /** A count to split equally, or each panel's glass width, left to right. */
  panels: z.union([z.int().min(1).max(20), z.array(MeasureInput).min(1).max(20)]),
  fixing: z.enum(['clips', 'j-channel', 'adhesive']),
  /** Centres in wall coordinates: x from the left end, y from the bottom. */
  outlets: z
    .array(z.object({ id, kind: z.enum(OUTLET_KINDS), center: Vec2Input }))
    .max(50)
    .refine(unique, 'outlet ids must be unique')
    .default([]),
});
export type WallInput = z.infer<typeof WallInput>;

const Source = z.object({
  kind: z.literal('dxf'),
  fileKey: z.string().regex(/^[0-9a-f]{64}$/),
  fileName: z.string().min(1).max(255),
});

export const FlatGlassInput = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('pieces'),
    pieces: z.array(Piece).min(1).max(50).refine(unique, 'piece ids must be unique'),
    source: Source.optional(),
  }),
  z.object({
    mode: z.literal('wall'),
    wall: WallInput,
    glass: Glass,
    edgework: Edgework.default('flat-polish'),
    source: Source.optional(),
  }),
]);
export type FlatGlassInput = z.infer<typeof FlatGlassInput>;

/** One closed outline read from a DXF, with its cut-outs and drilled holes (render's reader output). */
export interface ImportedPiece {
  readonly outer: Ring;
  readonly cutouts: readonly Ring[];
  readonly holes: readonly { readonly center: Vec2; readonly diameterTicks: number }[];
}
