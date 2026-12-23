import { z } from 'zod';
import { Name, withRow } from './catalog.js';
import { WorkOrderKindSchema, WorkOrderStatusSchema } from './sales.js';

/**
 * Zod mirror of docs/contracts/scheduling.md v1.2: crew members, blocked time, visits, scheduling
 * settings, the customer's appointment page and the calendar feed. Routes are relative to `/api`.
 */

const Id = z.uuid();
const Version = z.int().nonnegative();
const Timestamp = z.iso.datetime({ offset: true });
const DateOnly = z.iso.date();
const MINUTE = 60_000;
const DAY = 86_400_000;

const endsAfterStart = (b: { startsAt: string; endsAt: string }) =>
  Date.parse(b.endsAt) > Date.parse(b.startsAt);
const AFTER_START = { path: ['endsAt'], error: 'must be after the start' };

export const HexColor = z.string().regex(/^#[0-9a-f]{6}$/, 'A colour such as #1c7ed6');

export const CrewMemberInputSchema = z.object({
  name: Name.max(60),
  color: HexColor,
  active: z.boolean().default(true),
});
export const CrewMemberSchema = withRow(CrewMemberInputSchema);
export const CrewMemberUpdateSchema = CrewMemberInputSchema.extend({ version: Version });

const BlockedTimeFields = z.object({
  /** null blocks everyone. */
  crewMemberId: Id.nullable().default(null),
  startsAt: Timestamp,
  endsAt: Timestamp,
  reason: z.string().max(200).default(''),
});
export const BlockedTimeInputSchema = BlockedTimeFields.refine(endsAfterStart, AFTER_START);
// zod 4 cannot extend a refined object, so the update body repeats the refine.
export const BlockedTimeUpdateSchema = BlockedTimeFields.extend({ version: Version }).refine(
  endsAfterStart,
  AFTER_START,
);
export const BlockedTimeSchema = withRow(BlockedTimeFields);

export const VISIT_STATUSES = [
  'SCHEDULED',
  'CONFIRMED',
  'CHANGE_REQUESTED',
  'CANCELLED',
  'DONE',
] as const;
export const VisitStatusSchema = z.enum(VISIT_STATUSES);

const VisitFields = z.object({
  startsAt: Timestamp,
  endsAt: Timestamp,
  arrivalWindowMinutes: z.int().min(0).max(480).default(120),
  crewMemberIds: z.array(Id).max(10).default([]),
  /** S4: '' = none. */
  highlight: z.string().max(80).default(''),
  notes: z.string().max(2000).default(''),
});
type VisitTimes = z.infer<typeof VisitFields>;
const within16h = (b: VisitTimes) =>
  Date.parse(b.endsAt) - Date.parse(b.startsAt) <= 16 * 60 * MINUTE;
const WITHIN_16H = { path: ['endsAt'], error: 'A visit is at most 16 hours' };
const uniqueCrew = (b: VisitTimes) => new Set(b.crewMemberIds).size === b.crewMemberIds.length;
const UNIQUE_CREW = { path: ['crewMemberIds'], error: 'Each crew member once' };
/** POST /work-orders/:id/visits */
export const VisitCreateSchema = VisitFields.refine(endsAfterStart, AFTER_START)
  .refine(within16h, WITHIN_16H)
  .refine(uniqueCrew, UNIQUE_CREW);
export const VisitUpdateSchema = VisitFields.extend({ version: Version })
  .refine(endsAfterStart, AFTER_START)
  .refine(within16h, WITHIN_16H)
  .refine(uniqueCrew, UNIQUE_CREW);

export const CONFLICT_CODES = [
  'CREW_DOUBLE_BOOKED',
  'CREW_BLOCKED',
  'TRAVEL_TOO_SHORT',
  'MATERIALS_NOT_READY',
] as const;
export const ConflictSchema = z.object({
  code: z.enum(CONFLICT_CODES),
  message: z.string(),
  crewMemberId: Id.nullable(),
  otherVisitId: Id.nullable(),
});

export const VisitSchema = withRow(VisitFields).extend({
  workOrderId: Id,
  workOrderNumber: z.string(),
  workOrderStatus: WorkOrderStatusSchema,
  kind: WorkOrderKindSchema,
  status: VisitStatusSchema,
  jobId: Id,
  jobNumber: z.string(),
  jobTitle: z.string(),
  customerName: z.string(),
  siteAddress: z.string().nullable(),
  directionsUrl: z.string().nullable(),
  confirmedAt: Timestamp.nullable(),
  changeRequest: z.object({ message: z.string(), at: Timestamp }).nullable(),
  conflicts: z.array(ConflictSchema),
  doneAt: Timestamp.nullable(),
  /** `open` counts the tasks whose outcome is still pending. */
  tasks: z.object({ total: z.int().nonnegative(), open: z.int().nonnegative() }),
  signedBy: z.string().nullable(),
});

/** Company-local dates, `to` exclusive, 1…42 days. */
export const VisitListQuerySchema = z
  .object({ from: DateOnly, to: DateOnly, crewMemberId: Id.optional() })
  .refine(
    (q) => {
      const days = (Date.parse(q.to) - Date.parse(q.from)) / DAY;
      return days >= 1 && days <= 42;
    },
    { path: ['to'], error: 'Between 1 and 42 days after from' },
  );

export const UnscheduledWorkOrderSchema = z.object({
  id: Id,
  number: z.string(),
  kind: WorkOrderKindSchema,
  status: WorkOrderStatusSchema,
  jobId: Id,
  jobNumber: z.string(),
  customerName: z.string(),
});

const VisitMinutes = z.int().min(15).max(960);
export const SchedulingSettingsSchema = z
  .object({
    defaultMinutes: z.object({
      measure: VisitMinutes,
      install: VisitMinutes,
      service: VisitMinutes,
    }),
    travelBufferMinutes: z.int().min(0).max(240),
    /** 0 = no reminders. */
    reminderHoursBefore: z.int().min(0).max(168),
    dayStartHour: z.int().min(0).max(23),
    dayEndHour: z.int().min(1).max(24),
    weekStartsOn: z.enum(['monday', 'sunday']),
  })
  .refine((s) => s.dayStartHour < s.dayEndHour, {
    path: ['dayEndHour'],
    error: 'must be after the day start',
  });

// SYNTHETIC: TODO(real-data) the owner's visit lengths, buffer and working day.
export const SCHEDULING_DEFAULTS: SchedulingSettings = {
  defaultMinutes: { measure: 60, install: 240, service: 90 },
  travelBufferMinutes: 15,
  reminderHoursBefore: 24,
  dayStartHour: 7,
  dayEndHour: 18,
  weekStartsOn: 'monday',
};

export const AppointmentLinkSchema = z.object({ url: z.string(), expiresAt: Timestamp });
export const PortalAppointmentSchema = z.object({
  company: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  kind: WorkOrderKindSchema,
  status: VisitStatusSchema,
  timeZone: z.string(),
  startsAt: Timestamp,
  endsAt: Timestamp,
  arrivalFrom: Timestamp,
  /** startsAt + the arrival window. */
  arrivalTo: Timestamp,
  siteAddress: z.string().nullable(),
  workOrderNumber: z.string(),
  confirmedAt: Timestamp.nullable(),
  changeRequestedAt: Timestamp.nullable(),
});
/** The start time the page showed; a different current start is 409 APPOINTMENT_CHANGED. */
export const AppointmentConfirmSchema = z.object({ startsAt: Timestamp });
export const AppointmentChangeSchema = z.object({ message: z.string().trim().min(1).max(2000) });

export const CalendarFeedSchema = z.object({
  active: z.boolean(),
  createdAt: Timestamp.nullable(),
});
export const CalendarFeedCreatedSchema = z.object({
  url: z.string(),
  webcalUrl: z.string(),
  createdAt: Timestamp,
});

export type CrewMemberInput = z.infer<typeof CrewMemberInputSchema>;
export type CrewMember = z.infer<typeof CrewMemberSchema>;
export type CrewMemberUpdate = z.infer<typeof CrewMemberUpdateSchema>;
export type BlockedTimeInput = z.infer<typeof BlockedTimeInputSchema>;
export type BlockedTime = z.infer<typeof BlockedTimeSchema>;
export type BlockedTimeUpdate = z.infer<typeof BlockedTimeUpdateSchema>;
export type VisitStatus = z.infer<typeof VisitStatusSchema>;
export type VisitCreate = z.infer<typeof VisitCreateSchema>;
export type VisitUpdate = z.infer<typeof VisitUpdateSchema>;
export type ConflictCode = (typeof CONFLICT_CODES)[number];
export type Conflict = z.infer<typeof ConflictSchema>;
export type Visit = z.infer<typeof VisitSchema>;
export type VisitListQuery = z.infer<typeof VisitListQuerySchema>;
export type UnscheduledWorkOrder = z.infer<typeof UnscheduledWorkOrderSchema>;
export type SchedulingSettings = z.infer<typeof SchedulingSettingsSchema>;
export type AppointmentLink = z.infer<typeof AppointmentLinkSchema>;
export type PortalAppointment = z.infer<typeof PortalAppointmentSchema>;
export type AppointmentConfirm = z.infer<typeof AppointmentConfirmSchema>;
export type AppointmentChange = z.infer<typeof AppointmentChangeSchema>;
export type CalendarFeed = z.infer<typeof CalendarFeedSchema>;
export type CalendarFeedCreated = z.infer<typeof CalendarFeedCreatedSchema>;
