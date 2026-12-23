import type { Design, DesignCreate } from '@openglazier/contracts';
import {
  RuleSet,
  type DesignResult,
  type SolveContext,
  type Template,
} from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  GENERIC_STYLE,
  SHOWER_DEFAULT_RULES,
  ShowerInput,
} from '@openglazier/core/design-modules';
import { formatCut, formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { drawElevationSvg, drawPlanSvg } from '@openglazier/render';
import {
  Accordion,
  Alert,
  Box,
  Button,
  Grid,
  Group,
  Image,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { designApi, designQuery, designsQuery, downloadDxf } from './api.js';
import { Diagnostics } from './Diagnostics.js';
import { PricePanel } from './PricePanel.js';
import {
  fieldsOf,
  parseField,
  setField,
  shapeOf,
  type ShowerField,
  type ShowerSection,
} from './shower-form.js';
import { useLiveSolve } from './useLiveSolve.js';
import { Viewer3D } from './Viewer3D.js';

const TEMPLATES = DESIGN_MODULES.shower.templates();
const IN = 8128;
const THICKNESSES = [IN / 4, (3 * IN) / 8, IN / 2];
const svgSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const SECTIONS: readonly [ShowerSection | 'hardware', string][] = [
  ['opening', 'Opening'],
  ['glass', 'Glass'],
  ['door', 'Door'],
  ['hardware', 'Hardware style'],
];
const VIEWS = [
  { value: '3d', label: '3D' },
  { value: 'elevation', label: 'Elevation' },
  { value: 'plan', label: 'Plan' },
];
/** Mantine's md breakpoint: wider screens show every view and open every input section. */
const DESKTOP = '(min-width: 62em)';

function CutList({ result, units }: { result: DesignResult; units: UnitSystem }) {
  return (
    <Table.ScrollContainer minWidth={320}>
      <Table aria-label="Cut list" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Panel</Table.Th>
            <Table.Th>Width</Table.Th>
            <Table.Th>Height</Table.Th>
            <Table.Th>Shape</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {result.panels.map((p) => {
            const notches = p.features.filter((f) => f.kind === 'notch').length;
            return (
              <Table.Tr key={p.id}>
                <Table.Td>{`${p.id} (${p.role})`}</Table.Td>
                {/* formatCut rounds down: a printed cut size is never oversize. */}
                <Table.Td>{formatCut(p.cutSize.widthTicks, 16, units)}</Table.Td>
                <Table.Td>{formatCut(p.cutSize.heightTicks, 16, units)}</Table.Td>
                <Table.Td>
                  {shapeOf(p)}
                  {notches > 0 && `, ${String(notches)} notch${notches > 1 ? 'es' : ''}`}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function Bom({ result, units }: { result: DesignResult; units: UnitSystem }) {
  const lengths = result.hardware.some((l) => l.lengthTicks !== undefined);
  return (
    <Table.ScrollContainer minWidth={320}>
      <Table aria-label="Hardware" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Qty</Table.Th>
            <Table.Th>Panel</Table.Th>
            {lengths && <Table.Th>Length</Table.Th>}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {result.hardware.map((l) => (
            <Table.Tr key={`${l.sku}|${l.panelId ?? ''}`}>
              <Table.Td>{l.sku}</Table.Td>
              <Table.Td>{l.qty}</Table.Td>
              <Table.Td>{l.panelId ?? ''}</Table.Td>
              {lengths && (
                <Table.Td>
                  {l.lengthTicks === undefined ? '' : formatMeasured(l.lengthTicks, 16, units)}
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** A new design from `template`, or the stored design `opened`. */
type Start =
  | { readonly template: Template<ShowerInput>; readonly opened?: undefined }
  | { readonly template?: undefined; readonly opened: { design: Design; input: ShowerInput } };

function Designer({
  start,
  units,
  onTemplate,
  onCreated,
}: {
  start: Start;
  units: UnitSystem;
  onTemplate: (id: string) => void;
  onCreated: (design: Design) => void;
}) {
  const [input, setInput] = useState<ShowerInput>(
    start.opened ? start.opened.input : start.template.input,
  );
  const [name, setName] = useState(start.opened ? start.opened.design.name : start.template.name);
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const [view, setView] = useState('3d');
  // What the owner typed; untouched fields show the design's value in the install's units.
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  // The server's copy after a save; `savedInput` is the input it holds.
  const [saved, setSaved] = useState<{ design: Design; input: ShowerInput } | null>(
    start.opened ?? null,
  );
  const [conflict, setConflict] = useState(false);
  const rules = useMemo(
    // A saved design solves with its own rules snapshot, as the server does.
    () => (saved ? RuleSet.parse(saved.design.rules) : SHOWER_DEFAULT_RULES),
    [saved],
  );
  const ctx = useMemo<SolveContext>(
    () => ({ rules, catalog: GENERIC_SHOWER_CATALOG, units }),
    [rules, units],
  );
  const live = useLiveSolve('shower', input, ctx);
  const queryClient = useQueryClient();
  const dirty = saved?.input !== input || saved.design.name !== name.trim();
  // The server result wins when it disagrees with the browser's, until the next edit.
  const mismatch = !dirty && saved.design.clientHashMatches === false;
  const result = mismatch ? (saved.design.result as unknown as DesignResult) : live.result;
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (body: { input: ShowerInput; clientHash?: string }) => {
      const json = body.input as unknown as DesignCreate['input']; // ShowerInput is plain JSON
      const hash = body.clientHash === undefined ? {} : { clientHash: body.clientHash };
      const named = { name: name.trim(), input: json, ...hash };
      return saved
        ? designApi.update(saved.design.id, { version: saved.design.version, ...named })
        : designApi.create({ moduleId: 'shower', ...named });
    },
    onSuccess: (design, body) => {
      setSaved({ design, input: body.input });
      setConflict(false);
      void queryClient.invalidateQueries({ queryKey: designsQuery.queryKey, exact: true });
      if (!saved) onCreated(design);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
    },
  });
  const reload = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (id: string) => designApi.get(id),
    onSuccess: (design) => {
      const parsed = ShowerInput.safeParse(design.input);
      const next = parsed.success ? parsed.data : input;
      setInput(next);
      setName(design.name);
      setTexts({});
      setErrors({});
      setSaved({ design, input: next });
      setConflict(false);
    },
  });
  const dxf = useMutation({ meta: { inlineErrors: true }, mutationFn: downloadDxf });
  const drawings = useMemo(
    () =>
      result && {
        elevation: drawElevationSvg(result, { units }),
        plan: drawPlanSvg(result),
      },
    [result, units],
  );
  const blocking = result?.diagnostics.filter((d) => d.severity === 'error').length ?? 0;

  function edit(f: ShowerField, text: string) {
    setTexts((t) => ({ ...t, [f.key]: text }));
    const parsed = parseField(text, units, f.optional);
    if ('error' in parsed) {
      setErrors((e) => ({ ...e, [f.key]: parsed.error }));
      return; // the design keeps its last good value
    }
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== f.key)));
    setInput((i) => setField(i, f.key, parsed.ticks));
  }

  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="sm">
          <TextInput
            label="Design name"
            value={name}
            error={name.trim() === '' ? 'Give the design a name' : undefined}
            maxLength={120}
            onChange={(e) => {
              setName(e.currentTarget.value);
            }}
          />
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
            defaultValue={desktop ? SECTIONS.map(([v]) => v) : ['opening']}
          >
            {SECTIONS.map(([section, title]) => {
              const fields = fieldsOf(input).filter((f) => f.section === section);
              if (section === 'door' && fields.length === 0) return null;
              return (
                <Accordion.Item key={section} value={section}>
                  <Accordion.Control>{title}</Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap="xs">
                      {fields.map((f) => (
                        <TextInput
                          key={f.key}
                          label={f.label}
                          description={f.description}
                          placeholder={f.placeholder}
                          inputMode="decimal"
                          value={
                            texts[f.key] ??
                            (f.ticks === undefined ? '' : formatMeasured(f.ticks, 64, units))
                          }
                          error={errors[f.key]}
                          onChange={(e) => {
                            edit(f, e.currentTarget.value);
                          }}
                        />
                      ))}
                      {section === 'glass' && (
                        <Select
                          label="Glass thickness"
                          data={THICKNESSES.map((t) => ({
                            value: String(t),
                            label: formatMeasured(t, 16, units),
                          }))}
                          value={String(input.glass.thicknessTicks)}
                          allowDeselect={false}
                          onChange={(v) => {
                            if (v !== null)
                              setInput((i) => ({
                                ...i,
                                glass: { ...i.glass, thicknessTicks: Number(v) },
                              }));
                          }}
                        />
                      )}
                      {section === 'hardware' && (
                        <Select
                          label="Style"
                          description="Hinges, clamps and pull in one finish."
                          data={[{ value: GENERIC_STYLE.id, label: GENERIC_STYLE.name }]}
                          value={input.hardwareStyleId ?? GENERIC_STYLE.id}
                          allowDeselect={false}
                          onChange={(v) => {
                            if (v !== null) setInput((i) => ({ ...i, hardwareStyleId: v }));
                          }}
                        />
                      )}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>
              );
            })}
          </Accordion>
          <Group gap="xs">
            <Button
              disabled={!dirty || live.pending || name.trim() === ''}
              loading={save.isPending}
              onClick={() => {
                save.mutate({ input, ...(live.hash === null ? {} : { clientHash: live.hash }) });
              }}
            >
              {saved && !dirty ? 'Saved' : 'Save'}
            </Button>
            <Button
              variant="default"
              disabled={!saved || dirty}
              loading={dxf.isPending}
              onClick={() => {
                if (saved) dxf.mutate(saved.design.id);
              }}
            >
              Download DXF
            </Button>
          </Group>
          {saved && dirty && (
            <Text size="xs" c="dimmed">
              The DXF is of the last save.
            </Text>
          )}
          {conflict && saved && (
            <Alert color="red" title="Changed elsewhere — reload">
              <Stack gap="xs" align="flex-start">
                This design was changed on another device. Reload it, then reapply your edits.
                <Button
                  size="xs"
                  loading={reload.isPending}
                  onClick={() => {
                    reload.mutate(saved.design.id);
                  }}
                >
                  Reload
                </Button>
              </Stack>
            </Alert>
          )}
          {[save, reload, dxf].map(
            (m, i) =>
              m.error &&
              !(m === save && conflict) && (
                <Alert key={i} color="red" title="That did not work">
                  {errorMessage(m.error)}
                </Alert>
              ),
          )}
          {mismatch && (
            <Alert color="yellow" title="Developer warning: result hash mismatch">
              {`The server's result (${saved.design.resultHash}) differs from this browser's (${live.hash ?? '?'}). Showing the server's result; this is a bug to report.`}
            </Alert>
          )}
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 6 }}>
        <Stack gap="sm">
          <SegmentedControl
            hiddenFrom="md"
            fullWidth
            aria-label="View"
            data={VIEWS}
            value={view}
            onChange={setView}
          />
          {/* A phone shows one view at a time; wider screens show all three. */}
          <Box display={{ base: view === '3d' ? 'block' : 'none', md: 'block' }}>
            <Title order={5} mb={4}>
              3D view
            </Title>
            {result && (
              <Viewer3D result={result} units={units} height="clamp(320px, 60vh, 720px)" />
            )}
          </Box>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <Box display={{ base: view === 'elevation' ? 'block' : 'none', md: 'block' }}>
              <Title order={5} mb={4}>
                Front elevation
              </Title>
              {drawings && (
                <Image src={svgSrc(drawings.elevation)} alt="Front elevation" bg="white" />
              )}
            </Box>
            <Box display={{ base: view === 'plan' ? 'block' : 'none', md: 'block' }}>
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
            </Box>
          </SimpleGrid>
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="sm">
          <PricePanel price={saved?.design.price ?? null} stale={dirty} />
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
            {blocking > 0 && (
              <Alert color="red" variant="filled" title="Blocking">
                {`${String(blocking)} problem${blocking > 1 ? 's' : ''} to fix before ordering glass`}
              </Alert>
            )}
            {result && <Diagnostics list={result.diagnostics} />}
          </Stack>
          <Title order={4}>Cut list</Title>
          {result && <CutList result={result} units={units} />}
          <Title order={4}>Hardware</Title>
          {result && <Bom result={result} units={units} />}
          <details>
            <summary>Details</summary>
            <Text size="xs" c="dimmed">
              Result hash:{' '}
              <span data-testid="result-hash">
                {(mismatch ? saved.design.resultHash : live.hash) ?? ''}
              </span>
            </Text>
          </details>
        </Stack>
      </Grid.Col>
    </Grid>
  );
}

function useOnCreated() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (design: Design) => {
    queryClient.setQueryData(designQuery(design.id).queryKey, design);
    void navigate({
      to: '/designs/shower/$designId',
      params: { designId: design.id },
      replace: true,
    });
  };
}

/** The shower designer: template → site measures → live solve → 3D, drawings, price, cut list. */
export function ShowerDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const onCreated = useOnCreated();
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const [first] = TEMPLATES;
  const template = TEMPLATES.find((t) => t.id === wanted) ?? first;
  if (!template) return null;
  return (
    <Stack>
      <Title order={2}>Shower designer</Title>
      <Designer
        key={template.id}
        start={{ template }}
        units={units}
        onTemplate={(id) => {
          void navigate({ to: '/designs/shower', search: { template: id } });
        }}
        onCreated={onCreated}
      />
    </Stack>
  );
}

/** A saved shower design, solved with its own rules snapshot. */
export function SavedShowerPage() {
  const { designId } = useParams({ strict: false });
  const { data: design } = useSuspenseQuery(designQuery(designId ?? ''));
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const onCreated = useOnCreated();
  const navigate = useNavigate();
  const parsed = ShowerInput.safeParse(design.input);
  return (
    <Stack>
      <Title order={2}>Shower designer</Title>
      {parsed.success ? (
        <Designer
          key={design.id}
          start={{ opened: { design, input: parsed.data } }}
          units={units}
          onTemplate={(id) => {
            void navigate({ to: '/designs/shower', search: { template: id } });
          }}
          onCreated={onCreated}
        />
      ) : (
        <Alert color="red" title="This design cannot be opened">
          Its stored input is not a valid shower.
        </Alert>
      )}
    </Stack>
  );
}
