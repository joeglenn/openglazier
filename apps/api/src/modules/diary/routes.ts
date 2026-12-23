import multipart from '@fastify/multipart';
import {
  AttachmentTagSchema,
  DiaryKindSchema,
  DiarySearchQuerySchema,
  NoteInputSchema,
  PinSchema,
  UPLOAD_MAX_BYTES,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { fieldError, ValidationError } from '../../shared/errors.js';
import type { DiaryService } from './service.js';

const params = z.object({ id: z.uuid() });
const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).max(20));
const FileFields = z.object({
  body: z.string().trim().max(10_000).default(''),
  tags: csv(z.string().max(50)),
  attachmentTags: csv(AttachmentTagSchema),
});

export async function diaryRoutes(
  app: FastifyInstance,
  { diary }: { diary: DiaryService },
): Promise<void> {
  // toBuffer() answers 413 past the cap.
  await app.register(multipart, { limits: { fileSize: UPLOAD_MAX_BYTES, files: 1, fields: 3 } });
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/api/jobs/:id/diary',
    { schema: { params, querystring: z.object({ kind: DiaryKindSchema.optional() }) } },
    (req) => diary.list(req.params.id, req.query.kind),
  );
  r.post('/api/jobs/:id/diary', { schema: { params, body: NoteInputSchema } }, async (req, reply) =>
    reply.code(201).send(await diary.addNote(req.params.id, req.body)),
  );
  r.post('/api/jobs/:id/diary/files', { schema: { params } }, async (req, reply) => {
    const fields: Record<string, string> = {};
    let bytes: Buffer | undefined;
    for await (const part of req.parts()) {
      if (part.type === 'file') bytes = await part.toBuffer();
      else if (typeof part.value === 'string') fields[part.fieldname] = part.value;
    }
    if (bytes === undefined || bytes.byteLength === 0) throw fieldError('file', 'Choose a file');
    const parsed = FileFields.safeParse(fields);
    if (!parsed.success) throw new ValidationError(parsed.error);
    return reply.code(201).send(await diary.addFile(req.params.id, { bytes, ...parsed.data }));
  });
  r.put('/api/diary/:id/pin', { schema: { params, body: PinSchema } }, (req) =>
    diary.pin(req.params.id, req.body.pinned),
  );
  r.get('/api/diary/search', { schema: { querystring: DiarySearchQuerySchema } }, (req) =>
    diary.search(req.query),
  );
}
