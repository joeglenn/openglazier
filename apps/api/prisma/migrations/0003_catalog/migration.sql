-- CreateEnum
CREATE TYPE "supplier_kind" AS ENUM ('glass', 'hardware', 'both');

-- CreateEnum
CREATE TYPE "price_book_status" AS ENUM ('draft', 'active', 'retired');

-- CreateEnum
CREATE TYPE "price_unit" AS ENUM ('sqft', 'linft', 'each', 'hour');

-- CreateEnum
CREATE TYPE "import_run_status" AS ENUM ('previewed', 'committed', 'discarded');

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email_orders" TEXT,
    "kind" "supplier_kind" NOT NULL,
    "lead_days" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "glass_products" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "glass_type" TEXT NOT NULL,
    "thickness_ticks" INTEGER NOT NULL,
    "tempered" BOOLEAN NOT NULL DEFAULT true,
    "laminated" BOOLEAN NOT NULL DEFAULT false,
    "low_iron" BOOLEAN NOT NULL DEFAULT false,
    "igu_spec" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "glass_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hardware_items" (
    "id" UUID NOT NULL,
    "supplier_id" UUID,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "finish" TEXT NOT NULL DEFAULT '',
    "geometry" JSONB NOT NULL DEFAULT '{}',
    "weight_rating_g" INTEGER,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "reorder_point" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "hardware_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hardware_styles" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "module_id" TEXT NOT NULL,
    "mapping" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "hardware_styles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cutout_defs" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "shape" JSONB NOT NULL DEFAULT '{}',
    "template_diagram_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "cutout_defs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_books" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "price_book_status" NOT NULL,
    "effective_from" TIMESTAMPTZ NOT NULL,
    "source_import_run_id" UUID,
    "min_billable" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID,

    CONSTRAINT "price_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_book_lines" (
    "id" UUID NOT NULL,
    "price_book_id" UUID NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_key" TEXT NOT NULL,
    "unit" "price_unit" NOT NULL,
    "cost_cents" BIGINT NOT NULL,
    "min_qty" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "price_book_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_profiles" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "profile" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "import_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_runs" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "profile_version" INTEGER NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "status" "import_run_status" NOT NULL,
    "summary" JSONB NOT NULL,
    "diff" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "errors" JSONB NOT NULL,
    "min_billable" JSONB,
    "base_price_book_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "glass_products_supplier_id_glass_type_thickness_ticks_key" ON "glass_products"("supplier_id", "glass_type", "thickness_ticks");

-- CreateIndex
CREATE UNIQUE INDEX "hardware_items_sku_key" ON "hardware_items"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "hardware_styles_name_key" ON "hardware_styles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "cutout_defs_name_key" ON "cutout_defs"("name");

-- CreateIndex
CREATE UNIQUE INDEX "price_books_source_import_run_id_key" ON "price_books"("source_import_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_books_supplier_id_version_key" ON "price_books"("supplier_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "price_book_lines_price_book_id_target_kind_target_key_key" ON "price_book_lines"("price_book_id", "target_kind", "target_key");

-- CreateIndex
CREATE UNIQUE INDEX "import_profiles_name_key" ON "import_profiles"("name");

-- CreateIndex
CREATE INDEX "import_runs_profile_id_file_key_idx" ON "import_runs"("profile_id", "file_key");

-- AddForeignKey
ALTER TABLE "glass_products" ADD CONSTRAINT "glass_products_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hardware_items" ADD CONSTRAINT "hardware_items_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_source_import_run_id_fkey" FOREIGN KEY ("source_import_run_id") REFERENCES "import_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_book_lines" ADD CONSTRAINT "price_book_lines_price_book_id_fkey" FOREIGN KEY ("price_book_id") REFERENCES "price_books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_profiles" ADD CONSTRAINT "import_profiles_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "import_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- At most one active price book per supplier.
CREATE UNIQUE INDEX "price_books_one_active_per_supplier" ON "price_books"("supplier_id") WHERE "status" = 'active';

-- Seed: GST 5% (I11). Provincial codes are added in Settings.
INSERT INTO "tax_codes" ("id", "code", "name", "rate_bp", "updated_at") VALUES
    (gen_random_uuid(), 'GST', 'GST 5%', 500, now())
ON CONFLICT ("code") DO NOTHING;
