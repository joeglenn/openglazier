import { z } from 'zod';
import { UnitsSchema } from './auth-setup.js';
import { DesignModuleIdSchema } from './design.js';
import { DiaryEntrySchema } from './diary.js';
import { VisitSchema } from './scheduling.js';

/**
 * Zod mirror of docs/contracts/field.md v1: the field app's routes under `/api/field/`, crew device
 * links (ADR-013), visit tasks, time logs and field settings. Routes are relative to `/api`.
 */

const Id = z.uuid();
const Version = z.int().nonnegative();
const Timestamp = z.iso.datetime({ offset: true });
const DateOnly = z.iso.date();
const HOUR = 3_600_000;

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const FIELD_KEY_TTL_DAYS = 30;

export const VISIT_TASK_OUTCOMES = ['pending', 'complete', 'partial', 'unsuccessful'] as const;
export const VisitTaskSchema = z.object({
  id: Id,
  visitId: Id,
  jobItemId: Id.nullable(),
  title: z.string(),
  outcome: z.enum(VISIT_TASK_OUTCOMES),
  outcomeNote: z.string(),
  version: Version,
});
export const VisitTaskOutcomeSchema = z
  .object({
    outcome: z.enum(['complete', 'partial', 'unsuccessful']),
    note: z.string().trim().max(2000).default(''),
  })
  .refine((o) => o.outcome === 'complete' || o.note !== '', {
    path: ['note'],
    error: 'Say what happened',
  });

export const TimeLogSchema = z.object({
  id: Id,
  visitId: Id,
  /** null = the owner. */
  crewMemberId: Id.nullable(),
  /** The crew member's name, or "Owner". */
  who: z.string(),
  clockIn: Timestamp,
  clockOut: Timestamp.nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  source: z.enum(['field', 'office']),
  version: Version,
});
export const ClockInSchema = z.object({
  /** A client uuid, so the clock-out can name the log before the server has answered. */
  id: Id,
  at: Timestamp,
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
});
export const ClockOutSchema = z.object({ at: Timestamp });
export const TimeLogEditSchema = z
  .object({ version: Version, clockIn: Timestamp, clockOut: Timestamp.nullable() })
  .refine((e) => e.clockOut === null || Date.parse(e.clockOut) > Date.parse(e.clockIn), {
    path: ['clockOut'],
    error: 'must be after the clock-in',
  })
  .refine(
    (e) => e.clockOut === null || Date.parse(e.clockOut) - Date.parse(e.clockIn) <= 16 * HOUR,
    {
      path: ['clockOut'],
      error: 'A time log is at most 16 hours',
    },
  );

export const FieldNoteSchema = z.object({ body: z.string().trim().min(1).max(10_000) });

export const MeasureFieldSchema = z.object({
  path: z.string().min(1).max(200),
  label: z.string(),
  valueTicks: z.int().nonnegative(),
  accuracy: z.enum(['accurate', 'approximate']),
});
export const FieldDesignSchema = z.object({
  designId: Id,
  version: Version,
  name: z.string(),
  item: z.string(),
  moduleId: DesignModuleIdSchema,
  measures: z.array(MeasureFieldSchema),
});
export const FieldMeasuresWriteSchema = z.object({
  version: Version,
  measures: z
    .array(MeasureFieldSchema.omit({ label: true }))
    .min(1)
    .max(50)
    .refine((ms) => new Set(ms.map((m) => m.path)).size === ms.length, 'Each measure once'),
});

