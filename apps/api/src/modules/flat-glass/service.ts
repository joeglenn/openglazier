import {
  DxfImportProfileDtoSchema,
  PanelLibraryItemDtoSchema,
  type DxfImportProfileDto,
  type DxfImportProfileInput,
  type PanelLibraryItemDto,
  type PanelLibraryItemInput,
} from '@openglazier/contracts';
import type { RuleSet } from '@openglazier/core/design-engine';
import { GENERIC_SHOWER_CATALOG, Piece } from '@openglazier/core/design-modules';
import type { UnitSystem } from '@openglazier/core/units';
import { DxfImportProfile } from '@openglazier/render';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import type { CpuPool } from '../../shared/cpu/cpu-pool.js';
import type { CpuTasks } from '../../shared/cpu/tasks.js';
import { ValidationError } from '../../shared/errors.js';
import type { ObjectStorage } from '../../shared/storage/object-storage.js';
import { resource, type Resource } from '../catalog/service.js';

export interface FlatGlassDeps {
  readonly prisma: PrismaClient;
  readonly cpu: CpuPool;
  readonly storage: ObjectStorage;
  /** The same rules and units a new design solves with, so the preview hash is the saved one. */
  readonly activeRules: () => Promise<RuleSet>;
  readonly units: () => Promise<UnitSystem>;
  /** Reading + nesting is up to 500² point-in-ring tests on arc-heavy outlines; default 5 s. */
  readonly timeoutMs?: number;
}

export type DxfPreviewView = CpuTasks['dxf.import']['out'] & {
  readonly source: { readonly fileKey: string; readonly fileName: string };
};

export interface FlatGlassService {
  profiles: Resource<DxfImportProfileInput, DxfImportProfileDto>;
  panels: Resource<PanelLibraryItemInput, PanelLibraryItemDto>;
  /** Reads (and, when clean, solves) a DXF; the file is stored first. Throws typed errors only. */
  preview(
    file: { readonly fileName: string; readonly bytes: Uint8Array },
    profileJson: string,
  ): Promise<DxfPreviewView>;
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

function parseJson(key: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError([
      { code: 'custom', path: [key], message: 'Not valid JSON', input: undefined },
    ]);
  }
}

export function createFlatGlassService(deps: FlatGlassDeps): FlatGlassService {
  const { prisma, cpu, storage, timeoutMs = 5_000 } = deps;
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

    async preview(file, profileJson) {
      const profile = parseUnder('profile', DxfImportProfile, parseJson('profile', profileJson));
      // shortcut: a file that then fails to read stays stored (once, by sha256); sweep keys no
      // design references if storage ever matters.
      const { key } = await storage.put(file.bytes, 'application/dxf');
      // The design input caps fileName at 255 characters.
      const source = { fileKey: key, fileName: file.fileName.slice(0, 255) || 'upload.dxf' };
      // The catalogue save-design.ts solves with, so the preview hash is the one a save stores.
      const ctx = {
        rules: await deps.activeRules(),
        catalog: GENERIC_SHOWER_CATALOG,
        units: await deps.units(),
      };
      const out = await cpu.run(
        'dxf.import',
        { bytes: file.bytes, profile, source: { kind: 'dxf', ...source }, ctx },
        { timeoutMs },
      );
      return { ...out, source };
    },
  };
}
