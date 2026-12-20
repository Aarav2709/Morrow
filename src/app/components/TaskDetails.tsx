import { ExternalLink, FilePlus2, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { dateKey, parseDateKey } from '../../core/daily';
import { displayTitle } from '../../core/model';
import { formatRepeat, parseRepeat } from '../../core/repeat';
import type { NthDay, NthKind, RepeatRule, RepeatUnit } from '../../core/repeat';
import { removeTask, tasksInDoc, updateTask } from '../../core/tasks';
import type { TaskRef } from '../../core/tasks';
import { dateLocale, t } from '../i18n';
import { createPage } from '../operations';
import {
  forgetReminders,
  removeReminders,
  setRemindersAt,
  taskReminderKey,
  taskReminders,
} from '../reminders';
import { openPage } from '../router';
import { toast } from '../ui';
import { getState, run } from '../workspace';
import { zonedMoment } from '../zones';
import { DateField } from './MonthPicker';
import { Switch } from './primitives';
import { ReminderOffsets } from './ReminderOffsets';

type RepeatChoice = 'none' | 'day' | 'weekday' | 'week' | 'month' | 'year' | 'custom';

function startOf(date: string, time: string): number {
  const day = parseDateKey(date)!;
  const [hour, minute] = time.split(':').map(Number);
  return zonedMoment(day.getFullYear(), day.getMonth(), day.getDate(), hour ?? 9, minute ?? 0);
}

type EndChoice = 'never' | 'on' | 'after';

const PRESETS: Record<Exclude<RepeatChoice, 'none' | 'custom'>, RepeatRule> = {
  day: { every: 1, unit: 'day' },
  weekday: { every: 1, unit: 'weekday' },
  week: { every: 1, unit: 'week' },
  month: { every: 1, unit: 'month' },
  year: { every: 1, unit: 'year' },
};

function choiceOf(rule: RepeatRule | null): RepeatChoice {
  if (!rule) return 'none';
  const picks = rule.weekdays || rule.monthDays || rule.nth || rule.months || rule.skipWeekends;
  if (rule.every === 1 && !rule.whenDone && !picks) return rule.unit;
  return 'custom';
}

// the week from monday, and the names of days and months in the language of the app
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const dayName = (day: number) =>
  new Date(2026, 10, 15 + day).toLocaleDateString(dateLocale(), { weekday: 'short' });
const monthName = (month: number) =>
  new Date(2026, month, 1).toLocaleDateString(dateLocale(), { month: 'short' });

function Toggles<T extends number>({
  values,
  picked,
  label,
  name,
  onChange,
  className = '',
}: {
  values: T[];
  picked: T[];
  label: string;
  name: (value: T) => string;
  onChange: Dispatch<SetStateAction<T[]>>;
  className?: string;
}) {
  return (
    <span className={`repeat-picks ${className}`} role="group" aria-label={label}>
      {values.map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={picked.includes(value)}
          className={picked.includes(value) ? 'is-active' : ''}
          onClick={() =>
            onChange((list) =>
              list.includes(value) ? list.filter((each) => each !== value) : [...list, value],
            )
          }
        >
          {name(value)}
        </button>
      ))}
    </span>
  );
}

function NthPicker({ value, onChange }: { value: NthDay; onChange: (next: NthDay) => void }) {
  return (
    <>
      <select
        className="text-input small"
        aria-label={t('tasks.repeatWhich')}
        value={value.which}
        onChange={(event) => onChange({ ...value, which: Number(event.target.value) })}
      >
        {[1, 2, 3, 4, 5, -1].map((which) => (
          <option key={which} value={which}>
            {t(`tasks.which.${which === -1 ? 'last' : (String(which) as '1' | '2' | '3' | '4' | '5')}`)}
          </option>
        ))}
      </select>
      <select
        className="text-input small"
        aria-label={t('tasks.repeatKind')}
        value={String(value.kind)}
        onChange={(event) => {
          const raw = event.target.value;
          onChange({ ...value, kind: /^\d$/.test(raw) ? Number(raw) : (raw as NthKind) });
        }}
      >
        {WEEK.map((day) => (
          <option key={day} value={day}>
            {new Date(2026, 10, 15 + day).toLocaleDateString(dateLocale(), { weekday: 'long' })}
          </option>
        ))}
        <option value="day">{t('tasks.kinds.day')}</option>
        <option value="weekday">{t('tasks.kinds.weekday')}</option>
        <option value="weekend">{t('tasks.kinds.weekend')}</option>
      </select>
    </>
  );
}

