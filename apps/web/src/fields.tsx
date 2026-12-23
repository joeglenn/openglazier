import { AuthErrorCode, UnitsSchema, type Units } from '@openglazier/contracts';
import { Alert, Anchor, Group, Radio, Select } from '@mantine/core';
import type { ReactNode } from 'react';
import { ApiError, errorMessage } from './api/client.js';

/** Shared form pieces used by the setup wizard and Settings. */

export function UnitsInput({
  value,
  onChange,
  description,
}: {
  value: Units;
  onChange: (units: Units) => void;
  description?: string;
}) {
  return (
    <Radio.Group
      label="Measurement units"
      description={description}
      value={value}
      onChange={(v) => {
        onChange(UnitsSchema.parse(v));
      }}
    >
      <Group mt="xs">
        <Radio value="imperial" label="Imperial (inches)" />
        <Radio value="metric" label="Metric (millimetres)" />
      </Group>
    </Radio.Group>
  );
}

const TIME_ZONES = Intl.supportedValuesOf('timeZone');

export function TimezoneSelect({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (timezone: string) => void;
  error?: ReactNode;
}) {
  return (
    <Select
      label="Time zone"
      description="Used for schedules, reminders and document dates."
      searchable
      allowDeselect={false}
      nothingFoundMessage="No matching time zone"
      data={TIME_ZONES}
      value={value}
      error={error}
      onChange={(tz) => {
        if (tz !== null) onChange(tz);
      }}
    />
  );
}

/** Inline error for the pre-session forms (setup, login), which skip the global toast. */
export function FormError({
  error,
  handled = [],
}: {
  error: unknown;
  /** Codes the form already shows another way. */
  handled?: readonly string[];
}) {
  if (error === null || error === undefined) return null;
  if (error instanceof ApiError && (error.errors.length > 0 || handled.includes(error.code))) {
    return null;
  }
  if (error instanceof ApiError && error.code === AuthErrorCode.HTTPS_REQUIRED) {
    return (
      <Alert role="alert" color="red" title="HTTPS required">
        Signing in from outside your own network needs HTTPS.{' '}
        <Anchor href={`https://${location.hostname}${location.pathname}`}>
          Open the secure address
        </Anchor>
        .
      </Alert>
    );
  }
  return (
    <Alert role="alert" color="red" title="That did not work">
      {errorMessage(error)}
    </Alert>
  );
}
