import {
  PortalQuoteSchema,
  type PortalAcceptSchema,
  type PortalDeclineSchema,
  type PortalQuestionSchema,
} from '@openglazier/contracts';
import type { z } from 'zod';
import { apiFetch } from '../../api/client.js';

/** The public portal routes of docs/contracts/sales.md v1; the token is the link's secret. */
const at = (token: string) => `/portal/${encodeURIComponent(token)}`;

export const portalApi = {
  get: (token: string) => apiFetch(at(token), { schema: PortalQuoteSchema }),
  accept: (token: string, body: z.input<typeof PortalAcceptSchema>) =>
    apiFetch(`${at(token)}/accept`, { method: 'POST', body, schema: PortalQuoteSchema }),
  decline: (token: string, body: z.input<typeof PortalDeclineSchema>) =>
    apiFetch(`${at(token)}/decline`, { method: 'POST', body, schema: PortalQuoteSchema }),
  question: (token: string, body: z.input<typeof PortalQuestionSchema>) =>
    apiFetch(`${at(token)}/question`, { method: 'POST', body }),
  pdfUrl: (token: string) => `/api${at(token)}/pdf`,
};
