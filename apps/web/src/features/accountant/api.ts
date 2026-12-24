import {
  AccountantExportSchema,
  type AccountantFile,
  type AccountantQuery,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/accountant.md v1. No dates: the api answers the previous quarter in company time. */
export const accountantQuery = (q: AccountantQuery) =>
  queryOptions({
    queryKey: ['accountant-export', q.from ?? null, q.to ?? null],
    queryFn: () => {
      // One date alone goes too, so the api's 400 (not a silent default) answers it.
      const p = new URLSearchParams();
      if (q.from !== undefined) p.set('from', q.from);
      if (q.to !== undefined) p.set('to', q.to);
      return apiFetch(`/accountant-export?${p.toString()}`, { schema: AccountantExportSchema });
    },
  });

/** Plain links: the browser downloads the files itself (same origin, so the session cookie goes along). */
export const csvUrl = (file: AccountantFile, from: string, to: string) =>
  `/api/accountant-export/${file}?from=${from}&to=${to}`;
export const pdfUrl = (from: string, to: string) =>
  `/api/accountant-export.pdf?from=${from}&to=${to}`;
