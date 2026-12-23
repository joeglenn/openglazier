import type { Design } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  RAILING_DEFAULT_RULES,
  RailingInput,
} from '@openglazier/core/design-modules';
import { formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { drawElevationSvg, drawPanelSvg, drawPlanSvg } from '@openglazier/render';
import {
  Accordion,
  Alert,
  Button,
  Checkbox,
  Grid,
  Group,
  Image,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
  Loader,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useMemo } from 'react';
import { companyQuery } from '../../api/endpoints.js';
import { designQuery } from './api.js';
import {
  DESKTOP,
  LengthInput,
  Pick,
  ResultColumn,
  SaveBar,
  Views,
  svgSrc,
  useDesignDraft,
  useOpenSaved,
  type Draft,
  type Start,
} from './designer-shell.js';
import { useTemplateOptions, useWantedTemplate } from './templates.js';
import {
  addRun,
  fieldsOf,
  moveRun,
  rakeDegrees,
  removeRun,
  runElevations,
  setField,
  type RailingField,
} from './railing-form.js';

const TEMPLATES = DESIGN_MODULES.railing.templates();
const IN = 8128;
const THICKNESSES = [IN / 2, (5 * IN) / 8, (3 * IN) / 4];
const TITLE = 'Railing & pool fence designer';
type Run = RailingInput['runs'][number];
const parse = (raw: unknown) => {
  const r = RailingInput.safeParse(raw);
  return r.success ? r.data : undefined;
};
const opts = <T extends string>(pairs: readonly (readonly [T, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

function RunCard({
  d,
  run,
  index,
  last,
  invalid,
}: {
  d: Draft<RailingInput>;
  run: Run;
  index: number;
  last: boolean;
  /** Schema errors by field key: a too-steep stair. */
  invalid: Readonly<Record<string, string>>;
}) {
  const at = `runs.${String(index)}.`;
  // The length (or gate opening) first, then a stair's rise and going under its switch.
  const [length, ...rake] = fieldsOf(d.input).filter((f) => f.key.startsWith(at));
  const input = (f: RailingField) => {
    const error = invalid[f.key];
    return <LengthInput key={f.key} d={d} f={{ ...f, ...(error ? { error } : {}) }} />;
  };
  // Structural edits renumber the field keys, so typed text is dropped with them.
  const restructure = (f: (i: RailingInput) => RailingInput) => {
    d.resetTexts();
    d.setInput(f);
  };
  const patch = (p: Partial<Run>) => {
    d.setInput((i) => ({
      ...i,
      runs: i.runs.map((x, j) => (j === index ? ({ ...x, ...p } as Run) : x)),
    }));
  };
  const gate = run.kind === 'gate';
  return (
    <Paper withBorder p="xs">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={500}>{`${gate ? 'Gate' : 'Run'} ${run.id}`}</Text>
          <Group gap={4} wrap="nowrap">
            <Button
              size="compact-xs"
              variant="default"
              aria-label={`Move ${run.id} earlier`}
              disabled={index === 0}
              onClick={() => {
                restructure((i) => moveRun(i, index, -1));
              }}
            >
              ↑
            </Button>
            <Button
              size="compact-xs"
              variant="default"
              aria-label={`Move ${run.id} later`}
              disabled={last}
              onClick={() => {
                restructure((i) => moveRun(i, index, 1));
              }}
            >
              ↓
            </Button>
            <Button
              size="compact-xs"
              variant="default"
              color="red"
              aria-label={`Remove ${run.id}`}
              disabled={index === 0 && last}
              onClick={() => {
                restructure((i) => removeRun(i, index));
              }}
            >
              ✕
            </Button>
          </Group>
        </Group>
        {length && input(length)}
        {run.kind === 'panels' && (
          <>
            <Switch
              label="Stairs"
              checked={run.rake !== undefined}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                restructure((i) => ({
                  ...i,
                  runs: i.runs.map((x, j) => {
                    if (j !== index || x.kind !== 'panels') return x;
                    if (on)
                      return {
                        ...x,
                        rake: { riseTicks: 7 * IN, goingTicks: 11 * IN, direction: 'up' },
                      };
                    const level = { ...x };
                    delete level.rake;
                    return level;
                  }),
                }));
              }}
            />
            {run.rake && (
              <>
                {rake.map(input)}
                <Text size="xs" c="dimmed">{`Rake ${rakeDegrees(
                  run.rake.riseTicks,
                  run.rake.goingTicks,
                )}`}</Text>
                <Pick
                  label="Direction (from the start end)"
                  data={opts([
                    ['up', 'Climbs'],
                    ['down', 'Descends'],
                  ] as const)}
                  value={run.rake.direction}
                  onPick={(direction) => {
                    if (run.rake) patch({ rake: { ...run.rake, direction } });
                  }}
                />
              </>
            )}
          </>
        )}
        {run.kind === 'gate' && (
          <>
            <Pick
              label="Hinge side"
              data={opts([
                ['start', 'Start end'],
                ['end', 'Far end'],
              ] as const)}
              value={run.hinge}
              onPick={(hinge) => {
                patch({ hinge });
              }}
            />
            <Checkbox
              label="Self-closing"
              checked={run.selfClosing}
              onChange={(e) => {
                patch({ selfClosing: e.currentTarget.checked });
              }}
            />
          </>
        )}
        {!last && (
          <NumberInput
            label="Turn at its end (°, + = left)"
            description="−135, −90, −45, 0, 45, 90, 135 or any whole degree"
            step={45}
            min={-179}
            max={179}
            allowDecimal={false}
            value={run.turnDeg}
            onChange={(v) => {
              if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 179)
                patch({ turnDeg: v });
            }}
          />
        )}
      </Stack>
    </Paper>
  );
}

function GuardInputs({ d }: { d: Draft<RailingInput> }) {
  const { input, setInput } = d;
  const height = fieldsOf(input).find((f) => f.key === 'height.valueTicks');
  const set = (p: Partial<RailingInput>) => {
    setInput((i) => ({ ...i, ...p }));
  };
  return (
    <Stack gap="xs">
      <Pick
        label="System"
        data={opts([
          ['base-shoe', 'Base shoe'],
          ['standoff', 'Standoffs'],
          ['spigot', 'Spigots'],
          ['post-clamp', 'Posts and clamps'],
        ] as const)}
        value={input.system}
        onPick={(system) => {
          set({ system });
        }}
      />
      {input.system === 'base-shoe' && (
        <Pick
          label="Glazing"
          data={opts([
            ['dry', 'Dry glaze (shims)'],
            ['wet', 'Wet glaze (cement)'],
          ] as const)}
          value={input.glazing}
          onPick={(glazing) => {
            set({ glazing });
          }}
        />
      )}
      <Pick
        label="Use"
        data={opts([
          ['guard', 'Guard'],
          ['pool-fence', 'Pool fence'],
        ] as const)}
        value={input.use}
        onPick={(use) => {
          set({ use });
        }}
      />
      <Pick
        label="Location"
        data={opts([
          ['other', 'Other (1070 mm guard)'],
          ['interior-dwelling', 'Inside a dwelling (900 mm)'],
          ['exterior-dwelling-low', 'Outside one dwelling, ≤ 1.8 m up (900 mm)'],
        ] as const)}
        value={input.location}
        onPick={(location) => {
          set({ location });
        }}
      />
      {height && (
        <Stack gap={4}>
          <LengthInput
            d={d}
            f={{ ...height, description: 'Top of the cap (or glass) above the deck or nosings' }}
          />
          <Checkbox
            size="xs"
            label="Approximate"
            checked={input.height.accuracy === 'approximate'}
            onChange={(e) => {
              const accuracy = e.currentTarget.checked ? 'approximate' : 'accurate';
              setInput((i) => ({ ...i, height: { ...i.height, accuracy } }));
            }}
          />
        </Stack>
      )}
      <Pick
        label="Cap or handrail"
        data={opts([
          ['square-cap', 'Square cap'],
          ['round-handrail', 'Round handrail'],
          ['none', 'None'],
        ] as const)}
        value={input.cap}
        onPick={(cap) => {
          set({ cap });
        }}
      />
      <SimpleGrid cols={2} spacing="xs">
        {(['start', 'end'] as const).map((k) => (
          <Pick
            key={k}
            label={k === 'start' ? 'Start end' : 'Far end'}
            data={opts([
              ['wall', 'Wall'],
              ['free', 'Free'],
            ] as const)}
            value={input.ends[k]}
            onPick={(v) => {
              setInput((i) => ({ ...i, ends: { ...i.ends, [k]: v } }));
            }}
          />
        ))}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        Code warnings cite the NBC 2020 clause they come from. They are not a compliance check: the
        authority having jurisdiction decides.
      </Text>
    </Stack>
  );
}

function GlassInputs({ d, units }: { d: Draft<RailingInput>; units: UnitSystem }) {
  const { input, setInput } = d;
  const thicknesses = THICKNESSES.includes(input.glass.thicknessTicks)
    ? THICKNESSES
    : [...THICKNESSES, input.glass.thicknessTicks];
  return (
    <Stack gap="xs">
      <Select
        label="Glass thickness"
        data={thicknesses.map((t) => ({ value: String(t), label: formatMeasured(t, 16, units) }))}
        value={String(input.glass.thicknessTicks)}
        allowDeselect={false}
        onChange={(v) => {
          if (v !== null)
            setInput((i) => ({ ...i, glass: { ...i.glass, thicknessTicks: Number(v) } }));
        }}
      />
      <Pick
        label="Safety glass"
        data={opts([
          ['tempered', 'Tempered'],
          ['laminated', 'Laminated'],
        ] as const)}
        value={input.glass.safety}
        onPick={(safety) => {
          setInput((i) => ({ ...i, glass: { ...i.glass, safety } }));
        }}
      />
      <Pick
        label="Edgework"
        data={opts([
          ['flat-polish', 'Flat polish'],
          ['pencil', 'Pencil'],
        ] as const)}
        value={input.edgework}
        onPick={(edgework) => {
          setInput((i) => ({ ...i, edgework }));
        }}
      />
    </Stack>
  );
}

function useDrawings(result: DesignResult | null, units: UnitSystem) {
  return useMemo(
    () =>
      result && {
        plan: drawPlanSvg(result),
        runs: runElevations(result).map((r) => ({
          mark: r.mark,
          svg: drawElevationSvg(r.result, { units }),
        })),
        panels: result.panels.map((p) => ({
          id: p.id,
          svg: drawPanelSvg(p, { units, showCutouts: true }),
        })),
      },
    [result, units],
  );
}

function Designer({
  start,
  units,
  onTemplate,
  onCreated,
}: {
  start: Start<RailingInput>;
  units: UnitSystem;
  onTemplate: (id: string) => void;
  onCreated: (design: Design) => void;
}) {
  const d = useDesignDraft('railing', start, {
    units,
    defaultRules: RAILING_DEFAULT_RULES,
    parse,
    setField,
    onCreated,
  });
  const templateOptions = useTemplateOptions('railing', TEMPLATES);
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const drawings = useDrawings(d.result, units);
  const { runs } = d.input;
  // A typed length can be a valid length yet a nonsense stair: show the schema's word on it.
  const invalid = useMemo(() => {
    const r = RailingInput.safeParse(d.input);
    return r.success
      ? {}
      : Object.fromEntries(r.error.issues.map((x) => [x.path.join('.'), x.message]));
  }, [d.input]);
  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="sm">
          <SaveBar d={d} />
          {start.template && (
            <Select
              label="Template"
              data={templateOptions}
              value={start.template.id}
              allowDeselect={false}
              onChange={(id) => {
                if (id !== null) onTemplate(id);
              }}
            />
          )}
          <Accordion
            multiple
            variant="separated"
            transitionDuration={0}
            defaultValue={desktop ? ['guard', 'runs', 'glass'] : ['guard', 'runs']}
          >
            <Accordion.Item value="guard">
              <Accordion.Control>System and guard</Accordion.Control>
              <Accordion.Panel>
                <GuardInputs d={d} />
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="runs">
              <Accordion.Control>Runs, from the start end</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="xs">
                  {runs.map((r, i) => (
                    <RunCard
                      key={r.id}
                      d={d}
                      run={r}
                      index={i}
                      last={i === runs.length - 1}
                      invalid={invalid}
                    />
                  ))}
                  <Group gap="xs">
                    {(['panels', 'gate'] as const).map((kind) => (
                      <Button
                        key={kind}
                        size="xs"
                        variant="default"
                        disabled={runs.length >= 20}
                        onClick={() => {
                          d.resetTexts();
                          d.setInput((i) => addRun(i, kind, i.runs.length));
                        }}
                      >
                        {kind === 'gate' ? 'Add gate' : 'Add run'}
                      </Button>
                    ))}
                  </Group>
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="glass">
              <Accordion.Control>Glass</Accordion.Control>
              <Accordion.Panel>
                <GlassInputs d={d} units={units} />
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Views
          result={d.result}
          units={units}
          columns={1}
          leaf="gate"
          drawings={[
            {
              value: 'plan',
              label: 'Plan',
              node: (
                <>
                  <Title order={5} mb={4}>
                    Plan view
                  </Title>
                  {drawings && (
                    <Image
                      src={svgSrc(drawings.plan)}
                      alt="Plan view"
                      bg="white"
                      mah={360}
                      fit="contain"
                    />
                  )}
                </>
              ),
            },
            {
              value: 'elevation',
              label: 'Elevations',
              node: (
                <>
                  <Title order={5} mb={4}>
                    Elevation of each run
                  </Title>
                  <Stack gap="xs">
                    {drawings?.runs.map((r) => (
                      <Stack key={r.mark} gap={2}>
                        <Text size="sm">{r.mark}</Text>
                        <Image
                          src={svgSrc(r.svg)}
                          alt={`Run ${r.mark} elevation`}
                          bg="white"
                          mah={280}
                          fit="contain"
                        />
                      </Stack>
                    ))}
                  </Stack>
                </>
              ),
            },
            {
              value: 'panels',
              label: 'Panels',
              node: (
                <>
                  <Title order={5} mb={4}>
                    Panels
                  </Title>
                  <SimpleGrid cols={2} spacing="xs">
                    {drawings?.panels.map((p) => (
                      <Image key={p.id} src={svgSrc(p.svg)} alt={`Panel ${p.id}`} bg="white" />
                    ))}
                  </SimpleGrid>
                </>
              ),
            },
          ]}
        />
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 4 }}>
        <ResultColumn d={d} />
      </Grid.Col>
    </Grid>
  );
}

