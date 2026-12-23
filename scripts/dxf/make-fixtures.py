"""Writes the SYNTHETIC DXF import fixtures with ezdxf (an independent writer).

Usage (from the repo root; see fixtures/dxf/README.md):
  docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/w -w /w python:3.12-slim \
    sh -c 'pip install -q --root-user-action=ignore ezdxf==1.4.5 && python scripts/dxf/make-fixtures.py fixtures/dxf'

TODO(real-data): replace or join these with real Flexijet / Proliner exports when the owner sends them.
"""

import io
import math
import re
import pathlib
import sys

import ezdxf

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
INCH, MM = 1, 4


def new(version="R2000", units=INCH):
    doc = ezdxf.new(version)
    doc.header["$INSUNITS"] = units
    return doc, doc.modelspace()


def save(doc, name):
    # ezdxf stamps save times and a fresh GUID; pin them so regenerating gives the same bytes.
    buf = io.StringIO()
    doc.write(buf)
    text = re.sub(r"(\$TD\w+\n 40\n)[0-9.]+", r"\g<1>0.0", buf.getvalue())
    text = re.sub(r"(GUID\n  2\n)\{[^}]+\}", r"\1{00000000-0000-0000-0000-000000000000}", text)
    text = re.sub(r"1\.4\.5 @ \S+", "1.4.5 @ 2026-01-01T00:00:00+00:00", text)
    (out / name).write_text(text)
    print("wrote", name)


# 36" x 60" arch-top lite, a 1/2" hole and a 4" x 8" cut-out, on three layers.
doc, msp = new()
msp.add_lwpolyline(
    [(0, 0, 0), (36, 0, 0), (36, 60, 1 / 3), (0, 60, 0)],
    format="xyb", close=True, dxfattribs={"layer": "GLASS"},
)
msp.add_circle((18, 6), 0.25, dxfattribs={"layer": "HOLES"})
msp.add_lwpolyline([(14, 20), (22, 20), (22, 24), (14, 24)], close=True, dxfattribs={"layer": "CUTOUTS"})
save(doc, "lwpoly-arch-in.dxf")

# R12 POLYLINE 600 x 400 mm with one 50 mm corner radius and no $INSUNITS.
doc = ezdxf.new("R12")
if "$INSUNITS" in doc.header:
    del doc.header["$INSUNITS"]
b = math.tan(math.radians(22.5))
doc.modelspace().add_polyline2d(
    [(0, 0, 0), (600, 0, 0), (600, 350, b), (550, 400, 0), (0, 400, 0)],
    format="xyb", close=True, dxfattribs={"layer": "0"},
)
save(doc, "polyline-r12-mm.dxf")

# Lines & arcs (Proliner "Lines & Arcs"): A = 600 x 400 from reversed, shuffled LINEs whose ends
# are 0.01 mm off, with an inner 100 x 50 LINE rectangle; B = 300 x 300 at x 700 with an ARC top.
doc, msp = new(units=MM)
e = 0.01
for s, t in [((600, 400 + e), (600, 0)), ((0, 0), (0, 400 - e)), ((600 - e, 0), (0, 0)), ((0, 400), (600, 400))]:
    msp.add_line(s, t, dxfattribs={"layer": "A"})
for s, t in [((250, 175), (350, 175)), ((350, 175), (350, 225)), ((350, 225), (250, 225)), ((250, 225), (250, 175))]:
    msp.add_line(s, t, dxfattribs={"layer": "A"})
msp.add_line((700, 0), (1000, 0), dxfattribs={"layer": "B"})
msp.add_line((1000, 0), (1000, 300), dxfattribs={"layer": "B"})
msp.add_arc((850, 300), 150, 0, 180, dxfattribs={"layer": "B"})
msp.add_line((700, 300), (700, 0), dxfattribs={"layer": "B"})
save(doc, "lines-arcs-mm.dxf")

# A 10" quarter-round: two LINEs and an exact rational quadratic SPLINE arc.
doc, msp = new()
msp.add_line((0, 0), (10, 0))
msp.add_line((0, 10), (0, 0))
msp.add_rational_spline([(10, 0), (10, 10), (0, 10)], [1, math.sqrt(0.5), 1], degree=2)
save(doc, "spline-in.dxf")

# Block PANE (10 x 20 + a 1/2" hole at (2,2)) inserted plain, and at (30,0) rotated 90 and mirrored.
doc, msp = new()
pane = doc.blocks.new("PANE")
pane.add_lwpolyline([(0, 0), (10, 0), (10, 20), (0, 20)], close=True)
pane.add_circle((2, 2), 0.25)
msp.add_blockref("PANE", (0, 0), dxfattribs={"layer": "GLASS"})
msp.add_blockref("PANE", (30, 0), dxfattribs={"layer": "GLASS", "rotation": 90, "xscale": -1})
save(doc, "insert-mirror-in.dxf")

# Proliner "Reverse Extrusion Direction": every entity has OCS normal (0,0,-1), so OCS x is WCS -x.
doc, msp = new(units=MM)
rev = {"extrusion": (0, 0, -1)}
msp.add_lwpolyline([(0, 0), (600, 0), (600, 400), (0, 400)], close=True, dxfattribs={"layer": "GLASS", **rev})
msp.add_circle((100, 50), 6, dxfattribs={"layer": "HOLES", **rev})
save(doc, "reverse-extrusion-mm.dxf")

# FlexiCAD shower style: each measured edge is its own open polyline; the corner at (10,10) is
# short by 1/8" on the right edge and 3/8" on the top edge.
doc, msp = new()
for pts in [[(0, 0), (10, 0)], [(10, 0), (10, 9.875)], [(9.625, 10), (0, 10)], [(0, 10), (0, 0)]]:
    msp.add_lwpolyline(pts, dxfattribs={"layer": "EDGES"})
save(doc, "open-corner-in.dxf")

# A FlexiCAD export of a wall without "Project elements to Z=0": the outline is in a vertical plane.
doc, msp = new()
msp.add_lwpolyline([(0, 0), (10, 0), (10, 20), (0, 20)], close=True, dxfattribs={"extrusion": (1, 0, 0)})
save(doc, "vertical-plane-in.dxf")

# lwpoly-arch-in.dxf cut in the middle of the GLASS LWPOLYLINE.
text = (out / "lwpoly-arch-in.dxf").read_text()
at = text.index("AcDbPolyline")
(out / "corrupt-truncated.dxf").write_text(text[: at + 60])
print("wrote corrupt-truncated.dxf")
