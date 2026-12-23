import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MOCK_SETUP_TOKEN } from '../mocks/db.js';
import { renderApp } from '../test/render.js';

async function toOwnerStep(token = MOCK_SETUP_TOKEN) {
  const user = userEvent.setup();
  renderApp('/setup');
  await user.type(await screen.findByLabelText(/setup token/i), token);
  await user.click(screen.getByRole('button', { name: /next/i }));
  await screen.findByRole('heading', { name: /owner account/i });
  return user;
}

describe('setup wizard', () => {
  it('moves focus to the new step heading', async () => {
    await toOwnerStep();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /owner account/i })).toHaveFocus();
    });
  });

  it('will not advance with an 11-character password or a mismatched confirm', async () => {
    const user = await toOwnerStep();
    await user.type(screen.getByLabelText(/^email/i), 'owner@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'a'.repeat(11));
    await user.type(screen.getByLabelText(/confirm password/i), 'b'.repeat(11));
    await user.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText(/at least 12 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/passwords do not match/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /owner account/i })).toBeInTheDocument();
  });

  it('skips company, defaults to imperial, CAD and America/Edmonton, and returns to the token step on a wrong token', async () => {
    const user = await toOwnerStep('wrong-token');
    await user.type(screen.getByLabelText(/^email/i), 'owner@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'correct horse battery');
    await user.type(screen.getByLabelText(/confirm password/i), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(await screen.findByRole('button', { name: /skip/i }));
    expect(await screen.findByRole('radio', { name: /imperial/i })).toBeChecked();
    expect(screen.getByLabelText(/currency/i)).toHaveValue('CAD (Canadian dollar)');
    expect(screen.getByRole('combobox', { name: /time zone/i })).toHaveDisplayValue(
      'America/Edmonton',
    );
    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(await screen.findByRole('button', { name: /next/i }));
    await user.click(await screen.findByRole('button', { name: /finish setup/i }));
    expect(await screen.findByRole('heading', { name: /setup token/i })).toBeInTheDocument();
    expect(await screen.findByText(/setup token is wrong/i)).toBeInTheDocument();
  });
});
