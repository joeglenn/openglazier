import type {
  CutoutDef,
  GlassProduct,
  HardwareItem,
  HardwareStyle,
  ImportProfileDto,
  ImportRun,
  PriceBookDto,
  PriceBookLineDto,
  Supplier,
  TaxCodeDto,
} from '@openglazier/contracts';
import {
  bowRiverProfile,
  chinookProfile,
  ImportProfileRules,
  northlineProfile,
  prairieProfile,
  SAMPLE_BOOK,
} from '@openglazier/pricing';

/**
 * SYNTHETIC catalogue state for the MSW mock api, in its own localStorage key so the auth mock
 * (db.ts) stays untouched. Mirrors the api's SAMPLE seed (modules/catalog/sample-catalog.ts).
 */
export interface CatalogDb {
  suppliers: Supplier[];
  glass: GlassProduct[];
  hardware: HardwareItem[];
  cutouts: CutoutDef[];
  styles: HardwareStyle[];
  taxCodes: TaxCodeDto[];
  profiles: ImportProfileDto[];
  books: PriceBookDto[];
  runs: (ImportRun & { lines: PriceBookLineDto[]; basePriceBookId: string | null })[];
}

export const MOCK_CATALOG_KEY = 'og-mock-catalog';

const id = () => crypto.randomUUID();
const line = (
  targetKind: PriceBookLineDto['targetKind'],
  targetKey: string,
  unit: PriceBookLineDto['unit'],
  cents: string,
): PriceBookLineDto => ({ targetKind, targetKey, unit, cost: { cents } });

function freshCatalog(): CatalogDb {
  const sample = [
    ['SAMPLE – Prairie Glass Supply', 'glass', 'SYNTHETIC – Prairie glass grid', prairieProfile],
    ['SAMPLE – Northline Hardware', 'hardware', 'SYNTHETIC – Northline hardware', northlineProfile],
    [
      'SAMPLE – Bow River Glass & Mirror',
      'glass',
      'SYNTHETIC – Bow River metric book',
      bowRiverProfile,
    ],
    [
      'SAMPLE – Chinook Shower Hardware',
      'hardware',
      'SYNTHETIC – Chinook dealer net PDF',
      chinookProfile,
    ],
  ] as const;
  const suppliers: Supplier[] = [
    ...sample,
    ['SAMPLE – Generic Hardware & Extras', 'hardware'] as const,
  ].map(([name, kind]) => ({
    id: id(),
    version: 0,
    name,
    kind,
    emailOrders: null,
    leadDays: 0,
  }));
  const prairie = suppliers[0]?.id ?? '';
  const glass = (glassType: string, thicknessTicks: number): GlassProduct => ({
    id: id(),
    version: 0,
    supplierId: prairie,
    glassType,
    thicknessTicks,
    tempered: true,
    laminated: false,
    lowIron: glassType === 'low-iron',
    iguSpec: null,
  });
  const lines = [
    line('glass', 'clear|3048', 'sqft', '1120'),
    line('glass', 'clear|4064', 'sqft', '2610'),
    line('glass', 'low-iron|3048', 'sqft', '2375'),
    line('glass', 'low-iron|4064', 'sqft', '3440'),
    line('process', 'edge:flat-polish', 'linft', '235'),
    line('process', 'edge:pencil', 'linft', '205'),
    line('process', 'hole:upto-1in', 'each', '810'),
    line('process', 'hole:1in-2in', 'each', '1210'),
    line('process', 'notch:hinge', 'each', '1100'),
    line('process', 'cutout:outlet', 'each', '3100'),
    line('process', 'clip:corner', 'each', '575'),
  ];
  const extras = SAMPLE_BOOK.lines
    .filter((l) => !lines.some((p) => p.targetKind === l.targetKind && p.targetKey === l.targetKey))
    .map((l) => line(l.targetKind, l.targetKey, l.unit, l.cost.cents.toString()));
  return {
    suppliers,
    glass: [
      glass('clear', 3048),
      glass('clear', 4064),
      glass('low-iron', 3048),
      glass('low-iron', 4064),
    ],
    hardware: [],
    cutouts: [],
    styles: [],
    taxCodes: [{ id: id(), version: 0, code: 'GST', name: 'GST 5%', rateBp: '500', active: true }],
    profiles: sample.map(([, , name, profile], i) => ({
      id: id(),
      version: 0,
      supplierId: suppliers[i]?.id ?? '',
      name,
      profile: ImportProfileRules.parse(profile),
    })),
    books: [
      {
        id: id(),
        supplierId: prairie,
        version: 1,
        status: 'active',
        effectiveFrom: '2026-07-01T00:00:00.000Z',
        sourceImportRunId: null,
        minBillable: { minSqftQuarters: 12, roundUpToQuarter: true },
        lineCount: lines.length,
        lines,
      },
      {
        id: id(),
        supplierId: suppliers[4]?.id ?? '',
        version: 1,
        status: 'active',
        effectiveFrom: '2026-07-01T00:00:00.000Z',
        sourceImportRunId: null,
        minBillable: null,
        lineCount: extras.length,
        lines: extras,
      },
    ],
    runs: [],
  };
}

export function loadCatalog(): CatalogDb {
  const raw = localStorage.getItem(MOCK_CATALOG_KEY);
  return raw === null ? freshCatalog() : (JSON.parse(raw) as CatalogDb);
}

export function saveCatalog(db: CatalogDb): void {
  localStorage.setItem(MOCK_CATALOG_KEY, JSON.stringify(db));
}

/** The catalogue mock, saved so its seeded ids (GST, the SAMPLE book) stay put across reads. */
export function savedCatalog(): CatalogDb {
  const c = loadCatalog();
  saveCatalog(c);
  return c;
}
