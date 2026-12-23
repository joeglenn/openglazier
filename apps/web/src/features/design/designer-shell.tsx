import type { Design, DesignCreate } from '@openglazier/contracts';
import {
  RuleSet,
  type BomLine,
  type DesignResult,
  type SolveContext,
  type Template,
} from '@openglazier/core/design-engine';
import { GENERIC_SHOWER_CATALOG } from '@openglazier/core/design-modules';
import { formatCut, formatMeasured, type UnitSystem } from '@openglazier/core/units';
import {
  Alert,
  Box,
  Button,
  Group,
  Image,
  Loader,
  Modal,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { diaryQuery } from '../jobs/api.js';
import { designApi, designQuery, designsQuery, downloadDxf } from './api.js';
import { cutListCsv, downloadCsv } from './cut-list-csv.js';
import { Diagnostics } from './Diagnostics.js';
import { PricePanel } from './PricePanel.js';
import { InstallSheet } from './install-sheet.js';
import { SaveAsTemplate } from './templates.js';
import { parseField, shapeOf } from './shower-form.js';
import { useLiveSolve } from './useLiveSolve.js';
import { Viewer3D } from './Viewer3D.js';

/** What the designers share: save/reload/DXF, live solve, the views and the result column. */

export const svgSrc = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
/** Mantine's md breakpoint: wider screens show every view and open every input section. */
export const DESKTOP = '(min-width: 62em)';

/** A new design from `template`, or the stored design `opened`. */
export type Start<I> =
  | { readonly template: Template<I>; readonly opened?: undefined }
  | { readonly template?: undefined; readonly opened: { design: Design; input: I } };

/** After the first save: the design opens at its own url, already in the query cache. */
export function useOpenSaved(
  to:
    | '/designs/shower/$designId'
    | '/designs/flat-glass/$designId'
    | '/designs/entrance/$designId'
    | '/designs/railing/$designId',
) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (design: Design) => {
    queryClient.setQueryData(designQuery(design.id).queryKey, design);
    void navigate({ to, params: { designId: design.id }, replace: true });
  };
}

interface Field {
  readonly key: string;
  readonly optional: boolean;
}

export function useDesignDraft<I>(
  moduleId: 'shower' | 'flat-glass' | 'entrance' | 'railing',
  start: Start<I>,
  opts: {
    readonly units: UnitSystem;
    readonly defaultRules: RuleSet;
    readonly parse: (raw: unknown) => I | undefined;
    readonly setField: (input: I, key: string, ticks: number | undefined) => I;
    readonly onCreated: (design: Design) => void;
  },
) {
  const { units, defaultRules, parse, setField, onCreated } = opts;
  const [input, setInput] = useState<I>(start.opened ? start.opened.input : start.template.input);
  const [name, setName] = useState(start.opened ? start.opened.design.name : start.template.name);
  const [installNotes, setInstallNotes] = useState(start.opened?.design.installNotes ?? '');
  // What the owner typed; untouched fields show the design's value in the install's units.
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  // The server's copy after a save; `savedInput` is the input it holds.
  const [saved, setSaved] = useState<{ design: Design; input: I } | null>(start.opened ?? null);
  const [conflict, setConflict] = useState(false);
  const rules = useMemo(
    // A saved design solves with its own rules snapshot, as the server does.
    () => (saved ? RuleSet.parse(saved.design.rules) : defaultRules),
    [saved, defaultRules],
  );
  const ctx = useMemo<SolveContext>(
    () => ({ rules, catalog: GENERIC_SHOWER_CATALOG, units }),
    [rules, units],
  );
  const live = useLiveSolve(moduleId, input, ctx);
  const queryClient = useQueryClient();
  const dirty =
    saved?.input !== input ||
    saved.design.name !== name.trim() ||
    saved.design.installNotes !== installNotes;
  // The server result wins when it disagrees with the browser's, until the next edit.
  const mismatch = !dirty && saved.design.clientHashMatches === false;
  const result = mismatch ? (saved.design.result as unknown as DesignResult) : live.result;
  const resetTexts = () => {
    setTexts({});
    setErrors({});
  };
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (body: { input: I; clientHash?: string }) => {
      const json = body.input as unknown as DesignCreate['input']; // module inputs are plain JSON
      const hash = body.clientHash === undefined ? {} : { clientHash: body.clientHash };
      const named = { name: name.trim(), input: json, installNotes, ...hash };
      return saved
        ? designApi.update(saved.design.id, { version: saved.design.version, ...named })
        : designApi.create({ moduleId, ...named });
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
      const next = parse(design.input) ?? input;
      setInput(next);
      setName(design.name);
      setInstallNotes(design.installNotes);
      resetTexts();
      setSaved({ design, input: next });
      setConflict(false);
    },
  });
  const dxf = useMutation({ meta: { inlineErrors: true }, mutationFn: downloadDxf });

  function edit(f: Field, text: string) {
    setTexts((t) => ({ ...t, [f.key]: text }));
    const parsed = parseField(text, units, f.optional);
    if ('error' in parsed) {
      setErrors((e) => ({ ...e, [f.key]: parsed.error }));
      return; // the design keeps its last good value
    }
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== f.key)));
    setInput((i) => setField(i, f.key, parsed.ticks));
  }

  return {
    moduleId,
    start,
    units,
    input,
    setInput,
    name,
    setName,
    installNotes,
    setInstallNotes,
    texts,
    errors,
    edit,
    resetTexts,
    saved,
    rules,
    dirty,
    mismatch,
    result,
    live,
    save,
    reload,
    dxf,
    conflict,
  };
}

