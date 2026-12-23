import {
  AuthErrorCode,
  DEFAULT_TIMEZONE,
  PASSWORD_MIN_LENGTH,
  SetupRequestSchema,
  type SetupRequest,
  type Units,
} from '@openglazier/contracts';
import {
  Button,
  Code,
  Container,
  Group,
  Paper,
  PasswordInput,
  Progress,
  Stack,
  Stepper,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ApiError, applyFieldErrors } from '../api/client.js';
import { api, omitBlank, setupStatusQuery } from '../api/endpoints.js';
import { FormError, TimezoneSelect, UnitsInput } from '../fields.js';

const emptyCompany = { name: '', phone: '', email: '', address: '', gstNumber: '' };

interface SetupValues {
  setupToken: string;
  owner: { email: string; password: string };
  confirmPassword: string;
  company: typeof emptyCompany;
  units: Units;
  timezone: string;
  domain: string;
}

const STEPS = [
  { label: 'Setup token', fields: ['setupToken'] },
  { label: 'Owner account', fields: ['owner.email', 'owner.password', 'confirmPassword'] },
  {
    label: 'Company',
    fields: [
      'company.name',
      'company.phone',
      'company.email',
      'company.address',
      'company.gstNumber',
    ],
  },
  { label: 'Preferences', fields: ['units', 'timezone'] },
  { label: 'Domain', fields: ['domain'] },
  { label: 'Review', fields: [] },
] as const;
const LAST = STEPS.length - 1;

function toRequest(v: SetupValues): SetupRequest {
  const domain = v.domain.trim();
  return {
    setupToken: v.setupToken.trim(),
    owner: v.owner,
    company: omitBlank(v.company),
    units: v.units,
    currency: 'CAD',
    timezone: v.timezone,
    ...(domain === '' ? {} : { domain }),
  };
}

const resolveSetup = schemaResolver(SetupRequestSchema, { sync: true });

function firstStepWith(paths: readonly string[]): number {
  const step = STEPS.findIndex((s) => s.fields.some((f) => paths.includes(f)));
  return step === -1 ? 0 : step;
}

