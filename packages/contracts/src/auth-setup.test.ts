import { describe, expect, it } from 'vitest';
import {
  CompanySettingsSchema,
  DomainSchema,
  LoginRequestSchema,
  ProblemSchema,
  ReadySchema,
  SetupRequestSchema,
  TimezoneSchema,
} from './auth-setup.js';

const validSetup = {
  setupToken: 'tok',
  owner: { email: 'owner@example.com', password: 'twelve-chars' },
};

describe('SetupRequestSchema', () => {
  it('applies the contract defaults', () => {
    expect(SetupRequestSchema.parse(validSetup)).toEqual({
      ...validSetup,
      company: {},
      units: 'imperial',
      currency: 'CAD',
      timezone: 'America/Edmonton',
    });
  });

  it('rejects an 11-character password and accepts 12', () => {
    const at = (password: string) =>
      SetupRequestSchema.safeParse({ ...validSetup, owner: { ...validSetup.owner, password } });
    expect(at('a'.repeat(11)).success).toBe(false);
    expect(at('a'.repeat(12)).success).toBe(true);
  });

  it('accepts only CAD', () => {
    expect(SetupRequestSchema.safeParse({ ...validSetup, currency: 'USD' }).success).toBe(false);
  });

  it('rejects an empty setup token', () => {
    expect(SetupRequestSchema.safeParse({ ...validSetup, setupToken: '' }).success).toBe(false);
  });
});

describe('DomainSchema', () => {
  it('normalises case and a trailing dot', () => {
    expect(DomainSchema.parse(' Glass.Example.COM. ')).toBe('glass.example.com');
  });

  it.each([
    'https://glass.example.com',
    'glass.example.com:443',
    'glass.example.com/x',
    'localhost',
    '',
  ])('rejects %j', (input) => {
    expect(DomainSchema.safeParse(input).success).toBe(false);
  });
});

describe('TimezoneSchema', () => {
  it('accepts IANA zones and UTC, rejects unknown names', () => {
    expect(TimezoneSchema.safeParse('America/Edmonton').success).toBe(true);
    expect(TimezoneSchema.safeParse('UTC').success).toBe(true);
    expect(TimezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
  });
});

describe('LoginRequestSchema', () => {
  it('accepts a 6-digit TOTP and rejects anything else', () => {
    const login = { email: 'owner@example.com', password: 'x' };
    expect(LoginRequestSchema.safeParse({ ...login, totp: '123456' }).success).toBe(true);
    expect(LoginRequestSchema.safeParse({ ...login, totp: '12345a' }).success).toBe(false);
  });
});

describe('CompanySettingsSchema', () => {
  it('requires units, currency and timezone', () => {
    expect(CompanySettingsSchema.safeParse({ name: 'Glass Co' }).success).toBe(false);
  });
});

describe('ProblemSchema', () => {
  it('parses the api problem shape', () => {
    const problem = {
      type: 'urn:openglazier:problem:validation-failed',
      title: 'Bad Request',
      status: 400,
      detail: 'Request validation failed',
      code: 'VALIDATION_FAILED',
      traceId: 't1',
      errors: [{ path: 'owner.email', message: 'Invalid email', code: 'invalid_format' }],
    };
    expect(ProblemSchema.parse(problem)).toEqual(problem);
  });
});

describe('ReadySchema', () => {
  it('has exactly db, storage and pdf (v1.2)', () => {
    expect(ReadySchema.parse({ db: 'ok', storage: 'error', pdf: 'ok' })).toBeTruthy();
    expect(ReadySchema.safeParse({ db: 'ok', storage: 'ok' }).success).toBe(false);
  });
});
