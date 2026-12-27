/**
 * CalendarView — an Outlook-Calendar-like experience over Microsoft Graph.
 *
 * Views: Month (default, 6×7 grid), Week (7 day columns), Day, Agenda (list).
 * Features: calendars picker, event detail modal (with Join link, attendees,
 * Accept/Tentative/Decline), create & edit events, delete. Everything calls
 * Graph (delegated /me). Required scope: Calendars.ReadWrite.
 */

import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  fetchCalendars,
  fetchCalendarView,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  respondToEvent,
} from '../../services/graph/calendar';
import type {
  CalEvent,
  Calendar,
  CalEventInput,
  CalAttendee,
  ResponseAction,
} from '../../services/graph/calendar';
import './calendar.css';

type CalViewMode = 'month' | 'week' | 'day' | 'agenda';

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_PX = 48;
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// ───────────────────── date helpers ─────────────────────

function startOfDay(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}
function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}
function startOfWeek(d: Date): Date {
  const c = startOfDay(d);
  c.setDate(c.getDate() - c.getDay());
  return c;
}
function monthGridStart(d: Date): Date {
  return startOfWeek(new Date(d.getFullYear(), d.getMonth(), 1));
}
function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Parse a Graph date — appends Z for UTC wall times that lack an offset. */
function parseGraphDate(dt?: { dateTime?: string; date?: string; timeZone?: string }): Date {
  if (!dt) return new Date(NaN);
  if (dt.date && !dt.dateTime) return new Date(`${dt.date}T00:00:00`);
  let s = dt.dateTime ?? '';
  const hasOffset = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  if (!hasOffset && (dt.timeZone === 'UTC' || !dt.timeZone)) s = s + 'Z';
  return new Date(s);
}

