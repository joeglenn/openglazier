import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import { formatMeasured, type UnitSystem } from '../../units/format.js';
import { paramTicks } from '../shower/rules.js';
import { SYSTEM_KEY, type RunSlot } from './layout.js';
import { glassHeights, type PlacedPanel } from './panels.js';
import type { RailingInput } from './schema.js';

const AHJ = 'Check with the authority having jurisdiction.';
const POOL = 'Alberta private pool guidance';
const LEVEL = {
  other: { key: 'guardHeightTicks', clause: '9.8.8.3(1)' },
  'interior-dwelling': { key: 'guardHeightDwellingTicks', clause: '9.8.8.3(2)' },
  'exterior-dwelling-low': { key: 'guardHeightDwellingTicks', clause: '9.8.8.3(3)' },
} as const;

/**
 * Code requirements as warnings that cite their clause (NBC 2020 Div. B, in force as NBC(AE) 2023,
 * and Alberta pool guidance): the designer states what applies, it never certifies compliance.
 * Every value is a SYNTHETIC rule param (TODO(real-data): the authority having jurisdiction).
 */
export function codeChecks(
  input: RailingInput,
  runs: readonly RunSlot[],
  panels: readonly PlacedPanel[],
  rules: RuleSet,
  units: UnitSystem,
): readonly Diagnostic[] {
  const out: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `railing.${key}`, out);
  const fm = (t: number) => formatMeasured(t, 16, units);
  const mm = (t: number) => formatMeasured(t, 16, 'metric');
  const warn = (code: string, message: string, panelId?: string) => {
    out.push({
      severity: 'warning',
      code,
      message: `${message} ${AHJ}`,
      ...(panelId ? { target: { panelId } } : {}),
    });
  };
  const H = input.height.valueTicks;
  const pool = input.use === 'pool-fence';
  const { bottom, height: gh } = glassHeights(input, rules, out);
  const firstPanel = (r: RunSlot) => r.panels[0]?.id;

  const level = LEVEL[input.location];
  for (const r of runs) {
    if (r.kind === 'gate') continue;
    const stair = r.riseTicks !== 0 && input.location !== 'other';
    const need = stair ? p('code.stairGuardHeightTicks') : p(`code.${level.key}`);
    const clause = stair ? '9.8.8.3 and Note A-9.8.8.3, stairs' : level.clause;
    if (H < need) {
      warn(
        'GUARD_TOO_LOW',
        `Guard ${fm(H)} is under ${mm(need)} required for this ${stair ? 'stair' : 'location'} (NBC 2020 ${clause}).`,
        firstPanel(r),
      );
    }
  }

  const sphere = p('code.sphereTicks');
  const ends = runs.flatMap((r) => (r.kind === 'panels' && r.panels.length ? r.ends : []));
  const posts = input.system === 'post-clamp';
  const gaps: [string, number][] = [];
  if (runs.some((r) => r.kind === 'panels' && r.panels.length > 1)) {
    gaps.push([
      'panel joint',
      posts ? p('post.gapTicks') : p(`${SYSTEM_KEY[input.system]}.jointGapTicks`),
    ]);
  }
  // A gate at a wall has its own hinge or latch gap there, checked below.
  if (ends.includes('wall')) {
    gaps.push(['wall gap', p('wallGapTicks')]);
  }
  if (ends.includes('corner') || ends.includes('joint')) {
    gaps.push(['corner gap', posts ? p('post.gapTicks') : 2 * p('cornerGapTicks')]);
  }
  if (runs.some((r) => r.kind === 'gate')) {
    gaps.push(
      ['gate hinge gap', p('gate.hingeGapTicks')],
      ['gate latch gap', p('gate.latchGapTicks')],
    );
  }
  if (input.system !== 'base-shoe') gaps.push(['gap under the glass', bottom]);
  const cite = `NBC 2020 9.8.8.5(1)${pool ? `; ${POOL}, 100 mm` : ''}`;
  for (const [label, g] of gaps) {
    if (g >= sphere)
      warn(
        'OPENING_OVER_SPHERE',
        `The ${label} ${fm(g)} lets a ${mm(sphere)} sphere through (${cite}).`,
      );
  }

  if (input.system === 'base-shoe' && input.cap === 'none' && input.glass.safety === 'tempered') {
    warn(
      'TOP_RAIL_REQUIRED',
      'Tempered glass in a base shoe needs a top rail or cap (base-shoe manufacturer evaluation report).',
    );
  }
  if (input.cap === 'round-handrail') {
    const [lo, hi] = [p('code.handrailMinTicks'), p('code.handrailMaxTicks')];
    for (const r of runs.filter((x) => x.riseTicks !== 0 && (H < lo || H > hi))) {
      warn(
        'HANDRAIL_HEIGHT',
        `The handrail on ${r.runId} at ${fm(H)} is outside ${mm(lo)}–${mm(hi)} (NBC 2020 9.8.7.4); a guard this high needs a separate handrail.`,
        firstPanel(r),
      );
    }
  }
  const gates = panels.filter((x) => x.role === 'door');
  if (pool) {
    const fence = p('code.poolFenceHeightTicks');
    if (H < fence)
      warn('POOL_FENCE_TOO_LOW', `Pool fence ${fm(H)} is under ${mm(fence)} (${POOL}).`);
    for (const r of input.runs) {
      if (r.kind === 'gate' && !r.selfClosing) {
        warn(
          'POOL_GATE_NOT_SELF_CLOSING',
          `Pool gate ${r.id} must be self-closing and self-latching (${POOL}).`,
          r.id,
        );
      }
    }
    const latch = bottom + gh - p('gate.latchDropTicks');
    const need = p('code.poolLatchHeightTicks');
    for (const g of gates) {
      if (latch < need) {
        warn(
          'POOL_LATCH_TOO_LOW',
          `The latch on ${g.id} at ${fm(latch)} is under ${mm(need)} (${POOL}).`,
          g.id,
        );
      }
    }
  }
  const maxGate = gates.length ? p('gate.maxWidthTicks') : 0;
  for (const g of gates.filter((x) => x.cutSize.widthTicks > maxGate)) {
    warn(
      'GATE_TOO_WIDE',
      `Gate ${g.id} glass ${fm(g.cutSize.widthTicks)} is wider than ${fm(maxGate)}, the widest the pool hinges take (SYNTHETIC hardware convention).`,
      g.id,
    );
  }
  const minGlass = p('minGlassTicks');
  if (input.glass.thicknessTicks < minGlass) {
    warn(
      'GLASS_THICKNESS_UNSUPPORTED',
      `Glass ${fm(input.glass.thicknessTicks)} is thinner than the ${mm(minGlass)} the railing hardware takes (tapered-plate base shoe and standoff glass range).`,
    );
  }
  out.push({
    severity: 'info',
    code: 'LOADS_NOT_CHECKED',
    message:
      "Guard loads (NBC 2020 Table 9.8.8.2) are not checked here; they come from the system's engineering or evaluation report.",
  });
  return out;
}
