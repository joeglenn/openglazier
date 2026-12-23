"""Audits DXF files with ezdxf, a reader independent of ours.

Usage: python scripts/dxf/audit.py [files...]
Default: every packages/render/src/dxf/__golden__/*.dxf and fixtures/dxf/*.dxf except corrupt-*.
Exits 1 on a read failure, any recover or audit error, or any audit fix.
"""

import pathlib
import sys

import ezdxf
from ezdxf import recover

files = [pathlib.Path(f) for f in sys.argv[1:]] or sorted(
    [*pathlib.Path("packages/render/src/dxf/__golden__").glob("*.dxf"),
     *(f for f in pathlib.Path("fixtures/dxf").glob("*.dxf") if not f.name.startswith("corrupt-"))]
)
if not files:
    sys.exit("no DXF files found; run from the repo root")

failed = False
for f in files:
    problems = []
    try:
        ezdxf.readfile(f)
        doc, structure = recover.readfile(f)
        for auditor in (structure, doc.audit()):  # recover checks the structure, audit the entities
            problems += [f"error {e.code}: {e.message}" for e in auditor.errors]
            problems += [f"fix {e.code}: {e.message}" for e in auditor.fixes]
    except Exception as e:  # any read failure is a finding
        problems.append(f"{type(e).__name__}: {e}")
    if problems:
        failed = True
        print(f"{f}: FAIL", *problems, sep="\n  ")
    else:
        print(f"{f}: OK ({len(doc.modelspace())} entities)")
sys.exit(1 if failed else 0)
