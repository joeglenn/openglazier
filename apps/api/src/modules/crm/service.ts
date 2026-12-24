import {
  ContactSchema,
  CustomerSchema,
  SiteSchema,
  type Contact,
  type ContactInput,
  type Customer,
  type CustomerDetail,
  type CustomerInput,
  type Site,
  type SiteInput,
} from '@openglazier/contracts';
import type { Contact as ContactRow, Customer as CustomerRow, PrismaClient } from '@prisma/client';
import { dbConflicts } from '../../shared/db/conflicts.js';
import { companyToday } from '../../shared/today.js';
import { customerBalance } from '../billing/index.js';
import { likeText } from '../../shared/db/prisma.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';

export interface CrmService {
  customers: {
    /** `q` matches part of the name or email (any case) or the phone's digits; 50 at most, by name. */
    list(q?: string): Promise<Customer[]>;
    get(id: string): Promise<CustomerDetail>;
    create(input: CustomerInput): Promise<Customer>;
    update(id: string, version: number, input: CustomerInput): Promise<Customer>;
    /** `409` once a job uses the customer or one of its sites. */
    remove(id: string): Promise<void>;
  };
  contacts: Children<ContactInput, Contact>;
  sites: Children<SiteInput, Site>;
}

export interface Children<In, Out> {
  create(customerId: string, input: In): Promise<Out>;
  update(id: string, version: number, input: In): Promise<Out>;
  remove(id: string): Promise<void>;
}

const bump = { version: { increment: 1 } } as const;

const customerDto = (r: CustomerRow): Customer =>
  CustomerSchema.parse({
    ...r,
    phone: r.phoneE164,
    creditLimit: r.creditLimitCents === null ? null : { cents: r.creditLimitCents.toString() },
    priceLevelBp: r.priceLevelBp === null ? null : String(r.priceLevelBp),
  });

const customerData = ({ phone, creditLimit, priceLevelBp, ...rest }: CustomerInput) => ({
  ...rest,
  phoneE164: phone,
  creditLimitCents: creditLimit === null ? null : BigInt(creditLimit.cents),
  priceLevelBp: priceLevelBp === null ? null : Number(priceLevelBp),
});

const contactDto = (r: ContactRow): Contact => ContactSchema.parse({ ...r, phone: r.phoneE164 });
const contactData = ({ phone, ...rest }: ContactInput) => ({ ...rest, phoneE164: phone });

/** `updateMany` on `{ id, version }`: 0 rows is a 404 when the row is gone, else a stale write. */
async function versioned<Row>(
  entity: string,
  id: string,
  write: Promise<{ count: number }>,
  find: () => Promise<Row | null>,
): Promise<Row> {
  const { count } = await dbConflicts(write);
  const row = await find();
  if (row === null) throw new NotFoundError(entity, id);
  if (count === 0) throw new ConflictError(`${entity} was changed on another device; reload it.`);
  return row;
}

async function removed(entity: string, id: string, p: Promise<{ count: number }>): Promise<void> {
  if ((await dbConflicts(p)).count === 0) throw new NotFoundError(entity, id);
}

export function createCrmService(
  prisma: PrismaClient,
  clock: () => Date = () => new Date(),
): CrmService {
  const customerExists = async (id: string) => {
    if ((await prisma.customer.count({ where: { id } })) === 0) {
      throw new NotFoundError('Customer', id);
    }
  };
  return {
    customers: {
      async list(q) {
        const text = q?.trim() ?? '';
        const digits = text.replace(/\D/g, '');
        const rows = await prisma.customer.findMany({
          ...(text === ''
            ? {}
            : {
                where: {
                  OR: [
                    { name: { contains: likeText(text), mode: 'insensitive' } },
                    { email: { contains: likeText(text), mode: 'insensitive' } },
                    ...(digits === '' ? [] : [{ phoneE164: { contains: digits } }]),
                  ],
                },
              }),
          orderBy: { name: 'asc' },
          take: 50,
        });
        return rows.map(customerDto);
      },
      async get(id) {
        const row = await prisma.customer.findUnique({
          where: { id },
          include: {
            contacts: { orderBy: { name: 'asc' } },
            sites: { orderBy: { address: 'asc' } },
          },
        });
        if (row === null) throw new NotFoundError('Customer', id);
        const open = await customerBalance(prisma, id, await companyToday(prisma, clock()));
        return {
          ...customerDto(row),
          contacts: row.contacts.map(contactDto),
          sites: row.sites.map((s) => SiteSchema.parse(s)),
          openBalance: open.toJSON(),
          creditLimitExceeded: row.creditLimitCents !== null && open.cents > row.creditLimitCents,
        };
      },
      create: async (input) =>
        customerDto(await prisma.customer.create({ data: customerData(input) })),
      update: async (id, version, input) =>
        customerDto(
          await versioned(
            'Customer',
            id,
            prisma.customer.updateMany({
              where: { id, version },
              data: { ...customerData(input), ...bump },
            }),
            () => prisma.customer.findUnique({ where: { id } }),
          ),
        ),
      // Sites restrict the delete, so they go first; a job on the customer or a site still blocks it.
      remove: (id) =>
        removed(
          'Customer',
          id,
          prisma.$transaction(async (tx) => {
            await tx.site.deleteMany({ where: { customerId: id } });
            return tx.customer.deleteMany({ where: { id } });
          }),
        ),
    },

    contacts: {
      async create(customerId, input) {
        await customerExists(customerId);
        return contactDto(
          await dbConflicts(prisma.contact.create({ data: { ...contactData(input), customerId } })),
        );
      },
      update: async (id, version, input) =>
        contactDto(
          await versioned(
            'Contact',
            id,
            prisma.contact.updateMany({
              where: { id, version },
              data: { ...contactData(input), ...bump },
            }),
            () => prisma.contact.findUnique({ where: { id } }),
          ),
        ),
      remove: (id) => removed('Contact', id, prisma.contact.deleteMany({ where: { id } })),
    },

    sites: {
      async create(customerId, input) {
        await customerExists(customerId);
        return SiteSchema.parse(
          await dbConflicts(prisma.site.create({ data: { ...input, customerId } })),
        );
      },
      update: async (id, version, input) =>
        SiteSchema.parse(
          await versioned(
            'Site',
            id,
            prisma.site.updateMany({ where: { id, version }, data: { ...input, ...bump } }),
            () => prisma.site.findUnique({ where: { id } }),
          ),
        ),
      remove: (id) => removed('Site', id, prisma.site.deleteMany({ where: { id } })),
    },
  };
}
