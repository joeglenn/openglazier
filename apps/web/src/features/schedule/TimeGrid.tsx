import {
  addDays,
  zonedParts,
  zonedToUtc,
  type BlockedTime,
  type CrewMember,
  type Visit,
} from '@openglazier/contracts';
import { Badge, Group, Text, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { useId, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { dayLabel, layoutDay, spanOn, timeRange } from './layout.js';

/** The calendar grids: a time grid (week days or day crew lanes) and a month grid. */

export const PX_PER_MIN = 1;
export const KIND: Readonly<Record<Visit['kind'], string>> = {
  measure: 'Measure',
  install: 'Install',
  service: 'Service',
};
const STATUS: Partial<Record<Visit['status'], [string, string]>> = {
  CONFIRMED: ['Confirmed', 'green'],
  CHANGE_REQUESTED: ['Change requested', 'orange'],
  DONE: ['Done', 'teal'],
};
const NUDGE: Readonly<Record<string, readonly [days: number, minutes: number]>> = {
  ArrowUp: [0, -15],
  ArrowDown: [0, 15],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};
const HATCH =
  'repeating-linear-gradient(45deg, var(--mantine-color-default-border) 0 6px, transparent 6px 12px)';

export interface CardEvents {
  onOpen: (v: Visit) => void;
  /** A drag began `grabPx` below the card's top, from a day-view lane (undefined elsewhere). */
  onPick: (v: Visit, grabPx: number, lane?: string | null) => void;
  onNudge: (v: Visit, days: number, minutes: number) => void;
}

export function VisitCard({
  v,
  tz,
  crew,
  style,
  compact = false,
  lane,
  clip = '',
  events,
}: {
  v: Visit;
  tz: string;
  crew: ReadonlyMap<string, CrewMember>;
  style?: CSSProperties;
  compact?: boolean;
  /** In a crew lane the bar takes that member's colour. */
  lane?: string | null | undefined;
  /** ▲/▼: the visit starts before or ends after the shown hours. */
  clip?: string;
  events: CardEvents;
}) {
  const descId = useId();
  const members = v.crewMemberIds
    .toSorted((a, b) => Number(b === lane) - Number(a === lane))
    .flatMap((id) => crew.get(id) ?? []);
  const status = STATUS[v.status];
  const n = v.conflicts.length;
  // A DONE visit can't move (409 ILLEGAL_TRANSITION), so it is neither dragged nor nudged.
  const done = v.status === 'DONE';
  const describe = [
    members.length > 0 ? `Crew: ${members.map((m) => m.name).join(', ')}` : 'No crew',
    ...v.conflicts.map((c) => c.message),
    done ? 'Done' : 'Alt and the arrow keys move it by 15 minutes or a day',
  ].join('. ');
  return (
    <>
      <UnstyledButton
        draggable={!done}
        // Native title, not Mantine's Tooltip: its floating-ui hooks would land in the initial bundle.
        title={[
          `${KIND[v.kind]} · ${v.workOrderNumber} · ${v.customerName}`,
          timeRange(v.startsAt, v.endsAt, tz),
          v.highlight,
          ...v.conflicts.map((c) => `⚠ ${c.message}`),
        ]
          .filter(Boolean)
          .join('\n')}
        data-conflicts={n}
        data-visit={v.id}
        aria-describedby={descId}
        aria-keyshortcuts={
          done ? undefined : 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight'
        }
        onClick={() => {
          events.onOpen(v);
        }}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', v.id);
          e.dataTransfer.effectAllowed = 'move';
          events.onPick(v, e.clientY - e.currentTarget.getBoundingClientRect().top);
        }}
        onKeyDown={(e) => {
          const nudge = NUDGE[e.key];
          if (done || !e.altKey || nudge === undefined) return;
          e.preventDefault();
          events.onNudge(v, nudge[0], nudge[1]);
        }}
        style={{
          ...style,
          display: 'block',
          overflow: 'hidden',
          padding: '2px 4px',
          borderRadius: 4,
          fontSize: 12,
          background: 'var(--mantine-color-body)',
          boxShadow: '0 0 0 1px var(--mantine-color-default-border)',
          borderLeft: `6px solid ${members[0]?.color ?? '#adb5bd'}`,
          outline: n > 0 ? '2px solid var(--mantine-color-red-6)' : undefined,
          outlineOffset: -2,
          opacity: v.status === 'CANCELLED' ? 0.5 : done ? 0.7 : 1,
        }}
      >
        {compact ? (
          <Text size="xs" truncate>
            {`${done ? '✓ ' : ''}${zonedParts(v.startsAt, tz).time} ${v.workOrderNumber} ${v.customerName}`}
          </Text>
        ) : (
          <>
            <Text size="xs" fw={600} truncate>
              {`${clip}${done ? '✓ ' : ''}${KIND[v.kind]} · ${v.workOrderNumber}`}
            </Text>
            <Text size="xs" truncate>
              {v.customerName}
            </Text>
            <Text size="xs" c="dimmed">
              {timeRange(v.startsAt, v.endsAt, tz)}
            </Text>
          </>
        )}
        <Group gap={2} wrap="wrap">
          {status && (
            <Badge size="xs" color={status[1]}>
              {status[0]}
            </Badge>
          )}
          {v.highlight !== '' && (
            <Badge size="xs" color="yellow" variant="filled">
              {v.highlight}
            </Badge>
          )}
          {n > 0 && (
            <Badge size="xs" color="red" variant="light">
              {`⚠ ${String(n)}`}
            </Badge>
          )}
          {members.slice(1).map((m) => (
            <span
              key={m.id}
              aria-hidden
              title={m.name}
              style={{ width: 8, height: 8, borderRadius: 4, background: m.color }}
            />
          ))}
        </Group>
      </UnstyledButton>
      <VisuallyHidden id={descId}>{describe}</VisuallyHidden>
    </>
  );
}

