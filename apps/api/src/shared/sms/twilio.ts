import { createHmac } from 'node:crypto';
import { SmsRejectedError, type SmsGateway } from './sms-gateway.js';

const TIMEOUT_MS = 10_000;

/** Twilio's request signature: base64 HMAC-SHA1 over the URL plus every POST name+value, sorted by name. */
export function twilioSignature(
  authToken: string,
  url: string,
  params: Readonly<Record<string, string>>,
): string {
  const data = Object.keys(params)
    .sort()
    .reduce((s, k) => s + k + (params[k] ?? ''), url);
  return createHmac('sha1', authToken).update(data).digest('base64');
}

/** Twilio's REST API over fetch (no SDK). `from` is an E.164 number or a messaging service (MG…). */
export function createTwilioSms(o: {
  accountSid: string;
  authToken: string;
  from: string;
  fetch?: typeof fetch;
}): SmsGateway {
  const doFetch = o.fetch ?? fetch;
  const auth = `Basic ${Buffer.from(`${o.accountSid}:${o.authToken}`).toString('base64')}`;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${o.accountSid}/Messages.json`;
  return {
    async send(to, body) {
      const form = new URLSearchParams({ To: to, Body: body });
      form.set(o.from.startsWith('MG') ? 'MessagingServiceSid' : 'From', o.from);
      const res = await doFetch(url, {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      // 429 and 5xx are worth a retry; any other 4xx (bad number, opted out) never succeeds.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new SmsRejectedError(`${String(res.status)} ${text}`);
      }
      if (!res.ok) throw new Error(`Twilio answered ${String(res.status)}`);
      const { sid } = JSON.parse(text) as { sid?: unknown };
      if (typeof sid !== 'string') throw new Error('Twilio answered without a message sid');
      return { sid };
    },
  };
}
