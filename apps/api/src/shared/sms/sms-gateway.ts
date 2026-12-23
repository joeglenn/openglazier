/** Permanent (a 4xx from the provider: a bad or opted-out number): recorded, not retried. */
export class SmsRejectedError extends Error {
  constructor(readonly response: string) {
    super(response);
    this.name = 'SmsRejectedError';
  }
}

/** SmsGateway port (spec §2.4); null in main.ts when Twilio is not configured. */
export interface SmsGateway {
  /** Throws SmsRejectedError (permanent) or anything else (pg-boss retries). */
  send(to: string, body: string): Promise<{ readonly sid: string }>;
}

export function createFakeSmsGateway(): SmsGateway & {
  readonly sent: { to: string; body: string }[];
  failNext(err: Error): void;
} {
  const sent: { to: string; body: string }[] = [];
  const failures: Error[] = [];
  return {
    sent,
    failNext: (err) => failures.push(err),
    send(to, body) {
      const err = failures.shift();
      if (err) return Promise.reject(err);
      sent.push({ to, body });
      return Promise.resolve({ sid: `SM${String(sent.length).padStart(32, '0')}` });
    },
  };
}
