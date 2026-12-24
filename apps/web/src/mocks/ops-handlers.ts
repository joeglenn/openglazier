import type { BackupStatus } from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem } from './catalog-handlers.js';
import { withWork } from './crm-handlers.js';

/** docs/contracts/ops.md v1. The image as it goes live: local dumps run, offsite is not set up yet. */
export const mockBackups: { status: BackupStatus } = {
  status: {
    enabled: true,
    offsite: null,
    lastDumpAt: new Date(Date.now() - 5 * 3600_000).toISOString(),
    lastDumpBytes: 12_582_912,
    lastOffsiteAt: null,
    lastError: null,
  },
};

export const opsHandlers: HttpHandler[] = [
  http.get(
    '/api/settings/backups',
    withWork(() => HttpResponse.json(mockBackups.status)),
  ),
  http.post(
    '/api/settings/backups/run',
    withWork(() =>
      mockBackups.status.enabled
        ? HttpResponse.json({ queued: true }, { status: 202 })
        : problem(
            409,
            'BACKUPS_UNAVAILABLE',
            'Backups run in the OpenGlazier image; this server has no BACKUP_COMMAND.',
          ),
    ),
  ),
];
