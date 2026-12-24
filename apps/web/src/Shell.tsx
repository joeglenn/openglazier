import {
  Affix,
  Alert,
  AppShell,
  Badge,
  Burger,
  Button,
  Group,
  NavLink,
  SegmentedControl,
  Title,
  useMantineColorScheme,
  type NavLinkProps,
} from '@mantine/core';
import { useDisclosure, useNetwork } from '@mantine/hooks';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Outlet, createLink, useLocation, useNavigate } from '@tanstack/react-router';
import type { ComponentPropsWithRef } from 'react';
import { api } from './api/endpoints.js';
import { SECTIONS } from './routes/coming-soon.js';
import { Shortcuts } from './Shortcuts.js';

const MOCK_API = import.meta.env.DEV && import.meta.env.VITE_API_MOCK === '1';

/** Wraps every route: offline banner and the mock-api label. */
export function RootLayout() {
  const { online } = useNetwork();
  // The field app saves offline work itself and says so in its sync bar.
  const field = useLocation().pathname.startsWith('/field');
  return (
    <>
      <Outlet />
      <Affix position={{ bottom: 0, left: 0, right: 0 }}>
        {!online && !field && (
          <Alert color="yellow" radius={0} title="You are offline">
            Nothing can be saved until the connection is back.
          </Alert>
        )}
      </Affix>
      {MOCK_API && (
        <Affix position={{ bottom: 12, left: 12 }} zIndex={300}>
          <Badge color="orange">Mock API</Badge>
        </Affix>
      )}
    </>
  );
}

const WORK_NAV = [
  ['/jobs', 'Jobs'],
  ['/schedule', 'Schedule'],
  ['/field', 'Field'],
  ['/quotes', 'Quotes'],
  ['/invoices', 'Invoices'],
  ['/reports', 'Reports'],
  ['/purchase-orders', 'Orders'],
  ['/customers', 'Customers'],
  ['/leads', 'Leads'],
  ['/diary', 'Diary'],
] as const;

const RouterNavLink = createLink((props: NavLinkProps & ComponentPropsWithRef<'a'>) => (
  <NavLink component="a" {...props} />
));

export function Shell() {
  const [opened, { toggle, close }] = useDisclosure();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      void navigate({ to: '/login' });
    },
  });

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px={{ base: 'xs', sm: 'md' }} justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger
              opened={opened}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              aria-label="Toggle navigation"
            />
            <Title order={1} size="h4">
              OpenGlazier
            </Title>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <SegmentedControl
              size="xs"
              aria-label="Colour scheme"
              value={colorScheme}
              onChange={(s) => {
                setColorScheme(s === 'light' || s === 'dark' ? s : 'auto');
              }}
              data={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'auto', label: 'Auto' },
              ]}
            />
            <Button
              variant="subtle"
              loading={logout.isPending}
              onClick={() => {
                logout.mutate();
              }}
            >
              Log out
            </Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="xs" component="nav" aria-label="Main">
        <RouterNavLink to="/" label="Dashboard" active={pathname === '/'} onClick={close} />
        {WORK_NAV.map(([to, label]) => (
          <RouterNavLink
            key={to}
            to={to}
            label={label}
            active={pathname.startsWith(to)}
            onClick={close}
          />
        ))}
        {Object.entries(SECTIONS).map(([section, { label }]) => (
          <RouterNavLink
            key={section}
            to="/$section"
            params={{ section }}
            label={label}
            active={pathname === `/${section}`}
            onClick={close}
          />
        ))}
        <RouterNavLink
          to="/catalog"
          search={{ tab: 'price-books' }}
          label="Catalog"
          active={pathname.startsWith('/catalog')}
          onClick={close}
        />
        <RouterNavLink
          to="/settings"
          search={{ tab: 'company' }}
          label="Settings"
          active={pathname === '/settings'}
          onClick={close}
        />
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
      <Shortcuts />
    </AppShell>
  );
}
