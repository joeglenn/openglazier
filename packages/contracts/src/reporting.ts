import { z } from 'zod';

/** Zod mirror of docs/contracts/reporting.md v1: the dashboard. Routes are relative to `/api`. */

export const DASHBOARD_CARDS = [
  'quotes-follow-up',
  'install-ready',
  'awaiting-delivery',
  'overdue-pos',
  'ready-to-invoice',
  'overdue-invoices',
  'tasks-due',
] as const;
export const DashboardCardIdSchema = z.enum(DASHBOARD_CARDS);

export const DashboardSettingsSchema = z.object({
  /** Duplicates are dropped and missing cards appended, so the result is always a permutation. */
  order: z.array(DashboardCardIdSchema).transform((o) => [...new Set([...o, ...DASHBOARD_CARDS])]),
  hidden: z.array(DashboardCardIdSchema),
});

export const DashboardItemSchema = z.object({
  kind: z.enum(['job', 'quote', 'po', 'task']),
  id: z.uuid(),
  label: z.string(),
  sub: z.string(),
  /** A timestamp, or a `YYYY-MM-DD` date for due and expected dates. */
  since: z.string().nullable(),
  href: z.string(),
});
export const DashboardSchema = z.object({
  cards: z.array(
    z.object({
      id: DashboardCardIdSchema,
      title: z.string(),
      count: z.int().nonnegative(),
      items: z.array(DashboardItemSchema).max(20),
      /** Only on `overdue-pos`: counts by supplier. */
      groups: z.array(z.object({ label: z.string(), count: z.int().nonnegative() })).optional(),
    }),
  ),
});

export type DashboardCardId = z.infer<typeof DashboardCardIdSchema>;
export type DashboardSettings = z.infer<typeof DashboardSettingsSchema>;
export type DashboardItem = z.infer<typeof DashboardItemSchema>;
export type Dashboard = z.infer<typeof DashboardSchema>;
