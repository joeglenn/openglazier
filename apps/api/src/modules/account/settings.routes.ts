import multipart from '@fastify/multipart';
import { CompanySettingsUpdateSchema, LOGO_MAX_BYTES } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import { ConflictError, fieldError } from '../../shared/errors.js';
import { actorOf } from '../../shared/http/auth-hook.js';
import type { JobQueue } from '../../shared/jobs/job-queue.js';
import { sniffImage } from '../../shared/media/sniff.js';
import { readBackupStatus } from './backups.js';
import { normaliseDomain } from './domain-name.js';
import type { SettingsService } from './settings.service.js';

/** Accepts what people type (`https://Shop.Example.com/`) and stores the bare hostname. */
const TypedDomain = z.string().transform((s, ctx) => {
  const domain = normaliseDomain(s);
  if (domain === null) {
    ctx.addIssue({ code: 'custom', message: 'Enter a domain such as glass.example.com' });
    return z.NEVER;
  }
  return domain;
});

export async function settingsRoutes(
  app: FastifyInstance,
  {
    settings,
    config,
    prisma,
    jobs,
  }: { settings: SettingsService; config: Config; prisma: PrismaClient; jobs: JobQueue },
): Promise<void> {
  await app.register(multipart, { limits: { fileSize: LOGO_MAX_BYTES, files: 1 } });
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/api/settings/company', () => settings.company());
  r.put('/api/settings/company', { schema: { body: CompanySettingsUpdateSchema } }, (req) =>
    settings.updateCompany(req.body, actorOf(req, config)),
  );

  r.put('/api/settings/company/logo', async (req) => {
    const file = await req.file();
    if (file === undefined) throw fieldError('file', 'Choose a file');
    const bytes = await file.toBuffer(); // throws 413 past LOGO_MAX_BYTES
    const mime = sniffImage(bytes);
    if (mime === undefined) throw fieldError('file', 'Logo must be a PNG or JPEG');
    return settings.setLogo(bytes, mime, actorOf(req, config));
  });

  r.get('/api/settings/instance', () => settings.instance());
  r.post(
    '/api/settings/domain/check',
    { schema: { body: z.object({ domain: TypedDomain }) } },
    (req) => settings.checkDomain(req.body.domain),
  );
  r.put(
    '/api/settings/domain',
    { schema: { body: z.object({ domain: TypedDomain.nullable() }) } },
    (req) => settings.setDomain(req.body.domain, actorOf(req, config)),
  );

  r.get('/api/settings/backups', () => readBackupStatus(config.backups));
  r.post('/api/settings/backups/run', async (_req, reply) => {
    if (config.backups === null) {
      throw new ConflictError(
        'Backups run in the OpenGlazier image; this server has no BACKUP_COMMAND.',
        undefined,
        'BACKUPS_UNAVAILABLE',
      );
    }
    await prisma.$transaction((tx) => jobs.send(tx, 'ops.backup', {}, { singletonKey: 'manual' }));
    return reply.code(202).send({ queued: true });
  });
}
