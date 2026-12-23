-- CreateTable
CREATE TABLE "dxf_import_profiles" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "profile" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "dxf_import_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "panel_library" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "piece" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "panel_library_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dxf_import_profiles_name_key" ON "dxf_import_profiles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "panel_library_name_key" ON "panel_library"("name");

