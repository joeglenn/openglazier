import { Button, CopyButton, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../api/client.js';
import { quotesApi } from './api.js';

/**
 * The portal link of a sent quote: copy, email (mailto: until Phase 9 mail), text, a new link or
 * revoke them all. shortcut: mailto/sms open the owner's apps, upgrade to MailTransport in Phase 9.
 */
export function SendDialog({
  quoteId,
  number,
  url: first,
  onClose,
}: {
  quoteId: string;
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
  const error = mint.error ?? revoke.error;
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
