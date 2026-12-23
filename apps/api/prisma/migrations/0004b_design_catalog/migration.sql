-- AlterTable: owner-editable names, and the price books each design is priced from (pinned at creation).
ALTER TABLE "designs" ADD COLUMN "name" TEXT NOT NULL DEFAULT 'Untitled design',
ADD COLUMN "catalog" JSONB;
