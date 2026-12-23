import type { Role } from './config.js';

export function partsForRole(role: Role): { readonly http: boolean; readonly workers: boolean } {
  return { http: role !== 'worker', workers: role !== 'web' };
}
