import type { TaxCodeDto } from '@openglazier/contracts';
import { Button, Checkbox, Fieldset, Group, NumberInput, Stack, TextInput } from '@mantine/core';
import { TALL_LABEL } from '../field/ui.js';

export interface LineRow {
  description: string;
  qty: number | string;
  price: string;
  taxCodeIds: string[];
  sourceInvoiceId: string | null;
}

/** A draft's lines; `errors` are the api's `lines.<i>.<field>` paths. */
export function LinesEditor({
  rows,
  onChange,
  taxCodes,
  errors,
}: {
  rows: readonly LineRow[];
  onChange: (rows: LineRow[]) => void;
  taxCodes: readonly TaxCodeDto[];
  errors: Readonly<Record<string, string>>;
}) {
  const set = (i: number, patch: Partial<LineRow>) => {
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  return (
    <Stack gap="xs">
      {rows.map((r, i) => (
        <Fieldset key={i} legend={`Line ${String(i + 1)}`} p="xs">
          <Stack gap="xs">
            <TextInput
              label="Description"
              value={r.description}
              error={errors[`lines.${String(i)}.description`]}
              onChange={(e) => {
                set(i, { description: e.currentTarget.value });
              }}
            />
            <Group grow align="start">
              <NumberInput
                label="Qty"
                min={1}
                allowDecimal={false}
                value={r.qty}
                error={errors[`lines.${String(i)}.qty`]}
                onChange={(qty) => {
                  set(i, { qty });
                }}
              />
              <TextInput
                label="Unit price"
                inputMode="decimal"
                value={r.price}
                error={errors[`lines.${String(i)}.unitPrice`]}
                onChange={(e) => {
                  set(i, { price: e.currentTarget.value });
                }}
              />
            </Group>
            <Group justify="space-between" align="end">
              <Checkbox.Group
                label="Tax"
                value={r.taxCodeIds}
                onChange={(taxCodeIds) => {
                  set(i, { taxCodeIds });
                }}
              >
                <Group gap="md">
                  {taxCodes.map((c) => (
                    <Checkbox key={c.id} value={c.id} label={c.name} styles={TALL_LABEL} />
                  ))}
                </Group>
              </Checkbox.Group>
              <Button
                variant="subtle"
                color="red"
                size="lg"
                aria-label={`Remove line ${String(i + 1)}`}
                onClick={() => {
                  onChange(rows.filter((_, j) => j !== i));
                }}
              >
                Remove
              </Button>
            </Group>
          </Stack>
        </Fieldset>
      ))}
      <Button
        variant="light"
        size="lg"
        style={{ alignSelf: 'flex-start' }}
        onClick={() => {
          onChange([
            ...rows,
            { description: '', qty: 1, price: '', taxCodeIds: [], sourceInvoiceId: null },
          ]);
        }}
      >
        Add line
      </Button>
    </Stack>
  );
}
