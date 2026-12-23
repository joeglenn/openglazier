import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { BomLine } from '../../design-engine/spi.js';
import { toTicks } from '../../units/length.js';
import type { HardwareStyle } from './hardware.js';
import { gapTicks, paramTicks } from './rules.js';
import type { ShowerInput } from './schema.js';
import { gapKey, glassHeight, openingWidth, type SizedPanel } from './size-panels.js';
import { runOf, type Topology } from './topology.js';

/** A length-sold line (track, header) in the style's SKU, or STYLE_MISSING_ROLE. */
function railLine(
  style: HardwareStyle,
  role: 'track' | 'header',
  lengthTicks: number,
  diagnostics: Diagnostic[],
): BomLine | undefined {
  const sku = style.byRole[role];
  if (sku !== undefined) return { sku, qty: 1, lengthTicks };
  diagnostics.push({
    severity: 'error',
    code: 'STYLE_MISSING_ROLE',
    message: `Hardware style ${style.name} has no ${role}`,
  });
  return undefined;
}

/**
 * Used instead of sizePanels for sliding systems. Bypass: two panels of
 * (opening − 2 wall gaps + overlap) / 2, rounded down. Barn: one panel of opening + 2 × overlap that
 * slides over the wall face, on a track twice its width.
 */
export function sizeSliders(
  input: ShowerInput,
  topo: Topology,
  rules: RuleSet,
  style: HardwareStyle,
): {
  readonly panels: readonly SizedPanel[];
  readonly bom: readonly BomLine[];
  readonly diagnostics: readonly Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const width = openingWidth(input);
  const sliders = runOf(topo.elements).filter((e) => e.kind === 'slider');
  const want = input.system === 'sliding-bypass' ? 2 : 1;
  if (width === undefined || sliders.length !== want) return { panels: [], bom: [], diagnostics }; // topology reported it
  const key = gapKey(input);
  const overlap = paramTicks(rules, 'shower.sliderOverlapTicks', diagnostics);
  const under = gapTicks(rules, 'under-door', diagnostics, key);
  const height = glassHeight(input, rules, diagnostics) - under;
  const wall = gapTicks(rules, 'wall-glass', diagnostics, key);
  const panelWidth =
    want === 2 ? toTicks((width - 2 * wall + overlap) / 2, 'down') : width + 2 * overlap;
  if (panelWidth <= 0 || height <= 0) {
    diagnostics.push({
      severity: 'error',
      code: 'PANEL_TOO_SMALL',
      message: 'The sliding panels have no glass left after the gaps',
    });
    return { panels: [], bom: [], diagnostics };
  }
  const panels = sliders.map((e, i) => ({
    id: e.id,
    role: 'slider' as const,
    xTicks: want === 2 ? wall + i * (panelWidth - overlap) : -overlap,
    yTicks: under,
    widthTicks: panelWidth,
    heightTicks: height,
  }));
  const track = railLine(style, 'track', want === 2 ? width : 2 * panelWidth, diagnostics);
  return { panels, bom: track ? [track] : [], diagnostics };
}

/** Semi-frameless: a header across the opening less its wall gaps (glassHeight takes the header gap). */
export function headerLine(
  input: ShowerInput,
  rules: RuleSet,
  style: HardwareStyle,
): { readonly line?: BomLine; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const width = openingWidth(input);
  if (input.system !== 'semi-frameless' || width === undefined) return { diagnostics };
  const wall = gapTicks(rules, 'wall-glass', diagnostics, gapKey(input));
  const line = railLine(style, 'header', width - 2 * wall, diagnostics);
  return line ? { line, diagnostics } : { diagnostics };
}
