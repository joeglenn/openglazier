import { addDays, zonedToUtc } from '@openglazier/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDb, resetMockDb, seededOwner } from '../../mocks/db.js';
import { loadWork } from '../../mocks/work-db.js';
import { acceptedJob, companyToday } from '../../test/billing.js';
import { renderApp } from '../../test/render.js';
import { workOrdersApi } from '../jobs/api.js';
import { visitsApi } from '../schedule/api.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('billing and message settings, job messages, on my way', () => {
  it('the surcharge switch stays disabled until the notice date and both boxes are set; 2.5% is refused', async () => {
    resetMockDb(seededOwner());
    renderApp('/settings?tab=billing');
    const user = userEvent.setup();
    const card = await screen.findByRole('region', { name: 'Card surcharge' });
    const toggle = within(card).getByRole('switch', {
      name: /^Add a surcharge to credit card payments/,
    });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    const notice = addDays(companyToday(), -40);
    await user.type(
      within(card).getByLabelText('Date I gave written notice to Stripe and Mastercard'),
      notice,
    );
    await user.click(within(card).getByLabelText(/I notified Stripe and Mastercard/));
    expect(toggle).toBeDisabled();
    await user.click(within(card).getByLabelText(/not in Quebec/));
    expect(toggle).toBeEnabled();
    expect(within(card).getByText(/^Surcharges start on/)).toBeInTheDocument();
    await user.click(toggle);
    const rate = within(card).getByLabelText('Rate');
    await user.clear(rate);
    await user.type(rate, '2.5');
    expect(within(card).getByText(/At most 2\.40%/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.clear(rate);
    await user.type(rate, '2.4');
    await user.click(save);
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(loadWork().billing?.surcharge).toEqual({
      enabled: true,
      rateBp: 240,
      noticeGivenOn: notice,
      attestNotified: true,
      attestNotQuebec: true,
    });
    // Unticking a requirement turns the surcharge off again.
    await user.click(within(card).getByLabelText(/not in Quebec/));
    expect(toggle).not.toBeChecked();
  });

  it('a template with {{ secret }} shows the api 400 on the body field', async () => {
    resetMockDb(seededOwner());
    renderApp('/settings?tab=messages');
    const user = userEvent.setup();
    const section = await screen.findByRole('region', { name: 'Message templates' });
    const body = await within(section).findByLabelText('Message');
    await user.clear(body);
    await user.type(body, 'Hi {{{{customer}}, see {{{{ secret }}');
    await user.click(within(section).getByRole('button', { name: 'Save' }));
    expect(
      await within(section).findByText('{{secret}} is not a variable of this message'),
    ).toBeInTheDocument();
    expect(loadWork().templates).toEqual([]);
  });

  it('the composer sends an email and the message appears as queued; SMS is disabled and missing SMTP is said when not configured', async () => {
    const { job } = await acceptedJob();
    renderApp(`/jobs/${job.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'Messages' });
    await waitFor(() => {
      expect(within(panel).getByRole('radio', { name: 'Text (not set up)' })).toBeDisabled();
    });
    // The mock's mail is the log transport (no SMTP_URL): the composer says nothing is sent.
    expect(within(panel).getByText(/Email is not set up, so nothing is sent/)).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Message'), 'We will install on Wednesday.');
    await user.click(within(panel).getByRole('button', { name: 'Send' }));
    expect(await within(panel).findByText('Required')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Subject'), 'Glass arrives Tuesday');
    await user.click(within(panel).getByRole('button', { name: 'Send' }));
    const item = await within(panel).findByRole('listitem');
    expect(item).toHaveTextContent('To jo@example.com · Email');
    expect(item).toHaveTextContent('Queued');
    expect(item).toHaveTextContent('Glass arrives Tuesday');
    expect(screen.queryByRole('button', { name: 'Draft with AI' })).not.toBeInTheDocument();
  });

  it('On my way without Twilio opens the sms: link with the ETA text', async () => {
    const { job } = await acceptedJob();
    const wo = await workOrdersApi.create(job.id, { kind: 'install' });
    const day = addDays(companyToday(), 1);
    const tz = loadDb().company.timezone;
    const v = await visitsApi.create(wo.id, {
      startsAt: zonedToUtc(day, '09:00', tz).toISOString(),
      endsAt: zonedToUtc(day, '13:00', tz).toISOString(),
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          ok({ coords: { latitude: 51.05, longitude: -114.07 } } as GeolocationPosition);
        },
      },
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderApp(`/schedule?date=${day}&visit=${v.id}`);
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: `Visit ${wo.number}` });
    await user.click(within(dialog).getByRole('button', { name: 'On my way' }));
    await waitFor(() => {
      expect(open).toHaveBeenCalledTimes(1);
    });
    const [uri, target] = open.mock.calls[0] ?? [];
    expect(target).toBe('_self');
    expect(String(uri)).toMatch(/^sms:\+15550100123\?body=/);
    expect(decodeURIComponent(String(uri))).toContain('arriving in about 25 minutes');
  });
});
