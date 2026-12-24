import { Button, CopyButton, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { messagesApi } from '../messages/api.js';
import { quotesApi } from './api.js';

/**
 * The portal link of a sent quote: email it to the customer (Phase 9 mail), copy it, open the
 * owner's own mail or messages app with it, make a new link or revoke them all.
 */
export function SendDialog({
  quoteId,
  jobId,
  number,
  url: first,
  onClose,
}: {
  quoteId: string;
  jobId: string;
  number: string;
  url: string | null;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(first);
  const mint = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => quotesApi.link(quoteId),
    onSuccess: (l) => {
      setUrl(l.url);
    },
  });
  const revoke = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => quotesApi.revokeLinks(quoteId),
    onSuccess: () => {
      setUrl(null);
    },
  });
  const subject = `Quote ${number}`;
  const message = url === null ? '' : `Your quote ${number} is ready to view and accept: ${url}`;
  const email = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () => messagesApi.send(jobId, { channel: 'email', subject, body: message }),
  });
  const error = mint.error ?? revoke.error ?? email.error;
  return (
    <Modal opened onClose={onClose} title={`Send ${number}`}>
      <Stack gap="sm">
        {url === null ? (
          <Text c="dimmed">No live link. Make a new one to share this quote.</Text>
        ) : (
          <>
            <TextInput
              label="Customer link"
              readOnly
              value={url}
              onFocus={(e) => {
                e.currentTarget.select();
              }}
            />
            <Button
              loading={email.isPending}
              disabled={email.isSuccess}
              onClick={() => {
                email.mutate();
              }}
            >
              {email.isSuccess ? 'Email queued' : 'Email the customer'}
            </Button>
            <Group gap="xs">
              <CopyButton value={url}>
                {({ copied, copy }) => (
                  <Button onClick={copy} color={copied ? 'teal' : undefined}>
                    {copied ? 'Copied' : 'Copy link'}
                  </Button>
                )}
              </CopyButton>
              <Button
                component="a"
                variant="default"
                href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}
              >
                Email
              </Button>
              <Button
                component="a"
                variant="default"
                href={`sms:?&body=${encodeURIComponent(message)}`}
              >
                Text
              </Button>
            </Group>
          </>
        )}
        <Group gap="xs">
          <Button
            variant="light"
            loading={mint.isPending}
            onClick={() => {
              mint.mutate();
            }}
          >
            New link
          </Button>
          <Button
            variant="subtle"
            color="red"
            loading={revoke.isPending}
            onClick={() => {
              revoke.mutate();
            }}
          >
            Revoke links
          </Button>
        </Group>
        {error && (
          <Text c="red" size="sm">
            {errorMessage(error)}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          Every link works for 90 days. Revoking stops all of them.
        </Text>
      </Stack>
    </Modal>
  );
}
