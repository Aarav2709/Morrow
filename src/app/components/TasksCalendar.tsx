import { Bell, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { dateKey, parseDateKey } from '../../core/daily';
import { eventOffsets } from '../../core/icsReminders';
import { displayTitle } from '../../core/model';
import type { WorkspaceState } from '../../core/model';
import { tasksByDay } from '../../core/tasks';
import type { TaskRef } from '../../core/tasks';
import { eventsByDay, setEventReminders, useCalendarReminders, useCalendars } from '../calendars';
import type { DayEvent, ExternalCalendar } from '../calendars';
import { describeTime } from '../editor/Structure';
import { dateLocale, t } from '../i18n';
import { captureToToday } from '../operations';
import { Popover } from './Popover';
import { ReminderOffsets } from './ReminderOffsets';
import { TaskDetails } from './TaskDetails';
import { usePreferences } from '../platform/preferences';
import { run } from '../workspace';

export type CalendarMode = 'month' | 'week';
// a day to open the calendar on, and an event on it to open as well, its calendar's id and its own
export interface CalendarFocus {
  day: string;
  event: string | null;
}

export const eventFocusKey = (event: Pick<DayEvent, 'calendarId' | 'uid'>) =>
  `${event.calendarId}/${event.uid}`;

const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

// the first day of the week a date is in, from the day weeks start on
function weekOf(date: Date, weekStart: number): Date {
  return addDays(date, -((date.getDay() - weekStart + 7) % 7));
}

// tasks with a date, and events from calendars brought in, on a month or a week. a day picked shows
// everything on it beside the calendar, where a task can be ticked or added for that day
export function TasksCalendar({
  mode,
  tasks,
  state,
  focus = null,
}: {
  mode: CalendarMode;
  tasks: TaskRef[];
  state: WorkspaceState;
  focus?: CalendarFocus | null;
}) {
  const { weekStart } = usePreferences();
  const calendars = useCalendars();
  const todayKey = dateKey(new Date());
  const [cursor, setCursor] = useState(() => (focus && parseDateKey(focus.day)) || new Date());
  const [selected, setSelected] = useState(focus && parseDateKey(focus.day) ? focus.day : todayKey);
  const byDay = useMemo(() => tasksByDay(state, tasks), [state, tasks]);
  const [details, setDetails] = useState<TaskRef | null>(null);
  const events = useMemo(() => eventsByDay(calendars), [calendars]);
  const rules = useCalendarReminders();
  const calendarOf = (event: DayEvent) => calendars.find((calendar) => calendar.id === event.calendarId);
  const [eventMenu, setEventMenu] = useState<{ anchor: HTMLElement; event: DayEvent } | null>(null);
  const openEvent = (anchor: HTMLElement, event: DayEvent) =>
    setEventMenu(eventMenu?.anchor === anchor ? null : { anchor, event });
  // the event a notification led to opens once it is shown, which waits for the calendars to be read
  const pending = useRef(focus?.event ?? null);
  const shownEvent = (element: HTMLElement | null, event: DayEvent) => {
    if (!element || pending.current !== eventFocusKey(event)) return;
    pending.current = null;
    setEventMenu({ anchor: element, event });
  };
  const reminded = (event: DayEvent) => {
    const calendar = calendarOf(event);
    return !!calendar && eventOffsets(rules, calendar, event).minutes.length > 0;
  };

  const days = useMemo(() => {
    if (mode === 'week') {
      const start = weekOf(cursor, weekStart);
      return Array.from({ length: 7 }, (_, index) => addDays(start, index));
    }
    // whole weeks from the one the month starts in to the one it ends in
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const start = weekOf(first, weekStart);
    const end = addDays(weekOf(last, weekStart), 7);
    const count = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    return Array.from({ length: count }, (_, index) => addDays(start, index));
  }, [mode, cursor, weekStart]);

  const shift = (by: number) =>
    setCursor(
      mode === 'week' ? addDays(cursor, by * 7) : new Date(cursor.getFullYear(), cursor.getMonth() + by, 1),
    );
  const title =
    mode === 'month'
      ? cursor.toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' })
      : `${days[0]!.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })} – ${days[6]!.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const limit = mode === 'month' ? 3 : 50;

  return (
    <div className="tasks-calendar">
      <div className="tasks-calendar-main">
        <div className="tasks-calendar-head">
          <button
            type="button"
            className="icon-button"
            aria-label={mode === 'month' ? t('daily.previousMonth') : t('tasks.previousWeek')}
            onClick={() => shift(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <strong>{title}</strong>
          <button
            type="button"
            className="icon-button"
            aria-label={mode === 'month' ? t('daily.nextMonth') : t('tasks.nextWeek')}
            onClick={() => shift(1)}
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="button small"
            onClick={() => {
              setCursor(new Date());
              setSelected(todayKey);
            }}
          >
            {t('daily.today')}
          </button>
        </div>
        <div className={`tasks-calendar-grid is-${mode}`} role="grid">
          {days.slice(0, 7).map((day) => (
            <span key={`w${day.getDay()}`} className="tasks-calendar-weekday" aria-hidden="true">
              {day.toLocaleDateString(dateLocale(), { weekday: mode === 'month' ? 'short' : 'long' })}
            </span>
          ))}
          {days.map((day) => {
            const key = dateKey(day);
            const dayTasks = byDay.get(key) ?? [];
            const dayEvents = events.get(key) ?? [];
            const items = dayTasks.length + dayEvents.length;
            const outside = mode === 'month' && day.getMonth() !== cursor.getMonth();
            return (
              <div
                key={key}
                role="gridcell"
                tabIndex={0}
                aria-selected={key === selected}
                aria-label={day.toLocaleDateString(dateLocale(), { dateStyle: 'full' })}
                className={`tasks-calendar-day${outside ? ' is-outside' : ''}${key === todayKey ? ' is-today' : ''}${key === selected ? ' is-selected' : ''}`}
                onClick={() => setSelected(key)}
                onKeyDown={(event) => {
                  // a chip inside the day takes its own keys, or enter would pick the day and not open it
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelected(key);
                  }
                }}
              >
                <span className="tasks-calendar-date">{day.getDate()}</span>
                {dayEvents.slice(0, limit).map((event) => (
                  <button
                    type="button"
                    key={`e${event.calendarId}:${event.uid}`}
                    className="calendar-chip is-event"
                    title={event.calendar}
                    aria-haspopup="dialog"
                    onClick={(click) => {
                      click.stopPropagation();
                      openEvent(click.currentTarget, event);
                    }}
                  >
                    {reminded(event) && (
                      <Bell
                        size={10}
                        className="calendar-chip-bell"
                        aria-label={t('tasks.eventHasReminders')}
                      />
                    )}
                    {event.time && <span className="calendar-chip-time">{describeTime(event.time)}</span>}
                    {event.title || t('tasks.untitledEvent')}
                  </button>
                ))}
                {dayTasks.slice(0, Math.max(0, limit - dayEvents.length)).map((task) => (
                  <button
                    type="button"
                    key={`t${task.pageId}:${task.index}`}
                    className={`calendar-chip is-task${task.checked ? ' is-done' : ''}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setDetails(task);
                    }}
                  >
                    {task.repeat ? '🔁 ' : ''}
                    {task.text || t('tasks.untitledTask')}
                  </button>
                ))}
                {items > limit && (
                  <span className="calendar-more">{t('tasks.moreOnDay', { count: items - limit })}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <DayAgenda
        dayKey={selected}
        tasks={byDay.get(selected) ?? []}
        events={events.get(selected) ?? []}
        state={state}
        onDetails={setDetails}
        onEvent={openEvent}
        onShown={shownEvent}
        reminded={reminded}
      />
      {eventMenu && (
        <EventReminders
          key={`${eventMenu.event.calendarId}:${eventMenu.event.uid}:${eventMenu.event.date}`}
          anchor={eventMenu.anchor}
          event={eventMenu.event}
          calendar={calendarOf(eventMenu.event)}
          onClose={() => setEventMenu(null)}
        />
      )}
      {details && (
        <TaskDetails
          key={`${details.pageId}:${details.index}`}
          task={details}
          onClose={() => setDetails(null)}
        />
      )}
    </div>
  );
}

