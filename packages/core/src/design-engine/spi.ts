import type { z } from 'zod';
import type { CutoutDef } from '../geometry/features.js';
import type { Vec2 } from '../geometry/types.js';
import type { Diagnostic } from './diagnostics.js';
import type { RuleSet } from './rules.js';
import type { Panel } from './validation.js';

/** The module SPI (spec §2.6). */
export type ModuleId = 'test-panel' | 'shower' | 'flat-glass' | 'entrance' | 'railing';

export interface Template<I> {
  readonly id: string;
  readonly name: string;
  readonly input: I;
}

export interface HardwareSpec {
  readonly sku: string;
  readonly role: 'hinge' | 'clamp' | 'pivot' | 'handle' | 'channel' | 'header' | 'track';
  readonly ratingGrams?: number;
  readonly cutoutDefId?: string;
  readonly styleIds: readonly string[];
}

export interface CatalogSnapshot {
  readonly cutouts: ReadonlyMap<string, CutoutDef>;
  readonly hardware: ReadonlyMap<string, HardwareSpec>;
}

export interface SolveContext {
  readonly rules: RuleSet;
  readonly catalog: CatalogSnapshot;
  readonly units: 'imperial' | 'metric';
}

export interface BomLine {
  readonly sku: string;
  readonly qty: number;
  readonly panelId?: string;
  /** Per piece, for hardware cut to length (a track, a header). */
  readonly lengthTicks?: number;
}

export interface LabourLine {
  readonly code: string;
  readonly minutes: number;
}

export interface SceneGraph {
  readonly panels: readonly {
    readonly panelId: string;
    readonly transform: readonly number[]; // 4×4 column-major, inches
    readonly hinge?: { readonly axis: readonly [Vec2, Vec2] };
  }[];
}

export interface PlanView {
  readonly segments: readonly {
    readonly panelId: string;
    readonly from: Vec2;
    readonly to: Vec2;
  }[];
}

export interface DesignResult {
  readonly panels: readonly Panel[];
  readonly hardware: readonly BomLine[];
  readonly labour: readonly LabourLine[];
  readonly diagnostics: readonly Diagnostic[];
  readonly scene: SceneGraph;
  readonly plan: PlanView;
}

export interface DesignModule<I> {
  readonly id: ModuleId;
  /** Bump whenever the golden output changes. */
  readonly version: number;
  readonly inputSchema: z.ZodType<I>;
  templates(): readonly Template<I>[];
  solve(input: I, ctx: SolveContext): DesignResult;
}
