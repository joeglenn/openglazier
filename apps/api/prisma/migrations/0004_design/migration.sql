-- CreateTable
CREATE TABLE "designs" (
    "id" UUID NOT NULL,
    "module_id" TEXT NOT NULL,
    "module_version" INTEGER NOT NULL,
    "input" JSONB NOT NULL,
    "rules" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "result_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,

    CONSTRAINT "designs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "design_revisions" (
    "id" UUID NOT NULL,
    "design_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "module_version" INTEGER NOT NULL,
    "input" JSONB NOT NULL,
    "result_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "design_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "designs_updated_at_idx" ON "designs"("updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "design_revisions_design_id_version_key" ON "design_revisions"("design_id", "version");

-- AddForeignKey
ALTER TABLE "design_revisions" ADD CONSTRAINT "design_revisions_design_id_fkey" FOREIGN KEY ("design_id") REFERENCES "designs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

