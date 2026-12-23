import {
  CompanySettingsSchema,
  DomainCheckResponseSchema,
  InstanceSettingsSchema,
  LogoResponseSchema,
  MeSchema,
  SessionResponseSchema,
  SetupStatusSchema,
  TotpEnrollSchema,
  type CompanySettingsUpdate,
  type LoginRequest,
  type SetupRequest,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from './client.js';

export const setupStatusQuery = queryOptions({
  queryKey: ['setup-status'],
  queryFn: () => apiFetch('/setup/status', { schema: SetupStatusSchema }),
  staleTime: Infinity,
});
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: () => apiFetch('/auth/me', { schema: MeSchema }),
});
export const companyQuery = queryOptions({
  queryKey: ['settings', 'company'],
  queryFn: () => apiFetch('/settings/company', { schema: CompanySettingsSchema }),
});
export const instanceQuery = queryOptions({
  queryKey: ['settings', 'instance'],
  queryFn: () => apiFetch('/settings/instance', { schema: InstanceSettingsSchema }),
});

export const api = {
  setup: (body: SetupRequest) =>
    apiFetch('/setup', { method: 'POST', body, schema: SessionResponseSchema }),
  login: (body: LoginRequest) =>
    apiFetch('/auth/login', { method: 'POST', body, schema: SessionResponseSchema }),
  logout: () => apiFetch('/auth/logout', { method: 'POST' }),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    apiFetch('/auth/password', { method: 'POST', body }),
  enrollTotp: () => apiFetch('/auth/totp/enroll', { method: 'POST', schema: TotpEnrollSchema }),
  confirmTotp: (code: string) => apiFetch('/auth/totp/confirm', { method: 'POST', body: { code } }),
  disableTotp: (password: string) =>
    apiFetch('/auth/totp/disable', { method: 'POST', body: { password } }),
  saveCompany: (body: CompanySettingsUpdate) =>
    apiFetch('/settings/company', { method: 'PUT', body, schema: CompanySettingsSchema }),
  uploadLogo: (file: File) => {
    const body = new FormData();
    body.set('file', file);
    return apiFetch('/settings/company/logo', { method: 'PUT', body, schema: LogoResponseSchema });
  },
  checkDomain: (domain: string) =>
    apiFetch('/settings/domain/check', {
      method: 'POST',
      body: { domain },
      schema: DomainCheckResponseSchema,
    }),
  saveDomain: (domain: string | null) =>
    apiFetch('/settings/domain', {
      method: 'PUT',
      body: { domain },
      schema: InstanceSettingsSchema,
    }),
};

/** Form text fields left blank are omitted, as the contract's optional fields expect. */
export function omitBlank<T extends Record<string, string>>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value.trim() !== ''),
  ) as Partial<T>;
}
