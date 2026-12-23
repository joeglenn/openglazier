import { describe, expect, it } from 'vitest';
import { BRANDING, SYNTHETIC_DAY } from './fixtures.test-support.js';
import { runSheetHtml } from './run-sheet.js';

const DATE = '2027-01-11';
const opts = { date: DATE, crew: null, visits: SYNTHETIC_DAY };
// Built with the same Intl formatter as the template, never as literal offsets.
const hm = (iso: string, timeZone = BRANDING.timezone): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );
const span = (a: string, b: string, timeZone?: string): string =>
  `${hm(a, timeZone)}–${hm(b, timeZone)}`;
const [service, install] = SYNTHETIC_DAY;

describe('runSheetHtml', () => {
  it('prints visits in time order with the arrival window in the company timezone', () => {
    if (service === undefined || install === undefined) throw new Error('fixture');
    const html = runSheetHtml(BRANDING, opts);
    expect(html).toContain('<title>Run sheet — January 11, 2027</title>');
    const first = html.indexOf(span(install.startsAt, install.endsAt));
    const second = html.indexOf(span(service.startsAt, service.endsAt));
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(html).toContain(`Arrive ${span(install.startsAt, install.arrivalTo)}`);
    expect(html).toContain('<a href="tel:+1 403 555 0100">+1 403 555 0100</a>');
    expect(html).toContain('<strong>Glass is 3/8&quot; low-iron: two people to carry</strong>');
    expect(html).toContain(
      '<ul style="margin: 0; padding-left: 1.2em"><li>Main bath shower</li><li>Hall mirror</li>',
    );
    expect(html).toContain('Ana, Bo');
    expect(html).toContain('Confirmed');
    expect(html).toContain('Change requested');

    const regina = runSheetHtml({ ...BRANDING, timezone: 'America/Regina' }, opts);
    expect(regina).toContain(span(install.startsAt, install.endsAt, 'America/Regina'));
  });

  it('names the crew in the title when the sheet is for one crew member', () => {
    expect(runSheetHtml(BRANDING, { ...opts, crew: 'Ana & <Bo>' })).toContain(
      '<h1>Run sheet — January 11, 2027 — Ana &amp; &lt;Bo&gt;</h1>',
    );
  });

  it('escapes & and < in the customer, address and notes; no script or external URL', () => {
    const html = runSheetHtml(BRANDING, opts);
    expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(html).toContain('12 Main St &amp; 3 Ave, Calgary AB');
    expect(html).toContain('Adjust the door &lt;sweep&gt;.');
    expect(html).not.toMatch(/<script|src="http|href="http|url\(|@import/i);
  });

  it('an empty day says "No visits"', () => {
    expect(runSheetHtml(BRANDING, { ...opts, visits: [] })).toContain('No visits');
  });
});
