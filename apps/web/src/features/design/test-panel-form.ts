import type { TestPanelInput } from '@openglazier/core/design-modules';
import { parseLength } from '@openglazier/core/units';

export interface TestPanelForm {
  readonly width: string;
  readonly height: string;
  /** Glass thickness in ticks, from a select. */
  readonly thickness: string;
  readonly holeDiameter: string;
  readonly holeX: string;
  readonly holeY: string;
}

export const TEST_PANEL_START: TestPanelForm = {
  width: '20',
  height: '30',
  thickness: '3048',
  holeDiameter: '',
  holeX: '',
  holeY: '',
};

type Errors = Partial<Record<keyof TestPanelForm, string>>;
const HOLE_FIELDS = ['holeDiameter', 'holeX', 'holeY'] as const;

/** Form text → module input. Range checks are left to the module schema, which reports diagnostics. */
export function toInput(f: TestPanelForm): {
  readonly input: TestPanelInput | null;
  readonly errors: Errors;
} {
  const errors: Errors = {};
  const ticks = (key: keyof TestPanelForm): number => {
    const r = parseLength(f[key], 'in');
    if (r.ok) return r.value.ticks;
    errors[key] = r.error.message;
    return 0;
  };
  const widthTicks = ticks('width');
  const heightTicks = ticks('height');
  const hasHole = HOLE_FIELDS.some((k) => f[k].trim() !== '');
  const [diameterTicks, x, y] = hasHole ? HOLE_FIELDS.map(ticks) : [];
  if (Object.keys(errors).length > 0) return { input: null, errors };
  return {
    input: {
      widthTicks,
      heightTicks,
      glass: { type: 'clear', thicknessTicks: Number(f.thickness) },
      edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
      features:
        diameterTicks === undefined || x === undefined || y === undefined
          ? []
          : [{ kind: 'hole', id: 'h1', center: { x, y }, diameterTicks }],
      measures: [],
    },
    errors,
  };
}
