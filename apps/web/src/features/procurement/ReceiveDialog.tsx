import type { PoReceive, PurchaseOrder } from '@openglazier/contracts';
import { parseMoneyCell } from '@openglazier/pricing';
import { Button, Group, Modal, NumberInput, Stack, Table, TextInput } from '@mantine/core';
import { useState } from 'react';

/** Received quantities (absolute, so saving twice changes nothing) and optional actual unit costs. */
export function ReceiveDialog({
  po,
  pending,
  onSave,
  onClose,
}: {
  po: PurchaseOrder;
  pending: boolean;
  onSave: (body: PoReceive) => void;
  onClose: () => void;
}) {
  const [qty, setQty] = useState(() => po.lines.map((l) => l.receivedQty));
  const [cost, setCost] = useState(() => po.lines.map(() => ''));
  const [errors, setErrors] = useState<Record<number, string>>({});

  function save() {
    const errs: Record<number, string> = {};
    const lines = po.lines.map((l, i) => {
      const text = cost[i]?.trim() ?? '';
      const actual = text === '' ? null : parseMoneyCell(text);
      if (actual === null && text !== '') errs[i] = 'A price such as 12.50';
      return {
        lineId: l.id,
        receivedQty: qty[i] ?? 0,
        ...(actual ? { actualUnitCost: { cents: actual.cents.toString() } } : {}),
      };
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) onSave({ version: po.version, lines });
  }

  return (
    <Modal opened onClose={onClose} title={`Receive ${po.number}`} size="lg">
      <Stack>
        <Table.ScrollContainer minWidth={420}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Line</Table.Th>
                <Table.Th>Received</Table.Th>
                <Table.Th>Actual unit cost</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {po.lines.map((l, i) => (
                <Table.Tr key={l.id}>
                  <Table.Td>{`${l.description} (of ${String(l.qty)})`}</Table.Td>
                  <Table.Td>
                    <NumberInput
                      aria-label={`Received of ${l.description}`}
                      min={0}
                      max={l.qty}
                      allowDecimal={false}
                      value={qty[i] ?? 0}
                      onChange={(v) => {
                        setQty((q) => q.map((x, j) => (j === i ? Number(v) || 0 : x)));
                      }}
                      w={90}
                    />
                  </Table.Td>
                  <Table.Td>
                    <TextInput
                      aria-label={`Actual unit cost of ${l.description}`}
                      placeholder="As ordered"
                      value={cost[i]}
                      error={errors[i]}
                      onChange={(e) => {
                        const v = e.currentTarget.value;
                        setCost((c) => c.map((x, j) => (j === i ? v : x)));
                      }}
                      w={130}
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Group justify="space-between">
          <Button
            variant="light"
            onClick={() => {
              setQty(po.lines.map((l) => l.qty));
            }}
          >
            Receive all
          </Button>
          <Button loading={pending} onClick={save}>
            Save receipt
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
