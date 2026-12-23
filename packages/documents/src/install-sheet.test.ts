import type { DesignResult } from '@openglazier/core/design-engine';
import { rect } from '@openglazier/core/geometry';
import { describe, expect, it } from 'vitest';
import { BRANDING } from './fixtures.test-support.js';
import { installSheetHtml } from './install-sheet.js';

const IN = 8128;
// SYNTHETIC: a 24" × 59 1/4" door, its bottom 1/2" up, with two matte-black hinges.
const RESULT: Pick<DesignResult, 'panels' | 'hardware' | 'scene'> = {
  panels: [
    {
      id: 'd1',
      role: 'door',
      shape: {
        outer: {
          vertices: [
            { x: 0, y: IN / 2, bulge: 0 },
            { x: 24 * IN, y: IN / 2, bulge: 0 },
            { x: 24 * IN, y: 59.75 * IN, bulge: 0 },
            { x: 0, y: 59.75 * IN, bulge: 0 },
          ],
        },
        holes: [],
      },
      glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
      edgework: [],
      features: [],
      cutSize: { widthTicks: 24 * IN, heightTicks: 59.25 * IN },
    },
    {
      id: 't1',
      role: 'transom',
      shape: rect(24 * IN, 12 * IN),
      glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
      edgework: [],
      features: [],
      cutSize: { widthTicks: 24 * IN, heightTicks: 12 * IN },
    },
  ],
  hardware: [
    { sku: 'GENERIC-HINGE', panelId: 'd1', qty: 2, finish: 'matte-black' },
    { sku: 'GENERIC-HINGE', panelId: 't1', qty: 2, finish: 'matte-black' },
    { sku: 'GENERIC-HEADER', qty: 1, lengthTicks: 61 * IN },
  ],
  scene: {
    panels: [
      {
        panelId: 'd1',
        transform: [],
        fittings: [
          { role: 'hinge', at: { x: 0, y: 7.5 * IN } },
          { role: 'hinge', at: { x: 0, y: 52.75 * IN } },
        ],
      },
    ],
  },
};
const sheet = (job: Parameters<typeof installSheetHtml>[1]['job'] = null) =>
  installSheetHtml(BRANDING, {
    name: 'Ensuite <steam>',
    installNotes: 'Level the curb\nSilicone after 24 h',
    job,
    units: 'imperial',
    result: RESULT,
    views: { plan: '<svg data-view="plan"></svg>', elevation: '<svg data-view="elev"></svg>' },
  });

describe('installSheetHtml', () => {
  it('finished glass sizes, hardware summed by SKU and finish, no prices', () => {
    const html = sheet();
    expect(html).toContain('24&quot; × 59 1/4&quot;');
    expect(html).toContain('24&quot; × 12&quot;');
    expect(html).toContain('<td>GENERIC-HINGE matte-black</td><td class="num">4</td><td></td>');
    expect(html).toContain('<td>GENERIC-HEADER</td><td class="num">1</td><td>61&quot;</td>');
    expect(html).not.toMatch(/\$|cents|Price/);
  });

  it('hardware locations from the glass corner: 7" and 52 1/4" up the door', () => {
    const html = sheet();
    expect(html).toContain('<td>d1</td><td>hinge</td><td>0&quot;</td><td>7&quot;</td>');
    expect(html).toContain('<td>d1</td><td>hinge</td><td>0&quot;</td><td>52 1/4&quot;</td>');
  });

  it('job and notes escaped; both views embedded; nothing external', () => {
    const html = sheet({
      number: 'J-000007',
      title: 'Main bath',
      customer: 'Smith & Sons <Ltd>',
      site: '12 Main St',
      access: 'Lockbox',
    });
    expect(html).toContain('Ensuite &lt;steam&gt;');
    expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(html).toContain('<p class="pre">Level the curb\nSilicone after 24 h</p>');
    expect(html).toContain('data-view="plan"');
    expect(html).toContain('data-view="elev"');
    expect(html).not.toMatch(/<script|src="http|href="http/);
    expect(sheet()).toContain('Not on a job yet');
  });
});