export type Draft<I> = ReturnType<typeof useDesignDraft<I>>;

/** One typed length: the owner's text, else the design's value in the install's units. */
export function LengthInput<I>({
  d,
  f,
}: {
  d: Draft<I>;
  f: Field & {
    label: string;
    ticks: number | undefined;
    placeholder?: string;
    description?: string;
    /** An error the typed text cannot show alone (a stair steeper than the schema allows). */
    error?: string;
  };
}) {
  return (
    <TextInput
      label={f.label}
      description={f.description}
      placeholder={f.placeholder}
      inputMode="decimal"
      value={d.texts[f.key] ?? (f.ticks === undefined ? '' : formatMeasured(f.ticks, 64, d.units))}
      error={d.errors[f.key] ?? f.error}
      onChange={(e) => {
        d.edit(f, e.currentTarget.value);
      }}
    />
  );
}

/** A Select whose value is one of `data`'s; `onPick` gets it typed. */
export function Pick<T extends string>({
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

/** Name, Save (POST then PUT with version + clientHash), Download DXF, and what went wrong. */
export function SaveBar<I>({ d }: { d: Draft<I> }) {
  const { saved, dirty, live, save, reload, dxf, conflict, mismatch, name } = d;
  return (
    <>
      <TextInput
        label="Design name"
        value={name}
        error={name.trim() === '' ? 'Give the design a name' : undefined}
        maxLength={120}
        onChange={(e) => {
          d.setName(e.currentTarget.value);
        }}
      />
      <Group gap="xs">
        <Button
          disabled={!dirty || live.pending || name.trim() === ''}
          loading={save.isPending}
          onClick={() => {
            save.mutate({
              input: d.input,
              ...(live.hash === null ? {} : { clientHash: live.hash }),
            });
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
        <SaveAsTemplate moduleId={d.moduleId} name={name} input={d.input} />
      </Group>
      <InstallSheet
        notes={d.installNotes}
        onNotes={d.setInstallNotes}
        designId={saved && !dirty ? saved.design.id : null}
      />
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
      {mismatch && saved && (
        <Alert color="yellow" title="Developer warning: result hash mismatch">
          {`The server's result (${saved.design.resultHash}) differs from this browser's (${live.hash ?? '?'}). Showing the server's result; this is a bug to report.`}
        </Alert>
      )}
    </>
  );
}

export interface Drawing {
  readonly value: string;
  readonly label: string;
  readonly node: ReactNode;
}

/** The 3D view first, then the drawings; a phone shows one at a time. */
export function Views({
  result,
  units,
  drawings,
  columns = 2,
  leaf,
}: {
  result: DesignResult | null;
  units: UnitSystem;
  drawings: readonly Drawing[];
  /** Drawings side by side on a desktop. */
  columns?: number;
  /** What a hinged panel is called on the 3D view's open button. */
  leaf?: string;
}) {
  const [view, setView] = useState('3d');
  const show = (v: string) => ({ base: view === v ? 'block' : 'none', md: 'block' });
  return (
    <Stack gap="sm">
      <SegmentedControl
        hiddenFrom="md"
        fullWidth
        aria-label="View"
        data={[
          { value: '3d', label: '3D' },
          ...drawings.map(({ value, label }) => ({ value, label })),
        ]}
        value={view}
        onChange={setView}
      />
      <Box display={show('3d')}>
        <Title order={5} mb={4}>
          3D view
        </Title>
        {result && (
          <Viewer3D
            result={result}
            units={units}
            height="clamp(320px, 60vh, 720px)"
            {...(leaf ? { leaf } : {})}
          />
        )}
      </Box>
      <SimpleGrid cols={{ base: 1, md: columns }}>
        {drawings.map((dr) => (
          <Box key={dr.value} display={show(dr.value)}>
            {dr.node}
          </Box>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

export function CutList({ result, units }: { result: DesignResult; units: UnitSystem }) {
  return (
    <>
      <Button
        size="xs"
        variant="default"
        onClick={() => {
          downloadCsv(cutListCsv(result, units), 'finished-glass-sizes.csv');
        }}
      >
        Export glass sizes (CSV)
      </Button>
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
              const holes = p.shape.holes.length;
              return (
                <Table.Tr key={p.id}>
                  <Table.Td>{`${p.id} (${p.role})`}</Table.Td>
                  {/* formatCut rounds down: a printed cut size is never oversize. */}
                  <Table.Td>{formatCut(p.cutSize.widthTicks, 16, units)}</Table.Td>
                  <Table.Td>{formatCut(p.cutSize.heightTicks, 16, units)}</Table.Td>
                  <Table.Td>
                    {shapeOf(p)}
                    {notches > 0 && `, ${String(notches)} notch${notches > 1 ? 'es' : ''}`}
                    {holes > 0 && `, ${String(holes)} cut-out${holes > 1 ? 's' : ''}`}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </>
  );
}

/** "R1: 0° / 45°": the plan mark and each end's mitre off square (tenths of a degree). */
const cutText = ({ mark, mitreDeciDeg: [a, b] }: NonNullable<BomLine['cut']>) =>
  `${mark}: ${String(a / 10)}° / ${String(b / 10)}°`;

function Bom({ result, units }: { result: DesignResult; units: UnitSystem }) {
  const lengths = result.hardware.some((l) => l.lengthTicks !== undefined);
  const cuts = result.hardware.some((l) => l.cut !== undefined);
  return (
    <Table.ScrollContainer minWidth={320}>
      <Table aria-label="Hardware" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Item</Table.Th>
            <Table.Th>Qty</Table.Th>
            <Table.Th>Panel</Table.Th>
            {lengths && <Table.Th>Length</Table.Th>}
            {cuts && <Table.Th>Cut</Table.Th>}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {result.hardware.map((l, i) => (
            // A design may list the same SKU twice (a wall bracket at each end).
            <Table.Tr key={`${l.sku}|${l.panelId ?? ''}|${String(i)}`}>
              <Table.Td>{l.finish === undefined ? l.sku : `${l.sku} · ${l.finish}`}</Table.Td>
              <Table.Td>{l.qty}</Table.Td>
              <Table.Td>{l.panelId ?? ''}</Table.Td>
              {lengths && (
                <Table.Td style={{ whiteSpace: 'nowrap' }}>
                  {l.lengthTicks === undefined
                    ? ''
                    : // A piece cut to length prints rounded down, like glass.
                      (l.cut ? formatCut : formatMeasured)(l.lengthTicks, 16, units)}
                </Table.Td>
              )}
              {cuts && (
                <Table.Td style={{ whiteSpace: 'nowrap' }}>{l.cut ? cutText(l.cut) : ''}</Table.Td>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** D19: opened from a job item (`?jobId=`), the job's measurement photos; tap one for full size. */
function MeasurementPhotos() {
  const { jobId } = useSearch({ strict: false });
  const { data: diary = [] } = useQuery({
    ...diaryQuery(jobId ?? ''),
    enabled: jobId !== undefined,
  });
  const [open, setOpen] = useState<{ url: string; alt: string } | null>(null);
  const photos = diary.flatMap((e) =>
    e.kind === 'photo'
      ? e.attachments
          .filter((a) => a.tags.includes('measurement'))
          .map((a) => ({ id: a.id, url: a.url, alt: e.body || 'Measurement photo' }))
      : [],
  );
  if (photos.length === 0) return null;
  return (
    <section aria-label="Measurement photos">
      <Title order={4} mb="xs">
        Measurement photos
      </Title>
      <Group gap="xs" wrap="nowrap" style={{ overflowX: 'auto' }}>
        {photos.map((p) => (
          <UnstyledButton
            key={p.id}
            onClick={() => {
              setOpen(p);
            }}
          >
            <Image src={p.url} alt={p.alt} h={80} w="auto" radius="sm" />
          </UnstyledButton>
        ))}
      </Group>
      <Modal
        opened={open !== null}
        onClose={() => {
          setOpen(null);
        }}
        title={open?.alt}
        size="xl"
      >
        {open && <Image src={open.url} alt={open.alt} />}
      </Modal>
    </section>
  );
}

/** Price as of the last save, diagnostics, cut list, hardware, and the hash behind Details. */
export function ResultColumn<I>({ d }: { d: Draft<I> }) {
  const { result, live, saved, mismatch, units } = d;
  const blocking = result?.diagnostics.filter((x) => x.severity === 'error').length ?? 0;
  return (
    <Stack gap="sm">
      <MeasurementPhotos />
      <PricePanel price={saved?.design.price ?? null} stale={d.dirty} />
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
            {(mismatch && saved ? saved.design.resultHash : live.hash) ?? ''}
          </span>
        </Text>
      </details>
    </Stack>
  );
}