function fmtTime(d: Date): string {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}
function fmtRange(ev: CalEvent): string {
  if (ev.isAllDay) return 'All day';
  const s = parseGraphDate(ev.start);
  const e = parseGraphDate(ev.end);
  if (isNaN(s.getTime())) return '';
  const datePart = s.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${datePart} · ${fmtTime(s)} – ${fmtTime(e)}`;
}

/** Date → value for <input type="datetime-local"> (local wall time). */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function toDateInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const RESPONSE_LABEL: Record<string, string> = {
  accepted: 'Accepted',
  tentativelyAccepted: 'Tentative',
  declined: 'Declined',
  notResponded: 'No response',
  organizer: 'Organizer',
  none: '',
};

// ───────────────────── timed-event lane packing ─────────────────────

interface PositionedEvent {
  ev: CalEvent;
  top: number;
  height: number;
  lane: number;
  laneCount: number;
}

function packDay(events: CalEvent[], day: Date): PositionedEvent[] {
  const dayStart = startOfDay(day).getTime();
  const timed = events
    .filter((e) => !e.isAllDay)
    .map((ev) => {
      const s = parseGraphDate(ev.start).getTime();
      const e = parseGraphDate(ev.end).getTime();
      const startMin = Math.max(0, (s - dayStart) / 60000);
      const endMin = Math.min(24 * 60, (e - dayStart) / 60000);
      return { ev, startMin, endMin: Math.max(endMin, startMin + 20) };
    })
    .sort((a, b) => a.startMin - b.startMin);

  const result: PositionedEvent[] = [];
  let cluster: typeof timed = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    const lanes: number[] = []; // lane index → end minute
    const assigned = cluster.map((item) => {
      let lane = lanes.findIndex((end) => end <= item.startMin);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(item.endMin);
      } else {
        lanes[lane] = item.endMin;
      }
      return { item, lane };
    });
    const laneCount = lanes.length;
    for (const { item, lane } of assigned) {
      result.push({
        ev: item.ev,
        top: (item.startMin / 60) * HOUR_PX,
        height: ((item.endMin - item.startMin) / 60) * HOUR_PX,
        lane,
        laneCount,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of timed) {
    if (cluster.length > 0 && item.startMin >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flush();
  return result;
}

// ───────────────────── create / edit form ─────────────────────

interface EventFormState {
  subject: string;
  isAllDay: boolean;
  start: string; // datetime-local or date
  end: string;
  location: string;
  attendees: string;
  isOnlineMeeting: boolean;
  reminder: string;
  categories: string;
  body: string;
}

function blankForm(base: Date): EventFormState {
  const s = new Date(base);
  s.setMinutes(0, 0, 0);
  s.setHours(Math.max(9, s.getHours()));
  const e = new Date(s);
  e.setHours(s.getHours() + 1);
  return {
    subject: '',
    isAllDay: false,
    start: toLocalInput(s),
    end: toLocalInput(e),
    location: '',
    attendees: '',
    isOnlineMeeting: false,
    reminder: '15',
    categories: '',
    body: '',
  };
}

function formFromEvent(ev: CalEvent): EventFormState {
  const s = parseGraphDate(ev.start);
  const e = parseGraphDate(ev.end);
  return {
    subject: ev.subject ?? '',
    isAllDay: !!ev.isAllDay,
    start: ev.isAllDay ? toDateInput(s) : toLocalInput(s),
    end: ev.isAllDay ? toDateInput(ev.isAllDay ? addDays(e, -1) : e) : toLocalInput(e),
    location: ev.location?.displayName ?? '',
    attendees: (ev.attendees ?? [])
      .map((a) => a.emailAddress?.address)
      .filter((x): x is string => !!x)
      .join(', '),
    isOnlineMeeting: !!ev.isOnlineMeeting,
    reminder: ev.reminderMinutesBeforeStart != null ? String(ev.reminderMinutesBeforeStart) : '15',
    categories: (ev.categories ?? []).join(', '),
    body: ev.body?.content ?? ev.bodyPreview ?? '',
  };
}

function buildPayload(f: EventFormState): CalEventInput {
  const emails = f.attendees
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const attendees: CalAttendee[] = emails.map((address) => ({
    emailAddress: { address },
    type: 'required',
  }));
  const categories = f.categories
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let startDT: string;
  let endDT: string;
  if (f.isAllDay) {
    startDT = `${f.start}T00:00:00`;
    // Graph treats all-day end.date as exclusive; add one day past the chosen end.
    const endBase = new Date(`${f.end}T00:00:00`);
    endDT = `${toDateInput(addDays(endBase, 1))}T00:00:00`;
  } else {
    startDT = `${f.start}:00`;
    endDT = `${f.end}:00`;
  }

  const payload: CalEventInput = {
    subject: f.subject.trim() || '(No subject)',
    isAllDay: f.isAllDay,
    start: { dateTime: startDT, timeZone: LOCAL_TZ },
    end: { dateTime: endDT, timeZone: LOCAL_TZ },
    body: { contentType: 'html', content: f.body },
    location: { displayName: f.location.trim() },
    attendees,
    categories,
    reminderMinutesBeforeStart: Number(f.reminder) || 0,
  };
  if (f.isOnlineMeeting) {
    payload.isOnlineMeeting = true;
    payload.onlineMeetingProvider = 'teamsForBusiness';
  }
  return payload;
}

// ───────────────────── main component ─────────────────────

export function CalendarView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [view, setView] = useState<CalViewMode>('month');
  const [cursor, setCursor] = useState<Date>(new Date());
  const [calendarId, setCalendarId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CalEvent | null>(null);
  const [editing, setEditing] = useState<CalEvent | null>(null);
  const [creating, setCreating] = useState<Date | null>(null);

  const myEmail = (account?.email ?? '').toLowerCase();

  // Calendars
  const { data: calendars = [] } = useQuery({
    queryKey: ['calendars', account?.id],
    queryFn: () => fetchCalendars(account!.accessToken, currentAccountIdx),
    enabled: !!account,
    staleTime: 10 * 60_000,
  });

  const isDefaultCalendar = useMemo(() => {
    if (!calendarId) return true;
    return calendars.find((c) => c.id === calendarId)?.isDefaultCalendar ?? false;
  }, [calendarId, calendars]);

  // Visible range per view
  const [rangeStart, rangeEnd] = useMemo<[Date, Date]>(() => {
    if (view === 'month') {
      const gs = monthGridStart(cursor);
      return [gs, addDays(gs, 42)];
    }
    if (view === 'week') {
      const ws = startOfWeek(cursor);
      return [ws, addDays(ws, 7)];
    }
    if (view === 'day') {
      const ds = startOfDay(cursor);
      return [ds, addDays(ds, 1)];
    }
    // agenda: 30 days from cursor
    const as = startOfDay(cursor);
    return [as, addDays(as, 30)];
  }, [view, cursor]);

  const effectiveCalId = isDefaultCalendar ? null : calendarId;

  const { data: events = [], isLoading, isError, error } = useQuery({
    queryKey: ['calendarView', account?.id, effectiveCalId, rangeStart.toISOString(), rangeEnd.toISOString()],
    queryFn: () =>
      fetchCalendarView(
        rangeStart.toISOString(),
        rangeEnd.toISOString(),
        account!.accessToken,
        currentAccountIdx,
        effectiveCalId,
      ),
    enabled: !!account,
    staleTime: 60_000,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['calendarView', account?.id] });
  };

  // Mutations
  const createMut = useMutation({
    mutationFn: (payload: CalEventInput) => createCalendarEvent(payload, account!.accessToken, currentAccountIdx),
    onSuccess: () => { toast('Event created', 'success'); setCreating(null); invalidate(); },
    onError: (e: unknown) => toast((e as Error).message || 'Failed to create event', 'error'),
  });
  const updateMut = useMutation({
    mutationFn: (args: { id: string; payload: CalEventInput }) =>
      updateCalendarEvent(args.id, args.payload, account!.accessToken, currentAccountIdx),
    onSuccess: () => { toast('Event updated', 'success'); setEditing(null); setDetail(null); invalidate(); },
    onError: (e: unknown) => toast((e as Error).message || 'Failed to update event', 'error'),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteCalendarEvent(id, account!.accessToken, currentAccountIdx),
    onSuccess: () => { toast('Event deleted', 'success'); setDetail(null); invalidate(); },
    onError: (e: unknown) => toast((e as Error).message || 'Failed to delete event', 'error'),
  });
  const respondMut = useMutation({
    mutationFn: (args: { id: string; action: ResponseAction }) =>
      respondToEvent(args.id, args.action, account!.accessToken, currentAccountIdx),
    onSuccess: () => { toast('Response sent', 'success'); setDetail(null); invalidate(); },
    onError: (e: unknown) => toast((e as Error).message || 'Failed to send response', 'error'),
  });

  // Navigation
  function navigate(delta: number) {
    if (view === 'month') setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1));
    else if (view === 'week') setCursor(addDays(cursor, delta * 7));
    else if (view === 'day') setCursor(addDays(cursor, delta));
    else setCursor(addDays(cursor, delta * 30));
  }

  const title = useMemo(() => {
    if (view === 'month') return `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
    if (view === 'day') return cursor.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    if (view === 'agenda') return `${cursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${addDays(cursor, 29).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
    const ws = startOfWeek(cursor);
    const we = addDays(ws, 6);
    const sameMonth = ws.getMonth() === we.getMonth();
    return sameMonth
      ? `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${we.getDate()}, ${ws.getFullYear()}`
      : `${MONTHS[ws.getMonth()]} ${ws.getDate()} – ${MONTHS[we.getMonth()]} ${we.getDate()}, ${we.getFullYear()}`;
  }, [view, cursor]);

  const today = new Date();

  const scopeHint = 'If this stays empty or errors, the signed-in token likely lacks the Calendars.ReadWrite Graph scope.';

  return (
    <div className="calendar-view">
      {/* Toolbar */}
      <div className="cal-toolbar">
        <button className="cal-new-btn" onClick={() => setCreating(startOfDay(cursor))} disabled={!account}>
          + New event
        </button>
        <button className="cal-nav-btn" onClick={() => navigate(-1)} aria-label="Previous">‹</button>
        <button className="cal-today-btn" onClick={() => setCursor(new Date())}>Today</button>
        <button className="cal-nav-btn" onClick={() => navigate(1)} aria-label="Next">›</button>
        <h2 className="cal-title">{title}</h2>
        <div className="cal-spacer" />
        {calendars.length > 0 && (
          <select
            className="cal-cal-picker"
            value={calendarId ?? ''}
            onChange={(e) => setCalendarId(e.target.value || null)}
            title="Calendar"
          >
            <option value="">
              {calendars.find((c) => c.isDefaultCalendar)?.name ?? 'Calendar'}
            </option>
            {calendars
              .filter((c) => !c.isDefaultCalendar)
              .map((c: Calendar) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
          </select>
        )}
        <div className="cal-view-chips">
          {(['month', 'week', 'day', 'agenda'] as CalViewMode[]).map((v) => (
            <button
              key={v}
              className={`cal-chip${view === v ? ' active' : ''}`}
              onClick={() => setView(v)}
            >
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Body states */}
      {!account ? (
        <div className="cal-empty">No account selected.</div>
      ) : isLoading ? (
        <div className="cal-loading"><span className="cal-spinner" /> Loading calendar…</div>
      ) : isError ? (
        <div className="cal-error">
          Couldn’t load events: {(error as Error)?.message || 'Unknown error'}.
          <div className="cal-error-hint">{scopeHint}</div>
        </div>
      ) : (
        <div className="cal-body">
          {view === 'month' && (
            <MonthGrid
              cursor={cursor}
              today={today}
              events={events}
              onPickDay={(d) => { setCursor(d); setView('day'); }}
              onPickEvent={setDetail}
            />
          )}
          {(view === 'week' || view === 'day') && (
            <TimeGrid
              days={view === 'day' ? [startOfDay(cursor)] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i))}
              today={today}
              events={events}
              onPickEvent={setDetail}
            />
          )}
          {view === 'agenda' && (
            <Agenda events={events} onPickEvent={setDetail} scopeHint={scopeHint} />
          )}
        </div>
      )}

      {/* Detail modal */}
      {detail && (
        <EventDetail
          ev={detail}
          myEmail={myEmail}
          onClose={() => setDetail(null)}
          onEdit={() => { setEditing(detail); }}
          onDelete={() => deleteMut.mutate(detail.id!)}
          deleting={deleteMut.isPending}
          onRespond={(action) => respondMut.mutate({ id: detail.id!, action })}
          responding={respondMut.isPending}
        />
      )}

      {/* Create modal */}
      {creating && (
        <EventForm
          initial={blankForm(creating)}
          titleText="New event"
          busy={createMut.isPending}
          onClose={() => setCreating(null)}
          onSubmit={(f) => createMut.mutate(buildPayload(f))}
        />
      )}

      {/* Edit modal */}
      {editing && (
        <EventForm
          initial={formFromEvent(editing)}
          titleText="Edit event"
          busy={updateMut.isPending}
          onClose={() => setEditing(null)}
          onSubmit={(f) => updateMut.mutate({ id: editing.id!, payload: buildPayload(f) })}
        />
      )}
    </div>
  );
}

// ───────────────────── Month grid ─────────────────────

interface MonthGridProps {
  cursor: Date;
  today: Date;
  events: CalEvent[];
  onPickDay: (d: Date) => void;
  onPickEvent: (ev: CalEvent) => void;
}

function MonthGrid({ cursor, today, events, onPickDay, onPickEvent }: MonthGridProps) {
  const gridStart = monthGridStart(cursor);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));

  const byDay = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const ev of events) {
      const d = parseGraphDate(ev.start);
      if (isNaN(d.getTime())) continue;
      const k = dateKey(d);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(ev);
    }
    return map;
  }, [events]);

  return (
    <div className="cal-month">
      <div className="cal-month-weekdays">
        {WEEKDAYS_SHORT.map((d) => <div key={d} className="cal-weekday">{d}</div>)}
      </div>
      <div className="cal-month-grid">
        {cells.map((d) => {
          const dayEvents = byDay.get(dateKey(d)) ?? [];
          const other = d.getMonth() !== cursor.getMonth();
          const isToday = sameDay(d, today);
          const shown = dayEvents.slice(0, 3);
          const extra = dayEvents.length - shown.length;
          return (
            <div
              key={dateKey(d)}
              className={`cal-month-cell${other ? ' other-month' : ''}${isToday ? ' today' : ''}`}
              onClick={() => onPickDay(d)}
            >
              <div className="cal-cell-head">
                <span className={`cal-cell-date${isToday ? ' today-num' : ''}`}>{d.getDate()}</span>
              </div>
              <div className="cal-cell-events">
                {shown.map((ev, i) => (
                  <button
                    key={ev.id ?? i}
                    className={`cal-month-event${ev.isAllDay ? ' allday' : ''}`}
                    onClick={(e) => { e.stopPropagation(); onPickEvent(ev); }}
                    title={ev.subject}
                  >
                    {!ev.isAllDay && <span className="cal-dot" />}
                    {!ev.isAllDay && <span className="cal-me-time">{fmtTime(parseGraphDate(ev.start))}</span>}
                    <span className="cal-me-title">{ev.subject || '(No subject)'}</span>
                  </button>
                ))}
                {extra > 0 && <div className="cal-more">+{extra} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────── Time grid (week/day) ─────────────────────

interface TimeGridProps {
  days: Date[];
  today: Date;
  events: CalEvent[];
  onPickEvent: (ev: CalEvent) => void;
}

function TimeGrid({ days, today, events, onPickEvent }: TimeGridProps) {
  const alldayByDay = (d: Date) =>
    events.filter((e) => e.isAllDay && sameDay(parseGraphDate(e.start), d));

  return (
    <div className="cal-timegrid">
      <div className="cal-tg-header">
        <div className="cal-tg-gutter" />
        {days.map((d) => {
          const isToday = sameDay(d, today);
          return (
            <div key={dateKey(d)} className={`cal-tg-dayhead${isToday ? ' today' : ''}`}>
              <span className="cal-tg-dayname">{WEEKDAYS_SHORT[d.getDay()]}</span>
              <span className={`cal-tg-daynum${isToday ? ' today-circle' : ''}`}>{d.getDate()}</span>
            </div>
          );
        })}
      </div>

      {/* All-day row */}
      <div className="cal-tg-allday">
        <div className="cal-tg-gutter cal-tg-allday-label">all-day</div>
        {days.map((d) => (
          <div key={dateKey(d)} className="cal-tg-allday-col">
            {alldayByDay(d).map((ev, i) => (
              <button
                key={ev.id ?? i}
                className="cal-allday-chip"
                onClick={() => onPickEvent(ev)}
                title={ev.subject}
              >
                {ev.subject || '(No subject)'}
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* Scrollable hour grid */}
      <div className="cal-tg-scroll">
        <div className="cal-tg-body" style={{ height: HOUR_PX * 24 }}>
          <div className="cal-tg-hours">
            {HOURS.map((h) => (
              <div key={h} className="cal-tg-hourrow" style={{ height: HOUR_PX }}>
                <span className="cal-tg-hourlabel">
                  {h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`}
                </span>
              </div>
            ))}
          </div>
          <div className="cal-tg-columns">
            {days.map((d) => {
              const positioned = packDay(events, d);
              return (
                <div key={dateKey(d)} className={`cal-tg-col${sameDay(d, today) ? ' today' : ''}`}>
                  {HOURS.map((h) => <div key={h} className="cal-tg-cell" style={{ height: HOUR_PX }} />)}
                  {positioned.map((p, i) => {
                    const widthPct = 100 / p.laneCount;
                    const style: CSSProperties = {
                      top: p.top,
                      height: Math.max(p.height, 18),
                      left: `calc(${p.lane * widthPct}% + 2px)`,
                      width: `calc(${widthPct}% - 4px)`,
                    };
                    return (
                      <button
                        key={p.ev.id ?? i}
                        className="cal-tg-event"
                        style={style}
                        onClick={() => onPickEvent(p.ev)}
                        title={p.ev.subject}
                      >
                        <span className="cal-tg-event-time">{fmtTime(parseGraphDate(p.ev.start))}</span>
                        <span className="cal-tg-event-title">{p.ev.subject || '(No subject)'}</span>
                        {p.ev.location?.displayName && (
                          <span className="cal-tg-event-loc">{p.ev.location.displayName}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────── Agenda ─────────────────────

interface AgendaProps {
  events: CalEvent[];
  onPickEvent: (ev: CalEvent) => void;
  scopeHint: string;
}

function Agenda({ events, onPickEvent, scopeHint }: AgendaProps) {
  const groups = useMemo(() => {
    const map = new Map<string, { date: Date; items: CalEvent[] }>();
    const sorted = [...events].sort(
      (a, b) => parseGraphDate(a.start).getTime() - parseGraphDate(b.start).getTime()
    );
    for (const ev of sorted) {
      const d = parseGraphDate(ev.start);
      if (isNaN(d.getTime())) continue;
      const k = dateKey(d);
      if (!map.has(k)) map.set(k, { date: startOfDay(d), items: [] });
      map.get(k)!.items.push(ev);
    }
    return Array.from(map.values());
  }, [events]);

  if (groups.length === 0) {
    return <div className="cal-empty">No events in this range.<div className="cal-error-hint">{scopeHint}</div></div>;
  }

  return (
    <div className="cal-agenda">
      {groups.map((g) => (
        <div key={dateKey(g.date)} className="cal-agenda-group">
          <div className="cal-agenda-date">
            <span className="cal-agenda-dow">{g.date.toLocaleDateString('en-US', { weekday: 'long' })}</span>
            <span className="cal-agenda-dnum">{g.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
          </div>
          <div className="cal-agenda-items">
            {g.items.map((ev, i) => (
              <button key={ev.id ?? i} className="cal-agenda-item" onClick={() => onPickEvent(ev)}>
                <span className="cal-agenda-time">{ev.isAllDay ? 'All day' : fmtTime(parseGraphDate(ev.start))}</span>
                <span className="cal-agenda-dot" />
                <span className="cal-agenda-main">
                  <span className="cal-agenda-subject">{ev.subject || '(No subject)'}</span>
                  {(ev.location?.displayName || ev.isOnlineMeeting) && (
                    <span className="cal-agenda-meta">
                      {ev.isOnlineMeeting ? '🎦 Online meeting' : ''}
                      {ev.isOnlineMeeting && ev.location?.displayName ? ' · ' : ''}
                      {ev.location?.displayName ?? ''}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ───────────────────── Event detail modal ─────────────────────

interface EventDetailProps {
  ev: CalEvent;
  myEmail: string;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
  onRespond: (action: ResponseAction) => void;
  responding: boolean;
}

function EventDetail({ ev, myEmail, onClose, onEdit, onDelete, deleting, onRespond, responding }: EventDetailProps) {
  const organizerEmail = (ev.organizer?.emailAddress?.address ?? '').toLowerCase();
  const isOrganizer = organizerEmail === myEmail;
  const amAttendee = (ev.attendees ?? []).some(
    (a) => (a.emailAddress?.address ?? '').toLowerCase() === myEmail
  );
  const joinUrl = ev.onlineMeeting?.joinUrl;

  return (
    <Modal onClose={onClose} style={{ width: 520, maxWidth: '92vw' }}>
      <div className="modal-header">
        <h2>{ev.subject || '(No subject)'}</h2>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="modal-body">
        <div className="cal-detail-row">
          <span className="cal-detail-ic">🕑</span>
          <span>{fmtRange(ev)}</span>
        </div>
        {ev.location?.displayName && (
          <div className="cal-detail-row"><span className="cal-detail-ic">📍</span><span>{ev.location.displayName}</span></div>
        )}
        {joinUrl && (
          <div className="cal-detail-row">
            <span className="cal-detail-ic">🎦</span>
            <a className="cal-join-btn" href={joinUrl} target="_blank" rel="noopener noreferrer">Join meeting</a>
          </div>
        )}
        {ev.organizer?.emailAddress && (
          <div className="cal-detail-row">
            <span className="cal-detail-ic">👤</span>
            <span>{ev.organizer.emailAddress.name || ev.organizer.emailAddress.address}
              <span className="cal-detail-sub"> (organizer)</span>
            </span>
          </div>
        )}
        {ev.categories && ev.categories.length > 0 && (
          <div className="cal-detail-row">
            <span className="cal-detail-ic">🏷️</span>
            <span className="cal-cats">
              {ev.categories.map((c) => <span key={c} className="cal-cat-chip">{c}</span>)}
            </span>
          </div>
        )}
        {ev.attendees && ev.attendees.length > 0 && (
          <div className="cal-detail-attendees">
            <div className="cal-detail-label">Attendees ({ev.attendees.length})</div>
            {ev.attendees.map((a, i) => (
              <div key={a.emailAddress?.address ?? i} className="cal-attendee">
                <span className="cal-attendee-name">{a.emailAddress?.name || a.emailAddress?.address}</span>
                <span className={`cal-attendee-status s-${a.status?.response ?? 'none'}`}>
                  {RESPONSE_LABEL[a.status?.response ?? 'none'] || '—'}
                </span>
              </div>
            ))}
          </div>
        )}
        {ev.bodyPreview && <div className="cal-detail-body">{ev.bodyPreview}</div>}

        {amAttendee && !isOrganizer && (
          <div className="cal-respond">
            <div className="cal-detail-label">Respond</div>
            <div className="cal-respond-btns">
              <button className="cal-resp accept" disabled={responding} onClick={() => onRespond('accept')}>Accept</button>
              <button className="cal-resp tentative" disabled={responding} onClick={() => onRespond('tentativelyAccept')}>Tentative</button>
              <button className="cal-resp decline" disabled={responding} onClick={() => onRespond('decline')}>Decline</button>
            </div>
          </div>
        )}
      </div>
      <div className="modal-footer">
        <button className="modal-btn secondary" onClick={onDelete} disabled={deleting}>
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
        <button className="modal-btn primary" onClick={onEdit}>Edit</button>
      </div>
    </Modal>
  );
}

// ───────────────────── Event form modal ─────────────────────

interface EventFormProps {
  initial: EventFormState;
  titleText: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (f: EventFormState) => void;
}

function EventForm({ initial, titleText, busy, onClose, onSubmit }: EventFormProps) {
  const [f, setF] = useState<EventFormState>(initial);
  const set = <K extends keyof EventFormState>(k: K, v: EventFormState[K]) => setF((p) => ({ ...p, [k]: v }));

  function toggleAllDay(next: boolean) {
    setF((p) => {
      if (next) {
        const s = p.start.slice(0, 10);
        const e = p.end.slice(0, 10);
        return { ...p, isAllDay: true, start: s, end: e };
      }
      const s = p.start.length === 10 ? `${p.start}T09:00` : p.start;
      const e = p.end.length === 10 ? `${p.end}T10:00` : p.end;
      return { ...p, isAllDay: false, start: s, end: e };
    });
  }

  return (
    <Modal onClose={onClose} style={{ width: 560, maxWidth: '94vw' }}>
      <div className="modal-header">
        <h2>{titleText}</h2>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="modal-body">
        <div className="form-group">
          <label className="form-label">Title</label>
          <input className="form-input" value={f.subject} onChange={(e) => set('subject', e.target.value)} placeholder="Add a title" autoFocus />
        </div>

        <label className="cal-check">
          <input type="checkbox" checked={f.isAllDay} onChange={(e) => toggleAllDay(e.target.checked)} />
          All day
        </label>

        <div className="cal-form-2col">
          <div className="form-group">
            <label className="form-label">Start</label>
            <input
              className="form-input"
              type={f.isAllDay ? 'date' : 'datetime-local'}
              value={f.start}
              onChange={(e) => set('start', e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">End</label>
            <input
              className="form-input"
              type={f.isAllDay ? 'date' : 'datetime-local'}
              value={f.end}
              onChange={(e) => set('end', e.target.value)}
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Location</label>
          <input className="form-input" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="Add a location" />
        </div>

        <div className="form-group">
          <label className="form-label">Attendees</label>
          <input className="form-input" value={f.attendees} onChange={(e) => set('attendees', e.target.value)} placeholder="comma-separated emails" />
        </div>

        <label className="cal-check">
          <input type="checkbox" checked={f.isOnlineMeeting} onChange={(e) => set('isOnlineMeeting', e.target.checked)} />
          Teams online meeting
        </label>

        <div className="cal-form-2col">
          <div className="form-group">
            <label className="form-label">Reminder (minutes before)</label>
            <input className="form-input" type="number" min={0} value={f.reminder} onChange={(e) => set('reminder', e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">Categories</label>
            <input className="form-input" value={f.categories} onChange={(e) => set('categories', e.target.value)} placeholder="comma-separated" />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Notes</label>
          <textarea className="form-input cal-textarea" value={f.body} onChange={(e) => set('body', e.target.value)} rows={4} placeholder="Add details" />
        </div>
      </div>
      <div className="modal-footer">
        <button className="modal-btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="modal-btn primary" onClick={() => onSubmit(f)} disabled={busy || !f.start || !f.end}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Modal>
  );
}
