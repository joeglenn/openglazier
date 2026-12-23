import { DomainCheckRequestSchema, type DomainCheckResponse } from '@openglazier/contracts';
import { Alert, Anchor, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { applyFieldErrors } from '../api/client.js';
import { api, instanceQuery } from '../api/endpoints.js';

const resolveDomain = schemaResolver(DomainCheckRequestSchema, { sync: true });

export function DomainPanel() {
  const { data: instance } = useSuspenseQuery(instanceQuery);
  const queryClient = useQueryClient();
  const form = useForm({
    initialValues: { domain: instance.domain ?? '' },
    validate: resolveDomain,
  });
  const check = useMutation({ mutationFn: api.checkDomain });
  const save = useMutation({
    mutationFn: api.saveDomain,
    onSuccess: (saved) => {
      queryClient.setQueryData(instanceQuery.queryKey, saved);
      notifications.show({
        color: 'green',
        message: saved.domain ? 'Domain saved' : 'Domain removed',
      });
    },
  });
  const onFieldError = { onError: (e: Error) => applyFieldErrors(form, e) };

  return (
    <Stack>
      <Text size="sm">
        Point a DNS A record for your domain at this server, check it here, then save. HTTPS turns
        on automatically the first time someone opens the domain; there is no certificate to set up.
      </Text>
      <Text size="sm">
        Public address:{' '}
        {instance.publicBaseUrl === undefined ? (
          'not set. Until you add a domain, OpenGlazier is only reachable on your own network.'
        ) : (
          <Anchor href={instance.publicBaseUrl}>{instance.publicBaseUrl}</Anchor>
        )}
      </Text>
      <form
        noValidate
        onSubmit={form.onSubmit(({ domain }) => {
          check.mutate(domain, onFieldError);
        })}
      >
        <Stack>
          <TextInput
            label="Domain"
            placeholder="glass.example.com"
            autoComplete="off"
            {...form.getInputProps('domain')}
            onChange={(e) => {
              form.setFieldValue('domain', e.currentTarget.value);
              check.reset();
            }}
          />
          <Group>
            <Button type="submit" loading={check.isPending}>
              Check DNS
            </Button>
            <Button
              variant="light"
              loading={save.isPending && save.variables !== null}
              onClick={() => {
                if (!form.validate().hasErrors) save.mutate(form.values.domain, onFieldError);
              }}
            >
              Save domain
            </Button>
            {instance.domain !== undefined && (
              <Button
                variant="subtle"
                color="red"
                onClick={() => {
                  save.mutate(null);
                }}
              >
                Remove domain
              </Button>
            )}
          </Group>
        </Stack>
      </form>
      {check.data && <DnsResult result={check.data} />}
    </Stack>
  );
}

function DnsResult({ result }: { result: DomainCheckResponse }) {
  return (
    <Alert
      color={result.pointsHere ? 'green' : 'yellow'}
      title={
        result.pointsHere
          ? `Pass: ${result.domain} points to this server`
          : `Fail: ${result.domain} does not point to this server yet`
      }
    >
      <Text size="sm">
        {result.domain} resolves to:{' '}
        {result.addresses.length > 0
          ? result.addresses.join(', ')
          : 'nothing (no DNS records found)'}
      </Text>
      <Text size="sm">This server: {result.serverAddresses.join(', ')}</Text>
      {!result.pointsHere && (
        <Text size="sm" mt="xs">
          You can still save it. HTTPS starts working once DNS points here (DNS changes can take an
          hour).
        </Text>
      )}
    </Alert>
  );
}
