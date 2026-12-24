import { z } from 'zod';
import { BpSchema, MoneySchema, Name, withRow } from './catalog.js';

/** Zod mirror of docs/contracts/crm.md v1.1. Routes are relative to `/api`. */

export const ENQUIRY_MAX_PHOTOS = 5;
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
/** The public form buffers its photos, so it gets tighter caps than an owner upload. */
export const ENQUIRY_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const ENQUIRY_MAX_BYTES = 30 * 1024 * 1024;

const Id = z.uuid();
const Version = z.int().nonnegative();
const Timestamp = z.iso.datetime({ offset: true });
const Email = z.email().nullable().default(null);
/** Public form fields are capped, so a bot cannot store megabytes per lead. */
const Text = (max: number) => z.string().trim().max(max).default('');

export const CustomerTypeSchema = z.enum(['residential', 'commercial', 'builder']);
export const ProvinceSchema = z.enum([
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
]);
export const PhoneE164Schema = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, 'International format, e.g. +14035550100');
const Phone = PhoneE164Schema.nullable().default(null);

export const CustomerInputSchema = z.object({
  name: Name,
  type: CustomerTypeSchema,
  email: Email,
  phone: Phone,
  billingAddress: z.string().default(''),
  province: ProvinceSchema.default('AB'),
  termsDays: z.int().nonnegative().default(0),
  creditLimit: MoneySchema.nullable().default(null),
  priceLevelBp: BpSchema.refine((bp) => Math.abs(Number(bp)) <= 5000, 'Between -5000 and 5000')
    .nullable()
    .default(null),
  notes: z.string().default(''),
  /** No reminders (quote follow-ups, payment reminders); also set by an SMS STOP (comms.md). */
  remindersOptOut: z.boolean().default(false),
});
export const CustomerSchema = withRow(CustomerInputSchema);

export const ContactInputSchema = z.object({
  name: Name,
  role: z.string().default(''),
  email: Email,
  phone: Phone,
});
export const ContactSchema = withRow(ContactInputSchema).extend({ customerId: Id });

export const SiteInputSchema = z.object({
  address: Name,
  accessNotes: z.string().default(''),
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
});
export const SiteSchema = withRow(SiteInputSchema).extend({ customerId: Id });

export const CustomerDetailSchema = CustomerSchema.extend({
  contacts: z.array(ContactSchema),
  sites: z.array(SiteSchema),
  /** v1.2 (billing): Σ open balances of issued invoices today; defaults keep older mocks parsing. */
  openBalance: MoneySchema.default({ cents: '0' }),
  creditLimitExceeded: z.boolean().default(false),
});

export const LeadSourceSchema = z.enum(['walk_in', 'phone', 'email', 'web_form']);
export const LeadStatusSchema = z.enum(['new', 'converted', 'dismissed']);

/** `web_form` leads come only from the public enquiry form. */
export const LeadInputSchema = z.object({
  source: LeadSourceSchema.exclude(['web_form']),
  name: Name.max(200),
  email: Email,
  phone: Phone,
  jobType: Name.max(100),
  roughSize: Text(200),
  message: Text(5000),
  address: Text(500),
});
export const LeadSchema = LeadInputSchema.extend({
  id: Id,
  version: Version,
  source: LeadSourceSchema,
  status: LeadStatusSchema,
  customerId: Id.nullable(),
  jobId: Id.nullable(),
  photos: z.array(z.object({ url: z.string() })),
  createdAt: Timestamp,
});
/** Without `customerId` a new customer is made from the lead's name, email and phone. */
export const LeadConvertSchema = z.object({
  version: Version,
  customerId: Id.optional(),
  jobTitle: Name,
});
export const LeadConvertResultSchema = z.object({ customerId: Id, jobId: Id });

export const EnquiryConfigSchema = z.object({
  turnstileSiteKey: z.string().nullable(),
  jobTypes: z.array(z.string()),
});

export type CustomerType = z.infer<typeof CustomerTypeSchema>;
export type Province = z.infer<typeof ProvinceSchema>;
export type CustomerInput = z.infer<typeof CustomerInputSchema>;
export type Customer = z.infer<typeof CustomerSchema>;
export type ContactInput = z.infer<typeof ContactInputSchema>;
export type Contact = z.infer<typeof ContactSchema>;
export type SiteInput = z.infer<typeof SiteInputSchema>;
export type Site = z.infer<typeof SiteSchema>;
export type CustomerDetail = z.infer<typeof CustomerDetailSchema>;
export type LeadSource = z.infer<typeof LeadSourceSchema>;
export type LeadStatus = z.infer<typeof LeadStatusSchema>;
export type LeadInput = z.infer<typeof LeadInputSchema>;
export type Lead = z.infer<typeof LeadSchema>;
export type LeadConvert = z.infer<typeof LeadConvertSchema>;
export type LeadConvertResult = z.infer<typeof LeadConvertResultSchema>;
export type EnquiryConfig = z.infer<typeof EnquiryConfigSchema>;
