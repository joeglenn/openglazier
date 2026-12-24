import type { PoLine, PoLineKind, PoStatus, PurchaseOrder } from '@openglazier/contracts';
import { parseMoneyCell } from '@openglazier/pricing';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  NativeSelect,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { ApiError } from '../../api/client.js';
import { RouterAnchor } from '../../RouterAnchor.js';
import { STICKY_FIRST } from '../../sticky.js';
import { hardwareQuery } from '../catalog/api.js';
import { formatMoney } from '../catalog/format.js';
import { WriteError } from '../jobs/WriteError.js';
import { procurementApi, purchaseOrderQuery } from './api.js';
import { ReceiveDialog } from './ReceiveDialog.js';
import { ReworkDialog } from './ReworkDialog.js';
import { SelfCheck, selfCheckDone } from './SelfCheck.js';

export const PO_COLOR: Readonly<Record<PoStatus, string>> = {
  DRAFT: 'gray',
  SENT: 'blue',
  ACKNOWLEDGED: 'cyan',
  PARTIAL: 'yellow',
  RECEIVED: 'green',
  CANCELLED: 'cancelled',
};
const LIVE: readonly PoStatus[] = ['SENT', 'ACKNOWLEDGED', 'PARTIAL'];
const REWORKABLE: readonly PoStatus[] = [...LIVE, 'RECEIVED'];
const times = (m: { cents: string }, qty: number) => ({
  cents: (BigInt(m.cents) * BigInt(qty)).toString(),
});

type Write = (version: number) => Promise<PurchaseOrder>;

