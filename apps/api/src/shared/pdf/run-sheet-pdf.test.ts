import { afterAll, describe, expect, it } from 'vitest';
import { runSheetHtml } from '@openglazier/documents';
import {
  BRANDING,
  SYNTHETIC_DAY,
} from '../../../../../packages/documents/src/fixtures.test-support.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];

// Task 8 (F10): the SYNTHETIC day prints through the same Chromium pool as quotes and POs.
describe.skipIf(!CHROMIUM_PATH)(
  'run sheet PDF through the Chromium pool (needs CHROMIUM_PATH)',
  () => {
    const pdf = createChromiumPdfRenderer({
      executablePath: CHROMIUM_PATH ?? '',
      pages: 1,
      log: { warn: () => undefined },
    });
    afterAll(() => pdf.close());

    it('has both visits in time order, the escaped customer and the highlight', async () => {
      const html = runSheetHtml(BRANDING, {
        date: '2027-01-11',
        crew: 'Ana',
        visits: SYNTHETIC_DAY,
      });
      const text = await pdfText(await pdf.render(html));
      expect(text).toContain('Run sheet');
      expect(text).toContain('Smith & Sons <Ltd>');
      expect(text).toContain('Glass is 3/8" low-iron: two people to carry');
      expect(text.indexOf('WO-000003')).toBeLessThan(text.indexOf('WO-000012'));
    });
  },
);
