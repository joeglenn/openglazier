import type { AttachmentTag, DiaryKind } from '@openglazier/contracts';
import type { Tx } from '../../shared/db/prisma.js';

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
