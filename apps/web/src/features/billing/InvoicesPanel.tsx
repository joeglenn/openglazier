import type { InvoiceCreate } from '@openglazier/contracts';
import { Alert, Button, Card, Group, Modal, NumberInput, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { formatMoney } from '../catalog/format.js';
import { billingApi, billingSettingsQuery, invalidateBilling, jobInvoicesQuery } from './api.js';
import { InvoiceBadges, KIND_LABEL } from './InvoiceDocument.js';

/** The job's invoices and credit notes; new drafts come from the accepted quote. */
export function InvoicesPanel({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: invoices = [] } = useQuery(jobInvoicesQuery(jobId));
  const { data: settings } = useQuery(billingSettingsQuery);
  const [asking, setAsking] = useState<'deposit' | 'progress' | null>(null);
  const [percent, setPercent] = useState<number | string>('');
  const create = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (body: InvoiceCreate) => billingApi.create(jobId, body),
    onSuccess: async (inv) => {
      await invalidateBilling(queryClient);
      await navigate({ to: '/invoices/$id', params: { id: inv.id } });
    },
  });
  const ask = (kind: 'deposit' | 'progress') => {
    create.reset();
    setPercent(kind === 'deposit' && settings ? settings.depositBp / 100 : '');
    setAsking(kind);
  };
  const bp = Math.round(Number(percent) * 100);
  return (
    <Card withBorder component="section" aria-label="Invoices">
      <Title order={3} mb="xs">
        Invoices
      </Title>
      {invoices.length === 0 ? (
        <Text c="dimmed">No invoices yet.</Text>
      ) : (
        <Stack gap="xs">
          {invoices.map((i) => (
            <Group key={i.id} justify="space-between" wrap="nowrap">
              <RouterAnchor to="/invoices/$id" params={{ id: i.id }}>
                {i.number ?? `Draft ${KIND_LABEL[i.kind].toLowerCase()}`}
              </RouterAnchor>
              <InvoiceBadges i={i} />
              <Text>{formatMoney(i.kind === 'credit' ? i.totals.total : i.balance)}</Text>
            </Group>
          ))}
        </Stack>
      )}
      <Group gap="xs" mt="sm">
        <Button
          size="lg"
          variant="light"
          onClick={() => {
            ask('deposit');
          }}
        >
          Deposit invoice
        </Button>
        <Button
          size="lg"
          variant="light"
          onClick={() => {
            ask('progress');
          }}
        >
          Progress invoice
        </Button>
        <Button
          size="lg"
          variant="light"
          loading={create.isPending && asking === null}
          onClick={() => {
            create.mutate({ kind: 'final' });
          }}
        >
          Final invoice
        </Button>
      </Group>
      {asking === null && create.error && (
        <Alert color="red" mt="xs">
          {errorMessage(create.error)}
        </Alert>
      )}
      {asking && (
        <Modal
          opened
          onClose={() => {
            setAsking(null);
          }}
          title={asking === 'deposit' ? 'Deposit invoice' : 'Progress invoice'}
        >
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (bp >= 1 && bp <= 10_000) create.mutate({ kind: asking, percentBp: bp });
            }}
          >
            <Stack gap="sm">
              <NumberInput
                label="Percent of the accepted quote"
                data-autofocus
                min={0.01}
                max={100}
                decimalScale={2}
                suffix="%"
                value={percent}
                error={percent !== '' && (bp < 1 || bp > 10_000) ? 'From 0.01% to 100%' : undefined}
                onChange={setPercent}
              />
              {create.error && <Alert color="red">{errorMessage(create.error)}</Alert>}
              <Button type="submit" size="lg" loading={create.isPending} disabled={percent === ''}>
                Create draft
              </Button>
            </Stack>
          </form>
        </Modal>
      )}
    </Card>
  );
}
