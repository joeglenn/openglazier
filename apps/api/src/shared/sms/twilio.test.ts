import { describe, expect, it } from 'vitest';
import { SmsRejectedError } from './sms-gateway.js';
import { createTwilioSms, twilioSignature } from './twilio.js';

describe('Twilio', () => {
  it('twilioSignature matches the value computed by hand with openssl for the Twilio docs example', () => {
    // printf '%s' 'https://mycompany.com/myapp.php?foo=1&bar=2CallSidCA1234567890ABCDECaller+12349013030Digits1234From+12349013030To+18005551212' | openssl dgst -sha1 -hmac 12345 -binary | base64
    expect(
      twilioSignature('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', {
        Digits: '1234',
        To: '+18005551212',
        From: '+12349013030',
        Caller: '+12349013030',
        CallSid: 'CA1234567890ABCDE',
      }),
    ).toBe('0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  });

  it('the adapter posts To/From/Body with basic auth and a timeout; a 400 is SmsRejectedError, a 503 retries', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answers = [
      new Response(JSON.stringify({ sid: 'SM1' }), { status: 201 }),
      new Response('{"code":21211}', { status: 400 }),
      new Response('busy', { status: 503 }),
    ];
    const fetch = (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} });
      return Promise.resolve(answers.shift() ?? new Response('', { status: 500 }));
    };
    const sms = createTwilioSms({
      accountSid: 'AC1',
      authToken: 'tok',
      from: '+15550100000',
      fetch,
    });
    expect(await sms.send('+15550100001', 'Hi')).toEqual({ sid: 'SM1' });
    const [first] = calls;
    expect(first?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect(first?.init.headers).toMatchObject({
      authorization: `Basic ${Buffer.from('AC1:tok').toString('base64')}`,
    });
    expect(Object.fromEntries(new URLSearchParams(first?.init.body as string))).toEqual({
      To: '+15550100001',
      From: '+15550100000',
      Body: 'Hi',
    });
    expect(first?.init.signal).toBeInstanceOf(AbortSignal);
    await expect(sms.send('+1', 'Hi')).rejects.toBeInstanceOf(SmsRejectedError);
    const busy = await sms.send('+15550100001', 'Hi').catch((e: unknown) => e);
    expect(busy).toBeInstanceOf(Error);
    expect(busy).not.toBeInstanceOf(SmsRejectedError);
  });
});
