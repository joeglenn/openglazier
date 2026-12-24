-- 0011_reporting (Phase 10). Expand only: one column, five views.
ALTER TABLE "visits" ADD COLUMN "reschedule_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "visits" ADD CONSTRAINT "visits_reschedule_count_check" CHECK ("reschedule_count" >= 0);

-- Job type: the items' design module or item category when they all agree; 'mixed'; 'none'.
-- Source: the earliest lead's; enquiry: that lead's time, else the job's creation.
CREATE VIEW "v_job_facts" AS
SELECT j."id" AS "job_id",
  COALESCE((SELECT CASE WHEN count(DISTINCT t."k") = 1 THEN min(t."k") ELSE 'mixed' END
            FROM (SELECT COALESCE(d."module_id", ic."name", 'other') AS "k"
                  FROM "job_items" ji
                  LEFT JOIN "designs" d ON d."id" = ji."design_id"
                  LEFT JOIN "item_categories" ic ON ic."id" = ji."category_id"
                  WHERE ji."job_id" = j."id") t
            HAVING count(*) > 0), 'none') AS "job_type",
  COALESCE((SELECT l."source"::text FROM "leads" l WHERE l."job_id" = j."id"
            ORDER BY l."created_at", l."id" LIMIT 1), 'none') AS "source",
  COALESCE((SELECT min(l."created_at") FROM "leads" l WHERE l."job_id" = j."id"), j."created_at") AS "enquiry_at"
FROM "jobs" j;

-- Per job: the accepted option's frozen totals and cost split, billed amounts, received costs, labour.
-- Cents are bigint; labour minutes floor each closed log (labourMinutes' rule).
CREATE VIEW "v_report_jobs" AS
SELECT j."id" AS "job_id", j."number", j."title", j."customer_id", c."name" AS "customer_name",
  j."created_at", j."closed_at", f."job_type", f."source",
  acc."accepted_at",
  (acc."totals" -> (acc."option_id"::text) -> 'subtotal' ->> 'cents')::bigint AS "quoted_sell_cents",
  (acc."totals" -> (acc."option_id"::text) -> 'total' ->> 'cents')::bigint AS "quoted_total_cents",
  (acc."totals" -> (acc."option_id"::text) -> 'cost' ->> 'cents')::bigint AS "quoted_cost_cents",
  q."glass" AS "quoted_glass_cents", q."hardware" AS "quoted_hardware_cents",
  q."labour" AS "quoted_labour_cents", q."minutes" AS "quoted_minutes",
  inv."net" AS "invoiced_cents", inv."billed_subtotal" AS "billed_subtotal_cents",
  inv."billed_total" AS "billed_total_cents",
  po."glass" AS "actual_glass_cents", po."hardware" AS "actual_hardware_cents",
  po."other" AS "actual_other_cents", po."received_any",
  (SELECT COALESCE(sum(floor(extract(epoch FROM (tl."clock_out" - tl."clock_in")) / 60)), 0)::int
     FROM "time_logs" tl JOIN "visits" v ON v."id" = tl."visit_id"
     JOIN "work_orders" w ON w."id" = v."work_order_id"
     WHERE w."job_id" = j."id" AND tl."clock_out" IS NOT NULL) AS "labour_minutes"
FROM "jobs" j
JOIN "customers" c ON c."id" = j."customer_id"
JOIN "v_job_facts" f ON f."job_id" = j."id"
LEFT JOIN LATERAL (
  SELECT a."option_id", a."accepted_at", r."totals" FROM "acceptances" a
  JOIN "quote_revisions" r ON r."id" = a."quote_revision_id" JOIN "quotes" qq ON qq."id" = r."quote_id"
  WHERE qq."job_id" = j."id" AND qq."status" = 'ACCEPTED'
  ORDER BY a."accepted_at" DESC LIMIT 1) acc ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'glass')::bigint, 0)), 0)::bigint AS "glass",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'hardware')::bigint, 0)), 0)::bigint AS "hardware",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" -> 'costByKind' ->> 'labour')::bigint, 0)), 0)::bigint AS "labour",
    COALESCE(sum(li."qty" * COALESCE((li."design_summary" ->> 'labourMinutes')::int, 0)), 0)::int AS "minutes"
  FROM "line_items" li WHERE li."option_id" = acc."option_id") q ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(i."subtotal_cents"), 0)::bigint AS "net",
    COALESCE(sum(i."subtotal_cents") FILTER (WHERE i."kind" <> 'credit'), 0)::bigint AS "billed_subtotal",
    COALESCE(sum(i."total_cents") FILTER (WHERE i."kind" <> 'credit'), 0)::bigint AS "billed_total"
  FROM "invoices" i WHERE i."job_id" = j."id" AND i."issued_at" IS NOT NULL) inv ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'glass'), 0)::bigint AS "glass",
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'hardware'), 0)::bigint AS "hardware",
    COALESCE(sum(pl."received_qty" * COALESCE(pl."actual_unit_cost_cents", pl."unit_cost_cents")) FILTER (WHERE pl."kind" = 'other'), 0)::bigint AS "other",
    COALESCE(bool_or(pl."received_qty" > 0), false) AS "received_any"
  FROM "po_lines" pl JOIN "purchase_orders" p ON p."id" = pl."po_id"
  -- = ORDERED_STATUSES (procurement/domain/purchase-order.ts)
  WHERE p."job_id" = j."id" AND p."status" IN ('SENT', 'ACKNOWLEDGED', 'PARTIAL', 'RECEIVED')) po ON true;

