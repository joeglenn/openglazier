import { AuthErrorCode } from '@openglazier/contracts';
import { notifications } from '@mantine/notifications';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import {
  createBrowserHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { ApiError, errorMessage, shouldRetry } from './api/client.js';
import { meQuery, setupStatusQuery } from './api/endpoints.js';
import { NotFound, RouteError } from './ErrorBoundary.js';
import { RootLayout, Shell } from './Shell.js';
import { ComingSoon } from './routes/coming-soon.js';
import { Dashboard } from './routes/dashboard.js';
import { LoginPage } from './routes/login.js';
import { SettingsPage, isSettingsTab } from './routes/settings.js';
import { SetupPage } from './routes/setup.js';

declare module '@tanstack/react-query' {
  interface Register {
    /** inlineErrors: the form shows the error itself, so no toast. */
    mutationMeta: { inlineErrors?: boolean };
  }
}

/** Login answers 401 for a wrong password; that is not an expired session. */
const LOGIN_CODES = new Set<string>([
  AuthErrorCode.INVALID_CREDENTIALS,
  AuthErrorCode.TOTP_REQUIRED,
]);

export function createAppRouter(history: RouterHistory = createBrowserHistory()) {
  /** True when the error moved the user elsewhere (setup or login). */
  const redirected = (error: unknown): boolean => {
    if (!(error instanceof ApiError)) return false;
    if (error.code === AuthErrorCode.SETUP_REQUIRED) {
      queryClient.removeQueries({ queryKey: setupStatusQuery.queryKey });
      void router.navigate({ to: '/setup' });
      return true;
    }
    if (error.status === 401 && !LOGIN_CODES.has(error.code)) {
      queryClient.removeQueries({ queryKey: meQuery.queryKey });
      void router.navigate({ to: '/login' });
      return true;
    }
    return false;
  };

  const queryClient = new QueryClient({
    // Query errors land in the route error boundary (suspense queries); mutations toast.
    queryCache: new QueryCache({ onError: redirected }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _result, mutation) => {
        if (redirected(error) || mutation.meta?.inlineErrors) return;
        if (error instanceof ApiError && error.errors.length > 0) return; // shown on the form fields
        notifications.show({
          color: 'red',
          title: error instanceof ApiError ? error.title : 'Error',
          message: errorMessage(error),
        });
      },
    }),
    defaultOptions: { queries: { retry: shouldRetry }, mutations: { retry: false } },
  });

  const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: async ({ context, location }) => {
      const { configured } = await context.queryClient.query({
        ...setupStatusQuery,
        staleTime: 'static',
      });
      const onSetup = location.pathname === '/setup';
      if (!configured && !onSetup) redirect({ to: '/setup', throw: true });
      if (configured && onSetup) redirect({ to: '/', throw: true });
    },
    component: RootLayout,
  });

  const setupRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'setup',
    component: SetupPage,
  });
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'login',
    component: LoginPage,
  });
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: 'app',
    beforeLoad: async ({ context }) => {
      try {
        await context.queryClient.query({ ...meQuery, staleTime: 'static' });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          redirect({ to: '/login', throw: true });
        if (error instanceof ApiError && error.code === AuthErrorCode.SETUP_REQUIRED) {
          redirect({ to: '/setup', throw: true });
        }
        throw error;
      }
    },
    component: Shell,
  });
  const dashboardRoute = createRoute({
    getParentRoute: () => appRoute,
    path: '/',
    component: Dashboard,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'settings',
    validateSearch: (search: Record<string, unknown>) => ({
      tab: isSettingsTab(search['tab']) ? search['tab'] : 'company',
    }),
    component: function Settings() {
      return <SettingsPage tab={settingsRoute.useSearch().tab} />;
    },
  });
  const testPanelRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/_test-panel',
    // Code-split: three.js and the design engine load only on this route.
    component: lazyRouteComponent(
      () => import('./features/design/TestPanelPage.js'),
      'TestPanelPage',
    ),
  });
  // Code-split: the catalogue screens and the pricing package load only on these routes.
  const catalogRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'catalog',
    validateSearch: (search: Record<string, unknown>) => ({
      tab: typeof search['tab'] === 'string' ? search['tab'] : 'price-books',
    }),
    component: lazyRouteComponent(() => import('./features/catalog/CatalogPage.js'), 'CatalogPage'),
  });
  const importRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'catalog/import',
    component: lazyRouteComponent(
      () => import('./features/catalog/import/ImportWizard.js'),
      'ImportPage',
    ),
  });
  const designsRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs',
    component: lazyRouteComponent(() => import('./features/design/DesignsPage.js'), 'DesignsPage'),
  });
  const showerRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/shower',
    validateSearch: (search: Record<string, unknown>): { template?: string } =>
      typeof search['template'] === 'string' ? { template: search['template'] } : {},
    component: lazyRouteComponent(
      () => import('./features/design/ShowerDesignerPage.js'),
      'ShowerDesignerPage',
    ),
  });
  const savedShowerRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/shower/$designId',
    component: lazyRouteComponent(
      () => import('./features/design/ShowerDesignerPage.js'),
      'SavedShowerPage',
    ),
  });
  const sectionRoute = createRoute({
    getParentRoute: () => appRoute,
    path: '$section',
    component: function Section() {
      return <ComingSoon section={sectionRoute.useParams().section} />;
    },
  });

  const routeTree = rootRoute.addChildren([
    setupRoute,
    loginRoute,
    appRoute.addChildren([
      dashboardRoute,
      settingsRoute,
      testPanelRoute,
      catalogRoute,
      importRoute,
      designsRoute,
      showerRoute,
      savedShowerRoute,
      sectionRoute,
    ]),
  ]);
  const router = createRouter({
    routeTree,
    history,
    context: { queryClient },
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
    defaultPreload: 'intent',
  });
  return { router, queryClient };
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>['router'];
  }
}
