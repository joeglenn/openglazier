import { afterAll, describe, expect, it } from 'vitest';
import { CpuTimeoutError, createCpuPool } from './cpu-pool.js';

// The test loads worker.ts from source, so the worker thread needs the tsx loader.
const pool = createCpuPool({ maxThreads: 2, execArgv: ['--import', import.meta.resolve('tsx')] });
afterAll(() => pool.destroy());

describe('CpuPool', () => {
  it('runs a task on a worker thread', async () => {
    expect(await pool.run('selftest.echo', 'hi')).toBe('hi');
  });

  it('kills a runaway task at the timeout and keeps serving', async () => {
    await expect(
      pool.run('selftest.spin', { ms: 5_000 }, { timeoutMs: 100 }),
    ).rejects.toBeInstanceOf(CpuTimeoutError);
    expect(await pool.run('selftest.echo', 'after')).toBe('after');
  });
});
