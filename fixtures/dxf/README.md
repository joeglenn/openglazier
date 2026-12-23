# DXF import fixtures (SYNTHETIC)

Every file here is **SYNTHETIC**: written by `scripts/dxf/make-fixtures.py` with ezdxf 1.4.5, an
independent DXF writer, so the reader is not only tested against our own writer. They imitate what a
Flexijet (FlexiCAD) or Prodim Proliner export can contain; see the research section of
`docs/plans/phase-05b-flat-glass-and-dxf-import.md`.

TODO(real-data): add real Flexijet / Proliner exports from the owner (spec §10 IN-3) next to these.

Regenerate (from the repo root; the output is byte-for-byte stable):

```bash
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/w -w /w python:3.12-slim \
  sh -c 'pip install -q --root-user-action=ignore ezdxf==1.4.5 && python scripts/dxf/make-fixtures.py fixtures/dxf'
```

1" = 8128 ticks, 1 mm = 320 ticks.

| File                       | Content                                                                                                                                                                                                | Spot values                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `lwpoly-arch-in.dxf`       | R2000, `$INSUNITS` 1; GLASS: closed LWPOLYLINE (0,0)(36,0)(36,60 b ⅓)(0,60); HOLES: CIRCLE (18,6) r ¼; CUTOUTS: LWPOLYLINE rect (14,20)–(22,24)                                                        | outer (0,0)(292608,0)(292608,487680 b ⅓)(0,487680); hole (146304,48768) Ø 4064; cut-out (113792,162560)–(178816,195072)          |
| `polyline-r12-mm.dxf`      | R12 POLYLINE 2D, 600 × 400 mm, corner (600,400) r 50 mm (bulge tan 22.5°), no `$INSUNITS`                                                                                                              | units unknown; as mm, bbox 192000 × 128000                                                                                       |
| `lines-arcs-mm.dxf`        | R2000, mm. A: 600 × 400 from 4 reversed, shuffled LINEs, three ends 0.01 mm off, plus an inner 100 × 50 LINE rect at (250,175). B: 300 × 300 at x 700 with an ARC top, centre (850,300) r 150, 0°→180° | A's corners within 4 ticks of (0,0)(192000,0)(192000,128000)(0,128000); cut-out at (80000,56000), 32000 × 16000; B's top bulge 1 |
| `spline-in.dxf`            | a 10" quarter-round: 2 LINEs + a rational quadratic SPLINE (weights 1, √½, 1)                                                                                                                          | the spline stays within 127 ticks of r 10"; `DXF_SPLINE_APPROXIMATED`                                                            |
| `insert-mirror-in.dxf`     | block PANE (10 × 20 rect + CIRCLE (2,2) r ¼) inserted at (0,0), and at (30,0) rotated 90° with xscale −1                                                                                               | the second copy spans x 10…30, y −10…0 and its hole is at (28,−2): 2" from its right and top edges (146304, 65024 re-origined)   |
| `reverse-extrusion-mm.dxf` | Proliner "Reverse Extrusion Direction": LWPOLYLINE 600 × 400 and CIRCLE (100,50) r 6, both with OCS normal (0,0,−1), mm                                                                                | WCS outline x −600…0; hole centre (−100, 50)                                                                                     |
| `open-corner-in.dxf`       | FlexiCAD shower style: a 10" square as 4 open per-edge LWPOLYLINEs; at corner (10,10) the right edge stops ⅛" short and the top edge ⅜" short                                                          | ends (10, 9⅞) and (9⅝, 10), 0.395" apart                                                                                         |
| `vertical-plane-in.dxf`    | LWPOLYLINE with OCS normal (1,0,0): a wall exported without "Project elements to Z=0"                                                                                                                  | `DXF_NOT_FLAT`                                                                                                                   |
| `corrupt-truncated.dxf`    | `lwpoly-arch-in.dxf` cut in the middle of the GLASS LWPOLYLINE                                                                                                                                         | `DXF_CORRUPT`                                                                                                                    |
