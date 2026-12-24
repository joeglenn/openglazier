-- Image tests only: a contract migration (a rename), which the previous image refuses.
ALTER TABLE "customers" RENAME COLUMN "it_expand" TO "it_renamed";
