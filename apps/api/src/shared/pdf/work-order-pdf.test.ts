import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  solveById,
} from '@openglazier/core/design-modules';
import { workOrderHtml } from '@openglazier/documents';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BRANDING,
  SYNTHETIC_WO,
} from '../../../../../packages/documents/src/fixtures.test-support.js';
import { cpuTaskImpls } from '../cpu/tasks.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];

/** SYNTHETIC: the shower door-panel template, solved as the api would, on a job of 2. */
function syntheticWorkOrderHtml(): string {
  const template = DESIGN_MODULES.shower.templates().find((x) => x.id === 'door-panel');
  const result = solveById('shower', template?.input, {
    rules: DESIGN_DEFAULT_RULES,
    catalog: GENERIC_SHOWER_CATALOG,
    units: 'imperial',
  });
  const views = cpuTaskImpls['svg.views']({ result, units: 'imperial' });
  if (views instanceof Promise) throw new Error('svg.views is synchronous');
  return workOrderHtml(SYNTHETIC_WO, BRANDING, {
    job: {
      number: 'J-000007',
      title: 'Main bath shower',
      customer: 'Smith & Sons <Ltd>',
      site: '12 Main St, Calgary AB',
      access: 'Lockbox code from the office',
    },
    units: 'imperial',
    glass: result.panels.map((p) => ({
      item: 'Shower',
      panelId: p.id,
      widthTicks: p.cutSize.widthTicks,
      heightTicks: p.cutSize.heightTicks,
      glass: 'clear 3/8"',
    })),
    picking: result.hardware.map((h) => ({
      sku: h.sku,
      qty: h.qty * 2,
      lengthTicks: h.lengthTicks ?? null,
    })),
    views: [{ item: 'Shower', ...views }],
  });
}

// Roadmap exit (O4): the installation report prints the job, the cut sizes and the picking list.
describe.skipIf(!CHROMIUM_PATH)(
  'work order PDF through the Chromium pool (needs CHROMIUM_PATH)',
  () => {
    const pdf = createChromiumPdfRenderer({
      executablePath: CHROMIUM_PATH ?? '',
      pages: 1,
      log: { warn: () => undefined },
    });
    afterAll(() => pdf.close());

    it('has the customer literally, the cut sizes, the picking rows and both views', async () => {
      const text = await pdfText(await pdf.render(syntheticWorkOrderHtml()));
      expect(text).toContain('Smith & Sons <Ltd>');
      expect(text).toContain(SYNTHETIC_WO.number);
      expect(text).toContain('24" × 71 1/2"');
      expect(text).toContain('GENERIC-HINGE');
      expect(text).toContain('Plan');
      expect(text).toContain('Elevation');
    });
  },
);
