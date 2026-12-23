import type { DesignModuleId } from '@openglazier/contracts';
import type { DesignResult, RuleSet } from '@openglazier/core/design-engine';
import type { Design as Row, Prisma, PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../../shared/errors.js';
import { staleDesign, type Design, type DesignRepo, type DesignWrite } from '../domain/design.js';

// Our own rows: the columns were written from these types.
const toDesign = (r: Row): Design => ({
  id: r.id,
  version: r.version,
  moduleVersion: r.moduleVersion,
  resultHash: r.resultHash,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  moduleId: r.moduleId as DesignModuleId,
  rules: r.rules as RuleSet,
  input: r.input as Design['input'],
  result: r.result as unknown as DesignResult,
});

const json = (v: unknown) => v as Prisma.InputJsonObject;
const columns = (d: DesignWrite) => ({
  moduleVersion: d.moduleVersion,
  input: json(d.input),
  result: json(d.result),
  resultHash: d.resultHash,
});

async function addRevision(tx: Prisma.TransactionClient, r: Row, actorId: string) {
  await tx.designRevision.create({
    data: {
      designId: r.id,
      version: r.version,
      moduleVersion: r.moduleVersion,
      input: json(r.input),
      resultHash: r.resultHash,
      createdBy: actorId,
    },
  });
}

export function createDesignRepo(prisma: PrismaClient): DesignRepo {
  return {
    async find(id) {
      const r = await prisma.design.findUnique({ where: { id } });
      return r && toDesign(r);
    },

    // shortcut: no paging; one shop has hundreds of designs, page when the list gets slow.
    async list() {
      const rows = await prisma.design.findMany({
        select: {
          id: true,
          version: true,
          moduleId: true,
          moduleVersion: true,
          resultHash: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((r) => ({ ...r, moduleId: r.moduleId as DesignModuleId }));
    },

    create(d, actorId) {
      return prisma.$transaction(async (tx) => {
        const r = await tx.design.create({
          data: { ...columns(d), moduleId: d.moduleId, rules: json(d.rules), createdBy: actorId },
        });
        await addRevision(tx, r, actorId);
        return toDesign(r);
      });
    },

    update(id, expectedVersion, d, actorId) {
      return prisma.$transaction(async (tx) => {
        // The version guard sits in the WHERE, so two racing writes cannot both win.
        const { count } = await tx.design.updateMany({
          where: { id, version: expectedVersion },
          data: { ...columns(d), version: { increment: 1 } },
        });
        if (count === 0) {
          const exists = await tx.design.count({ where: { id } });
          throw exists ? staleDesign(id) : new NotFoundError('Design', id);
        }
        const r = await tx.design.findUniqueOrThrow({ where: { id } });
        await addRevision(tx, r, actorId);
        return toDesign(r);
      });
    },
  };
}
