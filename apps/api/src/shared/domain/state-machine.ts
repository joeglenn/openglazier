import { DomainError } from '../errors.js';

/** Plan §2.4: an unlisted (state, event) pair is illegal. */
export type Transitions<S extends string, E extends string> = Record<S, Partial<Record<E, S>>>;

export class IllegalTransitionError extends DomainError {
  override readonly status = 409;

  constructor(
    readonly from: string,
    readonly event: string,
    detail = `Cannot ${event} from ${from}`,
  ) {
    super('ILLEGAL_TRANSITION', detail, { from, event });
  }
}

export function transition<S extends string, E extends string>(
  t: Transitions<S, E>,
  from: S,
  ev: E,
): S {
  // hasOwn: `from`/`ev` may come from a request or a DB row, and plain lookup walks the prototype.
  const row = Object.hasOwn(t, from) ? t[from] : undefined;
  const to = row !== undefined && Object.hasOwn(row, ev) ? row[ev] : undefined;
  if (to === undefined) throw new IllegalTransitionError(from, ev);
  return to;
}
