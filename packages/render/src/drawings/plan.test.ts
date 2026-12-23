import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
} from '@openglazier/core/design-modules';
import type { SolveContext } from '@openglazier/core/design-engine';
import { describe, expect, it } from 'vitest';
import { drawElevationSvg, drawPlanSvg } from './plan.js';

const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
};
const solve = (id: string) => {
  const t = DESIGN_MODULES.shower.templates().find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return solveById('shower', t.input, ctx);
};
const count = (svg: string, re: RegExp) => svg.match(re)?.length ?? 0;

describe('drawPlanSvg', () => {
  it('a 90° corner: one line per panel and the door swing arc, opening toward the room', () => {
    const svg = drawPlanSvg(solve('door-panel-return-90'));
    expect(count(svg, /<line class="glass"/g)).toBe(3);
    // d1 hinges at x = 1/4" (4 units) on the left wall; its 24" free end swings out to y = 24".
    expect(svg).toContain('<path class="swing" d="M 388 0 A 384 384 0 0 1 4 384"/>');
    expect(svg).toContain('<line class="swing" x1="4" y1="0" x2="4" y2="384"/>');
  });

  it('a right-hinged door sweeps the other way', () => {
    const r = solve('door-panel');
    const flipped = {
      ...r,
      scene: {
        panels: r.scene.panels.map((p) =>
          p.hinge
            ? {
                ...p,
                hinge: {
                  axis: [
                    { x: 24 * 8128, y: 0 },
                    { x: 24 * 8128, y: 72 * 8128 },
                  ] as const,
                  swingDeg: 90,
                },
              }
            : p,
        ),
      },
    };
    expect(drawPlanSvg(flipped)).toContain(
      '<path class="swing" d="M 4 0 A 384 384 0 0 0 388 384"/>',
    );
  });

  it('no panels: an empty but valid drawing', () => {
    const r = solve('door-panel');
    const svg = drawPlanSvg({ ...r, plan: { segments: [] } });
    expect(svg).toMatch(/^<svg [^>]*viewBox="[-\d. ]+"/);
  });
});

describe('drawElevationSvg', () => {
  it('a corner: every panel outlined, cut sizes under the panels that face the front', () => {
    const svg = drawElevationSvg(solve('door-panel-return-90'), { units: 'imperial' });
    expect(count(svg, /<path class="cut"/g)).toBe(3);
    expect(svg).toContain('>24" × 71 1/2"<');
    expect(svg).toContain('>35 1/4" × 72"<');
    expect(count(svg, /class="dim"/g)).toBe(2); // the return is seen edge-on
  });

  it('a transom sits above the door and panel', () => {
    const svg = drawElevationSvg(solve('steam-transom'), { units: 'metric' });
    expect(svg).toContain('>1511 mm × 304.5 mm<');
    // 72" up, in SVG y (down) units of 1/16".
    expect(svg).toMatch(/<path class="cut" d="M[^"]* 4 -1152[ Z]/);
  });
});
