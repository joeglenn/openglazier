import { Loader, Stack, Tabs, Title } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { Suspense, lazy } from 'react';
import { CompanyPanel, UnitsPanel } from './settings-company.js';
import { DomainPanel } from './settings-domain.js';
import { SecurityPanel } from './settings-security.js';

const TABS = {
  company: { label: 'Company', panel: CompanyPanel },
  domain: { label: 'Domain', panel: DomainPanel },
  security: { label: 'Security', panel: SecurityPanel },
  units: { label: 'Units', panel: UnitsPanel },
  // Code-split with the quote editor's pricing code.
  quoting: {
    label: 'Quoting',
    panel: lazy(() =>
      import('../features/quotes/QuotingSettings.js').then((m) => ({
        default: m.QuotingSettingsPanel,
      })),
    ),
  },
  statuses: {
    label: 'Statuses',
    panel: lazy(() =>
      import('../features/jobs/CustomStatusesSettings.js').then((m) => ({
        default: m.CustomStatusesPanel,
      })),
    ),
  },
  scheduling: {
    label: 'Scheduling',
    panel: lazy(() =>
      import('../features/schedule/SchedulingSettings.js').then((m) => ({
        default: m.SchedulingSettingsPanel,
      })),
    ),
  },
  field: {
    label: 'Field',
    panel: lazy(() =>
      import('../features/schedule/SchedulingSettings.js').then((m) => ({
        default: m.FieldSettingsPanel,
      })),
    ),
  },
  billing: {
    label: 'Billing',
    panel: lazy(() =>
      import('../features/billing/BillingSettings.js').then((m) => ({
        default: m.BillingSettingsPanel,
      })),
    ),
  },
  messages: {
    label: 'Messages',
    panel: lazy(() =>
      import('../features/messages/MessageSettings.js').then((m) => ({
        default: m.MessagesSettingsPanel,
      })),
    ),
  },
  backups: {
    label: 'Backups',
    panel: lazy(() =>
      import('../features/settings/BackupsSettings.js').then((m) => ({
        default: m.BackupsSettingsPanel,
      })),
    ),
  },
} as const;
export type SettingsTab = keyof typeof TABS;

export function isSettingsTab(value: unknown): value is SettingsTab {
  return typeof value === 'string' && Object.hasOwn(TABS, value);
}

export function SettingsPage({ tab }: { tab: SettingsTab }) {
  const navigate = useNavigate();
  const Panel = TABS[tab].panel;
  return (
    <Stack>
      <Title order={2}>Settings</Title>
      <Tabs
        value={tab}
        keepMounted={false}
        onChange={(next) => {
          if (isSettingsTab(next)) void navigate({ to: '/settings', search: { tab: next } });
        }}
      >
        <Tabs.List>
          {Object.entries(TABS).map(([value, { label }]) => (
            <Tabs.Tab key={value} value={value}>
              {label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md" maw={640}>
          <Suspense fallback={<Loader aria-label="Loading" />}>
            <Panel />
          </Suspense>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