// a task from the tasks calendar in full: what it is, when it starts and ends or whether it lasts all day,
// when to be reminded, how it repeats and when that stops, and the page it is written in or one of its own
export function TaskDetails({ task, onClose }: { task: TaskRef; onClose: () => void }) {
  const parsed = task.repeat ? (parseRepeat(task.repeat)?.rule ?? null) : null;
  const [text, setText] = useState(task.text);
  const [date, setDate] = useState<string | null>(
    task.date ?? getState().pages[task.pageId]?.dailyDate ?? dateKey(new Date()),
  );
  const [allDay, setAllDay] = useState(!task.time);
  const [time, setTime] = useState(task.time ?? '09:00');
  const [end, setEnd] = useState<string | null>(task.end);
  const [endTime, setEndTime] = useState<string | null>(task.endTime);
  const [repeat, setRepeat] = useState<RepeatChoice>(choiceOf(parsed));
  const [every, setEvery] = useState(parsed?.every ?? 1);
  const [unit, setUnit] = useState<RepeatUnit>(parsed?.unit ?? 'week');
  const [whenDone, setWhenDone] = useState(parsed?.whenDone === true);
  const [ends, setEnds] = useState<EndChoice>(parsed?.until ? 'on' : parsed?.count ? 'after' : 'never');
  const [until, setUntil] = useState<string | null>(parsed?.until ?? null);
  const [count, setCount] = useState(parsed?.count ?? 5);
  // the days a custom rule picks
  const startDay = parseDateKey(task.date ?? '') ?? new Date();
  const [weekdays, setWeekdays] = useState<number[]>(parsed?.weekdays ?? [startDay.getDay()]);
  const [monthMode, setMonthMode] = useState<'each' | 'nth'>(parsed?.nth ? 'nth' : 'each');
  const [monthDays, setMonthDays] = useState<number[]>(parsed?.monthDays ?? [startDay.getDate()]);
  const [nth, setNth] = useState<NthDay>(
    parsed?.nth ?? { which: Math.min(5, Math.ceil(startDay.getDate() / 7)), kind: startDay.getDay() },
  );
  const [months, setMonths] = useState<number[]>(parsed?.months ?? [startDay.getMonth()]);
  const [yearNth, setYearNth] = useState(parsed?.unit === 'year' && !!parsed.nth);
  const [skipWeekends, setSkipWeekends] = useState(parsed?.skipWeekends === true);
  const [notes, setNotes] = useState(task.notes);
  // the reminders it has, read back as how long before it starts each goes off. ones set before reminders
  // knew their task become this task's when it is saved
  const [kept] = useState(() =>
    task.date
      ? taskReminders(task.pageId, task.date, task.text, startOf(task.date, task.time ?? '09:00'))
      : { list: [], untold: false },
  );
  const [reminds, setReminds] = useState<number[]>(() => {
    if (!task.date) return [];
    const start = startOf(task.date, task.time ?? '09:00');
    return [...new Set(kept.list.map((item) => Math.max(0, Math.round((start - item.at) / 60_000))))].sort(
      (a, b) => a - b,
    );
  });
  const page = getState().pages[task.pageId];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // escape in a picker opened from here closes the picker and leaves the task open
      if ((event.target as HTMLElement | null)?.closest?.('.floating-layer')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const rule = (): RepeatRule | null => {
    if (repeat === 'none') return null;
    const base: RepeatRule =
      repeat === 'custom'
        ? { every: Math.max(1, every), unit, ...(whenDone ? { whenDone } : {}) }
        : { ...PRESETS[repeat] };
    if (repeat === 'custom') {
      const sorted = (list: number[]) =>
        [...new Set(list)].sort((a, b) => (a === -1 ? 99 : a) - (b === -1 ? 99 : b));
      if (unit === 'week' && weekdays.length) base.weekdays = sorted(weekdays);
      if (unit === 'month' && monthMode === 'each' && monthDays.length) base.monthDays = sorted(monthDays);
      if (unit === 'month' && monthMode === 'nth') base.nth = nth;
      if (unit === 'year' && months.length) base.months = sorted(months);
      if (unit === 'year' && yearNth) base.nth = nth;
      if ((unit === 'day' || (unit === 'month' && monthMode === 'each')) && skipWeekends)
        base.skipWeekends = true;
    }
    if (ends === 'on' && until) base.until = until;
    if (ends === 'after') base.count = Math.max(1, count);
    return base;
  };

  const save = (link?: { id: string; label: string }) => {
    const doc = getState().docs[task.pageId];
    if (!doc) return;
    const ruleNow = rule();
    const lastDay = end && date && end > date ? end : null;
    // an end time alone ends the task the day it starts, and one that is not after the start ends nothing
    const finish = !allDay && endTime && (lastDay || endTime > time) ? endTime : null;
    const next = updateTask(
      doc,
      task.index,
      {
        text,
        date,
        time: allDay ? null : time,
        end: lastDay ?? (finish ? date : null),
        endTime: finish,
        repeat: ruleNow ? formatRepeat(ruleNow) : null,
        notes,
        ...(link ? { link } : {}),
      },
      task.text,
    );
    if (!next) return;
    run({ type: 'page.setDoc', id: task.pageId, doc: next, now: Date.now() });
    // the reminders follow the task's day, time and words
    if (task.date) {
      removeReminders(task.pageId, task.date, taskReminderKey(task.text));
      if (kept.untold) forgetReminders(kept.list.map((item) => item.id));
    }
    if (date && reminds.length) {
      const start = startOf(date, allDay ? '09:00' : time);
      setRemindersAt(
        task.pageId,
        date,
        reminds.map((minutes) => start - minutes * 60_000),
        ruleNow ? formatRepeat(ruleNow) : null,
        taskReminderKey(text),
      );
    }
    onClose();
  };

  // the task goes from the page it is written in, with what is under it and its reminders
  const remove = () => {
    const before = getState().docs[task.pageId];
    const there = before && tasksInDoc(task.pageId, before).find((item) => item.index === task.index);
    const removed = there?.text === task.text ? removeTask(before!, task.index) : null;
    onClose();
    if (!removed) return;
    run({ type: 'page.setDoc', id: task.pageId, doc: removed.doc, now: Date.now() });
    if (task.date) {
      removeReminders(task.pageId, task.date, taskReminderKey(task.text));
      if (kept.untold) forgetReminders(kept.list.map((item) => item.id));
    }
    const left = getState().docs[task.pageId];
    const undo = () => {
      const now = getState().docs[task.pageId];
      if (!now) return;
      // with something written since, the task comes back at the end of the page rather than undoing that too
      const doc =
        now === left
          ? before!
          : { ...now, content: [...(now.content ?? []), { type: 'taskList', content: [removed.task] }] };
      run({ type: 'page.setDoc', id: task.pageId, doc, now: Date.now() });
      if (task.date && kept.list.length)
        setRemindersAt(
          task.pageId,
          task.date,
          kept.list.map((item) => item.at),
          task.repeat,
          taskReminderKey(task.text),
        );
    };
    toast(t('tasks.deleted'), { action: { label: t('toasts.undo'), run: undo } });
  };

  const makePage = () => {
    const id = createPage({
      parentId: task.pageId,
      title: text.trim() || t('tasks.untitledTask'),
      open: false,
    });
    if (!id) return;
    save({ id, label: text.trim() || t('tasks.untitledTask') });
    openPage(id);
  };

  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <form
        className="dialog task-details"
        role="dialog"
        aria-modal="true"
        aria-label={t('tasks.details')}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="task-details-head">
          <input
            className="task-details-title"
            value={text}
            aria-label={t('tasks.detailsTitle')}
            placeholder={t('tasks.untitledTask')}
            autoFocus
            onChange={(event) => setText(event.target.value)}
          />
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="task-details-grid">
          <span>{t('tasks.allDay')}</span>
          <Switch label={t('tasks.allDay')} checked={allDay} onChange={setAllDay} />
          <span>{t('tasks.starts')}</span>
          <span className="task-details-when">
            <DateField label={t('tasks.starts')} value={date} onChange={setDate} />
            {/* always there to be filled in, which makes a task that lasted all day one with a time */}
            <input
              type="time"
              className="text-input small"
              value={allDay ? '' : time}
              aria-label={t('tasks.startTime')}
              onChange={(event) => {
                if (event.target.value) setTime(event.target.value);
                setAllDay(!event.target.value);
              }}
            />
          </span>
          <span>{t('tasks.ends')}</span>
          <span className="task-details-when">
            <DateField
              label={t('tasks.ends')}
              value={end}
              placeholder={t('tasks.sameDay')}
              onChange={setEnd}
            />
            <input
              type="time"
              className="text-input small"
              value={allDay ? '' : (endTime ?? '')}
              aria-label={t('tasks.endTime')}
              onChange={(event) => {
                setEndTime(event.target.value || null);
                if (event.target.value) setAllDay(false);
              }}
            />
          </span>
          <span>{t('tasks.remindMe')}</span>
          <span className="task-details-when task-reminders">
            <ReminderOffsets value={reminds} onChange={setReminds} allDay={allDay} />
          </span>
          <span>{t('tasks.repeat')}</span>
          <select
            className="text-input small"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value as RepeatChoice)}
          >
            <option value="none">{t('tasks.repeatNone')}</option>
            <option value="day">{t('tasks.repeatDaily')}</option>
            <option value="weekday">{t('tasks.repeatWeekdays')}</option>
            <option value="week">{t('tasks.repeatWeekly')}</option>
            <option value="month">{t('tasks.repeatMonthly')}</option>
            <option value="year">{t('tasks.repeatYearly')}</option>
            <option value="custom">{t('tasks.repeatCustom')}</option>
          </select>
          {repeat === 'custom' && (
            <>
              <span />
              <span className="task-details-when">
                {t('tasks.every')}
                <input
                  type="number"
                  min={1}
                  max={999}
                  className="text-input small task-details-number"
                  value={every}
                  onChange={(event) => setEvery(Number(event.target.value) || 1)}
                />
                <select
                  className="text-input small"
                  value={unit}
                  onChange={(event) => setUnit(event.target.value as RepeatUnit)}
                >
                  <option value="day">{t('tasks.units.day')}</option>
                  <option value="week">{t('tasks.units.week')}</option>
                  <option value="month">{t('tasks.units.month')}</option>
                  <option value="year">{t('tasks.units.year')}</option>
                </select>
                <label className="task-details-check">
                  <input
                    type="checkbox"
                    checked={whenDone}
                    onChange={(event) => setWhenDone(event.target.checked)}
                  />
                  {t('tasks.fromDone')}
                </label>
              </span>
              <span>{t('tasks.repeatOn')}</span>
              <span className="task-details-when task-repeat-picks">
                {unit === 'week' && (
                  <Toggles
                    values={WEEK}
                    picked={weekdays}
                    label={t('tasks.repeatOn')}
                    name={dayName}
                    onChange={setWeekdays}
                  />
                )}
                {unit === 'month' && (
                  <>
                    <span className="segmented" role="radiogroup" aria-label={t('tasks.repeatOn')}>
                      {(['each', 'nth'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={monthMode === mode}
                          className={monthMode === mode ? 'is-active' : ''}
                          onClick={() => setMonthMode(mode)}
                        >
                          {mode === 'each' ? t('tasks.monthEach') : t('tasks.monthOnThe')}
                        </button>
                      ))}
                    </span>
                    {monthMode === 'each' ? (
                      <Toggles
                        className="is-days"
                        values={[...Array.from({ length: 31 }, (_, index) => index + 1), -1]}
                        picked={monthDays}
                        label={t('tasks.monthEach')}
                        name={(day) => (day === -1 ? t('tasks.lastDay') : String(day))}
                        onChange={setMonthDays}
                      />
                    ) : (
                      <NthPicker value={nth} onChange={setNth} />
                    )}
                  </>
                )}
                {unit === 'year' && (
                  <>
                    <Toggles
                      className="is-months"
                      values={Array.from({ length: 12 }, (_, index) => index)}
                      picked={months}
                      label={t('tasks.repeatIn')}
                      name={monthName}
                      onChange={setMonths}
                    />
                    <label className="task-details-check">
                      <input
                        type="checkbox"
                        checked={yearNth}
                        onChange={(event) => setYearNth(event.target.checked)}
                      />
                      {t('tasks.monthOnThe')}
                    </label>
                    {yearNth && <NthPicker value={nth} onChange={setNth} />}
                  </>
                )}
                {(unit === 'day' || (unit === 'month' && monthMode === 'each')) && (
                  <label className="task-details-check">
                    <input
                      type="checkbox"
                      checked={skipWeekends}
                      onChange={(event) => setSkipWeekends(event.target.checked)}
                    />
                    {t('tasks.skipWeekends')}
                  </label>
                )}
              </span>
            </>
          )}
          {repeat !== 'none' && (
            <>
              <span>{t('tasks.repeatEnds')}</span>
              <span className="task-details-when">
                <select
                  className="text-input small"
                  value={ends}
                  onChange={(event) => setEnds(event.target.value as EndChoice)}
                >
                  <option value="never">{t('tasks.endsNever')}</option>
                  <option value="on">{t('tasks.endsOn')}</option>
                  <option value="after">{t('tasks.endsAfter')}</option>
                </select>
                {ends === 'on' && <DateField label={t('tasks.endsOn')} value={until} onChange={setUntil} />}
                {ends === 'after' && (
                  <>
                    <input
                      type="number"
                      min={1}
                      max={9999}
                      className="text-input small task-details-number"
                      value={count}
                      onChange={(event) => setCount(Number(event.target.value) || 1)}
                    />
                    {t('tasks.times')}
                  </>
                )}
              </span>
            </>
          )}
        </div>
        <textarea
          className="text-input task-details-notes"
          aria-label={t('tasks.notes')}
          placeholder={t('tasks.notesPlaceholder')}
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          onKeyDown={(event) => {
            // enter in the notes starts a new line rather than saving
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              save();
            }
          }}
        />
        <div className="task-details-foot">
          <button
            type="button"
            className="button small"
            onClick={() => openPage(task.pageId, null, `task:${task.index}`)}
          >
            <ExternalLink size={13} /> {t('tasks.openIn', { title: page ? displayTitle(page) : '' })}
          </button>
          <button type="button" className="button small" onClick={makePage}>
            <FilePlus2 size={13} /> {t('tasks.createPage')}
          </button>
          <button type="button" className="button small" onClick={remove}>
            <Trash2 size={13} /> {t('common.delete')}
          </button>
          <span className="task-details-actions">
            <button type="button" className="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="button primary">
              {t('common.save')}
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}
