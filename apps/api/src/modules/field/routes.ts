import { createHash } from 'node:crypto';
import multipart from '@fastify/multipart';
import {
  AttachmentTagSchema,
  ClockInSchema,
  ClockOutSchema,
  FIELD_KEY_TTL_DAYS,
  FieldMeasuresWriteSchema,
  FieldNoteSchema,
  FieldSettingsSchema,
  FieldVisitsQuerySchema,
  IDEMPOTENCY_HEADER,
  PairSchema,
  UPLOAD_MAX_BYTES,
  VisitDoneSchema,
  VisitTaskOutcomeSchema,
} from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../../config.js';
import type { Tx } from '../../shared/db/prisma.js';
import { ValidationError, fieldError } from '../../shared/errors.js';
import {
  CSRF_COOKIE,
  FIELD_COOKIE,
  SESSION_COOKIE,
  clientOf,
  keyScope,
  readCookie,
  requirePrincipal,
  type Principal,
} from '../../shared/http/auth-hook.js';
import { idempotent } from '../../shared/http/idempotency.js';
import { normaliseImage } from '../../shared/media/images.js';
import { sniffUpload } from '../../shared/media/sniff.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import type { SessionStore } from '../account/sessions.js';
import { originOf } from '../sales/index.js';
import { DEVICE_COOKIE_MAX_AGE, type DeviceService } from './devices.js';
import { readFieldSettings, type FieldService, type StoredFile } from './service.js';

