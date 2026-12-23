import { describe, expect, it } from 'vitest';
import { TEST_PANEL_START, toInput } from './test-panel-form.js';

const IN = 8128;

describe('toInput', () => {
  it('parses fractional and metric lengths to exact ticks', () => {
    const { input, errors } = toInput({ ...TEST_PANEL_START, width: '36 3/8', height: '924mm' });
    expect(errors).toEqual({});
    expect(input?.widthTicks).toBe(36 * IN + (3 * IN) / 8);
    expect(input?.heightTicks).toBe(295_680);
    expect(input?.features).toEqual([]);
  });

  it('an unparseable length is a field error and no input', () => {
    const { input, errors } = toInput({ ...TEST_PANEL_START, width: 'wide' });
    expect(input).toBeNull();
    expect(errors.width).toBeDefined();
  });

  it('a filled-in hole becomes a hole feature at its centre', () => {
    const { input } = toInput({ ...TEST_PANEL_START, holeDiameter: '1', holeX: '10', holeY: '2' });
    expect(input?.features).toEqual([
      { kind: 'hole', id: 'h1', center: { x: 10 * IN, y: 2 * IN }, diameterTicks: IN },
    ]);
  });

  it('a half-filled hole asks for the missing fields', () => {
    const { input, errors } = toInput({ ...TEST_PANEL_START, holeDiameter: '1' });
    expect(input).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['holeX', 'holeY']);
  });
});
