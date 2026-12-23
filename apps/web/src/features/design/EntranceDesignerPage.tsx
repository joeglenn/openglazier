import type { Design } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  ENTRANCE_DEFAULT_RULES,
  EntranceInput,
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
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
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
  ResultColumn,
  SaveBar,
  Views,
  svgSrc,
  useDesignDraft,
  useOpenSaved,
  type Draft,
  type Start,
} from './designer-shell.js';
import { addElement, fieldsOf, moveElement, removeElement, setField } from './entrance-form.js';
import { nextId } from './flat-form.js';

const TEMPLATES = DESIGN_MODULES.entrance.templates();
const IN = 8128;
const THICKNESSES = [IN / 2, (3 * IN) / 4];
const TITLE = 'Entrance & partition designer';
type Element = EntranceInput['elements'][number];
const KINDS: readonly [Element['kind'], string][] = [
  ['fixed', 'lite'],
  ['door', 'door'],
  ['slider', 'slider'],
];
const NAME = { fixed: 'Lite', door: 'Door', slider: 'Slider' } as const;
const SIDES = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
] as const;
const parse = (raw: unknown) => {
  const r = EntranceInput.safeParse(raw);
  return r.success ? r.data : undefined;
};

/** A Select whose value is one of `data`'s; `onPick` gets it typed. */
function Pick<T extends string>({
  label,
  data,
  value,
  onPick,
}: {
  label: string;
  data: readonly { value: T; label: string }[];
  value: T;
  onPick: (v: T) => void;
}) {
  return (
    <Select
      label={label}
      data={data}
      value={value}
      allowDeselect={false}
      onChange={(v) => {
        const hit = data.find((o) => o.value === v);
        if (hit) onPick(hit.value);
      }}
    />
  );
}

function ElementCard({
  d,
  e,
  index,
  last,
}: {
  d: Draft<EntranceInput>;
  e: Element;
  index: number;
  last: boolean;
}) {
  const field = fieldsOf(d.input).find((f) => f.key.startsWith(`elements.${String(index)}.`));
  // Structural edits renumber the field keys, so typed text is dropped with them.
  const restructure = (f: (i: EntranceInput) => EntranceInput) => {
    d.resetTexts();
    d.setInput(f);
  };
  const patch = (p: Partial<Element>) => {
    d.setInput((i) => ({
      ...i,
      elements: i.elements.map((x, j) => (j === index ? ({ ...x, ...p } as Element) : x)),
    }));
  };
  return (
    <Paper withBorder p="xs">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={500}>{`${NAME[e.kind]} ${e.id}`}</Text>
          <Group gap={4} wrap="nowrap">
            <Button
              size="compact-xs"
              variant="default"
              aria-label={`Move ${e.id} left`}
              disabled={index === 0}
              onClick={() => {
                restructure((i) => moveElement(i, index, -1));
              }}
            >
              ←
            </Button>
            <Button
              size="compact-xs"
              variant="default"
              aria-label={`Move ${e.id} right`}
              disabled={last}
              onClick={() => {
                restructure((i) => moveElement(i, index, 1));
              }}
            >
              →
            </Button>
            <Button
              size="compact-xs"
              variant="default"
              color="red"
              aria-label={`Remove ${e.id}`}
              disabled={index === 0 && last}
              onClick={() => {
                restructure((i) => removeElement(i, index));
              }}
            >
              ✕
            </Button>
          </Group>
        </Group>
        {field && (
          <LengthInput
            d={d}
            f={{
              ...field,
              ...(field.optional ? { placeholder: 'shares the rest' } : {}),
            }}
          />
        )}
        {e.kind === 'door' && (
          <>
            <Pick
              label="Pivot side"
              data={SIDES}
              value={e.pivotSide}
              onPick={(pivotSide) => {
                patch({ pivotSide });
              }}
            />
            <Pick
              label="Closer"
              data={[
                { value: 'floor-spring', label: 'Floor spring' },
                { value: 'free-pivot', label: 'Free pivot' },
              ]}
              value={e.closer}
              onPick={(closer) => {
                patch({ closer });
              }}
            />
            <Pick
              label="Action"
              data={[
                { value: 'double', label: 'Double (swings both ways)' },
                { value: 'single', label: 'Single' },
              ]}
              value={e.action}
              onPick={(action) => {
                patch({ action });
              }}
            />
            <Checkbox
              label="Lock"
              checked={e.lock}
              onChange={(ev) => {
                patch({ lock: ev.currentTarget.checked });
              }}
            />
          </>
        )}
        {e.kind === 'slider' && (
          <Pick
            label="Parks to the"
            data={SIDES}
            value={e.parkSide}
            onPick={(parkSide) => {
              patch({ parkSide });
            }}
          />
        )}
      </Stack>
    </Paper>
  );
}

