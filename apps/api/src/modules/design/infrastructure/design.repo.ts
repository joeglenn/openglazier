import type { DesignModuleId } from '@openglazier/contracts';
import type { DesignResult, RuleSet } from '@openglazier/core/design-engine';
import { upgradeRules } from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import type { CatalogueSnapshot, PriceBook, PriceBookLine } from '@openglazier/pricing';
import type { Design as Row, Prisma, PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../../shared/errors.js';
import { staleDesign, type Design, type DesignRepo, type DesignWrite } from '../domain/design.js';

interface Stored {
  source: CatalogueSnapshot['source'];
  books: (Omit<PriceBook, 'lines'> & {
    lines: (Omit<PriceBookLine, 'cost'> & { cost: unknown })[];
  })[];
}

// Our own rows: the columns were written from these types; Money is stored as `{ cents }`.
const toCatalog = (v: Prisma.JsonValue): CatalogueSnapshot | null => {
  if (v === null) return null;
  const c = v as unknown as Stored;
  return {
    source: c.source,
    books: c.books.map((b) => ({
      ...b,
      lines: b.lines.map((l) => ({ ...l, cost: Money.fromJSON(l.cost) })),
    })),
  };
};

const toDesign = (r: Row): Design => ({
  id: r.id,
  version: r.version,
  name: r.name,
  moduleVersion: r.moduleVersion,
  resultHash: r.resultHash,
  isTemplate: r.isTemplate,
  installNotes: r.installNotes,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  moduleId: r.moduleId as DesignModuleId,
  // A snapshot older than a rule takes that rule's value at its own version.
  rules: upgradeRules(r.rules as RuleSet),
  catalog: toCatalog(r.catalog),
  input: r.input as Design['input'],
  result: r.result as unknown as DesignResult,
});

const json = (v: unknown) => v as Prisma.InputJsonObject;
const columns = (d: DesignWrite) => ({
  moduleVersion: d.moduleVersion,
  input: json(d.input),
  result: json(d.result),
  resultHash: d.resultHash,
  ...(d.name === undefined ? {} : { name: d.name }),
  ...(d.installNotes === undefined ? {} : { installNotes: d.installNotes }),
});

async function addRevision(tx: Prisma.TransactionClient, r: Row, actorId: string | null) {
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

    // shortcut: no paging, and every row brings its result to be priced; one shop has hundreds of
    // designs, page (and store the sell price) when the list gets slow.
    async list(templates) {
      const rows = await prisma.design.findMany({
        where: { isTemplate: templates },
        select: {
          id: true,
          version: true,
          name: true,
          moduleId: true,
          moduleVersion: true,
          isTemplate: true,
          resultHash: true,
          updatedAt: true,
          result: true,
          catalog: true,
        },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map((r) => ({
        ...r,
        moduleId: r.moduleId as DesignModuleId,
        result: r.result as unknown as DesignResult,
        catalog: toCatalog(r.catalog),
      }));
    },

    create(d, actorId) {
      return prisma.$transaction(async (tx) => {
        const r = await tx.design.create({
          data: {
            ...columns(d),
            moduleId: d.moduleId,
            name: d.name,
            isTemplate: d.isTemplate,
            rules: json(d.rules),
            // Money.toJSON writes `{ cents: "…" }`.
            ...(d.catalog && {
              catalog: JSON.parse(JSON.stringify(d.catalog)) as Prisma.InputJsonObject,
            }),
            createdBy: actorId,
          },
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
