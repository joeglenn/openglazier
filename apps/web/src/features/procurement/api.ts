import {
  HardwareItemSchema,
  IDEMPOTENCY_HEADER,
  JobCostingSchema,
  PoSendResultSchema,
  PurchaseOrderSchema,
  PurchaseOrderSummarySchema,
  ReworkListSchema,
  ReworkSchema,
  type PoLineWriteSchema,
  type PoReceive,
  type PoStatus,
  type PurchaseOrderCreateSchema,
  type PurchaseOrderUpdate,
  type ReworkFault,
  type ReworkInput,
  type SelfCheckWrite,
  type StockUse,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/procurement.md v1, as the SPA uses it. Every write carries the PO's `version`. */
export type PoLineBody = z.input<typeof PoLineWriteSchema>;
export interface PoFilter {
  status?: PoStatus | null;
  supplierId?: string | null;
  jobId?: string | null;
  overdue?: boolean;
}

export const purchaseOrdersQuery = (filter: PoFilter = {}) =>
  queryOptions({
    queryKey: ['purchase-orders', 'list', filter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (filter.status) p.set('status', filter.status);
      if (filter.supplierId) p.set('supplierId', filter.supplierId);
      if (filter.jobId) p.set('jobId', filter.jobId);
      if (filter.overdue) p.set('overdue', 'true');
      return apiFetch(`/purchase-orders?${p.toString()}`, {
        schema: PurchaseOrderSummarySchema.array(),
      });
    },
  });
export const purchaseOrderQuery = (id: string) =>
  queryOptions({
    queryKey: ['purchase-orders', id],
    queryFn: () => apiFetch(`/purchase-orders/${id}`, { schema: PurchaseOrderSchema }),
  });
export const reworksQuery = (fault?: ReworkFault) =>
  queryOptions({
    queryKey: ['reworks', fault],
    queryFn: () =>
      apiFetch(`/reworks${fault ? `?fault=${fault}` : ''}`, { schema: ReworkListSchema }),
  });
export const jobCostingQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['jobs', jobId, 'costing'],
    queryFn: () => apiFetch(`/jobs/${jobId}/costing`, { schema: JobCostingSchema }),
  });

const po = (method: 'POST' | 'PUT', path: string, body?: unknown) =>
  apiFetch(path, { method, body, schema: PurchaseOrderSchema });

export const procurementApi = {
  get: (id: string) => apiFetch(`/purchase-orders/${id}`, { schema: PurchaseOrderSchema }),
  createFromJob: (jobId: string, body: z.input<typeof PurchaseOrderCreateSchema>) =>
    po('POST', `/jobs/${jobId}/purchase-orders`, body),
  create: (supplierId: string) => po('POST', '/purchase-orders', { supplierId }),
  update: (id: string, body: PurchaseOrderUpdate) => po('PUT', `/purchase-orders/${id}`, body),
  addLine: (id: string, body: PoLineBody) => po('POST', `/purchase-orders/${id}/lines`, body),
  updateLine: (lineId: string, body: PoLineBody) => po('PUT', `/po-lines/${lineId}`, body),
  removeLine: (lineId: string, version: number) =>
    apiFetch(`/po-lines/${lineId}?version=${String(version)}`, {
      method: 'DELETE',
      schema: PurchaseOrderSchema,
    }),
  refreshLine: (lineId: string, version: number) =>
    po('POST', `/po-lines/${lineId}/refresh`, { version }),
  setSelfCheck: (id: string, body: SelfCheckWrite) =>
    po('PUT', `/purchase-orders/${id}/self-check`, body),
  send: (id: string, version: number) =>
    apiFetch(`/purchase-orders/${id}/send`, {
      method: 'POST',
      body: { version },
      schema: PoSendResultSchema,
    }),
  acknowledge: (id: string, version: number) =>
    po('POST', `/purchase-orders/${id}/acknowledge`, { version }),
  receive: (id: string, body: PoReceive) => po('POST', `/purchase-orders/${id}/receive`, body),
  cancel: (id: string, version: number) => po('POST', `/purchase-orders/${id}/cancel`, { version }),
  rework: (lineId: string, body: ReworkInput) =>
    apiFetch(`/po-lines/${lineId}/rework`, { method: 'POST', body, schema: ReworkSchema }),
  /** One key per submit, kept until it settles, so a double click or a resend replays. */
  stockUse: (jobId: string, body: StockUse, key: string) =>
    apiFetch(`/jobs/${jobId}/stock-uses`, {
      method: 'POST',
      body,
      headers: { [IDEMPOTENCY_HEADER]: key },
      schema: HardwareItemSchema,
    }),
  pdfUrl: (id: string) => `/api/purchase-orders/${id}/pdf`,
  dxfUrl: (id: string) => `/api/purchase-orders/${id}/dxf`,
};
