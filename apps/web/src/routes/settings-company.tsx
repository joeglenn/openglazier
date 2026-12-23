import {
  CompanySettingsUpdateSchema,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  type CompanySettings,
} from '@openglazier/contracts';
import { Button, FileInput, Image, Stack, TextInput, Textarea, Title } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { applyFieldErrors } from '../api/client.js';
import { api, companyQuery, omitBlank } from '../api/endpoints.js';
import { TimezoneSelect, UnitsInput } from '../fields.js';

const resolveCompany = schemaResolver(CompanySettingsUpdateSchema, { sync: true });

/** Client-side mirror of the api's logo rule; null when the file is fine. */
export function checkLogo(file: { type: string; size: number }): string | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) {
    return 'Logo must be a PNG or JPEG (SVG is not allowed).';
  }
  if (file.size > LOGO_MAX_BYTES) return 'Logo must be 2 MB or smaller.';
  return null;
}

function useSaveCompany(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.saveCompany,
    onSuccess: (company) => {
      queryClient.setQueryData(companyQuery.queryKey, company);
      onSaved?.();
    },
  });
}

export function CompanyPanel() {
  const { data: company } = useSuspenseQuery(companyQuery);
  return (
    <Stack gap="xl">
      <CompanyForm company={company} />
      <LogoUpload logoUrl={company.logoUrl} />
    </Stack>
  );
}

interface CompanyValues {
  name: string;
  phone: string;
  email: string;
  address: string;
  gstNumber: string;
  timezone: string;
}

function toUpdate(company: CompanySettings, { timezone, ...profile }: CompanyValues) {
  return { ...omitBlank(profile), units: company.units, currency: company.currency, timezone };
}

function CompanyForm({ company }: { company: CompanySettings }) {
  const form = useForm<CompanyValues>({
    initialValues: {
      name: company.name ?? '',
      phone: company.phone ?? '',
      email: company.email ?? '',
      address: company.address ?? '',
      gstNumber: company.gstNumber ?? '',
      timezone: company.timezone,
    },
    validate: (v) => resolveCompany(toUpdate(company, v)),
  });
  const save = useSaveCompany(() =>
    notifications.show({ color: 'green', message: 'Company details saved' }),
  );

  return (
    <form
      noValidate
      onSubmit={form.onSubmit((v) => {
        save.mutate(toUpdate(company, v), { onError: (e) => applyFieldErrors(form, e) });
      })}
    >
      <Stack>
        <Title order={3}>Company details</Title>
        <TextInput
          label="Company name"
          autoComplete="organization"
          {...form.getInputProps('name')}
        />
        <TextInput label="Phone" type="tel" autoComplete="tel" {...form.getInputProps('phone')} />
        <TextInput
          label="Company email"
          type="email"
          autoComplete="email"
          {...form.getInputProps('email')}
        />
        <Textarea
          label="Address"
          autosize
          minRows={2}
          autoComplete="street-address"
          {...form.getInputProps('address')}
        />
        <TextInput label="GST/HST number" {...form.getInputProps('gstNumber')} />
        <TimezoneSelect
          value={form.values.timezone}
          error={form.errors['timezone']}
          onChange={(tz) => {
            form.setFieldValue('timezone', tz);
          }}
        />
        <Button type="submit" loading={save.isPending} w="fit-content">
          Save company details
        </Button>
      </Stack>
    </form>
  );
}

function LogoUpload({ logoUrl }: { logoUrl: string | undefined }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (file === null) return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [file]);

  const upload = useMutation({
    mutationFn: api.uploadLogo,
    onSuccess: ({ logoUrl: saved }) => {
      queryClient.setQueryData(companyQuery.queryKey, (c) => c && { ...c, logoUrl: saved });
      setFile(null);
      notifications.show({ color: 'green', message: 'Logo uploaded' });
    },
    onError: (e) =>
      applyFieldErrors(
        {
          setErrors: (errors) => {
            setError(errors['file'] ?? null);
          },
        },
        e,
      ),
  });

  const shown = preview ?? logoUrl;
  return (
    <Stack>
      <Title order={3}>Logo</Title>
      {shown !== undefined && (
        <Image
          src={shown}
          alt={preview ? 'Preview of the new logo' : 'Current logo'}
          h={80}
          w="auto"
          fit="contain"
        />
      )}
      <FileInput
        label="Logo file"
        description="PNG or JPEG, up to 2 MB. Shown on quotes, invoices and the customer portal."
        accept={LOGO_TYPES.join(',')}
        clearable
        value={file}
        error={error}
        onChange={(picked) => {
          const problem = picked === null ? null : checkLogo(picked);
          setError(problem);
          setFile(problem === null ? picked : null);
        }}
      />
      <Button
        w="fit-content"
        disabled={file === null}
        loading={upload.isPending}
        onClick={() => {
          if (file !== null) upload.mutate(file);
        }}
      >
        Upload logo
      </Button>
    </Stack>
  );
}

export function UnitsPanel() {
  const { data: company } = useSuspenseQuery(companyQuery);
  // Local state so the radio moves on click, not after the save round-trip.
  const [units, setUnits] = useState(company.units);
  const save = useSaveCompany();
  return (
    <UnitsInput
      value={units}
      description="How lengths are shown and typed. Stored measurements do not change."
      onChange={(next) => {
        setUnits(next);
        save.mutate(CompanySettingsUpdateSchema.parse({ ...company, units: next }), {
          onError: () => {
            setUnits(company.units);
          },
        });
      }}
    />
  );
}