export interface Column {
  key: string;
  label: string;
  header: ReactNode;
  date: string;
  /** Day view lanes: a crew member's id, null for unassigned; undefined in the week view. */
  crewId?: string | null;
}

export const inColumn = (c: Column, v: Visit, tz: string) =>
  zonedParts(v.startsAt, tz).date === c.date &&
  (c.crewId === undefined ||
    (c.crewId === null ? v.crewMemberIds.length === 0 : v.crewMemberIds.includes(c.crewId)));

const dropProps = (onDrop: (offsetPx: number) => void) => ({
  onDragOver: (e: DragEvent) => {
    e.preventDefault();
  },
  onDrop: (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    onDrop(e.clientY - e.currentTarget.getBoundingClientRect().top);
  },
});

export function TimeGrid({
  columns,
  visits,
  blocks,
  hours: [startHour, endHour],
  tz,
  crew,
  events,
  onDrop,
  onBlock,
}: {
  columns: readonly Column[];
  visits: readonly Visit[];
  blocks: readonly BlockedTime[];
  hours: readonly [number, number];
  tz: string;
  crew: ReadonlyMap<string, CrewMember>;
  events: CardEvents;
  onDrop: (c: Column, offsetPx: number) => void;
  onBlock: (b: BlockedTime) => void;
}) {
  const first = startHour * 60;
  const total = (endHour - startHour) * 60;
  const hourPx = 60 * PX_PER_MIN;
  /** Clipped to the working day; a short stub with an arrow marks time outside it. */
  const place = (startMin: number, endMin: number) => {
    const top = Math.min(Math.max(startMin - first, 0), total - 20);
    const bottom = Math.max(Math.min(endMin - first, total), top + 20);
    const clip = `${startMin < first ? '▲' : ''}${endMin > first + total ? '▼' : ''}`;
    return { top: top * PX_PER_MIN, height: (bottom - top) * PX_PER_MIN, clip };
  };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `44px repeat(${String(columns.length)}, minmax(110px, 1fr))`,
        }}
      >
        <div />
        {columns.map((c) => (
          <div
            key={c.key}
            style={{ padding: 4, borderBottom: '1px solid var(--mantine-color-default-border)' }}
          >
            {c.header}
          </div>
        ))}
        <div style={{ position: 'relative', height: total * PX_PER_MIN }} aria-hidden>
          {Array.from({ length: endHour - startHour }, (_, i) => (
            <Text key={i} size="xs" c="dimmed" style={{ position: 'absolute', top: i * hourPx }}>
              {`${String(startHour + i).padStart(2, '0')}:00`}
            </Text>
          ))}
        </div>
        {columns.map((c) => {
          const dayStart = zonedToUtc(c.date, '00:00', tz).getTime();
          const dayEnd = zonedToUtc(addDays(c.date, 1), '00:00', tz).getTime();
          const mine = visits.filter((v) => inColumn(c, v, tz));
          const spans = new Map(mine.map((v) => [v.id, spanOn(c.date, v.startsAt, v.endsAt, tz)]));
          const placed = layoutDay(
            mine.map((v) => ({ id: v.id, ...(spans.get(v.id) ?? { startMin: 0, endMin: 0 }) })),
          );
          return (
            <div
              key={c.key}
              role="group"
              aria-label={c.label}
              {...dropProps((y) => {
                onDrop(c, y);
              })}
              style={{
                position: 'relative',
                height: total * PX_PER_MIN,
                borderLeft: '1px solid var(--mantine-color-default-border)',
                background: `repeating-linear-gradient(to bottom, var(--mantine-color-default-border) 0 1px, transparent 1px ${String(hourPx)}px)`,
              }}
            >
              {blocks
                .filter(
                  (b) =>
                    Date.parse(b.startsAt) < dayEnd &&
                    dayStart < Date.parse(b.endsAt) &&
                    (c.crewId === undefined ||
                      b.crewMemberId === null ||
                      b.crewMemberId === c.crewId),
                )
                .map((b) => {
                  const s = spanOn(c.date, b.startsAt, b.endsAt, tz);
                  const p = place(s.startMin, s.endMin);
                  const who =
                    b.crewMemberId === null ? 'Everyone' : (crew.get(b.crewMemberId)?.name ?? '');
                  return (
                    <UnstyledButton
                      key={b.id}
                      aria-label={`Blocked ${timeRange(b.startsAt, b.endsAt, tz)}, ${who}: ${b.reason}`}
                      onClick={() => {
                        onBlock(b);
                      }}
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        top: p.top,
                        height: p.height,
                        background: HATCH,
                      }}
                    >
                      <Text size="xs" c="dimmed" px={4} truncate>
                        {`${who}: ${b.reason}`}
                      </Text>
                    </UnstyledButton>
                  );
                })}
              {placed.map((p) => {
                const v = mine.find((x) => x.id === p.id);
                if (!v) return null;
                const at = place(p.top, p.top + p.height);
                return (
                  <VisitCard
                    key={v.id}
                    v={v}
                    tz={tz}
                    crew={crew}
                    lane={c.crewId}
                    clip={at.clip}
                    events={{
                      ...events,
                      onPick: (x, grab) => {
                        events.onPick(x, grab, c.crewId);
                      },
                    }}
                    style={{
                      position: 'absolute',
                      top: at.top,
                      height: at.height - 2,
                      // Overlaps cascade: each runs to the right edge, later columns on top, so
                      // an earlier card keeps its full width above the overlap.
                      left: `calc(${String((p.col / p.cols) * 100)}% + 2px)`,
                      right: 2,
                      zIndex: 1 + p.col,
                    }}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MonthGrid({
  dates,
  month,
  visits,
  tz,
  crew,
  events,
  onDrop,
}: {
  dates: readonly string[];
  month: string;
  visits: readonly Visit[];
  tz: string;
  crew: ReadonlyMap<string, CrewMember>;
  events: CardEvents;
  onDrop: (date: string) => void;
}) {
  const weekday = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', weekday: 'short' });
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(96px, 1fr))' }}>
        {dates.slice(0, 7).map((d) => (
          <Text key={d} size="xs" fw={600} p={4}>
            {weekday.format(new Date(`${d}T12:00:00Z`))}
          </Text>
        ))}
        {dates.map((d) => (
          <div
            key={d}
            role="group"
            aria-label={dayLabel(d)}
            {...dropProps(() => {
              onDrop(d);
            })}
            style={{
              minHeight: 96,
              padding: 2,
              border: '1px solid var(--mantine-color-default-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
              opacity: d.startsWith(month) ? 1 : 0.55,
            }}
          >
            <Text size="xs" c="dimmed">
              {String(Number(d.slice(8)))}
            </Text>
            {visits
              .filter((v) => zonedParts(v.startsAt, tz).date === d)
              .map((v) => (
                <VisitCard key={v.id} v={v} tz={tz} crew={crew} events={events} compact />
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
