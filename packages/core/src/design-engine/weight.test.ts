import { describe, expect, it } from 'vitest';
import { rect } from '../geometry/ring.js';
import type { Panel } from './validation.js';
import { doorWeightGrams } from './weight.js';

const IN = 8128;
const T = 3 * 1016; // 3/8"

function door(w: number, h: number, thicknessTicks: number): Panel {
  return {
    id: 'd1',
    role: 'door',
    shape: rect(w, h),
    glass: { type: 'clear', thicknessTicks },
    edgework: [],
    features: [],
    cutSize: { widthTicks: w, heightTicks: h },
  };
}

describe('doorWeightGrams', () => {
  it('3/8" 32"×76" door weighs 37 362 g', () => {
    expect(doorWeightGrams(door(32 * IN, 76 * IN, T))).toBe(37_362n);
  });
  it('uses the given density and floors', () => {
    // 1 cm³ of glass: 3200 ticks cubed.
    expect(doorWeightGrams(door(3200, 3200, 3200), 2500)).toBe(2n);
    expect(doorWeightGrams(door(3200, 3200, 3200), 2999)).toBe(2n);
    expect(doorWeightGrams(door(3200, 3200, 3200), 3000)).toBe(3n);
  });
});
