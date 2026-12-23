import { HARDWARE_FINISHES } from '@openglazier/core/design-modules';
import { Select } from '@mantine/core';

type Finish = (typeof HARDWARE_FINISHES)[number];

export const FINISH_LABELS: Readonly<Record<Finish, string>> = {
  'polished-chrome': 'Polished chrome',
  'brushed-nickel': 'Brushed nickel',
  'polished-nickel': 'Polished nickel',
  'matte-black': 'Matte black',
  'brushed-brass': 'Brushed brass',
  'oil-rubbed-bronze': 'Oil-rubbed bronze',
};

/** One finish for every fitting; unset shows the style's own (polished chrome). */
export function FinishSelect({
  value,
  onChange,
}: {
  value: Finish | undefined;
  onChange: (finish: Finish) => void;
}) {
  return (
    <Select
      label="Finish"
      data={HARDWARE_FINISHES.map((f) => ({ value: f, label: FINISH_LABELS[f] }))}
      value={value ?? 'polished-chrome'}
      allowDeselect={false}
      onChange={(v) => {
        const f = HARDWARE_FINISHES.find((x) => x === v);
        if (f) onChange(f);
      }}
    />
  );
}
