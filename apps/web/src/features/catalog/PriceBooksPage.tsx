import {
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import type { CsvColumn, PriceBookLineDto, PriceBookSummary } from '@openglazier/contracts';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { catalogApi, priceBookQuery, priceBooksQuery, suppliersQuery } from './api.js';
import { ExportCsvButton } from '../reports/ExportCsvButton.js';
import { lineLabel, priceLabel } from './format.js';
import { useCatalogMutation } from './RowsTable.js';

const LINES_CSV: readonly CsvColumn<PriceBookLineDto>[] = [
  { header: 'Kind', value: (l) => l.targetKind },
  { header: 'Key', value: (l) => l.targetKey },
  { header: 'Item', value: (l) => lineLabel(l.targetKind, l.targetKey) },
  { header: 'Cost', value: (l) => l.cost },
  { header: 'Unit', value: (l) => l.unit },
];
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** One supplier's price-book versions and the lines of the one picked (the active one first). */
export function PriceBooksPage() {
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const { data: books } = useSuspenseQuery(priceBooksQuery);
  const withBooks = suppliers.filter((s) => books.some((b) => b.supplierId === s.id));
  const [supplierId, setSupplierId] = useState(withBooks[0]?.id ?? null);
  const versions = books.filter((b) => b.supplierId === supplierId);
  const [picked, setPicked] = useState<string | null>(null);
  const bookId =
    versions.find((b) => b.id === picked)?.id ??
    versions.find((b) => b.status === 'active')?.id ??
    versions[0]?.id;
  const book = useQuery({ ...priceBookQuery(bookId ?? ''), enabled: bookId !== undefined });
  const action = book.data?.status === 'active' ? 'retire' : 'restore';
  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name ?? '';
  const booksCsv: readonly CsvColumn<PriceBookSummary>[] = [
    { header: 'Supplier', value: (b) => supplierName(b.supplierId) },
    { header: 'Version', value: (b) => b.version },
    { header: 'Status', value: (b) => b.status },
    { header: 'Effective from', value: (b) => b.effectiveFrom },
    { header: 'Prices', value: (b) => b.lineCount },
  ];
  // Fixed when the dialog opens, so the refetch after the change cannot flip its wording.
  const [confirm, setConfirm] = useState<typeof action | null>(null);
  const setBook = useCatalogMutation(
    (v: { id: string; action: typeof action }) => catalogApi.setBook(v.id, v.action),
    () => {
      setConfirm(null);
    },
  );

  if (withBooks.length === 0) {
    return <Text>No price books yet. Import a supplier&apos;s price sheet to make one.</Text>;
  }
  return (
    <Stack>
      <Group>
        <ExportCsvButton
          filename="price-books.csv"
          columns={booksCsv}
          rows={books}
          name="Price books"
        />
      </Group>
      <Select
        label="Supplier"
        data={withBooks.map((s) => ({ value: s.id, label: s.name }))}
        value={supplierId}
        onChange={(v) => {
          setSupplierId(v);
          setPicked(null);
        }}
        allowDeselect={false}
        maw={420}
      />
      <Select
        label="Version"
        data={versions.map((b) => ({ value: b.id, label: `Version ${b.version} (${b.status})` }))}
        value={bookId ?? null}
        onChange={setPicked}
        allowDeselect={false}
        maw={420}
      />
      {book.data && (
        <>
          <Title order={3}>
            Version {book.data.version} {book.data.status}{' '}
            <Badge variant="light">{book.data.lineCount} prices</Badge>
          </Title>
          {book.data.status !== 'draft' && (
            <Group>
              <Button
                variant="light"
                color={action === 'retire' ? 'red' : 'blue'}
                onClick={() => {
                  setBook.reset();
                  setConfirm(action);
                }}
              >
                {action === 'retire' ? 'Retire price book' : 'Restore price book'}
              </Button>
            </Group>
          )}
          <Modal
            opened={confirm !== null}
            onClose={() => {
              setConfirm(null);
            }}
            title={`${confirm === 'retire' ? 'Retire' : 'Restore'} version ${String(book.data.version)}?`}
          >
            <Stack gap="sm">
              <Text size="sm">
                {confirm === 'retire'
                  ? 'New designs and quote lines stop pricing from it. Saved designs and quotes keep their prices, and you can restore it later.'
                  : 'New designs and quote lines price from it again. A supplier has one active book, so retire its active one first.'}
              </Text>
              {setBook.error && <Alert color="red">{errorMessage(setBook.error)}</Alert>}
              <Group justify="flex-end">
                <Button
                  variant="default"
                  onClick={() => {
                    setConfirm(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  color={confirm === 'retire' ? 'red' : 'blue'}
                  loading={setBook.isPending}
                  onClick={() => {
                    if (confirm !== null) setBook.mutate({ id: bookId ?? '', action: confirm });
                  }}
                >
                  {confirm === 'retire' ? 'Retire' : 'Restore'}
                </Button>
              </Group>
            </Stack>
          </Modal>
          {book.data.minBillable && (
            <Text size="sm">
              Minimum billable area {book.data.minBillable.minSqftQuarters / 4} sq ft per lite,
              rounded {book.data.minBillable.roundUpToQuarter ? 'up' : 'to the nearest'} ¼ sq ft.
            </Text>
          )}
          <Group>
            <ExportCsvButton
              filename={`price-book-${slug(supplierName(book.data.supplierId))}-v${String(book.data.version)}.csv`}
              columns={LINES_CSV}
              rows={book.data.lines}
              name="Prices"
            />
          </Group>
          <Table.ScrollContainer minWidth={420}>
            <Table striped aria-label="Prices">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Kind</Table.Th>
                  <Table.Th>Item</Table.Th>
                  <Table.Th>Cost</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {book.data.lines.map((l) => (
                  <Table.Tr key={`${l.targetKind}:${l.targetKey}`}>
                    <Table.Td>{l.targetKind}</Table.Td>
                    <Table.Td>{lineLabel(l.targetKind, l.targetKey)}</Table.Td>
                    <Table.Td>{priceLabel(l)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </>
      )}
    </Stack>
  );
}
