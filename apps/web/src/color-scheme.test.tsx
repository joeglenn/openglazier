import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from './mocks/db.js';
import { renderApp } from './test/render.js';

const scheme = () => document.documentElement.getAttribute('data-mantine-color-scheme');

describe('colour scheme', () => {
  afterEach(() => {
    localStorage.removeItem('mantine-color-scheme-value');
  });

  it('the header toggle switches the page between dark and light', async () => {
    resetMockDb(seededOwner());
    renderApp('/');
    await userEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
    expect(scheme()).toBe('dark');
    await userEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(scheme()).toBe('light');
  });

  it('prints in light even when the screen is dark', async () => {
    resetMockDb(seededOwner());
    renderApp('/');
    await userEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
    dispatchEvent(new Event('beforeprint'));
    expect(scheme()).toBe('light');
    dispatchEvent(new Event('afterprint'));
    expect(scheme()).toBe('dark');
  });
});
