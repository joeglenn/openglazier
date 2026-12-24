import { accountantHtml } from '@openglazier/documents';
import { afterAll, describe, expect, it } from 'vitest';
import { Q1_EXPORT } from '../../../../../packages/documents/src/accountant.fixture.test-support.js';
import { BRANDING } from '../../../../../packages/documents/src/fixtures.test-support.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];

// Phase 11 exit: the accountant PDF renders through the real Chromium pool, small, with its figures.
describe.skipIf(!CHROMIUM_PATH)(
  'accountant export PDF through the Chromium pool (needs CHROMIUM_PATH)',
  () => {
    const pdf = createChromiumPdfRenderer({
      executablePath: CHROMIUM_PATH ?? '',
      pages: 1,
      log: { warn: () => undefined },
    });
    afterAll(() => pdf.close());

    it('the SYNTHETIC Q1 export is a PDF under 1 MB with the suggested lines and no tie warning', async () => {
      const bytes = await pdf.render(accountantHtml(BRANDING, Q1_EXPORT));
      expect(Buffer.from(bytes.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
      expect(bytes.byteLength).toBeLessThan(1024 * 1024);
      const text = await pdfText(bytes);
      for (const s of ['Suggested line 101', '$628.12', '$30.87', '$496.25', 'Ties to the ledger'])
        expect(text).toContain(s);
      expect(text).not.toContain('DOES NOT TIE');
    });

    it('a failed tie prints DOES NOT TIE', async () => {
      const broken = { ...Q1_EXPORT, ties: { ...Q1_EXPORT.ties, aging: false } };
      expect(await pdfText(await pdf.render(accountantHtml(BRANDING, broken)))).toContain(
        'DOES NOT TIE',
      );
    });
  },
);
