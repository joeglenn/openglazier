import type { Design } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  FlatGlassInput,
  Piece,
} from '@openglazier/core/design-modules';
import { EDGEWORK_KINDS, type EdgeworkKind } from '@openglazier/core/geometry';
import { formatMeasured, type UnitSystem } from '@openglazier/core/units';
import { drawElevationSvg, drawPanelSvg } from '@openglazier/render';
import {
  Accordion,
  Alert,
  Button,
  Grid,
  Group,
  Image,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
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
  type Draft,
  type Start,
} from './designer-shell.js';
import { flatApi, libraryQuery } from './flat-api.js';
import {
  addCutout,
  addHole,
  addLibraryPiece,
  addOutlet,
  addPiece,
  fieldsOf,
  setField,
  setShapeKind,
  type ShapeKind,
} from './flat-form.js';

const FLAT_TEMPLATES = DESIGN_MODULES['flat-glass'].templates();
const IN = 8128;
const THICKNESSES = [IN / 8, (3 * IN) / 16, IN / 4, (3 * IN) / 8, IN / 2, (3 * IN) / 4];
// SYNTHETIC glass types until the owner's price books name theirs. TODO(real-data)
const GLASS_TYPES = ['clear', 'low-iron', 'mirror', 'tinted', 'frosted'];
const SHAPES: readonly [ShapeKind, string][] = [
  ['rect', 'Rectangle'],
  ['circle', 'Circle'],
  ['arch-top', 'Arch top'],
  ['radius-corners', 'Radius corners'],
];
const FIXINGS = [
  { value: 'clips', label: 'Mirror clips' },
  { value: 'j-channel', label: 'J-channel' },
  { value: 'adhesive', label: 'Adhesive' },
];
const parse = (raw: unknown) => {
  const r = FlatGlassInput.safeParse(raw);
  return r.success ? r.data : undefined;
};
/** The list with the current value in it, so a stored value never shows blank. */
const withCurrent = (values: readonly string[], v: string) =>
  values.includes(v) ? values : [...values, v];

interface Glass {
  readonly type: string;
  readonly thicknessTicks: number;
}

function GlassControls({
  glass,
  edgework,
  units,
  onGlass,
  onEdgework,
}: {
  glass: Glass;
  edgework: EdgeworkKind | readonly EdgeworkKind[];
  units: UnitSystem;
  onGlass: (g: Glass) => void;
  onEdgework: (e: EdgeworkKind) => void;
}) {
  const thicknesses = withCurrent(THICKNESSES.map(String), String(glass.thicknessTicks));
  return (
    <>
      <Select
        label="Glass"
        data={withCurrent(GLASS_TYPES, glass.type)}
        value={glass.type}
        allowDeselect={false}
        onChange={(v) => {
          if (v !== null) onGlass({ ...glass, type: v });
        }}
      />
      <Select
        label="Thickness"
        data={thicknesses.map((t) => ({ value: t, label: formatMeasured(Number(t), 16, units) }))}
        value={String(glass.thicknessTicks)}
        allowDeselect={false}
        onChange={(v) => {
          if (v !== null) onGlass({ ...glass, thicknessTicks: Number(v) });
        }}
      />
      {typeof edgework === 'string' ? (
        <Select
          label="Edgework"
          data={EDGEWORK_KINDS}
          value={edgework}
          allowDeselect={false}
          onChange={(v) => {
            if (v !== null) onEdgework(v);
          }}
        />
      ) : (
        <Text size="sm">Edgework set per edge.</Text>
      )}
    </>
  );
}

type Wall = Extract<FlatGlassInput, { mode: 'wall' }>;
type Pieces = Extract<FlatGlassInput, { mode: 'pieces' }>;

