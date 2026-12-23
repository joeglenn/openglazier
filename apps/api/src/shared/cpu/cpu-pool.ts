import { Piscina } from 'piscina';
import { DomainError, type ErrorDetails } from '../errors.js';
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

/** A DomainError thrown in a worker, as worker.ts sends it back. */
const isDomainCause = (
  c: unknown,
): c is { readonly domainError: string; readonly details?: ErrorDetails } =>
  typeof c === 'object' && c !== null && 'domainError' in c && typeof c.domainError === 'string';

// Source under tsx in tests, compiled dist/shared/cpu/worker.js in production.
const FROM_SOURCE = import.meta.url.endsWith('.ts');
const WORKER = new URL(FROM_SOURCE ? './worker.ts' : './worker.js', import.meta.url);
// From source, the workspace packages the tasks import must resolve to source too.
const SOURCE_ARGV = FROM_SOURCE ? ['--conditions', '@openglazier/source'] : [];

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
    ...(opts.execArgv && { execArgv: [...SOURCE_ARGV, ...opts.execArgv] }),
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
        const cause: unknown = err instanceof Error ? err.cause : undefined;
        if (isDomainCause(cause) && err instanceof Error)
          throw new DomainError(cause.domainError, err.message, cause.details);
        throw err;
      }
    },
    destroy: () => pool.destroy(),
  };
}
