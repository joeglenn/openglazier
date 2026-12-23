import { createHash } from 'node:crypto';
import {
  ImportRunSchema,
  ImportRunSummarySchema,
  PriceBookLineSchema,
  PriceDiffSchema,
  TargetKindSchema,
  type CommitResult,
  type ImportCheck,
  type ImportRun,
  type ImportRunSummary,
  type PriceBookLineDto,
  type RowErrorDto,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import {
  diffBooks,
  ImportFormatError,
  ImportProfileRules,
  runImport,
  type ImportResult,
  type PriceBookLine,
  type PriceDiff,
  type RawTable,
} from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../shared/audit.js';
import type { CpuPool } from '../../shared/cpu/cpu-pool.js';
import type { Tx } from '../../shared/db/prisma.js';
import { ConflictError, DomainError, NotFoundError, ValidationError } from '../../shared/errors.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { pdfLayout } from './readers.js';
import { dbConflicts } from './service.js';

export interface Upload {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export interface ImportService {
  /** `created` is false when this file was already previewed with this profile version. */
  upload(profileId: string, file: Upload): Promise<{ run: ImportRun; created: boolean }>;
  history(): Promise<ImportRunSummary[]>;
  /** `created` is false when the run changed nothing and the active version stands. */
  /** `effectiveFrom` dates the new book (the supplier's list date); default now. */
  commit(
    runId: string,
    actor: Actor,
    effectiveFrom?: Date,
  ): Promise<{ result: CommitResult; created: boolean }>;
  discard(runId: string): Promise<void>;
  /** Runs an unsaved profile (JSON text) against a sample file; stores nothing. */
  check(profileJson: string, file: Upload): Promise<ImportCheck>;
}

const MIME = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;
// shortcut: parse inline in the request (in the CpuPool); move to a pg-boss job with progress
// polling if real supplier sheets take more than a few seconds.
const PARSE_TIMEOUT_MS = 20_000;

// A type literal, not Money's MoneyJSON interface, so Prisma accepts it as a JSON object.
const money = (m: Money) => ({ cents: m.cents.toString() });
const lineDto = (l: PriceBookLine) => ({
  targetKind: l.targetKind,
  targetKey: l.targetKey,
  unit: l.unit,
  cost: money(l.cost),
});
const lineOf = (d: PriceBookLineDto): PriceBookLine => ({ ...d, cost: Money.fromJSON(d.cost) });
const storedLine = (l: {
  targetKind: string;
  targetKey: string;
  unit: PriceBookLine['unit'];
  costCents: bigint;
}): PriceBookLine => ({
  targetKind: TargetKindSchema.parse(l.targetKind),
  targetKey: l.targetKey,
  unit: l.unit,
  cost: Money.cents(l.costCents),
});

const diffDto = (d: PriceDiff) => ({
  added: d.added.map(lineDto),
  removed: d.removed.map(lineDto),
  changed: d.changed.map((c) => ({
    key: c.key,
    from: money(c.from),
    to: money(c.to),
    pctBp: c.pctBp.toString(),
    suspicious: c.suspicious,
  })),
  unchanged: d.unchanged,
});

const errorsDto = (r: ImportResult, tables: readonly RawTable[]): RowErrorDto[] =>
  r.errors.map((e) => ({ ...tables[e.table]?.origin, ...e }));

type RunRow = Prisma.ImportRunGetPayload<{
  include: { profile: { select: { supplierId: true } } };
}>;
const withSupplier = { include: { profile: { select: { supplierId: true } } } } as const;

const summaryDto = (row: RunRow): ImportRunSummary =>
  ImportRunSummarySchema.parse({
    ...row,
    supplierId: row.profile.supplierId,
    sha256: row.fileKey,
    createdAt: row.createdAt.toISOString(),
  });

/** Profile JSON text → rules; a 400 with paths under `profile.` otherwise. */
export function profileRules(profileJson: string): ImportProfileRules {
  let raw: unknown;
  try {
    raw = JSON.parse(profileJson);
  } catch {
    throw new ValidationError([
      { code: 'custom', path: ['profile'], message: 'Not valid JSON', input: undefined },
    ]);
  }
  const rules = ImportProfileRules.safeParse(raw);
  if (!rules.success) {
    throw new ValidationError(
      rules.error.issues.map((i) => ({ ...i, path: ['profile', ...i.path] })),
    );
  }
  return rules.data;
}

export function createImportService(
  prisma: PrismaClient,
  cpu: CpuPool,
  storage: ObjectStorage,
  clock: () => Date,
): ImportService {
  /** Throws only typed errors: the sheet's format problems are 422s. */
  async function parse(
    rules: ImportProfileRules,
    file: Upload,
    ids: { readonly id: string; readonly supplierId: string; readonly version: number },
  ) {
    const tables = await cpu.run(
      'sheet.parse',
      {
        source: rules.source,
        bytes: file.bytes,
        pdf: pdfLayout(rules),
      },
      { timeoutMs: PARSE_TIMEOUT_MS },
    );
    try {
      return { tables, result: runImport(tables, { ...rules, ...ids }) };
    } catch (err) {
      if (err instanceof ImportFormatError) throw new DomainError(err.code, err.detail);
      throw err;
    }
  }

  const activeBook = (db: Tx | PrismaClient, supplierId: string) =>
    db.priceBook.findFirst({ where: { supplierId, status: 'active' }, include: { lines: true } });

  async function runDto(row: RunRow): Promise<ImportRun> {
    const base =
      row.basePriceBookId === null
        ? null
        : await prisma.priceBook.findUnique({ where: { id: row.basePriceBookId } });
    return ImportRunSchema.parse({
      ...row,
      ...summaryDto(row),
      baseVersion: base?.version ?? null,
    });
  }

  return {
    async upload(profileId, file) {
      const profile = await prisma.importProfile.findUnique({ where: { id: profileId } });
      if (profile === null) throw new NotFoundError('Import profile', profileId);
      const sha256 = createHash('sha256').update(file.bytes).digest('hex');
      const same = await prisma.importRun.findFirst({
        where: { profileId, profileVersion: profile.version, fileKey: sha256, status: 'previewed' },
        ...withSupplier,
      });
      if (same !== null) return { run: await runDto(same), created: false };

      const rules = ImportProfileRules.parse(profile.profile);
      const { id, supplierId, version } = profile;
      const { tables, result } = await parse(rules, file, { id, supplierId, version });
      const base = await activeBook(prisma, profile.supplierId);
      const diff = diffBooks(base?.lines.map(storedLine) ?? null, result.lines);
      const { key } = await storage.put(file.bytes, MIME[rules.source]);
      const errors = errorsDto(result, tables);
      const row = await prisma.importRun.create({
        data: {
          profileId,
          profileVersion: profile.version,
          fileKey: key,
          fileName: file.fileName,
          status: 'previewed',
          summary: { lines: result.lines.length, errors: errors.length },
          diff: diffDto(diff),
          lines: result.lines.map(lineDto),
          errors,
          ...(result.minBillable ? { minBillable: { ...result.minBillable } } : {}),
          basePriceBookId: base?.id ?? null,
        },
        include: withSupplier.include,
      });
      return { run: await runDto(row), created: true };
    },

    async history() {
      const rows = await prisma.importRun.findMany({
        orderBy: { createdAt: 'desc' },
        ...withSupplier,
      });
      return rows.map(summaryDto);
    },

    commit(runId, actor, effectiveFrom) {
      // A concurrent commit for the same supplier trips the one-active index: a 409, not a 500.
      return dbConflicts(
        prisma.$transaction(async (tx) => {
          const run = await tx.importRun.findUnique({ where: { id: runId }, ...withSupplier });
          if (run === null) throw new NotFoundError('Import run', runId);
          // Claiming the run first makes a concurrent second commit wait, then fail here.
          const claimed = await tx.importRun.updateMany({
            where: { id: runId, status: 'previewed' },
            data: { status: 'committed', version: { increment: 1 } },
          });
          if (claimed.count === 0) throw new ConflictError(`This import is already ${run.status}.`);
          const { supplierId } = run.profile;
          const active = await activeBook(tx, supplierId);
          if ((active?.id ?? null) !== run.basePriceBookId) {
            throw new ConflictError(
              'The price book changed since this preview. Upload the sheet again.',
            );
          }
          const diff = PriceDiffSchema.parse(run.diff);
          const unchanged =
            diff.added.length + diff.removed.length + diff.changed.length === 0 &&
            JSON.stringify(run.minBillable) === JSON.stringify(active?.minBillable ?? null) &&
            (effectiveFrom === undefined ||
              effectiveFrom.getTime() === active?.effectiveFrom.getTime());
          if (active && unchanged) {
            return { result: { priceBookId: active.id, version: active.version }, created: false };
          }

          if (active)
            await tx.priceBook.update({ where: { id: active.id }, data: { status: 'retired' } });
          const last = await tx.priceBook.aggregate({
            where: { supplierId },
            _max: { version: true },
          });
          const version = (last._max.version ?? 0) + 1;
          const lines = PriceBookLineSchema.array().parse(run.lines).map(lineOf);
          const book = await tx.priceBook.create({
            data: {
              supplierId,
              version,
              status: 'active',
              effectiveFrom: effectiveFrom ?? clock(),
              sourceImportRunId: run.id,
              ...(run.minBillable === null ? {} : { minBillable: run.minBillable }),
              lines: {
                createMany: {
                  data: lines.map((l) => ({
                    targetKind: l.targetKind,
                    targetKey: l.targetKey,
                    unit: l.unit,
                    costCents: l.cost.cents,
                  })),
                },
              },
            },
          });
          await audit(tx, {
            action: 'pricebook.commit',
            entity: 'price_book',
            entityId: book.id,
            diff: {
              supplierId,
              version,
              importRunId: run.id,
              retired: active?.id ?? null,
              added: diff.added.length,
              changed: diff.changed.length,
              removed: diff.removed.length,
            },
            ...actor,
          });
          return { result: { priceBookId: book.id, version }, created: true };
        }),
      );
    },

    async discard(runId) {
      const { count } = await prisma.importRun.updateMany({
        where: { id: runId, status: 'previewed' },
        data: { status: 'discarded', version: { increment: 1 } },
      });
      if (count > 0) return;
      const run = await prisma.importRun.findUnique({ where: { id: runId } });
      if (run === null) throw new NotFoundError('Import run', runId);
      throw new ConflictError(`This import is already ${run.status}.`);
    },

    async check(profileJson, file) {
      const { tables, result } = await parse(profileRules(profileJson), file, {
        id: 'check',
        supplierId: 'check',
        version: 1,
      });
      const errors = errorsDto(result, tables);
      return {
        summary: { lines: result.lines.length, errors: errors.length },
        errors,
        lines: result.lines.slice(0, 100).map(lineDto),
      };
    },
  };
}
