import type { FieldDesign, FieldMe } from '@openglazier/contracts';
import { formatMeasured } from '@openglazier/core/units';
import { Badge, Button, Drawer, Group, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useNetwork } from '@mantine/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { fieldVisitQuery, fieldWrite, syncNow, useOutbox } from './api.js';
import { TOUCH } from './ui.js';
import { discard, retry, type OutboxItem } from './outbox.js';

const STATE: Readonly<Record<OutboxItem['status'], string>> = {
  pending: 'Waiting',
  sending: 'Sending',
  failed: 'Needs attention',
  conflict: 'Changed in the office',
  dropped: 'Not sent',
};

interface Measure {
  path: string;
  valueTicks: number;
  accuracy: 'accurate' | 'approximate';
}

/** A measures 409: the office's value against this phone's, then Use mine or Keep office value. */
function ConflictDialog({
  item,
  me,
  onClose,
}: {
  item: OutboxItem;
  me: FieldMe;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [office, setOffice] = useState<FieldDesign | null>(null);
  const designId = item.path.split('/')[3] ?? '';
  const mine = ('json' in item.body ? item.body.json : { measures: [] }) as { measures: Measure[] };
  useEffect(() => {
    void queryClient.query({ ...fieldVisitQuery(item.visitId), staleTime: 0 }).then((r) => {
      setOffice(r.data.designs.find((d) => d.designId === designId) ?? null);
    });
  }, [queryClient, item.visitId, designId]);
  const fmt = (m: { valueTicks: number; accuracy: string } | undefined) =>
    m ? `${formatMeasured(m.valueTicks, 16, me.units)} (${m.accuracy})` : 'none';
  return (
    <Modal opened onClose={onClose} title="Changed in the office">
      <Stack gap="sm">
        {mine.measures.map((m) => (
          <Text key={m.path}>
            {`${m.path}: changed in the office: ${fmt(office?.measures.find((o) => o.path === m.path))}. Yours: ${fmt(m)}`}
          </Text>
        ))}
        <Group grow>
          <Button
            {...TOUCH}
            disabled={office === null}
            onClick={() => {
              if (!office) return;
              void discard(item.id).then(() =>
                fieldWrite.measures(item.visitId, designId, office.version, mine.measures),
              );
              onClose();
            }}
          >
            Use mine
          </Button>
          <Button
            {...TOUCH}
            variant="default"
            onClick={() => {
              void discard(item.id).then(() => syncNow());
              onClose();
            }}
          >
            Keep office value
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** All synced / 3 waiting / Offline · 3 waiting, Sync now, and the queue with Retry and Discard. */
export function SyncBar({ me }: { me: FieldMe }) {
  const { online } = useNetwork();
  const { items, stopped } = useOutbox();
  const [open, setOpen] = useState(false);
  const [conflict, setConflict] = useState<OutboxItem | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const waiting = items.filter((i) => i.status !== 'dropped');
  const due = waiting.some((i) => i.status === 'pending');

  // Drain on open, on reconnect and every 30 s while something waits (iOS has no background sync).
  useEffect(() => {
    void syncNow();
    const kick = () => void syncNow(true);
    window.addEventListener('online', kick);
    return () => {
      window.removeEventListener('online', kick);
    };
  }, []);
  useEffect(() => {
    if (!due) return;
    const t = setInterval(() => void syncNow(), 30_000);
    return () => {
      clearInterval(t);
    };
  }, [due]);
  // The server won (the visit was cancelled or is already done): say why once, then drop it.
  const shown = useRef(new Set<string>());
  useEffect(() => {
    for (const i of items.filter((x) => x.status === 'dropped' && !shown.current.has(x.id))) {
      shown.current.add(i.id);
      notifications.show({
        color: 'orange',
        title: `${i.label} was not sent`,
        message: `${i.error?.detail ?? ''} Your notes and photos were kept.`,
        autoClose: false,
      });
      void discard(i.id).then(() => syncNow());
    }
  }, [items]);

  const n = String(waiting.length);
  const label =
    waiting.length === 0 ? 'All synced' : online ? `${n} waiting` : `Offline · ${n} waiting`;
  return (
    <>
      <Group gap="xs" wrap="nowrap">
        <Button
          variant={waiting.length === 0 ? 'subtle' : 'light'}
          color={waiting.length === 0 ? undefined : online ? 'yellow' : 'orange'}
          {...TOUCH}
          onClick={() => {
            setOpen(true);
          }}
          aria-label={`Sync status: ${label}`}
        >
          {label}
        </Button>
        <Button
          variant="light"
          {...TOUCH}
          onClick={() => void syncNow(true)}
          disabled={waiting.length === 0}
        >
          Sync now
        </Button>
      </Group>
      {stopped === 'signed-out' && waiting.length > 0 && (
        <Text
          size="sm"
          c="red"
        >{`Sign in (owner) or re-pair (crew) to send ${n} waiting items`}</Text>
      )}
      <Drawer
        opened={open}
        onClose={() => {
          setOpen(false);
        }}
        position="bottom"
        title="Waiting to sync"
      >
        <Stack gap="xs">
          {waiting.length === 0 && <Text>Everything on this phone has reached the office.</Text>}
          {waiting.map((i) => (
            <Group key={i.id} justify="space-between" wrap="nowrap">
              <div>
                <Text>{i.label}</Text>
                <Badge color={i.status === 'failed' || i.status === 'conflict' ? 'red' : 'gray'}>
                  {STATE[i.status]}
                </Badge>
                {i.error && (
                  <Text size="sm" c="dimmed">
                    {i.error.detail}
                  </Text>
                )}
              </div>
              {(i.status === 'failed' || i.status === 'conflict') && (
                <Group gap={4}>
                  {i.status === 'conflict' && i.path.endsWith('/measures') && (
                    <Button
                      {...TOUCH}
                      onClick={() => {
                        setConflict(i);
                      }}
                    >
                      Resolve
                    </Button>
                  )}
                  {/* A clock-out the office changed can't be retried: only Discard keeps the office's. */}
                  {i.status === 'failed' && (
                    <Button {...TOUCH} onClick={() => void retry(i.id).then(() => syncNow())}>
                      Retry
                    </Button>
                  )}
                  <Button
                    {...TOUCH}
                    color="red"
                    variant={confirm === i.id ? 'filled' : 'light'}
                    onClick={() => {
                      if (confirm !== i.id) setConfirm(i.id);
                      else void discard(i.id).then(() => syncNow());
                    }}
                  >
                    {confirm === i.id ? 'Discard for good?' : 'Discard'}
                  </Button>
                </Group>
              )}
            </Group>
          ))}
        </Stack>
      </Drawer>
      {conflict && (
        <ConflictDialog
          item={conflict}
          me={me}
          onClose={() => {
            setConflict(null);
          }}
        />
      )}
    </>
  );
}
