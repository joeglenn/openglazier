import { describe, expect, it } from 'vitest';
import { area, ringArea } from './measure.js';
import { normalise } from './normalise.js';
import { rect } from './ring.js';
import type { Ring, Shape } from './types.js';

const IN = 8128;

function withDuplicate(s: Shape): Shape {
  const [a, b, c, d] = s.outer.vertices;
  if (!a || !b || !c || !d) throw new Error('need 4 vertices');
  // Duplicate the second vertex (a zero-length edge) and repeat the first at the end (closing duplicate).
  return { ...s, outer: { vertices: [a, b, b, c, d, a] } };
}

const reversed = (r: Ring): Ring => ({ vertices: [...r.vertices].reverse() });

describe('normalise', () => {
  it('drops a duplicate vertex and a zero-length edge', () => {
    expect(normalise(withDuplicate(rect(IN, IN))).outer.vertices).toHaveLength(4);
  });
  it('makes the outer CCW and holes CW', () => {
    const hole = rect(IN, IN, { x: IN, y: IN }).outer;
    const s = normalise({ outer: reversed(rect(4 * IN, 4 * IN).outer), holes: [hole] });
    expect(area(s)).toBe(15 * IN * IN);
    expect(s.outer.vertices[0]).toEqual({ x: 0, y: 4 * IN, bulge: 0 });
    expect(ringArea(s.holes[0] ?? hole)).toBe(-IN * IN);
  });
  it('reversing a ring moves and negates its bulges, keeping the area', () => {
    const cwArch: Ring = {
      vertices: [
        { x: 0, y: 12 * IN, bulge: -1 },
        { x: 24 * IN, y: 12 * IN, bulge: 0 },
        { x: 24 * IN, y: 0, bulge: 0 },
        { x: 0, y: 0, bulge: 0 },
      ],
    };
    const s = normalise({ outer: cwArch, holes: [] });
    expect(s.outer.vertices.map((v) => v.bulge)).toEqual([0, 0, 0, 1]);
    expect(area(s) / IN ** 2).toBeCloseTo(288 + 72 * Math.PI, 3);
  });
  it('drops zero-area holes', () => {
    const sliver: Ring = {
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: IN, y: 0, bulge: 0 },
        { x: 2 * IN, y: 0, bulge: 0 },
      ],
    };
    expect(normalise({ outer: rect(4 * IN, 4 * IN).outer, holes: [sliver] }).holes).toEqual([]);
  });
});
