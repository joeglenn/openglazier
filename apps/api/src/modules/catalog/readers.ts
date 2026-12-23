import type { RawTable } from '@openglazier/pricing';
import { parse } from 'csv-parse/sync';
import {
  getDocument,
  OPS,
  VerbosityLevel,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import readXlsxFile from 'read-excel-file/node';
import { DomainError } from '../../shared/errors.js';

/** Supplier price sheets run in the CpuPool (task `sheet.parse`); these caps bound hostile files. */
export const LIMITS = {
  bytes: 10 * 2 ** 20,
  unzippedBytes: 100 * 2 ** 20,
  tables: 20,
  rows: 20_000,
} as const;

export class SheetReadError extends DomainError {
  constructor(reason: string, options?: ErrorOptions) {
    super('SHEET_UNREADABLE', reason, undefined, options);
  }
}

const capped = (rows: string[][], sourceRows: number[], origin: RawTable['origin']): RawTable => {
  if (rows.length > LIMITS.rows) throw new SheetReadError(`more than ${LIMITS.rows} rows`);
  return { rows, sourceRows, origin };
};
const numbered = (rows: string[][], origin: RawTable['origin']) =>
  capped(
    rows,
    rows.map((_, i) => i + 1),
    origin,
  );

function checkSize(bytes: Uint8Array) {
  if (bytes.byteLength > LIMITS.bytes) {
    throw new SheetReadError(`the file is over ${LIMITS.bytes / 2 ** 20} MiB`);
  }
}

function unreadable(kind: string, err: unknown): never {
  if (err instanceof SheetReadError) throw err;
  throw new SheetReadError(`the ${kind} file cannot be read`, { cause: err });
}

/** One table; blank lines stay as `[]` and each row keeps its 1-based file line. */
export function readCsv(bytes: Uint8Array): RawTable[] {
  checkSize(bytes);
  let records: { record: string[]; info: { lines: number } }[];
  try {
    // shortcut: UTF-8 only (bad bytes become U+FFFD); sniff Windows-1252 when a real sheet needs it.
    records = parse(Buffer.from(bytes), {
      bom: true,
      info: true,
      relax_column_count: true,
      skip_empty_lines: false,
      to: LIMITS.rows + 1,
    }) as unknown as typeof records; // the typings do not model `info: true`
  } catch (err) {
    unreadable('CSV', err);
  }
  const rows = records.map(({ record }) => (record.length === 1 && record[0] === '' ? [] : record));
  // info.lines is the record's last line; a quoted newline makes a record span several.
  const firstLines = records.map((_, i) => (i === 0 ? 1 : (records[i - 1]?.info.lines ?? 0) + 1));
  return [capped(rows, firstLines, {})];
}

/**
 * Sums the uncompressed sizes the zip central directory declares, so a zip bomb is refused before
 * it is inflated. shortcut: trusts the declared sizes; cap the inflater itself if a lying archive
 * is ever a real threat.
 */
function checkUnzippedSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SheetReadError('the XLSX file is not a zip archive');
  let at = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = view.getUint16(eocd + 10, true); n > 0; n--) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) {
      throw new SheetReadError('the XLSX zip directory is corrupt');
    }
    total += view.getUint32(at + 24, true);
    if (total > LIMITS.unzippedBytes) {
      throw new SheetReadError(
        `the XLSX would unpack to over ${LIMITS.unzippedBytes / 2 ** 20} MiB`,
      );
    }
    at +=
      46 +
      view.getUint16(at + 28, true) +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
}

/** One table per sheet. Merged cells hold their value in the top-left cell; numbers keep their exact text. */
export async function readXlsx(bytes: Uint8Array): Promise<RawTable[]> {
  checkSize(bytes);
  checkUnzippedSize(bytes);
  try {
    const sheets = await readXlsxFile(Buffer.from(bytes), { parseNumber: (s: string) => s });
    if (sheets.length > LIMITS.tables)
      throw new SheetReadError(`more than ${LIMITS.tables} sheets`);
    return sheets.map(({ sheet, data }) =>
      numbered(
        data.map((row) =>
          row.map((v) =>
            v === null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v),
          ),
        ),
        { sheet },
      ),
    );
  } catch (err) {
    unreadable('XLSX', err);
  }
}

interface Item {
  readonly str: string;
  readonly x: number;
  readonly y: number;
}
/** A painted path's bounding box (pt). */
interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** How a profile reads a PDF page; see `ImportProfile` (`pdfColumnsX`, `pdfRowTolerancePt`, `pdfSpanColumns`). */
export interface PdfLayout {
  readonly columnsX?: readonly number[] | undefined;
  readonly rowTolerancePt?: number | undefined;
  readonly spanColumns?: readonly number[] | undefined;
}

