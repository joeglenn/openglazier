import {
  DxfImportProfileDtoSchema,
  PanelLibraryItemDtoSchema,
  type DxfImportProfileDto,
  type DxfImportProfileInput,
  type PanelLibraryItemDto,
  type PanelLibraryItemInput,
} from '@openglazier/contracts';
import { Piece } from '@openglazier/core/design-modules';
import { DxfImportProfile } from '@openglazier/render';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import { ValidationError } from '../../shared/errors.js';
import { resource, type Resource } from '../catalog/service.js';

export interface FlatGlassService {
  profiles: Resource<DxfImportProfileInput, DxfImportProfileDto>;
  panels: Resource<PanelLibraryItemInput, PanelLibraryItemDto>;
}

/** `schema.parse(value)`, with every issue's path under `key` (a 400 the form can point at). */
function parseUnder<S extends z.ZodType>(key: string, schema: S, value: unknown) {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new ValidationError(r.error.issues.map((i) => ({ ...i, path: [key, ...i.path] })));
  }
  return r.data;
}

const json = (v: unknown) => v as Prisma.InputJsonValue;
const bump = { version: { increment: 1 } } as const;
const byName = { orderBy: { name: 'asc' } } as const;

export function createFlatGlassService(prisma: PrismaClient): FlatGlassService {
  const profile = (d: DxfImportProfileInput) => ({
    name: d.name,
    profile: json(parseUnder('profile', DxfImportProfile, d.profile)),
  });
  const panel = (d: PanelLibraryItemInput) => ({
    name: d.name,
    piece: json(parseUnder('piece', Piece, d.piece)),
  });
  return {
    profiles: resource('DXF import profile', (r) => DxfImportProfileDtoSchema.parse(r), {
      list: () => prisma.dxfImportProfile.findMany(byName),
      find: (id) => prisma.dxfImportProfile.findUnique({ where: { id } }),
      create: (d) => prisma.dxfImportProfile.create({ data: profile(d) }),
      update: (id, version, d) =>
        prisma.dxfImportProfile.updateMany({
          where: { id, version },
          data: { ...profile(d), ...bump },
        }),
      remove: (id) => prisma.dxfImportProfile.deleteMany({ where: { id } }),
    }),
    panels: resource('Library panel', (r) => PanelLibraryItemDtoSchema.parse(r), {
      list: () => prisma.panelLibraryItem.findMany(byName),
      find: (id) => prisma.panelLibraryItem.findUnique({ where: { id } }),
      create: (d) => prisma.panelLibraryItem.create({ data: panel(d) }),
      update: (id, version, d) =>
        prisma.panelLibraryItem.updateMany({
          where: { id, version },
          data: { ...panel(d), ...bump },
        }),
      remove: (id) => prisma.panelLibraryItem.deleteMany({ where: { id } }),
    }),
  };
}
