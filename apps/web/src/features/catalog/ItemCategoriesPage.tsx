import { ItemCategoryInputSchema, type ItemField } from '@openglazier/contracts';
import { Button, FileButton, Group, Image, Select, Stack, TextInput, Title } from '@mantine/core';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { applyFieldErrors } from '../../api/client.js';
import { itemCategoriesQuery, quotesApi, type ItemCategoryBody } from '../quotes/api.js';
import { RowsTable, useCatalogMutation } from './RowsTable.js';

const PATH = '/catalog/item-categories';
const blankField = (): ItemField => ({ key: '', label: '', type: 'text' });
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Catalog → Item categories (D20): job items that are not designs, with their own fields. */
export function ItemCategoriesPage() {
  const { data: categories } = useSuspenseQuery(itemCategoriesQuery);
  const [name, setName] = useState('');
  const [fields, setFields] = useState<ItemField[]>([blankField()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const add = useCatalogMutation(
    (v: ItemCategoryBody) => quotesApi.createCategory(v),
    () => {
      setName('');
      setFields([blankField()]);
    },
  );
  const image = useCatalogMutation(({ id, file }: { id: string; file: File }) =>
    quotesApi.categoryImage(id, file),
  );
  const submit = () => {
    const body = {
      name,
      fields: fields
        .filter((f) => f.label.trim() !== '')
        .map((f) => ({ ...f, key: slug(f.label) })),
    };
    const r = ItemCategoryInputSchema.safeParse(body);
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    add.mutate(body, { onError: (e) => applyFieldErrors({ setErrors }, e) });
  };
  return (
    <Stack>
      <RowsTable
        label="Item categories"
        path={PATH}
        rows={categories}
        columns={[
          ['Name', (c) => c.name],
          ['Fields', (c) => c.fields.map((f) => `${f.label} (${f.type})`).join(', ') || '—'],
          [
            'Image',
            (c) => (
              <Group gap="xs" wrap="nowrap">
                {c.imageUrl && <Image src={c.imageUrl} alt={c.name} h={32} w="auto" />}
                <FileButton
                  accept="image/png,image/jpeg"
                  onChange={(file) => {
                    if (file) image.mutate({ id: c.id, file });
                  }}
                >
                  {(props) => (
                    <Button size="xs" variant="default" {...props}>
                      {c.imageUrl ? 'Replace' : 'Add image'}
                    </Button>
                  )}
                </FileButton>
              </Group>
            ),
          ],
        ]}
      />
      <Title order={3}>Add an item category</Title>
      <TextInput
        label="Name"
        value={name}
        error={errors['name']}
        onChange={(e) => {
          setName(e.currentTarget.value);
        }}
        maw={360}
      />
      {fields.map((f, i) => (
        <Group key={i} align="end">
          <TextInput
            label={`Field ${i + 1}`}
            value={f.label}
            error={errors[`fields.${i}.key`] ?? errors['fields']}
            onChange={(e) => {
              const label = e.currentTarget.value;
              setFields(fields.map((x, j) => (j === i ? { ...x, label } : x)));
            }}
          />
          <Select
            label="Type"
            allowDeselect={false}
            data={[
              { value: 'length', label: 'Length' },
              { value: 'number', label: 'Number' },
              { value: 'text', label: 'Text' },
            ]}
            value={f.type}
            onChange={(type) => {
              if (type === 'length' || type === 'number' || type === 'text')
                setFields(fields.map((x, j) => (j === i ? { ...x, type } : x)));
            }}
            w={140}
          />
        </Group>
      ))}
      <Group>
        <Button
          variant="default"
          onClick={() => {
            setFields([...fields, blankField()]);
          }}
        >
          Another field
        </Button>
        <Button loading={add.isPending} onClick={submit}>
          Add category
        </Button>
      </Group>
    </Stack>
  );
}
