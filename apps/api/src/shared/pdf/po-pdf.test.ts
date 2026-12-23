import { afterAll, describe, expect, it } from 'vitest';
import { GENERIC_SHOWER_CATALOG, TEMPLATE_20x30 } from '@openglazier/core/design-modules';
import { rect } from '@openglazier/core/geometry';
import { purchaseOrderHtml } from '@openglazier/documents';
import { drawPanelSvg } from '@openglazier/render';
import {
  BRANDING,
  SYNTHETIC_PO,
} from '../../../../../packages/documents/src/fixtures.test-support.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];
const IN = 8128;

// Task 10: the PO prints through the same Chromium pool as the quote, drawing included.
describe.skipIf(!CHROMIUM_PATH)('PO PDF through the Chromium pool (needs CHROMIUM_PATH)', () => {
  const pdf = createChromiumPdfRenderer({
    executablePath: CHROMIUM_PATH ?? '',
    pages: 1,
    log: { warn: () => undefined },
  });
  afterAll(() => pdf.close());

  it('has the supplier literally, the PO number, the total and the glass drawing', async () => {
    const { widthTicks, heightTicks, glass, edgework } = TEMPLATE_20x30;
    const svg = drawPanelSvg(
      {
        id: 'd1',
        role: 'lite',
        shape: rect(widthTicks, heightTicks),
        glass,
        edgework,
        features: [{ kind: 'hole', id: 'h1', center: { x: 2 * IN, y: 2 * IN }, diameterTicks: IN }],
        cutSize: { widthTicks, heightTicks },
      },
      { units: 'imperial', showCutouts: true, cutouts: GENERIC_SHOWER_CATALOG.cutouts },
    );
    const html = purchaseOrderHtml(SYNTHETIC_PO, BRANDING, {
      site: '12 Example St, Calgary AB',
      drawings: new Map([[SYNTHETIC_PO.lines[0]?.id ?? '', svg]]),
    });
    const text = await pdfText(await pdf.render(html));
    expect(text).toContain('Prairie Glass & <Supply>');
    expect(text).toContain('PO-000042');
    expect(text).toContain('$1,234.56');
    expect(text).toContain('Glass diagrams: see the attached DXF');
  });
});
