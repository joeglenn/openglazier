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
import { ApiError, NetworkError, errorMessage, shouldRetry } from './api/client.js';
import { meQuery, setupStatusQuery } from './api/endpoints.js';
import { NotFound, RouteError } from './ErrorBoundary.js';
import { reportsSearch } from './features/reports/search.js';
import { RootLayout, Shell } from './Shell.js';
import { ComingSoon } from './routes/coming-soon.js';
import { LoginPage } from './routes/login.js';
import { SettingsPage, isSettingsTab } from './routes/settings.js';
import { SetupPage } from './routes/setup.js';

interface ScheduleSearch {
  view: 'day' | 'week' | 'month';
  date?: string;
  visit?: string;
}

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
    // The field pages show their own pairing hint; a crew phone has no login to go to.
    if (/^\/(field|pair)\b/.test(router.state.location.pathname)) return false;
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
      const { configured } = await context.queryClient
        .query({ ...setupStatusQuery, staleTime: 'static' })
        .catch((error: unknown) => {
          // The field app opens with no signal (its pages read the phone's copy); a phone that
          // has the app was set up already.
          const down =
            error instanceof NetworkError || (error instanceof ApiError && error.status >= 500);
          if (down && location.pathname.startsWith('/field')) return { configured: true };
          throw error;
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
    component: lazyRouteComponent(
      () => import('./features/dashboard/DashboardPage.js'),
      'DashboardPage',
    ),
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
  // D19: a design opened from a job item shows that job's measurement photos.
  const jobSearch = (search: Record<string, unknown>): { jobId?: string } =>
    typeof search['jobId'] === 'string' ? { jobId: search['jobId'] } : {};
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
    validateSearch: jobSearch,
    component: lazyRouteComponent(
      () => import('./features/design/ShowerDesignerPage.js'),
      'SavedShowerPage',
    ),
  });
  const flatGlassRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/flat-glass',
    validateSearch: (search: Record<string, unknown>): { template?: string } =>
      typeof search['template'] === 'string' ? { template: search['template'] } : {},
    component: lazyRouteComponent(
      () => import('./features/design/FlatGlassDesignerPage.js'),
      'FlatGlassDesignerPage',
    ),
  });
  const savedFlatGlassRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/flat-glass/$designId',
    validateSearch: jobSearch,
    component: lazyRouteComponent(
      () => import('./features/design/FlatGlassDesignerPage.js'),
      'SavedFlatGlassPage',
    ),
  });
  const entranceRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/entrance',
    validateSearch: (search: Record<string, unknown>): { template?: string } =>
      typeof search['template'] === 'string' ? { template: search['template'] } : {},
    component: lazyRouteComponent(
      () => import('./features/design/EntranceDesignerPage.js'),
      'EntranceDesignerPage',
    ),
  });
  const savedEntranceRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/entrance/$designId',
    validateSearch: jobSearch,
    component: lazyRouteComponent(
      () => import('./features/design/EntranceDesignerPage.js'),
      'SavedEntrancePage',
    ),
  });
  const railingRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/railing',
    validateSearch: (search: Record<string, unknown>): { template?: string } =>
      typeof search['template'] === 'string' ? { template: search['template'] } : {},
    component: lazyRouteComponent(
      () => import('./features/design/RailingDesignerPage.js'),
      'RailingDesignerPage',
    ),
  });
  const savedRailingRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/railing/$designId',
    validateSearch: jobSearch,
    component: lazyRouteComponent(
      () => import('./features/design/RailingDesignerPage.js'),
      'SavedRailingPage',
    ),
  });
  const dxfImportRoute = createRoute({
    getParentRoute: () => appRoute,
    path: 'designs/import-dxf',
    component: lazyRouteComponent(
      () => import('./features/design/DxfImportPage.js'),
      'DxfImportPage',
    ),
  });
  // Phase 5a: crm, jobs, quotes and the diary, each code-split like the catalogue.
  const workRoutes = [
    createRoute({
      getParentRoute: () => appRoute,
      path: 'customers',
      component: lazyRouteComponent(
        () => import('./features/crm/CustomersPage.js'),
        'CustomersPage',
      ),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'customers/$id',
      component: lazyRouteComponent(() => import('./features/crm/CustomerPage.js'), 'CustomerPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'leads',
      component: lazyRouteComponent(() => import('./features/crm/LeadsPage.js'), 'LeadsPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'jobs',
      component: lazyRouteComponent(() => import('./features/jobs/JobsPage.js'), 'JobsPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'jobs/$id',
      component: lazyRouteComponent(() => import('./features/jobs/JobPage.js'), 'JobPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'diary',
      component: lazyRouteComponent(
        () => import('./features/jobs/DiarySearchPage.js'),
        'DiarySearchPage',
      ),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'quotes',
      component: lazyRouteComponent(() => import('./features/quotes/QuotesPage.js'), 'QuotesPage'),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'quotes/$id',
      component: lazyRouteComponent(() => import('./features/quotes/QuotePage.js'), 'QuotePage'),
    }),
    // Phase 9: invoices and credit notes.
    createRoute({
      getParentRoute: () => appRoute,
      path: 'invoices',
      component: lazyRouteComponent(
        () => import('./features/billing/InvoicesPage.js'),
        'InvoicesPage',
      ),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'invoices/$id',
      component: lazyRouteComponent(
        () => import('./features/billing/InvoicePage.js'),
        'InvoicePage',
      ),
    }),
    // Phase 7: the schedule; `?visit=` opens that visit (the calendar feed links here).
    createRoute({
      getParentRoute: () => appRoute,
      path: 'schedule',
      validateSearch: (s: Record<string, unknown>): ScheduleSearch => ({
        view: s['view'] === 'day' || s['view'] === 'month' ? s['view'] : 'week',
        ...(typeof s['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s['date'])
          ? { date: s['date'] }
          : {}),
        ...(typeof s['visit'] === 'string' ? { visit: s['visit'] } : {}),
      }),
      component: lazyRouteComponent(
        () => import('./features/schedule/SchedulePage.js'),
        'SchedulePage',
      ),
    }),
    // Phase 6: purchase orders.
    createRoute({
      getParentRoute: () => appRoute,
      path: 'purchase-orders',
      component: lazyRouteComponent(
        () => import('./features/procurement/PurchaseOrdersPage.js'),
        'PurchaseOrdersPage',
      ),
    }),
    createRoute({
      getParentRoute: () => appRoute,
      path: 'purchase-orders/$id',
      component: lazyRouteComponent(
        () => import('./features/procurement/PurchaseOrderPage.js'),
        'PurchaseOrderPage',
      ),
    }),
    // Phase 10: six read-only reports; tab and period in the URL, so a report is a bookmark.
    createRoute({
      getParentRoute: () => appRoute,
      path: 'reports',
      validateSearch: reportsSearch,
      component: lazyRouteComponent(
        () => import('./features/reports/ReportsPage.js'),
        'ReportsPage',
      ),
    }),
    // Phase 11: the accountant export (I13).
    createRoute({
      getParentRoute: () => appRoute,
      path: 'accountant-export',
      component: lazyRouteComponent(
        () => import('./features/accountant/AccountantExportPage.js'),
        'AccountantExportPage',
      ),
    }),
  ] as const;
  // Public pages: no app chrome and no session check.
  const enquireRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'enquire',
    component: lazyRouteComponent(() => import('./features/crm/EnquiryPage.js'), 'EnquiryPage'),
  });
  const portalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'p/$token',
    component: lazyRouteComponent(() => import('./features/portal/PortalPage.js'), 'PortalPage'),
  });
  const invoicePortalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'i/$token',
    component: lazyRouteComponent(
      () => import('./features/portal/InvoicePortalPage.js'),
      'InvoicePortalPage',
    ),
  });
  const appointmentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'a/$token',
    component: lazyRouteComponent(
      () => import('./features/schedule/AppointmentPage.js'),
      'AppointmentPage',
    ),
  });
  // Phase 8: the field app, outside the office shell, so a crew phone never calls an owner route.
  const fieldRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'field',
    component: lazyRouteComponent(() => import('./features/field/FieldRoot.js'), 'FieldRoot'),
  });
  const fieldRoutes = [
    createRoute({
      getParentRoute: () => fieldRoute,
      path: '/',
      component: lazyRouteComponent(() => import('./features/field/TodayPage.js'), 'TodayPage'),
    }),
    createRoute({
      getParentRoute: () => fieldRoute,
      path: 'visits/$id',
      component: lazyRouteComponent(() => import('./features/field/VisitPage.js'), 'VisitPage'),
    }),
  ] as const;
  const pairRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'pair',
    component: lazyRouteComponent(() => import('./features/field/PairPage.js'), 'PairPage'),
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
    enquireRoute,
    portalRoute,
    invoicePortalRoute,
    appointmentRoute,
    fieldRoute.addChildren([...fieldRoutes]),
    pairRoute,
    appRoute.addChildren([
      dashboardRoute,
      settingsRoute,
      testPanelRoute,
      catalogRoute,
      importRoute,
      designsRoute,
      showerRoute,
      savedShowerRoute,
      flatGlassRoute,
      savedFlatGlassRoute,
      entranceRoute,
      savedEntranceRoute,
      railingRoute,
      savedRailingRoute,
      dxfImportRoute,
      ...workRoutes,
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
