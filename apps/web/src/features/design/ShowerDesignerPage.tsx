import type { Design } from '@openglazier/contracts';
import {
  DESIGN_MODULES,
  GENERIC_STYLE,
  SHOWER_DEFAULT_RULES,
  ShowerInput,
} from '@openglazier/core/design-modules';
import { formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { drawElevationSvg, drawPlanSvg } from '@openglazier/render';
import { Accordion, Alert, Grid, Image, Loader, Select, Stack, Title } from '@mantine/core';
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
  type Start,
} from './designer-shell.js';
import { useTemplateOptions, useWantedTemplate } from './templates.js';
import { FinishSelect } from './finish.js';
import { fieldsOf, fittingFields, setField, type ShowerSection } from './shower-form.js';

const TEMPLATES = DESIGN_MODULES.shower.templates();
const IN = 8128;
const THICKNESSES = [IN / 4, (3 * IN) / 8, IN / 2];
const SECTIONS: readonly [ShowerSection | 'hardware', string][] = [
  ['opening', 'Opening'],
  ['glass', 'Glass'],
  ['door', 'Door'],
  ['hardware', 'Hardware style'],
  ['fittings', 'Hardware locations'],
];
const parse = (raw: unknown) => {
  const r = ShowerInput.safeParse(raw);
  return r.success ? r.data : undefined;
};

function Designer({
  start,
  units,
  onTemplate,
  onCreated,
}: {
  start: Start<ShowerInput>;
  units: UnitSystem;
  onTemplate: (id: string) => void;
  onCreated: (design: Design) => void;
}) {
  const d = useDesignDraft('shower', start, {
    units,
    // shortcut: an unsaved design previews with the defaults, not the owner's hardware profile (the
    // server's answer wins on the first save); fetch the active rules when that preview matters.
    defaultRules: SHOWER_DEFAULT_RULES,
    parse,
    setField,
    onCreated,
  });
  const templateOptions = useTemplateOptions('shower', TEMPLATES);
  const { input, setInput, result } = d;
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const drawings = useMemo(
    () =>
      result && {
        elevation: drawElevationSvg(result, { units }),
        plan: drawPlanSvg(result),
      },
    [result, units],
  );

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
            defaultValue={
              desktop ? SECTIONS.flatMap(([v]) => (v === 'fittings' ? [] : [v])) : ['opening']
            }
          >
            {SECTIONS.map(([section, title]) => {
              const fields =
                section === 'fittings'
                  ? fittingFields(input)
                  : fieldsOf(input).filter((f) => f.section === section);
              if ((section === 'door' || section === 'fittings') && fields.length === 0)
                return null;
              return (
                <Accordion.Item key={section} value={section}>
                  <Accordion.Control>{title}</Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap="xs">
                      {fields.map((f) => (
                        <LengthInput key={f.key} d={d} f={f} />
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
                          data={[
                            ...new Map(
                              [GENERIC_STYLE, ...(d.rules.hardware?.styles ?? [])].map((s) => [
                                s.id,
                                { value: s.id, label: s.name },
                              ]),
                            ).values(),
                          ]}
                          value={
                            input.hardwareStyleId ??
                            d.rules.hardware?.defaultStyleId ??
                            GENERIC_STYLE.id
                          }
                          allowDeselect={false}
                          onChange={(v) => {
                            if (v !== null) setInput((i) => ({ ...i, hardwareStyleId: v }));
                          }}
                        />
                      )}
                      {section === 'hardware' && (
                        <FinishSelect
                          value={input.finish}
                          onChange={(finish) => {
                            setInput((i) => ({ ...i, finish }));
                          }}
                        />
                      )}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>
              );
            })}
          </Accordion>
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Views
          result={result}
          units={units}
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
          ]}
        />
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 4 }}>
        <ResultColumn d={d} />
      </Grid.Col>
    </Grid>
  );
}

/** The shower designer: template → site measures → live solve → 3D, drawings, price, cut list. */
export function ShowerDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const onCreated = useOpenSaved('/designs/shower/$designId');
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const template = useWantedTemplate(TEMPLATES, wanted, parse);
  if (!template) return <Loader />;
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
  const onCreated = useOpenSaved('/designs/shower/$designId');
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
