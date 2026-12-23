import { DxfImportProfileInputSchema, PanelLibraryItemInputSchema } from '@openglazier/contracts';
import type { FastifyInstance } from 'fastify';
import { crudRoutes } from '../catalog/routes.js';
import type { FlatGlassService } from './service.js';

/** docs/contracts/flat-glass.md v1. */
export function flatGlassRoutes(app: FastifyInstance, { flat }: { flat: FlatGlassService }): void {
  crudRoutes(app, '/api/dxf-import-profiles', DxfImportProfileInputSchema, flat.profiles);
  crudRoutes(app, '/api/panel-library', PanelLibraryItemInputSchema, flat.panels);
}
