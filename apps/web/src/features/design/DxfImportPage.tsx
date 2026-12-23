import { DXF_MAX_BYTES, type DesignCreate, type DxfPreviewDto } from '@openglazier/contracts';
import type { DesignResult } from '@openglazier/core/design-engine';
import type { UnitSystem } from '@openglazier/core/units';
import {
  DxfImportProfile,
  LASER_MEASURE_PROFILE,
  OPENGLAZIER_DXF_PROFILE,
  UNIT_TICKS,
  drawPanelSvg,
  readGroups,
  toPaths,
} from '@openglazier/render';
import {
  Alert,
  Button,
  FileInput,
  Grid,
  Group,
  Image,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { designApi, designQuery, designsQuery } from './api.js';
import { CutList, svgSrc } from './designer-shell.js';
import { drawDxfSvg, locationsOf } from './dxf-drawing.js';
import { flatApi, profilesQuery } from './flat-api.js';

const BUILT_IN = [
  {
    value: 'builtin:laser',
    label: 'Laser measure (Flexijet / Proliner)',
    profile: LASER_MEASURE_PROFILE,
  },
  { value: 'builtin:openglazier', label: 'OpenGlazier DXF', profile: OPENGLAZIER_DXF_PROFILE },
] as const;
const ROLES = [
  { value: 'outline', label: 'Outline' },
  { value: 'holes', label: 'Drilled holes' },
  { value: 'cutouts', label: 'Cut-outs' },
  { value: 'ignore', label: 'Ignore' },
];
const UNITS = [
  { value: 'in', label: 'Inches' },
  { value: 'ft', label: 'Feet' },
  { value: 'mm', label: 'Millimetres' },
  { value: 'cm', label: 'Centimetres' },
  { value: 'm', label: 'Metres' },
];
/** What each reader finding means, in the owner's words; the message says where. */
const TITLES: Readonly<Record<string, string>> = {
  DXF_UNITS_UNKNOWN: 'Choose the units',
  DXF_OPEN_LOOP: 'An outline is not closed',
  DXF_CORNER_EXTENDED: 'A corner was joined',
  DXF_NOT_FLAT: 'The drawing is not flat',
  DXF_BRANCHING: 'Lines branch',
  DXF_SPLINE_APPROXIMATED: 'A curve was approximated',
  DXF_SPLINE_UNSUPPORTED: 'A curve could not be read',
  DXF_ENTITY_UNSUPPORTED: 'Something in the file was skipped',
  DXF_DEGENERATE_ENTITY: 'A zero-size shape was skipped',
  DXF_BLOCK_MISSING: 'A block is missing',
  DXF_TOO_LARGE: 'A shape is too large',
  DXF_TOO_MANY_VERTICES: 'An outline has too many points',
  DXF_TOO_MANY_PIECES: 'Too many outlines',
};
const COLOUR = { error: 'red', warning: 'yellow', info: 'blue' } as const;
const RANK = { error: 0, warning: 1, info: 2 } as const;

/** The file as drawn, read in the browser so an open outline still shows where it is open. */
function useDrawing(file: File | null, fileNo: number, preview: DxfPreviewDto | undefined) {
  const text = useQuery({
    queryKey: ['dxf-text', fileNo],
    queryFn: file ? () => file.text() : skipToken,
    staleTime: Infinity,
  });
  const paths = useMemo(() => {
    if (text.data === undefined) return null;
    try {
      // shortcut: parses on the main thread (≤ 10 MB); move into the design worker if it stalls.
      return toPaths(readGroups(text.data)).paths;
    } catch {
      return null; // the preview's 422 says why
    }
  }, [text.data]);
  return useMemo(() => {
    if (!paths || !preview) return '';
    const roles = Object.fromEntries(preview.layers.map((l) => [l.name, l.role]));
    const scale = UNIT_TICKS[preview.units.used ?? 'in'];
    return drawDxfSvg(paths, roles, scale, locationsOf(preview.diagnostics));
  }, [paths, preview]);
}

function Panels({ result, units }: { result: DesignResult; units: UnitSystem }) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
      {result.panels.map((p) => (
        <Image
          key={p.id}
          src={svgSrc(drawPanelSvg(p, { units, showCutouts: true }))}
          alt={`Panel ${p.id}`}
          bg="white"
        />
      ))}
    </SimpleGrid>
  );
}

