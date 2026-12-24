import { CustomerInputSchema, PhoneE164Schema, type CustomerInput } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { parse } from 'csv-parse/sync';
import type { CrmService } from './service.js';

/** CSV column → CustomerInput field. `site_address` becomes the customer's one site. */
const COLUMNS = {
  name: 'name',
  type: 'type',
  email: 'email',
  phone: 'phone',
  billing_address: 'billingAddress',
  province: 'province',
  terms_days: 'termsDays',
  notes: 'notes',
  site_address: null,
} as const;
type Column = keyof typeof COLUMNS;
const isColumn = (c: string): c is Column => Object.hasOwn(COLUMNS, c);
const columnOf = (field: PropertyKey) =>
  Object.entries(COLUMNS).find(([, f]) => f === field)?.[0] ?? String(field);

export type SkipReason = 'email-exists' | 'phone-exists' | 'name-exists' | 'duplicate-in-file';
export const SKIP_REASONS: readonly SkipReason[] = [
  'email-exists',
  'phone-exists',
  'name-exists',
  'duplicate-in-file',
];

export interface CustomerImportPlan {
  readonly rows: number;
  readonly add: readonly {
    readonly row: number;
    readonly input: CustomerInput;
    readonly site: string | null;
  }[];
  readonly skip: readonly {
    readonly row: number;
    readonly name: string;
    readonly reason: SkipReason;
  }[];
  readonly errors: readonly { readonly row: number; readonly message: string }[];
}

/** `(403) 555-0100` → `+14035550100`; anything else is left for PhoneE164Schema to refuse. */
function phone(typed: string): string {
  if (PhoneE164Schema.safeParse(typed).success) return typed;
  const digits = typed.replace(/\D/g, '');
  if (/^\d{10}$/.test(digits)) return `+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `+${digits}`;
  return typed;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Dry run: what an import would add, skip and refuse. Nothing is written.
 * Duplicates (by email, else phone, else name when a row has neither) of a customer in the database or of an
 * earlier row are skipped, so running the same file again adds nothing and never touches an existing customer.
 */
export async function planCustomerImport(
  prisma: PrismaClient,
  csv: string,
): Promise<CustomerImportPlan> {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true, trim: true });
  } catch (err) {
    return { rows: 0, add: [], skip: [], errors: [{ row: 0, message: (err as Error).message }] };
  }
  const [header = [], ...body] = records;
  const unknown = header.filter((h) => !isColumn(h));
  if (unknown.length > 0 || !header.includes('name')) {
    const message =
      unknown.length > 0
        ? `unknown column(s): ${unknown.join(', ')}; allowed: ${Object.keys(COLUMNS).join(', ')}`
        : 'the header needs a name column';
    return { rows: body.length, add: [], skip: [], errors: [{ row: 0, message }] };
  }

  const existing = await prisma.customer.findMany({
    select: { name: true, email: true, phoneE164: true },
  });
  const known = {
    email: new Set(existing.flatMap((c) => (c.email ? [norm(c.email)] : []))),
    phone: new Set(existing.flatMap((c) => (c.phoneE164 ? [c.phoneE164] : []))),
    name: new Set(existing.map((c) => norm(c.name))),
  };
  const seen = { email: new Set<string>(), phone: new Set<string>(), name: new Set<string>() };
  const add: CustomerImportPlan['add'][number][] = [];
  const skip: CustomerImportPlan['skip'][number][] = [];
  const errors: CustomerImportPlan['errors'][number][] = [];

  body.forEach((cells, i) => {
    const row = i + 1;
    const cell = (c: Column) => cells[header.indexOf(c)] ?? '';
    const raw: Record<string, unknown> = {};
    for (const c of header) {
      const field = COLUMNS[c as Column];
      const v = cell(c as Column);
      if (field === null || v === '') continue;
      raw[field] =
        field === 'termsDays'
          ? Number(v)
          : field === 'phone'
            ? phone(v)
            : field === 'province'
              ? v.toUpperCase()
              : v;
    }
    const parsed = CustomerInputSchema.safeParse(raw);
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((iss) => `${iss.path.map(columnOf).join('.')}: ${iss.message}`)
        .join('; ');
      errors.push({ row, message });
      return;
    }
    const input = parsed.data;
    const keys: ['email' | 'phone' | 'name', string][] = [];
    if (input.email !== null) keys.push(['email', norm(input.email)]);
    if (input.phone !== null) keys.push(['phone', input.phone]);
    if (keys.length === 0) keys.push(['name', norm(input.name)]);
    const hit = keys.find(([k, v]) => known[k].has(v));
    if (hit !== undefined) skip.push({ row, name: input.name, reason: `${hit[0]}-exists` });
    else if (keys.some(([k, v]) => seen[k].has(v))) {
      skip.push({ row, name: input.name, reason: 'duplicate-in-file' });
    } else add.push({ row, input, site: cell('site_address') || null });
    for (const [k, v] of keys) seen[k].add(v);
  });
  return { rows: body.length, add, skip, errors };
}

/** Creates each planned customer and its site; returns how many customers it created. */
export async function commitCustomerImport(
  crm: CrmService,
  plan: CustomerImportPlan,
): Promise<number> {
  if (plan.errors.length > 0) throw new Error('refusing to import a plan with errors');
  for (const { input, site } of plan.add) {
    // shortcut: no shared transaction; after a crash a re-run skips the customers already made, but a site
    // lost between the two creates is added by hand. Wrap both in one transaction if that ever bites.
    const customer = await crm.customers.create(input);
    if (site !== null)
      await crm.sites.create(customer.id, { address: site, accessNotes: '', lat: null, lng: null });
  }
  return plan.add.length;
}
