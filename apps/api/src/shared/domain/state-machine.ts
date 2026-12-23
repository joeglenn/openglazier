import { DomainError } from '../errors.js';

/** Plan §2.4: an unlisted (state, event) pair is illegal. */
export type Transitions<S extends string, E extends string> = Record<S, Partial<Record<E, S>>>;

export class IllegalTransitionError extends DomainError {
  override readonly status = 409;

  constructor(
    readonly from: string,
    readonly event: string,
  ) {
    super('ILLEGAL_TRANSITION', `Cannot ${event} from ${from}`, { from, event });
  }
}

export function transition<S extends string, E extends string>(
  t: Transitions<S, E>,
  from: S,
  ev: E,
): S {
  const to = t[from][ev];
  if (to === undefined) throw new IllegalTransitionError(from, ev);
  return to;
}
