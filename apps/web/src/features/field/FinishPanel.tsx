import type { FieldMe, FieldVisit } from '@openglazier/contracts';
import { Alert, Button, Checkbox, Group, Stack, Text, TextInput } from '@mantine/core';
import { useRef, useState } from 'react';
import { fieldWrite } from './api.js';
import { openLog, type Pending } from './Capture.js';
import { TOUCH } from './ui.js';

async function base64(blob: Blob): Promise<string> {
  let s = '';
  for (const byte of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(byte);
  return btoa(s);
}

/** A finger signature on a canvas. The typed name beside it is the keyboard way to sign off. */
/** `onChange` gets the canvas once something is drawn, and null after Clear. */
export function SignaturePad({
  onChange,
}: {
  onChange: (signed: HTMLCanvasElement | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  return (
    <Stack gap={4}>
      <Text size="sm">Signature (optional)</Text>
      <canvas
        ref={canvas}
        width={340}
        height={140}
        aria-label="Signature pad: sign with a finger"
        data-testid="signature"
        style={{
          touchAction: 'none',
          maxWidth: '100%',
          border: '1px solid var(--mantine-color-default-border)',
          borderRadius: 'var(--mantine-radius-sm)',
          // Ink on paper: the pad stays white so the stored PNG reads the same in dark mode.
          background: 'var(--mantine-color-white)',
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          last.current = point(e);
          onChange(e.currentTarget);
        }}
        onPointerMove={(e) => {
          const ctx = e.currentTarget.getContext('2d');
          const from = last.current;
          if (!ctx || !from) return;
          const to = point(e);
          ctx.lineWidth = 2.5;
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#000';
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
          last.current = to;
        }}
        onPointerUp={() => {
          last.current = null;
        }}
      />
      <Button
        variant="subtle"
        {...TOUCH}
        onClick={() => {
          const c = canvas.current;
          c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
          onChange(null);
        }}
      >
        Clear signature
      </Button>
    </Stack>
  );
}

/** Done: every task has an outcome; an optional name and signature; finish the work order. */
export function FinishPanel({ b, me, pending }: { b: FieldVisit; me: FieldMe; pending: Pending }) {
  const tasks = b.tasks.map((t) => pending.outcomes.get(t.id)?.outcome ?? t.outcome);
  const open = tasks.filter((o) => o === 'pending').length;
  const issued = b.visit.workOrderStatus === 'ISSUED';
  const [name, setName] = useState('');
  const [signed, setSigned] = useState<HTMLCanvasElement | null>(null);
  const [finishWo, setFinishWo] = useState<boolean | null>(null);
  const clockedIn = openLog(b, me, pending);
  if (b.visit.status === 'DONE' || pending.done)
    return <Text>{pending.done ? 'Done · waiting to sync' : 'This visit is done.'}</Text>;
  if (b.visit.status === 'CANCELLED') return <Text>The office cancelled this visit.</Text>;
  const finish = async () => {
    const signedBy = name.trim() === '' ? null : name.trim();
    const png =
      signed && signedBy !== null
        ? await new Promise<Blob | null>((resolve) => {
            signed.toBlob(resolve, 'image/png');
          })
        : null;
    await fieldWrite.done(b.visit.id, {
      at: new Date().toISOString(),
      signedBy,
      signaturePng: png ? await base64(png) : null,
      completeWorkOrder: issued && (finishWo ?? tasks.every((o) => o === 'complete')),
    });
  };
  return (
    <Stack gap="sm">
      <Text>
        {open === 0
          ? 'Every task has an outcome.'
          : `${String(open)} task(s) still need an outcome.`}
      </Text>
      {clockedIn && (
        <Alert color="yellow">
          <Group justify="space-between">
            <Text size="sm">You are still clocked in.</Text>
            <Button
              size="md"
              onClick={() => {
                void fieldWrite.clockOut(b.visit.id, clockedIn.id, new Date().toISOString());
              }}
            >
              Clock out now
            </Button>
          </Group>
        </Alert>
      )}
      <TextInput
        label="Customer name"
        description="Who signs off (optional)"
        size="md"
        value={name}
        onChange={(e) => {
          setName(e.currentTarget.value);
        }}
      />
      <SignaturePad onChange={setSigned} />
      {signed !== null && name.trim() === '' && (
        <Text size="sm" c="orange">
          Type the name of the person signing
        </Text>
      )}
      {issued && (
        <Checkbox
          size="lg"
          label="Finish the work order"
          checked={finishWo ?? tasks.every((o) => o === 'complete')}
          onChange={(e) => {
            setFinishWo(e.currentTarget.checked);
          }}
        />
      )}
      <Button
        {...TOUCH}
        color="teal"
        disabled={open > 0 || (signed !== null && name.trim() === '')}
        onClick={() => {
          void finish();
        }}
      >
        Mark visit done
      </Button>
    </Stack>
  );
}