function OpeningInputs({ d }: { d: Draft<EntranceInput> }) {
  const { input, setInput } = d;
  const fields = fieldsOf(input).filter((f) => /^(opening|transom)\./.test(f.key));
  return (
    <Stack gap="xs">
      {fields.map((f) => {
        const k =
          f.key === 'opening.width' ? 'width' : f.key === 'opening.height' ? 'height' : null;
        return (
          <Stack key={f.key} gap={4}>
            <LengthInput d={d} f={f} />
            {k && (
              <Checkbox
                size="xs"
                label="Approximate"
                checked={input.opening[k].accuracy === 'approximate'}
                onChange={(e) => {
                  const accuracy = e.currentTarget.checked ? 'approximate' : 'accurate';
                  setInput((i) => ({
                    ...i,
                    opening: { ...i.opening, [k]: { ...i.opening[k], accuracy } },
                  }));
                }}
              />
            )}
          </Stack>
        );
      })}
      <Switch
        label="Transom over the doors"
        checked={input.transom !== undefined}
        onChange={(e) => {
          const on = e.currentTarget.checked;
          setInput((i) => {
            if (!on) {
              const rest = { ...i };
              delete rest.transom;
              return rest;
            }
            const doorHeight = { valueTicks: 84 * IN, accuracy: 'accurate' as const };
            return { ...i, transom: { doorHeight } };
          });
        }}
      />
    </Stack>
  );
}

function FinInputs({ d }: { d: Draft<EntranceInput> }) {
  const { input } = d;
  // A fin stands at a joint: after any element but the last.
  const joints = input.elements.slice(0, -1).map((e) => ({ value: e.id, label: e.id }));
  const restructure = (f: (i: EntranceInput) => EntranceInput) => {
    d.resetTexts();
    d.setInput(f);
  };
  const patch = (index: number, p: Partial<EntranceInput['fins'][number]>) => {
    d.setInput((i) => ({ ...i, fins: i.fins.map((x, j) => (j === index ? { ...x, ...p } : x)) }));
  };
  const depths = fieldsOf(input).filter((f) => f.key.startsWith('fins.'));
  return (
    <Stack gap="xs">
      {input.fins.map((fin, index) => {
        const depth = depths[index];
        return (
          <Paper key={fin.id} withBorder p="xs">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={500}>{`Fin ${fin.id}`}</Text>
                <Button
                  size="compact-xs"
                  variant="default"
                  color="red"
                  aria-label={`Remove ${fin.id}`}
                  onClick={() => {
                    restructure((i) => ({ ...i, fins: i.fins.filter((_, j) => j !== index) }));
                  }}
                >
                  ✕
                </Button>
              </Group>
              {depth && <LengthInput d={d} f={depth} />}
              <Select
                label="At the joint after"
                data={
                  joints.some((j) => j.value === fin.afterId)
                    ? joints
                    : [...joints, { value: fin.afterId, label: fin.afterId }]
                }
                value={fin.afterId}
                allowDeselect={false}
                onChange={(v) => {
                  if (v !== null) patch(index, { afterId: v });
                }}
              />
              <Pick
                label="Side"
                data={[
                  { value: 'inside', label: 'Inside' },
                  { value: 'outside', label: 'Outside' },
                ]}
                value={fin.side}
                onPick={(side) => {
                  patch(index, { side });
                }}
              />
            </Stack>
          </Paper>
        );
      })}
      <Button
        variant="default"
        disabled={joints.length === 0}
        onClick={() => {
          restructure((i) => {
            const ids = [...i.elements, ...i.fins].map((e) => e.id);
            const [first] = i.elements;
            if (!first) return i;
            const fin = { id: nextId('fin', ids), afterId: first.id, depthTicks: 12 * IN };
            return { ...i, fins: [...i.fins, { ...fin, side: 'inside' as const }] };
          });
        }}
      >
        Add fin
      </Button>
    </Stack>
  );
}

