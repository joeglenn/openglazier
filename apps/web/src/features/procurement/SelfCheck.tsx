import type { SelfCheck as Check } from '@openglazier/contracts';
import { Checkbox, Stack, Title } from '@mantine/core';
import { useState } from 'react';

/** SYNTHETIC wording (spec O2). TODO(real-data): the owner's own checklist. */
const BOXES: readonly [keyof Check, string][] = [
  ['drawingsConfirmed', 'I checked the drawings and cut sizes'],
  ['noApproximateMeasures', 'No size on this order comes from an approximate measure'],
  ['quantitiesChecked', 'I checked every quantity'],
];
const NONE: Check = {
  drawingsConfirmed: false,
  noApproximateMeasures: false,
  quantitiesChecked: false,
};

export const selfCheckDone = (c: Check | null) => BOXES.every(([k]) => c?.[k] === true);

/**
 * The three boxes before sending; the server clears them on any later edit of the draft. Ticks
 * show at once; key it by the PO's version so the server's answer replaces them.
 */
export function SelfCheck({
  value,
  disabled,
  onChange,
}: {
  value: Check | null;
  disabled: boolean;
  onChange: (next: Check) => void;
}) {
  const [check, setCheck] = useState(value ?? NONE);
  return (
    <Stack gap="xs" component="section" aria-label="Self-check">
      <Title order={4}>Before sending</Title>
      {BOXES.map(([key, label]) => (
        <Checkbox
          key={key}
          label={label}
          checked={check[key]}
          disabled={disabled}
          onChange={(e) => {
            const next = { ...check, [key]: e.currentTarget.checked };
            setCheck(next);
            onChange(next);
          }}
        />
      ))}
    </Stack>
  );
}
