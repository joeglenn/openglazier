import { DashboardSettingsSchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { DashboardService } from './service.js';

/** docs/contracts/reporting.md v1. */
export function reportingRoutes(
  app: FastifyInstance,
  { dashboard }: { dashboard: DashboardService },
): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/api/dashboard', () => dashboard.get());
  r.get('/api/settings/dashboard', () => dashboard.settings());
  r.put('/api/settings/dashboard', { schema: { body: DashboardSettingsSchema } }, (req) =>
    dashboard.updateSettings(req.body),
  );
}
