import { JOB_DATE_BY, zonedParts } from '@openglazier/contracts';
import { Button, Group, NativeSelect, Text, TextInput } from '@mantine/core';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { monthStart, presets } from './period.js';

type DateBy = (typeof JOB_DATE_BY)[number];
const DATE_BY: Readonly<Record<DateBy, string>> = {
  accepted: 'Accepted',
  installed: 'Installed',
  invoiced: 'Invoiced',
  paid: 'Paid',
};

/** The URL's period, defaulting to the last 12 months up to the company's today. */
export function usePeriod() {
  const { data: company } = useSuspenseQuery(companyQuery);
  const today = zonedParts(new Date(), company.timezone).date;
  const s = useSearch({ strict: false });
  return {
    from: s.from ?? monthStart(today, 11),
    to: s.to ?? today,
    dateBy: s.dateBy ?? 'accepted',
    asOf: s.asOf ?? today,
    today,
  };
}

/**
 * The filter row above a report: a period (presets too), Dates by on Jobs, As of on Cash flow,
 * "Lifetime" on Customers. The api's 400 shows under the field it names.
 */
export function Filters({
  kind,
  error,
}: {
  kind: 'period' | 'jobs' | 'as-of' | 'lifetime';
  error: unknown;
}) {
  const p = usePeriod();
  const navigate = useNavigate({ from: '/reports' });
  const set = (patch: { from?: string; to?: string; dateBy?: DateBy; asOf?: string }) => {
    void navigate({ search: (prev) => ({ ...prev, ...patch }) });
  };
  const fields = error instanceof ApiError ? error.fieldErrors : {};
  const other =
    error !== null && Object.keys(fields).length === 0 ? (
      <Text c="red" role="alert">
        {errorMessage(error)}
      </Text>
    ) : null;
  if (kind === 'lifetime') {
    return (
      <>
        <Text c="dimmed">Lifetime: every customer, all time.</Text>
        {other}
      </>
    );
  }
  if (kind === 'as-of') {
    return (
      <>
        <TextInput
          type="date"
          label="As of"
          w={200}
          value={p.asOf}
          error={fields['asOf']}
          onChange={(e) => {
            set({ asOf: e.currentTarget.value });
          }}
        />
        {other}
      </>
    );
  }
  return (
    <>
      <Group align="start" wrap="wrap">
        <TextInput
          type="date"
          label="From"
          w={180}
          value={p.from}
          error={fields['from']}
          onChange={(e) => {
            set({ from: e.currentTarget.value });
          }}
        />
        <TextInput
          type="date"
          label="To"
          w={180}
          value={p.to}
          error={fields['to']}
          onChange={(e) => {
            set({ to: e.currentTarget.value });
          }}
        />
        {kind === 'jobs' && (
          <NativeSelect
            label="Dates by"
            w={180}
            value={p.dateBy}
            error={fields['dateBy']}
            data={JOB_DATE_BY.map((value) => ({ value, label: DATE_BY[value] }))}
            onChange={(e) => {
              set({ dateBy: e.currentTarget.value as DateBy });
            }}
          />
        )}
      </Group>
      <Group gap="xs" wrap="wrap" aria-label="Period presets" role="group">
        {presets(p.today).map(([label, from, to]) => (
          <Button
            key={label}
            variant={p.from === from && p.to === to ? 'light' : 'subtle'}
            mih={44}
            onClick={() => {
              set({ from, to });
            }}
          >
            {label}
          </Button>
        ))}
      </Group>
      {other}
    </>
  );
}
