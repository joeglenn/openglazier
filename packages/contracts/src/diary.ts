import { z } from 'zod';

/** Zod mirror of docs/contracts/diary.md v1. Routes are relative to `/api`. */

const Id = z.uuid();
const Tags = z.array(z.string().trim().min(1).max(50)).max(20);

export const DiaryKindSchema = z.enum([
  'note',
  'photo',
  'file',
  'email',
  'sms',
  'system',
  'acceptance',
  'payment',
]);
export const AttachmentTagSchema = z.enum(['before', 'after', 'measurement', 'show_customer']);

export const AttachmentSchema = z.object({
  id: Id,
  mime: z.string(),
  bytes: z.int().nonnegative(),
  tags: z.array(AttachmentTagSchema),
  /** A signed `/api/files/:key` URL. */
  url: z.string(),
});
export const DiaryEntrySchema = z.object({
  id: Id,
  jobId: Id,
  jobNumber: z.string(),
  kind: DiaryKindSchema,
  body: z.string(),
  pinned: z.boolean(),
  tags: z.array(z.string()),
  createdAt: z.iso.datetime({ offset: true }),
  attachments: z.array(AttachmentSchema),
});

export const NoteInputSchema = z.object({
  body: z.string().trim().min(1, 'Required').max(10_000),
  pinned: z.boolean().default(false),
  tags: Tags.default([]),
});
export const PinSchema = z.object({ pinned: z.boolean() });
export const DiarySearchQuerySchema = z.object({
  q: z.string().max(200).optional(),
  kind: DiaryKindSchema.optional(),
  jobId: Id.optional(),
});

export type DiaryKind = z.infer<typeof DiaryKindSchema>;
export type AttachmentTag = z.infer<typeof AttachmentTagSchema>;
export type Attachment = z.infer<typeof AttachmentSchema>;
export type DiaryEntry = z.infer<typeof DiaryEntrySchema>;
export type NoteInput = z.infer<typeof NoteInputSchema>;
export type Pin = z.infer<typeof PinSchema>;
export type DiarySearchQuery = z.infer<typeof DiarySearchQuerySchema>;
