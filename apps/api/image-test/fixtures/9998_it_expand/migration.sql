-- Image tests only (upgrade.test.ts, host.test.ts): an expand migration, which the previous image runs on.
ALTER TABLE "customers" ADD COLUMN "it_expand" TEXT;
