import { VisitSchema, addDays, zonedParts, zonedToUtc } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi, workOrdersApi } from '../jobs/api.js';
import { appointmentApi, crewApi, visitsApi } from './api.js';
import { dayLabel } from './layout.js';

const DAY = '2027-01-11'; // a Monday
const tz = () => loadDb().company.timezone;
const at = (date: string, time: string) => zonedToUtc(date, time, tz()).toISOString();

// Mantine's dropdown options, which role queries miss in jsdom (its open transition never ends).
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];

async function installWo() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const wo = await workOrdersApi.create(job.id, { kind: 'install' });
  return { job, wo };
}

describe('visit dialog and scheduling settings', () => {
  it('Schedule on an install WO prefills 4 h and the next weekday 08:00 local, and saves', async () => {
    const { job, wo } = await installWo();
    renderApp(`/jobs/${job.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'Work orders' });
    await user.click(within(panel).getByRole('button', { name: 'Schedule' }));
    const dialog = await screen.findByRole('dialog', { name: `Schedule ${wo.number}` });
    let next = addDays(zonedParts(new Date(), tz()).date, 1);
    while (zonedParts(zonedToUtc(next, '12:00', tz()), tz()).weekday > 5) next = addDays(next, 1);
    expect(within(dialog).getByLabelText('Date')).toHaveValue(next);
    expect(within(dialog).getByLabelText('Start')).toHaveValue('08:00');
    expect(within(dialog).getByLabelText('Length (minutes)')).toHaveValue('240');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    // An install with no materials received saves with a warning, never an error.
    expect(await within(dialog).findByText(/Not all materials/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    const [v] = await apiFetch(`/work-orders/${wo.id}/visits`, { schema: VisitSchema.array() });
    expect(zonedParts(v?.startsAt ?? '', tz())).toMatchObject({ date: next, time: '08:00' });
    expect(Date.parse(v?.endsAt ?? '') - Date.parse(v?.startsAt ?? '')).toBe(240 * 60_000);
    expect(
      await within(panel).findByRole('button', { name: `${dayLabel(next)} 08:00–12:00` }),
    ).toBeInTheDocument();
  });

  it('moving a confirmed visit in the dialog shows "Needs the customer to confirm again"', async () => {
    const { wo } = await installWo();
    const v = await visitsApi.create(wo.id, {
      startsAt: at(DAY, '09:00'),
      endsAt: at(DAY, '13:00'),
    });
    const { url } = await visitsApi.link(v.id);
    await appointmentApi.confirm(new URL(url).pathname.slice(3), v.startsAt);
    renderApp(`/schedule?view=week&date=${DAY}&visit=${v.id}`);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: `Visit ${wo.number}` });
    expect(within(dialog).getByText('Confirmed')).toBeInTheDocument();
    expect(within(dialog).queryByText('Needs the customer to confirm again')).toBeNull();
    const start = within(dialog).getByLabelText('Start');
    await user.clear(start);
    await user.type(start, '10:00');
    expect(within(dialog).getByText('Needs the customer to confirm again')).toBeInTheDocument();
  });

  it('the calendar feed link is shown once; regenerate replaces it', async () => {
    resetMockDb(seededOwner());
    renderApp('/settings?tab=scheduling');
    const user = userEvent.setup();
    const feed = await screen.findByRole('region', { name: 'Calendar feed' });
    await user.click(within(feed).getByRole('button', { name: 'Create link' }));
    const first = (await within(feed).findByLabelText('Feed link')).getAttribute('value') ?? '';
    expect(within(feed).getByRole('link', { name: 'Subscribe on this device' })).toHaveAttribute(
      'href',
      first.replace(/^https?:/, 'webcal:'),
    );
    await user.click(
      within(feed).getByRole('button', { name: 'Regenerate (the old link stops working)' }),
    );
    await waitFor(() => {
      expect(within(feed).getByLabelText('Feed link')).not.toHaveValue(first);
    });
    expect((await fetch(first)).status).toBe(404);
    await user.click(within(feed).getByRole('button', { name: 'Turn off' }));
    expect(await within(feed).findByRole('button', { name: 'Create link' })).toBeInTheDocument();
    expect(within(feed).queryByLabelText('Feed link')).toBeNull();
  });

  it('an inactive crew member cannot be picked', async () => {
    const { wo } = await installWo();
    await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    await crewApi.create({ name: 'Old hand', color: '#868e96', active: false });
    const v = await visitsApi.create(wo.id, {
      startsAt: at(DAY, '09:00'),
      endsAt: at(DAY, '10:00'),
    });
    renderApp(`/schedule?view=week&date=${DAY}&visit=${v.id}`);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: `Visit ${wo.number}` });
    await user.click(within(dialog).getByLabelText('Crew'));
    await waitFor(() => {
      expect(options().map((o) => o.textContent)).toEqual(['Sam']);
    });
  });

  it('blocked time made from the schedule shows as a band in that crew lane', async () => {
    resetMockDb(seededOwner());
    await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    renderApp(`/schedule?view=day&date=${DAY}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Block time' }));
    const dialog = await screen.findByRole('dialog', { name: 'Block time' });
    await user.click(within(dialog).getByLabelText('Who'));
    await waitFor(() => {
      expect(options().length).toBe(2);
    });
    await user.click(options().find((o) => o.textContent === 'Sam') ?? document.body);
    await user.clear(within(dialog).getByLabelText('Date'));
    await user.type(within(dialog).getByLabelText('Date'), DAY);
    await user.type(within(dialog).getByLabelText('Reason'), 'Dentist');
    await user.click(within(dialog).getByRole('button', { name: 'Block' }));
    const lane = screen.getByRole('group', { name: 'Sam' });
    expect(
      await within(lane).findByRole('button', { name: 'Blocked 07:00–18:00, Sam: Dentist' }),
    ).toBeInTheDocument();
  });
});
