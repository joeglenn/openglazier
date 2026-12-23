import { addDays, zonedParts, zonedToUtc } from '@openglazier/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi, workOrdersApi } from '../jobs/api.js';
import { visitsApi } from './api.js';

const DAY = addDays(new Date().toISOString().slice(0, 10), 30);
const tz = () => loadDb().company.timezone;
const at = (date: string, time: string) => zonedToUtc(date, time, tz()).toISOString();

/** An install visit 08:00–12:00 with a 2 h arrival window; the customer opens its link. */
async function linked() {
  resetMockDb(
    seededOwner({
      company: {
        name: 'Example Glass Co',
        phone: '403-555-0100',
        units: 'imperial',
        currency: 'CAD',
        timezone: 'America/Edmonton',
      },
    }),
  );
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const wo = await workOrdersApi.create(job.id, { kind: 'install' });
  const v = await visitsApi.create(wo.id, { startsAt: at(DAY, '08:00'), endsAt: at(DAY, '12:00') });
  const { url } = await visitsApi.link(v.id);
  resetMockDb({ ...loadDb(), session: false });
  return { v, path: new URL(url).pathname };
}

/** The page's own wording, computed with Intl like the page: no offset is written down. */
const clock = (iso: string, zone = false) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz(),
    hour: 'numeric',
    minute: '2-digit',
    ...(zone ? { timeZoneName: 'short' } : {}),
  }).format(new Date(iso));

describe('customer appointment page', () => {
  it('shows the arrival window in the company timezone and confirms', async () => {
    const { v, path } = await linked();
    renderApp(path);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Your install' })).toBeInTheDocument();
    const to = new Date(Date.parse(v.startsAt) + 120 * 60_000).toISOString();
    expect(
      screen.getByText(`Arriving between ${clock(v.startsAt)} and ${clock(to, true)}`),
    ).toBeInTheDocument();
    expect(screen.getByText(/403-555-0100/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(/Confirmed — see you on/)).toBeInTheDocument();
    expect(loadWork().visits[0]?.status).toBe('CONFIRMED');
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  });

  it('a changed time on confirm reloads with the new time (Review Focus 2)', async () => {
    const { v, path } = await linked();
    renderApp(path);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Confirm' });
    // The owner moves the visit after the page loaded.
    const db = loadWork();
    const stored = db.visits[0];
    if (!stored) throw new Error('a visit');
    stored.startsAt = at(DAY, '10:00');
    stored.endsAt = at(DAY, '14:00');
    saveWork(db);
    await user.click(button);
    expect(
      await screen.findByText('The time has changed — please check the new time'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByText(new RegExp(`^Arriving between ${clock(stored.startsAt)}`)),
      ).toBeInTheDocument();
    });
    expect(loadWork().visits[0]?.status).toBe('SCHEDULED');
    expect(zonedParts(v.startsAt, tz()).time).toBe('08:00');
  });

  it('asking for a change needs a message and then shows "We will be in touch"', async () => {
    const { path } = await linked();
    renderApp(path);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Ask for a different time' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Tell us what time suits you')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/What time suits you/), 'Any afternoon next week');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/We will be in touch/)).toBeInTheDocument();
    expect(loadWork().visits[0]?.changeRequest?.message).toBe('Any afternoon next week');
  });

  it('a cancelled visit says so; an unknown link is not valid', async () => {
    const { path } = await linked();
    const db = loadWork();
    for (const x of db.visits) x.status = 'CANCELLED';
    saveWork(db);
    renderApp(path);
    expect(await screen.findByText(/This appointment was cancelled — call us/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });

  it('a done visit thanks the customer and offers no confirm or change', async () => {
    const { path } = await linked();
    const db = loadWork();
    for (const x of db.visits) x.status = 'DONE';
    saveWork(db);
    renderApp(path);
    expect(await screen.findByText(/This visit is done/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.queryByRole('button', { name: /change/i })).toBeNull();
  });

  it('an unknown token shows the link-not-valid page', async () => {
    resetMockDb(seededOwner({ session: false }));
    renderApp(`/a/${'x'.repeat(43)}`);
    expect(
      await screen.findByText(/This link has expired or is no longer valid/),
    ).toBeInTheDocument();
  });
});
