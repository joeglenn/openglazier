import { DesignSchema, type DesignCreate, type DesignUpdate } from '@openglazier/contracts';
import { ApiError, NetworkError, apiFetch } from '../../api/client.js';

/** docs/contracts/design.md v1, as the designers use it. */
export const designApi = {
  create: (body: DesignCreate) =>
    apiFetch('/designs', { method: 'POST', body, schema: DesignSchema }),
  update: (id: string, body: DesignUpdate) =>
    apiFetch(`/designs/${id}`, { method: 'PUT', body, schema: DesignSchema }),
  get: (id: string) => apiFetch(`/designs/${id}`, { schema: DesignSchema }),
};

/** Saves the stored design's DXF (every panel, finished size) through the browser's download. */
export async function downloadDxf(id: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/designs/${id}/drawing.dxf`, { credentials: 'include' });
  } catch (err) {
    throw new NetworkError({ cause: err });
  }
  if (!res.ok) {
    throw new ApiError(
      {
        status: res.status,
        code: `HTTP_${String(res.status)}`,
        title: 'Download failed',
        detail: `The DXF download failed (${String(res.status)}).`,
        errors: [],
        traceId: '',
      },
      undefined,
    );
  }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: `design-${id}.dxf` });
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url); // after the browser has started the download
  }, 1000);
}
