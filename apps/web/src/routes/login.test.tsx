import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_TOTP_CODE, resetMockDb, seededOwner } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

async function signIn(password = 'correct horse battery') {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(/^email/i), 'owner@example.com');
  await user.type(screen.getByLabelText(/^password/i), password);
  await user.click(screen.getByRole('button', { name: /sign in/i }));
  return user;
}

describe('login', () => {
  it('asks for the TOTP code, focuses it, then signs in', async () => {
    resetMockDb(seededOwner({ session: false, totpEnabled: true }));
    const { router } = renderApp('/login');
    const user = await signIn();
    const code = await screen.findByLabelText(/authenticator code/i);
    await waitFor(() => {
      expect(code).toHaveFocus();
    });
    await user.type(code, MOCK_TOTP_CODE);
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
  });

  it('shows wrong credentials inline', async () => {
    resetMockDb(seededOwner({ session: false }));
    renderApp('/login');
    await signIn('wrong password!');
    expect(await screen.findByRole('alert')).toHaveTextContent(/wrong/i);
  });

  it('counts down from Retry-After and blocks sign-in while locked', async () => {
    resetMockDb(
      seededOwner({
        session: false,
        loginAttempts: 5,
        loginWindowStart: Date.now() - 15 * 60_000 + 30_000,
      }),
    );
    renderApp('/login');
    await signIn();
    // The window started 14.5 min ago, so a slow runner can already be a second or two in.
    expect(await screen.findByText(/try again in (2\d|30) s/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeDisabled();
  });

  it('explains HTTPS_REQUIRED', async () => {
    resetMockDb(seededOwner({ session: false, httpsRequired: true }));
    renderApp('/login');
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent(/https/i);
    // Same host on the default HTTPS port: the plain-HTTP dev port must not carry over.
    expect(screen.getByRole('link', { name: /secure address/i })).toHaveAttribute(
      'href',
      'https://localhost/', // memory history leaves window.location at /
    );
  });
});
