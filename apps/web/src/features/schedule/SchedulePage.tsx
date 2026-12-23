import {
  addDays,
  zonedParts,
  zonedToUtc,
  type BlockedTime,
  type UnscheduledWorkOrder,
  type Visit,
} from '@openglazier/contracts';
import {
  Button,
  Card,
  Group,
  SegmentedControl,
  Stack,
  Text,
  Title,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { companyQuery } from '../../api/endpoints.js';
import { WriteError } from '../jobs/WriteError.js';
import {
  blockedTimeQuery,
  crewQuery,
  invalidateVisits,
  runSheetUrl,
  schedulingSettingsQuery,
  unscheduledQuery,
  visitQuery,
  visitsApi,
  visitsQuery,
} from './api.js';
import { BlockDialog, VisitDialog } from './VisitDialog.js';
import {
  bookedLabel,
  bookedMinutes,
  dayLabel,
  dropToStart,
  shift,
  spanOn,
  weekStart,
} from './layout.js';
import {
  KIND,
  MonthGrid,
  PX_PER_MIN,
  TimeGrid,
  inColumn,
  type CardEvents,
  type Column,
} from './TimeGrid.js';

type ScheduleView = 'day' | 'week' | 'month';
const SCHEDULE_VIEWS: readonly ScheduleView[] = ['day', 'week', 'month'];

type Drag =
  | { kind: 'visit'; v: Visit; grab: number; fromCrew: string | null | undefined }
  | { kind: 'wo'; wo: UnscheduledWorkOrder };

const monthOf = (date: string) => `${date.slice(0, 7)}-01`;
const monthTitle = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});

