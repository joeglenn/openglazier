import type { Invoice, InvoiceKind, InvoiceSnapshot } from '@openglazier/contracts';
import { formatCut, type UnitSystem } from '@openglazier/core/units';
import { Badge, Group, Stack, Table, Text, Title } from '@mantine/core';
import { formatMoney } from '../catalog/format.js';

export const KIND_LABEL: Readonly<Record<InvoiceKind, string>> = {
  deposit: 'Deposit',
  progress: 'Progress invoice',
  final: 'Final invoice',
  credit: 'Credit note',
};
const STATUS: Readonly<Record<Invoice['status'], [string, string]>> = {
  DRAFT: ['Draft', 'gray'],
  OPEN: ['Open', 'blue'],
  PARTIAL: ['Partial', 'yellow'],
  PAID: ['Paid', 'green'],
  CREDITED: ['Credited', 'grape'],
  ISSUED: ['Issued', 'blue'],
};
const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'long', timeZone: 'UTC' });
/** A company-local `YYYY-MM-DD` as "March 31, 2027" (no timezone shift: it is a date, not an instant). */
export const longDate = (d: string) => day.format(new Date(`${d}T12:00:00Z`));
const medium = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' });
/** "Dec 23, 2026", for table cells on a phone. */
export const shortDate = (d: string) => medium.format(new Date(`${d}T12:00:00Z`));

export function InvoiceBadges({ i }: { i: Pick<Invoice, 'status' | 'overdue' | 'daysOverdue'> }) {
  const [label, color] = STATUS[i.status];
  return (
    <Group gap={4} wrap="nowrap">
      <Badge color={color} variant="light" style={{ flexShrink: 0 }}>
        {label}
      </Badge>
      {i.overdue && (
        <Badge color="red">{`${String(i.daysOverdue)} day${i.daysOverdue === 1 ? '' : 's'} overdue`}</Badge>
      )}
    </Group>
  );
}

type Doc = Pick<
  InvoiceSnapshot,
  'lines' | 'subtotal' | 'taxes' | 'total' | 'presentation' | 'terms' | 'notes'
> & { totalInvoicedOnJob?: InvoiceSnapshot['totalInvoicedOnJob'] };

/** An invoice or credit note's lines and totals, from the snapshot (customer) or the live invoice (owner); text nodes only. */
export function InvoiceDocument({ doc, units }: { doc: Doc; units: UnitSystem }) {
  const p = doc.presentation;
  return (
    <Stack gap="sm">
      <Table aria-label="Invoice lines">
        <Table.Tbody>
          {doc.lines.map((l, i) => (
            <Table.Tr key={i}>
              <Table.Td>
                <Text>{l.description}</Text>
                {p.showDimensions && l.dimensions.length > 0 && (
                  <Text size="xs" c="dimmed">
                    {l.dimensions
                      .map(
                        (d) =>
                          `${formatCut(d.widthTicks, 16, units)} × ${formatCut(d.heightTicks, 16, units)}`,
                      )
                      .join(', ')}
                  </Text>
                )}
              </Table.Td>
              {p.mode === 'itemised' && (
                <>
                  <Table.Td ta="right">{`${String(l.qty)} × ${formatMoney(l.unitPrice)}`}</Table.Td>
                  <Table.Td ta="right">{formatMoney(l.amount)}</Table.Td>
                </>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Table aria-label="Invoice totals">
        <Table.Tbody>
          <Table.Tr>
            <Table.Td>Subtotal</Table.Td>
            <Table.Td ta="right">{formatMoney(doc.subtotal)}</Table.Td>
          </Table.Tr>
          {doc.taxes.map((t) => (
            <Table.Tr key={t.name}>
              <Table.Td>{t.name}</Table.Td>
              <Table.Td ta="right">{formatMoney(t.amount)}</Table.Td>
            </Table.Tr>
          ))}
          <Table.Tr fw={700}>
            <Table.Td>Total</Table.Td>
            <Table.Td ta="right">{formatMoney(doc.total)}</Table.Td>
          </Table.Tr>
          {doc.totalInvoicedOnJob && (
            <Table.Tr>
              <Table.Td>Total invoiced on this job</Table.Td>
              <Table.Td ta="right">{formatMoney(doc.totalInvoicedOnJob)}</Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {doc.notes !== '' && <Text style={{ whiteSpace: 'pre-wrap' }}>{doc.notes}</Text>}
      {p.showTerms && doc.terms !== '' && (
        <div>
          <Title order={4}>Terms</Title>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {doc.terms}
          </Text>
        </div>
      )}
    </Stack>
  );
}
