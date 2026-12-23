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
    handle: 'GENERIC-PULL',
    header: 'GENERIC-HEADER',
    track: 'GENERIC-TRACK',
  },
};

const SPECS: readonly HardwareSpec[] = [
  { sku: 'GENERIC-HINGE', role: 'hinge', ratingGrams: 20_000, styleIds: ['generic'] },
  { sku: 'GENERIC-CLAMP', role: 'clamp', styleIds: ['generic'] },
  { sku: 'GENERIC-PULL', role: 'handle', styleIds: ['generic'] },
  { sku: 'GENERIC-HEADER', role: 'header', styleIds: ['generic'] },
  { sku: 'GENERIC-TRACK', role: 'track', styleIds: ['generic'] },
];

export const GENERIC_SHOWER_CATALOG: CatalogSnapshot = {
  cutouts: new Map(),
  hardware: new Map(SPECS.map((s) => [s.sku, s])),
};
