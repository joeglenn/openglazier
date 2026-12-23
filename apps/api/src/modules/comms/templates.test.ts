import { CHANNELS, TEMPLATE_KEYS, TEMPLATE_VARS } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEMPLATES,
  footer,
  renderTemplate,
  toHtml,
  unknownVariables,
} from './templates.js';

describe('templates', () => {
  it('renderTemplate fills {{ customer }} and {{balance}}, leaves no braces, and never evaluates code', () => {
    expect(
      renderTemplate('Hi {{ customer }}, {{balance}} {{constructor}}{{ a.b }}', {
        customer: 'Jo',
        balance: '$753.11',
      }),
    ).toBe('Hi Jo, $753.11 ');
  });

  it('unknownVariables flags {{ secret }} on invoice.reminder', () => {
    expect(
      unknownVariables('{{ customer }} owes {{balance}} {{ secret }} {{x.y}}', 'invoice.reminder'),
    ).toEqual(['secret', 'x.y']);
    expect(unknownVariables('{{link}}', 'invoice.reminder')).toEqual([]);
  });

  it('toHtml escapes <script> and links https://example.com/i/abc', () => {
    expect(toHtml('Hi <script>\nline two\n\nPay: https://example.com/i/abc.')).toBe(
      '<p>Hi &lt;script&gt;<br>line two</p>\n<p>Pay: <a href="https://example.com/i/abc">https://example.com/i/abc</a>.</p>',
    );
  });

  it('every default uses only its own variables', () => {
    for (const channel of CHANNELS) {
      for (const key of TEMPLATE_KEYS) {
        const t = DEFAULT_TEMPLATES[channel][key];
        if (t === undefined) continue;
        expect(unknownVariables(`${t.subject ?? ''} ${t.body}`, key), `${channel} ${key}`).toEqual(
          [],
        );
        expect(t.subject === null, `${channel} ${key} subject`).toBe(channel === 'sms');
      }
    }
    expect(Object.keys(TEMPLATE_VARS)).toEqual([...TEMPLATE_KEYS]);
  });

  it('the footer identifies the company (CASL) and says how to stop reminders', () => {
    const company = {
      name: 'Glass Co',
      address: '1 Main St',
      phone: '+15550100001',
      email: 'shop@example.com',
    };
    expect(footer('email', company, true)).toBe(
      '--\nGlass Co\n1 Main St\n+15550100001 · shop@example.com\nReply to this email to stop reminders.',
    );
    expect(footer('sms', company, true)).toBe('Glass Co. Reply STOP to stop reminders.');
    expect(footer('sms', { ...company, name: 'Glass Co.' }, false)).toBe('Glass Co.');
    expect(footer('sms', { name: null, address: null, phone: null, email: null }, false)).toBe('');
  });
});
