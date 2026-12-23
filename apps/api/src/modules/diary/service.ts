import type {
  AttachmentTag,
  DiaryEntry,
  DiaryKind,
  DiarySearchQuery,
  NoteInput,
} from '@openglazier/contracts';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { fieldError, NotFoundError } from '../../shared/errors.js';
import { normaliseImage } from '../../shared/media/images.js';
import { sniffUpload } from '../../shared/media/sniff.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';

export interface NewDiaryEntry {
  readonly jobId: string;
  readonly kind: DiaryKind;
  readonly body: string;
  readonly pinned?: boolean;
  readonly tags?: readonly string[];
  readonly attachments?: readonly {
    readonly key: string;
    readonly mime: string;
    readonly bytes: number;
    readonly tags?: readonly AttachmentTag[];
  }[];
}

/** Runs in the caller's transaction, so the entry exists only if the change it records commits. */
export async function addEntry(tx: Tx, e: NewDiaryEntry): Promise<string> {
  const row = await tx.diaryEntry.create({
    data: {
      jobId: e.jobId,
      kind: e.kind,
      body: e.body,
      pinned: e.pinned ?? false,
      tags: [...(e.tags ?? [])],
      attachments: {
        create: (e.attachments ?? []).map((a) => ({
          objectKey: a.key,
          mime: a.mime,
          bytes: a.bytes,
          tags: [...(a.tags ?? [])],
        })),
      },
    },
    select: { id: true },
  });
  return row.id;
}

export interface DiaryFile {
  readonly bytes: Uint8Array;
  readonly body: string;
  readonly tags: readonly string[];
  readonly attachmentTags: readonly AttachmentTag[];
}

export interface DiaryService {
  /** Pinned first, then newest first. */
  list(jobId: string, kind?: DiaryKind): Promise<DiaryEntry[]>;
  addNote(jobId: string, input: NoteInput): Promise<DiaryEntry>;
  /** An image becomes a `photo` entry (re-encoded, so no EXIF), a PDF a `file` entry. */
  addFile(jobId: string, file: DiaryFile): Promise<DiaryEntry>;
  pin(id: string, pinned: boolean): Promise<DiaryEntry>;
  /** Full text on `body` by rank then newest, or just the newest without `q`; 50 at most. */
  search(query: DiarySearchQuery): Promise<DiaryEntry[]>;
}

const SIGNED_SECONDS = 3600;
const LIMIT = 50;
const include = {
  job: { select: { number: true } },
  attachments: { orderBy: { createdAt: 'asc' } },
} as const;
type Row = Prisma.DiaryEntryGetPayload<{ include: typeof include }>;
const newest = [{ createdAt: 'desc' }, { id: 'desc' }] as const;

const toEntry =
  (storage: ObjectStorage) =>
  (r: Row): DiaryEntry => ({
    id: r.id,
    jobId: r.jobId,
    jobNumber: r.job.number,
    kind: r.kind,
    body: r.body,
    pinned: r.pinned,
    tags: r.tags,
    createdAt: r.createdAt.toISOString(),
    attachments: r.attachments.map((a) => ({
      id: a.id,
      mime: a.mime,
      bytes: a.bytes,
      tags: a.tags,
      url: storage.signedUrl(a.objectKey, SIGNED_SECONDS),
    })),
  });

/** One entry as the API shows it; inside a transaction, pass `tx` to see the uncommitted row. */
export const readEntry = async (
  db: Tx | PrismaClient,
  storage: ObjectStorage,
  id: string,
): Promise<DiaryEntry> =>
  toEntry(storage)(await db.diaryEntry.findUniqueOrThrow({ where: { id }, include }));

/** Every entry carrying `tag` (e.g. `visit:<id>`), newest first. */
export async function taggedEntries(
  db: Tx | PrismaClient,
  storage: ObjectStorage,
  tag: string,
): Promise<DiaryEntry[]> {
  const rows = await db.diaryEntry.findMany({
    where: { tags: { has: tag } },
    orderBy: [...newest],
    include,
  });
  return rows.map(toEntry(storage));
}

export function createDiaryService(prisma: PrismaClient, storage: ObjectStorage): DiaryService {
  const dto = toEntry(storage);
  const read = async (id: string) =>
    dto(await prisma.diaryEntry.findUniqueOrThrow({ where: { id }, include }));
  const jobExists = async (id: string) => {
    if ((await prisma.job.count({ where: { id } })) === 0) throw new NotFoundError('Job', id);
  };

  return {
    async list(jobId, kind) {
      await jobExists(jobId);
      const rows = await prisma.diaryEntry.findMany({
        where: { jobId, ...(kind === undefined ? {} : { kind }) },
        orderBy: [{ pinned: 'desc' }, ...newest],
        include,
      });
      return rows.map(dto);
    },

    async addNote(jobId, input) {
      await jobExists(jobId);
      return read(await addEntry(prisma, { jobId, kind: 'note', ...input }));
    },

    async addFile(jobId, { bytes, body, tags, attachmentTags }) {
      await jobExists(jobId);
      const sniffed = sniffUpload(bytes);
      if (sniffed === undefined) throw fieldError('file', 'Upload a PNG, JPEG, WebP or PDF');
      const pdf = sniffed === 'application/pdf';
      const stored = pdf ? { bytes, mime: sniffed } : await normaliseImage(bytes);
      const { key, bytes: size } = await storage.put(stored.bytes, stored.mime);
      const id = await addEntry(prisma, {
        jobId,
        kind: pdf ? 'file' : 'photo',
        body,
        tags,
        attachments: [{ key, mime: stored.mime, bytes: size, tags: attachmentTags }],
      });
      return read(id);
    },

    async pin(id, pinned) {
      const { count } = await prisma.diaryEntry.updateMany({ where: { id }, data: { pinned } });
      if (count === 0) throw new NotFoundError('Diary entry', id);
      return read(id);
    },

    async search({ q, kind, jobId }) {
      const text = q?.trim() ?? '';
      if (text === '') {
        const rows = await prisma.diaryEntry.findMany({
          where: {
            ...(kind === undefined ? {} : { kind }),
            ...(jobId === undefined ? {} : { jobId }),
          },
          orderBy: [...newest],
          take: LIMIT,
          include,
        });
        return rows.map(dto);
      }
      // A query without lexemes ("&&&") parses to an empty tsquery, which matches nothing.
      const hits = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM diary_entries, websearch_to_tsquery('english', ${text}) query
        WHERE tsv @@ query
          ${kind === undefined ? Prisma.empty : Prisma.sql`AND kind = ${kind}::diary_kind`}
          ${jobId === undefined ? Prisma.empty : Prisma.sql`AND job_id = ${jobId}::uuid`}
        ORDER BY ts_rank(tsv, query) DESC, created_at DESC, id DESC
        LIMIT ${LIMIT}`;
      const rows = await prisma.diaryEntry.findMany({
        where: { id: { in: hits.map((h) => h.id) } },
        include,
      });
      const byId = new Map(rows.map((r) => [r.id, dto(r)]));
      return hits.flatMap((h) => byId.get(h.id) ?? []);
    },
  };
}
