import { Secret, TOTP } from 'otpauth';

const PERIOD = 30;

export const newTotpSecret = (): string => new Secret({ size: 20 }).base32;

export const totpFor = (secret: string, email: string): TOTP =>
  new TOTP({
    issuer: 'OpenGlazier',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD,
    secret: Secret.fromBase32(secret),
  });

/**
 * The time step `code` belongs to (±1 step of clock drift), or null. A step at or before
 * `lastStep` is a replay and is refused even while the code is still valid by the clock.
 */
export function acceptedStep(
  totp: TOTP,
  code: string,
  now: Date,
  lastStep: bigint | null,
): bigint | null {
  const delta = totp.validate({ token: code, timestamp: now.getTime(), window: 1 });
  if (delta === null) return null;
  const step = BigInt(TOTP.counter({ period: PERIOD, timestamp: now.getTime() }) + delta);
  return lastStep !== null && step <= lastStep ? null : step;
}
