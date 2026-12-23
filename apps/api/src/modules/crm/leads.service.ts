import {
  LeadInputSchema,
  LeadSchema,
  type JobInput,
  type Lead,
  type LeadConvert,
  type LeadConvertResult,
  type LeadInput,
  type LeadStatus,
} from '@openglazier/contracts';
import type { Lead as LeadRow, Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Tx } from '../../shared/db/prisma.js';
import { ConflictError, fieldError, NotFoundError } from '../../shared/errors.js';
import { normaliseImage } from '../../shared/media/images.js';
import { sniffUpload } from '../../shared/media/sniff.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { addEntry } from '../diary/index.js';

/** sales' `createJob` (Task 9): numbers the job inside the caller's transaction. */
export type CreateJob = (
  tx: Tx,
  j: JobInput & { actorId: string | null },
) => Promise<{ id: string; number: string }>;

export type Enquiry = Omit<LeadInput, 'source'>;

export interface LeadService {
  /** Newest first. */
  list(status?: LeadStatus): Promise<Lead[]>;
  create(input: LeadInput, actorId: string | null): Promise<Lead>;
  /** A `web_form` lead; each photo must sniff as an image and is re-encoded (no EXIF). */
  enquire(input: Enquiry, photos: readonly Uint8Array[]): Promise<void>;
  /** One transaction: customer (+ site) unless given, job, photo diary entry, lead `converted`. */
  convert(id: string, body: LeadConvert, actorId: string | null): Promise<LeadConvertResult>;
  dismiss(id: string, version: number): Promise<Lead>;
}

/** `leads.payload`: the LeadInput fields without `source`, plus the photos' storage keys. */
const Payload = LeadInputSchema.omit({ source: true }).extend({
  photos: z.array(z.object({ key: z.string(), mime: z.string(), bytes: z.int() })).default([]),
});
const SIGNED_SECONDS = 3600;
const handled = () =>
  new ConflictError('This lead was changed on another device or is already handled; reload it.');

export function createLeadService(
  prisma: PrismaClient,
  storage: ObjectStorage,
  createJob: CreateJob,
): LeadService {
  const dto = (r: LeadRow): Lead => {
    const { photos, ...p } = Payload.parse(r.payload);
    return LeadSchema.parse({
      ...r,
      ...p,
      createdAt: r.createdAt.toISOString(),
      photos: photos.map((ph) => ({ url: storage.signedUrl(ph.key, SIGNED_SECONDS) })),
    });
  };
  const payload = (p: z.input<typeof Payload>) => p as Prisma.InputJsonObject;
  /** Moves a `new` lead on; 0 rows is a 404 when it is gone, else stale or already handled. */
  const settle = async (
    tx: Tx,
    id: string,
    version: number,
    data: Prisma.LeadUncheckedUpdateManyInput,
  ) => {
    const { count } = await tx.lead.updateMany({
      where: { id, version, status: 'new' },
      data: { ...data, version: { increment: 1 } },
    });
    if (count > 0) return;
    if ((await tx.lead.count({ where: { id } })) === 0) throw new NotFoundError('Lead', id);
    throw handled();
  };

  return {
    async list(status) {
      const rows = await prisma.lead.findMany({
        ...(status === undefined ? {} : { where: { status } }),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return rows.map(dto);
    },

    async create({ source, ...input }, actorId) {
      return dto(
        await prisma.lead.create({ data: { source, payload: payload(input), createdBy: actorId } }),
      );
    },

    async enquire(input, photos) {
      const stored = [];
      for (const bytes of photos) {
        const mime = sniffUpload(bytes);
        if (mime === undefined || mime === 'application/pdf') {
          throw fieldError('photo', 'Photos must be PNG, JPEG or WebP');
        }
        const img = await normaliseImage(bytes);
        stored.push({ ...(await storage.put(img.bytes, img.mime)), mime: img.mime });
      }
      await prisma.lead.create({
        data: { source: 'web_form', payload: payload({ ...input, photos: stored }) },
      });
    },

    async convert(id, { version, customerId, jobTitle }, actorId) {
      const lead = await prisma.lead.findUnique({ where: { id } });
      if (lead === null) throw new NotFoundError('Lead', id);
      if (lead.version !== version || lead.status !== 'new') throw handled();
      const p = Payload.parse(lead.payload);
      return prisma.$transaction(async (tx) => {
        let siteId: string | null = null;
        let cid = customerId;
        if (cid === undefined) {
          const c = await tx.customer.create({
            data: {
              name: p.name,
              type: 'residential',
              email: p.email,
              phoneE164: p.phone,
              createdBy: actorId,
            },
          });
          cid = c.id;
          if (p.address !== '') {
            siteId = (
              await tx.site.create({
                data: { customerId: cid, address: p.address, createdBy: actorId },
              })
            ).id;
          }
        }
        const job = await createJob(tx, {
          customerId: cid,
          siteId,
          title: jobTitle,
          location: null,
          actorId,
        });
        if (p.photos.length > 0) {
          await addEntry(tx, {
            jobId: job.id,
            kind: 'photo',
            body: 'Enquiry photos',
            attachments: p.photos,
          });
        }
        // Last, so a second convert waits on the row lock, then finds the lead converted and rolls back.
        await settle(tx, id, version, { status: 'converted', customerId: cid, jobId: job.id });
        return { customerId: cid, jobId: job.id };
      });
    },

    async dismiss(id, version) {
      await settle(prisma, id, version, { status: 'dismissed' });
      return dto(await prisma.lead.findUniqueOrThrow({ where: { id } }));
    },
  };
}