export const GlassRowSchema = z.object({
  item: z.string(),
  panelId: z.string(),
  widthTicks: z.int(),
  heightTicks: z.int(),
  glass: z.string(),
});
export const PickingRowSchema = z.object({
  sku: z.string(),
  qty: z.int(),
  lengthTicks: z.int().nullable(),
});
/** GET /field/visits/:id. No money anywhere (ADR-013). */
export const FieldVisitSchema = z.object({
  visit: VisitSchema,
  customerPhone: z.string().nullable(),
  accessNotes: z.string(),
  workOrderNotes: z.string(),
  glass: z.array(GlassRowSchema),
  picking: z.array(PickingRowSchema),
  /** SVG strings, shown only through `<img src="data:image/svg+xml,…">`. */
  drawings: z.array(z.object({ item: z.string(), plan: z.string(), elevation: z.string() })),
  tasks: z.array(VisitTaskSchema),
  timeLogs: z.array(TimeLogSchema),
  /** Entries tagged `visit:<id>`, newest first. */
  entries: z.array(DiaryEntrySchema),
  designs: z.array(FieldDesignSchema),
  fetchedAt: Timestamp,
});
/** GET /field/visits?date= (a company-local date). */
export const FieldVisitsQuerySchema = z.object({ date: DateOnly });

export const VisitDoneSchema = z
  .object({
    at: Timestamp,
    signedBy: z.string().trim().min(1).max(200).nullable().default(null),
    /** A PNG of at most 256 KB decoded; the api checks the bytes. */
    signaturePng: z.base64().max(350_000).nullable().default(null),
    completeWorkOrder: z.boolean().default(false),
  })
  .refine((d) => d.signaturePng === null || d.signedBy !== null, {
    path: ['signedBy'],
    error: 'Type the name of the person signing',
  });

export const FieldMeSchema = z.object({
  kind: z.enum(['owner', 'crew']),
  name: z.string(),
  crewMemberId: Id.nullable(),
  timeZone: z.string(),
  units: UnitsSchema,
  stampLocation: z.boolean(),
});
export const FieldSettingsSchema = z.object({ stampLocation: z.boolean() });
export const FIELD_DEFAULTS: FieldSettings = { stampLocation: false };

export const FieldDeviceSchema = z.object({
  id: Id,
  crewMemberId: Id,
  label: z.string(),
  createdAt: Timestamp,
  lastSeenAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
});
export const PairingLinkSchema = z.object({ url: z.string(), expiresAt: Timestamp });
export const PairSchema = z.object({ token: z.string().min(1).max(100) });
export const PairedSchema = z.object({ crewMemberName: z.string() });

/** GET /visits/:id/field: the office visit dialog's outcomes, time and sign-off. */
export const VisitFieldReportSchema = z.object({
  tasks: z.array(VisitTaskSchema),
  timeLogs: z.array(TimeLogSchema),
  signOff: z
    .object({ name: z.string(), at: Timestamp, signatureUrl: z.string().nullable() })
    .nullable(),
});

export type VisitTaskOutcome = (typeof VISIT_TASK_OUTCOMES)[number];
export type VisitTask = z.infer<typeof VisitTaskSchema>;
export type VisitTaskOutcomeWrite = z.infer<typeof VisitTaskOutcomeSchema>;
export type TimeLog = z.infer<typeof TimeLogSchema>;
export type ClockIn = z.infer<typeof ClockInSchema>;
export type ClockOut = z.infer<typeof ClockOutSchema>;
export type TimeLogEdit = z.infer<typeof TimeLogEditSchema>;
export type FieldNote = z.infer<typeof FieldNoteSchema>;
export type MeasureField = z.infer<typeof MeasureFieldSchema>;
export type FieldDesign = z.infer<typeof FieldDesignSchema>;
export type FieldMeasuresWrite = z.infer<typeof FieldMeasuresWriteSchema>;
export type GlassRow = z.infer<typeof GlassRowSchema>;
export type PickingRow = z.infer<typeof PickingRowSchema>;
export type FieldVisit = z.infer<typeof FieldVisitSchema>;
export type FieldVisitsQuery = z.infer<typeof FieldVisitsQuerySchema>;
export type VisitDone = z.infer<typeof VisitDoneSchema>;
export type FieldMe = z.infer<typeof FieldMeSchema>;
export type FieldSettings = z.infer<typeof FieldSettingsSchema>;
export type FieldDevice = z.infer<typeof FieldDeviceSchema>;
export type PairingLink = z.infer<typeof PairingLinkSchema>;
export type Pair = z.infer<typeof PairSchema>;
export type Paired = z.infer<typeof PairedSchema>;
export type VisitFieldReport = z.infer<typeof VisitFieldReportSchema>;