-- Sent quotes. Value: the accepted option's subtotal, else the first option of the latest sent revision.
CREATE VIEW "v_report_quotes" AS
SELECT q."id" AS "quote_id", q."number", q."job_id", j."number" AS "job_number", c."name" AS "customer_name",
  q."status", q."sent_at", q."expires_at", q."lost_reason", f."job_type", f."source", f."enquiry_at",
  (SELECT max(a."accepted_at") FROM "acceptances" a JOIN "quote_revisions" r ON r."id" = a."quote_revision_id"
     WHERE r."quote_id" = q."id") AS "accepted_at",
  q."sent_at" = (SELECT min(q2."sent_at") FROM "quotes" q2 WHERE q2."job_id" = q."job_id") AS "first_for_job",
  COALESCE(
    (SELECT (r."totals" -> (a."option_id"::text) -> 'subtotal' ->> 'cents')::bigint
       FROM "acceptances" a JOIN "quote_revisions" r ON r."id" = a."quote_revision_id"
       WHERE r."quote_id" = q."id" ORDER BY a."accepted_at" DESC LIMIT 1),
    (SELECT (r."totals" -> (o."id"::text) -> 'subtotal' ->> 'cents')::bigint
       FROM "quote_revisions" r JOIN "quote_options" o ON o."revision_id" = r."id"
       WHERE r."quote_id" = q."id" AND r."sent_at" IS NOT NULL
       ORDER BY r."rev_no" DESC, o."sort", o."created_at" LIMIT 1),
    0) AS "value_cents"
FROM "quotes" q JOIN "jobs" j ON j."id" = q."job_id" JOIN "customers" c ON c."id" = j."customer_id"
JOIN "v_job_facts" f ON f."job_id" = q."job_id"
WHERE q."sent_at" IS NOT NULL;

-- Ordered POs (never draft or cancelled) with costs and the reworks raised on their lines.
-- The status list = ORDERED_STATUSES (procurement/domain/purchase-order.ts).
CREATE VIEW "v_report_pos" AS
SELECT p."id" AS "po_id", p."number", p."supplier_id", s."name" AS "supplier_name", s."kind"::text AS "supplier_kind",
  s."lead_days", p."job_id", p."status", p."sent_at", p."expected_at", p."received_at",
  COALESCE(sum(l."qty" * l."unit_cost_cents"), 0)::bigint AS "ordered_cents",
  COALESCE(sum(l."received_qty" * COALESCE(l."actual_unit_cost_cents", l."unit_cost_cents")), 0)::bigint AS "received_cents",
  COALESCE(sum(l."received_qty" * (l."actual_unit_cost_cents" - l."unit_cost_cents"))
           FILTER (WHERE l."actual_unit_cost_cents" IS NOT NULL), 0)::bigint AS "variance_cents",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'supplier')::int AS "reworks_supplier",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'me')::int AS "reworks_me",
  (SELECT count(*) FROM "reworks" rw JOIN "po_lines" l2 ON l2."id" = rw."po_line_id"
     WHERE l2."po_id" = p."id" AND rw."fault" = 'site_condition')::int AS "reworks_site"
FROM "purchase_orders" p JOIN "suppliers" s ON s."id" = p."supplier_id"
LEFT JOIN "po_lines" l ON l."po_id" = p."id"
WHERE p."status" IN ('SENT', 'ACKNOWLEDGED', 'PARTIAL', 'RECEIVED') AND p."sent_at" IS NOT NULL
GROUP BY p."id", s."id";

-- Done visits: booked person-minutes vs logged minutes, and how often the start moved.
CREATE VIEW "v_report_visits" AS
SELECT v."id" AS "visit_id", w."job_id", j."number" AS "job_number", w."kind", v."starts_at",
  COALESCE(cardinality(v."crew_member_ids"), 0) AS "crew",
  (floor(extract(epoch FROM (v."ends_at" - v."starts_at")) / 60)
     * greatest(1, COALESCE(cardinality(v."crew_member_ids"), 0)))::int AS "booked_minutes",
  (SELECT COALESCE(sum(floor(extract(epoch FROM (tl."clock_out" - tl."clock_in")) / 60)), 0)::int
     FROM "time_logs" tl WHERE tl."visit_id" = v."id" AND tl."clock_out" IS NOT NULL) AS "logged_minutes",
  v."reschedule_count"
FROM "visits" v JOIN "work_orders" w ON w."id" = v."work_order_id" JOIN "jobs" j ON j."id" = w."job_id"
WHERE v."status" = 'DONE';
