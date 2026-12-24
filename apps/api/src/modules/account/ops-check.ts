import { statfs as fsStatfs } from 'node:fs/promises';
import { zonedParts } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { Config } from '../../config.js';
import type { MailTransport } from '../../shared/mail/mail-transport.js';
import { readBackupStatus } from './backups.js';

export type OpsProblem =
  | { readonly kind: 'failed-jobs'; readonly count: number }
  | { readonly kind: 'disk'; readonly usedPercent: number }
  | { readonly kind: 'offsite-stale'; readonly since: string | null }
  | { readonly kind: 'offsite-missing' };

const DISK_LIMIT_PERCENT = 80;
const OFFSITE_STALE_MS = 26 * 3600 * 1000;
const ZONE_DEFAULT = 'America/Edmonton';

type Statfs = (p: string) => Promise<{ blocks: number; bavail: number }>;

export async function findProblems(deps: {
  prisma: PrismaClient;
  config: Config;
  now: Date;
  statfs?: Statfs;
}): Promise<OpsProblem[]> {
  const { prisma, config, now, statfs = fsStatfs } = deps;
  const problems: OpsProblem[] = [];
  // pg-boss 12 has no "failed since" API (getQueues counts every retained failure), so this reads its table.
  const [failed] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int n FROM pgboss.job
    WHERE state = 'failed' AND completed_on > ${now}::timestamptz - interval '24 hours'`;
  if (failed !== undefined && failed.n > 0) problems.push({ kind: 'failed-jobs', count: failed.n });
  const fs = await statfs(config.storageRoot);
  const usedPercent = fs.blocks > 0 ? Math.round(((fs.blocks - fs.bavail) / fs.blocks) * 100) : 0;
  if (usedPercent > DISK_LIMIT_PERCENT) problems.push({ kind: 'disk', usedPercent });
  if (config.backups !== null) {
    if (config.backups.repository === null) {
      problems.push({ kind: 'offsite-missing' });
    } else {
      const since = (await readBackupStatus(config.backups)).lastOffsiteAt;
      if (since === null || now.getTime() - Date.parse(since) > OFFSITE_STALE_MS) {
        problems.push({ kind: 'offsite-stale', since });
      }
    }
  }
  return problems;
}

function advice(p: OpsProblem): string {
  switch (p.kind) {
    case 'failed-jobs':
      return `${String(p.count)} background job(s) failed in the last 24 hours: see docker logs openglazier.`;
    case 'disk':
      return `The data disk is ${String(p.usedPercent)}% full: free space or resize it before backups stop.`;
    case 'offsite-stale':
      return `Offsite backup last succeeded ${p.since ?? 'never'}: check RESTIC_* in /etc/openglazier/env, then Settings → Backups → Back up now.`;
    case 'offsite-missing':
      return 'Offsite backups are off: only local dumps exist. Set RESTIC_REPOSITORY and RESTIC_PASSWORD in /etc/openglazier/env (docs/ops/README.md).';
  }
}

/** Emails the owner once per problem kind per local day (reminders_sent: 'ops', instance id, '<kind>:<YYYY-MM-DD>'); logs when SMTP is off. */
export async function opsCheck(deps: {
  prisma: PrismaClient;
  config: Config;
  mail: MailTransport;
  log: Logger;
  now: Date;
  statfs?: Statfs;
}): Promise<number> {
  const { prisma, mail, log, now } = deps;
  const problems = await findProblems(deps);
  if (problems.length === 0) return 0;
  const [instance, owner, company] = await Promise.all([
    prisma.instanceSettings.findFirst({ select: { id: true } }),
    prisma.user.findFirst({ select: { email: true } }),
    prisma.companyProfile.findFirst({ select: { timezone: true } }),
  ]);
  if (instance === null || owner === null) return 0; // before setup there is nobody to tell
  const day = zonedParts(now, company?.timezone ?? ZONE_DEFAULT).date;
  const keys = problems.map((p) => `${p.kind}:${day}`);
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    INSERT INTO reminders_sent (id, subject_kind, subject_id, key, sent_at)
    SELECT gen_random_uuid(), 'ops', ${instance.id}::uuid, k, ${now}
    FROM unnest(${keys}::text[]) k
    ON CONFLICT DO NOTHING RETURNING key`;
  const fresh = problems.filter((_, i) => rows.some((r) => r.key === keys[i]));
  if (fresh.length === 0) return 0;
  const lines = fresh.map(advice);
  if (mail.kind === 'log') {
    log.warn({ problems: lines }, 'OpenGlazier needs attention (SMTP_URL is not set, so no email)');
    return fresh.length;
  }
  try {
    await mail.send({
      to: owner.email,
      replyTo: null,
      subject: 'OpenGlazier needs attention',
      text: lines.join('\n'),
      html: `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`, // our own fixed text, no user input
      attachments: [],
    });
  } catch (err) {
    // Unsent: forget today's keys so the next run (15 min) tries again.
    await prisma.reminderSent.deleteMany({
      where: { subjectKind: 'ops', subjectId: instance.id, key: { in: rows.map((r) => r.key) } },
    });
    throw err;
  }
  return fresh.length;
}
