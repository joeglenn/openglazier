import { canonicalJson } from '../../design-engine/canonical-json.js';
import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type {
  DesignModule,
  DesignResult,
  LabourLine,
  SolveContext,
} from '../../design-engine/spi.js';
import { validate, type Panel } from '../../design-engine/validation.js';
import { placeHardware } from './hardware.js';
import { GENERIC_STYLE, withProfileHardware } from './hardware-generic.js';
import { addNotches } from './notches.js';
import { fitToOpening } from './out-of-square.js';
import { showerScene } from './scene.js';
import { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { headerLine, sizeSliders } from './sliders.js';
import { SHOWER_TEMPLATES } from './templates.js';
import { buildTopology } from './topology.js';

/** SYNTHETIC install minutes per panel. TODO(real-data): the owner's labour table. */
const LABOUR_MINUTES: Readonly<Record<Panel['role'], number>> = {
  door: 60,
  fixed: 45,
  return: 45,
  slider: 60,
  transom: 30,
  lite: 30,
};

/** Stages report on their own; the same rule can go missing in several of them. */
export function dedupe(list: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const key = canonicalJson(d);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The finish onto every hardware line and the scene; no finish leaves the result untouched. */
export function withFinish(r: DesignResult, finish: string | undefined): DesignResult {
  if (finish === undefined) return r;
  return {
    ...r,
    hardware: r.hardware.map((l) => ({ ...l, finish })),
    scene: { ...r.scene, finish },
  };
}

function labour(panels: readonly Panel[]): LabourLine[] {
  const minutes = new Map<string, number>();
  for (const p of panels) {
    const code = `shower.install.${p.role}`;
    minutes.set(code, (minutes.get(code) ?? 0) + LABOUR_MINUTES[p.role]);
  }
  return [...minutes].map(([code, m]) => ({ code, minutes: m }));
}

export function solveShower(raw: ShowerInput, ctx: SolveContext): DesignResult {
  const { rules } = ctx;
  const hw = withProfileHardware(ctx.catalog, rules);
  const styleId = raw.hardwareStyleId ?? hw.defaultStyleId;
  // The profile's default style keys the deductions as a chosen one would.
  const input = styleId === undefined ? raw : { ...raw, hardwareStyleId: styleId };
  const style = hw.styles.get(styleId ?? GENERIC_STYLE.id) ?? GENERIC_STYLE;
  const styleDiagnostics: Diagnostic[] =
    styleId === undefined || hw.styles.has(styleId)
      ? []
      : [
          {
            severity: 'error',
            code: 'HARDWARE_STYLE_UNKNOWN',
            message: `Hardware style ${styleId} is not in the catalogue`,
          },
        ];
  const topo = buildTopology(input);
  const sliding = input.system === 'sliding-bypass' || input.system === 'sliding-barn';
  const sized = sliding
    ? sizeSliders(input, topo, rules, style)
    : { bom: [], ...sizePanels(input, topo, rules) };
  const fitted = fitToOpening(input, sized.panels, rules);
  const notched = addNotches(input, fitted.panels, rules);
  const placed = placeHardware(
    notched.panels,
    topo,
    style,
    { ...ctx, catalog: hw.catalog },
    input.fittings,
  );
  const header = headerLine(input, rules, style);
  const rails = [
    ...sized.bom.map((l) => ({ role: 'track' as const, lengthTicks: l.lengthTicks ?? 0 })),
    ...(header.line
      ? [{ role: 'header' as const, lengthTicks: header.line.lengthTicks ?? 0 }]
      : []),
  ];
  const { scene, plan } = showerScene(fitted.panels, topo, placed.fittings, rails);
  return withFinish(
    {
      panels: placed.panels,
      hardware: [...sized.bom, ...placed.bom, ...(header.line ? [header.line] : [])],
      labour: labour(placed.panels),
      diagnostics: dedupe([
        ...styleDiagnostics,
        ...topo.diagnostics,
        ...sized.diagnostics,
        ...fitted.diagnostics,
        ...notched.diagnostics,
        ...placed.diagnostics,
        ...header.diagnostics,
        // Measures were checked upstream: topology (missing) and fitToOpening (approximate).
        ...validate(placed.panels, {
          rules,
          hingeRatingGrams: placed.ratings,
          requiredMeasures: [],
          measures: [],
        }),
      ]),
      scene,
      plan,
    },
    input.finish,
  );
}

export const showerModule: DesignModule<ShowerInput> = {
  id: 'shower',
  // 2: knee-wall clamps sit only on the edges the notch leaves.
  // 3: panel-bottom/door-top/door-header gaps, two clamps per edge by band, hinges set from the curb,
  // pull at a height and inset, mating hinge fabrication, side-pivot transoms, a 1/16" inline joint.
  version: 3,
  inputSchema: ShowerInput,
  templates: () => SHOWER_TEMPLATES,
  solve: solveShower,
};
