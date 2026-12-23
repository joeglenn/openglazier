import { describe, expect, it } from 'vitest';
import { MeasurePathError, measureFields, withMeasures } from '../design-engine/measures.js';
import { DESIGN_MODULES } from './registry.js';

// Lives in design-modules: the layering rule bars design-engine (even its tests) from importing modules.
describe('measureFields / withMeasures', () => {
  const shower = DESIGN_MODULES.shower
    .templates()
    .find((t) => t.id === 'door-panel-return-90')?.input;

  it('finds the shower opening measures in key order and a return depth by array index', () => {
    const paths = measureFields(shower).map((m) => m.path);
    expect(paths.filter((p) => p.startsWith('opening.'))).toEqual([
      'opening.widthTop',
      'opening.widthMid',
      'opening.widthBottom',
    ]);
    expect(paths).toContain('elements.2.depth');
    expect(measureFields(shower).find((m) => m.path === 'elements.2.depth')).toEqual({
      path: 'elements.2.depth',
      valueTicks: 36 * 8128,
      accuracy: 'accurate',
    });
  });

  it('every template of every module round-trips: withMeasures(input, measureFields(input)) deep-equals input', () => {
    let seen = 0;
    for (const mod of Object.values(DESIGN_MODULES)) {
      for (const t of mod.templates()) {
        const fields = measureFields(t.input);
        seen += fields.length;
        expect(withMeasures(t.input, fields), `${mod.id}/${t.id}`).toEqual(t.input);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('setting one measure approximate changes only that object; the input stays parseable by its schema', () => {
    const next = withMeasures(shower, [
      { path: 'opening.widthMid', valueTicks: 59 * 8128, accuracy: 'approximate' },
    ]);
    const before = measureFields(shower);
    const after = measureFields(next);
    expect(after).toEqual(
      before.map((m) =>
        m.path === 'opening.widthMid'
          ? { ...m, valueTicks: 59 * 8128, accuracy: 'approximate' }
          : m,
      ),
    );
    expect(measureFields(shower).find((m) => m.path === 'opening.widthMid')?.accuracy).toBe(
      'accurate',
    );
    expect(DESIGN_MODULES.shower.inputSchema.safeParse(next).success).toBe(true);
  });

  it('only objects with exactly valueTicks (a non-negative integer) and accuracy count as measures', () => {
    const input = {
      a: { valueTicks: 1, accuracy: 'accurate' },
      b: { valueTicks: 1, accuracy: 'accurate', extra: 1 },
      c: { valueTicks: -1, accuracy: 'accurate' },
      d: { valueTicks: 1.5, accuracy: 'approximate' },
      e: { valueTicks: 1, accuracy: 'guess' },
      f: [null, { valueTicks: 0, accuracy: 'approximate' }],
    };
    expect(measureFields(input).map((m) => m.path)).toEqual(['a', 'f.1']);
  });

  it('an unknown path or a path to a non-measure throws MeasurePathError', () => {
    for (const path of [
      'opening.nope',
      'opening',
      'glass.thicknessTicks',
      '__proto__',
      'elements.9.depth',
    ]) {
      const call = () => withMeasures(shower, [{ path, valueTicks: 1, accuracy: 'accurate' }]);
      expect(call).toThrow(MeasurePathError);
      try {
        call();
      } catch (e) {
        expect((e as MeasurePathError).path).toBe(path);
      }
    }
  });
});
