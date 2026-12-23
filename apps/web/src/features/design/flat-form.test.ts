import { DESIGN_MODULES, type FlatGlassInput } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import {
  addCutout,
  addHole,
  addOutlet,
  addPiece,
  fieldsOf,
  setField,
  setShapeKind,
} from './flat-form.js';

const IN = 8128;
const template = (id: string): FlatGlassInput => {
  const t = DESIGN_MODULES['flat-glass'].templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t.input;
};
const ticks = (input: FlatGlassInput, key: string) =>
  fieldsOf(input).find((f) => f.key === key)?.ticks;

describe('flat-glass form', () => {
  it('fieldsOf/setField round-trip the wall width; setField on piece 2 edits only piece 2', () => {
    const wall = template('backsplash-96x18');
    expect(ticks(wall, 'wall.width.valueTicks')).toBe(96 * IN);
    const wider = setField(wall, 'wall.width.valueTicks', 100 * IN);
    expect(ticks(wider, 'wall.width.valueTicks')).toBe(100 * IN);
    expect(wider.mode === 'wall' && wider.wall.width.accuracy).toBe('accurate');

    const two = addPiece(template('lite-24x36'), 'rect');
    const edited = setField(two, 'pieces.1.shape.height.valueTicks', 40 * IN);
    expect(ticks(edited, 'pieces.0.shape.height.valueTicks')).toBe(36 * IN);
    expect(ticks(edited, 'pieces.1.shape.height.valueTicks')).toBe(40 * IN);
    // A key that no longer exists (a removed piece) changes nothing.
    expect(setField(two, 'pieces.7.shape.height.valueTicks', IN)).toEqual(two);
  });

  it('lists the outlets, holes and cut-outs by section, with what each measure is', () => {
    const outlets = fieldsOf(template('backsplash-96x18')).filter((f) => f.section === 'outlets');
    expect(outlets.map((f) => [f.label, f.ticks])).toEqual([
      ['Outlet o1 from the left', 20 * IN],
      ['Outlet o1 from the bottom', 9 * IN],
      ['Outlet o2 from the left', 70 * IN],
      ['Outlet o2 from the bottom', 9 * IN],
    ]);
    const guard = fieldsOf(template('sneeze-guard-48x30')).filter((f) => f.section === 'pieces.0');
    expect(guard.map((f) => f.label)).toEqual([
      'Width',
      'Height',
      'Hole h1 from the left',
      'Hole h1 from the bottom',
      'Hole h1 diameter',
      'Hole h2 from the left',
      'Hole h2 from the bottom',
      'Hole h2 diameter',
    ]);
    const arch = fieldsOf(template('arch-top-mirror')).map((f) => f.label);
    expect(arch).toEqual(['Width', 'Height at the sides', 'Arch rise']);
  });

  it('adds pieces, outlets, holes and cut-outs with the next free ids', () => {
    const lites = addPiece(addPiece(template('lite-24x36'), 'circle'), 'rect');
    expect(lites.mode === 'pieces' && lites.pieces.map((p) => [p.id, p.shape.kind])).toEqual([
      ['l1', 'rect'],
      ['p1', 'circle'],
      ['p2', 'rect'],
    ]);
    const wall = addOutlet(template('backsplash-96x18'), 'double-gang');
    expect(wall.mode === 'wall' && wall.wall.outlets.at(-1)).toEqual({
      id: 'o3',
      kind: 'double-gang',
      center: { x: 48 * IN, y: 9 * IN },
    });
    const guard = addCutout(addHole(template('sneeze-guard-48x30'), 0), 0);
    const ids = guard.mode === 'pieces' ? guard.pieces[0] : undefined;
    expect(ids?.features.map((f) => f.id)).toEqual(['h1', 'h2', 'h3']);
    expect(ids?.cutouts.map((c) => c.id)).toEqual(['c1']);
  });

  it('a new shape keeps the width and height', () => {
    const r = setShapeKind(template('lite-24x36'), 0, 'radius-corners');
    expect(r.mode === 'pieces' && r.pieces[0]?.shape).toEqual({
      kind: 'radius-corners',
      width: { valueTicks: 24 * IN, accuracy: 'accurate' },
      height: { valueTicks: 36 * IN, accuracy: 'accurate' },
      radiusTicks: IN,
    });
    const round = setShapeKind(template('lite-24x36'), 0, 'circle');
    expect(round.mode === 'pieces' && round.pieces[0]?.shape).toEqual({
      kind: 'circle',
      diameter: { valueTicks: 24 * IN, accuracy: 'accurate' },
    });
  });
});
