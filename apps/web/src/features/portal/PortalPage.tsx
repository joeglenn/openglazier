import { PortalAcceptSchema, type PortalQuote } from '@openglazier/contracts';
import {
  Alert,
  Button,
  Container,
  Group,
  Image,
  Modal,
  Paper,
  Radio,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { portalApi } from './api.js';
import { QuoteDocument } from './QuoteDocument.js';

const day = new Intl.DateTimeFormat('en-CA', { dateStyle: 'long' });

export function useNoIndex() {
  useEffect(() => {
    const meta = Object.assign(document.createElement('meta'), {
      name: 'robots',
      content: 'noindex',
    });
    document.head.append(meta);
    return () => {
      meta.remove();
    };
  }, []);
}

function Status({
  p,
  acceptedAt,
  refused,
}: {
  p: PortalQuote;
  acceptedAt: Date | null;
  refused: boolean;
}) {
  const who = p.company.name ?? 'us';
  if (p.status === 'ACCEPTED')
    return refused ? (
      <Alert color="gray">{`This quote was already accepted by ${p.acceptedName ?? 'someone'}.`}</Alert>
    ) : (
      <Alert color="green" title="Thank you">
        {`Accepted by ${p.acceptedName ?? 'you'}${acceptedAt ? ` on ${day.format(acceptedAt)}` : ''}.`}
      </Alert>
    );
  if (p.canAccept) return null;
  const message =
    p.status === 'LOST'
      ? 'This quote was declined.'
      : p.status === 'CANCELLED'
        ? `This quote was withdrawn. Contact ${who} with any questions.`
        : p.status === 'DRAFT'
          ? `This quote is being updated. ${p.company.name ?? 'The sender'} will send you a new version.`
          : `This quote has expired. Contact ${who} for a new one.`;
  return <Alert color="gray">{message}</Alert>;
}

function Accept({
  p,
  token,
  onDone,
  onRefused,
}: {
  p: PortalQuote;
  token: string;
  onDone: (q: PortalQuote) => void;
  /** 409: accepted, declined, revised or expired since this page loaded. */
  onRefused: () => void;
}) {
  const options = p.quote.options;
  const [optionId, setOptionId] = useState(options.length === 1 ? (options[0]?.id ?? '') : '');
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const accept = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => portalApi.accept(token, { optionId, name, notes }),
    onSuccess: onDone,
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) onRefused();
    },
  });
  return (
    <Paper withBorder p="md">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const r = PortalAcceptSchema.safeParse({ optionId, name, notes });
          setErrors(
            r.success
              ? {}
              : Object.fromEntries(
                  r.error.issues.map((i) => [
                    String(i.path[0]),
                    i.path[0] === 'optionId' ? 'Choose an option' : i.message,
                  ]),
                ),
          );
          if (r.success) accept.mutate();
        }}
      >
        <Stack gap="sm">
          <Title order={2} size="h3">
            Accept this quote
          </Title>
          {options.length > 1 && (
            <Radio.Group
              label="Option"
              value={optionId}
              onChange={setOptionId}
              error={errors['optionId']}
            >
              <Stack gap={4} mt={4}>
                {options.map((o) => (
                  <Radio key={o.id} value={o.id} label={o.label} />
                ))}
              </Stack>
            </Radio.Group>
          )}
          <TextInput
            label="Your full name"
            autoComplete="name"
            value={name}
            error={errors['name']}
            onChange={(e) => {
              setName(e.currentTarget.value);
            }}
          />
          <Textarea
            label="Notes (optional)"
            autosize
            value={notes}
            onChange={(e) => {
              setNotes(e.currentTarget.value);
            }}
          />
          <Text size="sm" c="dimmed">
            Typing your name and pressing Accept is your electronic signature.
          </Text>
          {accept.error && <Alert color="red">{errorMessage(accept.error)}</Alert>}
          <Button type="submit" size="md" loading={accept.isPending}>
            Accept quote
          </Button>
        </Stack>
      </form>
    </Paper>
  );
}

function Decline({
  token,
  onDone,
  onClose,
}: {
  token: string;
  onDone: (q: PortalQuote) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const decline = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => portalApi.decline(token, { reason }),
    onSuccess: onDone,
  });
  return (
    <Modal opened onClose={onClose} title="Decline this quote">
      <Stack gap="sm">
        <Textarea
          label="Reason (optional)"
          autosize
          value={reason}
          onChange={(e) => {
            setReason(e.currentTarget.value);
          }}
        />
        {decline.error && <Alert color="red">{errorMessage(decline.error)}</Alert>}
        <Button
          color="red"
          loading={decline.isPending}
          onClick={() => {
            decline.mutate();
          }}
        >
          Decline quote
        </Button>
      </Stack>
    </Modal>
  );
}

