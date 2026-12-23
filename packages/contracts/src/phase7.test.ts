import { describe, expect, it } from 'vitest';
import { DesignModuleIdSchema } from './design.js';
import {
  BlockedTimeInputSchema,
  BlockedTimeUpdateSchema,
  CrewMemberInputSchema,
  SCHEDULING_DEFAULTS,
  SchedulingSettingsSchema,
  VisitCreateSchema,
  VisitListQuerySchema,
  VisitUpdateSchema,
} from './scheduling.js';

const UUID = (n: number) => `0190a6b2-7c3e-7d41-9a51-1b2c3d4e5f${String(n).padStart(2, '0')}`;
const v = { startsAt: '2026-12-24T15:00:00.000Z' };

describe('phase 7 contracts', () => {
  it('a visit must end after it starts and within 16 hours', () => {
    expect(VisitCreateSchema.safeParse({ ...v, endsAt: v.startsAt }).success).toBe(false);
    expect(VisitCreateSchema.safeParse({ ...v, endsAt: '2026-12-25T07:01:00.000Z' }).success).toBe(
      false,
    );
    expect(VisitCreateSchema.safeParse({ ...v, endsAt: '2026-12-25T07:00:00.000Z' }).success).toBe(
      true,
    );
    expect(
      VisitCreateSchema.parse({ ...v, endsAt: '2026-12-24T17:00:00.000Z' }).arrivalWindowMinutes,
    ).toBe(120);
    const bad = VisitUpdateSchema.safeParse({ ...v, endsAt: v.startsAt, version: 0 });
    expect(bad.error?.issues[0]?.path).toEqual(['endsAt']);
  });

  it('instants carry an offset', () => {
    expect(
      VisitCreateSchema.safeParse({
        startsAt: '2026-12-24T09:00:00',
        endsAt: '2026-12-24T10:00:00',
      }).success,
    ).toBe(false);
    expect(
      VisitCreateSchema.safeParse({
        startsAt: '2026-12-24T09:00:00-06:00',
        endsAt: '2026-12-24T10:00:00-06:00',
      }).success,
    ).toBe(true);
  });

  it('crewMemberIds are unique and at most 10', () => {
    const w = { ...v, endsAt: '2026-12-24T17:00:00.000Z' };
    const ids = Array.from({ length: 11 }, (_, i) => UUID(i));
    expect(VisitCreateSchema.safeParse({ ...w, crewMemberIds: ids.slice(0, 10) }).success).toBe(
      true,
    );
    expect(VisitCreateSchema.safeParse({ ...w, crewMemberIds: ids }).success).toBe(false);
    const dup = VisitCreateSchema.safeParse({ ...w, crewMemberIds: [UUID(1), UUID(1)] });
    expect(dup.error?.issues[0]?.path).toEqual(['crewMemberIds']);
  });

  it('SCHEDULING_DEFAULTS parses and dayStartHour < dayEndHour is enforced', () => {
    expect(SchedulingSettingsSchema.parse(SCHEDULING_DEFAULTS)).toEqual(SCHEDULING_DEFAULTS);
    const r = SchedulingSettingsSchema.safeParse({
      ...SCHEDULING_DEFAULTS,
      dayStartHour: 18,
      dayEndHour: 18,
    });
    expect(r.error?.issues[0]?.path).toEqual(['dayEndHour']);
  });

  it('blocked time ends after it starts; a crew colour is #rrggbb', () => {
    expect(BlockedTimeInputSchema.safeParse({ ...v, endsAt: v.startsAt }).success).toBe(false);
    expect(
      BlockedTimeUpdateSchema.safeParse({ ...v, endsAt: v.startsAt, version: 0 }).success,
    ).toBe(false);
    expect(
      BlockedTimeInputSchema.parse({ ...v, endsAt: '2026-12-24T16:00:00.000Z' }).crewMemberId,
    ).toBeNull();
    expect(CrewMemberInputSchema.safeParse({ name: 'Truck 2', color: '#1C7ED6' }).success).toBe(
      false,
    );
    expect(CrewMemberInputSchema.parse({ name: 'Truck 2', color: '#1c7ed6' }).active).toBe(true);
  });

  it('a visit list range is local dates', () => {
    expect(VisitListQuerySchema.safeParse({ from: '2026-12-21', to: '2026-12-28' }).success).toBe(
      true,
    );
    expect(VisitListQuerySchema.safeParse({ from: v.startsAt, to: '2026-12-28' }).success).toBe(
      false,
    );
  });

  it('design moduleId accepts "railing"', () => {
    expect(DesignModuleIdSchema.parse('railing')).toBe('railing');
  });
});