const params = z.object({ id: z.uuid() });
// The login route's limit for a public credential route (field.md, pairing).
const pairLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };
// Per principal, so a phone draining a long queue never hits it.
const writeLimit = {
  rateLimit: {
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (req: FastifyRequest) => (req.principal ? keyScope(req.principal) : req.ip),
  },
};
const SIGNATURE_MAX_BYTES = 256 * 1024;
const PhotoFields = z.object({
  body: z.string().trim().max(10_000).default(''),
  attachmentTags: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(AttachmentTagSchema).max(4)),
});

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** docs/contracts/field.md v1: the field app's routes under /api/field/, and the owner's. */
export async function fieldRoutes(
  app: FastifyInstance,
  deps: {
    devices: DeviceService;
    field: FieldService;
    sessions: SessionStore;
    prisma: PrismaClient;
    storage: ObjectStorage;
    config: Config;
    clock: () => Date;
  },
): Promise<void> {
  const { devices, field, sessions, prisma, storage, config, clock } = deps;
  // toBuffer() answers 413 past the cap.
  await app.register(multipart, { limits: { fileSize: UPLOAD_MAX_BYTES, files: 1, fields: 2 } });
  const r = app.withTypeProvider<ZodTypeProvider>();

  /** Exactly once: the effect and its stored answer commit together; a resend replays it. */
  async function once<T>(
    req: FastifyRequest,
    reply: FastifyReply,
    request: unknown,
    status: number,
    run: (tx: Tx, p: Principal) => Promise<T>,
  ) {
    const p = requirePrincipal(req);
    const key = req.headers[IDEMPOTENCY_HEADER];
    const answer = await idempotent(
      prisma,
      {
        scope: keyScope(p),
        key: typeof key === 'string' ? key : undefined,
        request: { route: req.routeOptions.url, params: req.params, body: request },
        now: clock(),
        ttlDays: FIELD_KEY_TTL_DAYS,
      },
      async (tx) => ({ status, body: await run(tx, p) }),
    );
    if (answer.replayed) void reply.header('idempotency-replayed', 'true');
    return reply.code(answer.status).send(answer.body);
  }

  /** Re-encoded (no EXIF, so no GPS) and stored content-addressed: a resend is the same file. */
  async function store(bytes: Uint8Array): Promise<StoredFile> {
    const image = await normaliseImage(bytes);
    const { key, bytes: size } = await storage.put(image.bytes, image.mime);
    return { key, mime: image.mime, bytes: size };
  }

  // ── the owner's routes (outside /api/field/, so a device is 401 there)
  r.get('/api/settings/field', () => readFieldSettings(prisma));
  r.put('/api/settings/field', { schema: { body: FieldSettingsSchema } }, async (req) => {
    const row = await prisma.instanceSettings.findFirstOrThrow({ select: { id: true } });
    await prisma.instanceSettings.update({ where: { id: row.id }, data: { field: req.body } });
    return readFieldSettings(prisma);
  });
  r.post('/api/crew-members/:id/devices', { schema: { params } }, async (req, reply) =>
    reply.code(201).send(await devices.pairingLink(req.params.id, originOf(req, config))),
  );
  r.get('/api/crew-members/:id/devices', { schema: { params } }, (req) =>
    devices.list(req.params.id),
  );
  r.delete('/api/field-devices/:id', { schema: { params } }, async (req, reply) => {
    await devices.revoke(req.params.id);
    return reply.code(204).send();
  });

  r.post(
    '/api/field/pair',
    { config: pairLimit, schema: { body: PairSchema } },
    async (req, reply) => {
      const client = clientOf(req, config);
      const { token, csrf, crewMemberName } = await devices.pair(req.body.token, client);
      const tail = `Max-Age=${String(DEVICE_COOKIE_MAX_AGE)}${client.https ? '; Secure' : ''}`;
      // The owner's own browser keeps his CSRF cookie: his session wins on field routes anyway.
      const session = readCookie(req, SESSION_COOKIE);
      const owner = session !== undefined && (await sessions.read(session, clock())) !== null;
      reply.header('set-cookie', [
        `${FIELD_COOKIE}=${token}; HttpOnly; Path=/api/field; SameSite=Strict; ${tail}`,
        ...(owner ? [] : [`${CSRF_COOKIE}=${csrf}; Path=/; SameSite=Lax; ${tail}`]),
      ]);
      return { crewMemberName };
    },
  );

  r.get('/api/field/me', (req) => field.me(requirePrincipal(req)));
  r.get('/api/field/visits', { schema: { querystring: FieldVisitsQuerySchema } }, (req) =>
    field.visits(requirePrincipal(req), req.query.date),
  );
  r.get('/api/field/visits/:id', { schema: { params } }, (req) =>
    field.visit(requirePrincipal(req), req.params.id),
  );

  r.post(
    '/api/field/visits/:id/notes',
    { config: writeLimit, schema: { params, body: FieldNoteSchema } },
    (req, reply) =>
      once(req, reply, req.body, 201, (tx, p) => field.note(tx, p, req.params.id, req.body.body)),
  );

  r.post(
    '/api/field/visits/:id/photos',
    { config: writeLimit, schema: { params } },
    async (req, reply) => {
      const fields: Record<string, string> = {};
      let bytes: Buffer | undefined;
      for await (const part of req.parts()) {
        if (part.type === 'file') bytes = await part.toBuffer();
        else if (typeof part.value === 'string') fields[part.fieldname] = part.value;
      }
      const mime = bytes === undefined ? undefined : sniffUpload(bytes);
      if (bytes === undefined || mime === undefined || mime === 'application/pdf') {
        throw fieldError('file', 'Upload a PNG, JPEG or WebP photo');
      }
      const parsed = PhotoFields.safeParse(fields);
      if (!parsed.success) throw new ValidationError(parsed.error);
      const file = await store(bytes);
      return once(req, reply, { file: sha256(bytes), ...parsed.data }, 201, (tx, p) =>
        field.photo(tx, p, req.params.id, { file, ...parsed.data }),
      );
    },
  );

  r.post(
    '/api/field/visits/:id/clock-in',
    { config: writeLimit, schema: { params, body: ClockInSchema } },
    (req, reply) =>
      once(req, reply, req.body, 201, (tx, p) => field.clockIn(tx, p, req.params.id, req.body)),
  );

  r.post(
    '/api/field/time-logs/:id/clock-out',
    { config: writeLimit, schema: { params, body: ClockOutSchema } },
    (req, reply) =>
      once(req, reply, req.body, 200, (tx, p) => field.clockOut(tx, p, req.params.id, req.body)),
  );

  r.put(
    '/api/field/visit-tasks/:id/outcome',
    { config: writeLimit, schema: { params, body: VisitTaskOutcomeSchema } },
    (req, reply) =>
      once(req, reply, req.body, 200, (tx, p) => field.outcome(tx, p, req.params.id, req.body)),
  );

  // shortcut: idempotent() here only checks the key and catches reuse; the effect runs in the
  // design's own transaction (a CpuPool solve), so a lost answer is covered by idempotency by state
  // (same values → 200). Move the solve into the key's transaction if that ever proves too weak.
  r.put(
    '/api/field/designs/:id/measures',
    { config: writeLimit, schema: { params, body: FieldMeasuresWriteSchema } },
    (req, reply) =>
      once(req, reply, req.body, 200, (tx, p) => field.measures(tx, p, req.params.id, req.body)),
  );

  r.post(
    '/api/field/visits/:id/done',
    { config: writeLimit, schema: { params, body: VisitDoneSchema } },
    async (req, reply) => {
      const png = req.body.signaturePng;
      const bytes = png === null ? null : Buffer.from(png, 'base64');
      const tooBig = bytes !== null && bytes.byteLength > SIGNATURE_MAX_BYTES;
      if (bytes !== null && (tooBig || sniffUpload(bytes) !== 'image/png')) {
        throw fieldError('signaturePng', 'The signature must be a PNG of at most 256 KB');
      }
      const signature = bytes === null ? null : await store(bytes);
      const { ip } = clientOf(req, config);
      return once(req, reply, req.body, 200, (tx, p) =>
        field.done(tx, p, req.params.id, req.body, signature, ip),
      );
    },
  );
}
