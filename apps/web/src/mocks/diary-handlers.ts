import {
  AttachmentTagSchema,
  DiaryKindSchema,
  NoteInputSchema,
  PinSchema,
  UPLOAD_MAX_BYTES,
  type DiaryEntry,
} from '@openglazier/contracts';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem } from './catalog-handlers.js';
import { created, dataUrl, isImage, notFound, now, parseBody, withWork } from './crm-handlers.js';
import type { WorkDb } from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/diary.md v1. Mock-only: search matches word stems by prefix
 * (`temper` finds "Tempered"), not Postgres full text; files are kept as data: URLs.
 */

const view = (db: WorkDb, e: WorkDb['diary'][number]): DiaryEntry => ({
  ...e,
  jobNumber: db.jobs.find((j) => j.id === e.jobId)?.number ?? '',
});
const newestFirst = (a: { createdAt: string }, b: { createdAt: string }) =>
  b.createdAt.localeCompare(a.createdAt);
const list = (s: string | null) =>
  (s ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
const stem = (w: string) => w.toLowerCase().replace(/(ing|ed|es|s)$/, '');

export const diaryHandlers: HttpHandler[] = [
  http.get(
    '/api/jobs/:id/diary',
    withWork(({ db, request, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const kind = new URL(request.url).searchParams.get('kind');
      const rows = db.diary
        .filter((e) => e.jobId === id && (kind === null || e.kind === kind))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || newestFirst(a, b));
      return HttpResponse.json(rows.map((e) => view(db, e)));
    }),
  ),
  http.post(
    '/api/jobs/:id/diary',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, NoteInputSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const e = {
        ...b.data,
        id: crypto.randomUUID(),
        jobId: id,
        kind: 'note' as const,
        createdAt: now(),
        attachments: [],
      };
      db.diary.push(e);
      return created(view(db, e));
    }),
  ),
  http.post(
    '/api/jobs/:id/diary/files',
    withWork(async ({ db, request, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const form = await request.formData();
      const file = form.get('file');
      const bad = (message: string) =>
        problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
          { path: 'file', message, code: 'custom' },
        ]);
      if (!(file instanceof File)) return bad('Choose a file');
      if (file.size > UPLOAD_MAX_BYTES)
        return problem(413, 'REQUEST_REJECTED', 'The request was rejected: Content Too Large.');
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const pdf = String.fromCharCode(...head.subarray(0, 5)) === '%PDF-';
      if (!pdf && !isImage(head)) return bad('PNG, JPEG, WebP or PDF only');
      const tags = AttachmentTagSchema.array().safeParse(
        list(form.get('attachmentTags') as string),
      );
      if (!tags.success)
        return problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
          { path: 'attachmentTags', message: 'Unknown attachment tag', code: 'custom' },
        ]);
      const e = {
        id: crypto.randomUUID(),
        jobId: id,
        kind: pdf ? ('file' as const) : ('photo' as const),
        body: typeof form.get('body') === 'string' ? (form.get('body') as string) : '',
        pinned: false,
        tags: list(form.get('tags') as string),
        createdAt: now(),
        attachments: [
          {
            id: crypto.randomUUID(),
            mime: pdf ? 'application/pdf' : file.type || 'image/jpeg',
            bytes: file.size,
            tags: tags.data,
            url: await dataUrl(file),
          },
        ],
      };
      db.diary.push(e);
      return created(view(db, e));
    }),
  ),
  http.put(
    '/api/diary/:id/pin',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, PinSchema);
      if (!b.ok) return b.res;
      const e = db.diary.find((x) => x.id === id);
      if (!e) return notFound('Diary entry');
      e.pinned = b.data.pinned;
      return HttpResponse.json(view(db, e));
    }),
  ),
  http.get(
    '/api/diary/search',
    withWork(({ db, request }) => {
      const p = new URL(request.url).searchParams;
      const words = (p.get('q') ?? '')
        .split(/\s+/)
        .filter((w) => w !== '')
        .map(stem);
      const kind = DiaryKindSchema.safeParse(p.get('kind'));
      const jobId = p.get('jobId');
      const rows = db.diary
        .filter((e) => !kind.success || e.kind === kind.data)
        .filter((e) => jobId === null || e.jobId === jobId)
        .filter((e) => {
          const body = e.body.toLowerCase().split(/\W+/);
          return words.every((w) => body.some((b) => b.startsWith(w)));
        })
        .sort(newestFirst)
        .slice(0, 50);
      return HttpResponse.json(rows.map((e) => view(db, e)));
    }),
  ),
];