function GlassInputs({ d, units }: { d: Draft<EntranceInput>; units: UnitSystem }) {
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
        label="Fixing (lites and transom)"
        data={[
          { value: 'u-channel', label: 'U-channel' },
          { value: 'clamps', label: 'Clamps' },
        ]}
        value={input.fixing}
        onPick={(fixing) => {
          setInput((i) => ({ ...i, fixing }));
        }}
      />
      <Pick
        label="Edgework"
        data={[
          { value: 'flat-polish', label: 'Flat polish' },
          { value: 'pencil', label: 'Pencil' },
        ]}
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
        elevation: drawElevationSvg(result, { units }),
        plan: drawPlanSvg(result),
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
  start: Start<EntranceInput>;
  units: UnitSystem;
  onTemplate: (id: string) => void;
  onCreated: (design: Design) => void;
}) {
  const d = useDesignDraft('entrance', start, {
    units,
    defaultRules: ENTRANCE_DEFAULT_RULES,
    parse,
    setField,
    onCreated,
  });
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const drawings = useDrawings(d.result, units);
  const { elements } = d.input;
  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="sm">
          <SaveBar d={d} />
          {start.template && (
            <Select
              label="Template"
              data={TEMPLATES.map((t) => ({ value: t.id, label: t.name }))}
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
            defaultValue={desktop ? ['opening', 'run', 'fins', 'glass'] : ['opening', 'run']}
          >
            <Accordion.Item value="opening">
              <Accordion.Control>Opening</Accordion.Control>
              <Accordion.Panel>
                <OpeningInputs d={d} />
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="run">
              <Accordion.Control>Doors and lites, left to right</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="xs">
                  {elements.map((e, i) => (
                    <ElementCard
                      key={e.id}
                      d={d}
                      e={e}
                      index={i}
                      last={i === elements.length - 1}
                    />
                  ))}
                  <Group gap="xs">
                    {KINDS.map(([kind, label]) => (
                      <Button
                        key={kind}
                        size="xs"
                        variant="default"
                        disabled={elements.length >= 20}
                        onClick={() => {
                          d.resetTexts();
                          d.setInput((i) => addElement(i, kind, i.elements.length));
                        }}
                      >
                        {`Add ${label}`}
                      </Button>
                    ))}
                  </Group>
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="fins">
              <Accordion.Control>Fins</Accordion.Control>
              <Accordion.Panel>
                <FinInputs d={d} />
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="glass">
              <Accordion.Control>Glass and fixing</Accordion.Control>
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
          drawings={[
            {
              value: 'elevation',
              label: 'Elevation',
              node: (
                <>
                  <Title order={5} mb={4}>
                    Front elevation
                  </Title>
                  {drawings && (
                    <Image src={svgSrc(drawings.elevation)} alt="Front elevation" bg="white" />
                  )}
                </>
              ),
            },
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
                      mah={320}
                      fit="contain"
                    />
                  )}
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

/** Pivot doors, sidelites, transoms, fins and sliders along one opening. */
export function EntranceDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const onCreated = useOpenSaved('/designs/entrance/$designId');
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const template = TEMPLATES.find((t) => t.id === wanted) ?? TEMPLATES[0];
  if (!template) return null;
  return (
    <Stack>
      <Title order={2}>{TITLE}</Title>
      <Designer
        key={template.id}
        start={{ template }}
        units={units}
        onTemplate={(id) => {
          void navigate({ to: '/designs/entrance', search: { template: id } });
        }}
        onCreated={onCreated}
      />
    </Stack>
  );
}

/** A saved entrance design, solved with its own rules snapshot. */
export function SavedEntrancePage() {
  const { designId } = useParams({ strict: false });
  const { data: design } = useSuspenseQuery(designQuery(designId ?? ''));
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const onCreated = useOpenSaved('/designs/entrance/$designId');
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
            void navigate({ to: '/designs/entrance', search: { template: id } });
          }}
          onCreated={onCreated}
        />
      ) : (
        <Alert color="red" title="This design cannot be opened">
          Its stored input is not a valid entrance.
        </Alert>
      )}
    </Stack>
  );
}
