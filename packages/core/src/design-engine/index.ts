export type { Diagnostic } from './diagnostics.js';
export {
  applyHardwareProfile,
  DEFAULT_RULES,
  DeductionRule,
  HardwareProfile,
  JUNCTION_KINDS,
  PlacementRule,
  RETURN_JOINTS,
  RuleSet,
  ValidationThresholds,
  withDefaults,
  type JunctionKind,
} from './rules.js';
export { HardwareCatalog } from './hardware.js';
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
export { MeasurePathError, measureFields, withMeasures, type MeasureField } from './measures.js';
