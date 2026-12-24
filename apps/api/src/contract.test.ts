import {
  BackupStatusSchema,
  CommitResultSchema,
  ContactInputSchema,
  ContactSchema,
  CustomerDetailSchema,
  CustomerInputSchema,
  CustomerSchema,
  DiaryEntrySchema,
  EnquiryConfigSchema,
  LeadConvertResultSchema,
  LeadConvertSchema,
  LeadInputSchema,
  LeadSchema,
  NoteInputSchema,
  PinSchema,
  SiteInputSchema,
  SiteSchema,
  CompanySettingsSchema,
  CutoutDefInputSchema,
  CutoutDefSchema,
  GlassProductInputSchema,
  GlassProductSchema,
  HardwareItemInputSchema,
  HardwareItemSchema,
  HardwareStyleInputSchema,
  HardwareStyleSchema,
  ImportCheckSchema,
  ImportProfileSchema,
  ImportRunSchema,
  ImportRunSummarySchema,
  PriceBookSchema,
  PriceBookSummarySchema,
  SupplierInputSchema,
  SupplierSchema,
  TaxCodeInputSchema,
  TaxCodeSchema,
  CompanySettingsUpdateSchema,
  DesignCreateSchema,
  DesignListSchema,
  DesignSchema,
  DesignSolveSchema,
  DesignUpdateSchema,
  DxfImportProfileDtoSchema,
  DxfImportProfileInputSchema,
  DxfPreviewSchema,
  PanelLibraryItemDtoSchema,
  PanelLibraryItemInputSchema,
  DomainCheckRequestSchema,
  DomainCheckResponseSchema,
  DomainUpdateSchema,
  HealthSchema,
  InstanceSettingsSchema,
  LoginRequestSchema,
  LogoResponseSchema,
  MeSchema,
  PasswordChangeSchema,
  ProblemSchema,
  ReadySchema,
  SessionResponseSchema,
  SetupRequestSchema,
  SetupStatusSchema,
  TotpConfirmSchema,
  TotpDisableSchema,
  TotpEnrollSchema,
  ItemCategoryInputSchema,
  ItemCategorySchema,
  JobDetailSchema,
  JobInputSchema,
  JobItemInputSchema,
  JobItemSchema,
  JobSchema,
  CustomStatusInputSchema,
  CustomStatusSchema,
  TaskInputSchema,
  TaskSchema,
  WorkOrderInputSchema,
  WorkOrderSchema,
  DashboardSchema,
  DashboardSettingsSchema,
  LineCreateSchema,
  LineUpdateSchema,
  OptionWriteSchema,
  QuoteHeaderUpdateSchema,
  QuoteSchema,
  QuoteSummarySchema,
  QuotingSettingsSchema,
  PortalLinkSchema,
  QuoteLoseSchema,
  QuoteSnapshotSchema,
  SendResultSchema,
  VersionSchema,
  PortalAcceptSchema,
  PortalDeclineSchema,
  PortalQuestionSchema,
  PortalQuoteSchema,
  JobCostingSchema,
  PoSendResultSchema,
  PurchaseOrderSchema,
  ReworkInputSchema,
  ReworkListSchema,
  ReworkSchema,
  PurchaseOrderSummarySchema,
  type PurchaseOrder,
  BlockedTimeInputSchema,
  BlockedTimeSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  CrewMemberSchema,
  CrewMemberUpdateSchema,
  SCHEDULING_DEFAULTS,
  SchedulingSettingsSchema,
  AppointmentChangeSchema,
  CalendarFeedCreatedSchema,
  CalendarFeedSchema,
  AppointmentConfirmSchema,
  AppointmentLinkSchema,
  PortalAppointmentSchema,
  UnscheduledWorkOrderSchema,
  VisitCreateSchema,
  VisitSchema,
  VisitUpdateSchema,
  FieldMeSchema,
  FieldVisitSchema,
  PairedSchema,
  ClockInSchema,
  ClockOutSchema,
  FieldMeasuresWriteSchema,
  FieldNoteSchema,
  TimeLogSchema,
  VisitDoneSchema,
  VisitTaskOutcomeSchema,
  VisitTaskSchema,
  FIELD_DEFAULTS,
  FieldDeviceSchema,
  FieldSettingsSchema,
  PairingLinkSchema,
  TimeLogEditSchema,
  VisitFieldReportSchema,
  zonedParts,
  DraftRequestSchema,
  MessageCreateSchema,
  MessageSchema,
  OnMyWayResultSchema,
  OnMyWaySchema,
  IntegrationsSchema,
  MessageTemplateSchema,
  MessageTemplateUpdateSchema,
  REMINDERS_DEFAULTS,
  RemindersSettingsSchema,
  TestEmailResultSchema,
  TestEmailSchema,
  BILLING_DEFAULTS,
  BillingSettingsSchema,
  CreditNoteCreateSchema,
  InvoiceCreateSchema,
  InvoiceSchema,
  InvoiceUpdateSchema,
  IssueResultSchema,
  IssueSchema,
  PortalInvoiceSchema,
  ManualPaymentSchema,
  PaymentSchema,
  PayInputSchema,
  PaymentPreviewInputSchema,
  RefundCreateSchema,
  AgingSchema,
  JobReportSchema,
  QuoteReportSchema,
  CashFlowSchema,
  CustomerReportSchema,
  SupplierReportSchema,
  VisitReportSchema,
} from '@openglazier/contracts';
import { ACCOUNTANT_FILES, AccountantExportSchema } from '@openglazier/contracts';
import { DESIGN_MODULES, TEMPLATE_20x30 } from '@openglazier/core/design-modules';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Secret, TOTP } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createSessionStore } from './modules/account/sessions.js';
import { createSetupService } from './modules/account/setup.service.js';
import { createDeviceService } from './modules/field/index.js';
import { seedSampleCatalog } from './modules/catalog/sample-catalog.js';
import { seedReportFixture } from './modules/reporting/fixture.js';
import { startTestDb, type TestDb } from './shared/db/test-db.js';
import { OWNER, authOf, buildDbTestApp, type Auth, type DbTestApp } from './test-app.js';

/**
 * docs/contracts/auth-setup.md v1.3, catalog.md v1.1, design.md v1.1 and sales.md v1 against the real api: every request is built with the
 * contract's request schema and every answer is parsed with its response schema.
 */
let db: TestDb;
let t: DbTestApp;
let auth: Auth;
const hit = new Set<string>();

beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

interface Call {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  route?: string;
  payload?: unknown;
  headers?: Record<string, string>;
  auth?: Auth | undefined;
}

async function call({ method = 'GET', url, route, payload, headers = {}, auth: a }: Call) {
  hit.add(`${method} ${route ?? url.split('?')[0] ?? ''}`);
  const res = await t.app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> | Buffer }),
    headers: { ...a?.headers, ...headers },
    ...(a ? { cookies: a.cookies } : {}),
  });
  return res;
}

async function ok<S extends z.ZodType>(c: Call, status: number, schema: S): Promise<z.output<S>> {
  const res = await call(c);
  expect([c.url, res.statusCode]).toEqual([c.url, status]);
  return schema.parse(res.json());
}

async function noContent(c: Call) {
  const res = await call(c);
  expect([c.url, res.statusCode, res.body]).toEqual([c.url, 204, '']);
  return res;
}

async function problem(c: Call, status: number, code: string) {
  const res = await call(c);
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  const p = ProblemSchema.parse(res.json());
  expect([c.url, p.status, p.code]).toEqual([c.url, status, code]);
  return res;
}

const code = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret) }).generate();

