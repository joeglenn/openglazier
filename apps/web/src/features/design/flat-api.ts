import {
  DxfImportProfileDtoSchema,
  DxfPreviewSchema,
  PanelLibraryItemDtoSchema,
  type DxfImportProfileInput,
  type PanelLibraryItemInput,
} from '@openglazier/contracts';
import type { DxfImportProfile } from '@openglazier/render';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/flat-glass.md v1, as the flat-glass designer and the DXF import page use it. */
export const flatApi = {
  profiles: () => apiFetch('/dxf-import-profiles', { schema: z.array(DxfImportProfileDtoSchema) }),
  saveProfile: (i: DxfImportProfileInput, id?: string, version?: number) =>
    id === undefined
      ? apiFetch('/dxf-import-profiles', {
          method: 'POST',
          body: i,
          schema: DxfImportProfileDtoSchema,
        })
      : apiFetch(`/dxf-import-profiles/${id}`, {
          method: 'PUT',
          body: { ...i, version },
          schema: DxfImportProfileDtoSchema,
        }),
  preview: (file: File, profile: DxfImportProfile) => {
    const body = new FormData();
    body.set('profile', JSON.stringify(profile));
    body.set('file', file);
    return apiFetch('/dxf-imports/preview', { method: 'POST', body, schema: DxfPreviewSchema });
  },
  library: () => apiFetch('/panel-library', { schema: z.array(PanelLibraryItemDtoSchema) }),
  saveToLibrary: (i: PanelLibraryItemInput) =>
    apiFetch('/panel-library', { method: 'POST', body: i, schema: PanelLibraryItemDtoSchema }),
};

export const profilesQuery = queryOptions({
  queryKey: ['dxf-import-profiles'],
  queryFn: flatApi.profiles,
});
export const libraryQuery = queryOptions({ queryKey: ['panel-library'], queryFn: flatApi.library });
