import type { DesignCreate, DesignModuleId } from '@openglazier/contracts';
import type { Template } from '@openglazier/core/design-engine';
import { Button, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { designApi, designQuery, designTemplatesQuery } from './api.js';
import type { Draft } from './designer-shell.js';

/** The template picker's options: the built-in templates, then the owner's saved ones. */
export function useTemplateOptions(
  moduleId: DesignModuleId,
  builtIns: readonly Template<unknown>[],
) {
  const saved = useQuery(designTemplatesQuery).data?.filter((d) => d.moduleId === moduleId) ?? [];
  return [
    { group: 'Built-in', items: builtIns.map((t) => ({ value: t.id, label: t.name })) },
    ...(saved.length
      ? [{ group: 'Saved templates', items: saved.map((d) => ({ value: d.id, label: d.name })) }]
      : []),
  ];
}

/**
 * The template the url names: a built-in one, else a saved design's input (a template's id);
 * undefined while that loads. Anything else starts from the first built-in.
 */
export function useWantedTemplate<I>(
  builtIns: readonly Template<I>[],
  wanted: string | undefined,
  parse: (raw: unknown) => I | undefined,
): Template<I> | undefined {
  const builtIn = builtIns.find((t) => t.id === wanted);
  const own = useQuery({
    ...designQuery(wanted ?? ''),
    enabled: wanted !== undefined && builtIn === undefined,
    retry: false,
  });
  if (builtIn) return builtIn;
  if (wanted !== undefined && own.isPending) return undefined;
  const input = own.data && parse(own.data.input);
  return own.data && input !== undefined
    ? { id: own.data.id, name: own.data.name, input }
    : builtIns[0];
}

/** Saves the design as it stands as a new template, beside the built-in ones. */
export function SaveAsTemplate<I>({ d }: { d: Draft<I> }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: () =>
      designApi.create({
        moduleId: d.moduleId,
        name: d.name.trim(),
        input: d.input as unknown as DesignCreate['input'], // module inputs are plain JSON
        isTemplate: true,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: designTemplatesQuery.queryKey }),
  });
  return (
    <>
      <Button
        variant="default"
        disabled={d.name.trim() === ''}
        loading={save.isPending}
        onClick={() => {
          save.mutate();
        }}
      >
        Save as template
      </Button>
      {save.isSuccess && (
        <Text size="xs" c="dimmed" role="status">
          {`Saved as the template "${save.data.name}".`}
        </Text>
      )}
    </>
  );
}
