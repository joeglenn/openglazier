export type { Diagnostic } from './diagnostics.js';
export {
  DEFAULT_RULES,
  DeductionRule,
  JUNCTION_KINDS,
  PlacementRule,
  RuleSet,
  ValidationThresholds,
  type JunctionKind,
} from './rules.js';
export {
  VALIDATION_RULES,
  validate,
  type Measure,
  type Panel,
  type ValidationContext,
  type ValidationRule,
} from './validation.js';
export { doorWeightGrams } from './weight.js';
export { canonicalJson } from './canonical-json.js';
export { fnv1a64, resultHash } from './hash.js';
export type {
  BomLine,
  CatalogSnapshot,
  DesignModule,
  DesignResult,
  HardwareSpec,
  LabourLine,
  ModuleId,
  PlanView,
  SceneFitting,
  SceneGraph,
  SolveContext,
  Template,
} from './spi.js';
