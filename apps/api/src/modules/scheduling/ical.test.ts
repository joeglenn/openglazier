import ICAL from 'ical.js';
import { describe, expect, it } from 'vitest';
import { escapeText, foldLine, icsCalendar, type IcsEvent } from './ical.js';

// SYNTHETIC visits.
const SMITH: IcsEvent = {
  uid: '01900000-0000-7000-8000-000000000001@openglazier',
  sequence: 3,
  start: new Date('2027-01-12T15:00:00.000Z'),
  end: new Date('2027-01-12T19:00:00.000Z'),
  stamp: new Date('2027-01-10T18:00:00.000Z'),
  summary: 'Install · WO-000001 · Smith, J; "Unit 4" \\ rear',
  location: '12 Example St, Calgary AB',
  description: 'Crew: Ana, Bo\nArrive 08:00–10:00',
  status: 'CONFIRMED',
  url: 'https://glass.example.com/schedule?visit=01900000-0000-7000-8000-000000000001',
};
const LEE: IcsEvent = {
  uid: '01900000-0000-7000-8000-000000000002@openglazier',
  sequence: 0,
  start: new Date('2027-01-13T16:30:00.000Z'),
  end: new Date('2027-01-13T17:30:00.000Z'),
  stamp: new Date('2027-01-10T18:00:00.000Z'),
  summary: 'Measure · WO-000002 · Lee',
  location: null,
  description: '',
  status: 'TENTATIVE',
  url: null,
};
const EVENTS = [SMITH, LEE];
const parse = (ics: string) =>
  ICAL.Component.fromString(ics)
    .getAllSubcomponents('vevent')
    .map((e) => new ICAL.Event(e));

describe('icsCalendar', () => {
  it('roadmap exit: the feed parses with ical.js into one VEVENT per visit with the same start, end and UID', () => {
    const events = parse(icsCalendar(EVENTS, { name: 'OpenGlazier' }));
    expect(events.map((e) => [e.uid, e.startDate.toJSDate(), e.endDate.toJSDate()])).toEqual(
      EVENTS.map((e) => [e.uid, e.start, e.end]),
    );
    expect(events.map((e) => [e.sequence, e.component.getFirstPropertyValue('status')])).toEqual([
      [3, 'CONFIRMED'],
      [0, 'TENTATIVE'],
    ]);
    expect(events[1]?.location).toBeNull();
  });

  it('escapes "Smith, J; \\"Unit 4\\" \\\\ rear" and newlines, and round-trips them through ical.js (Review Focus 5)', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
    const [first] = parse(icsCalendar(EVENTS, { name: 'OpenGlazier' }));
    expect([first?.summary, first?.description, first?.location]).toEqual([
      SMITH.summary,
      SMITH.description,
      SMITH.location,
    ]);
  });

  it('folds a 200-character line of é and emoji: every line ≤ 75 octets, no split character, CRLF, unfolds to the original', () => {
    const line = `SUMMARY:${'é😀'.repeat(100)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(75);
      expect(p).not.toContain('\uFFFD');
      expect(Buffer.from(p).toString('utf8')).toBe(p);
    }
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    const ics = icsCalendar([{ ...LEE, summary: 'é😀'.repeat(100) }], { name: 'x' });
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parse(ics)[0]?.summary).toBe('é😀'.repeat(100));
  });
});
