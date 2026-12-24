import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
} from '@openglazier/core/design-modules';
import { formatCut } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { cutListCsv, mmOf } from './cut-list-csv.js';

const IN = 8128;
const result = solveById(
  'shower',
  DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')?.input,
  { rules: SHOWER_DEFAULT_RULES, catalog: GENERIC_SHOWER_CATALOG, units: 'imperial' },
);

describe('cutListCsv', () => {
  it('RFC 4180: header, CRLF rows, inch marks quoted and doubled, exact raw mm', () => {
    expect(cutListCsv(result, 'imperial')).toBe(
      '\uFEFFPanel,Role,Width,Height,Width (mm),Height (mm),Glass\r\n' +
        // 24" = 609.6 mm; 71 1/2" = 1816.1 mm; 35 1/4" = 895.35 mm; 71 3/4" = 1822.45 mm.
        'd1,door,"24""","71 1/2""",609.6,1816.1,"clear 3/8"""\r\n' +
        'p1,fixed,"35 1/4""","71 3/4""",895.35,1822.45,"clear 3/8"""\r\n',
    );
  });

  it('metric: the sizes as the cut list shows them, then the same raw mm', () => {
    const [, d1] = cutListCsv(result, 'metric').split('\r\n');
    expect(d1).toBe(
      `d1,door,${formatCut(24 * IN, 16, 'metric')},${formatCut(71.5 * IN, 16, 'metric')},609.6,1816.1,clear ${formatCut(3048, 16, 'metric')}`,
    );
  });

  it('mmOf is exact: 1/64" = 0.396875 mm, 1 tick = 0.003125 mm', () => {
    expect([mmOf(127), mmOf(1), mmOf(320 * 5), mmOf(0)]).toEqual([
      '0.396875',
      '0.003125',
      '5',
      '0',
    ]);
  });

  it('a comma or quote in a field is quoted', () => {
    const odd = { ...result, panels: result.panels.map((p) => ({ ...p, id: 'a,"b"' })) };
    expect(cutListCsv(odd, 'metric').split('\r\n')[1]).toMatch(/^"a,""b""",door,/);
  });
});