/** Upload → preview with diagnostics → layer roles and units → Create design (flat glass). */
export function DxfImportPage() {
  const units = useQuery(companyQuery).data?.units ?? 'imperial';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saved = useQuery(profilesQuery);
  const [file, setFile] = useState<File | null>(null);
  const [fileNo, setFileNo] = useState(0);
  const [picked, setPicked] = useState<string>(BUILT_IN[0].value);
  const [profile, setProfile] = useState<DxfImportProfile>(BUILT_IN[0].profile);
  const [profileName, setProfileName] = useState('');
  const tooBig = file !== null && file.size > DXF_MAX_BYTES;

  const preview = useQuery({
    queryKey: ['dxf-preview', fileNo, profile],
    queryFn: file && !tooBig ? () => flatApi.preview(file, profile) : skipToken,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: false,
  });
  // Not the last file's preview once the file is gone or refused.
  const data = file && !tooBig && !preview.isError ? preview.data : undefined;
  const drawing = useDrawing(file, fileNo, data);
  const diagnostics = (data?.diagnostics ?? []).toSorted(
    (a, b) => RANK[a.severity] - RANK[b.severity],
  );
  const unitsUnknown = diagnostics.some((d) => d.code === 'DXF_UNITS_UNKNOWN');
  const result = data?.result as DesignResult | null | undefined;

  const saveProfile = useMutation({
    mutationFn: () => flatApi.saveProfile({ name: profileName.trim(), profile }),
    onSuccess: (dto) => {
      queryClient.setQueryData(profilesQuery.queryKey, (old = []) => [...old, dto]);
      setPicked(`saved:${dto.id}`);
      setProfileName('');
    },
  });
  const create = useMutation({
    mutationFn: ({ fileName, input }: { fileName: string; input: DesignCreate['input'] }) =>
      designApi.create({
        moduleId: 'flat-glass',
        name: fileName.replace(/\.dxf$/i, '') || 'Imported DXF',
        input,
      }),
    onSuccess: (design) => {
      queryClient.setQueryData(designQuery(design.id).queryKey, design);
      void queryClient.invalidateQueries({ queryKey: designsQuery.queryKey, exact: true });
      void navigate({ to: '/designs/flat-glass/$designId', params: { designId: design.id } });
    },
  });

  function pickProfile(value: string) {
    const builtIn = BUILT_IN.find((b) => b.value === value);
    const stored = saved.data?.find((s) => `saved:${s.id}` === value);
    const parsed = builtIn ? builtIn.profile : DxfImportProfile.safeParse(stored?.profile).data;
    if (!parsed) return;
    setPicked(value);
    setProfile(parsed);
  }
  // shortcut: the layer name becomes a profile glob, so a layer named with `*` matches more.
  function setRole(layer: string, role: DxfImportProfile['defaultRole']) {
    setProfile((p) => ({
      ...p,
      layers: [{ match: layer, role }, ...p.layers.filter((l) => l.match !== layer)],
    }));
  }

  const readError = preview.error instanceof ApiError && preview.error.status === 422;
  return (
    <Stack>
      <Title order={2}>Import a DXF</Title>
      <Grid>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack gap="sm">
            <FileInput
              label="DXF file"
              description="A .dxf up to 10 MB."
              accept=".dxf,application/dxf,image/vnd.dxf"
              value={file}
              error={tooBig ? 'The file is larger than 10 MB.' : undefined}
              onChange={(f) => {
                setFile(f);
                setFileNo((n) => n + 1);
              }}
            />
            <Text size="xs" c="dimmed">
              FlexiCAD: export with “Turn all elements to horizontal” and “Project elements to Z=0”,
              and explode splines. Proliner: Output “Contours”, Format “Lines &amp; Arcs” or “2D
              Polylines”.
            </Text>
            <Select
              label="Profile"
              description="Which layers are outlines, holes and cut-outs."
              data={[
                {
                  group: 'Built in',
                  items: BUILT_IN.map(({ value, label }) => ({ value, label })),
                },
                {
                  group: 'Saved',
                  items: (saved.data ?? []).map((s) => ({ value: `saved:${s.id}`, label: s.name })),
                },
              ]}
              value={picked}
              allowDeselect={false}
              onChange={(v) => {
                if (v !== null) pickProfile(v);
              }}
            />
            <Select
              label="Units"
              description={
                data
                  ? `The file says: ${data.units.declared ?? 'nothing'}.`
                  : 'What the file’s numbers are.'
              }
              data={[{ value: 'auto', label: 'As the file says' }, ...UNITS]}
              value={profile.units}
              error={unitsUnknown ? 'The file does not say; choose the units.' : undefined}
              allowDeselect={false}
              onChange={(v) => {
                if (v !== null)
                  setProfile((p) => ({ ...p, units: v as DxfImportProfile['units'] }));
              }}
            />
            <Group gap="xs" align="flex-end">
              <TextInput
                label="Profile name"
                value={profileName}
                maxLength={120}
                onChange={(e) => {
                  setProfileName(e.currentTarget.value);
                }}
              />
              <Button
                variant="default"
                disabled={profileName.trim() === ''}
                loading={saveProfile.isPending}
                onClick={() => {
                  saveProfile.mutate();
                }}
              >
                Save as profile
              </Button>
            </Group>
            <Button
              disabled={!data?.input || preview.isFetching}
              loading={create.isPending}
              onClick={() => {
                if (data?.input)
                  create.mutate({ fileName: data.source.fileName, input: data.input });
              }}
            >
              Create design
            </Button>
            {data && !data.input && (
              <Text size="xs" c="dimmed">
                Fix the problems below to create the design.
              </Text>
            )}
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Stack gap="sm" aria-live="polite">
            {preview.error && (
              <Alert
                color="red"
                title={readError ? "This file can't be read" : 'That did not work'}
              >
                {errorMessage(preview.error)}
                {readError && ' Export a DXF from your measuring software and try again.'}
              </Alert>
            )}
            {data && (
              <>
                {diagnostics.map((d, i) => (
                  <Alert
                    key={`${d.code}-${String(i)}`}
                    color={COLOUR[d.severity]}
                    title={TITLES[d.code] ?? d.code}
                  >
                    {d.message}{' '}
                    <Text span size="xs" c="dimmed">
                      {d.code}
                    </Text>
                  </Alert>
                ))}
                <Title order={4}>Drawing</Title>
                {drawing && (
                  <Image src={svgSrc(drawing)} alt="Drawing" bg="white" mah={480} fit="contain" />
                )}
                <Title order={4}>Layers</Title>
                <Table.ScrollContainer minWidth={360}>
                  <Table aria-label="Layers" striped>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Layer</Table.Th>
                        <Table.Th>Entities</Table.Th>
                        <Table.Th>Role</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {data.layers.map((l) => (
                        <Table.Tr key={l.name}>
                          <Table.Td>{l.name}</Table.Td>
                          <Table.Td>
                            {Object.entries(l.entities)
                              .map(([type, n]) => `${type} ${String(n)}`)
                              .join(', ')}
                          </Table.Td>
                          <Table.Td>
                            <Select
                              aria-label={`Role of ${l.name}`}
                              data={ROLES}
                              value={l.role}
                              allowDeselect={false}
                              onChange={(v) => {
                                if (v !== null)
                                  setRole(l.name, v as DxfImportProfile['defaultRole']);
                              }}
                            />
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
                {result && (
                  <>
                    <Title order={4}>Panels</Title>
                    <Panels result={result} units={units} />
                    <CutList result={result} units={units} />
                  </>
                )}
              </>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
