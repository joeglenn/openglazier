-- AlterTable: the owner's hardware profile (rule overrides + hardware); new designs pin it in their rules.
ALTER TABLE "instance_settings" ADD COLUMN "hardware_profile" JSONB;
