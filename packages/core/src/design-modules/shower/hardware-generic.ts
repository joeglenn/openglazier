import type { RuleSet } from '../../design-engine/rules.js';
import type { CatalogSnapshot, HardwareSpec } from '../../design-engine/spi.js';
import type { HardwareStyle } from './hardware.js';

/**
 * SYNTHETIC generic shower hardware, so the templates solve before a supplier catalogue is
 * imported. Ratings are placeholders. TODO(real-data): replace with the owner's catalogue.
 */
export const GENERIC_STYLE: HardwareStyle = {
  id: 'generic',
  name: 'GENERIC – chrome',
  byRole: {
    hinge: 'GENERIC-HINGE',
    clamp: 'GENERIC-CLAMP',
    pivot: 'GENERIC-PIVOT',
    handle: 'GENERIC-PULL',
    header: 'GENERIC-HEADER',
    track: 'GENERIC-TRACK',
  },
};

const SPECS: readonly HardwareSpec[] = [
  { sku: 'GENERIC-HINGE', role: 'hinge', ratingGrams: 20_000, styleIds: ['generic'] },
  { sku: 'GENERIC-CLAMP', role: 'clamp', styleIds: ['generic'] },
  { sku: 'GENERIC-PIVOT', role: 'pivot', styleIds: ['generic'] },
  { sku: 'GENERIC-PULL', role: 'handle', styleIds: ['generic'] },
  { sku: 'GENERIC-HEADER', role: 'header', styleIds: ['generic'] },
  { sku: 'GENERIC-TRACK', role: 'track', styleIds: ['generic'] },
];

export const GENERIC_SHOWER_CATALOG: CatalogSnapshot = {
  cutouts: new Map(),
  hardware: new Map(SPECS.map((s) => [s.sku, s])),
};

/** `base` plus the rules' hardware profile (it wins on a clash), and every style to pick from. */
export function withProfileHardware(
  base: CatalogSnapshot,
  rules: RuleSet,
): {
  readonly catalog: CatalogSnapshot;
  readonly styles: ReadonlyMap<string, HardwareStyle>;
  readonly defaultStyleId?: string;
} {
  const hw = rules.hardware;
  const styles = new Map([[GENERIC_STYLE.id, GENERIC_STYLE]]);
  if (!hw) return { catalog: base, styles };
  for (const s of hw.styles) styles.set(s.id, s);
  return {
    catalog: {
      cutouts: new Map([...base.cutouts, ...hw.cutouts.map((c) => [c.id, c] as const)]),
      hardware: new Map([...base.hardware, ...hw.items.map((i) => [i.sku, i] as const)]),
    },
    styles,
    ...(hw.defaultStyleId === undefined ? {} : { defaultStyleId: hw.defaultStyleId }),
  };
}
