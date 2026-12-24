import {
  ACCOUNTANT_FILES,
  AGING_ROW_BUCKETS,
  type AccountantExport,
  type AccountantQuery,
} from '@openglazier/contracts';
import {
  Alert,
  Button,
  Card,
  Group,
  List,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors, errorMessage } from '../../api/client.js';
import { formatMoney } from '../catalog/format.js';
import { accountantQuery, csvUrl, pdfUrl } from './api.js';

/** The CSV links, in the contract's order. */
const FILE_LABEL: Readonly<Record<(typeof ACCOUNTANT_FILES)[number], string>> = {
  'gst-summary.csv': 'GST summary CSV',
  'invoices.csv': 'Invoices CSV',
  'credit-notes.csv': 'Credit notes CSV',
  'payments.csv': 'Payments CSV',
  'aging.csv': 'Aging CSV',
};
const BUCKET_LABEL: Readonly<Record<(typeof AGING_ROW_BUCKETS)[number], string>> = {
  current: 'Current',
  '1-30': '1–30 days',
  '31-60': '31–60 days',
  '61-90': '61–90 days',
  '91+': '91+ days',
  credit: 'Credit owing',
};

function Ties({ e }: { e: AccountantExport }) {
  const t = e.ties;
  const ok = t.rollForward && t.documentTotals && t.taxLines && t.aging;
  const mark = (b: boolean) => (b ? '✓' : '✗');
  return (
    <Alert
      color={ok ? 'green' : 'red'}
      variant={ok ? 'light' : 'filled'}
      title={ok ? 'Ties to the ledger' : 'DOES NOT TIE: do not file from this export'}
      role={ok ? 'status' : 'alert'}
    >
      <List size="sm" spacing={2}>
        <List.Item>
          {`${mark(t.rollForward)} Receivables: opening ${formatMoney(t.openingAr)} + documents ${formatMoney(t.documents)} − payments ${formatMoney(t.payments)} ${t.rollForward ? '=' : '≠'} closing ${formatMoney(t.closingAr)}`}
        </List.Item>
        <List.Item>{`${mark(t.documentTotals)} Subtotals + tax = document totals`}</List.Item>
        <List.Item>{`${mark(t.taxLines)} GST rows = document tax`}</List.Item>
        <List.Item>{`${mark(t.aging)} Aging buckets = closing receivables`}</List.Item>
      </List>
      {!ok && (
        <Text size="sm" mt="xs">
          Report it as a bug.
        </Text>
      )}
    </Alert>
  );
}

