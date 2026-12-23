import type { TaskStatus } from '@openglazier/contracts';
import type { Transitions } from '../../../shared/domain/state-machine.js';
import { DomainError } from '../../../shared/errors.js';

export const TASK_FLOW: Transitions<TaskStatus, 'complete' | 'reopen'> = {
  OPEN: { complete: 'DONE' },
  DONE: { reopen: 'OPEN' },
};

/** A 409 business rule of the sales context (the shared ConflictError's codes are fixed). */
export class SalesConflictError extends DomainError {
  override readonly status = 409;
}

export const taskBlocked = () =>
  new SalesConflictError('TASK_BLOCKED', 'A task this one depends on is still open.');
export const taskHasDependents = () =>
  new SalesConflictError('TASK_HAS_DEPENDENTS', 'Another task depends on this one.');

/**
 * Throws TASK_CYCLE when task `id` with the new `dependsOn` would reach itself; `edges` holds
 * every task's stored dependencies, and `id`'s own are replaced by `dependsOn`.
 */
export function assertNoCycle(
  id: string,
  dependsOn: readonly string[],
  edges: ReadonlyMap<string, readonly string[]>,
): void {
  const seen = new Set<string>();
  const stack = [...dependsOn];
  for (let t = stack.pop(); t !== undefined; t = stack.pop()) {
    if (t === id) {
      throw new DomainError('TASK_CYCLE', 'These dependencies would make a loop of tasks.');
    }
    if (seen.has(t)) continue;
    seen.add(t);
    stack.push(...(edges.get(t) ?? []));
  }
}
