import {
  resultHash,
  type DesignResult,
  type Panel,
  type SolveContext,
} from '@openglazier/core/design-engine';
import { DESIGN_MODULES, solveById } from '@openglazier/core/design-modules';
import type { RawTable } from '@openglazier/pricing';
import { drawPanelSvg, writeDxf, type DrawingOptions, type DxfOptions } from '@openglazier/render';
import { readCsv, readPdf, readXlsx } from '../../modules/catalog/readers.js';

/** CPU-bound work run in the Piscina pool; the context's Maps cross the thread by structured clone. */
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
  readonly 'design.solve': {
    readonly in: {
      readonly moduleId: keyof typeof DESIGN_MODULES;
      readonly input: unknown;
      readonly ctx: SolveContext;
    };
    readonly out: {
      readonly result: DesignResult;
      readonly hash: string;
      readonly moduleVersion: number;
    };
  };
  readonly 'svg.draw': {
    readonly in: { readonly panel: Panel; readonly opts: DrawingOptions };
    readonly out: string;
  };
  readonly 'dxf.write': {
    readonly in: { readonly panels: readonly Panel[]; readonly opts: DxfOptions };
    readonly out: string;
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
  'design.solve': ({ moduleId, input, ctx }) => {
    const result = solveById(moduleId, input, ctx);
    return { result, hash: resultHash(result), moduleVersion: DESIGN_MODULES[moduleId].version };
  },
  'svg.draw': ({ panel, opts }) => drawPanelSvg(panel, opts),
  'dxf.write': ({ panels, opts }) => writeDxf(panels, opts),
};
