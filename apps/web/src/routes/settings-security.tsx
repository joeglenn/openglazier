import {
  PASSWORD_MIN_LENGTH,
  PasswordChangeSchema,
  TotpConfirmSchema,
  TotpDisableSchema,
} from '@openglazier/contracts';
import {
  Box,
  Button,
  Code,
  Divider,
  PasswordInput,
  QRCode,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { applyFieldErrors } from '../api/client.js';
import { api, meQuery } from '../api/endpoints.js';

const resolvePassword = schemaResolver(PasswordChangeSchema, { sync: true });
const resolveCode = schemaResolver(TotpConfirmSchema, { sync: true });
const resolveDisable = schemaResolver(TotpDisableSchema, { sync: true });

export function SecurityPanel() {
  return (
    <Stack gap="xl">
      <PasswordForm />
      <Divider />
      <TotpSection />
    </Stack>
  );
}

function PasswordForm() {
  const form = useForm({
    initialValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
    validate: (v) => ({
      ...resolvePassword(v),
      ...(v.confirmPassword === v.newPassword ? {} : { confirmPassword: 'Passwords do not match' }),
    }),
  });
  const change = useMutation({
    mutationFn: api.changePassword,
    onSuccess: () => {
      form.reset();
      notifications.show({ color: 'green', message: 'Password changed' });
    },
    onError: (e) => applyFieldErrors(form, e),
  });
  return (
    <form
      noValidate
      onSubmit={form.onSubmit(({ currentPassword, newPassword }) => {
        change.mutate({ currentPassword, newPassword });
      })}
    >
      <Stack>
        <Title order={3}>Change password</Title>
        <PasswordInput
          label="Current password"
          required
          autoComplete="current-password"
          {...form.getInputProps('currentPassword')}
        />
        <PasswordInput
          label="New password"
          required
          autoComplete="new-password"
          description={`Use ${PASSWORD_MIN_LENGTH} or more characters`}
          {...form.getInputProps('newPassword')}
        />
        <PasswordInput
          label="Confirm new password"
          required
          autoComplete="new-password"
          {...form.getInputProps('confirmPassword')}
        />
        <Button type="submit" loading={change.isPending} w="fit-content">
          Change password
        </Button>
      </Stack>
    </form>
  );
}

function TotpSection() {
  const { data: me } = useSuspenseQuery(meQuery);
  const queryClient = useQueryClient();
  const refreshMe = () => queryClient.invalidateQueries({ queryKey: meQuery.queryKey });

  const enroll = useMutation({ mutationFn: api.enrollTotp });
  const codeForm = useForm({ initialValues: { code: '' }, validate: resolveCode });
  const confirm = useMutation({
    mutationFn: api.confirmTotp,
    onSuccess: async () => {
      enroll.reset();
      codeForm.reset();
      await refreshMe();
      notifications.show({ color: 'green', message: 'Two-factor sign-in is on' });
    },
    onError: (e) => applyFieldErrors(codeForm, e),
  });
  const disableForm = useForm({ initialValues: { password: '' }, validate: resolveDisable });
  const disable = useMutation({
    mutationFn: api.disableTotp,
    onSuccess: async () => {
      disableForm.reset();
      await refreshMe();
      notifications.show({ color: 'green', message: 'Two-factor sign-in is off' });
    },
    onError: (e) => applyFieldErrors(disableForm, e),
  });

  if (me.totpEnabled) {
    return (
      <form
        noValidate
        onSubmit={disableForm.onSubmit(({ password }) => {
          disable.mutate(password);
        })}
      >
        <Stack>
          <Title order={3}>Two-factor sign-in</Title>
          <Text size="sm">On. Sign-in asks for a code from your authenticator app.</Text>
          <PasswordInput
            label="Password"
            description="Needed to turn two-factor off."
            required
            autoComplete="current-password"
            {...disableForm.getInputProps('password')}
          />
          <Button
            type="submit"
            color="red"
            variant="light"
            loading={disable.isPending}
            w="fit-content"
          >
            Turn off two-factor
          </Button>
        </Stack>
      </form>
    );
  }

  return (
    <Stack>
      <Title order={3}>Two-factor sign-in</Title>
      <Text size="sm">Off. Turn it on so a stolen password alone cannot open your account.</Text>
      {enroll.data === undefined ? (
        <Button
          w="fit-content"
          loading={enroll.isPending}
          onClick={() => {
            enroll.mutate();
          }}
        >
          Set up two-factor sign-in
        </Button>
      ) : (
        <form
          noValidate
          onSubmit={codeForm.onSubmit(({ code }) => {
            confirm.mutate(code);
          })}
        >
          <Stack>
            <Text size="sm">
              Scan this with your authenticator app, then enter the code it shows.
            </Text>
            <Box role="img" aria-label="QR code for your authenticator app" w={180}>
              <QRCode value={enroll.data.otpauthUrl} size={180} />
            </Box>
            <Text size="sm">
              Cannot scan? Enter this key instead: <Code>{enroll.data.secret}</Code>
            </Text>
            <TextInput
              label="Code from your app"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              autoFocus
              {...codeForm.getInputProps('code')}
            />
            <Button type="submit" loading={confirm.isPending} w="fit-content">
              Turn on two-factor
            </Button>
          </Stack>
        </form>
      )}
    </Stack>
  );
}
