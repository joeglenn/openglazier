import type { Vec2 } from '@openglazier/core/geometry';
import { DXF_LIMITS, DxfReadError } from './errors.js';

/** One `0 TYPE` record and the groups after it; `line` is the 1-based line of its `0`. */
export interface RawEntity {
  readonly type: string;
  readonly line: number;
  readonly groups: readonly (readonly [number, string])[];
}

export interface DxfBlock {
  readonly base: Vec2;
  readonly entities: readonly RawEntity[];
}

export interface DxfFile {
  readonly insUnits: number | undefined;
  readonly entities: readonly RawEntity[];
  readonly blocks: ReadonlyMap<string, DxfBlock>;
}

const corrupt = (line: number, why: string) =>
  new DxfReadError('DXF_CORRUPT', `line ${String(line)}: ${why}`);

const tooBig = (what: string) => new DxfReadError('DXF_TOO_BIG', `The file has more than ${what}.`);

/** Group `i` of `e` as a finite number; anything else is DXF_CORRUPT with its line. */
export function numAt(e: RawEntity, i: number): number {
  const v = e.groups[i]?.[1] ?? '';
  const n = v === '' ? NaN : Number(v);
  if (!Number.isFinite(n)) {
    throw corrupt(e.line + 2 * i + 3, `value ${JSON.stringify(v.slice(0, 20))} is not a number`);
  }
  return n;
}

/** The first group `code` of `e` as a number, or `fallback` when absent. */
export function num(e: RawEntity, code: number, fallback = 0): number {
  const i = e.groups.findIndex(([c]) => c === code);
  return i < 0 ? fallback : numAt(e, i);
}

export const str = (e: RawEntity, code: number): string =>
  e.groups.find(([c]) => c === code)?.[1] ?? '';

/**
 * Reads ASCII DXF text into sections, blocks and raw entities. Throws DxfReadError only.
 * shortcut: no $DWGCODEPAGE handling; only layer names carry text, so a 1252 name shows as U+FFFD.
 */
export function readGroups(text: string): DxfFile {
  // UTF-16 length ≤ UTF-8 bytes, so this is lenient; the api caps the raw upload bytes.
  if (text.length > DXF_LIMITS.bytes) throw tooBig(`${String(DXF_LIMITS.bytes / 2 ** 20)} MiB`);
  const src = text.replace(/^\uFEFF/, '');
  if (src.trim() === '') throw new DxfReadError('DXF_EMPTY', 'The file is empty.');
  if (src.startsWith('AutoCAD Binary DXF')) {
    throw new DxfReadError(
      'DXF_BINARY_UNSUPPORTED',
      'This is a binary DXF; export it again as ASCII DXF.',
    );
  }
  if (/^AC10\d\d/.test(src)) {
    throw new DxfReadError('DXF_IS_DWG', 'This is a DWG file; export it again as DXF.');
  }
  const lines = src.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();

  let at = 0;
  const next = (): readonly [number, string, number] | undefined => {
    if (at >= lines.length) return undefined;
    const line = at + 1;
    const code = (lines[at] ?? '').trim();
    if (!/^-?\d+$/.test(code)) {
      throw corrupt(line, `group code ${JSON.stringify(code.slice(0, 20))} is not a number`);
    }
    if (at + 1 >= lines.length) throw corrupt(line, 'the file ends after a group code');
    const value = (lines[at + 1] ?? '').trim();
    at += 2;
    return [Number(code), value, line];
  };

  let entityCount = 0;
  let vertexCount = 0;
  /** A section's leading groups (the HEADER's variables) and its records, up to ENDSEC. */
  const section = (nameLine: number, counted: boolean) => {
    const headGroups: (readonly [number, string])[] = [];
    const head: RawEntity = { type: '', line: nameLine, groups: headGroups };
    const records: RawEntity[] = [];
    let groups = headGroups;
    for (;;) {
      const p = next();
      if (!p) throw corrupt(lines.length, 'the file ends inside a section (truncated?)');
      const [code, value, line] = p;
      if (code !== 0) {
        groups.push([code, value]);
        continue;
      }
      if (value === 'ENDSEC') return { head, records };
      if (value === 'EOF' || value === 'SECTION') throw corrupt(line, `${value} inside a section`);
      if (counted && value === 'VERTEX' && ++vertexCount > DXF_LIMITS.vertices) {
        throw tooBig(`${String(DXF_LIMITS.vertices)} vertices`);
      }
      if (counted && value !== 'VERTEX' && ++entityCount > DXF_LIMITS.entities) {
        throw tooBig(`${String(DXF_LIMITS.entities)} entities`);
      }
      groups = [];
      records.push({ type: value, line, groups });
    }
  };

  let insUnits: number | undefined;
  let entities: readonly RawEntity[] = [];
  const blocks = new Map<string, DxfBlock>();
  for (let p = next(); p && !(p[0] === 0 && p[1] === 'EOF'); p = next()) {
    if (p[0] !== 0 || p[1] !== 'SECTION') {
      throw corrupt(p[2], `expected a SECTION, found group ${String(p[0])} ${p[1].slice(0, 20)}`);
    }
    const name = next();
    if (name?.[0] !== 2) throw corrupt(p[2], 'a SECTION without a name');
    const { head, records } = section(name[2], name[1] === 'ENTITIES' || name[1] === 'BLOCKS');
    if (name[1] === 'HEADER') {
      const i = head.groups.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
      if (i >= 0 && head.groups[i + 1]?.[0] === 70) insUnits = numAt(head, i + 1);
    } else if (name[1] === 'ENTITIES') {
      entities = records;
    } else if (name[1] === 'BLOCKS') {
      let block: { name: string; base: Vec2; entities: RawEntity[] } | undefined;
      for (const r of records) {
        if (r.type === 'BLOCK') {
          block = { name: str(r, 2), base: { x: num(r, 10), y: num(r, 20) }, entities: [] };
        } else if (r.type === 'ENDBLK') {
          if (block) blocks.set(block.name, block);
          block = undefined;
        } else {
          block?.entities.push(r);
        }
      }
    }
  }
  return { insUnits, entities, blocks };
}
