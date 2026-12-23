import { Button, Group, Loader, Stack, Tabs, Title } from '@mantine/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Suspense } from 'react';
import { GlassPage } from './GlassPage.js';
import { HardwarePage } from './HardwarePage.js';
import { ItemCategoriesPage } from './ItemCategoriesPage.js';
import { PriceBooksPage } from './PriceBooksPage.js';
import { ProfilesPage } from './ProfilesPage.js';
import { SuppliersPage } from './SuppliersPage.js';

const TABS = {
  'price-books': { label: 'Price books', panel: PriceBooksPage },
  suppliers: { label: 'Suppliers', panel: SuppliersPage },
  glass: { label: 'Glass', panel: GlassPage },
  hardware: { label: 'Hardware', panel: HardwarePage },
  profiles: { label: 'Import profiles', panel: ProfilesPage },
  'item-categories': { label: 'Item categories', panel: ItemCategoriesPage },
} as const;
type CatalogTab = keyof typeof TABS;

const isCatalogTab = (v: unknown): v is CatalogTab =>
  typeof v === 'string' && Object.hasOwn(TABS, v);

export function CatalogPage() {
  const { tab: picked } = useSearch({ strict: false });
  const tab = isCatalogTab(picked) ? picked : 'price-books';
  const navigate = useNavigate();
  const Panel = TABS[tab].panel;
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Catalog</Title>
        <Button component={Link} to="/catalog/import">
          Import a price sheet
        </Button>
      </Group>
      <Tabs
        value={tab}
        keepMounted={false}
        onChange={(next) => {
          if (isCatalogTab(next)) void navigate({ to: '/catalog', search: { tab: next } });
        }}
      >
        <Tabs.List>
          {Object.entries(TABS).map(([value, { label }]) => (
            <Tabs.Tab key={value} value={value}>
              {label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <Suspense fallback={<Loader aria-label="Loading" />}>
            <Panel />
          </Suspense>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
