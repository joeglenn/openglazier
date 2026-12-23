import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  solveById,
} from '@openglazier/core/design-modules';
import { installSheetHtml } from '@openglazier/documents';
import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { BRANDING } from '../../../../../packages/documents/src/fixtures.test-support.js';
import { cpuTaskImpls } from '../cpu/tasks.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];

/** SYNTHETIC: the stacked operable transom template in matte black, as the api would print it. */
function syntheticInstallSheetHtml(): string {
  const template = DESIGN_MODULES.shower.templates().find((x) => x.id === 'steam-transom-operable');
  const result = solveById(
    'shower',
    { ...template?.input, finish: 'matte-black' },
    { rules: DESIGN_DEFAULT_RULES, catalog: GENERIC_SHOWER_CATALOG, units: 'imperial' },
  );
  const views = cpuTaskImpls['svg.views']({ result, units: 'imperial' });
  if (views instanceof Promise) throw new Error('svg.views is synchronous');
  return installSheetHtml(BRANDING, {
    name: 'Steam shower (SYNTHETIC)',
    installNotes: 'SYNTHETIC: set the curb level before the clamps; silicone after 24 h.',
    job: {
      number: 'J-000007',
      title: 'Main bath steam shower',
      customer: 'Smith & Sons <Ltd>',
      site: '12 Main St, Calgary AB',
      access: 'Lockbox code from the office',
    },
    units: 'imperial',
    result,
    views,
  });
}

describe.skipIf(!CHROMIUM_PATH)(
  'install sheet PDF through the Chromium pool (needs CHROMIUM_PATH)',
  () => {
    const pdf = createChromiumPdfRenderer({
      executablePath: CHROMIUM_PATH ?? '',
      pages: 1,
      log: { warn: () => undefined },
    });
    afterAll(() => pdf.close());

    it('has the customer literally, the finished sizes, the hardware and the locations', async () => {
      const bytes = await pdf.render(syntheticInstallSheetHtml());
      // OG_SHOTS: where the e2e screenshots go; the SYNTHETIC sheet lands beside them for review.
      const shots = process.env['OG_SHOTS'];
      if (shots) writeFileSync(`${shots}/install-sheet-synthetic.pdf`, bytes);
      const text = await pdfText(bytes);
      expect(text).toContain('Smith & Sons <Ltd>');
      expect(text).toContain('24" × 59 1/4"');
      expect(text).toContain('GENERIC-HINGE matte-black');
      expect(text).toContain('Hardware locations');
      expect(text).toContain('silicone after 24 h');
    });
  },
);
