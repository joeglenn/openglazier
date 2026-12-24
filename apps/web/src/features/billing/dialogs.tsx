import { zonedParts, type Invoice, type Payment } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { parseMoneyCell } from '@openglazier/pricing';
import {
  Alert,
  Button,
  Checkbox,
  Modal,
  NativeSelect,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { formatMoney } from '../catalog/format.js';
import { uuid } from '../field/uuid.js';
import { billingApi, invalidateBilling, type ManualPaymentBody } from './api.js';

/** "$1,234.50" → "1,234.50", the form a money field is typed in. */
export const plain = (m: { cents: string }) => formatMoney(m).replace('$', '');
/** A typed amount, signed: "-717.25" and "−$717.25" are negative; null when not an amount. */
export function parseSigned(s: string): Money | null {
  const neg = /^\s*[-−]/.test(s);
  const m = parseMoneyCell(s.replace(/^\s*[-−]/, ''));
  return m && (neg ? m.neg() : m);
}
const fieldErrors = (e: unknown) => (e instanceof ApiError ? e.fieldErrors : {});
const remaining = (i: Invoice) =>
  Money.fromJSON(i.totals.total).sub(Money.fromJSON(i.credited)).toJSON();

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'etransfer', label: 'Interac e-Transfer' },
  { value: 'other', label: 'Other' },
];

export function PaymentDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: company } = useQuery(companyQuery);
  // One key per dialog: a resubmit after a lost answer is a replay, never a second payment.
  const [key] = useState(uuid);
  const [method, setMethod] = useState<ManualPaymentBody['method']>('cash');
  const [amount, setAmount] = useState(plain(invoice.balance));
  const today = company ? zonedParts(new Date(), company.timezone).date : '';
  const [picked, setReceivedOn] = useState<string | null>(null);
  const receivedOn = picked ?? today;
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (body: ManualPaymentBody) => billingApi.recordPayment(invoice.id, body, key),
    onSuccess: async () => {
      await invalidateBilling(queryClient);
      onClose();
    },
  });
  const errs = fieldErrors(save.error);
  return (
    <Modal opened onClose={onClose} title={`Record a payment on ${invoice.number ?? ''}`}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const m = parseMoneyCell(amount);
          setError(m ? null : 'An amount such as 300.00');
          if (m) save.mutate({ method, amount: m.toJSON(), receivedOn, reference });
        }}
      >
        <Stack gap="sm">
          <NativeSelect
            label="Method"
            data={METHODS}
            value={method}
            onChange={(e) => {
              setMethod(e.currentTarget.value as ManualPaymentBody['method']);
            }}
          />
          <TextInput
            label="Amount"
            inputMode="decimal"
            value={amount}
            error={error ?? errs['amount']}
            onChange={(e) => {
              setAmount(e.currentTarget.value);
            }}
          />
          <TextInput
            label="Received on"
            type="date"
            value={receivedOn}
            error={errs['receivedOn']}
            onChange={(e) => {
              setReceivedOn(e.currentTarget.value);
            }}
          />
          <TextInput
            label="Reference (optional)"
            description="Cheque number or e-Transfer reference"
            maxLength={100}
            value={reference}
            onChange={(e) => {
              setReference(e.currentTarget.value);
            }}
          />
          {save.error && <Alert color="red">{errorMessage(save.error)}</Alert>}
          <Button type="submit" loading={save.isPending}>
            Save payment
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

