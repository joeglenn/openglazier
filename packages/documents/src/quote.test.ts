import type { QuoteSnapshot } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { BRANDING, SYNTHETIC_SNAPSHOT } from './fixtures.test-support.js';
import { layout } from './layout.js';
import { quoteHtml } from './quote.js';

const PLAIN = { portalUrl: null, draft: false } as const;

const withSnapshot = (f: (s: QuoteSnapshot) => void): QuoteSnapshot => {
  const s = JSON.parse(JSON.stringify(SYNTHETIC_SNAPSHOT)) as QuoteSnapshot;
  f(s);
  return s;
};

describe('quoteHtml', () => {
  it('escapes the customer name and notes (Review Focus 4)', () => {
    const q = withSnapshot((s) => {
      s.coverNote = "O'Brien 🪟";
    });
    const html = quoteHtml(q, BRANDING, PLAIN);
    expect(html).toContain('Smith &amp; Sons &lt;Ltd&gt;');
    expect(html).not.toContain('<Ltd>');
    expect(html).toContain('O&#39;Brien 🪟');
  });

  it('escapes branding, option labels, line text and the portal link', () => {
    const q = withSnapshot((s) => {
      const o = s.options[0];
      if (!o?.lines[0]) throw new Error('fixture has one option with lines');
      o.label = '<b>A</b>';
      o.lines[0].description = '<img src=x onerror=alert(1)>';
    });
    const html = quoteHtml(
      q,
      { ...BRANDING, name: 'Glass <Co>' },
      {
        portalUrl: 'https://glass.example.com/p/a"b<c>',
        draft: false,
      },
    );
    expect(html).not.toMatch(/<b>A|<img src=x|Glass <Co>|a"b<c>/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('href="https://glass.example.com/p/a&quot;b&lt;c&gt;"');
  });

  it('shows the total and GST once each, and the GST number', () => {
    const html = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, PLAIN);
    expect(html.match(/\$1,506\.23/g)).toHaveLength(1);
    expect(html.match(/GST 5%/g)).toHaveLength(1);
    expect(html).toContain('GST/HST no. 123456789 RT0001');
    expect(html).toContain('Q-0001-R1');
  });

  it('has no script, no external URL, and a QR only with a portal link', () => {
    const plain = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, PLAIN);
    const linked = quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, {
      portalUrl: 'https://glass.example.com/p/abc',
      draft: false,
    });
    for (const html of [plain, linked]) {
      expect(html).not.toMatch(/<script|src="http|url\(|@import/i);
    }
    expect([plain.includes('<svg'), linked.includes('<svg')]).toEqual([false, true]);
    expect(linked).toContain('View and accept online');
  });

  it('itemised mode lists the lines with cut sizes rounded down', () => {
    const q = withSnapshot((s) => {
      const line = s.options[0]?.lines[0];
      if (!line) throw new Error('fixture has a line');
      line.dimensions = [{ widthTicks: 195_580, heightTicks: 585_216 }];
    });
    const html = quoteHtml(q, BRANDING, PLAIN);
    expect(html).toContain('Install, per hour');
    // 195,580 ticks = 24.0625" → 24 1/16"; 585,216 ticks = 72".
    expect(html).toContain('24 1/16&quot; × 72&quot;');
  });

  it('showDimensions false hides cut sizes; metric prints mm', () => {
    const hidden = withSnapshot((s) => {
      s.presentation.showDimensions = false;
    });
    expect(quoteHtml(hidden, BRANDING, PLAIN)).not.toContain('36&quot; × 72&quot;');
    const metric = withSnapshot((s) => {
      s.units = 'metric';
    });
    expect(quoteHtml(metric, BRANDING, PLAIN)).toContain('914 mm × 1828.5 mm');
  });

  it('summary mode hides line rows but keeps the option subtotal', () => {
    const q = withSnapshot((s) => {
      s.presentation.mode = 'summary';
    });
    const html = quoteHtml(q, BRANDING, PLAIN);
    expect(html).not.toContain('Install, per hour');
    expect(html).toContain('Option A');
    expect(html).toContain('$1,434.50');
  });

  it('terms only when showTerms', () => {
    const hidden = withSnapshot((s) => {
      s.presentation.showTerms = false;
    });
    expect(quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, PLAIN)).toContain('50% deposit on acceptance.');
    expect(quoteHtml(hidden, BRANDING, PLAIN)).not.toContain('50% deposit on acceptance.');
  });

  it('dates print in the instance time zone', () => {
    const q = withSnapshot((s) => {
      // 03:00 UTC on Dec 2 is still Dec 1 in Calgary.
      s.issuedAt = '2026-12-02T03:00:00.000Z';
    });
    expect(quoteHtml(q, BRANDING, PLAIN)).toContain('December 1, 2026');
  });

  it('draft adds the watermark', () => {
    expect(quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, { portalUrl: null, draft: true })).toContain(
      'DRAFT — not sent',
    );
    expect(quoteHtml(SYNTHETIC_SNAPSHOT, BRANDING, PLAIN)).not.toContain('DRAFT');
  });
});

describe('layout', () => {
  it('is a full Letter-sized document, and only a data: image logo is embedded', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const html = layout({ ...BRANDING, logoDataUrl: png }, 'T & U', '<p>body</p>');
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain('@page { size: Letter; margin: 0.6in }');
    expect(html).toContain('<title>T &amp; U</title>');
    expect(html).toContain(`src="${png}"`);
    const remote = layout({ ...BRANDING, logoDataUrl: 'https://evil.example.com/x.png' }, 'T', '');
    expect(remote).not.toContain('evil.example.com');
  });
});
