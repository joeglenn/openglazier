import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from './mocks/db.js';
import { renderApp } from './test/render.js';

describe('keyboard shortcuts (A9)', () => {
  it('alt+q goes to /quotes; ? opens the shortcuts dialog; typing "n" in an input does nothing', async () => {
    resetMockDb(seededOwner());
    const { router } = renderApp('/customers');
    const search = await screen.findByRole('textbox', { name: 'Search customers' });
    const user = userEvent.setup();

    await user.type(search, 'n');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    search.blur();
    fireEvent.keyDown(document.body, { key: '/', code: 'Slash' });
    expect(search).toHaveFocus();
    search.blur();
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' });
    expect(await screen.findByRole('dialog', { name: 'New customer' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    fireEvent.keyDown(document.body, { key: '?', code: 'Slash', shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    fireEvent.keyDown(document.body, { key: 'q', code: 'KeyQ', altKey: true });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/quotes');
    });
  });
});
