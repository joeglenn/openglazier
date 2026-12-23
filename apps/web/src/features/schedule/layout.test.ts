import { zonedParts } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { bookedMinutes, dropToStart, layoutDay } from './layout.js';

describe('schedule layout', () => {
  it('layoutDay: 9–12 and 11–13 share two columns; 13–14 is alone', () => {
    const placed = layoutDay([
      { id: 'c', startMin: 360, endMin: 420 },
      { id: 'a', startMin: 120, endMin: 300 },
      { id: 'b', startMin: 240, endMin: 360 },
    ]);
    expect(placed.toSorted((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: 'a', top: 120, height: 180, col: 0, cols: 2 },
      { id: 'b', top: 240, height: 120, col: 1, cols: 2 },
      { id: 'c', top: 360, height: 60, col: 0, cols: 1 },
    ]);
  });

  it('layoutDay: a visit that frees its column lets the third reuse it', () => {
    const cols = layoutDay([
      { id: 'a', startMin: 0, endMin: 60 },
      { id: 'b', startMin: 30, endMin: 120 },
      { id: 'c', startMin: 60, endMin: 90 },
    ]).map((p) => [p.id, p.col, p.cols]);
    expect(cols).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 2],
    ]);
  });

  it('dropToStart snaps to 15 min and maps back to the drop date and time in the company zone (Review Focus 1)', () => {
    const days = [
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
      '2027-03-13',
      '2027-03-14',
      '2027-03-15',
    ];
    for (const tz of ['America/Edmonton', 'America/Toronto', 'America/Regina'])
      for (const date of days)
        for (let m = 0; m <= 11 * 60 - 15; m += 15) {
          // 1.5 px a minute, dropped 5 px (3 min) below the slot: it snaps back to the slot.
          const start = dropToStart(date, m * 1.5 + 5, 1.5, 7, tz);
          const hh = String(7 + Math.floor(m / 60)).padStart(2, '0');
          const mm = String(m % 60).padStart(2, '0');
          expect(zonedParts(start, tz)).toMatchObject({ date, time: `${hh}:${mm}` });
        }
  });

  it('dropToStart keeps a drop above the first hour on that day', () => {
    const start = dropToStart('2027-01-12', -500, 1, 7, 'America/Regina');
    expect(zonedParts(start, 'America/Regina')).toMatchObject({
      date: '2027-01-12',
      time: '00:00',
    });
    const late = dropToStart('2027-01-12', 5000, 1, 7, 'America/Regina');
    expect(zonedParts(late, 'America/Regina')).toMatchObject({ date: '2027-01-12', time: '23:45' });
  });

  it('bookedMinutes counts an overlap once', () => {
    expect(bookedMinutes([])).toBe(0);
    expect(
      bookedMinutes([
        { startMin: 540, endMin: 720 },
        { startMin: 800, endMin: 860 },
        { startMin: 660, endMin: 780 },
      ]),
    ).toBe(300);
  });
});
