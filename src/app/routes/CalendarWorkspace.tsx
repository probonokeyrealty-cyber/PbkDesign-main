import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Link, useSearchParams } from 'react-router';
import { addDays, addMonths, endOfMonth, format, startOfMonth, startOfWeek } from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { Calendar } from '../components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { bridgeRequest } from '../utils/runtimeBridge';
import './CalendarWorkspace.css';

const zone = 'America/Los_Angeles';
const dateInZone = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const clockInZone = new Intl.DateTimeFormat('en-US', {
  timeZone: zone,
  hour: 'numeric',
  minute: '2-digit',
});
const hourInZone = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const audienceLabels = {
  all: 'All',
  realtors: 'Realtors',
  investors: 'Investors',
  ava: 'Ava',
  'jv-partners': 'JV partners',
  homeowners: 'Homeowners',
} as const;
const lists = {
  all: 'Everything',
  upcoming: 'Upcoming',
  review: 'Needs review',
  followups: 'Follow-ups',
  conflicts: 'Conflicts',
  practice: 'Practice',
} as const;
const views = { day: 'Day', week: 'Week', month: 'Month', agenda: 'Agenda' } as const;
const statuses: Record<string, string> = {
  confirmed: 'Confirmed',
  proposed: 'Proposed',
  'needs-review': 'Needs review',
  scheduled: 'Scheduled',
  practice: 'Practice',
  rescheduled: 'Rescheduled',
  cancelled: 'Cancelled',
  'no-show': 'No-show',
  completed: 'Complete',
};
const sourceStates = {
  available: 'Available',
  unavailable: 'Temporarily unavailable',
  limited: 'Some results may be missing',
  disconnected: 'Not connected',
} as const;

type Audience = keyof typeof audienceLabels;
type List = keyof typeof lists;
type View = keyof typeof views;
type CalendarItem = {
  id: string;
  title: string;
  kind: 'appointment' | 'follow-up' | 'milestone' | 'practice';
  status: string;
  source: string;
  start: string | null;
  end: string | null;
  startDate?: string;
  endDate?: string;
  audiences: Exclude<Audience, 'all'>[];
  conflicts: string[];
  busy: boolean;
  owner?: string;
  href?: string;
  handoffStatus?: string;
};
type CalendarData = {
  ownershipIncomplete?: boolean;
  items: CalendarItem[];
  sources: { id: string; label: string; status: keyof typeof sourceStates }[];
};

const key = (date: Date) => format(date, 'yyyy-MM-dd');
const localDate = (value: string) => new Date(value + 'T12:00:00');
const matchesDate = (value: string | null) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = localDate(value);
  return !Number.isNaN(+date) && key(date) === value;
};
const validOption = <T extends Record<string, string>>(
  value: string | null,
  options: T,
  fallback: keyof T
) => (value && Object.hasOwn(options, value) ? (value as keyof T) : fallback);
const eventDate = (value: string) => dateInZone.format(new Date(value));
const itemStatus = (item: CalendarItem) => statuses[item.status] || 'Needs review';

function itemTime(item: CalendarItem, day?: string) {
  if (item.startDate) return 'All day';
  if (!item.start) return 'Time to confirm';
  const start = clockInZone.format(new Date(item.start));
  if (!item.end) return start;
  const end = clockInZone.format(new Date(item.end));
  if (day) {
    const startsHere = eventDate(item.start) === day;
    const endsHere = eventDate(item.end) === day;
    if (!startsHere) return endsHere ? 'Continues until ' + end : 'Continues all day';
    if (!endsHere) return start + ' – midnight';
  }
  return start + ' – ' + end;
}

function inDay(item: CalendarItem, day: string) {
  if (item.startDate)
    return item.startDate <= day && (item.endDate ? day < item.endDate : day === item.startDate);
  if (!item.start) return false;
  const latest = item.end
    ? eventDate(new Date(Date.parse(item.end) - 1).toISOString())
    : eventDate(item.start);
  return eventDate(item.start) <= day && day <= latest;
}

