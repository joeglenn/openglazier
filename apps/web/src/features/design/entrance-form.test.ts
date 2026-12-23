import { DESIGN_MODULES, type EntranceInput } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import { addElement, fieldsOf, moveElement, removeElement, setField } from './entrance-form.js';

const IN = 8128;
const template = (id: string): EntranceInput => {
  const t = DESIGN_MODULES.entrance.templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t.input;
};
const ticks = (input: EntranceInput, key: string) =>
  fieldsOf(input).find((f) => f.key === key)?.ticks;
const EXIT = template('door-2-sidelites-transom');

describe('entrance form', () => {
  it('fieldsOf/setField round-trip opening.width; addElement inserts d2 after d1', () => {
    expect(ticks(EXIT, 'opening.width')).toBe(96 * IN);
    const wider = setField(EXIT, 'opening.width', 100 * IN);
    expect(ticks(wider, 'opening.width')).toBe(100 * IN);
    expect(wider.opening.width.accuracy).toBe('accurate');

    const two = addElement(EXIT, 'door', 2);
    expect(two.elements.map((e) => e.id)).toEqual(['s1', 'd1', 'd2', 's2']);
    expect(two.elements[2]).toMatchObject({ kind: 'door', pivotSide: 'left', lock: true });
    expect(addElement(EXIT, 'fixed', 0).elements[0]).toEqual({ kind: 'fixed', id: 'f1' });
    expect(addElement(EXIT, 'slider', 3).elements[3]).toMatchObject({ kind: 'slider', id: 'sl1' });
  });

  it('lists the measures with their keys; an element width is optional and blank shares the rest', () => {
    expect(fieldsOf(EXIT).map((f) => [f.key, f.optional])).toEqual([
      ['opening.width', false],
      ['opening.height', false],
      ['transom.doorHeight', false],
      ['elements.0.widthTicks', true],
      ['elements.1.widthTicks', true],
      ['elements.2.widthTicks', true],
    ]);
    const sized = setField(EXIT, 'elements.1.widthTicks', 36 * IN);
    expect(ticks(sized, 'elements.1.widthTicks')).toBe(36 * IN);
    expect(setField(sized, 'elements.1.widthTicks', undefined).elements[1]).not.toHaveProperty(
      'widthTicks',
    );
    const fins = template('storefront-fins');
    expect(ticks(fins, 'fins.0.depthTicks')).toBe(12 * IN);
    expect(setField(fins, 'fins.1.depthTicks', 10 * IN).fins.map((f) => f.depthTicks)).toEqual([
      12 * IN,
      10 * IN,
    ]);
    expect(ticks(template('sliding-partition'), 'elements.1.clearWidthTicks')).toBe(36 * IN);
    // A stale key (a removed element) changes nothing.
    expect(setField(EXIT, 'elements.7.widthTicks', IN)).toEqual(EXIT);
  });

  it('removing an element drops its fins; moving swaps neighbours and stops at the ends', () => {
    const fins = template('storefront-fins');
    expect(removeElement(fins, 0).fins.map((f) => f.id)).toEqual(['fin2']);
    expect(moveElement(EXIT, 1, -1).elements.map((e) => e.id)).toEqual(['d1', 's1', 's2']);
    expect(moveElement(EXIT, 2, 1)).toBe(EXIT);
  });
});