function DayAgenda({
  dayKey,
  tasks,
  events,
  state,
  onDetails,
  onEvent,
  onShown,
  reminded,
}: {
  dayKey: string;
  tasks: TaskRef[];
  events: DayEvent[];
  state: WorkspaceState;
  onDetails: (task: TaskRef) => void;
  onEvent: (anchor: HTMLElement, event: DayEvent) => void;
  onShown: (element: HTMLElement | null, event: DayEvent) => void;
  reminded: (event: DayEvent) => boolean;
}) {
  const [draft, setDraft] = useState('');
  const date = parseDateKey(dayKey) ?? new Date();
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    // the task goes into that day's daily note, so it is on that day here and in the journal
    if (captureToToday(`[ ] ${text}`, date)) setDraft('');
  };
  return (
    <aside className="tasks-agenda" aria-label={t('tasks.agenda')}>
      <h2 className="tasks-agenda-title">
        {date.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}
      </h2>
      {events.length > 0 && (
        <ul className="tasks-agenda-list">
          {events.map((event) => (
            <li key={`${event.calendarId}:${event.uid}`} className="tasks-agenda-event">
              <button
                type="button"
                className="tasks-agenda-event-button"
                aria-haspopup="dialog"
                ref={(element) => onShown(element, event)}
                onClick={(click) => onEvent(click.currentTarget, event)}
              >
                <span className="tasks-agenda-time">
                  {event.time ? describeTime(event.time) : t('tasks.allDay')}
                </span>
                <span className="tasks-agenda-text">
                  <span>
                    {event.title || t('tasks.untitledEvent')}
                    {reminded(event) && (
                      <Bell
                        size={12}
                        className="calendar-chip-bell"
                        aria-label={t('tasks.eventHasReminders')}
                      />
                    )}
                  </span>
                  <span className="link-row-path">{event.calendar}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {tasks.length > 0 ? (
        <ul className="task-list">
          {tasks.map((task) => (
            <li key={`${task.pageId}:${task.index}`} className={`task-row${task.checked ? ' is-done' : ''}`}>
              <label className="task-check">
                <input
                  type="checkbox"
                  checked={task.checked}
                  aria-label={task.text || t('tasks.untitledTask')}
                  onChange={(event) =>
                    run({
                      type: 'task.setChecked',
                      pageId: task.pageId,
                      index: task.index,
                      checked: event.target.checked,
                      now: Date.now(),
                    })
                  }
                />
              </label>
              <button type="button" className="task-text" onClick={() => onDetails(task)}>
                {task.time && <span className="tasks-agenda-time">{describeTime(task.time)}</span>}
                {/* the words and the page they are on sit on two lines, so they never run together */}
                <span className="tasks-agenda-text">
                  <span>{task.text || <span className="muted">{t('tasks.untitledTask')}</span>}</span>
                  <span className="link-row-path">{displayTitle(state.pages[task.pageId])}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        events.length === 0 && <p className="muted small">{t('tasks.nothingOnDay')}</p>
      )}
      <form
        className="tasks-agenda-add"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <input
          className="text-input small"
          placeholder={t('tasks.addForDay')}
          aria-label={t('tasks.addForDay')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="submit"
          className="icon-button"
          aria-label={t('tasks.addForDay')}
          disabled={!draft.trim()}
        >
          <Plus size={15} />
        </button>
      </form>
    </aside>
  );
}

// an event from a calendar brought in, as the calendar has it: its title, day and notes can only change
// there. what morrow adds is when to be reminded of it, kept apart so the calendar's events stay as sent
function EventReminders({
  anchor,
  event,
  calendar,
  onClose,
}: {
  anchor: HTMLElement;
  event: DayEvent;
  calendar: ExternalCalendar | undefined;
  onClose: () => void;
}) {
  const rules = useCalendarReminders();
  // a calendar removed while its event is open leaves nothing to set reminders on
  if (!calendar) return null;
  const { minutes, own } = eventOffsets(rules, calendar, event);
  const day = parseDateKey(event.date);
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('tasks.eventReminders')} className="event-reminders">
      <strong className="event-reminders-title">{event.title || t('tasks.untitledEvent')}</strong>
      <span className="muted small">
        {day
          ? day.toLocaleDateString(dateLocale(), {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : event.date}
        {' · '}
        {event.time ? describeTime(event.time) : t('tasks.allDay')}
      </span>
      <span className="muted small">{t('tasks.eventFrom', { calendar: calendar.name })}</span>
      {event.description && <p className="event-reminders-description">{event.description}</p>}
      <span className="event-reminders-label">{t('tasks.remindMe')}</span>
      <ReminderOffsets
        value={minutes}
        onChange={(next) => void setEventReminders(calendar, event, next)}
        allDay={!event.time}
      />
      {own ? (
        <button
          type="button"
          className="button small event-reminders-reset"
          onClick={() => void setEventReminders(calendar, event, null)}
        >
          {t('tasks.useCalendarDefault')}
        </button>
      ) : (
        minutes.length > 0 && <span className="muted small">{t('tasks.eventUsesCalendar')}</span>
      )}
      {/* reminders follow the event's name, so they carry over to next year's date and to others named alike */}
      {event.title.trim() && (
        <p className="muted small">{t('tasks.eventReminderScope', { title: event.title.trim() })}</p>
      )}
      <p className="muted small">{t('tasks.eventLocked')}</p>
    </Popover>
  );
}
