import { DESIGN_DEFAULT_RULES, DESIGN_MODULES, solveById } from '@openglazier/core/design-modules';
import dxfParser from 'dxf-parser';
import { describe, expect, it } from 'vitest';
import { writeDxf } from '../dxf/writer.js';
import { buildScene } from './build.js';

const ctx = {
  rules: DESIGN_DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
} as const;
const IN = 8128;
const DxfParser = dxfParser as unknown as typeof dxfParser.default;
const solve = (id: string) =>
  solveById('railing', DESIGN_MODULES.railing.templates().find((t) => t.id === id)?.input, ctx);

// Lives in render because core may not import it.
describe('railing in 3D and DXF', () => {
  it('roadmap exit: the deck DXF has 6 CUT outlines and reads back within 1 tick; buildScene has 3 rail:cap and 3 rail:shoe boxes', () => {
    const r = solve('deck-2-corners');
    const dxf = writeDxf(r.panels, { includeCutouts: false });
    const parsed = new DxfParser().parseSync(dxf) as unknown as {
      entities: { layer: string; vertices: { x: number; y: number }[] }[];
    };
    const cuts = parsed.entities.filter((e) => e.layer === 'CUT');
    expect(cuts).toHaveLength(6);
    // Laid out side by side; each outline is 59 1/2" or 47 3/8" × 41 1/2".
    for (const c of cuts) {
      const xs = c.vertices.map((v) => v.x * IN);
      const ys = c.vertices.map((v) => v.y * IN);
      const w = Math.max(...xs) - Math.min(...xs);
      expect([483616, 385064].some((x) => Math.abs(w - x) <= 1)).toBe(true);
      expect(Math.abs(Math.max(...ys) - Math.min(...ys) - 337312)).toBeLessThanOrEqual(1);
    }
    const names: string[] = [];
    buildScene(r, 'colour').traverse((o) => names.push(o.name));
    expect(names.filter((n) => n.startsWith('rail:cap:'))).toHaveLength(3);
    expect(names.filter((n) => n.startsWith('rail:shoe:'))).toHaveLength(3);
  });

  it('the pool gate hangs in a door group with its hinges; spigots and posts are boxes', () => {
    const names: string[] = [];
    buildScene(solve('pool-fence-gate'), 'colour').traverse((o) => names.push(o.name));
    expect(names).toContain('door:G1');
    expect(names.filter((n) => n.startsWith('fitting:spigot:'))).toHaveLength(10);
    const posts: string[] = [];
    buildScene(solve('deck-posts'), 'outline').traverse((o) => posts.push(o.name));
    expect(posts.filter((n) => n.startsWith('rail:post:'))).toHaveLength(5);
  });
});
