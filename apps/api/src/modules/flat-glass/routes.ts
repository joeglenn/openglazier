import multipart from '@fastify/multipart';
import {
  DXF_MAX_BYTES,
  DxfImportProfileInputSchema,
  PanelLibraryItemInputSchema,
} from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import { readForm } from '../catalog/import.routes.js';
import { crudRoutes } from '../catalog/routes.js';
import type { FlatGlassService } from './service.js';

/** docs/contracts/flat-glass.md v1. Reading and solving a DXF run in the CpuPool, never here. */
export async function flatGlassRoutes(
  app: FastifyInstance,
  { flat }: { flat: FlatGlassService },
): Promise<void> {
  crudRoutes(app, '/api/dxf-import-profiles', DxfImportProfileInputSchema, flat.profiles);
  crudRoutes(app, '/api/panel-library', PanelLibraryItemInputSchema, flat.panels);

  // toBuffer() answers 413 past the cap, before the file reaches the CpuPool.
  await app.register(multipart, { limits: { fileSize: DXF_MAX_BYTES, files: 1, fields: 2 } });
  app.post('/api/dxf-imports/preview', async (req) => {
    const form = await readForm(req);
    return flat.preview(form.file(), form.need('profile'));
  });
}
