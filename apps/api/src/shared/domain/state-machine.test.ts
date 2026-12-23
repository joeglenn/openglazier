import { describe, expect, it } from 'vitest';
import { DomainError, toProblemDetails } from '../errors.js';
import { IllegalTransitionError, transition, type Transitions } from './state-machine.js';

type Light = 'RED' | 'GREEN';
type LightEvent = 'go' | 'stop';
const LIGHT: Transitions<Light, LightEvent> = { RED: { go: 'GREEN' }, GREEN: { stop: 'RED' } };

describe('transition', () => {
  it('returns the target state', () => {
    expect(transition(LIGHT, 'RED', 'go')).toBe('GREEN');
    expect(transition(LIGHT, 'GREEN', 'stop')).toBe('RED');
  });

  it('throws a typed IllegalTransitionError for unlisted pairs', () => {
    expect(() => transition(LIGHT, 'RED', 'stop')).toThrow(IllegalTransitionError);
    try {
      transition(LIGHT, 'GREEN', 'go');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect(e).toMatchObject({ code: 'ILLEGAL_TRANSITION', from: 'GREEN', event: 'go' });
      expect((e as Error).message).toBe('Cannot go from GREEN');
    }
  });

  it('maps to a 409 problem', () => {
    const problem = toProblemDetails(new IllegalTransitionError('RED', 'stop'), 't');
    expect(problem).toMatchObject({
      status: 409,
      code: 'ILLEGAL_TRANSITION',
      details: { from: 'RED', event: 'stop' },
    });
  });
});
