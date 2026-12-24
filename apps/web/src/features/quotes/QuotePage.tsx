import type { Quote, QuoteHeaderUpdate, Revision } from '@openglazier/contracts';
import { parseMoneyCell } from '@openglazier/pricing';
import {
  Alert,
  Button,
  Card,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { companyQuery } from '../../api/endpoints.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { jobQuery } from '../jobs/api.js';
import { QuoteDocument } from '../portal/QuoteDocument.js';
import { quoteQuery, quotesApi, quotingSettingsQuery, snapshotQuery } from './api.js';
import { QuoteBadges } from './badges.js';
import { LinesTable } from './LinesTable.js';
import { SendDialog } from './SendDialog.js';

/** A quote write, given the quote's latest version when it runs. */
type Write = (version: number) => Promise<Quote>;

const taxCodesQuery = { queryKey: ['settings', 'tax-codes'], queryFn: quotesApi.taxCodes };
const STALE_CODES = new Set(['CONFLICT', 'REVISION_LOCKED']);

function AddLine({
  optionId,
  jobId,
  onAdd,
}: {
  optionId: string;
  jobId: string;
  onAdd: (fn: Write) => void;
}) {
  const { data: job } = useQuery(jobQuery(jobId));
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState<number | string>(1);
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [itemId, setItemId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack gap="xs">
      <form
        aria-label="Add a line"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const unit = parseMoneyCell(price);
          const c = cost.trim() === '' ? null : parseMoneyCell(cost);
          if (description.trim() === '' || unit === null || (cost.trim() !== '' && c === null)) {
            setError('A description, a whole quantity and a price such as 1,234.50');
            return;
          }
          setError(null);
          onAdd((version) =>
            quotesApi.addLine(optionId, {
              version,
              line: {
                kind: 'manual',
                description,
                qty: Number(qty) || 1,
                unitPrice: unit.toJSON(),
                ...(c ? { cost: c.toJSON() } : {}),
              },
            }),
          );
          setDescription('');
          setPrice('');
          setCost('');
          setQty(1);
        }}
      >
        <Group align="end" gap="xs">
          <TextInput
            label="Description"
            value={description}
            onChange={(e) => {
              setDescription(e.currentTarget.value);
            }}
            w={{ base: '100%', sm: 260 }}
          />
          <NumberInput
            label="Qty"
            min={1}
            allowDecimal={false}
            value={qty}
            onChange={setQty}
            w={80}
          />
          <TextInput
            label="Unit price"
            placeholder="0.00"
            value={price}
            onChange={(e) => {
              setPrice(e.currentTarget.value);
            }}
            w={120}
          />
          <TextInput
            label="Cost"
            description="Each, owner only"
            value={cost}
            onChange={(e) => {
              setCost(e.currentTarget.value);
            }}
            w={120}
          />
          <Button type="submit">Add line</Button>
        </Group>
        {error && (
          <Text c="red" size="sm">
            {error}
          </Text>
        )}
      </form>
      <Group align="end" gap="xs">
        <Select
          label="Job item"
          placeholder="Priced from its design"
          data={(job?.items ?? []).map((i) => ({ value: i.id, label: i.description }))}
          value={itemId}
          onChange={setItemId}
          w={{ base: '100%', sm: 260 }}
        />
        <Button
          variant="default"
          disabled={itemId === null}
          onClick={() => {
            if (itemId)
              onAdd((version) =>
                quotesApi.addLine(optionId, { version, line: { kind: 'item', jobItemId: itemId } }),
              );
            setItemId(null);
          }}
        >
          Add item line
        </Button>
      </Group>
    </Stack>
  );
}

function Header({ q, onSave }: { q: Quote; onSave: (fn: Write) => void }) {
  const r = q.revision;
  const [h, setH] = useState<Omit<QuoteHeaderUpdate, 'version'>>({
    coverNote: r.coverNote,
    terms: r.terms,
    presentation: r.presentation,
    validDays: r.validDays,
  });
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3} size="h4">
          Quote details
        </Title>
        <Textarea
          label="Cover note"
          autosize
          value={h.coverNote}
          onChange={(e) => {
            setH({ ...h, coverNote: e.currentTarget.value });
          }}
        />
        <Textarea
          label="Terms"
          autosize
          value={h.terms}
          onChange={(e) => {
            setH({ ...h, terms: e.currentTarget.value });
          }}
        />
        <Group align="end">
          <NumberInput
            label="Valid for (days)"
            min={1}
            max={365}
            allowDecimal={false}
            value={h.validDays}
            onChange={(v) => {
              setH({ ...h, validDays: Number(v) || 1 });
            }}
            w={140}
          />
          <SegmentedControl
            aria-label="Presentation"
            value={h.presentation.mode}
            onChange={(mode) => {
              setH({
                ...h,
                presentation: {
                  ...h.presentation,
                  mode: mode === 'summary' ? 'summary' : 'itemised',
                },
              });
            }}
            data={[
              { value: 'itemised', label: 'Itemised' },
              { value: 'summary', label: 'Summary' },
            ]}
          />
          <Switch
            label="Show dimensions"
            checked={h.presentation.showDimensions}
            onChange={(e) => {
              setH({
                ...h,
                presentation: { ...h.presentation, showDimensions: e.currentTarget.checked },
              });
            }}
          />
          <Switch
            label="Show terms"
            checked={h.presentation.showTerms}
            onChange={(e) => {
              setH({
                ...h,
                presentation: { ...h.presentation, showTerms: e.currentTarget.checked },
              });
            }}
          />
        </Group>
        <Button
          variant="default"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            onSave((version) => quotesApi.updateHeader(q.id, { ...h, version }));
          }}
        >
          Save details
        </Button>
      </Stack>
    </Card>
  );
}

