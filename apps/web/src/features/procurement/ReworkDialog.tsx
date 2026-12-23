import { REWORK_FAULTS, type PoLine, type ReworkFault } from '@openglazier/contracts';
import { Button, Modal, NumberInput, Select, Stack, Textarea } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { procurementApi } from './api.js';

const FAULT: Readonly<Record<ReworkFault, string>> = {
  supplier: 'The supplier',
  me: 'Me (measure or order)',
  site_condition: 'Site condition',
};

/** Records whose fault a remake is and opens its replacement draft PO. */
export function ReworkDialog({ line, onClose }: { line: PoLine; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [fault, setFault] = useState<ReworkFault>('supplier');
  const [reason, setReason] = useState('');
  const [qty, setQty] = useState<number | string>(line.qty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () =>
      procurementApi.rework(line.id, { fault, reason: reason.trim(), qty: Number(qty) || 1 }),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
      onClose();
      if (r.replacementPoId)
        await navigate({ to: '/purchase-orders/$id', params: { id: r.replacementPoId } });
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  return (
    <Modal opened onClose={onClose} title="Rework">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim() === '') setErrors({ reason: 'Required' });
          else create.mutate();
        }}
      >
        <Stack gap="sm">
          <Select
            label="Whose fault"
            allowDeselect={false}
            data={REWORK_FAULTS.map((f) => ({ value: f, label: FAULT[f] }))}
            value={fault}
            onChange={(v) => {
              if (v) setFault(v);
            }}
          />
          <Textarea
            label="Reason"
            data-autofocus
            value={reason}
            error={errors['reason']}
            onChange={(e) => {
              setReason(e.currentTarget.value);
            }}
          />
          <NumberInput
            label="Qty to remake"
            min={1}
            allowDecimal={false}
            value={qty}
            error={errors['qty']}
            onChange={setQty}
          />
          <Button type="submit" loading={create.isPending}>
            Create rework
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}
