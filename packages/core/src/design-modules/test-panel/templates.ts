import type { Template } from '../../design-engine/spi.js';
import type { TestPanelInput } from './schema.js';

const IN = 8128;

export const TEMPLATE_20x30: TestPanelInput = {
  widthTicks: 20 * IN,
  heightTicks: 30 * IN,
  glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
  edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
  features: [],
  measures: [],
};

export function templates(): readonly Template<TestPanelInput>[] {
  return [{ id: '20x30', name: '20" × 30" lite', input: TEMPLATE_20x30 }];
}