/** Glass guards and pool fences: level and stair runs, corners, four systems, gates. */
export function RailingDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const onCreated = useOpenSaved('/designs/railing/$designId');
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const template = useWantedTemplate(TEMPLATES, wanted, parse);
  if (!template) return <Loader />;
  return (
    <Stack>
      <Title order={2}>{TITLE}</Title>
      <Designer
        key={template.id}
        start={{ template }}
        units={units}
        onTemplate={(id) => {
          void navigate({ to: '/designs/railing', search: { template: id } });
        }}
        onCreated={onCreated}
      />
    </Stack>
  );
}

/** A saved railing design, solved with its own rules snapshot. */
export function SavedRailingPage() {
  const { designId } = useParams({ strict: false });
  const { data: design } = useSuspenseQuery(designQuery(designId ?? ''));
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const onCreated = useOpenSaved('/designs/railing/$designId');
  const navigate = useNavigate();
  const input = parse(design.input);
  return (
    <Stack>
      <Title order={2}>{TITLE}</Title>
      {input ? (
        <Designer
          key={design.id}
          start={{ opened: { design, input } }}
          units={units}
          onTemplate={(id) => {
            void navigate({ to: '/designs/railing', search: { template: id } });
          }}
          onCreated={onCreated}
        />
      ) : (
        <Alert color="red" title="This design cannot be opened">
          Its stored input is not a valid railing.
        </Alert>
      )}
    </Stack>
  );
}
