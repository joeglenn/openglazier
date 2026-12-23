-- AlterTable
ALTER TABLE "designs" ADD COLUMN     "install_notes" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "is_template" BOOLEAN NOT NULL DEFAULT false;
