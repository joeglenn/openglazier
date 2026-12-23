import type { CompanySettings, InstanceSettings } from '@openglazier/contracts';

/**
 * SYNTHETIC state for the MSW mock api (dev with VITE_API_MOCK=1, and tests).
 * Kept in localStorage so a dev reload keeps the session; e2e seeds it with an init script.
 */
export interface MockDb {
  configured: boolean;
  owner: { email: string; password: string } | null;
  totpEnabled: boolean;
  totpPending: boolean;
  /** Stands in for the httpOnly og_session cookie, which page code cannot see. */
  session: boolean;
  csrf: string | null;
  company: CompanySettings;
  instance: InstanceSettings;
  /** Login attempts in the window that began at loginWindowStart (epoch ms). */
  loginAttempts: number;
  loginWindowStart: number;
  setupTokenExpiresAt: number;
  /** Simulates a plain-HTTP request from a public IP. */
  httpsRequired: boolean;
}

export const MOCK_DB_KEY = 'og-mock-db';
export const MOCK_SETUP_TOKEN = 'mock-setup-token';
const SETUP_TOKEN_TTL_MS = 24 * 3600_000;
export const LOGIN_LIMIT = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const MOCK_TOTP_CODE = '123456';
export const MOCK_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
/** RFC 5737 documentation addresses. */
export const MOCK_SERVER_ADDRESSES = ['203.0.113.10'];

function freshDb(): MockDb {
  return {
    configured: false,
    owner: null,
    totpEnabled: false,
    totpPending: false,
    session: false,
    csrf: null,
    company: { units: 'imperial', currency: 'CAD', timezone: 'America/Edmonton' },
    instance: {},
    loginAttempts: 0,
    loginWindowStart: 0,
    setupTokenExpiresAt: Date.now() + SETUP_TOKEN_TTL_MS,
    httpsRequired: false,
  };
}

/** A configured instance with a signed-in owner, for tests and e2e seeding. */
export function seededOwner(overrides: Partial<MockDb> = {}): Partial<MockDb> {
  return {
    configured: true,
    owner: { email: 'owner@example.com', password: 'correct horse battery' },
    session: true,
    csrf: 'seeded-csrf',
    company: {
      name: 'Example Glass Co',
      units: 'imperial',
      currency: 'CAD',
      timezone: 'America/Edmonton',
    },
    ...overrides,
  };
}

export function loadDb(): MockDb {
  const raw = localStorage.getItem(MOCK_DB_KEY);
  return { ...freshDb(), ...(raw === null ? {} : (JSON.parse(raw) as Partial<MockDb>)) };
}

export function saveDb(db: MockDb): void {
  localStorage.setItem(MOCK_DB_KEY, JSON.stringify(db));
}

export function resetMockDb(overrides: Partial<MockDb> = {}): void {
  const db = { ...freshDb(), ...overrides };
  saveDb(db);
  // The browser can read og_csrf (it is not httpOnly), so the mock keeps the cookie in step.
  document.cookie = db.csrf === null ? 'og_csrf=; path=/; max-age=0' : `og_csrf=${db.csrf}; path=/`;
}
