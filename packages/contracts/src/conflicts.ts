// Scheduling conflicts are warnings, computed here so the api and the MSW mock agree.
import type { WorkOrderKind } from './sales.js';

export interface VisitSlot {
  readonly id: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly crewMemberIds: readonly string[];
  readonly siteId: string | null;
  readonly kind: WorkOrderKind;
  readonly materialsReady: boolean;
  readonly live: boolean; // live = not cancelled and WO DRAFT/ISSUED
}

export interface BlockSlot {
  readonly crewMemberId: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly reason: string;
}

/** Drive minutes between two sites, or null when either has no coordinates. */
export type DriveMinutes = (fromSiteId: string, toSiteId: string) => number | null;

// TODO(Task 1): return `Conflict` from scheduling.ts once lane 0's contracts merge (same shape).
interface FoundConflict {
  readonly code: 'CREW_DOUBLE_BOOKED' | 'CREW_BLOCKED' | 'TRAVEL_TOO_SHORT' | 'MATERIALS_NOT_READY';
  readonly message: string;
  readonly crewMemberId: string | null;
  readonly otherVisitId: string | null;
}

const ms = Date.parse;
const utcTime = (iso: string): string => new Date(iso).toISOString().slice(11, 16);
const overlaps = (a: { startsAt: string; endsAt: string }, s: number, e: number): boolean =>
  ms(a.startsAt) < e && s < ms(a.endsAt);

export function findConflicts(
  v: VisitSlot,
  others: readonly VisitSlot[],
  blocks: readonly BlockSlot[],
  o: {
    readonly drive: DriveMinutes;
    readonly bufferMinutes: number;
    readonly crewNames: ReadonlyMap<string, string>;
    readonly time?: (iso: string) => string;
  },
): FoundConflict[] {
  if (!v.live) return [];
  const time = o.time ?? utcTime;
  const s = ms(v.startsAt);
  const e = ms(v.endsAt);
  const found: { c: FoundConflict; name: string; at: number }[] = [];
  const add = (c: FoundConflict, name: string, at: number): void => {
    found.push({ c, name, at });
  };

  const travel = (
    from: VisitSlot,
    to: VisitSlot,
    other: VisitSlot,
    m: string,
    name: string,
  ): void => {
    if (from.siteId !== null && from.siteId === to.siteId) return;
    const drive =
      from.siteId === null || to.siteId === null ? null : o.drive(from.siteId, to.siteId);
    const need = (drive ?? 0) + o.bufferMinutes;
    const gap = Math.floor((ms(to.startsAt) - ms(from.endsAt)) / 60_000);
    if (gap >= need) return;
    const why =
      drive === null
        ? "drive time unknown: add the site's map location"
        : `${String(drive)} min drive + ${String(o.bufferMinutes)}`;
    add(
      {
        code: 'TRAVEL_TOO_SHORT',
        message: `${name}: ${String(gap)} min between visits, ${String(need)} needed (${why})`,
        crewMemberId: m,
        otherVisitId: other.id,
      },
      name,
      ms(other.startsAt),
    );
  };

  for (const m of v.crewMemberIds) {
    const name = o.crewNames.get(m) ?? 'A crew member';
    const theirs = others.filter((x) => x.live && x.id !== v.id && x.crewMemberIds.includes(m));
    let before: VisitSlot | undefined;
    let after: VisitSlot | undefined;
    for (const x of theirs) {
      if (overlaps(x, s, e))
        add(
          {
            code: 'CREW_DOUBLE_BOOKED',
            message: `${name} is booked on another visit ${time(x.startsAt)}–${time(x.endsAt)}`,
            crewMemberId: m,
            otherVisitId: x.id,
          },
          name,
          ms(x.startsAt),
        );
      if (ms(x.endsAt) <= s && (before === undefined || ms(x.endsAt) > ms(before.endsAt)))
        before = x;
      if (ms(x.startsAt) >= e && (after === undefined || ms(x.startsAt) < ms(after.startsAt)))
        after = x;
    }
    for (const b of blocks)
      if ((b.crewMemberId === null || b.crewMemberId === m) && overlaps(b, s, e))
        add(
          {
            code: 'CREW_BLOCKED',
            message: `${name} is blocked ${time(b.startsAt)}–${time(b.endsAt)}: ${b.reason}`,
            crewMemberId: m,
            otherVisitId: null,
          },
          name,
          ms(b.startsAt),
        );
    if (before !== undefined) travel(before, v, before, m, name);
    if (after !== undefined) travel(v, after, after, m, name);
  }

  if (v.kind === 'install' && !v.materialsReady)
    add(
      {
        code: 'MATERIALS_NOT_READY',
        message: 'Not all materials for this install have arrived',
        crewMemberId: null,
        otherVisitId: null,
      },
      '',
      s,
    );

  return found
    .sort((a, b) => a.c.code.localeCompare(b.c.code) || a.name.localeCompare(b.name) || a.at - b.at)
    .map((f) => f.c);
}