function inList(item: CalendarItem, list: List, today: string) {
  if (list === 'practice') return item.kind === 'practice';
  if (item.kind === 'practice') return false;
  if (list === 'upcoming')
    return item.status === 'confirmed' && !!item.start && item.start >= new Date().toISOString();
  if (list === 'review') return item.status === 'needs-review' || item.status === 'proposed';
  if (list === 'followups')
    return (
      item.kind === 'follow-up' &&
      !['cancelled', 'completed', 'no-show'].includes(item.status) &&
      (!item.start || eventDate(item.start) <= today || item.status === 'scheduled')
    );
  if (list === 'conflicts') return item.conflicts.length > 0;
  return true;
}

function minuteOfDay(value: string) {
  const [hour, minute] = hourInZone.format(new Date(value)).split(':').map(Number);
  return hour * 60 + minute;
}

function eventBounds(item: CalendarItem, day: string) {
  const start = item.start && eventDate(item.start) === day ? minuteOfDay(item.start) : 0;
  const end = item.end ? (eventDate(item.end) === day ? minuteOfDay(item.end) : 1440) : start + 30;
  return { start, end: Math.max(start + 15, end) };
}

function dayBlocks(items: CalendarItem[], day: string) {
  const blocks = items
    .filter((item) => !item.startDate && item.start && inDay(item, day))
    .map((item) => ({ item, ...eventBounds(item, day), lane: 0, width: 1 }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let group: typeof blocks = [];
  let laneEnds: number[] = [];
  let groupEnd = 0;
  for (const block of blocks) {
    if (block.start >= groupEnd) {
      group.forEach((entry) => {
        entry.width = laneEnds.length;
      });
      group = [];
      laneEnds = [];
    }
    const open = laneEnds.findIndex((end) => end <= block.start);
    block.lane = open < 0 ? laneEnds.length : open;
    laneEnds[block.lane] = block.end;
    group.push(block);
    groupEnd = Math.max(groupEnd, block.end);
  }
  group.forEach((entry) => {
    entry.width = laneEnds.length;
  });
  return blocks;
}

function CalendarEvent({
  item,
  day,
  onOpen,
  style,
}: {
  item: CalendarItem;
  day?: string;
  onOpen: (item: CalendarItem, element: HTMLButtonElement) => void;
  style?: CSSProperties;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className="pbk-calendar-event"
          style={style}
          data-state={item.status}
          onClick={(event) => onOpen(item, event.currentTarget)}
        >
          <span className="pbk-calendar-event-title">{item.title}</span>
          <span className="pbk-calendar-event-time">{itemTime(item, day)}</span>
          <span className="pbk-calendar-event-status">
            {itemStatus(item)}
            {item.conflicts.length ? ' · Conflict' : ''}
          </span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          className="pbk-calendar-preview"
          data-calendar-preview
          side="right"
          align="start"
          sideOffset={4}
          collisionPadding={12}
        >
          <strong>{item.title}</strong>
          <span>
            {item.start && format(localDate(eventDate(item.start)), 'EEE, MMM d') + ' · '}
            {itemTime(item)}
          </span>
          <span>
            {itemStatus(item)}
            {item.audiences.length
              ? ' · ' + item.audiences.map((entry) => audienceLabels[entry]).join(', ')
              : ''}
          </span>
          <span>{item.owner || 'Owner to confirm'}</span>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export default function CalendarWorkspace() {
  const [params, setParams] = useSearchParams();
  const today = eventDate(new Date().toISOString());
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 720px)').matches);
  const dateParam = params.get('date');
  const date = localDate(matchesDate(dateParam) ? dateParam! : today);
  const selectedDay = key(date);
  const view = validOption(params.get('view'), views, narrow ? 'agenda' : 'week') as View;
  const audience = validOption(params.get('audience'), audienceLabels, 'all') as Audience;
  const list = validOption(params.get('list'), lists, 'all') as List;
  const week = startOfWeek(date, { weekStartsOn: 1 });
  const start = view === 'day' ? date : view === 'month' ? startOfMonth(date) : week;
  const end =
    view === 'day'
      ? addDays(date, 1)
      : view === 'month'
        ? addDays(endOfMonth(date), 1)
        : addDays(week, 7);
  const rangeStart = key(start);
  const rangeEnd = key(end);
  const periodKey = rangeStart + '/' + rangeEnd;
  const [data, setData] = useState<{ period: string; calendar: CalendarData } | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [hiddenSources, setHiddenSources] = useState<string[]>([]);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const query = matchMedia('(max-width: 720px)');
    const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    bridgeRequest<CalendarData>({
      path: '/api/calendar?' + new URLSearchParams({ from: rangeStart, to: rangeEnd }),
      signal: controller.signal,
    })
      .then((calendar) => {
        if (controller.signal.aborted) return;
        if (!calendar || !Array.isArray(calendar.items) || !Array.isArray(calendar.sources)) {
          throw new Error('Invalid calendar response');
        }
        setData({ period: periodKey, calendar });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(null);
          setOpenedId(null);
          setFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [periodKey, rangeEnd, rangeStart, revision]);

  const active = data?.period === periodKey && !failed ? data.calendar : null;
  const items = active?.items || [];
  const sources = active?.sources || [];
  const opened = items.find((item) => item.id === openedId);
  const visible = items.filter(
    (item) =>
      !hiddenSources.includes(item.source) &&
      (audience === 'all' || item.audiences.includes(audience))
  );
  const results = visible.filter((item) => inList(item, list, today));
  const undated = results.filter((item) => !item.start && !item.startDate);
  const overdue = results.filter(
    (item) =>
      item.kind === 'follow-up' &&
      !!item.start &&
      eventDate(item.start) < today &&
      eventDate(item.start) < rangeStart
  );
  const shown = results.filter((item) => !overdue.includes(item) && !undated.includes(item));
  const days = Array.from(
    { length: view === 'day' ? 1 : view === 'month' ? endOfMonth(date).getDate() : 7 },
    (_, index) => addDays(start, index)
  );
  const compactWeek = view === 'week' && narrow;
  const grid = view === 'day' || (view === 'week' && !compactWeek);
  const dayKeys = days.map(key);
  const byDay = dayKeys.map((day) => shown.filter((item) => inDay(item, day)));
  const rowGroups = grid ? byDay.map((entries, index) => dayBlocks(entries, dayKeys[index])) : [];
  const blocks = rowGroups.flat();
  const startHour = Math.min(8, ...blocks.map((block) => Math.floor(block.start / 60)));
  const endHour = Math.max(18, ...blocks.map((block) => Math.min(24, Math.ceil(block.end / 60))));
  const hours = Array.from({ length: endHour - startHour }, (_, index) => index + startHour);
  const gridStyle = { '--days': days.length, '--hours': hours.length } as CSSProperties;
  const partial =
    sources.some((source) => source.status !== 'available') || active?.ownershipIncomplete;
  const collisionItems = opened ? items.filter((item) => opened.conflicts.includes(item.id)) : [];

  function update(entries: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(entries)) next.set(name, value);
    setParams(next);
  }

  function changePeriod(direction: number) {
    update({
      date: key(
        view === 'month'
          ? addMonths(date, direction)
          : addDays(date, direction * (view === 'day' ? 1 : 7))
      ),
    });
  }

  function open(item: CalendarItem, element: HTMLButtonElement) {
    trigger.current = element;
    setOpenedId(item.id);
  }
  const renderList = (entries: CalendarItem[], day?: string) =>
    entries.map((item) => <CalendarEvent key={item.id} item={item} day={day} onOpen={open} />);

  return (
    <Tooltip.Provider delayDuration={250} skipDelayDuration={120}>
      <div className="pbk-calendar-workspace">
        <header className="pbk-calendar-header">
          <div>
            <p className="pbk-calendar-kicker">
              <CalendarDays size={16} aria-hidden="true" /> Acquisitions desk
            </p>
            <h1 ref={heading} tabIndex={-1}>
              Calendar
            </h1>
            <p>Appointments, follow-ups, and Ava’s schedule.</p>
          </div>
          <div className="pbk-calendar-header-actions">
            <span className="pbk-calendar-badge">Read-only</span>
            <div className="pbk-calendar-nav" role="group" aria-label="Calendar period">
              <button
                type="button"
                className="pbk-calendar-control"
                aria-label="Previous period"
                onClick={() => changePeriod(-1)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                className="pbk-calendar-control pbk-calendar-today"
                onClick={() => update({ date: today })}
              >
                Today
              </button>
              <button
                type="button"
                className="pbk-calendar-control"
                aria-label="Next period"
                onClick={() => changePeriod(1)}
              >
                <ChevronRight size={17} />
              </button>
              <button
                type="button"
                className="pbk-calendar-control"
                aria-label="Refresh calendar"
                disabled={loading}
                onClick={() => setRevision((value) => value + 1)}
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </div>
        </header>

        <div className="pbk-calendar-bar">
          <fieldset className="pbk-calendar-audiences">
            <legend>Show</legend>
            {Object.entries(audienceLabels).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="calendar-audience"
                  checked={audience === value}
                  onChange={() => update({ audience: value })}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <label className="pbk-calendar-audience-select">
            <span>Show</span>
            <select
              aria-label="Audience"
              value={audience}
              onChange={(event) => update({ audience: event.target.value })}
            >
              {Object.entries(audienceLabels).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="pbk-calendar-view-picker" role="group" aria-label="Calendar view">
            {Object.entries(views).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => update({ view: value })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="pbk-calendar-layout">
          <aside className="pbk-calendar-panel pbk-calendar-rail" aria-label="Calendar filters">
            <div className="pbk-calendar-picker">
              <Calendar
                mode="single"
                selected={date}
                month={date}
                today={localDate(today)}
                weekStartsOn={1}
                onMonthChange={(next) => update({ date: key(next) })}
                onSelect={(next) => next && update({ date: key(next) })}
              />
            </div>
            <div className="pbk-calendar-list-picker">
              <h2>Smart Lists</h2>
              <div className="pbk-calendar-list-buttons">
                {Object.entries(lists).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={list === value}
                    onClick={() => update({ list: value })}
                  >
                    {label}
                    <span>
                      {visible.filter((item) => inList(item, value as List, today)).length}
                    </span>
                  </button>
                ))}
              </div>
              <label className="pbk-calendar-list-select">
                <span className="sr-only">Smart List</span>
                <select value={list} onChange={(event) => update({ list: event.target.value })}>
                  {Object.entries(lists).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label} ({visible.filter((item) => inList(item, value as List, today)).length}
                      )
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="pbk-calendar-sources">
              <summary>Sources</summary>
              {sources.map((source) => (
                <div key={source.id}>
                  {['pbk', 'ava'].includes(source.id) && source.status !== 'unavailable' ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={!hiddenSources.includes(source.id)}
                        onChange={(event) =>
                          setHiddenSources((current) =>
                            event.target.checked
                              ? current.filter((entry) => entry !== source.id)
                              : [...current, source.id]
                          )
                        }
                      />
                      {source.label}
                    </label>
                  ) : (
                    <span>{source.label}</span>
                  )}
                  <small>{sourceStates[source.status]}</small>
                </div>
              ))}
              {!sources.length && <p>Source status is unavailable.</p>}
            </details>
          </aside>

          <section
            className="pbk-calendar-panel pbk-calendar-main"
            aria-labelledby="calendar-period"
          >
            <header className="pbk-calendar-period">
              <div>
                <h2 id="calendar-period">
                  {view === 'month'
                    ? format(date, 'MMMM yyyy')
                    : view === 'day'
                      ? format(date, 'EEEE, MMM d')
                      : format(start, 'MMM d') + ' – ' + format(addDays(end, -1), 'MMM d, yyyy')}
                </h2>
                <p>
                  {audienceLabels[audience]} · {lists[list]}
                </p>
              </div>
              <span>Pacific time</span>
            </header>
            <div className="pbk-calendar-status">
              <p role="status" className="pbk-calendar-result" data-unavailable={failed}>
                {loading
                  ? 'Loading calendar…'
                  : failed
                    ? 'Calendar could not load. Use Refresh calendar to retry.'
                    : results.length + (results.length === 1 ? ' item' : ' items')}
              </p>
              {partial && !failed && (
                <p className="pbk-calendar-coverage">Conflict coverage is limited. See Sources.</p>
              )}
            </div>

            {view === 'agenda' && (
              <div className="pbk-calendar-date-strip">
                {days.map((day) => (
                  <button
                    key={key(day)}
                    type="button"
                    aria-label={format(day, 'EEEE, MMMM d')}
                    aria-pressed={key(day) === selectedDay}
                    onClick={() => {
                      update({ date: key(day) });
                      document
                        .getElementById('calendar-agenda-' + key(day))
                        ?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    <span>{format(day, 'EEE')}</span>
                    <strong>{format(day, 'd')}</strong>
                  </button>
                ))}
              </div>
            )}

            {!grid && view === 'month' && (
              <div className="pbk-calendar-month">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => (
                  <span key={label}>{label}</span>
                ))}
                {days.map((day, index) => (
                  <button
                    key={key(day)}
                    type="button"
                    style={
                      index === 0 ? { gridColumnStart: ((day.getDay() + 6) % 7) + 1 } : undefined
                    }
                    aria-label={format(day, 'EEEE, MMMM d') + ', ' + byDay[index].length + ' items'}
                    aria-current={key(day) === today ? 'date' : undefined}
                    onClick={() => update({ date: key(day), view: 'day' })}
                  >
                    <strong>{format(day, 'd')}</strong>
                    <small>{byDay[index].length > 0 ? byDay[index].length : ''}</small>
                  </button>
                ))}
              </div>
            )}

            {grid && (
              <div
                className="pbk-calendar-scroll"
                tabIndex={0}
                role="region"
                aria-label="Timed calendar grid"
              >
                <div className="pbk-calendar-grid" style={gridStyle}>
                  <div className="pbk-calendar-grid-heading" aria-hidden="true">
                    Time
                  </div>
                  {days.map((day) => (
                    <button
                      key={key(day)}
                      type="button"
                      className="pbk-calendar-grid-heading"
                      aria-current={key(day) === today ? 'date' : undefined}
                      onClick={() => update({ date: key(day), view: 'day' })}
                    >
                      {format(day, 'EEE')} <strong>{format(day, 'd')}</strong>
                    </button>
                  ))}
                  <div className="pbk-calendar-all-day-label">All day</div>
                  {byDay.map((entries, index) => (
                    <div key={dayKeys[index]} className="pbk-calendar-all-day">
                      {renderList(entries.filter((item) => item.startDate))}
                    </div>
                  ))}
                  <div className="pbk-calendar-hours" aria-hidden="true">
                    {hours.map((hour) => (
                      <span key={hour}>
                        {hour % 12 || 12}
                        {hour < 12 ? ' AM' : ' PM'}
                      </span>
                    ))}
                  </div>
                  {rowGroups.map((group, index) => (
                    <div
                      className="pbk-calendar-day-body"
                      key={dayKeys[index]}
                      data-today={dayKeys[index] === today}
                    >
                      {group.map(({ item, start: begins, end: finishes, lane, width }) => (
                        <CalendarEvent
                          key={item.id}
                          item={item}
                          day={dayKeys[index]}
                          onOpen={open}
                          style={{
                            position: 'absolute',
                            top: ((begins / 60 - startHour) / hours.length) * 100 + '%',
                            height: ((finishes - begins) / 60 / hours.length) * 100 + '%',
                            insetInlineStart: 'calc(' + (lane / width) * 100 + '% + 2px)',
                            width: 'calc(' + 100 / width + '% - 4px)',
                          }}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {view === 'agenda' && active && (
              <div className="pbk-calendar-agenda">
                {days.map((day, index) => {
                  const dayId = key(day);
                  if (!byDay[index].length && dayId !== selectedDay) return null;
                  return (
                    <section key={dayId} id={'calendar-agenda-' + dayId}>
                      <h3>{format(day, 'EEEE, MMM d')}</h3>
                      {byDay[index].length ? (
                        renderList(byDay[index], dayId)
                      ) : (
                        <p>No items for this day.</p>
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {compactWeek && active && (
              <div className="pbk-calendar-week" role="region" aria-label="Weekly schedule">
                {days.map((day, index) => {
                  const dayId = key(day);
                  return (
                    <section
                      className="pbk-calendar-week-day"
                      key={dayId}
                      data-today={dayId === today}
                    >
                      <h3>
                        <button
                          type="button"
                          className="pbk-calendar-week-date"
                          aria-label={`Open ${format(day, 'EEEE, MMMM d')} in Day view`}
                          aria-current={dayId === today ? 'date' : undefined}
                          onClick={() => update({ date: dayId, view: 'day' })}
                        >
                          <span>{format(day, 'EEE, MMM d')}</span>
                          {dayId === today && <span className="pbk-calendar-badge">Today</span>}
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      </h3>
                      {byDay[index].length ? (
                        <div className="pbk-calendar-week-events">{renderList(byDay[index], dayId)}</div>
                      ) : (
                        <p>No items for this day.</p>
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {undated.length > 0 && (
              <section className="pbk-calendar-extra">
                <h3>Time to confirm</h3>
                {renderList(undated)}
              </section>
            )}
            {overdue.length > 0 && (
              <section className="pbk-calendar-extra">
                <h3>Overdue follow-ups</h3>
                {renderList(overdue)}
              </section>
            )}
            {!loading && !failed && !results.length && (
              <div className="pbk-calendar-empty">
                <CalendarDays size={22} aria-hidden="true" />
                <p>
                  {list === 'conflicts' && partial
                    ? 'No conflicts found in the available records.'
                    : 'No matching items in this view.'}
                </p>
                {audience !== 'all' && (
                  <button
                    type="button"
                    className="pbk-calendar-control"
                    onClick={() => update({ audience: 'all' })}
                  >
                    Show all audiences
                  </button>
                )}
              </div>
            )}
          </section>
        </div>

        <Dialog
          open={Boolean(opened)}
          onOpenChange={(value) => {
            if (!value) setOpenedId(null);
          }}
        >
          {opened && (
            <DialogContent
              className="pbk-calendar-detail"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                detailHeading.current?.focus();
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                setOpenedId(null);
              }}
              onEscapeKeyDown={(event) => {
                event.stopPropagation();
                setOpenedId(null);
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                (trigger.current?.isConnected ? trigger.current : heading.current)?.focus();
              }}
            >
              <DialogTitle asChild>
                <h2 ref={detailHeading} tabIndex={-1}>
                  {opened.title}
                </h2>
              </DialogTitle>
              <DialogDescription>
                {itemStatus(opened)} · {itemTime(opened)}
                {opened.start ? ' Pacific' : ''}
              </DialogDescription>
              <dl>
                <dt>Owner</dt>
                <dd>{opened.owner || 'Owner to confirm'}</dd>
                {opened.start && (
                  <>
                    <dt>Date</dt>
                    <dd>{format(localDate(eventDate(opened.start)), 'EEEE, MMMM d, yyyy')}</dd>
                  </>
                )}
                {opened.audiences.length > 0 && (
                  <>
                    <dt>Audience</dt>
                    <dd>{opened.audiences.map((entry) => audienceLabels[entry]).join(', ')}</dd>
                  </>
                )}
                <dt>Source</dt>
                <dd>
                  {sources.find((source) => source.id === opened.source)?.label || 'PBK workspace'}
                </dd>
              </dl>
              {opened.kind === 'practice' && (
                <p>
                  Practice only.{' '}
                  {opened.handoffStatus === 'accepted'
                    ? 'Closer acceptance complete.'
                    : 'Review the saved handoff in Inbox.'}
                </p>
              )}
              {collisionItems.length > 0 && (
                <section>
                  <h3>Overlapping items</h3>
                  {collisionItems.map((item) => (
                    <button
                      className="pbk-calendar-control"
                      type="button"
                      key={item.id}
                      onClick={() => setOpenedId(item.id)}
                    >
                      {item.title}
                    </button>
                  ))}
                </section>
              )}
              {opened.href && (
                <Link className="pbk-calendar-open" to={opened.href}>
                  {opened.href.startsWith('/leads/')
                    ? 'Open lead'
                    : opened.kind === 'practice'
                      ? 'Open handoff'
                      : opened.href === '/campaigns'
                        ? 'Open Campaigns'
                        : 'Review in Inbox'}
                </Link>
              )}
            </DialogContent>
          )}
        </Dialog>
      </div>
    </Tooltip.Provider>
  );
}
