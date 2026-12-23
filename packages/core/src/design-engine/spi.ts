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

interface HoleSpec {
  readonly xTicks: number;
  readonly yTicks: number;
  readonly diameterTicks: number;
}

/** See HardwareSpecSchema (hardware.ts) for what each field means. */
export interface HardwareSpec {
  readonly sku: string;
  readonly role: 'hinge' | 'clamp' | 'pivot' | 'handle' | 'channel' | 'header' | 'track';
  readonly ratingGrams?: number | undefined;
  readonly cutoutDefId?: string | undefined;
  readonly holes?: readonly HoleSpec[] | undefined;
  readonly notch?: { readonly widthTicks: number; readonly depthTicks: number } | undefined;
  readonly panelCutoutDefId?: string | undefined;
  readonly panelHoles?: readonly HoleSpec[] | undefined;
  readonly glassTicks?: { readonly min: number; readonly max: number } | undefined;
  readonly capacities?:
    | readonly {
        readonly count: number;
        readonly maxGrams: number;
        readonly maxWidthTicks: number;
        readonly glassTicks?: number | undefined;
      }[]
    | undefined;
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
  /** A cut piece: its plan mark and the mitre at each end, tenths of a degree off square. */
  readonly cut?: { readonly mark: string; readonly mitreDeciDeg: readonly [number, number] };
  /** The hardware finish the design asked for; pricing picks `<sku>|<finish>` when the book has it. */
  readonly finish?: string;
}

export interface LabourLine {
  readonly code: string;
  readonly minutes: number;
}

/** A fitting drawn in 3D, in panel-local ticks (x along the panel, y up). */
export interface SceneFitting {
  readonly role: 'hinge' | 'clamp' | 'handle' | 'patch' | 'standoff' | 'spigot';
  readonly at: Vec2;
}

export interface SceneGraph {
  /** The hardware finish, for the fittings' colour; omitted = the style's own (chrome). */
  readonly finish?: string;
  readonly panels: readonly {
    readonly panelId: string;
    readonly transform: readonly number[]; // 4×4 column-major, inches
    /** `swingDeg`: the turn about axis a→b (right-hand rule) when fully open; default 90. */
    readonly hinge?: { readonly axis: readonly [Vec2, Vec2]; readonly swingDeg?: number };
    readonly fittings?: readonly SceneFitting[];
  }[];
  /**
   * Headers, tracks, shoes, caps and posts: plan points in ticks (as in PlanView), `heightTicks`
   * above the floor at `from`; `toHeightTicks` is the height at `to` (a pitched rail). A post
   * stands at `from`, from `heightTicks` up to `toHeightTicks`.
   */
  readonly rails?: readonly {
    readonly role: 'header' | 'track' | 'shoe' | 'cap' | 'post';
    readonly from: Vec2;
    readonly to: Vec2;
    readonly heightTicks: number;
    readonly toHeightTicks?: number;
  }[];
}

export interface PlanView {
  readonly segments: readonly {
    readonly panelId: string;
    readonly from: Vec2;
    readonly to: Vec2;
  }[];
  /** Text at plan points: run marks that match the cut list. */
  readonly labels?: readonly { readonly text: string; readonly at: Vec2 }[];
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