describe('auth-setup contract v1.3', () => {
  it('setup', async () => {
    await ok({ url: '/healthz' }, 200, HealthSchema);
    await ok({ url: '/readyz' }, 200, ReadySchema);
    expect(await ok({ url: '/api/setup/status' }, 200, SetupStatusSchema)).toEqual({
      configured: false,
    });
    await problem({ url: '/api/auth/me' }, 409, 'SETUP_REQUIRED');

    const setupToken =
      (await createSetupService(
        db.prisma,
        createSessionStore(db.prisma),
        () => new Date(),
      ).ensureSetupToken()) ?? '';
    const body = SetupRequestSchema.parse({
      setupToken,
      owner: OWNER,
      company: { name: 'Example Glass Co' },
    });
    await problem(
      { method: 'POST', url: '/api/setup', payload: { ...body, setupToken: 'x' } },
      403,
      'INVALID_SETUP_TOKEN',
    );
    await problem(
      {
        method: 'POST',
        url: '/api/setup',
        payload: { ...body, owner: { ...OWNER, password: 'short' } },
      },
      400,
      'VALIDATION_FAILED',
    );
    await problem(
      {
        method: 'POST',
        url: '/api/setup',
        payload: body,
        headers: { origin: 'https://evil.example' },
      },
      403,
      'ORIGIN_MISMATCH',
    );
    await problem(
      {
        method: 'POST',
        url: '/api/setup',
        payload: body,
        headers: { 'x-forwarded-for': '8.8.8.8' },
      },
      403,
      'HTTPS_REQUIRED',
    );
    const res = await call({ method: 'POST', url: '/api/setup', payload: body });
    expect(SessionResponseSchema.parse(res.json())).toEqual({ email: OWNER.email });
    expect(res.statusCode).toBe(201);
    auth = authOf(res);
    await problem({ method: 'POST', url: '/api/setup', payload: body }, 409, 'ALREADY_CONFIGURED');
  });

  it('auth', async () => {
    const login = (password: string, totp?: string) =>
      call({
        method: 'POST',
        url: '/api/auth/login',
        payload: LoginRequestSchema.parse({
          email: OWNER.email,
          password,
          ...(totp ? { totp } : {}),
        }),
      });
    await problem({ url: '/api/auth/me' }, 401, 'UNAUTHENTICATED');
    expect(await ok({ url: '/api/auth/me', auth }, 200, MeSchema)).toEqual({
      email: OWNER.email,
      totpEnabled: false,
    });
    await problem(
      {
        method: 'POST',
        url: '/api/auth/logout',
        auth: { ...auth, headers: { 'x-csrf-token': '' } },
      },
      403,
      'CSRF_FAILED',
    );

    const wrong = PasswordChangeSchema.parse({
      currentPassword: 'wrong-password!',
      newPassword: OWNER.password,
    });
    const p = ProblemSchema.parse(
      (
        await problem(
          { method: 'POST', url: '/api/auth/password', payload: wrong, auth },
          400,
          'VALIDATION_FAILED',
        )
      ).json(),
    );
    expect(p.errors.map((e) => e.path)).toEqual(['currentPassword']);
    const changed = await noContent({
      method: 'POST',
      url: '/api/auth/password',
      payload: PasswordChangeSchema.parse({
        currentPassword: OWNER.password,
        newPassword: OWNER.password,
      }),
      auth,
    });
    auth = authOf(changed);

    const { secret } = await ok(
      { method: 'POST', url: '/api/auth/totp/enroll', auth },
      200,
      TotpEnrollSchema,
    );
    await problem(
      {
        method: 'POST',
        url: '/api/auth/totp/confirm',
        payload: TotpConfirmSchema.parse({ code: '000000' }),
        auth,
      },
      400,
      'VALIDATION_FAILED',
    );
    await noContent({
      method: 'POST',
      url: '/api/auth/totp/confirm',
      payload: TotpConfirmSchema.parse({ code: code(secret) }),
      auth,
    });
    await problem({ method: 'POST', url: '/api/auth/totp/enroll', auth }, 409, 'CONFLICT');

    const bare = await login(OWNER.password);
    expect(ProblemSchema.parse(bare.json()).code).toBe('TOTP_REQUIRED');
    await noContent({
      method: 'POST',
      url: '/api/auth/totp/disable',
      payload: TotpDisableSchema.parse({ password: OWNER.password }),
      auth,
    });

    await db.prisma.loginAttempt.deleteMany(); // the TOTP_REQUIRED try above counted too
    for (let i = 0; i < 5; i++)
      expect(ProblemSchema.parse((await login('wrong-password!')).json()).code).toBe(
        'INVALID_CREDENTIALS',
      );
    const locked = await login(OWNER.password);
    expect(ProblemSchema.parse(locked.json()).code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    await db.prisma.loginAttempt.deleteMany();
    const fresh = await login(OWNER.password);
    expect(SessionResponseSchema.parse(fresh.json())).toEqual({ email: OWNER.email });
    const out = await noContent({ method: 'POST', url: '/api/auth/logout', auth: authOf(fresh) });
    expect(out.cookies.map((c) => c.name).sort()).toEqual(['og_csrf', 'og_session']);
  });

  it('settings', async () => {
    await ok({ url: '/api/settings/company', auth }, 200, CompanySettingsSchema);
    const update = CompanySettingsUpdateSchema.parse({
      name: 'Example Glass Co',
      units: 'metric',
      currency: 'CAD',
      timezone: 'America/Edmonton',
    });
    expect(
      await ok(
        { method: 'PUT', url: '/api/settings/company', payload: update, auth },
        200,
        CompanySettingsSchema,
      ),
    ).toEqual(update);

    const boundary = 'b';
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const form = (bytes: Buffer) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const logo = (bytes: Buffer) => ({
      method: 'PUT' as const,
      url: '/api/settings/company/logo',
      payload: form(bytes),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      auth,
    });
    const { logoUrl } = await ok(logo(png), 200, LogoResponseSchema);
    await problem(logo(Buffer.from('<svg/>')), 400, 'VALIDATION_FAILED');
    await problem(logo(Buffer.alloc(2 * 1024 * 1024 + 1)), 413, 'REQUEST_REJECTED');
    expect((await call({ url: logoUrl, route: '/api/files/:key' })).statusCode).toBe(200);

    await ok({ url: '/api/settings/instance', auth }, 200, InstanceSettingsSchema);
    await ok(
      {
        method: 'POST',
        url: '/api/settings/domain/check',
        payload: DomainCheckRequestSchema.parse({ domain: 'shop.example.com' }),
        auth,
      },
      200,
      DomainCheckResponseSchema,
    );
    expect(
      await ok(
        {
          method: 'PUT',
          url: '/api/settings/domain',
          payload: DomainUpdateSchema.parse({ domain: 'shop.example.com' }),
          auth,
        },
        200,
        InstanceSettingsSchema,
      ),
    ).toEqual({ domain: 'shop.example.com', publicBaseUrl: 'https://shop.example.com' });
    expect((await call({ url: '/internal/tls-allowed?domain=shop.example.com' })).statusCode).toBe(
      200,
    );
  });

  it('design v1.1', async () => {
    const input = TEMPLATE_20x30;
    const created = await ok(
      {
        method: 'POST',
        url: '/api/designs',
        payload: DesignCreateSchema.parse({ moduleId: 'test-panel', name: ' Lite ', input }),
        auth,
      },
      201,
      DesignSchema,
    );
    const { id, resultHash } = created;
    expect([created.name, created.price.diagnostics.map((d) => d.code)]).toEqual([
      'Lite',
      ['CATALOG_SAMPLE'],
    ]);
    const at = `/api/designs/${id}`;
    await problem(
      {
        method: 'POST',
        url: '/api/designs',
        payload: { moduleId: 'shower', name: ' ', input },
        auth,
      },
      400,
      'VALIDATION_FAILED',
    );
    await problem(
      { method: 'POST', url: '/api/designs', payload: { moduleId: 'not-a-designer', input }, auth },
      400,
      'VALIDATION_FAILED',
    );
    expect(
      (await ok({ url: '/api/designs', auth }, 200, DesignListSchema)).map((d) => [
        d.id,
        d.name,
        d.sell,
      ]),
    ).toEqual([[id, 'Lite', created.price.sell]]);
    expect(await ok({ url: at, route: '/api/designs/:id', auth }, 200, DesignSchema)).toEqual(
      created,
    );
    await problem(
      { url: '/api/designs/00000000-0000-7000-8000-000000000000', route: '/api/designs/:id', auth },
      404,
      'NOT_FOUND',
    );
    const update = DesignUpdateSchema.parse({
      version: 0,
      name: 'Lite 2',
      input,
      clientHash: resultHash,
    });
    const put = {
      method: 'PUT' as const,
      url: at,
      route: '/api/designs/:id',
      payload: update,
      auth,
    };
    expect(await ok(put, 200, DesignSchema)).toMatchObject({
      version: 1,
      name: 'Lite 2',
      clientHashMatches: true,
    });
    await problem(put, 409, 'CONFLICT');
    expect(
      await ok(
        {
          method: 'POST',
          url: `${at}/solve`,
          route: '/api/designs/:id/solve',
          payload: DesignSolveSchema.parse({ clientHash: 'ffffffffffffffff' }),
          auth,
        },
        200,
        DesignSchema,
      ),
    ).toMatchObject({ resultHash, clientHashMatches: false });
    const svg = await call({
      url: `${at}/drawing.svg`,
      route: '/api/designs/:id/drawing.svg',
      auth,
    });
    expect([svg.statusCode, svg.headers['content-type']]).toEqual([200, 'image/svg+xml']);
    const dxf = await call({
      url: `${at}/drawing.dxf`,
      route: '/api/designs/:id/drawing.dxf',
      auth,
    });
    expect([dxf.statusCode, dxf.headers['content-type']]).toEqual([200, 'application/dxf']);
  });

  it('design templates and install notes v1.5', async () => {
    const input = TEMPLATE_20x30;
    const tpl = await ok(
      {
        method: 'POST',
        url: '/api/designs',
        payload: DesignCreateSchema.parse({
          moduleId: 'test-panel',
          name: 'My lite',
          input,
          isTemplate: true,
          installNotes: 'Silicone after 24 h',
        }),
        auth,
      },
      201,
      DesignSchema,
    );
    expect([tpl.isTemplate, tpl.installNotes]).toEqual([true, 'Silicone after 24 h']);
    const list = async (q: string) =>
      (
        await ok({ url: `/api/designs${q}`, route: '/api/designs', auth }, 200, DesignListSchema)
      ).map((d) => d.id);
    expect(await list('?templates=true')).toEqual([tpl.id]);
    expect(await list('')).not.toContain(tpl.id);
    await problem(
      { url: '/api/designs?templates=yes', route: '/api/designs', auth },
      400,
      'VALIDATION_FAILED',
    );
    const at = `/api/designs/${tpl.id}`;
    const notes = (installNotes?: string) => ({
      method: 'PUT' as const,
      url: at,
      route: '/api/designs/:id',
      payload: {
        version: tpl.version,
        input,
        ...(installNotes === undefined ? {} : { installNotes }),
      },
      auth,
    });
    await problem(notes('x'.repeat(4001)), 400, 'VALIDATION_FAILED');
    expect(await ok(notes(), 200, DesignSchema)).toMatchObject({
      installNotes: 'Silicone after 24 h',
      isTemplate: true,
    });
    const sheet = await call({
      url: `${at}/install-sheet.pdf`,
      route: '/api/designs/:id/install-sheet.pdf',
      auth,
    });
    expect([sheet.statusCode, sheet.headers['content-type']]).toEqual([200, 'application/pdf']);
    await problem(
      {
        url: '/api/designs/00000000-0000-7000-8000-000000000000/install-sheet.pdf',
        route: '/api/designs/:id/install-sheet.pdf',
        auth,
      },
      404,
      'NOT_FOUND',
    );
  });

  it('catalog CRUD and price books', async () => {
    const crud = async <I extends z.ZodType>(
      res: string,
      input: I,
      dto: z.ZodType,
      body: z.input<I>,
    ) => {
      const url = `/api/catalog/${res}`;
      const created = await ok({ method: 'POST', url, payload: input.parse(body), auth }, 201, dto);
      const { id, version } = created as { id: string; version: number };
      await ok({ url, auth }, 200, dto.array());
      const route = `${url}/:id`;
      const put = {
        method: 'PUT' as const,
        url: `${url}/${id}`,
        route,
        payload: { ...(input.parse(body) as object), version },
        auth,
      };
      await ok(put, 200, dto);
      await problem(put, 409, 'CONFLICT');
      await noContent({ method: 'DELETE', url: `${url}/${id}`, route, auth });
      await problem({ method: 'DELETE', url: `${url}/${id}`, route, auth }, 404, 'NOT_FOUND');
    };
    const supplier = await ok(
      {
        method: 'POST',
        url: '/api/catalog/suppliers',
        payload: SupplierInputSchema.parse({ name: 'Contract Glass', kind: 'glass' }),
        auth,
      },
      201,
      SupplierSchema,
    );
    await crud('suppliers', SupplierInputSchema, SupplierSchema, { name: 'Gone', kind: 'both' });
    await crud('glass-products', GlassProductInputSchema, GlassProductSchema, {
      supplierId: supplier.id,
      glassType: 'clear',
      thicknessTicks: 3048,
    });
    await crud('hardware', HardwareItemInputSchema, HardwareItemSchema, {
      sku: 'X-1',
      name: 'Example pull',
    });
    await crud('cutouts', CutoutDefInputSchema, CutoutDefSchema, { name: 'Outlet' });
    await crud('styles', HardwareStyleInputSchema, HardwareStyleSchema, {
      name: 'Brushed nickel',
      moduleId: 'shower',
    });

    const [gst] = await ok({ url: '/api/settings/tax-codes', auth }, 200, TaxCodeSchema.array());
    expect(gst).toMatchObject({ code: 'GST', rateBp: '500' });
    const tax = TaxCodeInputSchema.parse({ code: 'PST', name: 'PST 7%', rateBp: '700' });
    const pst = await ok(
      { method: 'POST', url: '/api/settings/tax-codes', payload: tax, auth },
      201,
      TaxCodeSchema,
    );
    await ok(
      {
        method: 'PUT',
        url: `/api/settings/tax-codes/${pst.id}`,
        route: '/api/settings/tax-codes/:id',
        payload: { ...tax, active: false, version: pst.version },
        auth,
      },
      200,
      TaxCodeSchema,
    );
    await problem(
      { method: 'POST', url: '/api/settings/tax-codes', payload: tax, auth },
      409,
      'CONFLICT',
    );
    await noContent({
      method: 'DELETE',
      url: `/api/settings/tax-codes/${pst.id}`,
      route: '/api/settings/tax-codes/:id',
      auth,
    });
  });

  it('catalog imports', async () => {
    await seedSampleCatalog(db.prisma);
    const profiles = await ok(
      { url: '/api/catalog/import-profiles', auth },
      200,
      ImportProfileSchema.array(),
    );
    const prairie = profiles.find((p) => p.name.includes('Prairie'));
    const profilesUrl = '/api/catalog/import-profiles';
    const copy = await ok(
      {
        method: 'POST',
        url: profilesUrl,
        payload: { supplierId: prairie?.supplierId, name: 'Copy', profile: prairie?.profile },
        auth,
      },
      201,
      ImportProfileSchema,
    );
    const route = `${profilesUrl}/:id`;
    await ok(
      {
        method: 'PUT',
        url: `${profilesUrl}/${copy.id}`,
        route,
        payload: { ...copy, version: copy.version },
        auth,
      },
      200,
      ImportProfileSchema,
    );
    await noContent({ method: 'DELETE', url: `${profilesUrl}/${copy.id}`, route, auth });

    const sheet = readFileSync(
      join(
        import.meta.dirname,
        '../../../fixtures/price-sheets/prairie-glass-supply_2026-q4_glass-grid.csv',
      ),
    );
    const boundary = 'c';
    const form = (fields: Record<string, string>) =>
      Buffer.concat([
        Buffer.from(
          Object.entries(fields)
            .map(
              ([k, v]) =>
                `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
            )
            .join('') +
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.csv"\r\nContent-Type: text/csv\r\n\r\n`,
        ),
        sheet,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const multipart = { 'content-type': `multipart/form-data; boundary=${boundary}` };
    await ok(
      {
        method: 'POST',
        url: `${profilesUrl}/check`,
        payload: form({ profile: JSON.stringify(prairie?.profile) }),
        headers: multipart,
        auth,
      },
      200,
      ImportCheckSchema,
    );
    const upload = () => ({
      method: 'POST' as const,
      url: '/api/catalog/imports',
      payload: form({ profileId: prairie?.id ?? '' }),
      headers: multipart,
      auth,
    });
    const run = await ok(upload(), 201, ImportRunSchema);
    expect(run.diff.changed.some((c) => c.suspicious)).toBe(true);
    await ok(upload(), 200, ImportRunSchema);
    const runUrl = (action: string) => ({
      method: 'POST' as const,
      url: `/api/catalog/imports/${run.id}/${action}`,
      route: `/api/catalog/imports/:id/${action}`,
      auth,
    });
    const { priceBookId } = await ok(runUrl('commit'), 201, CommitResultSchema);
    await problem(runUrl('commit'), 409, 'CONFLICT');
    await problem(runUrl('discard'), 409, 'CONFLICT');
    await ok({ url: '/api/catalog/imports', auth }, 200, ImportRunSummarySchema.array());
    await ok({ url: '/api/catalog/price-books', auth }, 200, PriceBookSummarySchema.array());
    await ok(
      {
        url: `/api/catalog/price-books/${priceBookId}`,
        route: '/api/catalog/price-books/:id',
        auth,
      },
      200,
      PriceBookSchema,
    );
    const bookUrl = (action: string, id = priceBookId) => ({
      method: 'POST' as const,
      url: `/api/catalog/price-books/${id}/${action}`,
      route: `/api/catalog/price-books/:id/${action}`,
      auth,
    });
    await ok(bookUrl('retire'), 200, PriceBookSummarySchema);
    await problem(bookUrl('retire'), 409, 'CONFLICT');
    await ok(bookUrl('restore'), 200, PriceBookSummarySchema);
    await problem(bookUrl('restore', '00000000-0000-7000-8000-000000000000'), 404, 'NOT_FOUND');
    const fresh = await ok(
      { ...upload(), payload: form({ profileId: copy.id }) },
      404,
      ProblemSchema,
    );
    expect(fresh.code).toBe('NOT_FOUND');
  });

  it('flat-glass v1', async () => {
    const crud = async (url: string, dto: z.ZodType, body: object, bad: object) => {
      const created = await ok({ method: 'POST', url, payload: body, auth }, 201, dto);
      const { id, version } = created as { id: string; version: number };
      await ok({ url, auth }, 200, dto.array());
      const route = `${url}/:id`;
      const put = {
        method: 'PUT' as const,
        url: `${url}/${id}`,
        route,
        payload: { ...body, version },
        auth,
      };
      await ok(put, 200, dto);
      await problem(put, 409, 'CONFLICT');
      await problem({ method: 'POST', url, payload: bad, auth }, 400, 'VALIDATION_FAILED');
      await noContent({ method: 'DELETE', url: `${url}/${id}`, route, auth });
      await problem({ method: 'DELETE', url: `${url}/${id}`, route, auth }, 404, 'NOT_FOUND');
    };
    await crud(
      '/api/dxf-import-profiles',
      DxfImportProfileDtoSchema,
      DxfImportProfileInputSchema.parse({ name: 'Proliner mm', profile: { units: 'mm' } }),
      { name: 'Bad', profile: { units: 'yd' } },
    );
    const piece = {
      id: 'p1',
      shape: { kind: 'circle', diameter: { valueTicks: 42 * 8128, accuracy: 'accurate' } },
      glass: { type: 'clear', thicknessTicks: 6096 },
    };
    await crud(
      '/api/panel-library',
      PanelLibraryItemDtoSchema,
      PanelLibraryItemInputSchema.parse({ name: 'Tabletop 42', piece }),
      { name: 'Bad', piece: { ...piece, glass: {} } },
    );
    const [lite] = DESIGN_MODULES['flat-glass'].templates();
    const flat = await ok(
      {
        method: 'POST',
        url: '/api/designs',
        payload: DesignCreateSchema.parse({ moduleId: 'flat-glass', input: lite?.input }),
        auth,
      },
      201,
      DesignSchema,
    );
    expect([flat.moduleId, flat.result.diagnostics.filter((d) => d.severity === 'error')]).toEqual([
      'flat-glass',
      [],
    ]);
    const dxf = (f: string) =>
      Buffer.concat([
        Buffer.from(
          '--d\r\nContent-Disposition: form-data; name="profile"\r\n\r\n{}\r\n' +
            '--d\r\nContent-Disposition: form-data; name="file"; filename="m.dxf"\r\n\r\n',
        ),
        readFileSync(join(import.meta.dirname, '../../../fixtures/dxf', f)),
        Buffer.from('\r\n--d--\r\n'),
      ]);
    const upload = (f: string) => ({
      method: 'POST' as const,
      url: '/api/dxf-imports/preview',
      payload: dxf(f),
      headers: { 'content-type': 'multipart/form-data; boundary=d' },
      auth,
    });
    const preview = await ok(upload('lwpoly-arch-in.dxf'), 200, DxfPreviewSchema);
    expect(preview.pieces).toHaveLength(1);
    await problem(upload('corrupt-truncated.dxf'), 422, 'DXF_CORRUPT');
  });

  it('sales v1: jobs and job items; catalog v1.1: item categories', async () => {
    const cats = '/api/catalog/item-categories';
    const [framed] = await ok({ url: cats, auth }, 200, ItemCategorySchema.array());
    const cat = await ok(
      {
        method: 'POST',
        url: cats,
        payload: ItemCategoryInputSchema.parse({
          name: 'Contract category',
          fields: [{ key: 'width', label: 'Width', type: 'length' }],
        }),
        auth,
      },
      201,
      ItemCategorySchema,
    );
    const catRoute = `${cats}/:id`;
    const catPut = {
      method: 'PUT' as const,
      url: `${cats}/${cat.id}`,
      route: catRoute,
      payload: { name: 'Contract category 2', fields: cat.fields, version: cat.version },
      auth,
    };
    await ok(catPut, 200, ItemCategorySchema);
    await problem(catPut, 409, 'CONFLICT');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const image = (bytes: Buffer) => ({
      method: 'PUT' as const,
      url: `${cats}/${cat.id}/image`,
      route: `${catRoute}/image`,
      payload: Buffer.concat([
        Buffer.from('--b\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n\r\n'),
        bytes,
        Buffer.from('\r\n--b--\r\n'),
      ]),
      headers: { 'content-type': 'multipart/form-data; boundary=b' },
      auth,
    });
    expect((await ok(image(png), 200, ItemCategorySchema)).imageUrl).not.toBeNull();
    await problem(image(Buffer.from('GIF89a')), 400, 'VALIDATION_FAILED');

    const customer = await db.prisma.customer.create({
      data: { name: 'Contract Customer', type: 'commercial' },
    });
    const job = await ok(
      {
        method: 'POST',
        url: '/api/jobs',
        payload: JobInputSchema.parse({ customerId: customer.id, title: 'Storefront' }),
        auth,
      },
      201,
      JobSchema,
    );
    await problem(
      {
        method: 'POST',
        url: '/api/jobs',
        payload: { customerId: customer.id, siteId: job.id, title: 'x' },
        auth,
      },
      400,
      'VALIDATION_FAILED',
    );
    await ok(
      { url: `/api/jobs?customerId=${customer.id}`, route: '/api/jobs', auth },
      200,
      JobSchema.array(),
    );
    const jobPut = {
      method: 'PUT' as const,
      url: `/api/jobs/${job.id}`,
      route: '/api/jobs/:id',
      payload: { ...JobInputSchema.parse({ customerId: customer.id, title: 'Store' }), version: 0 },
      auth,
    };
    await ok(jobPut, 200, JobSchema);
    await problem(jobPut, 409, 'CONFLICT');
    const item = await ok(
      {
        method: 'POST',
        url: `/api/jobs/${job.id}/items`,
        route: '/api/jobs/:id/items',
        payload: JobItemInputSchema.parse({
          description: 'Door glass',
          categoryId: framed?.id,
          fields: { width: 243_840 },
        }),
        auth,
      },
      201,
      JobItemSchema,
    );
    await problem(
      {
        method: 'POST',
        url: `/api/jobs/${job.id}/items`,
        route: '/api/jobs/:id/items',
        payload: { description: 'x', fields: { colour: 'red' } },
        auth,
      },
      400,
      'VALIDATION_FAILED',
    );
    const itemRoute = '/api/job-items/:id';
    await ok(
      {
        method: 'PUT',
        url: `/api/job-items/${item.id}`,
        route: itemRoute,
        payload: { description: 'Door glass', qty: 2, version: item.version },
        auth,
      },
      200,
      JobItemSchema,
    );
    expect(
      (await ok({ url: `/api/jobs/${job.id}`, route: '/api/jobs/:id', auth }, 200, JobDetailSchema))
        .items,
    ).toHaveLength(1);
    await noContent({ method: 'DELETE', url: `/api/job-items/${item.id}`, route: itemRoute, auth });
    await problem(
      { method: 'DELETE', url: `/api/job-items/${item.id}`, route: itemRoute, auth },
      404,
      'NOT_FOUND',
    );
    await noContent({ method: 'DELETE', url: `${cats}/${cat.id}`, route: catRoute, auth });
  });

  it('sales v1: quote drafts and quoting settings', async () => {
    const settings = await ok({ url: '/api/settings/quoting', auth }, 200, QuotingSettingsSchema);
    expect(
      await ok(
        {
          method: 'PUT',
          url: '/api/settings/quoting',
          payload: QuotingSettingsSchema.parse({ ...settings, followUpDays: 5 }),
          auth,
        },
        200,
        QuotingSettingsSchema,
      ),
    ).toMatchObject({ followUpDays: 5 });
    const customer = await db.prisma.customer.create({
      data: { name: 'Quote Customer', type: 'residential' },
    });
    const job = await db.prisma.job.create({
      data: { number: 'J-CONTRACT', customerId: customer.id, title: 'Mirror' },
    });
    const created = await ok(
      { method: 'POST', url: `/api/jobs/${job.id}/quotes`, route: '/api/jobs/:id/quotes', auth },
      201,
      QuoteSchema,
    );
    const at = `/api/quotes/${created.id}`;
    await ok({ url: at, route: '/api/quotes/:id', auth }, 200, QuoteSchema);
    await ok(
      { url: '/api/quotes?status=DRAFT', route: '/api/quotes', auth },
      200,
      QuoteSummarySchema.array(),
    );
    const header = await ok(
      {
        method: 'PUT',
        url: `${at}/revision`,
        route: '/api/quotes/:id/revision',
        payload: QuoteHeaderUpdateSchema.parse({
          version: created.version,
          coverNote: 'Hello',
          terms: '',
          presentation: {},
          validDays: 30,
        }),
        auth,
      },
      200,
      QuoteSchema,
    );
    const withB = await ok(
      {
        method: 'POST',
        url: `${at}/options`,
        route: '/api/quotes/:id/options',
        payload: OptionWriteSchema.parse({ version: header.version, label: 'Option B' }),
        auth,
      },
      201,
      QuoteSchema,
    );
    const [a, b] = withB.revision.options;
    const optionRoute = '/api/quote-options/:id';
    const renamed = await ok(
      {
        method: 'PUT',
        url: `/api/quote-options/${b?.id ?? ''}`,
        route: optionRoute,
        payload: OptionWriteSchema.parse({ version: withB.version, label: 'B' }),
        auth,
      },
      200,
      QuoteSchema,
    );
    const oneOption = await ok(
      {
        method: 'DELETE',
        url: `/api/quote-options/${b?.id ?? ''}?version=${String(renamed.version)}`,
        route: optionRoute,
        auth,
      },
      200,
      QuoteSchema,
    );
    await problem(
      {
        method: 'DELETE',
        url: `/api/quote-options/${a?.id ?? ''}?version=${String(oneOption.version)}`,
        route: optionRoute,
        auth,
      },
      422,
      'QUOTE_EMPTY',
    );
    const linesUrl = `/api/quote-options/${a?.id ?? ''}/lines`;
    const lineRoute = '/api/quote-options/:id/lines';
    const withLine = await ok(
      {
        method: 'POST',
        url: linesUrl,
        route: lineRoute,
        payload: LineCreateSchema.parse({
          version: oneOption.version,
          line: { kind: 'manual', description: 'Mirror', qty: 1, unitPrice: { cents: '20000' } },
        }),
        auth,
      },
      201,
      QuoteSchema,
    );
    await problem(
      {
        method: 'POST',
        url: linesUrl,
        route: lineRoute,
        payload: {
          version: oneOption.version,
          line: { kind: 'manual', description: 'x', qty: 1, unitPrice: { cents: '1' } },
        },
        auth,
      },
      409,
      'CONFLICT',
    );
    const lineId = withLine.revision.options[0]?.lines[0]?.id ?? '';
    const edited = await ok(
      {
        method: 'PUT',
        url: `/api/quote-lines/${lineId}`,
        route: '/api/quote-lines/:id',
        payload: LineUpdateSchema.parse({ version: withLine.version, qty: 2 }),
        auth,
      },
      200,
      QuoteSchema,
    );
    await ok(
      {
        method: 'DELETE',
        url: `/api/quote-lines/${lineId}?version=${String(edited.version)}`,
        route: '/api/quote-lines/:id',
        auth,
      },
      200,
      QuoteSchema,
    );
  });

  it('sales v1: send, revise, duplicate, lose, cancel, links, revisions, PDF', async () => {
    const customer = await db.prisma.customer.create({
      data: { name: 'Send Customer', type: 'residential' },
    });
    const job = await db.prisma.job.create({
      data: { number: 'J-CONTRACT-2', customerId: customer.id, title: 'Shower' },
    });
    const draft = await ok(
      { method: 'POST', url: `/api/jobs/${job.id}/quotes`, route: '/api/jobs/:id/quotes', auth },
      201,
      QuoteSchema,
    );
    const at = `/api/quotes/${draft.id}`;
    const post = (action: string, payload?: unknown) => ({
      method: 'POST' as const,
      url: `${at}/${action}`,
      route: `/api/quotes/:id/${action}`,
      payload,
      auth,
    });
    await problem(
      post('send', VersionSchema.parse({ version: draft.version })),
      422,
      'QUOTE_EMPTY',
    );
    await problem(post('links'), 409, 'ILLEGAL_TRANSITION');
    const pdf = (url: string) => call({ url, route: '/api/quotes/:id/pdf', auth });
    expect((await pdf(`${at}/pdf`)).headers['content-type']).toBe('application/pdf');
    const withLine = await ok(
      {
        method: 'POST',
        url: `/api/quote-options/${draft.revision.options[0]?.id ?? ''}/lines`,
        route: '/api/quote-options/:id/lines',
        payload: LineCreateSchema.parse({
          version: draft.version,
          line: { kind: 'manual', description: 'Door', qty: 1, unitPrice: { cents: '50000' } },
        }),
        auth,
      },
      201,
      QuoteSchema,
    );
    const sent = await ok(post('send', { version: withLine.version }), 200, SendResultSchema);
    await problem(post('send', { version: sent.quote.version }), 409, 'ILLEGAL_TRANSITION');
    await ok(
      { url: `${at}/revisions/1`, route: '/api/quotes/:id/revisions/:revNo', auth },
      200,
      QuoteSnapshotSchema,
    );
    await problem(
      { url: `${at}/revisions/2`, route: '/api/quotes/:id/revisions/:revNo', auth },
      404,
      'NOT_FOUND',
    );
    expect((await pdf(`${at}/pdf?rev=1`)).statusCode).toBe(200);
    await ok(post('links'), 201, PortalLinkSchema);
    await noContent(post('links/revoke'));
    const revised = await ok(post('revise', { version: sent.quote.version }), 200, QuoteSchema);
    expect(revised.revision.revNo).toBe(2);
    await ok(post('duplicate'), 201, QuoteSchema);
    const lost = await ok(
      post('lose', QuoteLoseSchema.parse({ version: revised.version, reason: 'Price' })),
      409,
      ProblemSchema,
    );
    expect(lost.code).toBe('ILLEGAL_TRANSITION'); // a draft is cancelled, not lost
    const cancelled = await ok(post('cancel', { version: revised.version }), 200, QuoteSchema);
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('sales v1: the public portal', async () => {
    const customer = await db.prisma.customer.create({
      data: { name: 'Portal Customer', type: 'residential' },
    });
    const job = await db.prisma.job.create({
      data: { number: 'J-CONTRACT-3', customerId: customer.id, title: 'Mirror' },
    });
    const sendOne = async () => {
      const q = await ok(
        { method: 'POST', url: `/api/jobs/${job.id}/quotes`, route: '/api/jobs/:id/quotes', auth },
        201,
        QuoteSchema,
      );
      const withLine = await ok(
        {
          method: 'POST',
          url: `/api/quote-options/${q.revision.options[0]?.id ?? ''}/lines`,
          route: '/api/quote-options/:id/lines',
          payload: {
            version: q.version,
            line: { kind: 'manual', description: 'Mirror', qty: 1, unitPrice: { cents: '9900' } },
          },
          auth,
        },
        201,
        QuoteSchema,
      );
      const sent = await ok(
        {
          method: 'POST',
          url: `/api/quotes/${q.id}/send`,
          route: '/api/quotes/:id/send',
          payload: { version: withLine.version },
          auth,
        },
        200,
        SendResultSchema,
      );
      return {
        token: sent.portalUrl.split('/p/')[1] ?? '',
        optionId: q.revision.options[0]?.id ?? '',
      };
    };
    const { token, optionId } = await sendOne();
    const at = (suffix = '') => ({
      url: `/api/portal/${token}${suffix}`,
      route: `/api/portal/:token${suffix}`,
    });
    expect((await ok(at(), 200, PortalQuoteSchema)).status).toBe('VIEWED');
    await problem({ url: '/api/portal/nope', route: '/api/portal/:token' }, 404, 'NOT_FOUND');
    expect((await call(at('/pdf'))).headers['content-type']).toBe('application/pdf');
    await noContent({
      method: 'POST',
      ...at('/question'),
      payload: PortalQuestionSchema.parse({ message: 'When?' }),
    });
    await problem(
      { method: 'POST', ...at('/accept'), payload: { optionId, name: 'J' } },
      400,
      'VALIDATION_FAILED',
    );
    const accepted = await ok(
      {
        method: 'POST',
        ...at('/accept'),
        payload: PortalAcceptSchema.parse({ optionId, name: 'Jo Smith' }),
      },
      200,
      PortalQuoteSchema,
    );
    expect(accepted.status).toBe('ACCEPTED');
    await problem(
      { method: 'POST', ...at('/decline'), payload: PortalDeclineSchema.parse({}) },
      409,
      'ILLEGAL_TRANSITION',
    );
    const other = await sendOne();
    expect(
      (
        await ok(
          {
            method: 'POST',
            url: `/api/portal/${other.token}/decline`,
            route: '/api/portal/:token/decline',
            payload: { reason: 'No' },
          },
          200,
          PortalQuoteSchema,
        )
      ).status,
    ).toBe('LOST');
  });

  describe('crm contract v1', () => {
    it('customers, contacts and sites', async () => {
      const body = CustomerInputSchema.parse({ name: 'Contract Builders', type: 'builder' });
      const c = await ok(
        { method: 'POST', url: '/api/customers', payload: body, auth },
        201,
        CustomerSchema,
      );
      await ok({ url: '/api/customers?q=contract', auth }, 200, CustomerSchema.array());
      const one = { url: `/api/customers/${c.id}`, route: '/api/customers/:id', auth };
      const put = { ...one, method: 'PUT' as const, payload: { ...body, version: c.version } };
      await ok(put, 200, CustomerSchema);
      await problem(put, 409, 'CONFLICT');
      for (const [path, input, dto, data] of [
        ['contacts', ContactInputSchema, ContactSchema, { name: 'Pat' }],
        ['sites', SiteInputSchema, SiteSchema, { address: '1 Example St' }],
      ] as const) {
        const row = await ok(
          {
            method: 'POST',
            url: `/api/customers/${c.id}/${path}`,
            route: `/api/customers/:id/${path}`,
            payload: input.parse(data),
            auth,
          },
          201,
          dto,
        );
        const route = `/api/${path}/:id`;
        const url = `/api/${path}/${row.id}`;
        const rowPut = { method: 'PUT' as const, url, route, auth };
        await ok({ ...rowPut, payload: { ...input.parse(data), version: row.version } }, 200, dto);
        await problem(
          { ...rowPut, payload: { ...input.parse(data), version: 0 } },
          409,
          'CONFLICT',
        );
        if (path === 'contacts') await noContent({ method: 'DELETE', url, route, auth });
      }
      const {
        contacts,
        sites: [site],
      } = await ok(one, 200, CustomerDetailSchema);
      expect([contacts.length, site?.address]).toEqual([0, '1 Example St']);
      await noContent({
        method: 'DELETE',
        url: `/api/sites/${site?.id ?? ''}`,
        route: '/api/sites/:id',
        auth,
      });
      await noContent({ ...one, method: 'DELETE' });
      await problem({ ...one, method: 'DELETE' }, 404, 'NOT_FOUND');
    });

    it('leads and the public enquiry form', async () => {
      await ok({ url: '/api/enquiries/config' }, 200, EnquiryConfigSchema);
      const boundary = 'q';
      const received = await ok(
        {
          method: 'POST',
          url: '/api/enquiries',
          headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
          payload: Buffer.from(
            [
              ['name', 'Web Jo'],
              ['jobType', 'Shower'],
            ]
              .map(
                ([k, v]) =>
                  `--${boundary}\r\nContent-Disposition: form-data; name="${k ?? ''}"\r\n\r\n${v ?? ''}\r\n`,
              )
              .join('') + `--${boundary}--\r\n`,
          ),
        },
        201,
        z.object({ received: z.literal(true) }),
      );
      expect(received).toEqual({ received: true });
      const lead = await ok(
        {
          method: 'POST',
          url: '/api/leads',
          payload: LeadInputSchema.parse({ source: 'phone', name: 'Phone Jo', jobType: 'Mirror' }),
          auth,
        },
        201,
        LeadSchema,
      );
      const all = await ok({ url: '/api/leads?status=new', auth }, 200, LeadSchema.array());
      expect(all.map((l) => l.source)).toEqual(['phone', 'web_form']);
      const action = (a: string, payload: unknown) => ({
        method: 'POST' as const,
        url: `/api/leads/${lead.id}/${a}`,
        route: `/api/leads/:id/${a}`,
        payload,
        auth,
      });
      const convert = action(
        'convert',
        LeadConvertSchema.parse({ version: 0, jobTitle: 'Mirror' }),
      );
      await ok(convert, 201, LeadConvertResultSchema);
      await problem(convert, 409, 'CONFLICT');
      const web = all.find((l) => l.source === 'web_form');
      await ok(
        { ...action('dismiss', { version: 0 }), url: `/api/leads/${web?.id ?? ''}/dismiss` },
        200,
        LeadSchema,
      );
      await problem(action('dismiss', { version: 1 }), 409, 'CONFLICT');
    });
  });

  describe('diary contract v1', () => {
    it('timeline, notes, files, pins and search', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Diary Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-C1', customerId: customer.id, title: 'Contract' },
      });
      const list = { url: `/api/jobs/${job.id}/diary`, route: '/api/jobs/:id/diary', auth };
      const note = await ok(
        { ...list, method: 'POST', payload: NoteInputSchema.parse({ body: 'Tempered glass' }) },
        201,
        DiaryEntrySchema,
      );
      const boundary = 'd';
      await ok(
        {
          method: 'POST',
          url: `/api/jobs/${job.id}/diary/files`,
          route: '/api/jobs/:id/diary/files',
          headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
          payload: Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n%PDF-1.7\r\n--${boundary}--\r\n`,
          ),
          auth,
        },
        201,
        DiaryEntrySchema,
      );
      await problem({ ...list, url: `/api/jobs/${customer.id}/diary` }, 404, 'NOT_FOUND');
      expect(await ok(list, 200, DiaryEntrySchema.array())).toHaveLength(2);
      await ok(
        {
          method: 'PUT',
          url: `/api/diary/${note.id}/pin`,
          route: '/api/diary/:id/pin',
          payload: PinSchema.parse({ pinned: true }),
          auth,
        },
        200,
        DiaryEntrySchema,
      );
      const found = await ok(
        { url: '/api/diary/search?q=temper', auth },
        200,
        DiaryEntrySchema.array(),
      );
      expect(found.map((e) => e.id)).toEqual([note.id]);
    });
  });

  describe('sales contract v1.1: custom statuses and the job status', () => {
    it('custom-status CRUD; a job carries status and customStatusId; GET /jobs?status=', async () => {
      const route = '/api/custom-statuses';
      const s = await ok(
        {
          method: 'POST',
          url: route,
          payload: CustomStatusInputSchema.parse({ name: 'Waiting on builder', color: '#aa5500' }),
          auth,
        },
        201,
        CustomStatusSchema,
      );
      await problem(
        {
          method: 'POST',
          url: route,
          payload: { name: 'Waiting on builder', color: '#aa5500' },
          auth,
        },
        400,
        'VALIDATION_FAILED',
      );
      await ok({ url: route, auth }, 200, CustomStatusSchema.array());
      const put = {
        method: 'PUT' as const,
        url: `${route}/${s.id}`,
        route: `${route}/:id`,
        payload: { name: 'On hold', color: '#112233', sort: 1, version: 0 },
        auth,
      };
      await ok(put, 200, CustomStatusSchema);
      await problem(put, 409, 'CONFLICT');

      const customer = await db.prisma.customer.create({
        data: { name: 'Status Contract', type: 'residential' },
      });
      const job = await ok(
        {
          method: 'POST',
          url: '/api/jobs',
          payload: JobInputSchema.parse({
            customerId: customer.id,
            title: 'x',
            customStatusId: s.id,
          }),
          auth,
        },
        201,
        JobSchema,
      );
      expect(job.status).toEqual({
        auto: 'NEW',
        since: job.createdAt,
        custom: { id: s.id, name: 'On hold', color: '#112233' },
      });
      await problem(
        {
          method: 'PUT',
          url: `/api/jobs/${job.id}`,
          route: '/api/jobs/:id',
          payload: { customerId: customer.id, title: 'x', customStatusId: customer.id, version: 0 },
          auth,
        },
        400,
        'VALIDATION_FAILED',
      );
      const byStatus = await ok(
        { url: '/api/jobs?status=NEW', route: '/api/jobs', auth },
        200,
        JobSchema.array(),
      );
      expect(byStatus.map((j) => j.id)).toContain(job.id);
      await problem(
        { url: '/api/jobs?status=LOST', route: '/api/jobs', auth },
        400,
        'VALIDATION_FAILED',
      );
      const detail = await ok(
        { url: `/api/jobs/${job.id}`, route: '/api/jobs/:id', auth },
        200,
        JobDetailSchema,
      );
      expect(detail.progress.createdAt).toBe(job.createdAt);
      await noContent({ method: 'DELETE', url: `${route}/${s.id}`, route: `${route}/:id`, auth });
      await problem(
        { method: 'DELETE', url: `${route}/${s.id}`, route: `${route}/:id`, auth },
        404,
        'NOT_FOUND',
      );
    });
  });

  describe('procurement contract v1', () => {
    it('drafts, lines and the self-check', async () => {
      const supplier = await db.prisma.supplier.findFirstOrThrow({ where: { kind: 'glass' } });
      const customer = await db.prisma.customer.create({
        data: { name: 'PO Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-PO1', customerId: customer.id, title: 'Contract' },
      });
      const po = await ok(
        {
          method: 'POST',
          url: `/api/jobs/${job.id}/purchase-orders`,
          route: '/api/jobs/:id/purchase-orders',
          payload: { supplierId: supplier.id },
          auth,
        },
        201,
        PurchaseOrderSchema,
      );
      await problem(
        {
          method: 'POST',
          url: `/api/jobs/${customer.id}/purchase-orders`,
          route: '/api/jobs/:id/purchase-orders',
          payload: { supplierId: supplier.id },
          auth,
        },
        404,
        'NOT_FOUND',
      );
      const adHoc = await ok(
        { method: 'POST', url: '/api/purchase-orders', payload: { supplierId: supplier.id }, auth },
        201,
        PurchaseOrderSchema,
      );
      expect(adHoc.jobId).toBeNull();
      const one = { url: `/api/purchase-orders/${po.id}`, route: '/api/purchase-orders/:id', auth };
      await ok(one, 200, PurchaseOrderSchema);
      const header = { ...one, method: 'PUT' as const };
      const v1 = await ok(
        { ...header, payload: { version: po.version, expectedAt: null, notes: 'n' } },
        200,
        PurchaseOrderSchema,
      );
      await problem(
        { ...header, payload: { version: po.version, expectedAt: null, notes: 'n' } },
        409,
        'CONFLICT',
      );
      const line = { kind: 'other', description: 'Shims', qty: 2, unitCost: { cents: '150' } };
      const withLine = await ok(
        {
          method: 'POST',
          url: `/api/purchase-orders/${po.id}/lines`,
          route: '/api/purchase-orders/:id/lines',
          payload: { version: v1.version, ...line },
          auth,
        },
        201,
        PurchaseOrderSchema,
      );
      const lineId = withLine.lines[0]?.id ?? '';
      const lineUrl = { url: `/api/po-lines/${lineId}`, route: '/api/po-lines/:id', auth };
      const edited = await ok(
        { ...lineUrl, method: 'PUT', payload: { version: withLine.version, ...line, qty: 3 } },
        200,
        PurchaseOrderSchema,
      );
      await problem(
        {
          method: 'POST',
          url: `/api/po-lines/${lineId}/refresh`,
          route: '/api/po-lines/:id/refresh',
          payload: { version: edited.version },
          auth,
        },
        422,
        'PO_LINE_STALE',
      );
      const checked = await ok(
        {
          method: 'PUT',
          url: `/api/purchase-orders/${po.id}/self-check`,
          route: '/api/purchase-orders/:id/self-check',
          payload: {
            version: edited.version,
            drawingsConfirmed: true,
            noApproximateMeasures: true,
            quantitiesChecked: true,
          },
          auth,
        },
        200,
        PurchaseOrderSchema,
      );
      const removed = await ok(
        {
          ...lineUrl,
          method: 'DELETE',
          url: `/api/po-lines/${lineId}?version=${String(checked.version)}`,
        },
        200,
        PurchaseOrderSchema,
      );
      expect([removed.lines, removed.selfCheck]).toEqual([[], null]);
      const list = await ok(
        { url: `/api/purchase-orders?jobId=${job.id}&status=DRAFT`, auth },
        200,
        PurchaseOrderSummarySchema.array(),
      );
      expect(list.map((x) => x.id)).toEqual([po.id]);
    });

    it('send, acknowledge, receive, cancel, PDF and DXF', async () => {
      const supplier = await db.prisma.supplier.findFirstOrThrow({ where: { kind: 'glass' } });
      const draft = async () => {
        const po = await ok(
          {
            method: 'POST',
            url: '/api/purchase-orders',
            payload: { supplierId: supplier.id },
            auth,
          },
          201,
          PurchaseOrderSchema,
        );
        const withLine = await ok(
          {
            method: 'POST',
            url: `/api/purchase-orders/${po.id}/lines`,
            route: '/api/purchase-orders/:id/lines',
            payload: {
              version: po.version,
              kind: 'other',
              description: 'Shims',
              qty: 2,
              unitCost: { cents: '150' },
            },
            auth,
          },
          201,
          PurchaseOrderSchema,
        );
        return ok(
          {
            method: 'PUT',
            url: `/api/purchase-orders/${po.id}/self-check`,
            route: '/api/purchase-orders/:id/self-check',
            payload: {
              version: withLine.version,
              drawingsConfirmed: true,
              noApproximateMeasures: true,
              quantitiesChecked: true,
            },
            auth,
          },
          200,
          PurchaseOrderSchema,
        );
      };
      const action = (
        po: PurchaseOrder,
        name: string,
        payload: object = { version: po.version },
      ) => ({
        method: 'POST' as const,
        url: `/api/purchase-orders/${po.id}/${name}`,
        route: `/api/purchase-orders/:id/${name}`,
        payload,
        auth,
      });
      const po = await draft();
      await problem(
        action(po, 'receive', {
          version: po.version,
          lines: [{ lineId: po.lines[0]?.id, receivedQty: 1 }],
        }),
        409,
        'ILLEGAL_TRANSITION',
      );
      const { po: sent } = await ok(action(po, 'send'), 200, PoSendResultSchema);
      await problem(action(sent, 'send'), 409, 'ILLEGAL_TRANSITION');
      const ack = await ok(action(sent, 'acknowledge'), 200, PurchaseOrderSchema);
      const lines = ack.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty + 1 }));
      await problem(action(ack, 'receive', { version: ack.version, lines }), 422, 'OVER_RECEIVED');
      const received = await ok(
        action(ack, 'receive', {
          version: ack.version,
          lines: lines.map((l) => ({ ...l, receivedQty: 2 })),
        }),
        200,
        PurchaseOrderSchema,
      );
      expect(received.status).toBe('RECEIVED');
      await problem(action(received, 'cancel'), 409, 'ILLEGAL_TRANSITION');
      const other = await draft();
      expect((await ok(action(other, 'cancel'), 200, PurchaseOrderSchema)).status).toBe(
        'CANCELLED',
      );
      const file = async (kind: 'pdf' | 'dxf', type: string) => {
        const res = await call({
          url: `/api/purchase-orders/${po.id}/${kind}`,
          route: `/api/purchase-orders/:id/${kind}`,
          auth,
        });
        expect([res.statusCode, res.headers['content-type']]).toEqual([200, type]);
      };
      await file('pdf', 'application/pdf');
      await file('dxf', 'application/dxf');
      await problem(
        {
          url: `/api/purchase-orders/${supplier.id}/dxf`,
          route: '/api/purchase-orders/:id/dxf',
          auth,
        },
        404,
        'NOT_FOUND',
      );
    });

    it('reworks and job costing', async () => {
      const line = await db.prisma.poLine.findFirstOrThrow({
        where: { po: { status: 'RECEIVED' } },
      });
      const rework = (lineId: string) => ({
        method: 'POST' as const,
        url: `/api/po-lines/${lineId}/rework`,
        route: '/api/po-lines/:id/rework',
        payload: ReworkInputSchema.parse({ fault: 'supplier', reason: 'Chipped', qty: 1 }),
        auth,
      });
      const r = await ok(rework(line.id), 201, ReworkSchema);
      const draft = await db.prisma.poLine.findFirstOrThrow({ where: { po: { status: 'DRAFT' } } });
      await problem(rework(draft.id), 409, 'ILLEGAL_TRANSITION');
      const list = await ok({ url: '/api/reworks?fault=supplier', auth }, 200, ReworkListSchema);
      expect(list.reworks.map((x) => x.id)).toContain(r.id);
      const job = await db.prisma.job.findFirstOrThrow({ where: { number: 'J-PO1' } });
      const costing = { route: '/api/jobs/:id/costing', auth };
      await ok({ ...costing, url: `/api/jobs/${job.id}/costing` }, 200, JobCostingSchema);
      await problem({ ...costing, url: `/api/jobs/${line.id}/costing` }, 404, 'NOT_FOUND');
    });

    it('use from stock (v1.4)', async () => {
      const job = await db.prisma.job.findFirstOrThrow({ where: { number: 'J-PO1' } });
      const item = await db.prisma.hardwareItem.create({
        data: { sku: 'SYN-CONTRACT', name: 'SYNTHETIC hinge', onHand: 3 },
      });
      const stockUse = (key?: string) => ({
        method: 'POST' as const,
        url: `/api/jobs/${job.id}/stock-uses`,
        route: '/api/jobs/:id/stock-uses',
        payload: { hardwareItemId: item.id, qty: 1 },
        auth,
        ...(key === undefined ? {} : { headers: { 'idempotency-key': key } }),
      });
      expect((await ok(stockUse(randomUUID()), 201, HardwareItemSchema)).onHand).toBe(2);
      await problem(stockUse(), 400, 'IDEMPOTENCY_KEY_REQUIRED');
    });
  });

  describe('reporting contract v1', () => {
    it('dashboard and its settings', async () => {
      const settings = { url: '/api/settings/dashboard', auth };
      await ok(settings, 200, DashboardSettingsSchema);
      const saved = await ok(
        {
          ...settings,
          method: 'PUT',
          payload: DashboardSettingsSchema.parse({
            order: ['tasks-due'],
            hidden: ['overdue-invoices'],
          }),
        },
        200,
        DashboardSettingsSchema,
      );
      expect(saved.order[0]).toBe('tasks-due');
      await problem(
        { ...settings, method: 'PUT', payload: { order: ['weather'], hidden: [] } },
        400,
        'VALIDATION_FAILED',
      );
      const { cards } = await ok({ url: '/api/dashboard', auth }, 200, DashboardSchema);
      expect(cards.map((c) => c.id)).not.toContain('overdue-invoices');
      expect(cards.find((c) => c.id === 'overdue-pos')?.groups).toBeDefined();
    });
  });

  describe('accountant contract v1', () => {
    it('the export as JSON, the five CSV files and the PDF', async () => {
      const q = '?from=2027-01-01&to=2027-03-31';
      const e = await ok({ url: `/api/accountant-export${q}`, auth }, 200, AccountantExportSchema);
      expect([e.from, e.to]).toEqual(['2027-01-01', '2027-03-31']);
      for (const file of ACCOUNTANT_FILES) {
        const res = await call({
          url: `/api/accountant-export/${file}${q}`,
          route: '/api/accountant-export/:file',
          auth,
        });
        expect([file, res.statusCode, res.headers['content-type']]).toEqual([
          file,
          200,
          'text/csv; charset=utf-8',
        ]);
      }
      const pdf = await call({ url: `/api/accountant-export.pdf${q}`, auth });
      expect([pdf.statusCode, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
      await problem(
        { url: '/api/accountant-export?from=2027-03-31&to=2027-01-01', auth },
        400,
        'VALIDATION_FAILED',
      );
      await problem(
        {
          url: `/api/accountant-export/ledger.csv${q}`,
          route: '/api/accountant-export/:file',
          auth,
        },
        400,
        'VALIDATION_FAILED',
      );
      await problem({ url: `/api/accountant-export${q}` }, 401, 'UNAUTHENTICATED');
    });
  });

  describe('sales contract v1.1: tasks', () => {
    it('task create, list, update, complete, reopen, due lists and delete', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Task Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-T1', customerId: customer.id, title: 'Tasks' },
      });
      const tasks = { url: `/api/jobs/${job.id}/tasks`, route: '/api/jobs/:id/tasks', auth };
      const first = await ok(
        {
          ...tasks,
          method: 'POST',
          payload: TaskInputSchema.parse({ title: 'Measure', dueOn: '2000-01-01' }),
        },
        201,
        TaskSchema,
      );
      const second = await ok(
        {
          ...tasks,
          method: 'POST',
          payload: TaskInputSchema.parse({ title: 'Order', dependsOn: [first.id] }),
        },
        201,
        TaskSchema,
      );
      await problem(
        { ...tasks, method: 'POST', payload: { title: 'x', dependsOn: [customer.id] } },
        400,
        'VALIDATION_FAILED',
      );
      await problem({ ...tasks, url: `/api/jobs/${customer.id}/tasks` }, 404, 'NOT_FOUND');
      expect(await ok(tasks, 200, TaskSchema.array())).toHaveLength(2);
      const action = (id: string, a: string, version: number) => ({
        method: 'POST' as const,
        url: `/api/tasks/${id}/${a}`,
        route: `/api/tasks/:id/${a}`,
        payload: VersionSchema.parse({ version }),
        auth,
      });
      await problem(action(second.id, 'complete', 0), 409, 'TASK_BLOCKED');
      await problem(
        {
          method: 'PUT',
          url: `/api/tasks/${first.id}`,
          route: '/api/tasks/:id',
          payload: {
            ...TaskInputSchema.parse({ title: 'Measure', dependsOn: [second.id] }),
            version: 0,
          },
          auth,
        },
        422,
        'TASK_CYCLE',
      );
      const put = {
        method: 'PUT' as const,
        url: `/api/tasks/${first.id}`,
        route: '/api/tasks/:id',
        payload: {
          ...TaskInputSchema.parse({ title: 'Measure site', dueOn: '2000-01-01' }),
          version: 0,
        },
        auth,
      };
      await ok(put, 200, TaskSchema);
      await problem(put, 409, 'CONFLICT');
      const overdue = await ok(
        { url: '/api/tasks?due=overdue', route: '/api/tasks', auth },
        200,
        TaskSchema.array(),
      );
      expect(overdue.map((x) => x.id)).toContain(first.id);
      await problem(
        { url: '/api/tasks?due=someday', route: '/api/tasks', auth },
        400,
        'VALIDATION_FAILED',
      );
      await ok(action(first.id, 'complete', 1), 200, TaskSchema);
      await problem(action(first.id, 'complete', 2), 409, 'ILLEGAL_TRANSITION');
      await ok(action(first.id, 'reopen', 2), 200, TaskSchema);
      const del = (id: string, version: number) => ({
        method: 'DELETE' as const,
        url: `/api/tasks/${id}?version=${String(version)}`,
        route: '/api/tasks/:id',
        auth,
      });
      await problem(del(first.id, 3), 409, 'TASK_HAS_DEPENDENTS');
      await noContent(del(second.id, 0));
      await noContent(del(first.id, 3));
      await problem(del(first.id, 3), 404, 'NOT_FOUND');
    });
  });

  describe('sales contract v1.1: work orders', () => {
    it('work order create, get, update, issue, complete, cancel and PDF', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'WO Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-W1', customerId: customer.id, title: 'Work orders' },
      });
      const create = (payload: unknown) => ({
        method: 'POST' as const,
        url: `/api/jobs/${job.id}/work-orders`,
        route: '/api/jobs/:id/work-orders',
        payload,
        auth,
      });
      const wo = await ok(
        create(WorkOrderInputSchema.parse({ kind: 'measure', scheduledFor: '2026-12-15' })),
        201,
        WorkOrderSchema,
      );
      await problem(
        create({ kind: 'measure', jobItemIds: [customer.id] }),
        400,
        'VALIDATION_FAILED',
      );
      await problem(
        { ...create({ kind: 'measure' }), url: `/api/jobs/${customer.id}/work-orders` },
        404,
        'NOT_FOUND',
      );
      const one = { url: `/api/work-orders/${wo.id}`, route: '/api/work-orders/:id', auth };
      await ok(one, 200, WorkOrderSchema);
      await problem({ ...one, url: `/api/work-orders/${customer.id}` }, 404, 'NOT_FOUND');
      const put = {
        ...one,
        method: 'PUT' as const,
        payload: {
          ...WorkOrderInputSchema.parse({ kind: 'measure', notes: 'Gate code' }),
          version: 0,
        },
      };
      await ok(put, 200, WorkOrderSchema);
      await problem(put, 409, 'CONFLICT');
      const action = (a: string, version: number, id = wo.id) => ({
        method: 'POST' as const,
        url: `/api/work-orders/${id}/${a}`,
        route: `/api/work-orders/:id/${a}`,
        payload: VersionSchema.parse({ version }),
        auth,
      });
      await problem(action('complete', 1), 409, 'ILLEGAL_TRANSITION');
      await problem(action('issue', 0), 409, 'CONFLICT');
      await ok(action('issue', 1), 200, WorkOrderSchema);
      await problem({ ...put, payload: { ...put.payload, version: 2 } }, 409, 'WO_LOCKED');
      await ok(action('complete', 2), 200, WorkOrderSchema);
      const other = await ok(create({ kind: 'service' }), 201, WorkOrderSchema);
      await ok(action('cancel', 0, other.id), 200, WorkOrderSchema);
      const pdf = await call({
        url: `/api/work-orders/${wo.id}/pdf`,
        route: '/api/work-orders/:id/pdf',
        auth,
      });
      expect([pdf.statusCode, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
      const detail = await ok(
        { url: `/api/jobs/${job.id}`, route: '/api/jobs/:id', auth },
        200,
        JobDetailSchema,
      );
      expect(detail.status.auto).toBe('MEASURED');
    });
  });

  describe('scheduling contract v1.1', () => {
    // A well-formed id that names nothing.
    const noId = '01900000-0000-7000-8000-000000000000';
    it('crew members, blocked time and scheduling settings', async () => {
      const crewPost = (payload: unknown) => ({
        method: 'POST' as const,
        url: '/api/crew-members',
        payload,
        auth,
      });
      const ana = await ok(
        crewPost(CrewMemberInputSchema.parse({ name: 'Contract Ana', color: '#1c7ed6' })),
        201,
        CrewMemberSchema,
      );
      await problem(crewPost({ name: 'Contract Ana', color: '#1c7ed6' }), 400, 'VALIDATION_FAILED');
      await ok({ url: '/api/crew-members', auth }, 200, z.array(CrewMemberSchema));
      const crewPut = (id: string, version: number) => ({
        method: 'PUT' as const,
        url: `/api/crew-members/${id}`,
        route: '/api/crew-members/:id',
        payload: CrewMemberUpdateSchema.parse({ name: 'Contract Ana', color: '#2f9e44', version }),
        auth,
      });
      await ok(crewPut(ana.id, 0), 200, CrewMemberSchema);
      await problem(crewPut(ana.id, 0), 409, 'CONFLICT');
      await problem(crewPut(noId, 0), 404, 'NOT_FOUND');

      const block = BlockedTimeInputSchema.parse({
        crewMemberId: ana.id,
        startsAt: '2027-02-01T15:00:00.000Z',
        endsAt: '2027-02-01T17:00:00.000Z',
      });
      const b = await ok(
        { method: 'POST', url: '/api/blocked-time', payload: block, auth },
        201,
        BlockedTimeSchema,
      );
      await problem(
        {
          method: 'POST',
          url: '/api/blocked-time',
          payload: { ...block, crewMemberId: noId },
          auth,
        },
        400,
        'VALIDATION_FAILED',
      );
      await ok(
        { url: '/api/blocked-time?from=2027-02-01&to=2027-02-08', auth },
        200,
        z.array(BlockedTimeSchema),
      );
      await problem(
        { url: '/api/blocked-time?from=2027-02-01&to=2027-02-01', auth },
        400,
        'VALIDATION_FAILED',
      );
      const blockPut = (id: string, version: number) => ({
        method: 'PUT' as const,
        url: `/api/blocked-time/${id}`,
        route: '/api/blocked-time/:id',
        payload: BlockedTimeUpdateSchema.parse({ ...block, reason: 'Course', version }),
        auth,
      });
      await ok(blockPut(b.id, 0), 200, BlockedTimeSchema);
      await problem(blockPut(b.id, 0), 409, 'CONFLICT');
      await problem(blockPut(noId, 0), 404, 'NOT_FOUND');
      const blockDel = (id: string) => ({
        method: 'DELETE' as const,
        url: `/api/blocked-time/${id}`,
        route: '/api/blocked-time/:id',
        auth,
      });
      await noContent(blockDel(b.id));
      await problem(blockDel(b.id), 404, 'NOT_FOUND');

      const settings = { url: '/api/settings/scheduling', auth };
      expect(await ok(settings, 200, SchedulingSettingsSchema)).toEqual(SCHEDULING_DEFAULTS);
      await ok(
        {
          ...settings,
          method: 'PUT',
          payload: SchedulingSettingsSchema.parse(SCHEDULING_DEFAULTS),
        },
        200,
        SchedulingSettingsSchema,
      );
      await problem(
        { ...settings, method: 'PUT', payload: { ...SCHEDULING_DEFAULTS, dayEndHour: 0 } },
        400,
        'VALIDATION_FAILED',
      );
    });

    it('visits', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Visit Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-VC1', customerId: customer.id, title: 'Visits' },
      });
      const wo = await db.prisma.workOrder.create({
        data: { jobId: job.id, number: 'WO-VC1', kind: 'measure', status: 'ISSUED' },
      });
      const done = await db.prisma.workOrder.create({
        data: { jobId: job.id, number: 'WO-VC2', kind: 'measure', status: 'COMPLETED' },
      });
      const unscheduled = { url: '/api/unscheduled-work-orders', auth };
      expect(
        (await ok(unscheduled, 200, z.array(UnscheduledWorkOrderSchema))).map((w) => w.id),
      ).toContain(wo.id);
      const body = VisitCreateSchema.parse({
        startsAt: '2027-02-02T16:00:00.000Z',
        endsAt: '2027-02-02T17:00:00.000Z',
      });
      const create = (id: string, payload: unknown = body) => ({
        method: 'POST' as const,
        url: `/api/work-orders/${id}/visits`,
        route: '/api/work-orders/:id/visits',
        payload,
        auth,
      });
      const v = await ok(create(wo.id), 201, VisitSchema);
      await problem(create(noId), 404, 'NOT_FOUND');
      await problem(create(done.id), 422, 'WO_NOT_SCHEDULABLE');
      await problem(create(wo.id, { ...body, crewMemberIds: [noId] }), 400, 'VALIDATION_FAILED');
      const one = (id: string) => ({ url: `/api/visits/${id}`, route: '/api/visits/:id', auth });
      await ok(one(v.id), 200, VisitSchema);
      await problem(one(noId), 404, 'NOT_FOUND');
      const ofWo = (id: string) => ({
        url: `/api/work-orders/${id}/visits`,
        route: '/api/work-orders/:id/visits',
        auth,
      });
      await ok(ofWo(wo.id), 200, z.array(VisitSchema));
      await problem(ofWo(noId), 404, 'NOT_FOUND');
      await ok(
        { url: '/api/visits?from=2027-02-01&to=2027-02-08', auth },
        200,
        z.array(VisitSchema),
      );
      await problem(
        { url: '/api/visits?from=2027-02-01&to=2027-03-16', auth },
        400,
        'VALIDATION_FAILED',
      );
      const put = (version: number) => ({
        ...one(v.id),
        method: 'PUT' as const,
        payload: VisitUpdateSchema.parse({ ...body, notes: 'Side gate', version }),
      });
      await ok(put(0), 200, VisitSchema);
      await problem(put(0), 409, 'CONFLICT');
      const cancel = (version: number) => ({
        method: 'POST' as const,
        url: `/api/visits/${v.id}/cancel`,
        route: '/api/visits/:id/cancel',
        payload: VersionSchema.parse({ version }),
        auth,
      });
      await ok(cancel(1), 200, VisitSchema);
      await problem(cancel(2), 409, 'ILLEGAL_TRANSITION');
      await problem(put(2), 409, 'ILLEGAL_TRANSITION');
    });

    it('appointments', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Appointment Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-AC1', customerId: customer.id, title: 'Appointments' },
      });
      const wo = await db.prisma.workOrder.create({
        data: { jobId: job.id, number: 'WO-AC1', kind: 'install', status: 'ISSUED' },
      });
      const v = await ok(
        {
          method: 'POST',
          url: `/api/work-orders/${wo.id}/visits`,
          route: '/api/work-orders/:id/visits',
          payload: VisitCreateSchema.parse({
            startsAt: '2027-03-02T16:00:00.000Z',
            endsAt: '2027-03-02T20:00:00.000Z',
          }),
          auth,
        },
        201,
        VisitSchema,
      );
      const link = (id: string) => ({
        method: 'POST' as const,
        url: `/api/visits/${id}/appointment-link`,
        route: '/api/visits/:id/appointment-link',
        payload: {},
        auth,
      });
      const { url } = await ok(link(v.id), 201, AppointmentLinkSchema);
      await problem(link(noId), 404, 'NOT_FOUND');
      const token = url.split('/a/')[1] ?? '';
      const page = (tok: string) => ({
        url: `/api/appointments/${tok}`,
        route: '/api/appointments/:token',
      });
      await ok(page(token), 200, PortalAppointmentSchema);
      await problem(page('nope'), 404, 'NOT_FOUND');
      const confirm = (startsAt: string) => ({
        method: 'POST' as const,
        url: `/api/appointments/${token}/confirm`,
        route: '/api/appointments/:token/confirm',
        payload: AppointmentConfirmSchema.parse({ startsAt }),
      });
      await problem(confirm('2027-03-02T17:00:00.000Z'), 409, 'APPOINTMENT_CHANGED');
      await ok(confirm(v.startsAt), 200, PortalAppointmentSchema);
      const change = {
        method: 'POST' as const,
        url: `/api/appointments/${token}/request-change`,
        route: '/api/appointments/:token/request-change',
        payload: AppointmentChangeSchema.parse({ message: 'Mornings only' }),
      };
      await ok(change, 200, PortalAppointmentSchema);
      await problem({ ...change, payload: { message: ' ' } }, 400, 'VALIDATION_FAILED');
      const current = await ok(
        { url: `/api/visits/${v.id}`, route: '/api/visits/:id', auth },
        200,
        VisitSchema,
      );
      await ok(
        {
          method: 'POST',
          url: `/api/visits/${v.id}/cancel`,
          route: '/api/visits/:id/cancel',
          payload: { version: current.version },
          auth,
        },
        200,
        VisitSchema,
      );
      await problem(link(v.id), 409, 'ILLEGAL_TRANSITION');
      await problem(confirm(v.startsAt), 409, 'ILLEGAL_TRANSITION');
      await problem(change, 409, 'ILLEGAL_TRANSITION');
    });

    it('calendar feed and run sheet', async () => {
      const feed = { url: '/api/calendar-feed', auth };
      await ok(feed, 200, CalendarFeedSchema);
      const created = await ok(
        { ...feed, method: 'POST', payload: {} },
        201,
        CalendarFeedCreatedSchema,
      );
      const ics = (tok: string) => ({ url: `/api/calendar/${tok}`, route: '/api/calendar/:token' });
      const path = new URL(created.url).pathname;
      const res = await call(ics(path.split('/').at(-1) ?? ''));
      expect([res.statusCode, res.headers['content-type']]).toEqual([
        200,
        'text/calendar; charset=utf-8',
      ]);
      await noContent({ ...feed, method: 'DELETE' });
      await problem(ics(path.split('/').at(-1) ?? ''), 404, 'NOT_FOUND');
      const sheet = await call({
        url: '/api/run-sheet?date=2027-02-02',
        route: '/api/run-sheet',
        auth,
      });
      expect([sheet.statusCode, sheet.headers['content-type']]).toEqual([200, 'application/pdf']);
      await problem({ url: '/api/run-sheet?date=tomorrow', auth }, 400, 'VALIDATION_FAILED');
    });
  });

  describe('field contract v1', () => {
    const noFieldId = '01900000-0000-7000-8000-000000000000';
    const fieldCtx = {} as { crewId: string; device: Auth; visitId: string };
    it('pairing a crew phone and who am I', async () => {
      const crew = await ok(
        {
          method: 'POST',
          url: '/api/crew-members',
          payload: CrewMemberInputSchema.parse({ name: 'Field Fay', color: '#1c7ed6' }),
          auth,
        },
        201,
        CrewMemberSchema,
      );
      const devices = createDeviceService({ prisma: db.prisma, clock: () => new Date() });
      const { url } = await devices.pairingLink(crew.id, 'http://localhost');
      const pair = (token: string) => ({
        method: 'POST' as const,
        url: '/api/field/pair',
        payload: { token },
      });
      const paired = await call(pair(url.split('#')[1] ?? ''));
      expect(PairedSchema.parse(paired.json())).toEqual({ crewMemberName: 'Field Fay' });
      await problem(pair(url.split('#')[1] ?? ''), 404, 'NOT_FOUND');
      await problem(pair(''), 400, 'VALIDATION_FAILED');
      const device = authOf(paired);
      expect((await ok({ url: '/api/field/me', auth: device }, 200, FieldMeSchema)).kind).toBe(
        'crew',
      );
      expect((await ok({ url: '/api/field/me', auth }, 200, FieldMeSchema)).kind).toBe('owner');
      await problem({ url: '/api/field/me' }, 401, 'UNAUTHENTICATED');
      fieldCtx.crewId = crew.id;
      fieldCtx.device = device;
    });

    it('field visits and the visit bundle', async () => {
      const { crewId, device } = fieldCtx;
      const customer = await db.prisma.customer.create({
        data: { name: 'Field Contract', type: 'residential' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-FC1', customerId: customer.id, title: 'Field' },
      });
      const wo = await db.prisma.workOrder.create({
        data: { jobId: job.id, number: 'WO-FC1', kind: 'install', status: 'ISSUED' },
      });
      const startsAt = new Date(Date.now() + 3_600_000);
      const v = await ok(
        {
          method: 'POST',
          url: `/api/work-orders/${wo.id}/visits`,
          route: '/api/work-orders/:id/visits',
          payload: VisitCreateSchema.parse({
            startsAt: startsAt.toISOString(),
            endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
            crewMemberIds: [crewId],
          }),
          auth,
        },
        201,
        VisitSchema,
      );
      const tz = (await db.prisma.companyProfile.findFirst())?.timezone ?? 'America/Edmonton';
      const date = zonedParts(startsAt, tz).date;
      const day = (d: string, a: Auth | undefined) => ({
        url: `/api/field/visits?date=${d}`,
        route: '/api/field/visits',
        auth: a,
      });
      expect((await ok(day(date, device), 200, z.array(VisitSchema))).map((x) => x.id)).toEqual([
        v.id,
      ]);
      await ok(day(date, auth), 200, z.array(VisitSchema));
      await problem(day('2020-01-01', device), 404, 'NOT_FOUND');
      await problem(day('tomorrow', device), 400, 'VALIDATION_FAILED');
      const bundle = (id: string) => ({
        url: `/api/field/visits/${id}`,
        route: '/api/field/visits/:id',
        auth: device,
      });
      expect((await ok(bundle(v.id), 200, FieldVisitSchema)).tasks).toHaveLength(1);
      await problem(bundle(noFieldId), 404, 'NOT_FOUND');
      fieldCtx.visitId = v.id;
    });

    it('field writes, each with an Idempotency-Key', async () => {
      const { device, visitId } = fieldCtx;
      const keyed = (c: Call, key: string = randomUUID()): Call => ({
        ...c,
        headers: { ...c.headers, 'idempotency-key': key },
        auth: device,
      });
      const now = new Date().toISOString();
      const note = (body: string) => ({
        method: 'POST' as const,
        url: `/api/field/visits/${visitId}/notes`,
        route: '/api/field/visits/:id/notes',
        payload: FieldNoteSchema.parse({ body }),
        auth: device,
      });
      const key = randomUUID();
      await ok(keyed(note('Arrived'), key), 201, DiaryEntrySchema);
      await problem(keyed(note('Other'), key), 422, 'IDEMPOTENCY_KEY_REUSED');
      await problem(note('No key'), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      await problem(
        keyed({ ...note('x'), url: `/api/field/visits/${noFieldId}/notes` }),
        404,
        'NOT_FOUND',
      );
      await problem(
        keyed({
          method: 'POST',
          url: `/api/field/visits/${visitId}/photos`,
          route: '/api/field/visits/:id/photos',
          payload: Buffer.from(
            '--b\r\nContent-Disposition: form-data; name="file"; filename="x"\r\n\r\n<svg/>\r\n--b--\r\n',
          ),
          headers: { 'content-type': 'multipart/form-data; boundary=b' },
        }),
        400,
        'VALIDATION_FAILED',
      );
      const logId = randomUUID();
      const clockIn = (id: string) => ({
        method: 'POST' as const,
        url: `/api/field/visits/${visitId}/clock-in`,
        route: '/api/field/visits/:id/clock-in',
        payload: ClockInSchema.parse({ id, at: now }),
      });
      await ok(keyed(clockIn(logId)), 201, TimeLogSchema);
      await problem(keyed(clockIn(randomUUID())), 409, 'ALREADY_CLOCKED_IN');
      const clockOut = (at: string) => ({
        method: 'POST' as const,
        url: `/api/field/time-logs/${logId}/clock-out`,
        route: '/api/field/time-logs/:id/clock-out',
        payload: ClockOutSchema.parse({ at }),
      });
      await problem(keyed(clockOut(now)), 400, 'VALIDATION_FAILED');
      const out = new Date(Date.parse(now) + 1000).toISOString();
      await ok(keyed(clockOut(out)), 200, TimeLogSchema);
      const [task] = await db.prisma.visitTask.findMany({ where: { visitId } });
      const outcome = (payload: unknown) => ({
        method: 'PUT' as const,
        url: `/api/field/visit-tasks/${task?.id ?? noFieldId}/outcome`,
        route: '/api/field/visit-tasks/:id/outcome',
        payload,
      });
      await problem(keyed(outcome({ outcome: 'partial' })), 400, 'VALIDATION_FAILED');
      const done = {
        method: 'POST' as const,
        url: `/api/field/visits/${visitId}/done`,
        route: '/api/field/visits/:id/done',
        payload: VisitDoneSchema.parse({ at: out }),
      };
      await problem(keyed(done), 422, 'VISIT_TASKS_PENDING');
      await ok(
        keyed(outcome(VisitTaskOutcomeSchema.parse({ outcome: 'complete' }))),
        200,
        VisitTaskSchema,
      );
      expect((await ok(keyed(done), 200, VisitSchema)).status).toBe('DONE');
      await problem(
        keyed(outcome(VisitTaskOutcomeSchema.parse({ outcome: 'complete' }))),
        409,
        'ILLEGAL_TRANSITION',
      );
      await problem(
        keyed({
          method: 'PUT',
          url: `/api/field/designs/${noFieldId}/measures`,
          route: '/api/field/designs/:id/measures',
          payload: FieldMeasuresWriteSchema.parse({
            version: 0,
            measures: [{ path: 'opening.widthTop', valueTicks: 1, accuracy: 'accurate' }],
          }),
        }),
        404,
        'NOT_FOUND',
      );
    });

    it('owner: devices, field settings, time logs and the visit report', async () => {
      const { crewId, device, visitId } = fieldCtx;
      const settings = { url: '/api/settings/field', auth };
      expect(await ok(settings, 200, FieldSettingsSchema)).toEqual(FIELD_DEFAULTS);
      await ok(
        { ...settings, method: 'PUT', payload: FieldSettingsSchema.parse(FIELD_DEFAULTS) },
        200,
        FieldSettingsSchema,
      );
      await problem(
        { ...settings, method: 'PUT', payload: { stampLocation: 1 } },
        400,
        'VALIDATION_FAILED',
      );
      const devicesOf = (id: string) => ({
        url: `/api/crew-members/${id}/devices`,
        route: '/api/crew-members/:id/devices',
        auth,
      });
      await ok({ ...devicesOf(crewId), method: 'POST', payload: {} }, 201, PairingLinkSchema);
      await problem({ ...devicesOf(noFieldId), method: 'POST', payload: {} }, 404, 'NOT_FOUND');
      const [paired] = await ok(devicesOf(crewId), 200, z.array(FieldDeviceSchema));
      await problem(devicesOf(noFieldId), 404, 'NOT_FOUND');
      const report = (id: string) => ({
        url: `/api/visits/${id}/field`,
        route: '/api/visits/:id/field',
        auth,
      });
      expect((await ok(report(visitId), 200, VisitFieldReportSchema)).signOff).toBeNull();
      await problem(report(noFieldId), 404, 'NOT_FOUND');
      const v = await ok(
        { url: `/api/visits/${visitId}`, route: '/api/visits/:id', auth },
        200,
        VisitSchema,
      );
      const logsOf = (id: string) => ({
        url: `/api/jobs/${id}/time-logs`,
        route: '/api/jobs/:id/time-logs',
        auth,
      });
      const [log] = await ok(logsOf(v.jobId), 200, z.array(TimeLogSchema));
      await problem(logsOf(noFieldId), 404, 'NOT_FOUND');
      const edit = (id: string, payload: unknown) => ({
        method: 'PUT' as const,
        url: `/api/time-logs/${id}`,
        route: '/api/time-logs/:id',
        payload,
        auth,
      });
      const body = TimeLogEditSchema.parse({
        version: log?.version ?? 0,
        clockIn: log?.clockIn ?? '',
        clockOut: log?.clockOut ?? null,
      });
      expect((await ok(edit(log?.id ?? noFieldId, body), 200, TimeLogSchema)).source).toBe(
        'office',
      );
      await problem(edit(log?.id ?? noFieldId, body), 409, 'CONFLICT');
      await problem(edit(noFieldId, body), 404, 'NOT_FOUND');
      await problem(
        edit(log?.id ?? noFieldId, { ...body, clockIn: body.clockOut, clockOut: body.clockIn }),
        400,
        'VALIDATION_FAILED',
      );
      const del = (id: string) => ({
        method: 'DELETE' as const,
        url: `/api/field-devices/${id}`,
        route: '/api/field-devices/:id',
        auth,
      });
      await noContent(del(paired?.id ?? noFieldId));
      await problem(del(noFieldId), 404, 'NOT_FOUND');
      await problem({ url: '/api/field/me', auth: device }, 401, 'UNAUTHENTICATED');
    });
  });

  describe('comms contract v1', () => {
    const noCommsId = '01900000-0000-7000-8000-000000000000';
    it('job messages, drafts, On my way and the Twilio webhook', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Comms Co', type: 'commercial', email: 'comms@example.com' },
      });
      const job = await db.prisma.job.create({
        data: { number: 'J-COMMS', customerId: customer.id, title: 'Mirror' },
      });
      const msgs = { url: `/api/jobs/${job.id}/messages`, route: '/api/jobs/:id/messages', auth };
      const post = (payload: unknown, url = msgs.url) => ({
        ...msgs,
        url,
        method: 'POST' as const,
        payload,
      });
      const m = await ok(
        post(MessageCreateSchema.parse({ channel: 'email', subject: 'Hello', body: 'Hi there' })),
        201,
        MessageSchema,
      );
      expect(m.status).toBe('queued');
      expect(await ok(msgs, 200, z.array(MessageSchema))).toEqual([m]);
      await problem({ ...msgs, url: `/api/jobs/${noCommsId}/messages` }, 404, 'NOT_FOUND');
      await problem(post({ channel: 'email', subject: null, body: 'x' }), 400, 'VALIDATION_FAILED');
      await problem(post({ channel: 'sms', subject: null, body: 'x' }), 422, 'SMS_NOT_CONFIGURED');
      const drafts = {
        method: 'POST' as const,
        url: `/api/jobs/${job.id}/message-drafts`,
        route: '/api/jobs/:id/message-drafts',
        payload: DraftRequestSchema.parse({ channel: 'email', intent: 'thanks' }),
        auth,
      };
      await problem(drafts, 404, 'NOT_FOUND'); // no LLM configured

      const wo = await db.prisma.workOrder.create({
        data: { jobId: job.id, number: 'WO-COMMS', kind: 'install', status: 'ISSUED' },
      });
      const visit = await db.prisma.visit.create({
        data: {
          workOrderId: wo.id,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 3_600_000),
        },
      });
      const omw = (id: string) => ({
        method: 'POST' as const,
        url: `/api/visits/${id}/on-my-way`,
        route: '/api/visits/:id/on-my-way',
        payload: OnMyWaySchema.parse({}),
        auth,
      });
      await problem(omw(visit.id), 422, 'NO_PHONE');
      await db.prisma.customer.update({
        where: { id: customer.id },
        data: { phoneE164: '+15550100001' },
      });
      expect((await ok(omw(visit.id), 200, OnMyWayResultSchema)).sent).toBe(false);
      await problem(omw(noCommsId), 404, 'NOT_FOUND');

      // No Twilio configured: nothing is trusted.
      await problem(
        {
          method: 'POST',
          url: '/api/webhooks/twilio/sms',
          payload: 'From=%2B15550100001&Body=Hi',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-twilio-signature': 'x',
          },
        },
        403,
        'FORBIDDEN',
      );
    });

    it('message templates, reminders and integrations settings', async () => {
      const list = await ok(
        { url: '/api/settings/message-templates', auth },
        200,
        z.array(MessageTemplateSchema),
      );
      expect(
        list.find((x) => x.channel === 'email' && x.key === 'invoice.reminder')?.isDefault,
      ).toBe(true);
      const tpl = (channel: string, key: string, payload?: unknown) => ({
        method: payload === undefined ? ('DELETE' as const) : ('PUT' as const),
        url: `/api/settings/message-templates/${channel}/${key}`,
        route: '/api/settings/message-templates/:channel/:key',
        ...(payload === undefined ? {} : { payload }),
        auth,
      });
      const body = MessageTemplateUpdateSchema.parse({
        subject: 'Overdue: {{number}}',
        body: 'Hi {{customer}}, {{balance}} is due. {{link}}',
      });
      expect(await ok(tpl('email', 'invoice.reminder', body), 200, MessageTemplateSchema)).toEqual({
        channel: 'email',
        key: 'invoice.reminder',
        ...body,
        isDefault: false,
      });
      await problem(
        tpl('email', 'invoice.reminder', { ...body, body: '{{secret}}' }),
        400,
        'VALIDATION_FAILED',
      );
      await problem(tpl('fax', 'invoice.reminder', body), 404, 'NOT_FOUND');
      await noContent(tpl('email', 'invoice.reminder'));
      await problem(tpl('email', 'nope'), 404, 'NOT_FOUND');

      const reminders = { url: '/api/settings/reminders', auth };
      expect(await ok(reminders, 200, RemindersSettingsSchema)).toEqual(REMINDERS_DEFAULTS);
      await ok(
        { ...reminders, method: 'PUT', payload: REMINDERS_DEFAULTS },
        200,
        RemindersSettingsSchema,
      );
      await problem(
        { ...reminders, method: 'PUT', payload: { ...REMINDERS_DEFAULTS, quietStartHour: 24 } },
        400,
        'VALIDATION_FAILED',
      );
      expect(
        await ok({ url: '/api/settings/integrations', auth }, 200, IntegrationsSchema),
      ).toEqual({
        mail: 'log',
        stripe: null,
        sms: false,
        llm: false,
      });
      expect(
        await ok(
          {
            method: 'POST',
            url: '/api/settings/integrations/test-email',
            payload: TestEmailSchema.parse({ to: 'owner@example.com' }),
            auth,
          },
          200,
          TestEmailResultSchema,
        ),
      ).toEqual({ ok: false, error: expect.stringMatching(/^Sending is off/) as string });
    });
  });

  describe('billing contract v1: invoices', () => {
    const noBillId = '01900000-0000-7000-8000-0000000000b1';
    const billCtx = {} as { invoiceId: string; token: string };
    it('drafts, issue, credit notes, links, pdf and settings', async () => {
      const customer = await db.prisma.customer.create({
        data: { name: 'Billing Contract', type: 'residential' },
      });
      const job = await ok(
        {
          method: 'POST',
          url: '/api/jobs',
          payload: { customerId: customer.id, title: 'Bill' },
          auth,
        },
        201,
        JobSchema,
      );
      const jobInvoices = (id: string, payload?: unknown) => ({
        ...(payload === undefined ? {} : { method: 'POST' as const, payload }),
        url: `/api/jobs/${id}/invoices`,
        route: '/api/jobs/:id/invoices',
        auth,
      });
      await problem(
        jobInvoices(job.id, InvoiceCreateSchema.parse({ kind: 'deposit', percentBp: 5000 })),
        422,
        'NO_ACCEPTED_QUOTE',
      );
      await problem(
        jobInvoices(noBillId, InvoiceCreateSchema.parse({ kind: 'final' })),
        404,
        'NOT_FOUND',
      );
      const draft = await ok(
        jobInvoices(job.id, InvoiceCreateSchema.parse({ kind: 'final' })),
        201,
        InvoiceSchema,
      );
      expect(await ok(jobInvoices(job.id), 200, z.array(InvoiceSchema))).toHaveLength(1);
      await problem(jobInvoices(noBillId), 404, 'NOT_FOUND');
      const one = (id: string) => ({
        url: `/api/invoices/${id}`,
        route: '/api/invoices/:id',
        auth,
      });
      await ok(one(draft.id), 200, InvoiceSchema);
      await problem(one(noBillId), 404, 'NOT_FOUND');
      const issueOf = (id: string, version: number) => ({
        method: 'POST' as const,
        url: `/api/invoices/${id}/issue`,
        route: '/api/invoices/:id/issue',
        payload: IssueSchema.parse({ version }),
        auth,
      });
      await problem(issueOf(draft.id, draft.version), 422, 'EMPTY_INVOICE');
      const [gst] = await ok({ url: '/api/settings/tax-codes', auth }, 200, z.array(TaxCodeSchema));
      const update = (version: number, cents: string) =>
        InvoiceUpdateSchema.parse({
          version,
          dueOn: null,
          presentation: draft.presentation,
          terms: '',
          notes: '',
          lines: [
            { description: 'Glass', qty: 1, unitPrice: { cents }, taxCodeIds: gst ? [gst.id] : [] },
          ],
        });
      const put = (id: string, payload: unknown) => ({
        ...one(id),
        method: 'PUT' as const,
        payload,
      });
      const edited = await ok(put(draft.id, update(draft.version, '10000')), 200, InvoiceSchema);
      await problem(put(draft.id, update(draft.version, '10000')), 409, 'CONFLICT');
      await problem(put(noBillId, update(0, '10000')), 404, 'NOT_FOUND');
      await problem(put(draft.id, { version: edited.version }), 400, 'VALIDATION_FAILED');
      const issued = await ok(issueOf(draft.id, edited.version), 200, IssueResultSchema);
      billCtx.invoiceId = draft.id;
      billCtx.token = issued.portalUrl.split('/i/')[1] ?? '';
      await problem(put(draft.id, update(issued.invoice.version, '1')), 409, 'INVOICE_ISSUED');
      await problem(issueOf(noBillId, 0), 404, 'NOT_FOUND');
      const list = await ok(
        {
          url: `/api/invoices?status=OPEN&customerId=${customer.id}`,
          route: '/api/invoices',
          auth,
        },
        200,
        z.array(InvoiceSchema),
      );
      expect(list.map((i) => i.id)).toEqual([draft.id]);
      await problem(
        { url: '/api/invoices?overdue=maybe', route: '/api/invoices', auth },
        400,
        'VALIDATION_FAILED',
      );
      const credit = (id: string, payload: unknown) => ({
        method: 'POST' as const,
        url: `/api/invoices/${id}/credit-notes`,
        route: '/api/invoices/:id/credit-notes',
        payload,
        auth,
      });
      const cn = await ok(
        credit(draft.id, CreditNoteCreateSchema.parse({ mode: 'full' })),
        201,
        InvoiceSchema,
      );
      await problem(credit(noBillId, { mode: 'full' }), 404, 'NOT_FOUND');
      await problem(credit(draft.id, { mode: 'lines', lines: [] }), 400, 'VALIDATION_FAILED');
      const del = (id: string, version: number) => ({
        method: 'DELETE' as const,
        url: `/api/invoices/${id}?version=${String(version)}`,
        route: '/api/invoices/:id',
        auth,
      });
      await problem(del(draft.id, issued.invoice.version), 409, 'INVOICE_ISSUED');
      await problem(del(cn.id, cn.version + 1), 409, 'CONFLICT');
      await problem(del(noBillId, 0), 404, 'NOT_FOUND');
      const unissued = await ok(credit(draft.id, { mode: 'full' }), 201, InvoiceSchema);
      const link = (id: string) => ({
        method: 'POST' as const,
        url: `/api/invoices/${id}/link`,
        route: '/api/invoices/:id/link',
        payload: {},
        auth,
      });
      await problem(link(unissued.id), 422, 'NOT_ISSUED');
      await problem(link(noBillId), 404, 'NOT_FOUND');
      await ok(link(draft.id), 201, PortalLinkSchema);
      await noContent(del(unissued.id, unissued.version));
      await ok(issueOf(cn.id, cn.version), 200, IssueResultSchema);
      await problem(credit(draft.id, { mode: 'full' }), 422, 'CREDIT_EXCEEDS_INVOICE');
      const pdf = await call({
        url: `/api/invoices/${draft.id}/pdf`,
        route: '/api/invoices/:id/pdf',
        auth,
      });
      expect([pdf.statusCode, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
      await problem(
        { url: `/api/invoices/${noBillId}/pdf`, route: '/api/invoices/:id/pdf', auth },
        404,
        'NOT_FOUND',
      );
      const settings = { url: '/api/settings/billing', auth };
      expect(await ok(settings, 200, BillingSettingsSchema)).toEqual(BILLING_DEFAULTS);
      await ok(
        { ...settings, method: 'PUT', payload: BillingSettingsSchema.parse(BILLING_DEFAULTS) },
        200,
        BillingSettingsSchema,
      );
      await problem(
        { ...settings, method: 'PUT', payload: { ...BILLING_DEFAULTS, depositBp: -1 } },
        400,
        'VALIDATION_FAILED',
      );
    });

    it('the customer invoice page, its pdf and receipts', async () => {
      const { token, invoiceId } = billCtx;
      const view = (tok: string) => ({
        url: `/api/customer-invoices/${tok}`,
        route: '/api/customer-invoices/:token',
      });
      expect((await ok(view(token), 200, PortalInvoiceSchema)).status).toBe('CREDITED');
      await problem(view('nope'), 404, 'NOT_FOUND');
      const pdf = (tok: string) => ({
        url: `/api/customer-invoices/${tok}/pdf`,
        route: '/api/customer-invoices/:token/pdf',
      });
      const res = await call(pdf(token));
      expect([res.statusCode, res.headers['content-type']]).toEqual([200, 'application/pdf']);
      await problem(pdf('nope'), 404, 'NOT_FOUND');
      const p = await db.prisma.payment.create({
        data: {
          invoiceId,
          provider: 'manual',
          method: 'cash',
          amountCents: 1n,
          receivedAt: new Date(),
          receivedOn: new Date(),
        },
      });
      const receipt = (id: string) => ({
        url: `/api/customer-invoices/${token}/receipts/${id}/pdf`,
        route: '/api/customer-invoices/:token/receipts/:paymentId/pdf',
      });
      expect((await call(receipt(p.id))).statusCode).toBe(200);
      await problem(receipt(noBillId), 404, 'NOT_FOUND');
    });

    it('payments, refunds, receipts, card payments and the Stripe webhook', async () => {
      const { token, invoiceId } = billCtx;
      const list = (id: string) => ({
        url: `/api/invoices/${id}/payments`,
        route: '/api/invoices/:id/payments',
        auth,
      });
      const [p] = await ok(list(invoiceId), 200, z.array(PaymentSchema));
      await problem(list(noBillId), 404, 'NOT_FOUND');
      const manual = (id: string, key?: string) => ({
        ...list(id),
        method: 'POST' as const,
        payload: ManualPaymentSchema.parse({
          method: 'cash',
          amount: { cents: '100' },
          receivedOn: '2026-01-01',
        }),
        ...(key === undefined ? {} : { headers: { 'idempotency-key': key } }),
      });
      await problem(manual(invoiceId), 400, 'IDEMPOTENCY_KEY_REQUIRED');
      await problem(manual(noBillId, randomUUID()), 404, 'NOT_FOUND');
      const job = await ok(
        {
          method: 'POST',
          url: '/api/jobs',
          payload: {
            customerId: (await db.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } }))
              .customerId,
            title: 'Bill 2',
          },
          auth,
        },
        201,
        JobSchema,
      );
      const open = await ok(
        {
          method: 'POST',
          url: `/api/jobs/${job.id}/invoices`,
          route: '/api/jobs/:id/invoices',
          payload: { kind: 'final' },
          auth,
        },
        201,
        InvoiceSchema,
      );
      await problem(manual(open.id, randomUUID()), 422, 'NOT_ISSUED');
      const refund = (id: string, cents: string) => ({
        method: 'POST' as const,
        url: `/api/payments/${id}/refunds`,
        route: '/api/payments/:id/refunds',
        payload: RefundCreateSchema.parse({ amount: { cents } }),
        auth,
      });
      await problem(refund(p?.id ?? noBillId, '2'), 422, 'REFUND_EXCEEDS_PAYMENT');
      await ok(refund(p?.id ?? noBillId, '1'), 201, PaymentSchema);
      await problem(refund(noBillId, '1'), 404, 'NOT_FOUND');
      const receipt = (id: string) => ({
        url: `/api/payments/${id}/receipt.pdf`,
        route: '/api/payments/:id/receipt.pdf',
        auth,
      });
      expect((await call(receipt(p?.id ?? noBillId))).headers['content-type']).toBe(
        'application/pdf',
      );
      await problem(receipt(noBillId), 404, 'NOT_FOUND');
      const card = (path: string, payload: unknown) => ({
        method: 'POST' as const,
        url: `/api/customer-invoices/${token}/${path}`,
        route: `/api/customer-invoices/:token/${path}`,
        payload,
      });
      const input = PaymentPreviewInputSchema.parse({
        confirmationTokenId: 'ctoken_x',
        amount: { cents: '100' },
      });
      await problem(card('payment-preview', input), 422, 'PAYMENTS_OFF');
      await problem(
        card('payment-preview', { ...input, confirmationTokenId: 'pm_x' }),
        400,
        'VALIDATION_FAILED',
      );
      await problem(
        card('pay', PayInputSchema.parse({ ...input, surcharge: { cents: '0' } })),
        422,
        'PAYMENTS_OFF',
      );
      await problem(
        { ...card('pay', input), url: '/api/customer-invoices/nope/pay' },
        400,
        'VALIDATION_FAILED',
      );
      await problem(
        {
          method: 'POST',
          url: '/api/webhooks/stripe',
          payload: '{}',
          headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=x' },
        },
        400,
        'BAD_SIGNATURE',
      );
    });

    it('aging', async () => {
      const a = await ok(
        { url: '/api/aging?asOf=2027-03-31', route: '/api/aging', auth },
        200,
        AgingSchema,
      );
      expect(a.asOf).toBe('2027-03-31');
      await ok({ url: '/api/aging', auth }, 200, AgingSchema);
      await problem(
        { url: '/api/aging?asOf=tomorrow', route: '/api/aging', auth },
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('reporting contract v1.1: reports', () => {
    const period = 'from=2025-01-01&to=2025-03-31';
    beforeAll(() => seedReportFixture(db.prisma));

    it('jobs', async () => {
      const r = await ok({ url: `/api/reports/jobs?${period}`, auth }, 200, JobReportSchema);
      expect(r.jobs.map((j) => j.number)).toEqual(['SYN-J1', 'SYN-J2', 'SYN-J3']);
      await problem({ url: '/api/reports/jobs?from=2025-01-01', auth }, 400, 'VALIDATION_FAILED');
    });

    it('quotes', async () => {
      const r = await ok({ url: `/api/reports/quotes?${period}`, auth }, 200, QuoteReportSchema);
      expect(r.summary.sent).toBe(6);
      await problem({ url: '/api/reports/quotes?to=2025-01-01', auth }, 400, 'VALIDATION_FAILED');
    });

    it('cash flow and customers', async () => {
      const cf = await ok(
        {
          url: '/api/reports/cash-flow?asOf=2025-03-31&weeks=2',
          route: '/api/reports/cash-flow',
          auth,
        },
        200,
        CashFlowSchema,
      );
      expect(cf.weeks.map((w) => w.start)).toEqual(['2025-03-31', '2025-04-07']);
      await problem(
        { url: '/api/reports/cash-flow?weeks=0', route: '/api/reports/cash-flow', auth },
        400,
        'VALIDATION_FAILED',
      );
      const cr = await ok({ url: '/api/reports/customers', auth }, 200, CustomerReportSchema);
      expect(cr.customers.length).toBeGreaterThanOrEqual(3);
    });

    it('suppliers and visits', async () => {
      const s = await ok(
        { url: `/api/reports/suppliers?${period}`, auth },
        200,
        SupplierReportSchema,
      );
      expect(s.suppliers.map((x) => x.name)).toEqual([
        'SYNTHETIC Glass Co',
        'SYNTHETIC Hardware Supply',
      ]);
      await problem({ url: '/api/reports/suppliers?from=x&to=y', auth }, 400, 'VALIDATION_FAILED');
      const v = await ok({ url: `/api/reports/visits?${period}`, auth }, 200, VisitReportSchema);
      expect(v.totals.visits).toBe(2);
      await problem({ url: '/api/reports/visits', auth }, 400, 'VALIDATION_FAILED');
    });
  });

  describe('ops contract v1: backups', () => {
    it('status, and run refused outside the image', async () => {
      const s = await ok({ url: '/api/settings/backups', auth }, 200, BackupStatusSchema);
      expect(s.enabled).toBe(false);
      await problem(
        { method: 'POST', url: '/api/settings/backups/run', auth },
        409,
        'BACKUPS_UNAVAILABLE',
      );
    });
  });

  it('covers every route the api registers', () => {
    const routes = t.routes.filter((r) => r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`);
    expect([...hit].filter((h) => !routes.includes(h))).toEqual([]);
    expect(routes.filter((r) => !hit.has(r))).toEqual([]);
  });
});
