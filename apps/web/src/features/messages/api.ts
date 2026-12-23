import {
  DraftSchema,
  IntegrationsSchema,
  MessageSchema,
  MessageTemplateSchema,
  OnMyWayResultSchema,
  RemindersSettingsSchema,
  TestEmailResultSchema,
  type Channel,
  type DraftRequest,
  type MessageCreate,
  type MessageTemplateUpdate,
  type OnMyWay,
  type RemindersSettings,
  type TemplateKey,
} from '@openglazier/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.js';

/** docs/contracts/comms.md v1, as the SPA uses it. */
export const jobMessagesQuery = (jobId: string) =>
  queryOptions({
    queryKey: ['messages', jobId],
    queryFn: () => apiFetch(`/jobs/${jobId}/messages`, { schema: MessageSchema.array() }),
  });
export const templatesQuery = queryOptions({
  queryKey: ['settings', 'message-templates'],
  queryFn: () => apiFetch('/settings/message-templates', { schema: MessageTemplateSchema.array() }),
});
export const remindersQuery = queryOptions({
  queryKey: ['settings', 'reminders'],
  queryFn: () => apiFetch('/settings/reminders', { schema: RemindersSettingsSchema }),
});
export const integrationsQuery = queryOptions({
  queryKey: ['settings', 'integrations'],
  queryFn: () => apiFetch('/settings/integrations', { schema: IntegrationsSchema }),
});

const template = (channel: Channel, key: TemplateKey) =>
  `/settings/message-templates/${channel}/${key}`;

export const messagesApi = {
  send: (jobId: string, body: MessageCreate) =>
    apiFetch(`/jobs/${jobId}/messages`, { method: 'POST', body, schema: MessageSchema }),
  draft: (jobId: string, body: DraftRequest) =>
    apiFetch(`/jobs/${jobId}/message-drafts`, { method: 'POST', body, schema: DraftSchema }),
  saveTemplate: (channel: Channel, key: TemplateKey, body: MessageTemplateUpdate) =>
    apiFetch(template(channel, key), { method: 'PUT', body, schema: MessageTemplateSchema }),
  resetTemplate: (channel: Channel, key: TemplateKey) =>
    apiFetch(template(channel, key), { method: 'DELETE' }),
  saveReminders: (body: RemindersSettings) =>
    apiFetch('/settings/reminders', { method: 'PUT', body, schema: RemindersSettingsSchema }),
  testEmail: (to: string) =>
    apiFetch('/settings/integrations/test-email', {
      method: 'POST',
      body: { to },
      schema: TestEmailResultSchema,
    }),
  onMyWay: (visitId: string, body: OnMyWay) =>
    apiFetch(`/visits/${visitId}/on-my-way`, {
      method: 'POST',
      body,
      schema: OnMyWayResultSchema,
    }),
};
