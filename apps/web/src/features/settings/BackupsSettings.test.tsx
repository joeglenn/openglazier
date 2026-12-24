import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { resetMockDb, seededOwner } from '../../mocks/db.js';
import { mockBackups } from '../../mocks/ops-handlers.js';
import { renderApp } from '../../test/render.js';
import { server } from '../../test/server.js';

const base = mockBackups.status;
async function open(status: Partial<typeof base>) {
  mockBackups.status = { ...base, ...status };
  resetMockDb(seededOwner());
  renderApp('/settings?tab=backups');
  return screen.findByRole('region', { name: 'Backups' });
}

describe('Settings → Backups', () => {
  it('shows the last local and offsite backup and the masked repository', async () => {
    const hour = 3600_000;
    const panel = await open({
      offsite: 's3:https://***@s3.example.com/og',
      lastDumpAt: new Date(Date.now() - 3 * hour).toISOString(),
      lastDumpBytes: 5 * 1_048_576,
      lastOffsiteAt: new Date(Date.now() - 26 * hour).toISOString(),
      lastError: 'restic check failed',
    });
    const row = (name: string) => within(panel).getByRole('row', { name: new RegExp(`^${name}`) });
    expect(row('Last local backup')).toHaveTextContent('3 hours ago · 5.0 MB');
    expect(row('Last offsite backup')).toHaveTextContent('yesterday');
    expect(row('Offsite repository')).toHaveTextContent('s3:https://***@s3.example.com/og');
    expect(within(panel).getByText('restic check failed')).toBeInTheDocument();
  });

  it('offsite not set up → the env-file hint; enabled false → the button is disabled with the image hint', async () => {
    const panel = await open({ enabled: false, offsite: null, lastDumpAt: null });
    expect(
      within(panel).getByText(/Not set up: add RESTIC_\* to the server's env file/),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('row', { name: /^Offsite repository/ })).toBeNull();
    const button = within(panel).getByRole('button', { name: 'Back up now' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Backups run in the OpenGlazier image');
  });

  it('Back up now → POST, then the started message; a 409 shows the problem detail', async () => {
    const posts: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posts.push(new URL(request.url).pathname);
    });
    const user = userEvent.setup();
    const panel = await open({ enabled: true });
    await user.click(within(panel).getByRole('button', { name: 'Back up now' }));
    expect(
      await within(panel).findByText(
        'Started. This takes a few minutes; refresh to see the result.',
      ),
    ).toBeInTheDocument();
    expect(posts).toEqual(['/api/settings/backups/run']);
    // The server lost BACKUP_COMMAND since the page loaded: the mock refuses as the api does.
    mockBackups.status = { ...mockBackups.status, enabled: false };
    await user.click(within(panel).getByRole('button', { name: 'Back up now' }));
    expect(await within(panel).findByText(/this server has no BACKUP_COMMAND/)).toBeInTheDocument();
    server.events.removeAllListeners();
    mockBackups.status = base;
  });
});
