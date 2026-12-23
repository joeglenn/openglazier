import type { RawTable } from '@openglazier/pricing';
import { readCsv, readPdf, readXlsx } from '../../modules/catalog/readers.js';

/** CPU-bound work run in the Piscina pool. Later phases add entries (design.solve, dxf.write …). */
export interface CpuTasks {
  readonly 'selftest.echo': { readonly in: string; readonly out: string };
  readonly 'selftest.spin': { readonly in: { readonly ms: number }; readonly out: null };
  readonly 'sheet.parse': {
    readonly in: {
      readonly source: 'csv' | 'xlsx' | 'pdf';
      readonly bytes: Uint8Array;
      readonly pdfColumnsX?: readonly number[] | undefined;
    };
    readonly out: readonly RawTable[];
  };
}

export const cpuTaskImpls: {
  readonly [K in keyof CpuTasks]: (
    i: CpuTasks[K]['in'],
  ) => CpuTasks[K]['out'] | Promise<CpuTasks[K]['out']>;
} = {
  'selftest.echo': (s) => s,
  'selftest.spin': ({ ms }) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Busy on purpose: a truly CPU-bound task for the timeout test.
    }
    return null;
  },
  'sheet.parse': ({ source, bytes, pdfColumnsX }) =>
    source === 'csv'
      ? readCsv(bytes)
      : source === 'xlsx'
        ? readXlsx(bytes)
        : readPdf(bytes, pdfColumnsX),
};
