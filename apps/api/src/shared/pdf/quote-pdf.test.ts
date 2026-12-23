import { afterAll, describe, expect, it } from 'vitest';
import { quoteHtml } from '@openglazier/documents';
import {
  BRANDING,
  SYNTHETIC_SNAPSHOT,
} from '../../../../../packages/documents/src/fixtures.test-support.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];

// Roadmap exit: the quote PDF's text has the customer name and the total.
describe.skipIf(!CHROMIUM_PATH)('quote PDF through the Chromium pool (needs CHROMIUM_PATH)', () => {
  const pdf = createChromiumPdfRenderer({
    executablePath: CHROMIUM_PATH ?? '',
    pages: 1,
    log: { warn: () => undefined },
  });
  afterAll(() => pdf.close());

  it('contains the customer name literally and the total, with the QR link', async () => {
    const text = await pdfText(
      await pdf.render(
        quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, {
          portalUrl: 'https://glass.example.com/p/x',
          draft: false,
        }),
      ),
    );
    expect(text).toContain('Smith & Sons <Ltd>');
    expect(text).toContain('$1,506.23');
    expect(text).toContain('View and accept online');
  });
});