function SentRevision({ q }: { q: Quote }) {
  const sent = q.revisions.filter((r) => r.sentAt !== null);
  const [revNo, setRevNo] = useState(sent.at(-1)?.revNo ?? 1);
  const { data: snapshot } = useQuery(snapshotQuery(q.id, revNo));
  return (
    <Stack>
      {sent.length > 1 && (
        <Select
          label="Revision"
          allowDeselect={false}
          data={sent.map((r) => ({
            value: String(r.revNo),
            label: `Revision ${r.revNo}, sent ${new Date(r.sentAt ?? '').toLocaleDateString('en-CA')}`,
          }))}
          value={String(revNo)}
          onChange={(v) => {
            setRevNo(Number(v));
          }}
          maw={320}
        />
      )}
      {snapshot && <QuoteDocument quote={snapshot} />}
    </Stack>
  );
}

function Draft({ q, write }: { q: Quote; write: (fn: Write) => void }) {
  const { data: taxCodes = [] } = useQuery(taxCodesQuery);
  const { data: settings } = useQuery(quotingSettingsQuery);
  const { data: company } = useQuery(companyQuery);
  const options = q.revision.options;
  const [tab, setTab] = useState<string | null>(options[0]?.id ?? null);
  // After "Add option" the new tab opens.
  const [count, setCount] = useState(options.length);
  if (count !== options.length) {
    setCount(options.length);
    if (options.length > count) setTab(options.at(-1)?.id ?? null);
  }
  const option = options.find((o) => o.id === tab) ?? options[0];
  return (
    <Stack>
      <Group gap="xs" align="end">
        <Tabs value={option?.id ?? null} onChange={setTab}>
          <Tabs.List>
            {options.map((o) => (
              <Tabs.Tab key={o.id} value={o.id}>
                {o.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
        <Button
          size="xs"
          variant="light"
          onClick={() => {
            write((version) =>
              quotesApi.addOption(q.id, {
                version,
                label: `Option ${String.fromCharCode(65 + options.length)}`,
              }),
            );
          }}
        >
          Add option
        </Button>
      </Group>
      {option && (
        <Card withBorder key={option.id}>
          <Stack>
            <Group align="end" gap="xs">
              <TextInput
                label="Option name"
                defaultValue={option.label}
                onBlur={(e) => {
                  const label = e.currentTarget.value.trim();
                  if (label !== '' && label !== option.label)
                    write((version) => quotesApi.renameOption(option.id, { version, label }));
                }}
              />
              <Button
                variant="subtle"
                color="red"
                disabled={options.length === 1}
                onClick={() => {
                  write((version) => quotesApi.removeOption(option.id, version));
                }}
              >
                Remove option
              </Button>
            </Group>
            <LinesTable
              option={option}
              taxCodes={taxCodes}
              minMarginBp={settings?.minMarginBp ?? '0'}
              units={company?.units ?? 'imperial'}
              readOnly={false}
              onUpdate={(lineId, patch) => {
                write((version) => quotesApi.updateLine(lineId, { ...patch, version }));
              }}
              onRemove={(lineId) => {
                write((version) => quotesApi.removeLine(lineId, version));
              }}
            />
            <AddLine optionId={option.id} jobId={q.jobId} onAdd={write} />
          </Stack>
        </Card>
      )}
      <Header key={q.revision.id} q={q} onSave={write} />
    </Stack>
  );
}

const sentRev = (r: Revision) => r.sentAt !== null;

/** The quote editor; once sent, a read-only view of what the customer saw. */
export function QuotePage() {
  const { id = '' } = useParams({ strict: false });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: q, refetch } = useSuspenseQuery(quoteQuery(id));
  const [share, setShare] = useState<{ url: string | null } | null>(null);
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState('');
  const settle = async (next: Quote) => {
    queryClient.setQueryData(quoteQuery(id).queryKey, next);
    await queryClient.invalidateQueries({ queryKey: ['quotes', 'list'] });
    await queryClient.invalidateQueries({ queryKey: ['jobs', next.jobId] });
  };
  // One at a time, each with the version the last one left (a blur-save then a click must not
  // collide); a version changed by another device still gets 409 CONFLICT.
  const scope = { id: `quote-${id}` };
  const latest = () => queryClient.getQueryData(quoteQuery(id).queryKey)?.version ?? q.version;
  const write = useMutation({
    meta: { inlineErrors: true },
    scope,
    mutationFn: (fn: Write) => fn(latest()),
    onSuccess: settle,
  });
  const send = useMutation({
    meta: { inlineErrors: true },
    scope,
    mutationFn: () => quotesApi.send(id, latest()),
    onSuccess: async (r) => {
      await settle(r.quote);
      setShare({ url: r.portalUrl });
    },
  });
  const duplicate = useMutation({
    mutationFn: () => quotesApi.duplicate(id),
    onSuccess: (copy) => navigate({ to: '/quotes/$id', params: { id: copy.id } }),
  });
  const error = write.error ?? send.error;
  const stale = error instanceof ApiError && STALE_CODES.has(error.code);
  const run = (fn: Write) => {
    write.mutate(fn);
  };
  const draft = q.status === 'DRAFT' && !sentRev(q.revision);
  const live = q.status === 'SENT' || q.status === 'VIEWED';
  const canRevise = live || ['ACCEPTED', 'LOST', 'EXPIRED'].includes(q.status);

  return (
    <Stack>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>{`${q.number} · ${q.customerName}`}</Title>
          <Group gap="xs">
            <RouterAnchor to="/jobs/$id" params={{ id: q.jobId }}>
              {q.jobNumber}
            </RouterAnchor>
            <QuoteBadges status={q.status} flags={q.flags} />
            {q.revision.revNo > 1 && <Text size="sm">{`Revision ${q.revision.revNo}`}</Text>}
          </Group>
        </div>
        <Group gap="xs">
          <Button
            component="a"
            variant="default"
            href={quotesApi.pdfUrl(id, sentRev(q.revision) ? q.revision.revNo : undefined)}
            target="_blank"
            rel="noreferrer"
          >
            Preview PDF
          </Button>
          {draft && (
            <Button
              loading={send.isPending}
              onClick={() => {
                send.mutate();
              }}
            >
              Send
            </Button>
          )}
          {live && (
            <Button
              onClick={() => {
                setShare({ url: null });
              }}
            >
              Share link
            </Button>
          )}
          {canRevise && (
            <Button
              variant="light"
              onClick={() => {
                run((version) => quotesApi.revise(id, version));
              }}
            >
              {/* J7: a revision after acceptance is a variation of the job. */}
              {q.status === 'ACCEPTED' ? 'Start variation' : 'Revise'}
            </Button>
          )}
          <Button
            variant="light"
            loading={duplicate.isPending}
            onClick={() => {
              duplicate.mutate();
            }}
          >
            Duplicate
          </Button>
          {live && (
            <Button
              variant="subtle"
              color="red"
              onClick={() => {
                setLosing(true);
              }}
            >
              Mark lost
            </Button>
          )}
          {(draft || live) && (
            <Button
              variant="subtle"
              color="gray"
              onClick={() => {
                run((version) => quotesApi.cancel(id, version));
              }}
            >
              Cancel quote
            </Button>
          )}
        </Group>
      </Group>

      {stale ? (
        <Alert color="red" title="Changed on another device">
          <Group justify="space-between">
            <Text size="sm">
              This quote changed since you opened it. Reload it, then redo your edit.
            </Text>
            <Button
              size="xs"
              onClick={() => {
                write.reset();
                send.reset();
                void refetch();
              }}
            >
              Reload
            </Button>
          </Group>
        </Alert>
      ) : (
        error && (
          <Alert color="red" title="That did not work">
            {errorMessage(error)}
          </Alert>
        )
      )}
      {q.acceptance && (
        <Alert color="green" title={`Accepted by ${q.acceptance.name}`}>
          {`On ${new Date(q.acceptance.acceptedAt).toLocaleString('en-CA')}${q.acceptance.notes ? `: ${q.acceptance.notes}` : ''}`}
        </Alert>
      )}
      {q.lostReason && (
        <Alert color="gray" title="Lost">
          {q.lostReason}
        </Alert>
      )}

      {draft ? (
        <Draft key={q.revision.id} q={q} write={run} />
      ) : (
        sentRev(q.revision) && <SentRevision q={q} />
      )}

      {share && (
        <SendDialog
          quoteId={id}
          jobId={q.jobId}
          number={q.number}
          url={share.url}
          onClose={() => {
            setShare(null);
          }}
        />
      )}
      {losing && (
        <Modal
          opened
          onClose={() => {
            setLosing(false);
          }}
          title="Mark lost"
        >
          <Stack gap="sm">
            <TextInput
              label="Reason"
              data-autofocus
              value={reason}
              onChange={(e) => {
                setReason(e.currentTarget.value);
              }}
            />
            <Button
              disabled={reason.trim() === ''}
              onClick={() => {
                run((version) => quotesApi.lose(id, version, reason));
                setLosing(false);
              }}
            >
              Mark lost
            </Button>
          </Stack>
        </Modal>
      )}
    </Stack>
  );
}
