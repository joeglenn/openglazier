import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dxf, dxfFile, line, lwpoly, section, type Pair } from './dxf-text.test-support.js';
import { toPaths } from './entities.js';
import { DxfReadError } from './errors.js';
import { readGroups } from './groups.js';

const read = (text: string) => toPaths(readGroups(text));

const valid = dxfFile(
  [
    ...lwpoly('GLASS', [
      [0, 0],
      [36, 0],
      [36, 60, 1 / 3],
      [0, 60],
    ]),
    ...line('L', 0, 0, 1, 1),
  ],
  {
    insUnits: 1,
  },
);
const truncatedInsideEntities = valid.slice(0, valid.indexOf('36\n20\n60'));
const manyLines = (n: number) => Array.from({ length: n }, (_, i) => line('L', i, 0, i, 1)).flat();
const fiftyThousandAndOneLines = dxfFile(manyLines(50_001));
const insertOf = (name: string): Pair[] => [
  [0, 'INSERT'],
  [8, 'L'],
  [2, name],
  [10, 0],
  [20, 0],
];
const blockOf1000LinesInserted1000Times = dxfFile(
  Array.from({ length: 1000 }, () => insertOf('B')).flat(),
  { blocks: { B: manyLines(1000) } },
);
const lwpolyOf200001Vertices = dxfFile(
  ([[0, 'LWPOLYLINE']] as Pair[]).concat(
    Array.from({ length: 200_001 }, (_, i): Pair[] => [
      [10, i],
      [20, 0],
    ]).flat(),
  ),
);
// 10 INSERTs per block, 6 levels deep, of an empty block: a million INSERTs and no leaf entity.
const insertFanOut = dxfFile(insertOf('B0'), {
  blocks: Object.fromEntries(
    Array.from({ length: 7 }, (_, i) => [
      `B${String(i)}`,
      i === 6 ? [] : Array.from({ length: 10 }, () => insertOf(`B${String(i + 1)}`)).flat(),
    ]),
  ),
});
const blockThatInsertsItself = dxfFile(insertOf('SELF'), { blocks: { SELF: insertOf('SELF') } });
const nestedNine = dxfFile(insertOf('B0'), {
  blocks: Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`B${String(i)}`, insertOf(`B${String(i + 1)}`)]),
  ),
});

describe('readGroups', () => {
  it.each([
    ['', 'DXF_EMPTY'],
    ['\uFEFF \r\n', 'DXF_EMPTY'],
    ['AC1032\u0000\u0000\u0000', 'DXF_IS_DWG'],
    ['AutoCAD Binary DXF\r\n\u001a\u0000', 'DXF_BINARY_UNSUPPORTED'],
    [dxf([0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], ['x1', '0']), 'DXF_CORRUPT'],
    [dxf([0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], [10, 'abc'], [0, 'ENDSEC']), 'DXF_CORRUPT'],
    [dxf([0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], [10, ''], [0, 'ENDSEC']), 'DXF_CORRUPT'],
    [truncatedInsideEntities, 'DXF_CORRUPT'],
    ['0\nSECTION\n2\nENTITIES\n0', 'DXF_CORRUPT'],
    [dxf([0, 'LINE']), 'DXF_CORRUPT'],
    [dxf([0, 'SECTION'], [0, 'ENDSEC']), 'DXF_CORRUPT'],
    [dxf([0, 'SECTION'], [2, 'ENTITIES'], [0, 'EOF']), 'DXF_CORRUPT'],
    ['x'.repeat(10 * 2 ** 20 + 1), 'DXF_TOO_BIG'],
    [fiftyThousandAndOneLines, 'DXF_TOO_BIG'],
    [blockOf1000LinesInserted1000Times, 'DXF_TOO_BIG'],
    [nestedNine, 'DXF_TOO_BIG'],
    [lwpolyOf200001Vertices, 'DXF_TOO_BIG'],
    [insertFanOut, 'DXF_TOO_BIG'],
    [blockThatInsertsItself, 'DXF_BLOCK_RECURSION'],
  ])('whole-file failure %#', (text, code) => {
    expect(() => read(text)).toThrow(expect.objectContaining({ code }));
  });

  it('names the line of a bad group code and of a bad value', () => {
    expect(() =>
      readGroups(dxf([0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], ['x1', '0'])),
    ).toThrow('line 7: group code "x1" is not a number');
    expect(() =>
      read(dxf(...section('ENTITIES', [0, 'LINE'], [8, 'A'], [10, 'abc']), [0, 'EOF'])),
    ).toThrow('line 10: value "abc" is not a number');
  });

  it('reads $INSUNITS, blocks with their base point, CRLF and padded codes', () => {
    const text = dxf(
      ...section('HEADER', [9, '$ACADVER'], [1, 'AC1015'], [9, '$INSUNITS'], [70, 4]),
      ...section('TABLES', [0, 'TABLE'], [2, 'LAYER'], [0, 'ENDTAB']),
      ...section('BLOCKS', [0, 'BLOCK'], [2, 'P'], [10, 5], [20, 6], ...line('0', 0, 0, 1, 0), [
        0,
        'ENDBLK',
      ]),
      ...section('ENTITIES', ...line('A', 0, 0, 1, 0)),
      [0, 'EOF'],
    )
      .replaceAll('\n', '\r\n')
      .replaceAll('\r\n0\r\n', '\r\n  0\r\n');
    const f = readGroups(text);
    expect(f.insUnits).toBe(4);
    expect(f.blocks.get('P')?.base).toEqual({ x: 5, y: 6 });
    expect(f.blocks.get('P')?.entities.map((e) => e.type)).toEqual(['LINE']);
    expect(f.entities).toHaveLength(1);
    expect(readGroups(dxfFile([])).insUnits).toBeUndefined();
  });

  it('ignores declared counts: a LWPOLYLINE claiming 1e9 vertices reads the 3 it has', () => {
    const text = dxfFile(
      lwpoly('A', [
        [0, 0],
        [1, 0],
        [0, 1],
      ]).map(([c, v]) => (c === 90 ? [90, 1e9] : [c, v])),
    );
    expect(read(text).paths[0]?.points).toHaveLength(3);
  });

  it('fuzz: any string either reads or throws DxfReadError, nothing else', async () => {
    const readsOrTyped = (text: string) => {
      try {
        read(text);
      } catch (e) {
        expect(e).toBeInstanceOf(DxfReadError);
      }
    };
    await fc.assert(fc.property(fc.string(), readsOrTyped));
    await fc.assert(
      fc.property(fc.nat(valid.length), fc.nat(40), fc.string(), (at, cut, junk) => {
        readsOrTyped(valid.slice(0, at) + junk + valid.slice(at + cut));
      }),
    );
  });
});
