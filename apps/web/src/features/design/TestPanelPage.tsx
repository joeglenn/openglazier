import { DEFAULT_RULES, type Diagnostic, type SolveContext } from '@openglazier/core/design-engine';
import { drawPanelSvg } from '@openglazier/render';
import {
  Alert,
  Button,
  Grid,
  Image,
  Loader,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMemo, useState } from 'react';
import { TEST_PANEL_START, toInput, type TestPanelForm } from './test-panel-form.js';
import { useLiveSolve } from './useLiveSolve.js';
import { Viewer3D } from './Viewer3D.js';

const CTX: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const THICKNESSES = [
  { value: '2032', label: '1/4"' },
  { value: '3048', label: '3/8"' },
  { value: '4064', label: '1/2"' },
];
const COLOUR = { error: 'red', warning: 'yellow', info: 'blue' } as const;

function Diagnostics({ list }: { list: readonly Diagnostic[] }) {
  if (list.length === 0) return <Text c="dimmed">No problems found.</Text>;
  return list.map((d, i) => (
    <Alert key={`${d.code}-${String(i)}`} color={COLOUR[d.severity]} title={d.code}>
      {d.message}
    </Alert>
  ));
}

/** Developer page: drives the test-panel module end to end (form → worker solve → 3D + SVG). */
export function TestPanelPage() {
  const [form, setForm] = useState(TEST_PANEL_START);
  // The last input that parsed: an unparseable field shows its error and leaves the design alone.
  const [input, setInput] = useState(() => toInput(TEST_PANEL_START).input);
  const { errors } = useMemo(() => toInput(form), [form]);
  const live = useLiveSolve('test-panel', input, CTX);
  const panel = live.result?.panels[0];
  const svg = useMemo(
    () => (panel ? drawPanelSvg(panel, { units: 'imperial', showCutouts: true }) : null),
    [panel],
  );

  const field = (key: keyof TestPanelForm, label: string) => (
    <TextInput
      label={label}
      value={form[key]}
      error={errors[key]}
      onChange={(e) => {
        update(key, e.currentTarget.value);
      }}
    />
  );
  function update(key: keyof TestPanelForm, value: string) {
    const next = { ...form, [key]: value };
    setForm(next);
    const parsed = toInput(next).input;
    if (parsed) setInput(parsed);
  }

  return (
    <Stack>
      <Title order={2}>Test panel</Title>
      <Text c="dimmed">
        Developer page: one lite through the design engine, solved in a background worker.
      </Text>
      <Grid>
        <Grid.Col span={{ base: 12, md: 3 }}>
          <Stack gap="sm">
            {field('width', 'Width')}
            {field('height', 'Height')}
            <Select
              label="Glass thickness"
              data={THICKNESSES}
              value={form.thickness}
              allowDeselect={false}
              onChange={(v) => {
                if (v !== null) update('thickness', v);
              }}
            />
            {field('holeDiameter', 'Hole diameter')}
            {field('holeX', 'Hole centre from left')}
            {field('holeY', 'Hole centre from bottom')}
            <Title order={4}>Diagnostics {live.pending && <Loader size="xs" />}</Title>
            <Stack gap="xs" aria-live="polite">
              {live.error && (
                <Alert color="red" title={live.error.code}>
                  <Stack gap="xs" align="flex-start">
                    {live.error.message}
                    <Button size="xs" onClick={live.retry}>
                      Retry
                    </Button>
                  </Stack>
                </Alert>
              )}
              {live.result && <Diagnostics list={live.result.diagnostics} />}
            </Stack>
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 5 }}>
          {live.result && <Viewer3D result={live.result} />}
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4 }}>
          {svg && (
            <Image
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
              alt="Shop drawing"
              bg="white"
            />
          )}
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
