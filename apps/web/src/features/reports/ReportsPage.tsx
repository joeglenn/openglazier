import { Stack, Tabs, Title } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { REPORT_TABS, type ReportTab } from './search.js';
import { CashFlowTab, CustomersTab, JobsTab, QuotesTab, SuppliersTab, VisitsTab } from './tabs.js';

const TABS: Readonly<Record<ReportTab, readonly [string, ComponentType]>> = {
  jobs: ['Jobs', JobsTab],
  quotes: ['Quotes', QuotesTab],
  'cash-flow': ['Cash flow', CashFlowTab],
  customers: ['Customers', CustomersTab],
  suppliers: ['Suppliers', SuppliersTab],
  visits: ['Visits', VisitsTab],
};

/** P1, P2, P4, P5, P6, P8, Q16, O8, S10: six read-only reports; tab and period live in the URL. */
export function ReportsPage() {
  const { tab = 'jobs' } = useSearch({ from: '/app/reports' });
  const navigate = useNavigate({ from: '/reports' });
  return (
    <Stack>
      <Title order={2}>Reports</Title>
      <Tabs
        value={tab}
        keepMounted={false}
        onChange={(next) => {
          const found = REPORT_TABS.find((t) => t === next);
          if (found) void navigate({ search: (s) => ({ ...s, tab: found }) });
        }}
      >
        <Tabs.List>
          {REPORT_TABS.map((t) => (
            <Tabs.Tab key={t} value={t} mih={44}>
              {TABS[t][0]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {REPORT_TABS.map((t) => {
          const Body = TABS[t][1];
          return (
            <Tabs.Panel key={t} value={t} pt="md">
              <Body />
            </Tabs.Panel>
          );
        })}
      </Tabs>
    </Stack>
  );
}