function ReturnLines({ e }: { e: AccountantExport }) {
  const g = e.gst;
  const rows: readonly (readonly [string, { cents: string }])[] = [
    ['Suggested line 101 (sales, incl. exempt card surcharges)', g.line101],
    ['Suggested line 103 (GST collected)', g.line103],
    ['Suggested line 107 (GST on credit notes)', g.line107],
    ['Suggested net tax (103 − 107)', g.netTax],
    ['Quick Method base (GST-included totals)', g.quickMethodBase],
    ['Card surcharges (exempt)', g.surcharges],
  ];
  return (
    <Card withBorder component="section" aria-label="Suggested return lines">
      <Title order={3} size="h4" mb="xs">
        Suggested return lines
      </Title>
      <Table aria-label="Suggested return lines">
        <Table.Tbody>
          {rows.map(([label, m]) => (
            <Table.Tr key={label}>
              <Table.Td>{label}</Table.Td>
              <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>
                {formatMoney(m)}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="sm" c="dimmed" mt="xs">
        Suggestions only, not tax advice: have your accountant confirm every line before you file.
      </Text>
    </Card>
  );
}

function Totals({ e }: { e: AccountantExport }) {
  const cards: readonly (readonly [string, string, string])[] = [
    ['Invoices', String(e.invoices.rows.length), formatMoney(e.invoices.totals.total)],
    ['Credit notes', String(e.creditNotes.rows.length), formatMoney(e.creditNotes.totals.total)],
    ['Payments', String(e.payments.rows.length), formatMoney(e.payments.totals.charged)],
    [`Receivables on ${e.aging.asOf}`, String(e.aging.rows.length), formatMoney(e.ties.closingAr)],
  ];
  return (
    <>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
        {cards.map(([label, count, total]) => (
          <Card withBorder key={label} padding="sm" aria-label={label}>
            <Text size="sm" c="dimmed">
              {label}
            </Text>
            <Text fw={600}>{total}</Text>
            <Text size="xs" c="dimmed">{`${count} ${count === '1' ? 'row' : 'rows'}`}</Text>
          </Card>
        ))}
      </SimpleGrid>
      <Card withBorder component="section" aria-label="Aging">
        <Title order={3} size="h4" mb="xs">
          {`Aging on ${e.aging.asOf}`}
        </Title>
        <SimpleGrid cols={{ base: 2, sm: 6 }} spacing="xs">
          {AGING_ROW_BUCKETS.map((b) => (
            <div key={b}>
              <Text size="xs" c="dimmed">
                {BUCKET_LABEL[b]}
              </Text>
              <Text size="sm">
                {formatMoney(b === 'credit' ? e.aging.creditOwing : e.aging.totals[b])}
              </Text>
            </div>
          ))}
        </SimpleGrid>
        {e.aging.rows.length > 0 && (
          <Text size="sm" mt="xs">
            {e.aging.rows.map((r) => `${r.number} ${formatMoney(r.balance)}`).join(' · ')}
          </Text>
        )}
      </Card>
      {e.invoices.rows.length > 0 && (
        <Text size="sm" aria-label="Invoices in the period">
          {`Invoices: ${e.invoices.rows.map((d) => d.number).join(', ')}`}
        </Text>
      )}
    </>
  );
}

function Downloads({ e }: { e: AccountantExport }) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs" aria-label="Downloads">
      {ACCOUNTANT_FILES.map((f) => (
        <Button
          key={f}
          component="a"
          variant="default"
          mih={44}
          fullWidth
          href={csvUrl(f, e.from, e.to)}
          download
        >
          {FILE_LABEL[f]}
        </Button>
      ))}
      <Button
        component="a"
        mih={44}
        fullWidth
        href={pdfUrl(e.from, e.to)}
        target="_blank"
        rel="noreferrer"
      >
        PDF
      </Button>
    </SimpleGrid>
  );
}

/** I13: the period's GST, documents, payments and aging, tied to the ledger, with the files. */
export function AccountantExportPage() {
  const queryClient = useQueryClient();
  const { data: first } = useSuspenseQuery(accountantQuery({}));
  const [shown, setShown] = useState(first);
  const form = useForm({ initialValues: { from: first.from, to: first.to } });
  const show = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (q: AccountantQuery) => queryClient.query(accountantQuery(q)),
    onSuccess: (e) => {
      form.clearErrors();
      setShown(e);
    },
    onError: (err) => {
      if (!applyFieldErrors(form, err)) form.setErrors({ to: errorMessage(err) });
    },
  });
  return (
    <Stack>
      <Title order={2}>Accountant export</Title>
      <form
        noValidate
        onSubmit={form.onSubmit((v) => {
          show.mutate(v);
        })}
      >
        <Group align="flex-end" wrap="wrap">
          <TextInput
            type="date"
            label="From"
            w={{ base: '100%', xs: 180 }}
            {...form.getInputProps('from')}
          />
          <TextInput
            type="date"
            label="To"
            w={{ base: '100%', xs: 180 }}
            {...form.getInputProps('to')}
          />
          <Button type="submit" mih={44} loading={show.isPending}>
            Show
          </Button>
        </Group>
      </form>
      <Text size="sm" c="dimmed">{`${shown.from} to ${shown.to} (${shown.timezone})`}</Text>
      <Ties e={shown} />
      <ReturnLines e={shown} />
      <Totals e={shown} />
      <Downloads e={shown} />
      <Text size="sm" c="dimmed">
        A refund changes GST only when a credit note goes with it. Card surcharges are never taxed.
      </Text>
    </Stack>
  );
}
