import type { Line, LineUpdate, Option, TaxCodeDto } from '@openglazier/contracts';
import { Money, formatCut, type UnitSystem } from '@openglazier/core/units';
import { parseMoneyCell, quoteOptionTotals } from '@openglazier/pricing';
import {
  Alert,
  Badge,
  Button,
  Chip,
  Group,
  NumberInput,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import { formatMoney, formatPct } from '../catalog/format.js';

const STALE: Readonly<Record<NonNullable<Line['stale']>, string>> = {
  'design-changed': 'Design changed since added',
  'price-book-changed': 'Newer prices available',
};

interface Draft {
  description: string;
  qty: string;
  price: string;
  taxCodeIds: string[];
}
const draftOf = (l: Line): Draft => ({
  description: l.description,
  qty: String(l.qty),
  price: formatMoney(l.unitPrice),
  taxCodeIds: l.taxCodeIds,
});
/** The server values a local draft started from; a changed server line drops the draft. */
const sig = (l: Line) => [l.description, l.qty, l.unitPrice.cents, ...l.taxCodeIds].join('|');
const qtyOf = (d: Draft) => (/^\d+$/.test(d.qty) && Number(d.qty) > 0 ? Number(d.qty) : null);

/**
 * An option's lines and totals. Edits stay local until the field loses focus, and the totals are
 * recomputed in the browser with the api's `quoteOptionTotals` on every keystroke.
 */
export function LinesTable({
  option,
  taxCodes,
  minMarginBp,
  units,
  readOnly,
  onUpdate,
  onRemove,
}: {
  option: Option;
  taxCodes: readonly TaxCodeDto[];
  minMarginBp: string;
  units: UnitSystem;
  readOnly: boolean;
  onUpdate: (lineId: string, patch: Omit<LineUpdate, 'version'>) => void;
  onRemove: (lineId: string) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, { base: string; d: Draft }>>({});
  const draft = (l: Line) => {
    const e = drafts[l.id];
    return e?.base === sig(l) ? e.d : draftOf(l);
  };
  const edit = (l: Line, patch: Partial<Draft>) => {
    setDrafts((x) => ({ ...x, [l.id]: { base: sig(l), d: { ...draft(l), ...patch } } }));
  };
  const save = (l: Line, next = draft(l)) => {
    const qty = qtyOf(next);
    const price = parseMoneyCell(next.price);
    if (qty === null || price === null || next.description.trim() === '') return;
    const changed =
      qty !== l.qty ||
      price.cents.toString() !== l.unitPrice.cents ||
      next.description !== l.description ||
      next.taxCodeIds.join() !== l.taxCodeIds.join();
    if (changed)
      onUpdate(l.id, {
        qty,
        description: next.description,
        unitPrice: price.toJSON(),
        taxCodeIds: next.taxCodeIds,
      });
  };

  const codes = new Map(taxCodes.map((t) => [t.id, t]));
  const live = quoteOptionTotals(
    option.lines.map((l) => {
      const d = draft(l);
      return {
        qty: qtyOf(d) ?? l.qty,
        unitPrice: parseMoneyCell(d.price) ?? Money.fromJSON(l.unitPrice),
        cost: Money.fromJSON(l.cost),
        taxCodes: d.taxCodeIds.flatMap((id) => {
          const c = codes.get(id);
          return c ? [{ id, name: c.name, rateBp: BigInt(c.rateBp) }] : [];
        }),
      };
    }),
    BigInt(minMarginBp),
  );
  const m = (x: Money) => formatMoney(x.toJSON());

  return (
    <Stack gap="sm">
      <Table.ScrollContainer minWidth={640}>
        <Table aria-label="Lines" verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Description</Table.Th>
              <Table.Th w={90}>Qty</Table.Th>
              <Table.Th w={140}>Unit price</Table.Th>
              <Table.Th>Tax</Table.Th>
              <Table.Th ta="right">Amount</Table.Th>
              {!readOnly && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {option.lines.map((l) => {
              const d = draft(l);
              const qty = qtyOf(d);
              const price = parseMoneyCell(d.price);
              return (
                <Table.Tr key={l.id}>
                  <Table.Td>
                    <TextInput
                      aria-label={`Description of ${l.description}`}
                      readOnly={readOnly}
                      value={d.description}
                      onChange={(e) => {
                        edit(l, { description: e.currentTarget.value });
                      }}
                      onBlur={() => {
                        save(l);
                      }}
                    />
                    {l.design && (
                      <Text size="xs" c="dimmed">
                        {l.design.panels
                          .map(
                            (p) =>
                              `${formatCut(p.widthTicks, 16, units)} × ${formatCut(p.heightTicks, 16, units)}`,
                          )
                          .join(', ')}
                      </Text>
                    )}
                    <Group gap={4}>
                      {l.stale && (
                        <Badge color="orange" variant="light">
                          {STALE[l.stale]}
                        </Badge>
                      )}
                      {l.warnings.map((w) => (
                        <Badge key={w} color="yellow" variant="outline">
                          {w}
                        </Badge>
                      ))}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <NumberInput
                      aria-label={`Qty of ${l.description}`}
                      readOnly={readOnly}
                      min={1}
                      allowDecimal={false}
                      value={d.qty}
                      error={qty === null}
                      onChange={(v) => {
                        edit(l, { qty: String(v) });
                      }}
                      onBlur={() => {
                        save(l);
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    <TextInput
                      aria-label={`Unit price of ${l.description}`}
                      readOnly={readOnly}
                      value={d.price}
                      error={price === null}
                      onChange={(e) => {
                        edit(l, { price: e.currentTarget.value });
                      }}
                      onBlur={() => {
                        save(l);
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    <Chip.Group
                      multiple
                      value={d.taxCodeIds}
                      onChange={(ids) => {
                        if (readOnly) return;
                        const next = { ...d, taxCodeIds: ids };
                        edit(l, { taxCodeIds: ids });
                        save(l, next);
                      }}
                    >
                      <Group gap={4} wrap="nowrap">
                        {taxCodes
                          .filter((t) => t.active || d.taxCodeIds.includes(t.id))
                          .map((t) => (
                            <Chip key={t.id} value={t.id} size="xs">
                              {t.code}
                            </Chip>
                          ))}
                      </Group>
                    </Chip.Group>
                  </Table.Td>
                  <Table.Td ta="right">
                    {m((price ?? Money.fromJSON(l.unitPrice)).mulFrac(BigInt(qty ?? l.qty), 1n))}
                  </Table.Td>
                  {!readOnly && (
                    <Table.Td>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="red"
                        aria-label={`Remove ${l.description}`}
                        onClick={() => {
                          onRemove(l.id);
                        }}
                      >
                        Remove
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Table aria-label="Totals" maw={360} ml="auto">
        <Table.Tbody>
          <Table.Tr>
            <Table.Td>Subtotal</Table.Td>
            <Table.Td ta="right">{m(live.subtotal)}</Table.Td>
          </Table.Tr>
          {live.taxes.map((t) => (
            <Table.Tr key={t.taxCodeId}>
              <Table.Td>{codes.get(t.taxCodeId)?.name ?? t.taxCodeId}</Table.Td>
              <Table.Td ta="right">{m(t.amount)}</Table.Td>
            </Table.Tr>
          ))}
          <Table.Tr fw={700}>
            <Table.Td>Total</Table.Td>
            <Table.Td ta="right">{m(live.total)}</Table.Td>
          </Table.Tr>
          <Table.Tr c="dimmed">
            <Table.Td>Cost (owner only)</Table.Td>
            <Table.Td ta="right">{m(live.cost)}</Table.Td>
          </Table.Tr>
          <Table.Tr c="dimmed">
            <Table.Td>Margin (owner only)</Table.Td>
            <Table.Td ta="right">{formatPct(live.marginBp.toString())}</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      {option.lines.some((l) => l.warnings.includes('SAMPLE_PRICE')) && (
        <Alert color="yellow" title="SAMPLE prices in this option">
          A line is priced from a SAMPLE price book, so its price is made up. Import the
          supplier&apos;s real price book, then add the line again before you send the quote.
        </Alert>
      )}
      {live.warnings.includes('MARGIN_BELOW_MIN') && (
        <Alert color="red" title="Margin below your minimum">
          {`This option's margin is ${formatPct(live.marginBp.toString())}; your minimum is ${formatPct(minMarginBp)}.`}
        </Alert>
      )}
    </Stack>
  );
}
