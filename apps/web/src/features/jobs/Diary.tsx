import { AttachmentTagSchema, type DiaryEntry, type DiaryKind } from '@openglazier/contracts';
import {
  Anchor,
  Badge,
  Button,
  Checkbox,
  FileInput,
  Group,
  Image,
  MultiSelect,
  Paper,
  Stack,
  TagsInput,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { diaryQuery, jobsApi } from './api.js';

const KIND: Readonly<Record<DiaryKind, [string, string]>> = {
  note: ['✎', 'Note'],
  photo: ['▣', 'Photo'],
  file: ['▤', 'File'],
  email: ['✉', 'Email'],
  sms: ['✆', 'Text'],
  system: ['⚙', 'System'],
  acceptance: ['✔', 'Accepted'],
  payment: ['$', 'Payment'],
};
const when = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });

export function Entry({ e, onPin }: { e: DiaryEntry; onPin?: (pinned: boolean) => void }) {
  const [icon, label] = KIND[e.kind];
  return (
    <Paper withBorder p="sm" component="article">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Text aria-label={label} title={label} fw={700}>
            {icon}
          </Text>
          <Stack gap={4}>
            <Text style={{ whiteSpace: 'pre-wrap' }}>{e.body}</Text>
            <Group gap={4}>
              <Text size="xs" c="dimmed">
                {when.format(new Date(e.createdAt))}
              </Text>
              {e.tags.map((t) => (
                <Badge key={t} size="xs" variant="light">
                  {t}
                </Badge>
              ))}
            </Group>
            {e.attachments.length > 0 && (
              <Group gap="xs">
                {e.attachments.map((a) =>
                  a.mime.startsWith('image/') ? (
                    <Anchor key={a.id} href={a.url} target="_blank" rel="noreferrer">
                      <Image
                        src={a.url}
                        alt={a.tags.join(', ') || 'Photo'}
                        h={96}
                        w="auto"
                        radius="sm"
                      />
                    </Anchor>
                  ) : (
                    <Anchor key={a.id} href={a.url} target="_blank" rel="noreferrer">
                      {`PDF (${Math.ceil(a.bytes / 1024)} KB)`}
                    </Anchor>
                  ),
                )}
              </Group>
            )}
          </Stack>
        </Group>
        {onPin && (
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              onPin(!e.pinned);
            }}
          >
            {e.pinned ? 'Unpin' : 'Pin'}
          </Button>
        )}
      </Group>
    </Paper>
  );
}

/** A job's timeline: pinned notes on top until unpinned, a note composer, photo and file upload. */
export function Diary({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const { data: entries = [] } = useQuery(diaryQuery(jobId));
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [fileTags, setFileTags] = useState<string[]>([]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['diary'] });
  const note = useMutation({
    mutationFn: () => jobsApi.addNote(jobId, { body, pinned, tags }),
    onSuccess: async () => {
      setBody('');
      setPinned(false);
      setTags([]);
      await refresh();
    },
  });
  const upload = useMutation({
    mutationFn: (f: File) => {
      const form = new FormData();
      form.set('file', f);
      form.set('body', body);
      form.set('tags', tags.join(','));
      form.set('attachmentTags', fileTags.join(','));
      return jobsApi.addFile(jobId, form);
    },
    onSuccess: async () => {
      setFile(null);
      setBody('');
      await refresh();
    },
  });
  const pin = useMutation({
    mutationFn: ({ id, to }: { id: string; to: boolean }) => jobsApi.pin(id, to),
    onSuccess: refresh,
  });
  const onPin = (id: string) => (to: boolean) => {
    pin.mutate({ id, to });
  };
  const top = entries.filter((e) => e.pinned);
  const rest = entries.filter((e) => !e.pinned);

  return (
    <Stack>
      <Title order={3}>Diary</Title>
      {top.length > 0 && (
        <Paper component="section" aria-label="Pinned" bg="yellow.0" p="sm" withBorder>
          <Stack gap="xs">
            <Text fw={600}>Pinned</Text>
            {top.map((e) => (
              <Entry key={e.id} e={e} onPin={onPin(e.id)} />
            ))}
          </Stack>
        </Paper>
      )}
      <Paper withBorder p="sm">
        <Stack gap="xs">
          <Textarea
            label="New note"
            autosize
            minRows={2}
            value={body}
            onChange={(e) => {
              setBody(e.currentTarget.value);
            }}
          />
          <Group align="end">
            <TagsInput label="Tags" value={tags} onChange={setTags} maxTags={20} w={260} />
            <Checkbox
              label="Pin"
              checked={pinned}
              onChange={(e) => {
                setPinned(e.currentTarget.checked);
              }}
            />
            <Button
              disabled={body.trim() === ''}
              loading={note.isPending}
              onClick={() => {
                note.mutate();
              }}
            >
              Add note
            </Button>
          </Group>
          <Group align="end">
            <FileInput
              label="Photo or file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              clearable
              value={file}
              onChange={setFile}
              w={260}
            />
            <MultiSelect
              label="Photo tags"
              data={AttachmentTagSchema.options.map((v) => ({
                value: v,
                label: v.replace('_', ' '),
              }))}
              value={fileTags}
              onChange={setFileTags}
              w={260}
            />
            <Button
              variant="default"
              disabled={file === null}
              loading={upload.isPending}
              onClick={() => {
                if (file) upload.mutate(file);
              }}
            >
              Upload
            </Button>
          </Group>
        </Stack>
      </Paper>
      {rest.length === 0 && top.length === 0 ? (
        <Text c="dimmed">Nothing in the diary yet.</Text>
      ) : (
        rest.map((e) => <Entry key={e.id} e={e} onPin={onPin(e.id)} />)
      )}
    </Stack>
  );
}
