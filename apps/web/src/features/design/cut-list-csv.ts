import { toCsv, type CsvColumn } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import { formatCut, type UnitSystem } from '@openglazier/core/units';

const TICKS_PER_MM = 320;

/** Ticks as exact millimetres: 1 tick is 0.003125 mm, so six decimals always suffice. */
export function mmOf(ticks: number): string {
  const whole = Math.floor(ticks / TICKS_PER_MM);
  const frac = String((ticks % TICKS_PER_MM) * 3125)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return frac ? `${String(whole)}.${frac}` : String(whole);
}

/** The finished glass sizes as the cut list shows them (rounded down), plus exact millimetres. */
export function cutListCsv(r: Pick<DesignResult, 'panels'>, units: UnitSystem): string {
  const cut = (t: number) => formatCut(t, 16, units);
  type Panel = DesignResult['panels'][number];
  const columns: CsvColumn<Panel>[] = [
    { header: 'Panel', value: (p) => p.id },
    { header: 'Role', value: (p) => p.role },
    { header: 'Width', value: (p) => cut(p.cutSize.widthTicks) },
    { header: 'Height', value: (p) => cut(p.cutSize.heightTicks) },
    { header: 'Width (mm)', value: (p) => mmOf(p.cutSize.widthTicks) },
    { header: 'Height (mm)', value: (p) => mmOf(p.cutSize.heightTicks) },
    { header: 'Glass', value: (p) => `${p.glass.type} ${cut(p.glass.thicknessTicks)}` },
  ];
  return toCsv(columns, r.panels);
}

/** Saves `csv` through the browser's download. */
export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  setTimeout(() => {
    URL.revokeObjectURL(url); // after the browser has started the download
  }, 1000);
}
