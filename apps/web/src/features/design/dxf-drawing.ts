import type { Diagnostic } from '@openglazier/core/geometry';
import { parseLength } from '@openglazier/core/units';
import type { Path } from '@openglazier/render';

export interface Location {
  readonly x: number;
  readonly y: number;
  readonly severity: Diagnostic['severity'];
}

/** Codes whose message names a point "at <x>, <y>" in file coordinates. */
const LOCATED = new Set(['DXF_OPEN_LOOP', 'DXF_CORNER_EXTENDED']);
const AT = / at (.+?), (.+?)(?:[:;]|\.$)/;

/**
 * The points open-loop and corner diagnostics name, in ticks.
 * shortcut: read from the message text (the contract's Diagnostic has no point); give
 * Diagnostic a `point` if a third located code appears.
 */
export function locationsOf(
  diagnostics: readonly Pick<Diagnostic, 'code' | 'message' | 'severity'>[],
): Location[] {
  return diagnostics.flatMap(({ code, message, severity }) => {
    const m = LOCATED.has(code) ? AT.exec(message) : null;
    const [x, y] = [m?.[1], m?.[2]].map((t) => (t === undefined ? null : parseLength(t, 'in')));
    return x?.ok && y?.ok ? [{ x: x.value.ticks, y: y.value.ticks, severity }] : [];
  });
}

/** SVG y runs down; ours runs up. */
const pt = (x: number, y: number) => `${String(Math.round(x))} ${String(Math.round(-y))}`;

/**
 * The file as drawn, one colour per layer role, with a ring at each located diagnostic.
 * Coordinates are ticks: the drawing units × `ticksPerUnit`.
 */
export function drawDxfSvg(
  paths: readonly Path[],
  roles: Readonly<Record<string, string>>,
  ticksPerUnit: number,
  at: readonly Location[],
): string {
  const xs = at.map((l) => l.x);
  const ys = at.map((l) => l.y);
  const els = paths.map((p) => {
    const v = p.points.map((q) => ({ x: q.x * ticksPerUnit, y: q.y * ticksPerUnit, b: q.bulge }));
    const ends = p.closed && v[0] ? [...v, v[0]] : v;
    let d = '';
    ends.forEach((q, i) => {
      xs.push(q.x);
      ys.push(q.y);
      const prev = ends[i - 1];
      if (!prev) d = `M ${pt(q.x, q.y)}`;
      else if (prev.b === 0) d += ` L ${pt(q.x, q.y)}`;
      else {
        const chord = Math.hypot(q.x - prev.x, q.y - prev.y);
        const r = String(Math.round((chord * (1 + prev.b ** 2)) / (4 * Math.abs(prev.b))));
        // y is flipped, so a counter-clockwise arc (bulge > 0) is SVG's positive sweep.
        const flags = `${Math.abs(prev.b) > 1 ? '1' : '0'} ${prev.b > 0 ? '1' : '0'}`;
        d += ` A ${r} ${r} 0 ${flags} ${pt(q.x, q.y)}`;
      }
    });
    return `<path class="${roles[p.layer] ?? 'ignore'}" d="${d}${p.closed ? ' Z' : ''}"/>`;
  });
  if (xs.length === 0) return '';
  // Not Math.min(...xs): a 200 000-vertex file overflows the call's argument limit.
  const lo = (a: number[]) => a.reduce((m, v) => (v < m ? v : m));
  const hi = (a: number[]) => a.reduce((m, v) => (v > m ? v : m));
  const [x0, x1, y0, y1] = [lo(xs), hi(xs), lo(ys), hi(ys)];
  const size = Math.max(x1 - x0, y1 - y0, 1);
  const pad = size * 0.06;
  const r = String(Math.round(size * 0.03));
  const rings = at.map(
    (l) =>
      `<circle class="${l.severity}" cx="${String(Math.round(l.x))}" cy="${String(Math.round(-l.y))}" r="${r}"/>`,
  );
  const view = [x0 - pad, -y1 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad].map((n) =>
    String(Math.round(n)),
  );
  const style =
    'path,circle{fill:none;stroke-width:2px;vector-effect:non-scaling-stroke}' +
    '.outline{stroke:#0b3d4f}.holes{stroke:#1c7ed6}.cutouts{stroke:#e8590c}' +
    '.ignore{stroke:#adb5bd;stroke-dasharray:4 3}' +
    '.error{stroke:#e03131;stroke-width:3px;fill:#e0313133}' +
    '.warning{stroke:#f08c00;stroke-width:3px;fill:#f08c0033}';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.join(' ')}"><style>${style}</style>${els.join('')}${rings.join('')}</svg>`;
}
