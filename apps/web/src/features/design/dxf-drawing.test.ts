import { describe, expect, it } from 'vitest';
import { drawDxfSvg, locationsOf } from './dxf-drawing.js';

const IN = 8128;

describe('DXF preview drawing', () => {
  it('reads the point out of open-loop and corner messages, in their units', () => {
    const at = locationsOf([
      {
        severity: 'error',
        code: 'DXF_OPEN_LOOP',
        message:
          'The outline on layer "0" is open at 9 7/8", -10"; the nearest other end is 3/8" away.',
      },
      {
        severity: 'warning',
        code: 'DXF_CORNER_EXTENDED',
        message:
          "Corner at 250.5 mm, 0 mm: two edges that didn't meet were extended by 1 mm and 2 mm.",
      },
      {
        severity: 'error',
        code: 'DXF_OPEN_LOOP',
        message: '120 line ends join nothing; the first is at 1", 2".',
      },
      { severity: 'error', code: 'DXF_NOT_FLAT', message: 'LINE at line 3 is not flat.' },
    ]);
    expect(at).toEqual([
      { x: (79 * IN) / 8, y: -10 * IN, severity: 'error' },
      { x: 250.5 * 320, y: 0, severity: 'warning' },
      { x: IN, y: 2 * IN, severity: 'error' },
    ]);
  });

  it('draws each path in its role colour, arcs as arcs, y up, and a ring at each location', () => {
    const svg = drawDxfSvg(
      [
        {
          layer: 'GLASS',
          source: 'LWPOLYLINE line 1',
          closed: true,
          points: [
            { x: 0, y: 0, bulge: 0 },
            { x: 10, y: 0, bulge: 1 },
            { x: 10, y: 10, bulge: 0 },
          ],
        },
        {
          layer: 'DIMS',
          source: 'LINE line 9',
          closed: false,
          points: [
            { x: 0, y: 0, bulge: 0 },
            { x: 0, y: 10, bulge: 0 },
          ],
        },
      ],
      { GLASS: 'outline', DIMS: 'ignore' },
      IN,
      [{ x: 10 * IN, y: 10 * IN, severity: 'error' }],
    );
    expect(svg).toContain(
      '<path class="outline" d="M 0 0 L 81280 0 A 40640 40640 0 0 1 81280 -81280 L 0 0 Z"',
    );
    expect(svg).toContain('<path class="ignore" d="M 0 0 L 0 -81280"');
    expect(svg).toMatch(/<circle class="error" cx="81280" cy="-81280" r="\d+"/);
  });

  it('draws a 200 000-point outline (the reader cap) without overflowing', () => {
    const points = Array.from({ length: 200_000 }, (_, i) => ({ x: i, y: i % 2, bulge: 0 }));
    const svg = drawDxfSvg(
      [{ layer: '0', source: 'LWPOLYLINE line 1', closed: false, points }],
      {},
      1,
      [],
    );
    expect(svg).toContain('viewBox="-12000 -12001 223999 ');
  });
});