/** The profile's PDF settings as the reader takes them. */
export const pdfLayout = (p: {
  readonly pdfColumnsX?: readonly number[] | undefined;
  readonly pdfRowTolerancePt?: number | undefined;
  readonly pdfSpanColumns?: readonly number[] | undefined;
}): PdfLayout => ({
  columnsX: p.pdfColumnsX,
  rowTolerancePt: p.pdfRowTolerancePt,
  spanColumns: p.pdfSpanColumns,
});

/**
 * Text items → rows (same baseline ± the tolerance, top to bottom) → cells. With `columnsX` each item
 * lands in the last column whose left edge it reaches; a span column's single label between two
 * painted rules crossing it is copied onto the other rows there; then a row with an empty first
 * column is a wrapped line joined onto the row above. Without it, each item is a cell in x order.
 */
function pageRows(items: readonly Item[], layout: PdfLayout, rules: readonly Box[]): string[][] {
  const { columnsX } = layout;
  const tolerance = layout.rowTolerancePt ?? 2;
  const lines: Item[][] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (line?.[0] !== undefined && Math.abs(line[0].y - it.y) <= tolerance) line.push(it);
    else lines.push([it]);
  }
  if (columnsX === undefined)
    return lines.map((l) => l.sort((a, b) => a.x - b.x).map((it) => it.str));

  const lineCells = lines.map((line) => {
    const cells = columnsX.map(() => '');
    for (const it of line.sort((a, b) => a.x - b.x)) {
      const c = Math.max(
        0,
        columnsX.findLastIndex((x) => x <= it.x),
      );
      cells[c] = cells[c] ? `${cells[c]} ${it.str}` : it.str;
    }
    return cells;
  });
  for (const c of layout.spanColumns ?? []) {
    const [left, right] = [columnsX[c], columnsX[c + 1]];
    if (left === undefined || right === undefined) continue;
    const edges = rules.filter((r) => r.x0 <= left && r.x1 >= right).flatMap((r) => [r.y0, r.y1]);
    const band = lines.map((l) => edges.filter((e) => e > (l[0]?.y ?? 0)).length);
    const labels = new Map<number, string[]>();
    lineCells.forEach((cells, i) => {
      const [b, s] = [band[i] ?? 0, cells[c] ?? ''];
      if (s !== '') labels.set(b, [...(labels.get(b) ?? []), s]);
    });
    lineCells.forEach((cells, i) => {
      const found = labels.get(band[i] ?? 0);
      if (found?.length === 1) cells[c] = found[0] ?? '';
    });
  }

  const rows: string[][] = [];
  for (const cells of lineCells) {
    const above = rows.at(-1);
    if (cells[0] === '' && above) {
      cells.forEach((s, c) => {
        if (s) above[c] = above[c] ? `${above[c]} ${s}` : s;
      });
    } else rows.push(cells);
  }
  return rows;
}

/** Bounding boxes of the page's painted paths (rules, cell fills); clip paths draw nothing. */
async function paintedBoxes(page: PDFPageProxy): Promise<Box[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const boxes: Box[] = [];
  fnArray.forEach((fn, i) => {
    if (fn !== OPS.constructPath) return;
    // pdf.js 5+: [paint op, path data, [minX, minY, maxX, maxY]].
    const [paint, , box] = argsArray[i] as [number, unknown, ArrayLike<number> | null];
    const [x0, y0, x1, y1] = box ? Array.from(box) : [];
    // shortcut: ignores `cm` transforms (spreadsheet exports draw in page space); apply the CTM if a sheet needs it.
    if (
      paint !== OPS.endPath &&
      x0 !== undefined &&
      y0 !== undefined &&
      x1 !== undefined &&
      y1 !== undefined
    )
      boxes.push({ x0, y0, x1, y1 });
  });
  return boxes;
}

/** One table per page; see `pageRows` for how text becomes cells. */
export async function readPdf(bytes: Uint8Array, layout: PdfLayout = {}): Promise<RawTable[]> {
  checkSize(bytes);
  const task = getDocument({
    data: new Uint8Array(bytes), // pdf.js takes ownership of (detaches) the buffer it is given
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > LIMITS.tables) throw new SheetReadError(`more than ${LIMITS.tables} pages`);
    const tables: RawTable[] = [];
    for (let page = 1; page <= doc.numPages; page++) {
      const p = await doc.getPage(page);
      const { items } = await p.getTextContent();
      const text = items.flatMap((it) =>
        'str' in it && it.str.trim() !== ''
          ? [{ str: it.str.trim(), x: Number(it.transform[4]), y: Number(it.transform[5]) }]
          : [],
      );
      const rules = layout.spanColumns?.length ? await paintedBoxes(p) : [];
      tables.push(numbered(pageRows(text, layout, rules), { page }));
    }
    return tables;
  } catch (err) {
    unreadable('PDF', err);
  } finally {
    await task.destroy();
  }
}
