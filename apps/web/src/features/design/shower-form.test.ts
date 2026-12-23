import { DESIGN_MODULES, type ShowerInput } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import { fieldsOf, parseField, setField, shapeOf } from './shower-form.js';

const IN = 8128;
const template = (id: string): ShowerInput => {
  const t = DESIGN_MODULES.shower.templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t.input;
};

describe('shower form', () => {
  it('lists the measures the template needs', () => {
    expect(fieldsOf(template('door-panel-return-90')).map((f) => f.key)).toEqual([
      'widthTop',
      'widthMid',
      'widthBottom',
      'heightLeft',
      'heightRight',
      'finishedHeight',
      'door:d1',
      'return:r1',
    ]);
    expect(fieldsOf(template('knee-wall-notched')).map((f) => f.key)).toContain('kneeThickness');
    expect(fieldsOf(template('steam-transom')).find((f) => f.key === 'transom:t1')?.ticks).toBe(
      12 * IN,
    );
  });

  it('sets and clears measures, keeping their accuracy', () => {
    const base = template('door-panel');
    const approx = {
      ...base,
      opening: {
        ...base.opening,
        widthTop: { valueTicks: 60 * IN, accuracy: 'approximate' as const },
      },
    };
    expect(setField(approx, 'widthTop', 59 * IN).opening.widthTop).toEqual({
      valueTicks: 59 * IN,
      accuracy: 'approximate',
    });
    expect('widthTop' in setField(base, 'widthTop', undefined).opening).toBe(false);
    expect(setField(base, 'heightLeft', 72 * IN).opening.heightLeft?.accuracy).toBe('accurate');
    expect(setField(base, 'finishedHeight', 70 * IN).opening.finishedHeightTicks).toBe(70 * IN);
  });

  it('door width, return depth, transom and knee wall', () => {
    const door = setField(template('door-panel'), 'door:d1', 30 * IN).elements[0];
    expect(door?.kind === 'door' && door.widthTicks).toBe(30 * IN);
    const cleared = setField(template('door-panel'), 'door:d1', undefined).elements[0];
    expect(cleared && 'widthTicks' in cleared).toBe(false);
    const corner = setField(template('door-panel-return-90'), 'return:r1', 30 * IN).elements[2];
    expect(corner?.kind === 'return' && corner.depth?.valueTicks).toBe(30 * IN);
    const noDepth = setField(template('door-panel-return-90'), 'return:r1', undefined).elements[2];
    expect(noDepth && 'depth' in noDepth).toBe(false);
    const transom = setField(template('steam-transom'), 'transom:t1', 10 * IN).elements[2];
    expect(transom?.kind === 'transom' && transom.height.valueTicks).toBe(10 * IN);
    const knee = setField(template('knee-wall-notched'), 'kneeThickness', 5 * IN).kneeWall;
    expect(knee?.thickness.valueTicks).toBe(5 * IN);
    expect(setField(template('door-panel'), 'kneeHeight', IN)).toEqual(template('door-panel'));
  });

  it('parses in the install units; blank is allowed only for optional measures', () => {
    expect(parseField('60', 'imperial', true)).toEqual({ ticks: 60 * IN });
    expect(parseField('1524', 'metric', true)).toEqual({ ticks: 60 * IN });
    expect(parseField('60"', 'metric', true)).toEqual({ ticks: 60 * IN });
    expect(parseField(' ', 'imperial', true)).toEqual({ ticks: undefined });
    expect(parseField('', 'imperial', false)).toEqual({ error: 'Enter a length' });
    expect(parseField('wide', 'imperial', true)).toHaveProperty('error');
  });

  it('names the outline', () => {
    const rect = { x: 0, y: 0, bulge: 0 };
    const panel = (pts: [number, number][], bulge = 0) => ({
      id: 'p',
      role: 'fixed' as const,
      shape: { outer: { vertices: pts.map(([x, y]) => ({ ...rect, x, y, bulge })) }, holes: [] },
      glass: { type: 'clear', thicknessTicks: 1 },
      edgework: [],
      features: [],
      cutSize: { widthTicks: 1, heightTicks: 1 },
    });
    expect(
      shapeOf(
        panel([
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ]),
      ),
    ).toBe('rectangle');
    expect(
      shapeOf(
        panel([
          [0, 0],
          [10, 0],
          [11, 10],
          [0, 10],
        ]),
      ),
    ).toBe('trapezoid');
    expect(
      shapeOf(
        panel([
          [0, 0],
          [10, 0],
          [10, 10],
        ]),
      ),
    ).toBe('shaped');
    expect(
      shapeOf(
        panel(
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
          0.5,
        ),
      ),
    ).toBe('shaped');
  });
});