function WallInputs({ d, input }: { d: Draft<FlatGlassInput>; input: Wall }) {
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const fields = fieldsOf(input);
  const set = (fn: (w: Wall) => Wall) => {
    d.setInput((i) => (i.mode === 'wall' ? fn(i) : i));
  };
  const count =
    typeof input.wall.panels === 'number' ? input.wall.panels : input.wall.panels.length;
  return (
    <Accordion
      multiple
      variant="separated"
      transitionDuration={0}
      defaultValue={desktop ? ['wall', 'outlets'] : ['wall']}
    >
      <Accordion.Item value="wall">
        <Accordion.Control>Wall</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="xs">
            {fields
              .filter((f) => f.section === 'wall')
              .map((f) => (
                <LengthInput key={f.key} d={d} f={f} />
              ))}
            <NumberInput
              label="Panels"
              description="Split equally, left to right."
              min={1}
              max={20}
              value={count}
              onChange={(v) => {
                if (typeof v === 'number' && v >= 1 && v <= 20)
                  set((w) => ({ ...w, wall: { ...w.wall, panels: v } }));
              }}
            />
            <Select
              label="Fixing"
              data={FIXINGS}
              value={input.wall.fixing}
              allowDeselect={false}
              onChange={(v) => {
                if (v !== null)
                  set((w) => ({ ...w, wall: { ...w.wall, fixing: v as Wall['wall']['fixing'] } }));
              }}
            />
            <GlassControls
              glass={input.glass}
              edgework={input.edgework}
              units={d.units}
              onGlass={(glass) => {
                set((w) => ({ ...w, glass }));
              }}
              onEdgework={(edgework) => {
                set((w) => ({ ...w, edgework }));
              }}
            />
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value="outlets">
        <Accordion.Control>{`Outlets (${String(input.wall.outlets.length)})`}</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="xs">
            {input.wall.outlets.map((o, i) => (
              <Stack key={o.id} gap={4}>
                {fields
                  .filter((f) => f.key.startsWith(`wall.outlets.${String(i)}.`))
                  .map((f) => (
                    <LengthInput key={f.key} d={d} f={f} />
                  ))}
                <Group gap="xs">
                  <Text size="sm">{o.kind === 'single-gang' ? 'Single gang' : 'Double gang'}</Text>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    onClick={() => {
                      d.resetTexts(); // keys are positions: they shift
                      set((w) => ({
                        ...w,
                        wall: { ...w.wall, outlets: w.wall.outlets.filter((x) => x.id !== o.id) },
                      }));
                    }}
                  >
                    {`Remove ${o.id}`}
                  </Button>
                </Group>
              </Stack>
            ))}
            <Group gap="xs">
              {(['single-gang', 'double-gang'] as const).map((kind) => (
                <Button
                  key={kind}
                  size="xs"
                  variant="default"
                  onClick={() => {
                    d.setInput((i) => addOutlet(i, kind));
                  }}
                >
                  {kind === 'single-gang' ? 'Add single outlet' : 'Add double outlet'}
                </Button>
              ))}
            </Group>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

function PieceInputs({ d, input }: { d: Draft<FlatGlassInput>; input: Pieces }) {
  const desktop = useMediaQuery(DESKTOP, false, { getInitialValueInEffect: false });
  const queryClient = useQueryClient();
  const library = useQuery(libraryQuery);
  const toLibrary = useMutation({
    mutationFn: (p: Piece) => flatApi.saveToLibrary({ name: p.label ?? p.id, piece: p }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: libraryQuery.queryKey }),
  });
  const fields = fieldsOf(input);
  const onPiece = (index: number, fn: (p: Piece) => Piece) => {
    d.setInput((i) =>
      i.mode === 'pieces' ? { ...i, pieces: i.pieces.map((p, j) => (j === index ? fn(p) : p)) } : i,
    );
  };
  // Keys are positions: removing anything shifts them, so typed texts are dropped.
  const remove = (fn: (i: Pieces) => Pieces) => {
    d.resetTexts();
    d.setInput((i) => (i.mode === 'pieces' ? fn(i) : i));
  };
  return (
    <Stack gap="sm">
      <Accordion
        multiple
        variant="separated"
        transitionDuration={0}
        defaultValue={
          desktop ? input.pieces.map((p) => p.id) : input.pieces.slice(0, 1).map((p) => p.id)
        }
      >
        {input.pieces.map((p, i) => (
          <Accordion.Item key={p.id} value={p.id}>
            <Accordion.Control>{`Piece ${p.label ?? p.id}${p.qty > 1 ? ` × ${String(p.qty)}` : ''}`}</Accordion.Control>
            <Accordion.Panel>
              <Stack gap="xs">
                {p.shape.kind === 'custom' ? (
                  <Text size="sm">
                    {`Custom outline, ${String(p.shape.outer.vertices.length)} corners${input.source ? ` from ${input.source.fileName}` : ''}. Edit it in the source drawing.`}
                  </Text>
                ) : (
                  <Select
                    label="Shape"
                    data={SHAPES.map(([value, label]) => ({ value, label }))}
                    value={p.shape.kind}
                    allowDeselect={false}
                    onChange={(v) => {
                      if (v === null) return;
                      d.resetTexts();
                      d.setInput((x) => setShapeKind(x, i, v));
                    }}
                  />
                )}
                {fields
                  .filter((f) => f.section === `pieces.${String(i)}`)
                  .map((f) => (
                    <LengthInput key={f.key} d={d} f={f} />
                  ))}
                <NumberInput
                  label="Quantity"
                  min={1}
                  max={50}
                  value={p.qty}
                  onChange={(v) => {
                    if (typeof v === 'number' && v >= 1 && v <= 50)
                      onPiece(i, (x) => ({ ...x, qty: v }));
                  }}
                />
                {p.shape.kind !== 'custom' && (
                  <Select
                    label="Sizes are"
                    data={[
                      { value: 'glass', label: 'Glass sizes' },
                      { value: 'opening', label: 'Opening sizes (clearance taken off)' },
                    ]}
                    value={p.sizeFrom}
                    allowDeselect={false}
                    onChange={(v) => {
                      if (v === 'glass' || v === 'opening')
                        onPiece(i, (x) => ({ ...x, sizeFrom: v }));
                    }}
                  />
                )}
                <GlassControls
                  glass={p.glass}
                  edgework={p.edgework}
                  units={d.units}
                  onGlass={(glass) => {
                    onPiece(i, (x) => ({ ...x, glass }));
                  }}
                  onEdgework={(edgework) => {
                    onPiece(i, (x) => ({ ...x, edgework }));
                  }}
                />
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      d.setInput((x) => addHole(x, i));
                    }}
                  >
                    Add hole
                  </Button>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      d.setInput((x) => addCutout(x, i));
                    }}
                  >
                    Add cut-out
                  </Button>
                  {[...p.features, ...p.cutouts].map((f) => (
                    <Button
                      key={f.id}
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      onClick={() => {
                        remove((x) => ({
                          ...x,
                          pieces: x.pieces.map((q, j) =>
                            j === i
                              ? {
                                  ...q,
                                  features: q.features.filter((g) => g.id !== f.id),
                                  cutouts: q.cutouts.filter((g) => g.id !== f.id),
                                }
                              : q,
                          ),
                        }));
                      }}
                    >
                      {`Remove ${f.id}`}
                    </Button>
                  ))}
                </Group>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    loading={toLibrary.isPending && toLibrary.variables.id === p.id}
                    onClick={() => {
                      toLibrary.mutate(p);
                    }}
                  >
                    Save to library
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    color="red"
                    disabled={input.pieces.length === 1}
                    onClick={() => {
                      remove((x) => ({ ...x, pieces: x.pieces.filter((q) => q.id !== p.id) }));
                    }}
                  >
                    Remove piece
                  </Button>
                </Group>
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
      <Group gap="xs" align="flex-end">
        <Button
          variant="default"
          disabled={input.pieces.length >= 50}
          onClick={() => {
            d.setInput((x) => addPiece(x, 'rect'));
          }}
        >
          Add piece
        </Button>
        <Select
          aria-label="Add from library"
          placeholder="Add from library"
          data={(library.data ?? []).map((l) => ({ value: l.id, label: l.name }))}
          value={null}
          disabled={input.pieces.length >= 50}
          nothingFoundMessage="The library is empty"
          onChange={(id) => {
            const item = library.data?.find((l) => l.id === id);
            const piece = item && Piece.safeParse(item.piece);
            if (piece?.success) d.setInput((x) => addLibraryPiece(x, piece.data));
          }}
        />
      </Group>
    </Stack>
  );
}

