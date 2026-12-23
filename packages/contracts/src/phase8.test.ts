import { describe, expect, it } from 'vitest';
import {
  FIELD_DEFAULTS,
  FieldMeasuresWriteSchema,
  FieldSettingsSchema,
  TimeLogEditSchema,
  VisitDoneSchema,
  VisitTaskOutcomeSchema,
} from './field.js';
import { JobCostingSchema } from './procurement.js';
import { VISIT_STATUSES } from './scheduling.js';

const at = '2026-12-24T15:00:00.000Z';
const measure = { path: 'opening.widthTop', valueTicks: 8128, accuracy: 'accurate' } as const;

describe('phase 8 contracts', () => {
  it('an unsuccessful or partial outcome needs a note; complete does not (roadmap exit, Review Focus 6)', () => {
    expect(VisitTaskOutcomeSchema.safeParse({ outcome: 'unsuccessful' }).success).toBe(false);
    const blank = VisitTaskOutcomeSchema.safeParse({ outcome: 'partial', note: '   ' });
    expect(blank.error?.issues[0]?.path).toEqual(['note']);
    expect(VisitTaskOutcomeSchema.parse({ outcome: 'complete' }).note).toBe('');
    expect(VisitTaskOutcomeSchema.safeParse({ outcome: 'partial', note: 'No power' }).success).toBe(
      true,
    );
    expect(VisitTaskOutcomeSchema.safeParse({ outcome: 'pending' }).success).toBe(false);
  });

  it('a signature needs a name; Done with neither is fine', () => {
    const signed = VisitDoneSchema.safeParse({ at, signaturePng: 'iVBORw0KGgo=' });
    expect(signed.error?.issues[0]?.path).toEqual(['signedBy']);
    expect(VisitDoneSchema.parse({ at })).toEqual({
      at,
      signedBy: null,
      signaturePng: null,
      completeWorkOrder: false,
    });
    expect(
      VisitDoneSchema.safeParse({ at, signedBy: 'A. Customer', signaturePng: 'iVBORw0KGgo=' })
        .success,
    ).toBe(true);
    expect(VisitDoneSchema.safeParse({ at, signaturePng: 'not base64!' }).success).toBe(false);
  });

  it('measures paths are unique; a negative value is refused', () => {
    expect(FieldMeasuresWriteSchema.safeParse({ version: 0, measures: [measure] }).success).toBe(
      true,
    );
    const dup = FieldMeasuresWriteSchema.safeParse({ version: 0, measures: [measure, measure] });
    expect(dup.error?.issues[0]?.path).toEqual(['measures']);
    expect(
      FieldMeasuresWriteSchema.safeParse({ version: 0, measures: [{ ...measure, valueTicks: -1 }] })
        .success,
    ).toBe(false);
    expect(FieldMeasuresWriteSchema.safeParse({ version: 0, measures: [] }).success).toBe(false);
  });

  it('an office time-log edit ends after it starts and lasts at most 16 hours', () => {
    const edit = (clockOut: string | null) =>
      TimeLogEditSchema.safeParse({ version: 0, clockIn: at, clockOut });
    expect(edit(null).success).toBe(true);
    expect(edit(at).error?.issues[0]?.path).toEqual(['clockOut']);
    expect(edit('2026-12-25T07:00:00.000Z').success).toBe(true);
    expect(edit('2026-12-25T07:01:00.000Z').error?.issues[0]?.path).toEqual(['clockOut']);
  });

  it('VISIT_STATUSES includes DONE; FIELD_DEFAULTS parses', () => {
    expect(VISIT_STATUSES).toContain('DONE');
    expect(FieldSettingsSchema.parse(FIELD_DEFAULTS)).toEqual({ stampLocation: false });
  });

  it('JobCosting carries labour minutes and cost', () => {
    const base = { quoted: null, ordered: { cents: '0' }, actual: { cents: '0' } };
    expect(
      JobCostingSchema.safeParse({
        ...base,
        actualMarginBp: null,
        labour: { minutes: 90, cost: { cents: '12750' } },
      }).success,
    ).toBe(true);
    expect(JobCostingSchema.safeParse({ ...base, actualMarginBp: null }).success).toBe(false);
  });
});
