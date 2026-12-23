/** CPU-bound work run in the Piscina pool. Later phases add entries (design.solve, dxf.write …). */
export interface CpuTasks {
  readonly 'selftest.echo': { readonly in: string; readonly out: string };
  readonly 'selftest.spin': { readonly in: { readonly ms: number }; readonly out: null };
}

export const cpuTaskImpls: {
  readonly [K in keyof CpuTasks]: (i: CpuTasks[K]['in']) => CpuTasks[K]['out'];
} = {
  'selftest.echo': (s) => s,
  'selftest.spin': ({ ms }) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Busy on purpose: a truly CPU-bound task for the timeout test.
    }
    return null;
  },
};