function useDrawings(result: DesignResult | null, units: UnitSystem) {
  return useMemo(
    () =>
      result && {
        elevation: drawElevationSvg(result, { units }),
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
  start: Start<FlatGlassInput>;
  units: UnitSystem;
  onTemplate: (id: string) => void;
  onCreated: (design: Design) => void;
}) {
  const d = useDesignDraft('flat-glass', start, {
    units,
    defaultRules: DESIGN_DEFAULT_RULES,
    parse,
    setField,
    onCreated,
  });
  const drawings = useDrawings(d.result, units);
  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="sm">
          <SaveBar d={d} />
          {start.template && (
            <Select
              label="Template"
              data={FLAT_TEMPLATES.map((t) => ({ value: t.id, label: t.name }))}
              value={start.template.id}
              allowDeselect={false}
              onChange={(id) => {
                if (id !== null) onTemplate(id);
              }}
            />
          )}
          {d.input.mode === 'wall' ? (
            <WallInputs d={d} input={d.input} />
          ) : (
            <PieceInputs d={d} input={d.input} />
          )}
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

function useOnCreated() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (design: Design) => {
    queryClient.setQueryData(designQuery(design.id).queryKey, design);
    void navigate({
      to: '/designs/flat-glass/$designId',
      params: { designId: design.id },
      replace: true,
    });
  };
}

/** Lites, mirrors, tabletops, shelves, and glass/mirror walls and backsplashes split into panels. */
export function FlatGlassDesignerPage() {
  const { template: wanted } = useSearch({ strict: false });
  const navigate = useNavigate();
  const onCreated = useOnCreated();
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const template = FLAT_TEMPLATES.find((t) => t.id === wanted) ?? FLAT_TEMPLATES[0];
  if (!template) return null;
  return (
    <Stack>
      <Title order={2}>Flat-glass designer</Title>
      <Designer
        key={template.id}
        start={{ template }}
        units={units}
        onTemplate={(id) => {
          void navigate({ to: '/designs/flat-glass', search: { template: id } });
        }}
        onCreated={onCreated}
      />
    </Stack>
  );
}

/** A saved flat-glass design (an imported DXF opens here), solved with its own rules snapshot. */
export function SavedFlatGlassPage() {
  const { designId } = useParams({ strict: false });
  const { data: design } = useSuspenseQuery(designQuery(designId ?? ''));
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const onCreated = useOnCreated();
  const navigate = useNavigate();
  const input = parse(design.input);
  return (
    <Stack>
      <Title order={2}>Flat-glass designer</Title>
      {input ? (
        <Designer
          key={design.id}
          start={{ opened: { design, input } }}
          units={units}
          onTemplate={(id) => {
            void navigate({ to: '/designs/flat-glass', search: { template: id } });
          }}
          onCreated={onCreated}
        />
      ) : (
        <Alert color="red" title="This design cannot be opened">
          Its stored input is not valid flat glass.
        </Alert>
      )}
    </Stack>
  );
}
