import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  RAILING_DEFAULT_RULES,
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

  it('prints plan labels as escaped text and keeps them in view', () => {
    const r = solve('door-panel');
    const svg = drawPlanSvg({
      ...r,
      plan: { ...r.plan, labels: [{ text: 'R1 <&>', at: { x: 8128, y: -40 * 8128 } }] },
    });
    expect(svg).toContain(
      '<text class="label" x="16" y="640" text-anchor="middle">R1 &lt;&amp;&gt;</text>',
    );
    expect(inside(svg, { x: 16, y: 640 })).toBe(true); // 1/16" units
    expect(drawPlanSvg(r)).not.toContain('class="label"');
  });

  it('a deck-sized plan scales its text and glass lines with the drawing; a shower keeps 40', () => {
    const deck = DESIGN_MODULES.railing.templates().find((t) => t.id === 'deck-2-corners');
    if (!deck) throw new Error('deck-2-corners');
    const svg = drawPlanSvg(
      solveById('railing', deck.input, { ...ctx, rules: RAILING_DEFAULT_RULES }),
    );
    const root = /<svg [^>]*font-size="([\d.]+)"/;
    // 120" across: twice the 60" the 40-unit font was sized for.
    expect(root.exec(svg)?.[1]).toBe('80');
    expect(svg).toContain('.glass{stroke-width:12}');
    expect(root.exec(drawPlanSvg(solve('door-panel')))?.[1]).toBe('40');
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
    expect(count(svg, /<path class="cut /g)).toBe(3);
    expect(svg).toMatch(/>24"<\/tspan><tspan[^>]*>× 71 1\/2"</);
    expect(svg).toMatch(/>35 1\/4"<\/tspan><tspan[^>]*>× 71 3\/4"</);
    expect(count(svg, /class="dim"/g)).toBe(2); // the return is seen edge-on
  });

  it('a marker per fitting, where the installer fixes it', () => {
    const r = solve('door-panel');
    const svg = drawElevationSvg(r, { units: 'imperial' });
    const fittings = r.scene.panels.flatMap((p) => p.fittings ?? []);
    expect(fittings).toHaveLength(7); // 2 hinges, a pull, 4 clamps
    expect(count(svg, /<rect class="hw"/g)).toBe(7);
    // The lower hinge: 1/4" in (the door's x), 7" up from the curb; centred, 1" square = 16 units.
    expect(svg).toContain('<rect class="hw" x="-4" y="-120" width="16" height="16"/>');
  });

  it('colour-coded by role, each panel named, with a legend of what is drawn', () => {
    const svg = drawElevationSvg(solve('steam-transom-operable'), { units: 'imperial' });
    expect(count(svg, /<path class="cut r-door"/g)).toBe(1);
    expect(count(svg, /<path class="cut r-fixed"/g)).toBe(1);
    expect(count(svg, /<path class="cut r-transom"/g)).toBe(1);
    // Not colour alone: the role is written on each panel and named in the legend.
    expect(count(svg, /<text class="role"[^>]*>(Door|Fixed|Transom)<\/text>/g)).toBe(3);
    const legend = [...svg.matchAll(/<text class="legend"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    expect(legend).toEqual(['Door', 'Fixed', 'Transom', 'Fitting']);
    // Each role's fill differs.
    const fills = [...svg.matchAll(/\.r-(\w+)\{fill:(#[0-9a-f]{6})/g)].map((m) => m[2]);
    expect(new Set(fills).size).toBe(fills.length);
  });

  it('a notch shows in its own colour under the cut glass, and joins the legend', () => {
    const svg = drawElevationSvg(solve('knee-wall-notched'), { units: 'imperial' });
    expect(count(svg, /<path class="notch"/g)).toBe(1);
    expect(svg).toMatch(/<text class="legend"[^>]*>Notch<\/text>/);
  });

  it('a transom sits above the door and panel', () => {
    const svg = drawElevationSvg(solve('steam-transom'), { units: 'metric' });
    expect(svg).toMatch(/>1511 mm<\/tspan><tspan[^>]*>× 304.5 mm</);
    // 72" up, in SVG y (down) units of 1/16".
    expect(svg).toMatch(/<path class="cut r-transom" d="M[^"]* 4 -1152[ Z]/);
  });
});

// The owner saw a plan with one corner showing and labels too small to read; these pin both down.
const viewBox = (svg: string) => {
  const m = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
  const [x = 0, y = 0, w = 0, h = 0] = (m?.slice(1) ?? []).map(Number);
  return { x, y, w, h };
};
const inside = (svg: string, p: { x: number; y: number }) => {
  const b = viewBox(svg);
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
};
/** Every coordinate pair in line attributes and path data, in SVG units. */
const coords = (svg: string) => [
  ...[...svg.matchAll(/x(\d)="([-\d.]+)" y\1="([-\d.]+)"/g)].map((m) => ({
    x: Number(m[2]),
    y: Number(m[3]),
  })),
  ...[...svg.matchAll(/ d="([^"]+)"/g)].flatMap((m) =>
    [...(m[1] ?? '').matchAll(/(?:[ML]|A [\d.]+ [\d.]+ \d \d \d) ([-\d.]+) ([-\d.]+)/g)].map(
      (p) => ({
        x: Number(p[1]),
        y: Number(p[2]),
      }),
    ),
  ),
];
const TEMPLATES = DESIGN_MODULES.shower.templates().map((t) => t.id);

describe('drawings fit their viewBox', () => {
  it.each(TEMPLATES)(
    '%s: every plan and elevation point is in view, with a matching size',
    (id) => {
      for (const svg of [
        drawPlanSvg(solve(id)),
        drawElevationSvg(solve(id), { units: 'imperial' }),
      ]) {
        const pts = coords(svg);
        expect(pts.length).toBeGreaterThan(1);
        expect(pts.filter((p) => !inside(svg, p))).toEqual([]);
        // width/height give every engine the drawing's aspect ratio, so an <img> never crops it.
        const { w, h } = viewBox(svg);
        expect(svg).toContain(`width="${String(w)}" height="${String(h)}"`);
      }
    },
  );

  it('a door that swings 180° keeps its whole arc in view', () => {
    const r = solve('door-panel');
    const wide = {
      ...r,
      scene: {
        panels: r.scene.panels.map((p) =>
          p.hinge ? { ...p, hinge: { ...p.hinge, swingDeg: -180 } } : p,
        ),
      },
    };
    const svg = drawPlanSvg(wide);
    // d1 hinges at x = 4; its 384-unit leaf sweeps out to y = 384 halfway round.
    expect(inside(svg, { x: 4, y: 384 })).toBe(true);
    expect(inside(svg, { x: -380, y: 0 })).toBe(true);
  });
});

describe('plan labels at deck scale', () => {
  it('a straight pool fence keeps the whole height of its run marks in view', () => {
    const pool = DESIGN_MODULES.railing.templates().find((t) => t.id === 'pool-fence-gate');
    if (!pool) throw new Error('pool-fence-gate');
    const svg = drawPlanSvg(
      solveById('railing', pool.input, { ...ctx, rules: RAILING_DEFAULT_RULES }),
    );
    const fs = Number(/<svg [^>]*font-size="([\d.]+)"/.exec(svg)?.[1]);
    const marks = [...svg.matchAll(/<text class="label" x="([-\d.]+)" y="([-\d.]+)"/g)];
    expect(marks).toHaveLength(3);
    for (const [, x, y] of marks) {
      // The text stands one font size above its baseline, and "R1" is about one em wide.
      expect(inside(svg, { x: Number(x) - fs / 2, y: Number(y) - fs })).toBe(true);
      expect(inside(svg, { x: Number(x) + fs / 2, y: Number(y) })).toBe(true);
    }
  });
});

describe('elevation labels scale with the drawing', () => {
  it.each(TEMPLATES)('%s: each cut size is large for the drawing and fits its panel', (id) => {
    const svg = drawElevationSvg(solve(id), { units: 'imperial' });
    const { w, h } = viewBox(svg);
    const labels = [
      ...svg.matchAll(
        /<text class="dim" x="([-\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>(.*?)<\/text>/g,
      ),
    ];
    expect(labels.length).toBeGreaterThan(0);
    for (const [, , size, body = ''] of labels) {
      const lines = [...body.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1] ?? '');
      expect(lines).toHaveLength(2);
      const fs = Number(size);
      // At least 1/35 of the drawing: ~10 px when a 72" shower is drawn 360 px tall (a fractional
      // height on a narrow, oblique return shrinks its label to fit the glass).
      const longest = Math.max(...lines.map((l) => l.length));
      expect(fs >= Math.max(w, h) / 35 || fs * 0.6 * longest >= 0.8 * w).toBe(true);
    }
  });

  it('a narrow door still fits its label inside the glass', () => {
    const svg = drawElevationSvg(solve('door-panel'), { units: 'imperial' });
    // d1 is 24" = 384 units wide; the widest line is `× 71 1/2"` (9 characters at ~0.6 em).
    const [, size] =
      /<text class="dim"[^>]*font-size="([\d.]+)"[^>]*><tspan[^>]*>24"<\/tspan>/.exec(svg) ?? [];
    expect(Number(size) * 0.6 * 9).toBeLessThanOrEqual(384);
    expect(Number(size)).toBeGreaterThanOrEqual(48);
  });
});
