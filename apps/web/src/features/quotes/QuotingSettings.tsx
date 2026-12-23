import { QuotingSettingsSchema, type QuotingSettings } from '@openglazier/contracts';
import { parseMoneyCell } from '@openglazier/pricing';
import {
  Alert,
  Button,
  Group,
  MultiSelect,
  NumberInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { formatMoney } from '../catalog/format.js';
import { quotesApi, quotingSettingsQuery } from './api.js';

const pct = (bp: string) => Number(bp) / 100;
// Basis points are whole numbers: 37.5% → "3750".
const bp = (v: number | string) => String(Math.round(Number(v) * 100));

/** Settings → Quoting: markup and margins as percents, labour rate, validity and reminders. */
export function QuotingSettingsPanel() {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(quotingSettingsQuery);
  const { data: taxCodes = [] } = useQuery({
    queryKey: ['settings', 'tax-codes'],
    queryFn: quotesApi.taxCodes,
  });
  const [s, setS] = useState<QuotingSettings>(data);
  const [labour, setLabour] = useState(formatMoney(data.labourRatePerHour));
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (v: QuotingSettings) => quotesApi.saveSettings(QuotingSettingsSchema.parse(v)),
    onSuccess: (v) => {
      queryClient.setQueryData(quotingSettingsQuery.queryKey, v);
    },
  });
  const rate = parseMoneyCell(labour);
  const days = (
    key: 'validDays' | 'followUpDays' | 'overdueForSendingDays' | 'priceBookStaleMonths',
    label: string,
    max: number,
  ) => (
    <NumberInput
      label={label}
      min={1}
      max={max}
      allowDecimal={false}
      value={s[key]}
      onChange={(v) => {
        setS({ ...s, [key]: Number(v) || 1 });
      }}
    />
  );
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        The starting values are SYNTHETIC examples; set your own.
      </Text>
      <Group grow>
        <NumberInput
          label="Markup (%)"
          decimalScale={2}
          value={pct(s.markupBp)}
          onChange={(v) => {
            setS({ ...s, markupBp: bp(v) });
          }}
        />
        <NumberInput
          label="Minimum margin (%)"
          decimalScale={2}
          value={pct(s.minMarginBp)}
          onChange={(v) => {
            setS({ ...s, minMarginBp: bp(v) });
          }}
        />
      </Group>
      <TextInput
        label="Labour rate per hour"
        value={labour}
        error={rate === null ? 'A price such as 85.00' : undefined}
        onChange={(e) => {
          setLabour(e.currentTarget.value);
        }}
      />
      <Group grow>
        {days('validDays', 'Quotes valid for (days)', 365)}
        {days('followUpDays', 'Follow up after (days)', 60)}
        {days('overdueForSendingDays', 'Draft overdue after (days)', 60)}
        {days('priceBookStaleMonths', 'Warn when a price book is older than (months)', 120)}
      </Group>
      <MultiSelect
        label="Tax on new lines"
        data={taxCodes.filter((t) => t.active).map((t) => t.code)}
        value={s.defaultTaxCodes}
        onChange={(v) => {
          setS({ ...s, defaultTaxCodes: v });
        }}
      />
      {save.error && <Alert color="red">{errorMessage(save.error)}</Alert>}
      {save.isSuccess && <Text c="teal">Saved.</Text>}
      <Button
        disabled={rate === null}
        loading={save.isPending}
        style={{ alignSelf: 'flex-start' }}
        onClick={() => {
          if (rate) save.mutate({ ...s, labourRatePerHour: rate.toJSON() });
        }}
      >
        Save quoting settings
      </Button>
    </Stack>
  );
}
