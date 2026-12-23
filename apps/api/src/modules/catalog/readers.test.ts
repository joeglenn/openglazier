import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS, readCsv, readPdf, readXlsx, SheetReadError } from './readers.js';

const FIXTURES = join(import.meta.dirname, '../../../../../fixtures/price-sheets');
const load = (f: string) => readFileSync(join(FIXTURES, f));

describe('readCsv', () => {
  it('keeps blank rows as [] and numbers rows by file line, even past a quoted newline', () => {
    const [t] = readCsv(Buffer.from('a,b\n\n"two\nlines",c\nd,e\n'));
    expect(t?.rows).toEqual([['a', 'b'], [], ['two\nlines', 'c'], ['d', 'e']]);
    expect(t?.sourceRows).toEqual([1, 2, 3, 5]);
  });

  it('rejects a file over the byte cap', () => {
    expect(() => readCsv(new Uint8Array(LIMITS.bytes + 1))).toThrow(SheetReadError);
  });

  it('rejects more rows than the row cap', () => {
    expect(() => readCsv(Buffer.from('x\n'.repeat(LIMITS.rows + 1)))).toThrow(/rows/);
  });
});

describe('readXlsx', () => {
  it('numeric cells keep their exact text; the merged title is in its top-left cell', async () => {
    const [glass] = await readXlsx(load('bow-river-glass_2026_price-book.xlsx'));
    expect(glass?.rows[0]?.[0]).toBe('Bow River Glass & Mirror - Price Book 2026 (SYNTHETIC)');
    expect(glass?.rows[0]?.slice(1)).toEqual(['', '', '', '']);
    expect(glass?.rows[10]?.slice(0, 4)).toEqual([
      'BR-LAM-1010',
      'Laminated 10.38 clear',
      '10.38',
      '228.9',
    ]);
    expect(glass?.sourceRows[10]).toBe(11);
  });

  it('rejects a zip whose entries claim to unpack past the cap (zip bomb)', async () => {
    // One central-directory entry declaring a 4 GiB file, then the end-of-central-directory record.
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt32LE(0xffffffff, 24);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(46, 12);
    eocd.writeUInt32LE(0, 16);
    await expect(readXlsx(Buffer.concat([cd, eocd]))).rejects.toThrow(/unpack/);
  });
});

describe('readPdf', () => {
  const COLUMNS = [45, 115, 365, 460, 500];

  it('groups text into rows and columns and joins wrapped descriptions onto their row', async () => {
    const [p1, p2] = await readPdf(load('chinook-shower-hardware_2026-12_dealer-net.pdf'), {
      columnsX: COLUMNS,
    });
    const row = p1?.rows.find((r) => r[0] === 'CSH-1001');
    expect(row).toEqual([
      'CSH-1001',
      'Heavy duty wall-to-glass hinge, 5½" x 3", for 3/8" and 1/2" glass',
      'Polished Chrome',
      'ea',
      '$88.40',
    ]);
    expect(p2?.rows.at(-1)?.[0]).toMatch(/Page 2$/);
    expect(p2?.rows.find((r) => r[0] === 'CSH-1003-2')?.[1]).toBe('Glass-to-glass hinge, 180°');
  });

  it('without columns, each text item is a cell in x order', async () => {
    const [p1] = await readPdf(load('chinook-shower-hardware_2026-12_dealer-net.pdf'));
    expect(p1?.rows.find((r) => r[0] === 'CSH-6002')).toEqual([
      'CSH-6002',
      'Sliding system, bypass, 3/8" glass, 60" opening',
      'Matte Black',
      'kit',
      '$745.50',
    ]);
  });

  // SYNTHETIC one-page sheet: a thickness label centred in a merged cell, between full-width rules.
  const text = (x: number, y: number, s: string) => `BT /F1 9 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
  const MERGED = tinyPdf(
    [
      text(50, 710, 'Thick'),
      text(110, 710, 'Type'),
      text(210, 710, 'Price'),
      '30 704 300 1 re f', // rule under the header
      text(110, 695, 'Clear'),
      text(210, 695, '2.00'),
      text(50, 686, '3mm'),
      text(110, 683, 'Bronze'),
      text(210, 683, '3.00'),
      '100 679 200 1 re f', // a row line that does not cross the merged column
      'q 30 679 300 1 re W n Q', // a clip path draws nothing
      text(110, 671, 'Mirror'),
      text(210, 671, '4.00'),
      '30 666 300 1 re f',
      text(110, 655, 'Clear'),
      text(210, 655, '5.00'),
      text(50, 652, '6mm'),
      '30 640 300 1 re f',
    ].join('\n'),
  );
  const layout = { columnsX: [40, 100, 200], spanColumns: [0] };

  it('a merged cell’s label lands on every row between the rules round it', async () => {
    const [p1] = await readPdf(MERGED, layout);
    expect(p1?.rows).toEqual([
      ['Thick', 'Type', 'Price'],
      ['3mm', 'Clear', '2.00'],
      ['3mm', '', ''],
      ['3mm', 'Bronze', '3.00'],
      ['3mm', 'Mirror', '4.00'],
      ['6mm', 'Clear', '5.00'],
      ['6mm', '', ''],
    ]);
  });

  it('rowTolerancePt puts text a few points off the baseline on that row', async () => {
    const [p1] = await readPdf(MERGED, { ...layout, rowTolerancePt: 4 });
    expect(p1?.rows.slice(1)).toEqual([
      ['3mm', 'Clear', '2.00'],
      ['3mm', 'Bronze', '3.00'],
      ['3mm', 'Mirror', '4.00'],
      ['6mm', 'Clear', '5.00'],
    ]);
  });
});

/** A one-page PDF with Helvetica as F1 and `content` as its content stream (ASCII only). */
function tinyPdf(content: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${String(i + 1)} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
