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
    const [p1, p2] = await readPdf(load('chinook-shower-hardware_2026-12_dealer-net.pdf'), COLUMNS);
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
});
