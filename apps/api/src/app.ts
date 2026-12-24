import { randomUUID } from 'node:crypto';
import { GENERIC_SHOWER_CATALOG, withProfileHardware } from '@openglazier/core/design-modules';
import type { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { healthRoutes } from './health.routes.js';
import { authRoutes } from './modules/account/auth.routes.js';
import { createAuthService } from './modules/account/auth.service.js';
import type { DnsLookup } from './modules/account/domain-name.js';
import { createSessionStore } from './modules/account/sessions.js';
import { settingsRoutes } from './modules/account/settings.routes.js';
import { createSettingsService } from './modules/account/settings.service.js';
import { setupRoutes } from './modules/account/setup.routes.js';
import { createSetupService } from './modules/account/setup.service.js';
import {
  activeDesignRules,
  createDesignRepo,
  createDesignService,
  designRoutes,
} from './modules/design/index.js';
import {
  createDeviceService,
  createFieldDeviceStore,
  createFieldService,
  fieldRoutes,
} from './modules/field/index.js';
import { flatGlassRoutes } from './modules/flat-glass/routes.js';
import { createFlatGlassService } from './modules/flat-glass/service.js';
import { importRoutes } from './modules/catalog/import.routes.js';
import { createImportService } from './modules/catalog/import.service.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { createCatalogService } from './modules/catalog/service.js';
import {
  createCrmService,
  createLeadService,
  crmRoutes,
  leadsRoutes,
} from './modules/crm/index.js';
import { commsRoutes, createMessageService } from './modules/comms/index.js';
import { createDiaryService, diaryRoutes } from './modules/diary/index.js';
import {
  createPurchaseOrderService,
  createReworkService,
  createStockService,
  procurementRoutes,
} from './modules/procurement/index.js';
import { accountantRoutes } from './modules/reporting/accountant.routes.js';
import { reportingRoutes } from './modules/reporting/routes.js';
import {
  billingRoutes,
  createInvoicePortal,
  createInvoiceService,
  createPaymentService,
  invoicePortalRoutes,
  webhookRoutes,
  type PaymentGateway,
} from './modules/billing/index.js';
import {
  createAppointmentService,
  createFeedService,
  createRoutingService,
  createRunSheetService,
  createSchedulingService,
  createVisitService,
  schedulingRoutes,
  type RoutingService,
} from './modules/scheduling/index.js';
import { createCashFlowReport } from './modules/reporting/cash-flow.js';
import { createCustomerReport } from './modules/reporting/customers.js';
import { createJobReport } from './modules/reporting/jobs.js';
import { createQuoteReport } from './modules/reporting/quotes.js';
import { createSupplierReport } from './modules/reporting/suppliers.js';
import { createVisitReport } from './modules/reporting/visits.js';
import { createAccountantService } from './modules/reporting/accountant.js';
import { createDashboardService } from './modules/reporting/service.js';
import {
  createJobService,
  createPortalService,
  createQuoteService,
  createStatusService,
  createTaskService,
  createWorkOrderService,
  portalRoutes,
  readQuotingSettings,
  salesRoutes,
  toPriceOptions,
} from './modules/sales/index.js';
import type { CpuPool } from './shared/cpu/cpu-pool.js';
import { NotFoundError } from './shared/errors.js';
import { registerAuth } from './shared/http/auth-hook.js';
import { registerErrorHandler } from './shared/http/error-handler.js';
import { registerRateLimit } from './shared/http/rate-limit.js';
import type { JobQueue } from './shared/jobs/job-queue.js';
import { createLlmDrafter, type LlmDrafter } from './shared/llm/llm-drafter.js';
import { createLogMailTransport, type MailTransport } from './shared/mail/mail-transport.js';
import { createSmtpTransport } from './shared/mail/smtp.js';
import type { PdfRenderer } from './shared/pdf/pdf-renderer.js';
import { filesRoutes } from './shared/storage/files.routes.js';
import type { ObjectStorage } from './shared/storage/object-storage.js';

export interface AppDeps {
  readonly config: Config;
  readonly log: Logger;
  readonly prisma: PrismaClient;
  readonly clock: () => Date;
  readonly storage: ObjectStorage;
  readonly dns: DnsLookup;
  readonly cpu: CpuPool;
  readonly jobs: JobQueue;
  readonly pdf: PdfRenderer;
  /** Tests pass a fake; otherwise built from config (OpenRouteService or straight line). */
  readonly routing?: RoutingService;
  /** Tests pass a fake; otherwise built from config (null: no AI drafts). */
  readonly llm?: LlmDrafter | null;
  /** main.ts passes the one the workers use; otherwise built from config (SMTP or the log). */
  readonly mail?: MailTransport;
  /** Card payments (Stripe); null or absent hides the Pay button. */
  readonly gateway?: PaymentGateway | null;
}

/** Fastify with zod schemas and problem+json errors, but no routes and no auth. */
export function createServer(log: Logger): FastifyInstance {
  // Widen pino's Logger so the instance is the plain FastifyInstance every plugin expects.
  const loggerInstance: FastifyBaseLogger = log;
  const app: FastifyInstance = Fastify({
    loggerInstance,
    genReqId: () => randomUUID(),
    bodyLimit: 1_048_576,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  app.setNotFoundHandler((req) => {
    throw new NotFoundError('Route', `${req.method} ${req.url.split('?')[0] ?? ''}`);
  });
  return app;
}

/** Routes load on `ready()`, so a caller (the route-table test) can still add an onRoute hook. */
export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, prisma, clock, storage, cpu } = deps;
  const app = createServer(deps.log);
  // Before any route: the plugin attaches limits in an onRoute hook.
  void registerRateLimit(app, config);
  const sessions = createSessionStore(prisma);
  const setup = createSetupService(prisma, sessions, clock);
  registerAuth(app, {
    config,
    sessions,
    devices: createFieldDeviceStore(prisma),
    clock,
    isConfigured: async () => (await setup.status()).configured,
  });
  const settings = createSettingsService(prisma, storage, deps.dns, config.serverPublicIps);
  void app.register(healthRoutes, { settings, storage, prisma, pdf: deps.pdf });
  void app.register(filesRoutes, { storage });
  void app.register(setupRoutes, { setup, config });
  void app.register(authRoutes, {
    auth: createAuthService(prisma, sessions, clock, config.encryptionKey),
    sessions,
    config,
  });
  void app.register(settingsRoutes, { settings, config, prisma, jobs: deps.jobs });
  const catalog = createCatalogService(prisma, storage);
  // shortcut: the seeded defaults (the engine's plus every module's params) under the owner's loaded
  // hardware profile are the active rules until Settings can edit them.
  const activeRules = () => activeDesignRules(prisma);
  const units = async () => (await settings.company()).units;
  const designs = createDesignService({
    repo: createDesignRepo(prisma),
    cpu: deps.cpu,
    log: deps.log,
    activeRules,
    activeBooks: () => catalog.activeBooks(),
    priceOptions: async () => toPriceOptions(await readQuotingSettings(prisma), null),
    units,
  });
  void app.register(designRoutes, { designs });
  void app.register(catalogRoutes, { catalog, config });
  void app.register(importRoutes, {
    imports: createImportService(prisma, cpu, storage, clock),
    config,
  });
  void app.register(flatGlassRoutes, {
    flat: createFlatGlassService({ prisma, cpu, storage, activeRules, units }),
  });
  // ── sales (Phase 5a lane C)
  const quotes = createQuoteService({
    prisma,
    designs,
    activeBooks: () => catalog.activeBooks(),
    storage,
    pdf: deps.pdf,
    clock,
  });
  const workOrders = createWorkOrderService({
    prisma,
    designs,
    cpu,
    storage,
    pdf: deps.pdf,
    units,
    clock,
  });
  void app.register(salesRoutes, {
    jobs: createJobService(
      prisma,
      (jobId) => quotes.list({ jobId }),
      (jobId) => pos.list({ jobId }),
    ),
    quotes,
    statuses: createStatusService(prisma),
    tasks: createTaskService(prisma, clock),
    workOrders,
    config,
  });
  void app.register(portalRoutes, {
    portal: createPortalService({ prisma, storage, pdf: deps.pdf, jobs: deps.jobs, clock }),
    sessions,
    config,
    clock,
  });
  void app.register(crmRoutes, { crm: createCrmService(prisma, clock) });
  void app.register(leadsRoutes, {
    leads: createLeadService(prisma, storage),
    config,
  });
  void app.register(diaryRoutes, { diary: createDiaryService(prisma, storage) });
  // ── procurement (Phase 6 lane C)
  const pos = createPurchaseOrderService({
    prisma,
    designs,
    activeBooks: () => catalog.activeBooks(),
    cutouts: async () =>
      withProfileHardware(GENERIC_SHOWER_CATALOG, await activeRules()).catalog.cutouts,
    units,
    clock,
    cpu,
    storage,
    pdf: deps.pdf,
  });
  void app.register(procurementRoutes, {
    pos,
    reworks: createReworkService(prisma),
    stock: createStockService({ prisma, clock }),
    config,
  });
  // ── reporting (Phase 6 lane B)
  void app.register(reportingRoutes, {
    dashboard: createDashboardService({ prisma, quotes, clock }),
    reports: {
      jobs: createJobReport({ prisma }),
      quotes: createQuoteReport({ prisma }),
      cashFlow: createCashFlowReport({ prisma, clock }),
      customers: createCustomerReport({ prisma, clock }),
      suppliers: createSupplierReport({ prisma, clock }),
      visits: createVisitReport({ prisma }),
    },
  });
  void app.register(accountantRoutes, {
    accountant: createAccountantService({ prisma, storage, pdf: deps.pdf, clock }),
  });
  // ── scheduling (Phase 7 lane B)
  const routing =
    deps.routing ??
    createRoutingService({ apiKey: config.orsApiKey, baseUrl: config.orsBaseUrl, log: deps.log });
  const visits = createVisitService({ prisma, routing, jobs: deps.jobs, clock });
  void app.register(schedulingRoutes, {
    scheduling: createSchedulingService({ prisma }),
    visits,
    appointments: createAppointmentService({ prisma, jobs: deps.jobs, clock }),
    feed: createFeedService({ prisma, clock }),
    runSheet: createRunSheetService({ prisma, storage, pdf: deps.pdf }),
    prisma,
    storage,
    config,
  });
  // ── field (Phase 8 lane B)
  void app.register(fieldRoutes, {
    devices: createDeviceService({ prisma, clock }),
    field: createFieldService({ prisma, visits, workOrders, designs, storage, clock }),
    sessions,
    prisma,
    storage,
    config,
    clock,
  });
  // ── comms (Phase 9 lane B)
  const llm = deps.llm === undefined ? config.llm && createLlmDrafter(config.llm) : deps.llm;
  void app.register(commsRoutes, {
    messages: createMessageService({
      prisma,
      jobs: deps.jobs,
      smsConfigured: config.twilio !== null,
      routing,
      llm,
      clock,
    }),
    prisma,
    config,
    log: deps.log,
    mail:
      deps.mail ??
      (config.smtp ? createSmtpTransport(config.smtp) : createLogMailTransport(deps.log)),
    llmConfigured: llm !== null,
  });
  // ── billing (Phase 9 lane C)
  const invoices = createInvoiceService({ prisma, jobs: deps.jobs, pdf: deps.pdf, storage, clock });
  const gateway = deps.gateway ?? null;
  const payments = createPaymentService({ prisma, jobs: deps.jobs, gateway, clock });
  void app.register(billingRoutes, {
    invoices,
    payments,
    prisma,
    storage,
    pdf: deps.pdf,
    clock,
    config,
  });
  const invoicePortal = createInvoicePortal({ prisma, storage, pdf: deps.pdf, gateway, clock });
  void app.register(invoicePortalRoutes, { portal: invoicePortal, payments, config });
  void app.register(webhookRoutes, { payments });
  return app;
}