function Question({ token, onClose }: { token: string; onClose: () => void }) {
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const ask = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => portalApi.question(token, { message, name }),
  });
  return (
    <Modal opened onClose={onClose} title="Ask a question">
      {ask.isSuccess ? (
        <Text>Thanks, your question was sent. We will get back to you.</Text>
      ) : (
        <Stack gap="sm">
          <Textarea
            label="Your question"
            autosize
            minRows={3}
            maxLength={2000}
            value={message}
            onChange={(e) => {
              setMessage(e.currentTarget.value);
            }}
          />
          <TextInput
            label="Your name (optional)"
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
            }}
          />
          {ask.error && <Alert color="red">{errorMessage(ask.error)}</Alert>}
          <Button
            disabled={message.trim() === ''}
            loading={ask.isPending}
            onClick={() => {
              ask.mutate();
            }}
          >
            Send question
          </Button>
        </Stack>
      )}
    </Modal>
  );
}

/** A bad, expired or revoked link (every one is the same 404), or another failure. */
export function LinkError({ error }: { error: unknown }) {
  const gone = error instanceof ApiError && error.status === 404;
  return (
    <Container size="sm" py="xl">
      <Alert color="gray" title={gone ? 'Link not valid' : 'Something went wrong'}>
        {gone
          ? 'This link has expired or is no longer valid. Contact the company that sent it for a new one.'
          : errorMessage(error)}
      </Alert>
    </Container>
  );
}

/** The sender's name, contact details and GST number, with the document's PDF. */
export function CompanyHeader({
  company: co,
  pdfUrl,
}: {
  company: PortalQuote['company'];
  pdfUrl: string;
}) {
  return (
    <Group justify="space-between" align="flex-start">
      <Group gap="sm" align="center">
        {co.logoUrl && <Image src={co.logoUrl} alt="" h={48} w="auto" />}
        <div>
          {co.name && (
            <Title order={1} size="h3">
              {co.name}
            </Title>
          )}
          <Text size="sm" c="dimmed">
            {[co.phone, co.email, co.address].filter(Boolean).join(' · ')}
          </Text>
          {co.gstNumber && <Text size="xs" c="dimmed">{`GST ${co.gstNumber}`}</Text>}
        </div>
      </Group>
      <Button component="a" variant="default" href={pdfUrl} target="_blank" rel="noreferrer">
        Download PDF
      </Button>
    </Group>
  );
}

/** The customer's view of a sent quote through its tokenised link: no app chrome, phone first. */
export function PortalPage() {
  useNoIndex();
  const { token = '' } = useParams({ strict: false });
  const queryClient = useQueryClient();
  const key = ['portal', token];
  // Each GET can mark the quote viewed, so it loads once and never refetches on its own.
  const { data: p, error } = useQuery({
    queryKey: key,
    queryFn: () => portalApi.get(token),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [acceptedAt, setAcceptedAt] = useState<Date | null>(null);
  const [refused, setRefused] = useState(false);
  const [dialog, setDialog] = useState<'decline' | 'question' | null>(null);
  const done = (next: PortalQuote) => {
    if (next.status === 'ACCEPTED') setAcceptedAt(new Date());
    queryClient.setQueryData(key, next);
    setDialog(null);
  };

  if (error) return <LinkError error={error} />;
  if (!p) return null;
  const { company: co, quote: q } = p;
  return (
    <Container size="lg" py="md" px="sm">
      <Stack gap="md">
        <CompanyHeader company={co} pdfUrl={portalApi.pdfUrl(token)} />
        <div>
          <Title order={2}>{`Quote ${q.number}`}</Title>
          <Text fw={500}>{q.customer.name}</Text>
          <Text>{q.jobTitle}</Text>
          {q.site && (
            <Text size="sm" c="dimmed">
              {q.site.address}
            </Text>
          )}
          <Text size="sm" c="dimmed">
            {`Issued ${day.format(new Date(q.issuedAt))} · valid until ${day.format(new Date(q.expiresAt))}`}
          </Text>
        </div>
        <Status p={p} acceptedAt={acceptedAt} refused={refused} />
        <QuoteDocument
          quote={q}
          footer={(o) =>
            p.acceptedOptionId === o.id && (
              <Text c="green" fw={600} mt="xs">
                Accepted
              </Text>
            )
          }
        />
        {p.canAccept && (
          <Accept
            p={p}
            token={token}
            onDone={done}
            onRefused={() => {
              setRefused(true);
              void queryClient.invalidateQueries({ queryKey: key });
            }}
          />
        )}
        <Group>
          {p.canAccept && (
            <Button
              variant="subtle"
              color="red"
              onClick={() => {
                setDialog('decline');
              }}
            >
              Decline
            </Button>
          )}
          <Button
            variant="light"
            onClick={() => {
              setDialog('question');
            }}
          >
            Ask a question
          </Button>
        </Group>
      </Stack>
      {dialog === 'decline' && (
        <Decline
          token={token}
          onDone={done}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'question' && (
        <Question
          token={token}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </Container>
  );
}
