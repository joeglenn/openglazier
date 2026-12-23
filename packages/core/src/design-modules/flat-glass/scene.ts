import type { PlanView, SceneGraph } from '../../design-engine/spi.js';
import type { Panel } from '../../design-engine/validation.js';
import { TICKS_PER_INCH } from '../../units/length.js';
import { exactBbox } from './shapes.js';

const PIECE_GAP_TICKS = 4 * TICKS_PER_INCH;

// prettier-ignore
const translate = (x: number, y: number) => [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  x / TICKS_PER_INCH, y / TICKS_PER_INCH, 0, 1,
];

/**
 * Panels stand upright on the z = 0 plane. A wall's panels sit at their placements, with a plan
 * segment each along y = 0; loose pieces stand side by side, 4" apart, with no plan.
 */
export function flatScene(
  panels: readonly Panel[],
  placements?: readonly { readonly panelId: string; readonly x: number; readonly y: number }[],
): { readonly scene: SceneGraph; readonly plan: PlanView } {
  if (placements) {
    const at = new Map(placements.map((p) => [p.panelId, p]));
    const placed = panels.flatMap((p) => {
      const pl = at.get(p.id);
      return pl ? [{ p, pl }] : [];
    });
    return {
      scene: {
        panels: placed.map(({ p, pl }) => ({ panelId: p.id, transform: translate(pl.x, pl.y) })),
      },
      plan: {
        segments: placed.map(({ p, pl }) => ({
          panelId: p.id,
          from: { x: pl.x, y: 0 },
          to: { x: pl.x + p.cutSize.widthTicks, y: 0 },
        })),
      },
    };
  }
  let cursor = 0;
  const scenePanels = panels.map((p) => {
    const box = exactBbox(p.shape.outer);
    const transform = translate(cursor - box.minX, 0 - box.minY);
    cursor += p.cutSize.widthTicks + PIECE_GAP_TICKS;
    return { panelId: p.id, transform };
  });
  return { scene: { panels: scenePanels }, plan: { segments: [] } };
}
