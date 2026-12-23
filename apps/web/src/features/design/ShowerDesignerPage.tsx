import type { DesignResult, SolveContext, Template } from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  type ShowerInput,
} from '@openglazier/core/design-modules';
import { formatCut, formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { drawElevationSvg, drawPlanSvg } from '@openglazier/render';
import {
  Alert,
  Button,
  Grid,
  Image,
  Loader,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { companyQuery } from '../../api/endpoints.js';
import { ComingWithApi } from '../../routes/coming-soon.js';
import { Diagnostics } from './Diagnostics.js';
import { fieldsOf, parseField, setField, shapeOf, type ShowerField } from './shower-form.js';
import { useLiveSolve } from './useLiveSolve.js';
import { Viewer3D } from './Viewer3D.js';

const TEMPLATES = DESIGN_MODULES.shower.templates();
const IN = 8128;
const THICKNESSES = [IN / 4, (3 * IN) / 8, IN / 2];
const svgSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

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
  return (
    <Table.ScrollContainer minWidth={320}>
      <Table aria-label="Hardware" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Qty</Table.Th>
            <Table.Th>Panel</Table.Th>
            <Table.Th>Length</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {result.hardware.map((l) => (
            <Table.Tr key={`${l.sku}|${l.panelId ?? ''}`}>
              <Table.Td>{l.sku}</Table.Td>
              <Table.Td>{l.qty}</Table.Td>
              <Table.Td>{l.panelId ?? ''}</Table.Td>
              <Table.Td>
                {l.lengthTicks === undefined ? '' : formatMeasured(l.lengthTicks, 16, units)}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function Designer({
  template,
  units,
  onTemplate,
}: {
  template: Template<ShowerInput>;
  units: UnitSystem;
  onTemplate: (id: string) => void;
}) {
  const [input, setInput] = useState<ShowerInput>(template.input);
  // What the owner typed; untouched fields show the design's value in the install's units.
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const ctx = useMemo<SolveContext>(
    () => ({ rules: SHOWER_DEFAULT_RULES, catalog: GENERIC_SHOWER_CATALOG, units }),
    [units],
  );
  const live = useLiveSolve('shower', input, ctx);
  const result = live.result;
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
          <Select
            label="Template"
            data={TEMPLATES.map((t) => ({ value: t.id, label: t.name }))}
            value={template.id}
            allowDeselect={false}
            onChange={(id) => {
              if (id !== null) onTemplate(id);
            }}
          />
          {fieldsOf(input).map((f) => (
            <TextInput
              key={f.key}
              label={f.label}
              inputMode="decimal"
              value={
                texts[f.key] ?? (f.ticks === undefined ? '' : formatMeasured(f.ticks, 64, units))
              }
              error={errors[f.key]}
              onChange={(e) => {
                edit(f, e.currentTarget.value);
              }}
            />
          ))}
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
                setInput((i) => ({ ...i, glass: { ...i.glass, thicknessTicks: Number(v) } }));
            }}
          />
          <ComingWithApi action="Save" api="design" />
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Stack gap="sm">
          {result && <Viewer3D result={result} units={units} />}
          {drawings && (
            <>
              <Image src={svgSrc(drawings.elevation)} alt="Front elevation" bg="white" />
              <Image
                src={svgSrc(drawings.plan)}
                alt="Plan view"
                bg="white"
                mah={320}
                fit="contain"
              />
            </>
          )}
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 4 }}>
        <Stack gap="sm">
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
          <Text size="xs" c="dimmed" data-testid="result-hash">
            {live.hash ?? ''}
          </Text>
        </Stack>
      </Grid.Col>
    </Grid>
  );
}

/** The shower designer: template → site measures → live solve → 3D, drawings, cut list, hardware. */
export function ShowerDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const [first] = TEMPLATES;
  const template = TEMPLATES.find((t) => t.id === wanted) ?? first;
  if (!template) return null;
  return (
    <Stack>
      <Title order={2}>Shower designer</Title>
      <Designer
        key={template.id}
        template={template}
        units={units}
        onTemplate={(id) => {
          void navigate({ to: '/designs/shower', search: { template: id } });
        }}
      />
    </Stack>
  );
}
