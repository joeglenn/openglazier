import type { Task } from '@openglazier/contracts';
import {
  Button,
  Card,
  Checkbox,
  Group,
  MultiSelect,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { jobTasksQuery, tasksApi } from './api.js';
import { WriteError } from './WriteError.js';

// shortcut: the browser's date stands in for the company timezone's, upgrade if they ever differ.
const today = () => new Date().toLocaleDateString('en-CA');

export function TasksPanel({ jobId }: { jobId: string }) {
  const queryClient = useQueryClient();
  const { data: tasks } = useSuspenseQuery(jobTasksQuery(jobId));
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['jobs', jobId] });
  const add = useMutation({
    mutationFn: () =>
      tasksApi.create(jobId, { title: title.trim(), dueOn: dueOn || null, dependsOn }),
    onSuccess: async () => {
      setTitle('');
      setDueOn('');
      setDependsOn([]);
      await refresh();
    },
    onError: (e) => applyFieldErrors({ setErrors }, e),
  });
  const tick = useMutation({
    meta: { inlineErrors: true },
    mutationFn: (t: Task) =>
      t.status === 'OPEN' ? tasksApi.complete(t.id, t.version) : tasksApi.reopen(t.id, t.version),
    onSuccess: refresh,
  });
  const name = (id: string) => tasks.find((t) => t.id === id)?.title ?? 'another task';

  return (
    <Card withBorder component="section" aria-label="Tasks">
      <Title order={3} mb="xs">
        Tasks
      </Title>
      <WriteError
        error={tick.error}
        onReload={() => {
          tick.reset();
          void refresh();
        }}
      />
      <Stack gap="xs" my="xs">
        {tasks.length === 0 && <Text c="dimmed">No tasks yet.</Text>}
        {tasks.map((t) => {
          const overdue = t.status === 'OPEN' && t.dueOn !== null && t.dueOn < today();
          const waiting = t.dependsOn.filter(
            (d) => tasks.find((x) => x.id === d)?.status === 'OPEN',
          );
          return (
            <Group key={t.id} justify="space-between" wrap="nowrap">
              <Checkbox
                label={t.title}
                checked={t.status === 'DONE'}
                disabled={t.blocked || tick.isPending}
                onChange={() => {
                  tick.mutate(t);
                }}
              />
              <Text size="sm" c={overdue ? 'red' : 'dimmed'}>
                {t.blocked
                  ? `Waiting on: ${waiting.map(name).join(', ')}`
                  : t.dueOn && `${overdue ? 'Overdue, due' : 'Due'} ${t.dueOn}`}
              </Text>
            </Group>
          );
        })}
      </Stack>
      <form
        aria-label="Add a task"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() === '') setErrors({ title: 'Required' });
          else add.mutate();
        }}
      >
        <Stack gap="xs">
          <Group grow align="start">
            <TextInput
              label="Task"
              value={title}
              error={errors['title']}
              onChange={(e) => {
                setTitle(e.currentTarget.value);
              }}
            />
            <TextInput
              label="Due"
              type="date"
              value={dueOn}
              error={errors['dueOn']}
              onChange={(e) => {
                setDueOn(e.currentTarget.value);
              }}
              maw={170}
            />
          </Group>
          {tasks.length > 0 && (
            <MultiSelect
              label="Depends on"
              data={tasks.map((t) => ({ value: t.id, label: t.title }))}
              value={dependsOn}
              error={errors['dependsOn']}
              onChange={setDependsOn}
            />
          )}
          <Button type="submit" loading={add.isPending} style={{ alignSelf: 'flex-start' }}>
            Add task
          </Button>
        </Stack>
      </form>
    </Card>
  );
}
