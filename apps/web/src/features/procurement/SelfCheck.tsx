import type { SelfCheck as Check } from '@openglazier/contracts';
import { Checkbox, Stack, Title } from '@mantine/core';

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

/** The three boxes before sending; the server clears them on any later edit of the draft. */
export function SelfCheck({
  value,
  disabled,
  onChange,
}: {
  value: Check | null;
  disabled: boolean;
  onChange: (next: Check) => void;
}) {
  const check = value ?? NONE;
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
            onChange({ ...check, [key]: e.currentTarget.checked });
          }}
        />
      ))}
    </Stack>
  );
}
