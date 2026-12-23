import type { PurchaseOrder } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { BRANDING, SYNTHETIC_PO } from './fixtures.test-support.js';
import { purchaseOrderHtml } from './purchase-order.js';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" data-panel="d1"><rect/></svg>';
const NONE = { site: null, drawings: new Map<string, string>() };

describe('purchaseOrderHtml', () => {
  it('PO: supplier and site with & and < print literally; the total once; no script or external URL', () => {
    const html = purchaseOrderHtml(SYNTHETIC_PO, BRANDING, {
      site: '12 Main St & 3rd <rear>',
      drawings: new Map(),
    });
    expect(html).toContain('12 Main St &amp; 3rd &lt;rear&gt;');
    expect(html).toContain('Prairie Glass &amp; &lt;Supply&gt;');
    expect(html).not.toContain('<Supply>');
    expect(html.match(/\$1,234\.56/g)).toHaveLength(1);
    expect(html).toContain('$234.56');
    expect(html).toMatch(/PO-000042[\s\S]*J-000007/);
    expect(html).toContain('December 10, 2026');
    expect(html).not.toMatch(/<script|src="http|url\(|@import/i);
  });

  it('PO: one drawing per glass line and the self-check ticks with their date', () => {
    const html = purchaseOrderHtml(SYNTHETIC_PO, BRANDING, {
      site: null,
      drawings: new Map([
        [SYNTHETIC_PO.lines[0]?.id ?? '', SVG],
        [SYNTHETIC_PO.lines[1]?.id ?? '', '<svg data-panel="hardware"></svg>'],
      ]),
    });
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(html).toContain(SVG);
    expect(html).toContain('Glass diagrams: see the attached DXF');
    expect(html.match(/☑/g)).toHaveLength(3);
    // Sent 03:00 UTC on Dec 2 is still Dec 1 in Calgary.
    expect(html).toContain('Checked before sending, December 1, 2026');
  });

  it('PO: a draft shows open boxes, no DXF note without glass, and a watermark; so does a cancelled PO', () => {
    const draft: PurchaseOrder = {
      ...SYNTHETIC_PO,
      status: 'DRAFT',
      selfCheck: null,
      sentAt: null,
      expectedAt: null,
      jobNumber: null,
      lines: SYNTHETIC_PO.lines.filter((l) => l.kind !== 'glass'),
    };
    const html = purchaseOrderHtml(draft, BRANDING, NONE);
    expect(html.match(/☐/g)).toHaveLength(3);
    expect(html).not.toContain('☑');
    expect(html).not.toContain('attached DXF');
    expect(html).toContain('Not sent');
    expect(html).toContain('DRAFT — not sent');
    expect(purchaseOrderHtml(SYNTHETIC_PO, BRANDING, NONE)).not.toContain('watermark">');
    expect(purchaseOrderHtml({ ...SYNTHETIC_PO, status: 'CANCELLED' }, BRANDING, NONE)).toContain(
      '<div class="watermark">CANCELLED</div>',
    );
  });
});
