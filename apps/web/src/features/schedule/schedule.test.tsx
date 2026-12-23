import { VisitSchema, addDays, zonedParts, zonedToUtc } from '@openglazier/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../../api/client.js';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { jobsApi, workOrdersApi } from '../jobs/api.js';
import { crewApi, visitsApi } from './api.js';
import { dayLabel } from './layout.js';

const DAY = '2027-01-11'; // a Monday
const TUE = addDays(DAY, 1);
const tz = () => loadDb().company.timezone;
const at = (date: string, time: string) => zonedToUtc(date, time, tz()).toISOString();
const listOn = (date: string) =>
  apiFetch(`/visits?from=${date}&to=${addDays(date, 1)}`, { schema: VisitSchema.array() });
// jsdom has no DragEvent (fireEvent attaches dataTransfer) and no DataTransfer; the calendar only
// reads clientY and calls setData.
Object.assign(window, { DragEvent: class extends MouseEvent {} });
const dataTransfer = () => ({
  setData: () => undefined,
  effectAllowed: 'move',
  dropEffect: 'move',
});

/** SYNTHETIC: crew Sam and Alex, and one visit on Monday for Sam. */
async function booked(kind: 'measure' | 'install', from = '09:00', to = '10:30') {
  resetMockDb(seededOwner());
  const sam = await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
  const alex = await crewApi.create({ name: 'Alex', color: '#e8590c' });
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const wo = await workOrdersApi.create(job.id, { kind });
  const v = await visitsApi.create(wo.id, {
    startsAt: at(DAY, from),
    endsAt: at(DAY, to),
    crewMemberIds: [sam.id],
  });
  return { sam, alex, v };
}

describe('schedule calendar', () => {
  it('week view shows a booked visit with its crew colour and a red conflict outline', async () => {
    await booked('install', '09:00', '13:00');
    renderApp(`/schedule?view=week&date=${DAY}`);
    const monday = await screen.findByRole('group', { name: dayLabel(DAY) });
    const card = await within(monday).findByRole('button', { name: /WO-000001/ });
    expect(card).toHaveTextContent('Install');
    expect(card).toHaveTextContent('Jo Smith');
    expect(card).toHaveTextContent('09:00–13:00');
    expect(card).toHaveStyle({ borderLeftColor: 'rgb(28, 126, 214)' });
    expect(card).toHaveAttribute('data-conflicts', '1');
    expect(card).toHaveAccessibleDescription(/Not all materials for this install have arrived/);
    expect(screen.getByText('4 h booked')).toBeInTheDocument();
  });

  it('dragging a visit to the next day column PUTs the same duration and it shows there after refetch (roadmap exit)', async () => {
    await booked('measure');
    renderApp(`/schedule?view=week&date=${DAY}`);
    const card = await within(await screen.findByRole('group', { name: dayLabel(DAY) })).findByRole(
      'button',
      { name: /WO-000001/ },
    );
    const tuesday = screen.getByRole('group', { name: dayLabel(TUE) });
    fireEvent.dragStart(card, { clientY: 0, dataTransfer: dataTransfer() });
    // The grid starts at 07:00 with 1 px a minute: 120 px down is 09:00.
    fireEvent.drop(tuesday, { clientY: 120, dataTransfer: dataTransfer() });
    expect(await within(tuesday).findByRole('button', { name: /WO-000001/ })).toBeInTheDocument();
    const [moved] = await listOn(TUE);
    expect(zonedParts(moved?.startsAt ?? '', tz())).toMatchObject({ date: TUE, time: '09:00' });
    expect(Date.parse(moved?.endsAt ?? '') - Date.parse(moved?.startsAt ?? '')).toBe(90 * 60_000);
    expect(screen.getByRole('status')).toHaveTextContent(
      `Moved WO-000001 to ${dayLabel(TUE)} 09:00`,
    );
  });

  it('day view: dropping on another crew lane reassigns the visit', async () => {
    const { alex } = await booked('measure');
    renderApp(`/schedule?view=day&date=${DAY}`);
    const card = await within(await screen.findByRole('group', { name: 'Sam' })).findByRole(
      'button',
      { name: /WO-000001/ },
    );
    fireEvent.dragStart(card, { clientY: 0, dataTransfer: dataTransfer() });
    fireEvent.drop(screen.getByRole('group', { name: 'Alex' }), {
      clientY: 180,
      dataTransfer: dataTransfer(),
    });
    await waitFor(async () => {
      expect((await listOn(DAY))[0]?.crewMemberIds).toEqual([alex.id]);
    });
    const [v] = await listOn(DAY);
    expect(zonedParts(v?.startsAt ?? '', tz()).time).toBe('10:00');
  });

  it('a visit before the working day still shows, at the top with an arrow', async () => {
    await booked('measure', '05:00', '06:00');
    renderApp(`/schedule?view=week&date=${DAY}`);
    const card = await within(await screen.findByRole('group', { name: dayLabel(DAY) })).findByRole(
      'button',
      { name: /WO-000001/ },
    );
    expect(card).toHaveTextContent('▲');
    expect(card).toHaveStyle({ top: '0px' });
  });

  it('keyboard: Alt+ArrowRight moves a visit to the same time a day later and announces it', async () => {
    await booked('measure');
    renderApp(`/schedule?view=week&date=${DAY}`);
    const card = await within(await screen.findByRole('group', { name: dayLabel(DAY) })).findByRole(
      'button',
      { name: /WO-000001/ },
    );
    card.focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(
      await screen.findByText(`Moved WO-000001 to ${dayLabel(TUE)} 09:00`),
    ).toBeInTheDocument();
    expect((await listOn(TUE)).length).toBe(1);
    // The card moved to another column; focus follows it so the next key press works.
    await waitFor(() => {
      expect(document.activeElement).toHaveAccessibleName(/WO-000001/);
    });
  });
});
