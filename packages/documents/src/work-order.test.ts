import { describe, expect, it } from 'vitest';
import { BRANDING, SYNTHETIC_WO } from './fixtures.test-support.js';
import { workOrderHtml } from './work-order.js';

const IN = 8128;
const JOB = {
  number: 'J-000007',
  title: 'Main bath shower',
  customer: 'Smith & Sons <Ltd>',
  site: '12 Main St',
  access: 'Lockbox code from the office; dog in yard',
};
const OPTS = {
  job: JOB,
  units: 'imperial',
  glass: [
    {
      item: 'Shower',
      panelId: 'd1',
      widthTicks: 195_580,
      heightTicks: 71.5 * IN,
      glass: 'clear 3/8"',
    },
    {
      item: 'Shower',
      panelId: 'p1',
      widthTicks: 35.25 * IN,
      heightTicks: 72 * IN,
      glass: 'clear 3/8"',
    },
  ],
  picking: [
    { sku: 'GENERIC-HINGE', qty: 2, lengthTicks: null },
    { sku: 'GENERIC-CLAMP', qty: 6, lengthTicks: null },
    { sku: 'GENERIC-HEADER', qty: 1, lengthTicks: 61 * IN },
  ],
  views: [
    {
      item: 'Shower',
      plan: '<svg data-view="plan"></svg>',
      elevation: '<svg data-view="elev"></svg>',
    },
  ],
} as const;

describe('workOrderHtml', () => {
  it('WO: the picking list has one ☐ row per SKU and the glass list prints cut sizes rounded down', () => {
    const html = workOrderHtml(SYNTHETIC_WO, BRANDING, OPTS);
    expect(html.match(/<tr><td>☐<\/td>/g)).toHaveLength(3);
    expect(html).toContain('GENERIC-HEADER');
    expect(html).toContain('61&quot;');
    // 195,580 ticks = 24.0625" → 24 1/16".
    expect(html).toContain('24 1/16&quot; × 71 1/2&quot;');
    expect(html).toContain('35 1/4&quot; × 72&quot;');
  });

  it('WO: header, notes and job fields are escaped; plan and elevation per design; nothing external', () => {
    const html = workOrderHtml(SYNTHETIC_WO, BRANDING, OPTS);
    expect(html).toContain('WO-000003');
    expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(html).toContain('Bring the &lt;long&gt; suction cups &amp; a drop cloth.');
    expect(html).toContain('Lockbox code from the office; dog in yard');
    expect(html).toContain('December 15, 2026');
    expect(html).toContain('<svg data-view="plan"></svg>');
    expect(html).toContain('<svg data-view="elev"></svg>');
    expect(html).not.toMatch(/<script|src="http|url\(|@import/i);
  });

  it('WO: metric prints mm', () => {
    const html = workOrderHtml(SYNTHETIC_WO, BRANDING, { ...OPTS, units: 'metric' });
    expect(html).toContain('895 mm × 1828.5 mm');
  });
});
