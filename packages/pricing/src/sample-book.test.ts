import { describe, expect, it } from 'vitest';
import { SAMPLE_BOOK } from './sample-book.js';

// The entrance module's SYNTHETIC SKUs (core's entrance module.test pins the same list against its
// templates). pricing may not import design-modules, so the solved-template price check is the
// api's (Task 20).
const ENTRANCE_SKUS = [
  'GENERIC-FIN-CLAMP',
  'GENERIC-FLOOR-GUIDE',
  'GENERIC-FLOOR-KEEPER',
  'GENERIC-FLOOR-PIVOT',
  'GENERIC-FLOOR-SPRING',
  'GENERIC-FLUSH-PULL',
  'GENERIC-GLASS-CLAMP',
  'GENERIC-PATCH-BOTTOM',
  'GENERIC-PATCH-CORNER',
  'GENERIC-PATCH-LOCK',
  'GENERIC-PATCH-TOP',
  'GENERIC-PATCH-TRANSOM',
  'GENERIC-PULL-PAIR',
  'GENERIC-SLIDE-CARRIER',
  'GENERIC-SLIDE-TRACK',
  'GENERIC-TOP-PIVOT',
  'GENERIC-U-CHANNEL',
];
const LINFT = ['GENERIC-SLIDE-TRACK', 'GENERIC-U-CHANNEL'];

describe('SAMPLE_BOOK', () => {
  it('prices every entrance SKU, its glass and its processes: no MISSING_PRICE', () => {
    const keys = new Map(SAMPLE_BOOK.lines.map((l) => [`${l.targetKind}:${l.targetKey}`, l.unit]));
    for (const sku of ENTRANCE_SKUS) {
      expect([sku, keys.get(`hardware:${sku}`)]).toEqual([
        sku,
        LINFT.includes(sku) ? 'linft' : 'each',
      ]);
    }
    for (const k of [
      'glass:clear|4064',
      'glass:clear|6096',
      'process:notch:patch',
      'process:notch:lock',
      'process:hole:upto-1in',
      'process:edge:flat-polish',
      'process:edge:pencil',
    ]) {
      expect([k, keys.has(k)]).toEqual([k, true]);
    }
  });

  it('prices every railing SKU (lin ft for shoe, cap and handrail)', () => {
    // Pinned against the railing templates in core's railing/module.test.ts.
    const keys = new Map(SAMPLE_BOOK.lines.map((l) => [`${l.targetKind}:${l.targetKey}`, l.unit]));
    const linft = ['GENERIC-BASE-SHOE', 'GENERIC-CAP-SQUARE', 'GENERIC-HANDRAIL-ROUND'];
    for (const sku of [
      ...linft,
      'GENERIC-CAP-END',
      'GENERIC-CAP-RAKE-CONNECTOR',
      'GENERIC-CAP-WALL-BRACKET',
      'GENERIC-GLAZING-CEMENT',
      'GENERIC-POOL-HINGE-G2G',
      'GENERIC-POOL-HINGE-W2G',
      'GENERIC-POOL-LATCH',
      'GENERIC-POST',
      'GENERIC-RAIL-CLAMP',
      'GENERIC-SHOE-DRY-SHIMS',
      'GENERIC-SHOE-END-CAP',
      'GENERIC-SPIGOT',
      'GENERIC-STANDOFF',
    ]) {
      expect([sku, keys.get(`hardware:${sku}`)]).toEqual([
        sku,
        linft.includes(sku) ? 'linft' : 'each',
      ]);
    }
  });
});
