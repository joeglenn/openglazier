import { DEFAULT_RULES, resultHash, type SolveContext } from '@openglazier/core/design-engine';
import { TEMPLATE_20x30, solveById } from '@openglazier/core/design-modules';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designWorkerApi, type SolveResponse } from '../../workers/design-api.js';
import { useLiveSolve, type SolveWorker } from './useLiveSolve.js';

const IN = 8128;
const ctx: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const wide = (inches: number) => ({ ...TEMPLATE_20x30, widthTicks: inches * IN });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Workers backed by the real worker api; `behave(call)` picks each call's delay or failure. */
function fakeWorkers(behave: (call: number) => number | 'hang' | 'throw' = () => 0) {
  let calls = 0;
  const log = { started: 0, terminated: 0, calls: () => calls };
  const start = (): SolveWorker => {
    log.started++;
    return {
      solve: async (...args) => {
        const b = behave(++calls);
        if (b === 'hang') return new Promise<SolveResponse>(() => undefined);
        if (b === 'throw') throw new Error('module blew up');
        await sleep(b);
        return designWorkerApi.solve(...args);
      },
      terminate: () => {
        log.terminated++;
      },
    };
  };
  return { start, log };
}

const widthOf = (r: ReturnType<typeof useLiveSolve>) => r.result?.panels[0]?.cutSize.widthTicks;

describe('useLiveSolve', () => {
  it('solves in the worker and returns the result with its hash', async () => {
    const { start } = fakeWorkers();
    const { result } = renderHook(() =>
      useLiveSolve('test-panel', TEMPLATE_20x30, ctx, { startWorker: start }),
    );
    await waitFor(() => {
      expect(result.current.pending).toBe(false);
    });
    expect(result.current.hash).toBe(resultHash(solveById('test-panel', TEMPLATE_20x30, ctx)));
    expect(result.current.error).toBeNull();
  });

  it('debounces rapid input into one solve', async () => {
    const { start, log } = fakeWorkers();
    const { result, rerender } = renderHook(
      ({ input }) => useLiveSolve('test-panel', input, ctx, { startWorker: start, debounceMs: 30 }),
      { initialProps: { input: wide(20) } },
    );
    rerender({ input: wide(21) });
    rerender({ input: wide(22) });
    await waitFor(() => {
      expect(widthOf(result.current)).toBe(22 * IN);
    });
    expect(log.calls()).toBe(1);
  });

  it('drops a stale response and cancels the stale solve by restarting the worker', async () => {
    const { start, log } = fakeWorkers((call) => (call === 1 ? 80 : 0));
    const { result, rerender } = renderHook(
      ({ input }) => useLiveSolve('test-panel', input, ctx, { startWorker: start, debounceMs: 0 }),
      { initialProps: { input: wide(20) } },
    );
    await sleep(20); // request 1 is in flight
    rerender({ input: wide(24) });
    await waitFor(() => {
      expect(widthOf(result.current)).toBe(24 * IN);
    });
    await sleep(100); // request 1 has now answered
    expect(widthOf(result.current)).toBe(24 * IN);
    expect(log.terminated).toBe(1);
    expect(log.started).toBe(2);
  });

  it('a hung worker → WORKER_TIMEOUT, last good result kept, worker restarted', async () => {
    const { start, log } = fakeWorkers((call) => (call === 2 ? 'hang' : 0));
    const opts = { startWorker: start, debounceMs: 0, timeoutMs: 50 };
    const { result, rerender } = renderHook(
      ({ input }) => useLiveSolve('test-panel', input, ctx, opts),
      { initialProps: { input: wide(20) } },
    );
    await waitFor(() => {
      expect(widthOf(result.current)).toBe(20 * IN);
    });
    rerender({ input: wide(30) });
    await waitFor(() => {
      expect(result.current.error?.code).toBe('WORKER_TIMEOUT');
    });
    expect(widthOf(result.current)).toBe(20 * IN);
    expect(result.current.pending).toBe(false);
    expect(log.terminated).toBe(1);

    rerender({ input: wide(31) });
    await waitFor(() => {
      expect(widthOf(result.current)).toBe(31 * IN);
    });
    expect(result.current.error).toBeNull();
    expect(log.started).toBe(2);
  });

  it('a throwing solve → WORKER_CRASHED; retry starts a fresh worker and solves again', async () => {
    const { start, log } = fakeWorkers((call) => (call === 1 ? 'throw' : 0));
    const { result } = renderHook(() =>
      useLiveSolve('test-panel', TEMPLATE_20x30, ctx, { startWorker: start, debounceMs: 0 }),
    );
    await waitFor(() => {
      expect(result.current.error?.code).toBe('WORKER_CRASHED');
    });
    expect(result.current.error?.message).toMatch(/module blew up/);
    expect(result.current.result).toBeNull();

    act(() => {
      result.current.retry();
    });
    await waitFor(() => {
      expect(result.current.result).not.toBeNull();
    });
    expect(result.current.error).toBeNull();
    expect(log.started).toBe(2);
  });

  it('a worker that cannot start → WORKER_CRASHED instead of an uncaught error', async () => {
    const { result } = renderHook(() =>
      useLiveSolve('test-panel', TEMPLATE_20x30, ctx, {
        debounceMs: 0,
        startWorker: () => {
          throw new Error('Worker is not defined');
        },
      }),
    );
    await waitFor(() => {
      expect(result.current.error?.code).toBe('WORKER_CRASHED');
    });
  });
});
