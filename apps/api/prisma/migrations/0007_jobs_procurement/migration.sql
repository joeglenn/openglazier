-- CreateEnum
CREATE TYPE "rework_fault" AS ENUM ('supplier', 'me', 'site_condition');

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "custom_status_id" UUID;

-- CreateTable
CREATE TABLE "custom_statuses" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "custom_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "job_item_id" UUID,
    "title" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "due_on" DATE,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "depends_on" UUID[] DEFAULT ARRAY[]::UUID[],
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_orders" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "job_item_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "scheduled_for" DATE,
    "notes" TEXT NOT NULL DEFAULT '',
    "issued_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "job_id" UUID,
    "supplier_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "self_check" JSONB,
    "expected_at" DATE,
    "sent_at" TIMESTAMPTZ,
    "acknowledged_at" TIMESTAMPTZ,
    "received_at" TIMESTAMPTZ,
    "notes" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "po_lines" (
    "id" UUID NOT NULL,
    "po_id" UUID NOT NULL,
    "job_item_id" UUID,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_cost_cents" BIGINT NOT NULL,
    "actual_unit_cost_cents" BIGINT,
    "received_qty" INTEGER NOT NULL DEFAULT 0,
    "sku" TEXT,
    "panel" JSONB,
    "design_id" UUID,
    "design_result_hash" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "po_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reworks" (
    "id" UUID NOT NULL,
    "po_line_id" UUID NOT NULL,
    "fault" "rework_fault" NOT NULL,
    "reason" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "replacement_po_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "reworks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_statuses_name_key" ON "custom_statuses"("name");

-- CreateIndex
CREATE INDEX "tasks_job_id_idx" ON "tasks"("job_id");

-- CreateIndex
CREATE INDEX "tasks_status_due_on_idx" ON "tasks"("status", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_number_key" ON "work_orders"("number");

-- CreateIndex
CREATE INDEX "work_orders_job_id_idx" ON "work_orders"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_number_key" ON "purchase_orders"("number");

-- CreateIndex
CREATE INDEX "purchase_orders_job_id_idx" ON "purchase_orders"("job_id");

-- CreateIndex
CREATE INDEX "purchase_orders_supplier_id_idx" ON "purchase_orders"("supplier_id");

-- CreateIndex
CREATE INDEX "purchase_orders_status_expected_at_idx" ON "purchase_orders"("status", "expected_at");

-- CreateIndex
CREATE INDEX "po_lines_po_id_idx" ON "po_lines"("po_id");

-- CreateIndex
CREATE INDEX "reworks_po_line_id_idx" ON "reworks"("po_line_id");

-- CreateIndex
CREATE INDEX "reworks_fault_idx" ON "reworks"("fault");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_custom_status_id_fkey" FOREIGN KEY ("custom_status_id") REFERENCES "custom_statuses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_job_item_id_fkey" FOREIGN KEY ("job_item_id") REFERENCES "job_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_job_item_id_fkey" FOREIGN KEY ("job_item_id") REFERENCES "job_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_design_id_fkey" FOREIGN KEY ("design_id") REFERENCES "designs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reworks" ADD CONSTRAINT "reworks_po_line_id_fkey" FOREIGN KEY ("po_line_id") REFERENCES "po_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reworks" ADD CONSTRAINT "reworks_replacement_po_id_fkey" FOREIGN KEY ("replacement_po_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written below this line (not generated by prisma migrate diff).

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_status_check" CHECK ("status" IN ('OPEN', 'DONE'));
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_kind_check"
    CHECK ("kind" IN ('measure', 'install', 'service'));
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_status_check"
    CHECK ("status" IN ('DRAFT', 'ISSUED', 'COMPLETED', 'CANCELLED'));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_status_check"
    CHECK ("status" IN ('DRAFT', 'SENT', 'ACKNOWLEDGED', 'PARTIAL', 'RECEIVED', 'CANCELLED'));
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_kind_check" CHECK ("kind" IN ('glass', 'hardware', 'other'));
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_qty_check" CHECK ("qty" > 0);
-- A replayed or racing receive can never record more than was ordered (Review Focus 3).
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_received_qty_check" CHECK ("received_qty" BETWEEN 0 AND "qty");
ALTER TABLE "reworks" ADD CONSTRAINT "reworks_qty_check" CHECK ("qty" > 0);

INSERT INTO "numbering_sequences" ("id", "kind", "prefix", "updated_at")
VALUES (gen_random_uuid(), 'WO', 'WO-', now())
ON CONFLICT ("kind") DO NOTHING;

-- One timestamp per milestone; jobStatus() in packages/contracts turns it into the job status.
-- Draft and cancelled POs never count (Review Focus 4).
CREATE VIEW "v_job_progress" AS
SELECT j."id" AS "job_id", j."created_at", j."closed_at",
  (SELECT min(q."sent_at") FROM "quotes" q WHERE q."job_id" = j."id") AS "quote_sent_at",
  (SELECT max(a."accepted_at") FROM "acceptances" a
     JOIN "quote_revisions" r ON r."id" = a."quote_revision_id" JOIN "quotes" q ON q."id" = r."quote_id"
     WHERE q."job_id" = j."id" AND q."status" = 'ACCEPTED') AS "accepted_at",
  (SELECT max(w."completed_at") FROM "work_orders" w
     WHERE w."job_id" = j."id" AND w."kind" = 'measure' AND w."status" = 'COMPLETED') AS "measured_at",
  (SELECT min(p."sent_at") FROM "purchase_orders" p
     WHERE p."job_id" = j."id" AND p."status" NOT IN ('DRAFT', 'CANCELLED')) AS "ordered_at",
  (SELECT CASE WHEN count(*) > 0 AND count(*) = count(p."acknowledged_at") THEN max(p."acknowledged_at") END
     FROM "purchase_orders" p WHERE p."job_id" = j."id" AND p."status" NOT IN ('DRAFT', 'CANCELLED')) AS "all_acknowledged_at",
  (SELECT CASE WHEN count(*) > 0 AND bool_and(p."status" = 'RECEIVED') THEN max(p."received_at") END
     FROM "purchase_orders" p WHERE p."job_id" = j."id" AND p."status" NOT IN ('DRAFT', 'CANCELLED')) AS "materials_ready_at",
  (SELECT max(w."completed_at") FROM "work_orders" w
     WHERE w."job_id" = j."id" AND w."kind" = 'install' AND w."status" = 'COMPLETED') AS "installed_at",
  -- shortcut: no invoices until Phase 9, which replaces these three columns (CREATE OR REPLACE VIEW).
  NULL::timestamptz AS "invoiced_at", NULL::timestamptz AS "paid_at", NULL::timestamptz AS "invoice_overdue_since"
FROM "jobs" j;
