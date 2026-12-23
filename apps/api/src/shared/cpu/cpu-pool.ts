import { Piscina } from 'piscina';
import { DomainError } from '../errors.js';
import type { CpuTasks } from './tasks.js';

export interface CpuPool {
  run<K extends keyof CpuTasks>(
    task: K,
    input: CpuTasks[K]['in'],
    opts?: { readonly timeoutMs?: number },
  ): Promise<CpuTasks[K]['out']>;
  destroy(): Promise<void>;
}

export class CpuTimeoutError extends DomainError {
  constructor(task: string, timeoutMs: number) {
    super('CPU_TIMEOUT', `${task} took longer than ${timeoutMs} ms`, { task, timeoutMs });
  }
}

// Source under tsx in tests, compiled dist/shared/cpu/worker.js in production.
const WORKER = new URL(
  import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js',
  import.meta.url,
);

export function createCpuPool(opts: {
  readonly maxThreads: number;
  readonly idleTimeoutMs?: number;
  readonly execArgv?: readonly string[];
}): CpuPool {
  const pool = new Piscina({
    filename: WORKER.href,
    minThreads: 0,
    maxThreads: opts.maxThreads,
    idleTimeout: opts.idleTimeoutMs ?? 30_000,
    // Unset means the threads inherit the parent's flags (e.g. tsx in dev).
    ...(opts.execArgv && { execArgv: [...opts.execArgv] }),
  });
  return {
    async run(task, input, { timeoutMs = 5_000 } = {}) {
      try {
        return (await pool.run(
          { task, input },
          { signal: AbortSignal.timeout(timeoutMs) },
        )) as Awaited<ReturnType<CpuPool['run']>>;
      } catch (err) {
        // Piscina terminates the thread running an aborted task, so a runaway loop dies too.
        if (err instanceof Error && err.name === 'AbortError')
          throw new CpuTimeoutError(task, timeoutMs);
        throw err;
      }
    },
    destroy: () => pool.destroy(),
  };
}
