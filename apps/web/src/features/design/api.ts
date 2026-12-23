import {
  DesignListSchema,
  DesignSchema,
  type DesignCreate,
  type DesignUpdate,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import { NetworkError, apiFetch, toApiError } from '../../api/client.js';

/** docs/contracts/design.md v1.1, as the designers use it. */
export const designApi = {
  create: (body: DesignCreate) =>
    apiFetch('/designs', { method: 'POST', body, schema: DesignSchema }),
  update: (id: string, body: DesignUpdate) =>
    apiFetch(`/designs/${id}`, { method: 'PUT', body, schema: DesignSchema }),
  get: (id: string) => apiFetch(`/designs/${id}`, { schema: DesignSchema }),
  list: () => apiFetch('/designs', { schema: DesignListSchema }),
  /** The owner's saved templates (v1.5). */
  templates: () => apiFetch('/designs?templates=true', { schema: DesignListSchema }),
};

export const designsQuery = queryOptions({ queryKey: ['designs'], queryFn: designApi.list });
export const designTemplatesQuery = queryOptions({
  queryKey: ['designs', 'templates'],
  queryFn: designApi.templates,
});
export const designQuery = (id: string) =>
  queryOptions({ queryKey: ['designs', id], queryFn: () => designApi.get(id) });

/** The stored design's install sheet; the api prints it with the job the design is on. */
export const installSheetUrl = (id: string) => `/api/designs/${id}/install-sheet.pdf`;

/** Saves the stored design's DXF (every panel, finished size) through the browser's download. */
export async function downloadDxf(id: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/designs/${id}/drawing.dxf`, { credentials: 'include' });
  } catch (err) {
    throw new NetworkError({ cause: err });
  }
  if (!res.ok) throw await toApiError(res);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: `design-${id}.dxf` });
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url); // after the browser has started the download
  }, 1000);
}