function LineRow({
  line,
  draft,
  sent,
  remeasure,
  run,
  onRework,
}: {
  line: PoLine;
  draft: boolean;
  sent: boolean;
  remeasure: boolean;
  run: (fn: Write) => void;
  onRework: () => void;
}) {
  const [description, setDescription] = useState(line.description);
  const [qty, setQty] = useState<number | string>(line.qty);
  const save = (next: { description: string; qty: number }) => {
    if (next.description === line.description && next.qty === line.qty) return;
    const { kind, unitCost, jobItemId } = line;
    run((version) =>
      procurementApi.updateLine(line.id, { kind, unitCost, jobItemId, ...next, version }),
    );
  };
  return (
    <Table.Tr>
      <Table.Td style={STICKY_FIRST}>
        {draft ? (
          <TextInput
            aria-label={`Description of ${line.description}`}
            value={description}
            onChange={(e) => {
              setDescription(e.currentTarget.value);
            }}
            onBlur={() => {
              if (description.trim() !== '')
                save({ description: description.trim(), qty: line.qty });
            }}
          />
        ) : (
          line.description
        )}
        {line.sku && <Text size="xs" c="dimmed">{`SKU ${line.sku}`}</Text>}
        <Group gap={4} mt={4}>
          {remeasure && <Badge color="red">Re-measure before ordering</Badge>}
          {line.stale && (
            <>
              <Badge color="orange">Design changed — refresh</Badge>
              {draft && (
                <Button
                  size="compact-xs"
                  variant="light"
                  onClick={() => {
                    run((version) => procurementApi.refreshLine(line.id, version));
                  }}
                >
                  Refresh
                </Button>
              )}
            </>
          )}
        </Group>
      </Table.Td>
      <Table.Td>
        {draft ? (
          <NumberInput
            aria-label={`Qty of ${line.description}`}
            min={1}
            allowDecimal={false}
            value={qty}
            onChange={setQty}
            onBlur={() => {
              save({ description: line.description, qty: Number(qty) || line.qty });
            }}
            w={80}
          />
        ) : (
          line.qty
        )}
      </Table.Td>
      <Table.Td>{formatMoney(line.unitCost)}</Table.Td>
      <Table.Td>{formatMoney(times(line.unitCost, line.qty))}</Table.Td>
      {sent && (
        <Table.Td>
          {`${String(line.receivedQty)} of ${String(line.qty)}`}
          {line.actualUnitCost && (
            <Text size="xs" c="dimmed">{`actual ${formatMoney(line.actualUnitCost)}`}</Text>
          )}
        </Table.Td>
      )}
      <Table.Td>
        {draft && (
          <Button
            size="xs"
            variant="subtle"
            color="red"
            onClick={() => {
              run((version) => procurementApi.removeLine(line.id, version));
            }}
          >
            Remove
          </Button>
        )}
        {sent && (
          <Button size="xs" variant="subtle" onClick={onRework}>
            Rework
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

/** A manual line; a hardware line may name a catalogue SKU, so receiving it adds to stock. */
function AddLine({ poId, run }: { poId: string; run: (fn: Write) => void }) {
  const { data: hardware = [] } = useQuery(hardwareQuery);
  const [kind, setKind] = useState<PoLineKind>('hardware');
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState<number | string>(1);
  const [cost, setCost] = useState('');
  const [sku, setSku] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const add = () => {
    const unitCost = parseMoneyCell(cost);
    setError(unitCost === null ? 'A price such as 12.50' : undefined);
    if (unitCost === null || description.trim() === '') return;
    run((version) =>
      procurementApi.addLine(poId, {
        kind,
        description: description.trim(),
        qty: Number(qty) || 1,
        unitCost: { cents: unitCost.cents.toString() },
        jobItemId: null,
        ...(kind === 'hardware' ? { sku } : {}),
        version,
      }),
    );
  };
  return (
    <Group align="end" wrap="wrap">
      <NativeSelect
        label="Kind"
        value={kind}
        data={[
          { value: 'hardware', label: 'Hardware' },
          { value: 'glass', label: 'Glass' },
          { value: 'other', label: 'Other' },
        ]}
        onChange={(e) => {
          setKind(e.currentTarget.value as PoLineKind);
        }}
        w={130}
      />
      {kind === 'hardware' && (
        <Select
          label="Catalogue SKU"
          placeholder="None (not stocked)"
          clearable
          searchable
          data={hardware.map((h) => ({ value: h.sku, label: `${h.sku} · ${h.name}` }))}
          value={sku}
          onChange={(v) => {
            setSku(v);
            const h = hardware.find((x) => x.sku === v);
            if (h && description === '') setDescription(h.name);
          }}
          w={220}
        />
      )}
      <TextInput
        label="Description"
        value={description}
        onChange={(e) => {
          setDescription(e.currentTarget.value);
        }}
        style={{ flex: 1, minWidth: 180 }}
      />
      <NumberInput label="Qty" min={1} allowDecimal={false} value={qty} onChange={setQty} w={90} />
      <TextInput
        label="Unit cost"
        placeholder="12.50"
        value={cost}
        error={error}
        onChange={(e) => {
          setCost(e.currentTarget.value);
        }}
        w={120}
      />
      <Button mih={44} disabled={description.trim() === ''} onClick={add}>
        Add line
      </Button>
    </Group>
  );
}

function Header({ po, run }: { po: PurchaseOrder; run: (fn: Write) => void }) {
  const [expectedAt, setExpectedAt] = useState(po.expectedAt ?? '');
  const [notes, setNotes] = useState(po.notes);
  return (
    <Group align="end">
      <TextInput
        label="Expected"
        type="date"
        value={expectedAt}
        onChange={(e) => {
          setExpectedAt(e.currentTarget.value);
        }}
        w={170}
      />
      <Textarea
        label="Notes"
        autosize
        minRows={1}
        value={notes}
        onChange={(e) => {
          setNotes(e.currentTarget.value);
        }}
        style={{ flex: 1, minWidth: 200 }}
      />
      <Button
        variant="default"
        onClick={() => {
          run((version) =>
            procurementApi.update(po.id, { version, expectedAt: expectedAt || null, notes }),
          );
        }}
      >
        Save details
      </Button>
    </Group>
  );
}

export function PurchaseOrderPage() {
  const { id = '' } = useParams({ strict: false });
  const queryClient = useQueryClient();
  const { data: po, refetch } = useSuspenseQuery(purchaseOrderQuery(id));
  const [mailto, setMailto] = useState<string | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [rework, setRework] = useState<PoLine | null>(null);
  const settle = async (next: PurchaseOrder) => {
    queryClient.setQueryData(purchaseOrderQuery(id).queryKey, next);
    await queryClient.invalidateQueries({ queryKey: ['purchase-orders', 'list'] });
    await queryClient.invalidateQueries({ queryKey: ['jobs'] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };
  // One queue per PO, so a blur-save and the click after it land in order with fresh versions.
  const scope = { id: `po-${id}` };
  const latest = () =>
    queryClient.getQueryData(purchaseOrderQuery(id).queryKey)?.version ?? po.version;
  const write = useMutation({
    meta: { inlineErrors: true },
    scope,
    mutationFn: (fn: Write) => fn(latest()),
    onSuccess: settle,
  });
  const send = useMutation({
    meta: { inlineErrors: true },
    scope,
    mutationFn: () => procurementApi.send(id, latest()),
    onSuccess: async (r) => {
      setMailto(r.mailto);
      await settle(r.po);
    },
  });
  const run = (fn: Write) => {
    write.mutate(fn);
  };
  const error = write.error ?? send.error;
  const remeasure = new Set(
    send.error instanceof ApiError && send.error.code === 'PO_APPROXIMATE_MEASURE'
      ? send.error.errors.map((e) => e.path)
      : [],
  );
  const draft = po.status === 'DRAFT';
  const live = LIVE.includes(po.status);
  const sent = REWORKABLE.includes(po.status);
  const email =
    mailto ?? (po.supplierEmail ? `mailto:${po.supplierEmail}?subject=${po.number}` : null);

  return (
    <Stack>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>{`${po.number} · ${po.supplierName}`}</Title>
          <Group gap="xs">
            {po.jobId && po.jobNumber && (
              <RouterAnchor to="/jobs/$id" params={{ id: po.jobId }}>
                {po.jobNumber}
              </RouterAnchor>
            )}
            <Badge color={PO_COLOR[po.status]}>{po.status.toLowerCase()}</Badge>
            {po.overdue && <Badge color="red">Overdue</Badge>}
            {po.expectedAt && <Text size="sm">{`Expected ${po.expectedAt}`}</Text>}
          </Group>
        </div>
        <Group gap="xs">
          {draft && (
            <Button
              disabled={!selfCheckDone(po.selfCheck) || write.isPending}
              loading={send.isPending}
              onClick={() => {
                send.mutate();
              }}
            >
              Send
            </Button>
          )}
          {!draft && email && (
            <Button component="a" href={email}>
              Email supplier
            </Button>
          )}
          {!draft && (
            <>
              <Button
                component="a"
                variant="default"
                href={procurementApi.pdfUrl(id)}
                target="_blank"
                rel="noreferrer"
              >
                Download PDF
              </Button>
              <Button component="a" variant="default" href={procurementApi.dxfUrl(id)} download>
                Download DXF
              </Button>
            </>
          )}
          {po.status === 'SENT' && (
            <Button
              variant="light"
              onClick={() => {
                run((version) => procurementApi.acknowledge(id, version));
              }}
            >
              Acknowledge
            </Button>
          )}
          {live && (
            <Button
              onClick={() => {
                setReceiving(true);
              }}
            >
              Receive
            </Button>
          )}
          {(draft || po.status === 'SENT' || po.status === 'ACKNOWLEDGED') && (
            <Button
              variant="subtle"
              color="gray"
              onClick={() => {
                run((version) => procurementApi.cancel(id, version));
              }}
            >
              Cancel order
            </Button>
          )}
        </Group>
      </Group>

      {error instanceof ApiError && error.code === 'PO_APPROXIMATE_MEASURE' ? (
        <Alert color="red" title="Not sent">
          {error.detail}
        </Alert>
      ) : (
        <WriteError
          error={error}
          onReload={() => {
            write.reset();
            send.reset();
            void refetch();
          }}
        />
      )}
      {mailto && (
        <Alert color="green" title="Sent">
          <Group justify="space-between">
            <Text size="sm">Email the order to the supplier, with the PDF and DXF attached.</Text>
            <Button size="xs" component="a" href={mailto}>
              Email supplier
            </Button>
          </Group>
        </Alert>
      )}

      <Card withBorder>
        {/* Remount only when the saved values change, so other writes keep what is being typed. */}
        <Header key={`${po.expectedAt ?? ''}|${po.notes}`} po={po} run={run} />
      </Card>
      <Card withBorder>
        <Table.ScrollContainer minWidth={560} scrollAreaProps={{ type: 'auto' }}>
          <Table aria-label="Lines">
            <Table.Thead>
              <Table.Tr>
                <Table.Th style={STICKY_FIRST} w={{ base: 170, sm: 'auto' }}>
                  Description
                </Table.Th>
                <Table.Th>Qty</Table.Th>
                <Table.Th>Unit cost</Table.Th>
                <Table.Th>Amount</Table.Th>
                {sent && <Table.Th>Received</Table.Th>}
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {po.lines.map((l, i) => (
                <LineRow
                  key={`${l.id}-${String(l.version)}`}
                  line={l}
                  draft={draft}
                  sent={sent}
                  remeasure={remeasure.has(`lines.${String(i)}`)}
                  run={run}
                  onRework={() => {
                    setRework(l);
                  }}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Group justify="flex-end" mt="xs">
          <Text fw={600}>{`Total ${formatMoney(po.total)}`}</Text>
        </Group>
        {po.lines.length === 0 && <Text c="dimmed">No lines.</Text>}
        {draft && (
          <Card.Section withBorder inheritPadding py="xs" mt="xs">
            {/* Remounts (clears) only once a line is added, so a refused line keeps what was typed. */}
            <AddLine key={po.lines.length} poId={id} run={run} />
          </Card.Section>
        )}
      </Card>
      {draft && (
        <Card withBorder>
          <SelfCheck
            key={po.version}
            value={po.selfCheck}
            disabled={write.isPending}
            onChange={(check) => {
              run((version) => procurementApi.setSelfCheck(id, { ...check, version }));
            }}
          />
        </Card>
      )}
      {receiving && (
        <ReceiveDialog
          po={po}
          pending={write.isPending}
          onClose={() => {
            setReceiving(false);
          }}
          onSave={(body) => {
            write.mutate((version) => procurementApi.receive(id, { ...body, version }), {
              onSuccess: () => {
                setReceiving(false);
              },
            });
          }}
        />
      )}
      {rework && (
        <ReworkDialog
          line={rework}
          onClose={() => {
            setRework(null);
          }}
        />
      )}
    </Stack>
  );
}
