# Price sheets for import tests (SYNTHETIC)

**Everything here is made up:** the suppliers, part numbers and prices. These are test fixtures for the per-supplier import profiles (plan rows Q6b and 2.2a–c). Do not use them as real prices. Each sheet uses a different format on purpose, so the importer is exercised the way real suppliers will exercise it.

| File                                             | Format                                                              | What it tests                                                                                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prairie-glass-supply_2026-q4_glass-grid.csv`    | CSV, glass **grid** with thickness down and type across, in $/sq ft | Title rows above the header; `N/A` cells; a second "FABRICATION" table in the same file (units LF/EA, hole size bands); a footer note with the minimum of 3 sq ft per lite and rounding up to the next ¼ sq ft; `3/8"` thickness parsing |
| `northline-hardware_2026_price-list.csv`         | CSV, SKU list                                                       | List price vs net price (import the net one); `$1,245.00` thousands separator; mixed units `EA` / `PC` / `LIN FT` / `L/F` / `KIT`; a blank row; a `DISC` (discontinued) row that should be reported, not imported                        |
| `bow-river-glass_2026_price-book.xlsx`           | XLSX, **metric**, 2 sheets                                          | Merged title cell; header on row 4; thickness in mm (`10.38` laminated); prices per m² and per metre that need converting to sq ft and lin ft; a min-area note; numeric cells, not strings                                               |
| `chinook-shower-hardware_2026-12_dealer-net.pdf` | PDF table over **2 pages**                                          | A header row repeated on page 2; a footer line on every page; descriptions that wrap over two lines; `½`, `°` and `"` characters; units `ea` / `pr` / `set` / `kit`                                                                      |

Spot-check values for tests:

- Prairie, 3/8" clear: $18.60/sq ft. Prairie hinge notch: $24.00 each.
- Northline `NH-PUL-08-BN`: net $44.95. `NH-SLD-BARN-72`: net $829.00. `NH-WMH-135-BN`: discontinued.
- Bow River `BR-CLR-10T`: $198.00/m², which is $18.39/sq ft (1 m² = 10.7639 sq ft, half-even to the cent). Bow River `FAB-POL`: $7.95/m, which is $2.42/lin ft.
- Chinook `CSH-6002`: $745.50 per kit. The table has 39 data rows across both pages.
