import {
  FieldVisitSchema,
  TimeLogSchema,
  VisitSchema,
  zonedParts,
  type DesignCreate,
} from '@openglazier/contracts';
import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork, saveWork } from '../../mocks/work-db.js';
import { renderApp } from '../../test/render.js';
import { crmApi } from '../crm/api.js';
import { designApi } from '../design/api.js';
import { jobsApi, workOrdersApi } from '../jobs/api.js';
import { crewApi, visitsApi } from './api.js';

const MIN = 60_000;
// SYNTHETIC: a 1 × 1 PNG.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** A field write as the field app sends it: CSRF plus a fresh Idempotency-Key. */
async function field(path: string, body: unknown, method: 'POST' | 'PUT' = 'POST') {
  const csrf = document.cookie.split('; ').find((c) => c.startsWith('og_csrf='));
  const res = await fetch(new URL(`/api/field${path}`, location.origin), {
    method,
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': decodeURIComponent(csrf?.slice('og_csrf='.length) ?? ''),
      'idempotency-key': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  expect(res.ok, `${path}: ${String(res.status)}`).toBe(true);
  return (await res.json()) as unknown;
}
const get = async (path: string) =>
  (await (await fetch(new URL(`/api${path}`, location.origin))).json()) as unknown;
const iso = (ms: number) => new Date(ms).toISOString();

/** A job with an install WO booked now; the owner clocks 90 + 45 minutes on it. */
async function visitWithTime() {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const wo = await workOrdersApi.create(job.id, { kind: 'install' });
  const start = Math.floor(Date.now() / MIN) * MIN;
  const v = await visitsApi.create(wo.id, { startsAt: iso(start), endsAt: iso(start + 240 * MIN) });
  const t = Date.now();
  for (const [from, to] of [
    [180, 90],
    [60, 15],
  ] as const) {
    const id = crypto.randomUUID();
    await field(`/visits/${v.id}/clock-in`, { id, at: iso(t - from * MIN) });
    await field(`/time-logs/${id}/clock-out`, { at: iso(t - to * MIN) });
  }
  return { job, wo, v };
}

describe('office side of the field app', () => {
  it('Pair a phone shows the link once with Copy and an expiry countdown; Revoke removes the device', async () => {
    resetMockDb(seededOwner());
    await crewApi.create({ name: 'Sam', color: '#1c7ed6' });
    renderApp('/settings?tab=scheduling');
    const user = userEvent.setup();
    const phones = await screen.findByRole('region', { name: 'Sam: phones' });
    expect(within(phones).getByText('No phone paired.')).toBeInTheDocument();
    await user.click(within(phones).getByRole('button', { name: 'Pair a phone' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pair a phone for Sam' });
    const url = within(dialog).getByLabelText('Pairing link').getAttribute('value') ?? '';
    expect(url).toMatch(/\/pair#.+/);
    expect(within(dialog).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Text' }).getAttribute('href')).toContain(
      encodeURIComponent(url),
    );
    expect(within(dialog).getByRole('link', { name: 'Email' }).getAttribute('href')).toMatch(
      /^mailto:/,
    );
    // 15 minutes, less whatever the slow runner took.
    expect(within(dialog).getByRole('timer')).toHaveTextContent(/Expires in 1[45]:\d\d/);

    // The phone pairs, not this browser: keep the owner's CSRF cookie the pair answer replaces.
    const ownerCsrf = document.cookie.split('; ').find((c) => c.startsWith('og_csrf=')) ?? '';
    const paired = await fetch(new URL('/api/field/pair', location.origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: new URL(url).hash.slice(1) }),
    });
    expect(paired.status).toBe(200);
    document.cookie = `${ownerCsrf}; path=/`;
    await user.keyboard('{Escape}');
    const revoke = await within(phones).findByRole('button', { name: /^Revoke / });
    await user.click(revoke);
    expect(await within(phones).findByText('No phone paired.')).toBeInTheDocument();
  });

  it('the Field tab saves the location stamp switch', async () => {
    resetMockDb(seededOwner());
    renderApp('/settings?tab=field');
    const user = userEvent.setup();
    const stamp = await screen.findByRole('switch', { name: /Stamp the location on clock-in/ });
    expect(stamp).not.toBeChecked();
    await user.click(stamp);
    await waitFor(async () => {
      expect(await get('/settings/field')).toEqual({ stampLocation: true });
    });
  });

  it('the visit dialog shows outcomes, logs and the sign-off of a DONE visit, disables Move/Cancel, and hides the link and materials warning', async () => {
    const { v } = await visitWithTime();
    const bundle = FieldVisitSchema.parse(await get(`/field/visits/${v.id}`));
    for (const t of bundle.tasks)
      await field(
        `/visit-tasks/${t.id}/outcome`,
        { outcome: 'partial', note: 'Wall out of plumb' },
        'PUT',
      );
    VisitSchema.parse(
      await field(`/visits/${v.id}/done`, {
        at: iso(Date.now()),
        signedBy: 'Jo Smith',
        signaturePng: PNG,
      }),
    );
    const date = zonedParts(v.startsAt, loadDb().company.timezone).date;
    renderApp(`/schedule?view=week&date=${date}&visit=${v.id}`);
    const dialog = await screen.findByRole('dialog', { name: `Visit ${v.workOrderNumber}` });
    const onSite = await within(dialog).findByRole('region', { name: 'On site' });
    expect(within(onSite).getAllByText('Partial').length).toBe(bundle.tasks.length);
    expect(within(onSite).getAllByText('Wall out of plumb').length).toBe(bundle.tasks.length);
    expect(within(onSite).getAllByRole('row').length).toBe(2);
    expect(within(onSite).getByText(/^Signed off by Jo Smith/)).toBeInTheDocument();
    expect(within(onSite).getByRole('img', { name: 'Signature of Jo Smith' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancel visit' })).toBeDisabled();
    expect(within(dialog).getByLabelText('Date')).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Send appointment link' })).toBeNull();
    expect(within(dialog).queryByText(/Not all materials/)).toBeNull();
  });

  it('costing shows labour 2:15 and $191.25; editing a log updates it', async () => {
    const { job } = await visitWithTime();
    renderApp(`/jobs/${job.id}`);
    const costing = await screen.findByRole('region', { name: 'Costing' });
    const labour = await within(costing).findByRole('row', { name: /Labour/ });
    expect(labour).toHaveTextContent('2:15 · $191.25');
    const logs = await within(costing).findByRole('table', { name: 'Time logs' });
    const user = userEvent.setup();
    const edits = within(logs).getAllByRole('button', { name: /^Edit Owner/ });
    await user.click(edits[1] ?? document.body);
    // 45 → 60 minutes: the clock-out moves 15 minutes later.
    const [, second] = TimeLogSchema.array().parse(await get(`/jobs/${job.id}/time-logs`));
    const p = zonedParts(
      iso(Date.parse(second?.clockOut ?? '') + 15 * MIN),
      loadDb().company.timezone,
    );
    const next = `${p.date}T${p.time}`;
    const out = within(logs).getByLabelText('Clock out');
    fireEvent.change(out, { target: { value: next } });
    await user.click(within(logs).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(within(costing).getByRole('row', { name: /Labour/ })).toHaveTextContent(
        '2:30 · $212.50',
      );
    });
    const stored = TimeLogSchema.array().parse(await get(`/jobs/${job.id}/time-logs`));
    expect(stored.map((l) => l.source)).toEqual(['field', 'office']);
  });

  it('the designer opened from a job item shows its measurement photos and not its other photos', async () => {
    resetMockDb(seededOwner());
    const input = DESIGN_MODULES.shower.templates()[0]?.input as DesignCreate['input'];
    const design = await designApi.create({ moduleId: 'shower', name: 'Smith ensuite', input });
    const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
    await jobsApi.addItem(job.id, { description: 'Shower', designId: design.id });
    // Seeded straight into the mock: jsdom's multipart Blob can't pass through MSW in Vitest.
    const db = loadWork();
    for (const [body, tag] of [
      ['Opening width', 'measurement'],
      ['Old door', 'before'],
    ] as const)
      db.diary.push({
        id: crypto.randomUUID(),
        jobId: job.id,
        kind: 'photo',
        body,
        pinned: false,
        tags: [],
        createdAt: new Date().toISOString(),
        attachments: [
          {
            id: crypto.randomUUID(),
            mime: 'image/png',
            bytes: 68,
            tags: [tag],
            url: `data:image/png;base64,${PNG}`,
          },
        ],
      });
    saveWork(db);
    const { router } = renderApp(`/jobs/${job.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Design: Smith ensuite' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ jobId: job.id });
    });
    const strip = await screen.findByRole('region', { name: 'Measurement photos' });
    expect(within(strip).getByRole('img', { name: 'Opening width' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Old door' })).toBeNull();
    await user.click(within(strip).getByRole('button'));
    expect(await screen.findByRole('dialog', { name: 'Opening width' })).toBeInTheDocument();
  });
});
