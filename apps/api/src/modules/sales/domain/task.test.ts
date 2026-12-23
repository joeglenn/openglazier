import { describe, expect, it } from 'vitest';
import { IllegalTransitionError, transition } from '../../../shared/domain/state-machine.js';
import { assertNoCycle, TASK_FLOW } from './task.js';

const edges = (o: Record<string, string[]>) => new Map(Object.entries(o));
/** The thrown error's code, or null when the dependencies are fine. */
const cycleCode = (id: string, dependsOn: string[], g: Map<string, string[]>): string | null => {
  try {
    assertNoCycle(id, dependsOn, g);
    return null;
  } catch (err) {
    return (err as { code: string }).code;
  }
};

describe('task domain', () => {
  it('assertNoCycle: A→B→C plus C→A throws TASK_CYCLE; a self-dependency throws', () => {
    const g = edges({ A: ['B'], B: ['C'], C: [] });
    expect(cycleCode('C', ['A'], g)).toBe('TASK_CYCLE');
    expect(cycleCode('A', ['A'], g)).toBe('TASK_CYCLE');
  });

  it('assertNoCycle: a diamond passes, and the edited task’s stored edges are replaced', () => {
    expect(cycleCode('E', ['A', 'D'], edges({ A: ['B', 'C'], B: ['D'], C: ['D'], D: [] }))).toBe(
      null,
    );
    // D's stored edge to A would close a loop, but the new dependsOn replaces it.
    expect(cycleCode('D', [], edges({ A: ['B'], B: ['D'], D: ['A'] }))).toBeNull();
  });

  it('TASK_FLOW: OPEN ⇄ DONE; complete twice is illegal', () => {
    expect(transition(TASK_FLOW, 'OPEN', 'complete')).toBe('DONE');
    expect(transition(TASK_FLOW, 'DONE', 'reopen')).toBe('OPEN');
    expect(() => transition(TASK_FLOW, 'DONE', 'complete')).toThrow(IllegalTransitionError);
  });
});
