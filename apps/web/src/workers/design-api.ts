import {
  resultHash,
  type DesignResult,
  type ModuleId,
  type SolveContext,
} from '@openglazier/core/design-engine';
import { solveById } from '@openglazier/core/design-modules';

export interface SolveResponse {
  readonly requestId: number;
  readonly result: DesignResult;
  readonly hash: string;
}

/** What design.worker.ts exposes over Comlink; plain code so tests call it directly. */
export const designWorkerApi = {
  solve(requestId: number, moduleId: ModuleId, input: unknown, ctx: SolveContext): SolveResponse {
    const result = solveById(moduleId, input, ctx);
    return { requestId, result, hash: resultHash(result) };
  },
};

export type DesignWorkerApi = typeof designWorkerApi;
