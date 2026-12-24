import type { Invoice, Payment } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  CopyButton,
  Group,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { formatMoney } from '../catalog/format.js';
import { TALL_LABEL, TOUCH } from '../field/ui.js';
import { WriteError } from '../jobs/WriteError.js';
import { messagesApi } from '../messages/api.js';
import { quotesApi } from '../quotes/api.js';
import { billingApi, invalidateBilling, invoiceQuery, paymentsQuery } from './api.js';
import {
  CreditNoteDialog,
  PaymentDialog,
  RefundDialog,
  VoidDialog,
  parseSigned,
  plain,
} from './dialogs.js';
import {
  InvoiceBadges,
  InvoiceDocument,
  KIND_LABEL,
  longDate,
  shortDate,
} from './InvoiceDocument.js';
import { LinesEditor, type LineRow } from './LinesEditor.js';

const taxCodesQuery = { queryKey: ['settings', 'tax-codes'], queryFn: quotesApi.taxCodes };
const WARNING: Readonly<Record<Invoice['warnings'][number], string>> = {
  CREDIT_LIMIT_EXCEEDED: "This customer's open balance is over their credit limit.",
  GST_NUMBER_MISSING:
    'Add your GST number in Settings → Company: invoices of $100 or more need it.',
  CREDIT_OWING: 'More was paid than owed: refund the difference from a payment below.',
};
const METHOD: Readonly<Record<Payment['method'], string>> = {
  card: 'Card',
  cash: 'Cash',
  cheque: 'Cheque',
  etransfer: 'e-Transfer',
  other: 'Other',
};

const rowsOf = (i: Invoice): LineRow[] =>
  i.lines.map((l) => ({
    description: l.description,
    qty: l.qty,
    price: plain(l.unitPrice), // a negative reads "−717.25", which parseSigned takes back
    taxCodeIds: l.taxCodeIds,
    sourceInvoiceId: l.sourceInvoiceId,
  }));

function Draft({ invoice: i }: { invoice: Invoice }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: taxCodes = [] } = useQuery(taxCodesQuery);
  const [rows, setRows] = useState(() => rowsOf(i));
  const [dueOn, setDueOn] = useState(i.dueOn ?? '');
  const [presentation, setPresentation] = useState(i.presentation);
  const [terms, setTerms] = useState(i.terms);
  const [notes, setNotes] = useState(i.notes);
  const [email, setEmail] = useState(false);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: ['invoices', i.id] });
  };
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (lines: Parameters<typeof billingApi.update>[1]['lines']) =>
      billingApi.update(i.id, {
        version: i.version,
        dueOn: dueOn || null,
        presentation,
        terms,
        notes,
        lines,
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(invoiceQuery(i.id).queryKey, next);
      void invalidateBilling(queryClient);
    },
  });
  const issue = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => billingApi.issue(i.id, i.version, email),
    onSuccess: async ({ invoice }) => {
      queryClient.setQueryData(invoiceQuery(i.id).queryKey, invoice);
      await invalidateBilling(queryClient);
    },
  });
  const remove = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => billingApi.remove(i.id, i.version),
    onSuccess: async () => {
      await invalidateBilling(queryClient);
      await navigate({ to: '/jobs/$id', params: { id: i.jobId } });
    },
  });
  const dirty =
    JSON.stringify(rows) !== JSON.stringify(rowsOf(i)) ||
    dueOn !== (i.dueOn ?? '') ||
    JSON.stringify(presentation) !== JSON.stringify(i.presentation) ||
    terms !== i.terms ||
    notes !== i.notes;

  function submit() {
    const errs: Record<string, string> = {};
    const lines = rows.map((r, n) => {
      const price = parseSigned(r.price);
      if (r.description.trim() === '') errs[`lines.${String(n)}.description`] = 'Required';
      if (!price) errs[`lines.${String(n)}.unitPrice`] = 'A price such as 1,234.50';
      return {
        description: r.description.trim(),
        qty: Number(r.qty) || 1,
        unitPrice: (price ?? Money.zero()).toJSON(),
        taxCodeIds: r.taxCodeIds,
        sourceInvoiceId: r.sourceInvoiceId,
      };
    });
    setLocal(errs);
    if (Object.keys(errs).length === 0) save.mutate(lines);
  }
  const serverErrors = save.error instanceof ApiError ? save.error.fieldErrors : {};
  return (
    <Stack>
      <LinesEditor
        rows={rows}
        onChange={setRows}
        taxCodes={taxCodes}
        errors={{ ...serverErrors, ...local }}
      />
      <Card withBorder>
        <Stack gap="xs">
          <Group justify="space-between">
            <Text>Subtotal (as saved)</Text>
            <Text>{formatMoney(i.totals.subtotal)}</Text>
          </Group>
          {i.totals.taxes.map((t) => (
            <Group key={t.taxCodeId} justify="space-between">
              <Text>{t.name}</Text>
              <Text>{formatMoney(t.amount)}</Text>
            </Group>
          ))}
          <Group justify="space-between" fw={700}>
            <Text inherit>Total</Text>
            <Text inherit>{formatMoney(i.totals.total)}</Text>
          </Group>
        </Stack>
      </Card>
      {i.kind !== 'credit' && (
        <TextInput
          label="Due date"
          description="Empty: the issue date plus the customer's terms"
          type="date"
          value={dueOn}
          error={serverErrors['dueOn']}
          onChange={(e) => {
            setDueOn(e.currentTarget.value);
          }}
        />
      )}
      <SegmentedControl
        aria-label="Presentation"
        value={presentation.mode}
        onChange={(mode) => {
          setPresentation({ ...presentation, mode: mode === 'summary' ? 'summary' : 'itemised' });
        }}
        data={[
          { value: 'itemised', label: 'Itemised' },
          { value: 'summary', label: 'Summary' },
        ]}
      />
      <Group>
        <Checkbox
          label="Show dimensions"
          styles={TALL_LABEL}
          checked={presentation.showDimensions}
          onChange={(e) => {
            setPresentation({ ...presentation, showDimensions: e.currentTarget.checked });
          }}
        />
        <Checkbox
          label="Show terms"
          styles={TALL_LABEL}
          checked={presentation.showTerms}
          onChange={(e) => {
            setPresentation({ ...presentation, showTerms: e.currentTarget.checked });
          }}
        />
      </Group>
      <Textarea
        label="Terms"
        autosize
        minRows={2}
        maxLength={4000}
        value={terms}
        onChange={(e) => {
          setTerms(e.currentTarget.value);
        }}
      />
      <Textarea
        label="Notes"
        autosize
        minRows={2}
        maxLength={4000}
        value={notes}
        onChange={(e) => {
          setNotes(e.currentTarget.value);
        }}
      />
      <WriteError error={save.error ?? issue.error ?? remove.error} onReload={reload} />
      <Group justify="space-between">
        <Button {...TOUCH} loading={save.isPending} disabled={!dirty} onClick={submit}>
          Save
        </Button>
        <Button
          {...TOUCH}
          variant="subtle"
          color="red"
          loading={remove.isPending}
          onClick={() => {
            if (deleting) remove.mutate();
            else setDeleting(true);
          }}
        >
          {deleting ? 'Yes, delete this draft' : 'Delete draft'}
        </Button>
      </Group>
      <Card withBorder>
        <Stack gap="xs">
          <Checkbox
            label="Email the customer"
            styles={TALL_LABEL}
            checked={email}
            onChange={(e) => {
              setEmail(e.currentTarget.checked);
            }}
          />
          {dirty && (
            <Text size="sm" c="dimmed">
              Save your changes before issuing.
            </Text>
          )}
          <Button
            {...TOUCH}
            color="green"
            disabled={dirty}
            loading={issue.isPending}
            onClick={() => {
              issue.mutate();
            }}
          >
            {i.kind === 'credit' ? 'Issue credit note' : 'Issue invoice'}
          </Button>
          <Text size="xs" c="dimmed">
            Issuing gives it a number and locks it. Corrections are made with a credit note.
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}