export function RefundDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const queryClient = useQueryClient();
  const left = Money.fromJSON(payment.amount).sub(Money.fromJSON(payment.refunded)).toJSON();
  const [amount, setAmount] = useState(plain(left));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const refund = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (m: Money) => billingApi.refund(payment.id, { amount: m.toJSON(), reason }),
    onSuccess: async () => {
      await invalidateBilling(queryClient);
      onClose();
    },
  });
  return (
    <Modal opened onClose={onClose} title="Refund a payment">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const m = parseMoneyCell(amount);
          setError(m ? null : 'An amount such as 300.00');
          if (m) refund.mutate(m);
        }}
      >
        <Stack gap="sm">
          <Text size="sm">{`Up to ${formatMoney(left)} of this ${payment.method} payment.`}</Text>
          <TextInput
            label="Refund amount"
            inputMode="decimal"
            value={amount}
            error={error ?? fieldErrors(refund.error)['amount']}
            onChange={(e) => {
              setAmount(e.currentTarget.value);
            }}
          />
          {payment.surcharge.cents !== '0' && (
            <Text size="sm" c="dimmed">
              The card surcharge share is refunded with it.
            </Text>
          )}
          <TextInput
            label="Reason (optional)"
            maxLength={500}
            value={reason}
            onChange={(e) => {
              setReason(e.currentTarget.value);
            }}
          />
          {refund.error && <Alert color="red">{errorMessage(refund.error)}</Alert>}
          <Button type="submit" color="red" loading={refund.isPending}>
            Refund
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

/** A partial credit: one line with the invoice's tax codes; it opens as a draft credit note to review and issue. */
export function CreditNoteDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const codes = invoice.totals.taxes;
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [taxCodeIds, setTaxCodeIds] = useState(codes.map((t) => t.taxCodeId));
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (m: Money) =>
      billingApi.creditNote(invoice.id, {
        mode: 'lines',
        lines: [{ description, qty: 1, unitPrice: m.toJSON(), taxCodeIds }],
      }),
    onSuccess: async (cn) => {
      await invalidateBilling(queryClient);
      await navigate({ to: '/invoices/$id', params: { id: cn.id } });
    },
  });
  return (
    <Modal opened onClose={onClose} title={`Credit note for ${invoice.number ?? ''}`}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const m = parseMoneyCell(amount);
          setError(
            description.trim() === '' || !m ? 'A description and an amount such as 100.00' : null,
          );
          if (description.trim() !== '' && m) create.mutate(m);
        }}
      >
        <Stack gap="sm">
          <TextInput
            label="What is credited"
            value={description}
            onChange={(e) => {
              setDescription(e.currentTarget.value);
            }}
          />
          <TextInput
            label="Amount before tax"
            inputMode="decimal"
            value={amount}
            error={error}
            onChange={(e) => {
              setAmount(e.currentTarget.value);
            }}
          />
          {codes.length > 0 && (
            <Checkbox.Group label="Tax" value={taxCodeIds} onChange={setTaxCodeIds}>
              <Stack gap={4} mt={4}>
                {codes.map((t) => (
                  <Checkbox key={t.taxCodeId} value={t.taxCodeId} label={t.name} />
                ))}
              </Stack>
            </Checkbox.Group>
          )}
          {create.error && <Alert color="red">{errorMessage(create.error)}</Alert>}
          <Button type="submit" loading={create.isPending}>
            Create credit note
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}

/** "Void": a credit note for the whole remaining total, issued at once (no VOID status, plan Decisions). */
export function VoidDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const queryClient = useQueryClient();
  const amount = formatMoney(remaining(invoice));
  // A retry after a failed issue reuses the draft credit note instead of making a second one.
  const draft = useRef<Invoice | null>(null);
  const voidIt = useMutation({
    meta: { inlineErrors: true },
    mutationFn: async () => {
      draft.current ??= await billingApi.creditNote(invoice.id, { mode: 'full' });
      return billingApi.issue(draft.current.id, draft.current.version, false);
    },
    onSuccess: async () => {
      await invalidateBilling(queryClient);
      onClose();
    },
  });
  return (
    <Modal opened onClose={onClose} title={`Void ${invoice.number ?? ''}`}>
      <Stack gap="sm">
        <Text>{`Issue a credit note for ${amount}?`}</Text>
        <Text size="sm" c="dimmed">
          The invoice keeps its number; the credit note cancels what is owed.
        </Text>
        {voidIt.error && <Alert color="red">{errorMessage(voidIt.error)}</Alert>}
        <Button
          color="red"
          loading={voidIt.isPending}
          onClick={() => {
            voidIt.mutate();
          }}
        >
          Issue credit note
        </Button>
      </Stack>
    </Modal>
  );
}