/** The schedule (S1–S4, S6, S8): day lanes per crew member, a week of days, or a month. */
export function SchedulePage() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: company } = useSuspenseQuery(companyQuery);
  const { data: settings } = useSuspenseQuery(schedulingSettingsQuery);
  const { data: crewList } = useSuspenseQuery(crewQuery);
  const tz = company.timezone;
  const today = zonedParts(new Date(), tz).date;
  const view = search.view ?? 'week';
  const date = search.date ?? today;
  const first =
    view === 'day'
      ? date
      : weekStart(view === 'week' ? date : monthOf(date), settings.weekStartsOn);
  const dates = Array.from({ length: view === 'day' ? 1 : view === 'week' ? 7 : 42 }, (_, i) =>
    addDays(first, i),
  );
  const to = addDays(first, dates.length);
  const visits = useQuery(visitsQuery(first, to)).data ?? []; // v1.1: live visits only
  const blocks = useQuery(blockedTimeQuery(first, to)).data ?? [];
  const unscheduled = useQuery(unscheduledQuery).data ?? [];
  const crew = new Map(crewList.map((c) => [c.id, c]));
  const drag = useRef<Drag | null>(null);
  const refocus = useRef<string | null>(null);
  const [said, say] = useState('');
  const [booking, setBooking] = useState<UnscheduledWorkOrder | null>(null);
  const [block, setBlock] = useState<BlockedTime | 'new' | null>(null);
  const opened = useQuery({
    ...visitQuery(search.visit ?? ''),
    enabled: search.visit !== undefined,
  });

  const go = (next: { view?: ScheduleView; date?: string; visit?: string }) =>
    void navigate({ to: '/schedule', search: { view, date, ...next } });
  const done = (verb: string, v: Visit) => {
    const p = zonedParts(v.startsAt, tz);
    const n = v.conflicts.length;
    say(
      `${verb} ${v.workOrderNumber} to ${dayLabel(p.date)} ${p.time}${n > 0 ? ` with ${String(n)} warning${n > 1 ? 's' : ''}` : ''}`,
    );
    refocus.current = v.id;
    return invalidateVisits(queryClient);
  };
  // A moved card remounts in its new column: once the refetched list renders, focus it again.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(`[data-visit="${refocus.current ?? ''}"]`);
    if (!el) return;
    refocus.current = null;
    el.focus();
  }, [visits]);
  const move = useMutation({
    meta: { inlineErrors: true },
    mutationFn: ({
      v,
      startsAt,
      crewMemberIds,
    }: {
      v: Visit;
      startsAt: Date;
      crewMemberIds: string[];
    }) =>
      visitsApi.update(v.id, {
        ...v,
        crewMemberIds,
        startsAt: startsAt.toISOString(),
        endsAt: new Date(
          startsAt.getTime() + Date.parse(v.endsAt) - Date.parse(v.startsAt),
        ).toISOString(),
      }),
    onSuccess: (v) => done('Moved', v),
  });
  const book = useMutation({
    meta: { inlineErrors: true },
    mutationFn: ({
      wo,
      startsAt,
      crewMemberIds,
    }: {
      wo: UnscheduledWorkOrder;
      startsAt: Date;
      crewMemberIds: string[];
    }) =>
      visitsApi.create(wo.id, {
        crewMemberIds,
        startsAt: startsAt.toISOString(),
        endsAt: new Date(
          startsAt.getTime() + settings.defaultMinutes[wo.kind] * 60_000,
        ).toISOString(),
      }),
    onSuccess: (v) => done('Booked', v),
  });

  /** Drop at `startsAt` on a lane: the visit swaps the lane it came from for this one. */
  const land = (startsAt: Date, lane: string | null | undefined) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'wo') {
      book.mutate({ wo: d.wo, startsAt, crewMemberIds: lane ? [lane] : [] });
      return;
    }
    let ids = d.v.crewMemberIds;
    if (lane !== undefined && lane !== d.fromCrew) {
      ids = ids.filter((id) => id !== d.fromCrew);
      if (lane !== null && !ids.includes(lane)) ids = [...ids, lane];
    }
    move.mutate({ v: d.v, startsAt, crewMemberIds: ids });
  };
  const events: CardEvents = {
    onOpen: (v) => {
      go({ visit: v.id });
    },
    onPick: (v, grab, lane) => {
      drag.current = { kind: 'visit', v, grab, fromCrew: lane };
    },
    onNudge: (v, days, minutes) => {
      if (move.isPending) return; // the next press needs the saved version
      move.mutate({
        v,
        startsAt: shift(v.startsAt, tz, days, minutes),
        crewMemberIds: v.crewMemberIds,
      });
    },
  };
  const header = (c: Omit<Column, 'header'>, swatch?: string) => {
    const booked = bookedMinutes(
      visits
        .filter((v) => inColumn({ ...c, header: null }, v, tz))
        .map((v) => spanOn(c.date, v.startsAt, v.endsAt, tz)),
    );
    return {
      ...c,
      header: (
        <>
          <Group gap={4} wrap="nowrap">
            {swatch && (
              <span
                aria-hidden
                style={{ width: 10, height: 10, borderRadius: 5, background: swatch }}
              />
            )}
            <Text size="sm" fw={c.date === today && view !== 'day' ? 700 : 500} truncate>
              {c.label}
            </Text>
          </Group>
          <Text size="xs" c="dimmed">
            {bookedLabel(booked)}
          </Text>
        </>
      ),
    };
  };
  const columns: Column[] =
    view === 'day'
      ? [
          ...crewList
            .filter((c) => c.active)
            .map((c) => header({ key: c.id, label: c.name, date, crewId: c.id }, c.color)),
          header({ key: 'none', label: 'Unassigned', date, crewId: null }),
        ]
      : dates.map((d) => header({ key: d, label: dayLabel(d), date: d }));
  const step = (dir: 1 | -1) =>
    view === 'day'
      ? addDays(date, dir)
      : view === 'week'
        ? addDays(date, 7 * dir)
        : monthOf(dir === 1 ? addDays(monthOf(date), 31) : addDays(monthOf(date), -1));
  const title =
    view === 'day'
      ? dayLabel(date)
      : view === 'week'
        ? `${dayLabel(first)} – ${dayLabel(addDays(first, 6))}`
        : monthTitle.format(new Date(`${monthOf(date)}T12:00:00Z`));

  return (
    // A drag that ends anywhere (dropped outside, Escape) forgets what was picked up.
    <Stack
      gap="sm"
      onDragEnd={() => {
        drag.current = null;
      }}
    >
      <Group justify="space-between">
        <Title order={2}>Schedule</Title>
        <Group gap="xs">
          <SegmentedControl
            aria-label="View"
            value={view}
            data={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
            ]}
            onChange={(v) => {
              const next = SCHEDULE_VIEWS.find((x) => x === v);
              if (next) go({ view: next });
            }}
          />
          <Button.Group>
            <Button
              variant="default"
              aria-label="Previous"
              onClick={() => {
                go({ date: step(-1) });
              }}
            >
              ‹
            </Button>
            <Button
              variant="default"
              onClick={() => {
                go({ date: today });
              }}
            >
              Today
            </Button>
            <Button
              variant="default"
              aria-label="Next"
              onClick={() => {
                go({ date: step(1) });
              }}
            >
              ›
            </Button>
          </Button.Group>
          <Button
            variant="default"
            onClick={() => {
              setBlock('new');
            }}
          >
            Block time
          </Button>
          <Button
            component="a"
            variant="default"
            href={runSheetUrl(date)}
            target="_blank"
            rel="noreferrer"
          >
            Run sheet
          </Button>
        </Group>
      </Group>
      <Text fw={500}>{title}</Text>
      <WriteError
        error={move.error ?? book.error}
        onReload={() => {
          move.reset();
          book.reset();
          void invalidateVisits(queryClient);
        }}
      />
      <VisuallyHidden role="status">{said}</VisuallyHidden>
      <Card withBorder component="section" aria-label="To schedule" p="xs">
        <Title order={3} size="h6" mb={4}>
          To schedule
        </Title>
        {unscheduled.length === 0 && (
          <Text c="dimmed" size="sm">
            Every open work order has a visit.
          </Text>
        )}
        <Group gap={6}>
          {unscheduled.map((wo) => (
            <UnstyledButton
              key={wo.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', wo.id);
                drag.current = { kind: 'wo', wo };
              }}
              onClick={() => {
                setBooking(wo);
              }}
              title="Drag onto the calendar, or click to pick a time"
              style={{
                padding: 6,
                borderRadius: 4,
                boxShadow: '0 0 0 1px var(--mantine-color-default-border)',
              }}
            >
              <Text size="sm" fw={500}>{`${KIND[wo.kind]} · ${wo.number}`}</Text>
              <Text size="xs" c="dimmed">{`${wo.jobNumber} · ${wo.customerName}`}</Text>
            </UnstyledButton>
          ))}
        </Group>
      </Card>
      {view === 'month' ? (
        <MonthGrid
          dates={dates}
          month={date.slice(0, 7)}
          visits={visits}
          tz={tz}
          crew={crew}
          events={events}
          onDrop={(d) => {
            // A month cell keeps the visit's local time (a work order lands at the day start).
            const t =
              drag.current?.kind === 'visit'
                ? zonedParts(drag.current.v.startsAt, tz).time
                : `${String(settings.dayStartHour).padStart(2, '0')}:00`;
            land(zonedToUtc(d, t, tz), undefined);
          }}
        />
      ) : (
        <TimeGrid
          columns={columns}
          visits={visits}
          blocks={blocks}
          hours={[settings.dayStartHour, settings.dayEndHour]}
          tz={tz}
          crew={crew}
          events={events}
          onDrop={(c, y) => {
            land(
              dropToStart(
                c.date,
                y - (drag.current?.kind === 'visit' ? drag.current.grab : 0),
                PX_PER_MIN,
                settings.dayStartHour,
                tz,
              ),
              c.crewId,
            );
          }}
          onBlock={setBlock}
        />
      )}
      {opened.data && search.visit !== undefined && (
        <VisitDialog
          key={opened.data.id}
          visit={opened.data}
          onClose={() => {
            go({});
          }}
        />
      )}
      {booking && (
        <VisitDialog
          wo={booking}
          onClose={() => {
            setBooking(null);
          }}
        />
      )}
      {block && (
        <BlockDialog
          date={date}
          tz={tz}
          hours={[settings.dayStartHour, settings.dayEndHour]}
          crew={crewList}
          onClose={() => {
            setBlock(null);
          }}
          {...(block === 'new' ? {} : { block })}
        />
      )}
    </Stack>
  );
}
