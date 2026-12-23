import { AuthErrorCode, LoginRequestSchema, type LoginRequest } from '@openglazier/contracts';
import {
  Button,
  Container,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { schemaResolver, useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.js';
import { api, meQuery } from '../api/endpoints.js';
import { FormError } from '../fields.js';

const resolveLogin = schemaResolver(LoginRequestSchema, { sync: true });
/** Used only if the api forgets Retry-After on a 429. */
const DEFAULT_LOCKOUT_SECONDS = 60;

interface LoginValues {
  email: string;
  password: string;
  totp: string;
}

/** Seconds left until `until` (epoch ms), ticking once a second. */
function useSecondsLeft(until: number): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds === 0) clearInterval(timer);
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => {
      clearInterval(timer);
    };
  }, [until]);
  return left;
}

export function LoginPage() {
  const [needTotp, setNeedTotp] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const secondsLeft = useSecondsLeft(lockedUntil);
  const totpInput = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const next = new URLSearchParams(useLocation().searchStr).get('next');

  const toRequest = (v: LoginValues): LoginRequest =>
    needTotp ? v : { email: v.email, password: v.password };
  const form = useForm<LoginValues>({
    initialValues: { email: '', password: '', totp: '' },
    validate: (v) => resolveLogin(toRequest(v)),
  });

  const login = useMutation({
    mutationFn: api.login,
    meta: { inlineErrors: true },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: meQuery.queryKey });
      // Only the field app asks to come back (its pairing hint); anything else is the dashboard.
      void navigate({ to: next === '/field' ? '/field' : '/' });
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === AuthErrorCode.TOTP_REQUIRED) setNeedTotp(true);
      if (error.code === AuthErrorCode.TOO_MANY_ATTEMPTS) {
        setLockedUntil(Date.now() + (error.retryAfter ?? DEFAULT_LOCKOUT_SECONDS) * 1000);
      }
    },
  });

  useEffect(() => {
    if (needTotp) totpInput.current?.focus();
  }, [needTotp]);

  const locked = secondsLeft > 0;
  return (
    <Container size={420} py="xl" px="md">
      <Paper withBorder p="lg" radius="md">
        <form
          noValidate
          onSubmit={form.onSubmit((v) => {
            login.mutate(toRequest(v));
          })}
        >
          <Stack>
            <Title order={2}>Sign in to OpenGlazier</Title>
            <TextInput
              label="Email"
              type="email"
              required
              autoComplete="username"
              autoFocus
              {...form.getInputProps('email')}
            />
            <PasswordInput
              label="Password"
              required
              autoComplete="current-password"
              {...form.getInputProps('password')}
            />
            {needTotp && (
              <TextInput
                ref={totpInput}
                label="Authenticator code"
                description="The 6-digit code from your authenticator app."
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                {...form.getInputProps('totp')}
              />
            )}
            <FormError
              error={locked ? null : login.error}
              handled={[AuthErrorCode.TOTP_REQUIRED, AuthErrorCode.TOO_MANY_ATTEMPTS]}
            />
            <Text size="sm" c="red" aria-live="polite">
              {locked ? `Too many attempts. Try again in ${secondsLeft} s.` : ''}
            </Text>
            <Button type="submit" loading={login.isPending} disabled={locked}>
              Sign in
            </Button>
          </Stack>
        </form>
      </Paper>
    </Container>
  );
}
