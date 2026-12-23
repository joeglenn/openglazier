-- A hardware PO line's cut length: one SKU can come in several lengths (refresh matches both).
ALTER TABLE "po_lines" ADD COLUMN "length_ticks" INTEGER;
