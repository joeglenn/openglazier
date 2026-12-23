-- AlterTable
ALTER TABLE "instance_settings" DROP COLUMN "surcharge",
ADD COLUMN     "billing" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "reminders_opt_out" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stripe_customer_id" TEXT;

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT,
    "quote_revision_id" UUID,
    "option_id" UUID,
    "percent_bp" INTEGER,
    "credited_invoice_id" UUID,
    "presentation" JSONB NOT NULL,
    "terms" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "due_on" DATE,
    "issued_on" DATE,
    "overdue_at" TIMESTAMPTZ,
    "issued_at" TIMESTAMPTZ,
    "snapshot" JSONB,
    "subtotal_cents" BIGINT NOT NULL DEFAULT 0,
    "tax_cents" BIGINT NOT NULL DEFAULT 0,
    "total_cents" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_price_cents" BIGINT NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "tax_code_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "source_invoice_id" UUID,
    "job_item_id" UUID,
    "dimensions" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_tax_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "tax_code_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "taxable_cents" BIGINT NOT NULL,
    "tax_cents" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "invoice_tax_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT,
    "method" TEXT NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "surcharge_cents" BIGINT NOT NULL DEFAULT 0,
    "card_brand" TEXT,
    "card_last4" TEXT,
    "card_funding" TEXT,
    "received_at" TIMESTAMPTZ NOT NULL,
    "received_on" DATE NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "provider_ref" TEXT,
    "amount_cents" BIGINT NOT NULL,
    "surcharge_cents" BIGINT NOT NULL DEFAULT 0,
    "refunded_at" TIMESTAMPTZ NOT NULL,
    "refunded_on" DATE NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "direction" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "template" TEXT,
    "job_id" UUID,
    "customer_id" UUID,
    "to" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provider_ref" TEXT,
    "error" TEXT,
    "queue_job_id" UUID,
    "sent_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_templates" (
    "id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminders_sent" (
    "id" UUID NOT NULL,
    "subject_kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reminders_sent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_job_id_idx" ON "invoices"("job_id");

-- CreateIndex
CREATE INDEX "invoices_customer_id_idx" ON "invoices"("customer_id");

-- CreateIndex
CREATE INDEX "invoices_credited_invoice_id_idx" ON "invoices"("credited_invoice_id");

-- CreateIndex
CREATE INDEX "invoice_lines_invoice_id_idx" ON "invoice_lines"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_tax_lines_invoice_id_tax_code_id_key" ON "invoice_tax_lines"("invoice_id", "tax_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_ref_key" ON "payments"("provider_ref");

-- CreateIndex
CREATE INDEX "payments_invoice_id_idx" ON "payments"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_provider_ref_key" ON "refunds"("provider_ref");

-- CreateIndex
CREATE INDEX "refunds_payment_id_idx" ON "refunds"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_id_key" ON "webhook_events"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_queue_job_id_key" ON "messages"("queue_job_id");

-- CreateIndex
CREATE INDEX "messages_job_id_created_at_idx" ON "messages"("job_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_templates_channel_key_key" ON "message_templates"("channel", "key");

-- CreateIndex
CREATE UNIQUE INDEX "reminders_sent_subject_kind_subject_id_key_key" ON "reminders_sent"("subject_kind", "subject_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "customers_stripe_customer_id_key" ON "customers"("stripe_customer_id");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_quote_revision_id_fkey" FOREIGN KEY ("quote_revision_id") REFERENCES "quote_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credited_invoice_id_fkey" FOREIGN KEY ("credited_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_source_invoice_id_fkey" FOREIGN KEY ("source_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_job_item_id_fkey" FOREIGN KEY ("job_item_id") REFERENCES "job_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_tax_lines" ADD CONSTRAINT "invoice_tax_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_tax_lines" ADD CONSTRAINT "invoice_tax_lines_tax_code_id_fkey" FOREIGN KEY ("tax_code_id") REFERENCES "tax_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written below (CHECKs, triggers, seed row, views), as in 0005 and 0007. ──

ALTER TABLE "invoices"
    ADD CONSTRAINT "invoices_kind_check" CHECK ("kind" IN ('deposit', 'progress', 'final', 'credit')),
    ADD CONSTRAINT "invoices_percent_bp_check" CHECK ("percent_bp" BETWEEN 1 AND 10000),
    ADD CONSTRAINT "invoices_credit_check" CHECK (("kind" = 'credit') = ("credited_invoice_id" IS NOT NULL)),
    ADD CONSTRAINT "invoices_issued_check" CHECK ("issued_at" IS NULL OR ("number" IS NOT NULL AND "issued_on" IS NOT NULL AND "snapshot" IS NOT NULL)),
    ADD CONSTRAINT "invoices_due_check" CHECK ("kind" = 'credit' OR "issued_at" IS NULL OR ("due_on" IS NOT NULL AND "overdue_at" IS NOT NULL)),
    ADD CONSTRAINT "invoices_credit_total_check" CHECK ("kind" <> 'credit' OR "total_cents" <= 0),
    ADD CONSTRAINT "invoices_total_check" CHECK ("total_cents" = "subtotal_cents" + "tax_cents");

ALTER TABLE "invoice_lines"
    ADD CONSTRAINT "invoice_lines_qty_check" CHECK ("qty" > 0),
    ADD CONSTRAINT "invoice_lines_amount_check" CHECK ("amount_cents" = "unit_price_cents" * "qty");

ALTER TABLE "payments"
    ADD CONSTRAINT "payments_provider_check" CHECK ("provider" IN ('stripe', 'manual')),
    ADD CONSTRAINT "payments_method_check" CHECK ("method" IN ('card', 'cash', 'cheque', 'etransfer', 'other')),
    ADD CONSTRAINT "payments_card_funding_check" CHECK ("card_funding" IN ('credit', 'debit', 'prepaid', 'unknown')),
    ADD CONSTRAINT "payments_amount_check" CHECK ("amount_cents" > 0),
    ADD CONSTRAINT "payments_surcharge_cents_check" CHECK ("surcharge_cents" >= 0),
    ADD CONSTRAINT "payments_provider_ref_check" CHECK ("provider" = 'manual' OR "provider_ref" IS NOT NULL),
    -- Canadian card rules: a surcharge only on a credit card (spec §6 item 6).
    ADD CONSTRAINT "payments_surcharge_check" CHECK ("surcharge_cents" = 0 OR "card_funding" = 'credit');

ALTER TABLE "refunds"
    ADD CONSTRAINT "refunds_amount_check" CHECK ("amount_cents" > 0),
    ADD CONSTRAINT "refunds_surcharge_cents_check" CHECK ("surcharge_cents" >= 0);

ALTER TABLE "messages"
    ADD CONSTRAINT "messages_direction_check" CHECK ("direction" IN ('out', 'in')),
    ADD CONSTRAINT "messages_channel_check" CHECK ("channel" IN ('email', 'sms')),
    ADD CONSTRAINT "messages_status_check" CHECK ("status" IN ('queued', 'sent', 'failed', 'received', 'skipped'));

ALTER TABLE "message_templates"
    ADD CONSTRAINT "message_templates_channel_check" CHECK ("channel" IN ('email', 'sms'));

INSERT INTO "numbering_sequences" ("id", "kind", "prefix", "updated_at")
VALUES (gen_random_uuid(), 'CREDIT', 'CN-', now())
ON CONFLICT ("kind") DO NOTHING;

-- An issued document never changes: corrections are credit notes, refunds or reversing entries.
-- Row bookkeeping (version, updated_at, created_by) may still change.
CREATE FUNCTION "invoice_issued_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."issued_at" IS NULL THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice % is issued and immutable', OLD."id";
    END IF;
    IF (NEW."job_id", NEW."customer_id", NEW."kind", NEW."number", NEW."quote_revision_id", NEW."option_id",
        NEW."percent_bp", NEW."credited_invoice_id", NEW."presentation", NEW."terms", NEW."notes", NEW."due_on",
        NEW."issued_on", NEW."overdue_at", NEW."issued_at", NEW."snapshot", NEW."subtotal_cents", NEW."tax_cents",
        NEW."total_cents")
       IS DISTINCT FROM
       (OLD."job_id", OLD."customer_id", OLD."kind", OLD."number", OLD."quote_revision_id", OLD."option_id",
        OLD."percent_bp", OLD."credited_invoice_id", OLD."presentation", OLD."terms", OLD."notes", OLD."due_on",
        OLD."issued_on", OLD."overdue_at", OLD."issued_at", OLD."snapshot", OLD."subtotal_cents", OLD."tax_cents",
        OLD."total_cents") THEN
        RAISE EXCEPTION 'invoice % is issued and immutable', OLD."id";
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER "invoices_issued_immutable" BEFORE UPDATE OR DELETE ON "invoices"
    FOR EACH ROW EXECUTE FUNCTION "invoice_issued_immutable"();

-- Lines and tax rows follow their invoice. The issue flow writes them first and sets issued_at last.
CREATE FUNCTION "invoice_child_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ids uuid[] := '{}';
BEGIN
    IF TG_OP <> 'INSERT' THEN ids := ids || OLD."invoice_id"; END IF;
    IF TG_OP <> 'DELETE' THEN ids := ids || NEW."invoice_id"; END IF;
    IF EXISTS (SELECT 1 FROM "invoices" WHERE "id" = ANY(ids) AND "issued_at" IS NOT NULL) THEN
        RAISE EXCEPTION 'invoice is issued and immutable: % refused on %', TG_OP, TG_TABLE_NAME;
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "invoice_lines_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines"
    FOR EACH ROW EXECUTE FUNCTION "invoice_child_immutable"();
CREATE TRIGGER "invoice_tax_lines_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "invoice_tax_lines"
    FOR EACH ROW EXECUTE FUNCTION "invoice_child_immutable"();

CREATE FUNCTION "money_rows_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% are append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER "payments_append_only" BEFORE UPDATE OR DELETE ON "payments"
    FOR EACH ROW EXECUTE FUNCTION "money_rows_append_only"();
CREATE TRIGGER "refunds_append_only" BEFORE UPDATE OR DELETE ON "refunds"
    FOR EACH ROW EXECUTE FUNCTION "money_rows_append_only"();

-- Balance = total − paid − credited, computed by the caller (and in v_job_progress).
CREATE VIEW "v_invoice_balance" AS
SELECT i."id" AS "invoice_id", i."job_id", i."customer_id", i."kind", i."issued_at", i."overdue_at", i."total_cents",
  COALESCE((SELECT sum(p."amount_cents") FROM "payments" p WHERE p."invoice_id" = i."id"), 0)
    - COALESCE((SELECT sum(r."amount_cents") FROM "refunds" r JOIN "payments" p ON p."id" = r."payment_id"
                WHERE p."invoice_id" = i."id"), 0) AS "paid_cents",
  COALESCE((SELECT -sum(c."total_cents") FROM "invoices" c
            WHERE c."credited_invoice_id" = i."id" AND c."issued_at" IS NOT NULL), 0) AS "credited_cents"
FROM "invoices" i;

-- Every 0007 column unchanged; the three Phase 9 placeholders now come from issued invoices.
CREATE OR REPLACE VIEW "v_job_progress" AS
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
  (SELECT min(b."issued_at") FROM "v_invoice_balance" b
     WHERE b."job_id" = j."id" AND b."kind" <> 'credit' AND b."issued_at" IS NOT NULL) AS "invoiced_at",
  -- shortcut: a final invoice credited to zero with nothing paid leaves paid_at NULL (the job stays INVOICED); fine for one owner.
  (SELECT CASE WHEN bool_or(b."kind" = 'final') AND sum(b."total_cents" - b."paid_cents" - b."credited_cents") <= 0
     THEN (SELECT max(p."received_at") FROM "payments" p JOIN "invoices" i2 ON i2."id" = p."invoice_id" WHERE i2."job_id" = j."id") END
     FROM "v_invoice_balance" b
     WHERE b."job_id" = j."id" AND b."kind" <> 'credit' AND b."issued_at" IS NOT NULL) AS "paid_at",
  (SELECT min(b."overdue_at") FROM "v_invoice_balance" b
     WHERE b."job_id" = j."id" AND b."kind" <> 'credit' AND b."issued_at" IS NOT NULL
       AND b."total_cents" - b."paid_cents" - b."credited_cents" > 0 AND b."overdue_at" <= now()) AS "invoice_overdue_since"
FROM "jobs" j;

-- Phase 11's ledger (read through billing/index.ts). Names come from the frozen snapshot.
CREATE VIEW "v_billing_documents" AS
SELECT i."id", i."number", i."kind", i."issued_on", i."due_on", j."number" AS "job_number",
  i."snapshot"->'customer'->>'name' AS "customer_name", ci."number" AS "credited_number",
  i."subtotal_cents", i."tax_cents", i."total_cents"
FROM "invoices" i
JOIN "jobs" j ON j."id" = i."job_id"
LEFT JOIN "invoices" ci ON ci."id" = i."credited_invoice_id"
WHERE i."issued_at" IS NOT NULL;

CREATE VIEW "v_billing_tax_lines" AS
SELECT t."invoice_id" AS "document_id", i."number", i."issued_on", t."code" AS "tax_code", t."name", t."rate_bp",
  t."taxable_cents", t."tax_cents"
FROM "invoice_tax_lines" t
JOIN "invoices" i ON i."id" = t."invoice_id"
WHERE i."issued_at" IS NOT NULL;

CREATE VIEW "v_billing_payments" AS
SELECT p."id", 'payment' AS "kind", p."received_on" AS "on", i."number" AS "invoice_number",
  i."snapshot"->'customer'->>'name' AS "customer_name", p."method", p."amount_cents", p."surcharge_cents", p."provider_ref"
FROM "payments" p JOIN "invoices" i ON i."id" = p."invoice_id"
UNION ALL
SELECT r."id", 'refund', r."refunded_on", i."number",
  i."snapshot"->'customer'->>'name', p."method", -r."amount_cents", -r."surcharge_cents", r."provider_ref"
FROM "refunds" r JOIN "payments" p ON p."id" = r."payment_id" JOIN "invoices" i ON i."id" = p."invoice_id";
