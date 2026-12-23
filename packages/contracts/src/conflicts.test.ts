import { describe, expect, it, vi } from 'vitest';
import { findConflicts, type BlockSlot, type VisitSlot } from './conflicts.js';

const ANA = 'crew-ana';
const BO = 'crew-bo';
const NAMES = new Map([
  [ANA, 'Ana'],
  [BO, 'Bo'],
]);
const at = (hm: string): string => `2027-01-11T${hm}:00.000Z`;
const visit = (id: string, from: string, to: string, over: Partial<VisitSlot> = {}): VisitSlot => ({
  id,
  startsAt: at(from),
  endsAt: at(to),
  crewMemberIds: [ANA],
  siteId: 'site-a',
  kind: 'measure',
  materialsReady: true,
  live: true,
  ...over,
});
const opts = { drive: () => 49, bufferMinutes: 15, crewNames: NAMES };
const codes = (c: readonly { code: string }[]): string[] => c.map((x) => x.code);

describe('findConflicts', () => {
  it('touching visits (11:00 end, 11:00 start) are not double-booked; 10:59 end vs 10:58 start is', () => {
    const v = visit('v', '11:00', '12:00');
    expect(findConflicts(v, [visit('o', '09:00', '11:00')], [], opts)).toEqual([]);
    const o = visit('o', '09:00', '10:59');
    const c = findConflicts(visit('v', '10:58', '12:00'), [o], [], opts);
    expect(c).toEqual([
      {
        code: 'CREW_DOUBLE_BOOKED',
        message: 'Ana is booked on another visit 09:00–10:59',
        crewMemberId: ANA,
        otherVisitId: 'o',
      },
    ]);
  });

  it('travel: 0 min gap, 49 min drive + 15 buffer → TRAVEL_TOO_SHORT "64 needed"; 64 min gap → none; 63 → warning (Review Focus 4)', () => {
    const a = visit('a', '09:00', '11:00');
    const b = (from: string): VisitSlot => visit('b', from, '13:30', { siteId: 'site-b' });
    expect(findConflicts(b('11:00'), [a], [], opts)).toEqual([
      {
        code: 'TRAVEL_TOO_SHORT',
        message: 'Ana: 0 min between visits, 64 needed (49 min drive + 15)',
        crewMemberId: ANA,
        otherVisitId: 'a',
      },
    ]);
    expect(findConflicts(b('12:04'), [a], [], opts)).toEqual([]);
    expect(codes(findConflicts(b('12:03'), [a], [], opts))).toEqual(['TRAVEL_TOO_SHORT']);
    // The visit after: checked from v's end.
    expect(
      findConflicts(visit('a', '09:00', '11:00'), [b('11:30')], [], opts).map((c) => c.message),
    ).toEqual(['Ana: 30 min between visits, 64 needed (49 min drive + 15)']);
  });

  it('only the nearest visit on each side is checked for travel', () => {
    const far = visit('far', '07:00', '08:00', { siteId: 'site-c' });
    const near = visit('near', '09:00', '11:00');
    const c = findConflicts(
      visit('v', '11:00', '12:00', { siteId: 'site-b' }),
      [far, near],
      [],
      opts,
    );
    expect(c.map((x) => x.otherVisitId)).toEqual(['near']);
  });

  it('same site → no travel check; unknown drive → buffer only with the "map location" hint', () => {
    expect(
      findConflicts(visit('v', '11:00', '12:00'), [visit('a', '09:00', '11:00')], [], opts),
    ).toEqual([]);
    const c = findConflicts(
      visit('v', '11:10', '12:00', { siteId: 'site-b' }),
      [visit('a', '09:00', '11:00')],
      [],
      { ...opts, drive: () => null },
    );
    expect(c.map((x) => x.message)).toEqual([
      "Ana: 10 min between visits, 15 needed (drive time unknown: add the site's map location)",
    ]);
  });

  it('a blocked day for everyone flags every crew member on the visit; a cancelled visit causes nothing', () => {
    const allDay: BlockSlot = {
      crewMemberId: null,
      startsAt: at('00:00'),
      endsAt: '2027-01-12T00:00:00.000Z',
      reason: 'Stat holiday',
    };
    const bosDentist: BlockSlot = {
      crewMemberId: BO,
      startsAt: at('13:00'),
      endsAt: at('14:00'),
      reason: 'Dentist',
    };
    const v = visit('v', '12:00', '13:00', { crewMemberIds: [BO, ANA] });
    expect(findConflicts(v, [], [allDay, bosDentist], opts)).toEqual([
      {
        code: 'CREW_BLOCKED',
        message: 'Ana is blocked 00:00–00:00: Stat holiday',
        crewMemberId: ANA,
        otherVisitId: null,
      },
      {
        code: 'CREW_BLOCKED',
        message: 'Bo is blocked 00:00–00:00: Stat holiday',
        crewMemberId: BO,
        otherVisitId: null,
      },
    ]);
    const cancelled = visit('x', '12:00', '13:00', { live: false });
    expect(findConflicts(v, [cancelled], [], opts)).toEqual([]);
    expect(findConflicts(cancelled, [v], [allDay], opts)).toEqual([]);
  });

  it('an install whose job has no materials ready → MATERIALS_NOT_READY once', () => {
    const v = visit('v', '12:00', '13:00', {
      kind: 'install',
      materialsReady: false,
      crewMemberIds: [ANA, BO],
    });
    const c = findConflicts(v, [visit('v', '12:00', '13:00')], [], opts);
    expect(c).toEqual([
      {
        code: 'MATERIALS_NOT_READY',
        message: 'Not all materials for this install have arrived',
        crewMemberId: null,
        otherVisitId: null,
      },
    ]);
  });

  it('orders by code, then crew name, then other start, and uses the caller’s time formatter', () => {
    const v = visit('v', '10:00', '12:00', { crewMemberIds: [BO, ANA] });
    const others = [
      visit('o2', '11:00', '11:30', { crewMemberIds: [ANA] }),
      visit('o1', '10:30', '11:00', { crewMemberIds: [ANA, BO] }),
    ];
    const c = findConflicts(v, others, [], { ...opts, time: (iso) => `[${iso.slice(11, 16)}]` });
    expect(c.map((x) => [x.crewMemberId, x.otherVisitId, x.message])).toEqual([
      [ANA, 'o1', 'Ana is booked on another visit [10:30]–[11:00]'],
      [ANA, 'o2', 'Ana is booked on another visit [11:00]–[11:30]'],
      [BO, 'o1', 'Bo is booked on another visit [10:30]–[11:00]'],
    ]);
  });

  it('orders the same whatever the runtime locale: base-letter names, then crew id, then visit id', () => {
    // A reversed default-locale compare must not change anything (the dev box and CI differ).
    const spy = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(function (
      this: string,
      b: string,
    ) {
      return this < b ? 1 : this > b ? -1 : 0;
    });
    const names = new Map([
      ['crew-2', 'émile'],
      ['crew-1', 'Emile'],
      ['crew-3', 'Zoë'],
      ['crew-0', 'bo'],
    ]);
    const v = visit('v', '10:00', '12:00', {
      crewMemberIds: ['crew-3', 'crew-2', 'crew-1', 'crew-0'],
    });
    const others = [
      visit('o2', '10:00', '11:00', { crewMemberIds: [...names.keys()] }),
      visit('o1', '10:00', '11:00', { crewMemberIds: [...names.keys()] }),
    ];
    const c = findConflicts(v, others, [], { ...opts, crewNames: names });
    spy.mockRestore();
    expect(c.map((x) => [x.crewMemberId, x.otherVisitId])).toEqual([
      ['crew-0', 'o1'],
      ['crew-0', 'o2'],
      ['crew-1', 'o1'],
      ['crew-1', 'o2'],
      ['crew-2', 'o1'],
      ['crew-2', 'o2'],
      ['crew-3', 'o1'],
      ['crew-3', 'o2'],
    ]);
  });
});