export function SetupPage() {
  const [active, setActive] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const form = useForm<SetupValues>({
    initialValues: {
      setupToken: '',
      owner: { email: '', password: '' },
      confirmPassword: '',
      company: emptyCompany,
      units: 'imperial',
      timezone: DEFAULT_TIMEZONE,
      domain: '',
    },
    validate: (v) => ({
      ...resolveSetup(toRequest(v)),
      ...(v.confirmPassword === v.owner.password
        ? {}
        : { confirmPassword: 'Passwords do not match' }),
    }),
  });

  const setup = useMutation({
    mutationFn: api.setup,
    meta: { inlineErrors: true },
    onSuccess: () => {
      queryClient.setQueryData(setupStatusQuery.queryKey, { configured: true });
      void navigate({ to: '/' });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === AuthErrorCode.INVALID_SETUP_TOKEN) {
        form.setFieldError(
          'setupToken',
          'That setup token is wrong. Copy it again from the server log.',
        );
        setActive(0);
      } else if (error instanceof ApiError && error.code === AuthErrorCode.ALREADY_CONFIGURED) {
        queryClient.setQueryData(setupStatusQuery.queryKey, { configured: true });
        void navigate({ to: '/login' });
      } else if (error instanceof ApiError && applyFieldErrors(form, error)) {
        setActive(firstStepWith(Object.keys(error.fieldErrors)));
      }
    },
  });

  // Screen-reader and keyboard users land on the new step, not on the old button.
  useEffect(() => {
    heading.current?.focus();
  }, [active]);

  const step = STEPS[active] ?? STEPS[0];

  function next() {
    const invalid = step.fields.filter((field) => form.validateField(field).hasError);
    if (invalid.length === 0) setActive(active + 1);
  }

  function submit() {
    const { hasErrors, errors } = form.validate();
    if (hasErrors) setActive(firstStepWith(Object.keys(errors)));
    else setup.mutate(toRequest(form.values));
  }

  return (
    <Container size="sm" py="xl" px="md">
      <Stack>
        <Text c="dimmed" size="sm">
          Set up OpenGlazier
        </Text>
        <Stepper
          active={active}
          onStepClick={setActive}
          allowNextStepsSelect={false}
          size="xs"
          visibleFrom="sm"
        >
          {STEPS.map((s) => (
            <Stepper.Step key={s.label} label={s.label} />
          ))}
        </Stepper>
        <Progress
          hiddenFrom="sm"
          value={((active + 1) / STEPS.length) * 100}
          aria-label={`Step ${active + 1} of ${STEPS.length}`}
        />
        <Paper withBorder p="lg" radius="md">
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (active === LAST) submit();
              else next();
            }}
          >
            <Stack>
              <Title order={2} ref={heading} tabIndex={-1}>
                {step.label}
              </Title>
              <Text size="sm" c="dimmed">
                Step {active + 1} of {STEPS.length}
              </Text>

              {active === 0 && (
                <>
                  <Text size="sm">
                    The token is printed in the server log on first start. You can also run{' '}
                    <Code>openglazier setup-token</Code> on the server.
                  </Text>
                  <TextInput
                    label="Setup token"
                    required
                    autoComplete="off"
                    {...form.getInputProps('setupToken')}
                  />
                </>
              )}

              {active === 1 && (
                <>
                  <Text size="sm">This is the only account. You sign in with it.</Text>
                  <TextInput
                    label="Email"
                    type="email"
                    required
                    autoComplete="username"
                    {...form.getInputProps('owner.email')}
                  />
                  <PasswordInput
                    label="Password"
                    required
                    autoComplete="new-password"
                    description={`Use ${PASSWORD_MIN_LENGTH} or more characters`}
                    {...form.getInputProps('owner.password')}
                  />
                  <PasswordInput
                    label="Confirm password"
                    required
                    autoComplete="new-password"
                    {...form.getInputProps('confirmPassword')}
                  />
                </>
              )}

              {active === 2 && (
                <>
                  <Text size="sm">
                    Shown on quotes and invoices. Optional; you can fill it in later in Settings.
                  </Text>
                  <TextInput
                    label="Company name"
                    autoComplete="organization"
                    {...form.getInputProps('company.name')}
                  />
                  <TextInput
                    label="Phone"
                    type="tel"
                    autoComplete="tel"
                    {...form.getInputProps('company.phone')}
                  />
                  <TextInput
                    label="Company email"
                    type="email"
                    autoComplete="email"
                    {...form.getInputProps('company.email')}
                  />
                  <Textarea
                    label="Address"
                    autosize
                    minRows={2}
                    autoComplete="street-address"
                    {...form.getInputProps('company.address')}
                  />
                  <TextInput label="GST/HST number" {...form.getInputProps('company.gstNumber')} />
                </>
              )}

              {active === 3 && (
                <>
                  <UnitsInput
                    value={form.values.units}
                    onChange={(units) => {
                      form.setFieldValue('units', units);
                    }}
                    description="You can switch later in Settings."
                  />
                  <TextInput
                    label="Currency"
                    value="CAD (Canadian dollar)"
                    readOnly
                    description="OpenGlazier works in Canadian dollars only."
                  />
                  <TimezoneSelect
                    value={form.values.timezone}
                    error={form.errors['timezone']}
                    onChange={(tz) => {
                      form.setFieldValue('timezone', tz);
                    }}
                  />
                </>
              )}

              {active === 4 && (
                <>
                  <Text size="sm">
                    The web address customers use for the portal, for example glass.example.com.
                    Optional: it can be set later in Settings. Once the domain points at this
                    server, HTTPS turns on by itself the first time someone opens it.
                  </Text>
                  <TextInput
                    label="Domain (optional)"
                    placeholder="glass.example.com"
                    autoComplete="off"
                    {...form.getInputProps('domain')}
                  />
                </>
              )}

              {active === LAST && <Review values={form.values} />}

              <FormError
                error={setup.error}
                handled={[AuthErrorCode.INVALID_SETUP_TOKEN, AuthErrorCode.ALREADY_CONFIGURED]}
              />

              <Group justify="space-between">
                {active > 0 ? (
                  <Button
                    variant="default"
                    onClick={() => {
                      setActive(active - 1);
                    }}
                  >
                    Back
                  </Button>
                ) : (
                  <span />
                )}
                <Group>
                  {active === 2 && (
                    <Button
                      variant="subtle"
                      onClick={() => {
                        form.setFieldValue('company', emptyCompany);
                        setActive(active + 1);
                      }}
                    >
                      Skip
                    </Button>
                  )}
                  <Button type="submit" loading={setup.isPending}>
                    {active === LAST ? 'Finish setup' : 'Next'}
                  </Button>
                </Group>
              </Group>
            </Stack>
          </form>
        </Paper>
      </Stack>
    </Container>
  );
}

function Review({ values }: { values: SetupValues }) {
  const rows: [string, string][] = [
    ['Owner email', values.owner.email],
    ['Company', values.company.name || 'Not set'],
    ['Units', values.units === 'imperial' ? 'Imperial (inches)' : 'Metric (millimetres)'],
    ['Currency', 'CAD'],
    ['Time zone', values.timezone],
    ['Domain', values.domain.trim() || 'Not set (add it later in Settings)'],
  ];
  return (
    <Table>
      <Table.Tbody>
        {rows.map(([label, value]) => (
          <Table.Tr key={label}>
            <Table.Th scope="row">{label}</Table.Th>
            <Table.Td>{value}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
