import {
  DashboardSchema,
  DashboardSettingsSchema,
  type DashboardSettings,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/reporting.md v1. */
export const dashboardQuery = queryOptions({
  queryKey: ['dashboard'],
  queryFn: () => apiFetch('/dashboard', { schema: DashboardSchema }),
});
export const dashboardSettingsQuery = queryOptions({
  queryKey: ['settings', 'dashboard'],
  queryFn: () => apiFetch('/settings/dashboard', { schema: DashboardSettingsSchema }),
});

export const dashboardApi = {
  get: () => apiFetch('/dashboard', { schema: DashboardSchema }),
  saveSettings: (body: DashboardSettings) =>
    apiFetch('/settings/dashboard', { method: 'PUT', body, schema: DashboardSettingsSchema }),
};
