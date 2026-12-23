import type {
  DesignResult,
  Diagnostic,
  ModuleId,
  SolveContext,
} from '@openglazier/core/design-engine';
import { releaseProxy, wrap } from 'comlink';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesignWorkerApi, SolveResponse } from '../../workers/design-api.js';

export interface SolveWorker {
  solve(...args: Parameters<DesignWorkerApi['solve']>): Promise<SolveResponse>;
  terminate(): void;
}

/** Comlink over a Worker; a worker that dies (load failure, uncaught error) rejects its pending solve. */
export function wrapWorker(worker: Worker): SolveWorker {
  const api = wrap<DesignWorkerApi>(worker);
  const died = new Promise<never>((_, reject) => {
    worker.addEventListener('error', (e) => {
      reject(new Error(e.message || 'the worker failed to load'));
    });
  });
  died.catch(() => undefined); // only a pending solve cares
  return {
    solve: (...args) => Promise.race([api.solve(...args), died]),
    terminate: () => {
      api[releaseProxy]();
      worker.terminate();
    },
  };
}

export const startDesignWorker = (): SolveWorker =>
  wrapWorker(
    new Worker(new URL('../../workers/design.worker.ts', import.meta.url), { type: 'module' }),
  );

export interface LiveSolve {
  /** The last good result: kept when a later solve times out or crashes. */
  readonly result: DesignResult | null;
  readonly hash: string | null;
  readonly pending: boolean;
  /** WORKER_TIMEOUT or WORKER_CRASHED. */
  readonly error: Diagnostic | null;
  /** Solves the current input again on a fresh worker. */
  readonly retry: () => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Solves off the main thread as `input` changes; the latest input always wins. */
export function useLiveSolve(
  moduleId: ModuleId,
  input: unknown,
  ctx: SolveContext,
  {
    debounceMs = 50,
    timeoutMs = 5000,
    startWorker = startDesignWorker,
  }: {
    readonly debounceMs?: number;
    readonly timeoutMs?: number;
    readonly startWorker?: () => SolveWorker;
  } = {},
): LiveSolve {
  const [state, setState] = useState<Omit<LiveSolve, 'retry'>>({
    result: null,
    hash: null,
    pending: true,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);
  const worker = useRef<SolveWorker | null>(null);
  const latest = useRef(0);
  const inFlight = useRef(0);

  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );

  useEffect(() => {
    const id = ++latest.current;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const restart = () => {
      worker.current?.terminate();
      worker.current = null;
    };
    const fail = (code: 'WORKER_TIMEOUT' | 'WORKER_CRASHED', text: string) => {
      clearTimeout(timeout);
      if (id !== latest.current) return;
      inFlight.current = 0;
      restart();
      setState((s) => ({
        ...s,
        pending: false,
        error: { severity: 'error', code, message: text },
      }));
    };
    setState((s) => (s.pending ? s : { ...s, pending: true }));

    const debounce = setTimeout(() => {
      // A worker can't drop a call midway, so cancel an older solve still running by restarting it.
      if (inFlight.current !== 0) restart();
      let w: SolveWorker;
      try {
        w = worker.current ??= startWorker();
      } catch (e) {
        fail('WORKER_CRASHED', `The solver could not start: ${message(e)}`);
        return;
      }
      inFlight.current = id;
      timeout = setTimeout(() => {
        fail('WORKER_TIMEOUT', `The solver took longer than ${timeoutMs / 1000} s`);
      }, timeoutMs);
      w.solve(id, moduleId, input, ctx).then(
        ({ requestId, result, hash }) => {
          if (requestId !== latest.current) return;
          clearTimeout(timeout);
          inFlight.current = 0;
          setState({ result, hash, pending: false, error: null });
        },
        (e: unknown) => {
          fail('WORKER_CRASHED', `The solver crashed: ${message(e)}`);
        },
      );
    }, debounceMs);
    return () => {
      clearTimeout(debounce);
      clearTimeout(timeout); // this request is stale now; the next one restarts a busy worker
    };
  }, [moduleId, input, ctx, debounceMs, timeoutMs, startWorker, attempt]);

  const retry = useCallback(() => {
    setAttempt((a) => a + 1);
  }, []);
  return { ...state, retry };
}