function Payments({ invoice: i }: { invoice: Invoice }) {
  const { data: payments = [] } = useQuery(paymentsQuery(i.id));
  const [refunding, setRefunding] = useState<Payment | null>(null);
  if (payments.length === 0) return <Text c="dimmed">No payments yet.</Text>;
  return (
    <>
      <Table.ScrollContainer minWidth={360} scrollAreaProps={{ type: 'auto' }}>
        <Table aria-label="Payments">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Method</Table.Th>
              <Table.Th ta="right">Amount</Table.Th>
              <Table.Th ta="right">Refunded</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {payments.map((p) => {
              const left = Money.fromJSON(p.amount).sub(Money.fromJSON(p.refunded));
              return (
                <Table.Tr key={p.id}>
                  <Table.Td>{shortDate(p.receivedOn)}</Table.Td>
                  <Table.Td>
                    {p.cardLast4
                      ? `${p.cardBrand ?? 'Card'} •••• ${p.cardLast4}`
                      : METHOD[p.method]}
                    {p.reference !== '' && (
                      <Text size="xs" c="dimmed">
                        {p.reference}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {formatMoney(p.amount)}
                    {p.surcharge.cents !== '0' && (
                      <Text size="xs" c="dimmed">{`+ ${formatMoney(p.surcharge)} surcharge`}</Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {p.refunded.cents === '0' ? '—' : formatMoney(p.refunded)}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <Button
                        component="a"
                        size="xs"
                        variant="default"
                        href={billingApi.receiptUrl(p.id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Receipt
                      </Button>
                      {left.cents > 0n && (
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          onClick={() => {
                            setRefunding(p);
                          }}
                        >
                          Refund
                        </Button>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {refunding && (
        <RefundDialog
          payment={refunding}
          onClose={() => {
            setRefunding(null);
          }}
        />
      )}
    </>
  );
}

function Issued({ invoice: i }: { invoice: Invoice }) {
  const { data: company } = useQuery(companyQuery);
  const [url, setUrl] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'pay' | 'credit' | 'void' | null>(null);
  const link = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => billingApi.link(i.id),
    onSuccess: (l) => {
      setUrl(l.url);
    },
  });
  const email = useMutation({
    meta: { inlineErrors: true },
    mutationFn: async () => {
      const l = await billingApi.link(i.id);
      setUrl(l.url);
      const what = i.kind === 'credit' ? 'Credit note' : 'Invoice';
      return messagesApi.send(i.jobId, {
        channel: 'email',
        subject: `${what} ${i.number ?? ''}`,
        body: `${what} ${i.number ?? ''} is ready to view${i.kind === 'credit' ? '' : ' and pay'}: ${l.url}`,
      });
    },
  });
  const close = () => {
    setDialog(null);
  };
  const owing = BigInt(i.balance.cents) > 0n;
  return (
    <Stack>
      <Card withBorder>
        <InvoiceDocument doc={{ ...i, ...i.totals }} units={company?.units ?? 'imperial'} />
      </Card>
      <Group gap="xs">
        <Button
          {...TOUCH}
          component="a"
          variant="default"
          href={billingApi.pdfUrl(i.id)}
          target="_blank"
          rel="noreferrer"
        >
          PDF
        </Button>
        <Button
          {...TOUCH}
          variant="default"
          loading={link.isPending}
          onClick={() => {
            link.mutate();
          }}
        >
          Customer link
        </Button>
        <Button
          {...TOUCH}
          variant="default"
          loading={email.isPending}
          onClick={() => {
            email.mutate();
          }}
        >
          Email again
        </Button>
      </Group>
      {url && (
        <Group gap="xs" align="end">
          <TextInput
            label="Customer link"
            readOnly
            value={url}
            style={{ flex: 1 }}
            onFocus={(e) => {
              e.currentTarget.select();
            }}
          />
          <CopyButton value={url}>
            {({ copied, copy }) => (
              <Button {...TOUCH} onClick={copy} color={copied ? 'teal' : undefined}>
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            )}
          </CopyButton>
        </Group>
      )}
      {email.isSuccess && <Alert color="green">Email queued to the customer.</Alert>}
      {(link.error ?? email.error) && (
        <Alert color="red">{errorMessage(link.error ?? email.error)}</Alert>
      )}
      {i.kind !== 'credit' && (
        <Card withBorder>
          <Group justify="space-between" mb="xs">
            <Title order={3}>Payments</Title>
            {owing && (
              <Button
                {...TOUCH}
                onClick={() => {
                  setDialog('pay');
                }}
              >
                Record payment
              </Button>
            )}
          </Group>
          <Payments invoice={i} />
          <Group justify="space-between" mt="sm" fw={700}>
            <Text inherit>{BigInt(i.balance.cents) < 0n ? 'Credit owing' : 'Balance'}</Text>
            <Text inherit>{formatMoney(i.balance)}</Text>
          </Group>
          {owing && (
            <Group gap="xs" mt="sm">
              <Button
                {...TOUCH}
                variant="light"
                onClick={() => {
                  setDialog('credit');
                }}
              >
                Credit note
              </Button>
              <Button
                {...TOUCH}
                variant="subtle"
                color="red"
                onClick={() => {
                  setDialog('void');
                }}
              >
                Void
              </Button>
            </Group>
          )}
        </Card>
      )}
      {dialog === 'pay' && <PaymentDialog invoice={i} onClose={close} />}
      {dialog === 'credit' && <CreditNoteDialog invoice={i} onClose={close} />}
      {dialog === 'void' && <VoidDialog invoice={i} onClose={close} />}
    </Stack>
  );
}

export function InvoicePage() {
  const { id = '' } = useParams({ strict: false });
  const { data: i } = useSuspenseQuery(invoiceQuery(id));
  const title =
    i.number === null
      ? `Draft ${KIND_LABEL[i.kind].toLowerCase()}`
      : `${KIND_LABEL[i.kind]} ${i.number}`;
  return (
    <Stack maw={900}>
      <div>
        <Group gap="sm" align="center">
          <Title order={2}>{title}</Title>
          <InvoiceBadges i={i} />
        </Group>
        <Group gap="xs">
          <RouterAnchor to="/customers/$id" params={{ id: i.customerId }}>
            {i.customerName}
          </RouterAnchor>
          <RouterAnchor to="/jobs/$id" params={{ id: i.jobId }}>
            {i.jobNumber}
          </RouterAnchor>
          {i.quoteNumber && <Text c="dimmed">{`Quote ${i.quoteNumber}`}</Text>}
        </Group>
        {i.issuedOn && (
          <Text size="sm" c="dimmed">
            {`Issued ${longDate(i.issuedOn)}${i.dueOn ? ` · due ${longDate(i.dueOn)}` : ''}`}
          </Text>
        )}
      </div>
      {i.warnings.map((w) => (
        <Alert key={w} color="yellow">
          {WARNING[w]}
        </Alert>
      ))}
      {i.status === 'DRAFT' ? <Draft key={i.version} invoice={i} /> : <Issued invoice={i} />}
    </Stack>
  );
}
