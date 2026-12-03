import { Bell, ExternalLink, FilePlus2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { dateKey, parseDateKey } from '../../core/daily';
import { displayTitle } from '../../core/model';
import { formatRepeat, parseRepeat } from '../../core/repeat';
import type { RepeatRule, RepeatUnit } from '../../core/repeat';
import { updateTask } from '../../core/tasks';
import type { TaskRef } from '../../core/tasks';
import { t } from '../i18n';
import { createPage } from '../operations';
import { remindersFor, removeReminders, setRemindersAt } from '../reminders';
import { openPage } from '../router';
import { getState, run } from '../workspace';
import { zonedMoment } from '../zones';
import { DateField } from './MonthPicker';
import { Switch } from './primitives';

type RepeatChoice = 'none' | 'day' | 'weekday' | 'week' | 'month' | 'year' | 'custom';
type CustomUnit = 'minutes' | 'hours' | 'days';
// reminders are kept as how many minutes before the task starts they go off
const REMIND_PRESETS = [0, 5, 15, 30, 60, 1440, 10080];
const UNIT_MINUTES: Record<CustomUnit, number> = { minutes: 1, hours: 60, days: 1440 };

function startOf(date: string, time: string): number {
  const day = parseDateKey(date)!;
  const [hour, minute] = time.split(':').map(Number);
  return zonedMoment(day.getFullYear(), day.getMonth(), day.getDate(), hour ?? 9, minute ?? 0);
}

function remindLabel(minutes: number, allDay: boolean): string {
  if (minutes === 0) return allDay ? t('tasks.remindMorning') : t('tasks.remindAtStart');
  if (minutes === 60) return t('tasks.remindHourBefore');
  if (minutes === 1440) return t('tasks.remindDayBefore');
  if (minutes % 1440 === 0) return t('tasks.remindDaysBefore', { days: minutes / 1440 });
  if (minutes % 60 === 0) return t('tasks.remindHoursBefore', { hours: minutes / 60 });
  return t('tasks.remindBefore', { minutes });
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
  if (rule.every === 1 && !rule.whenDone) return rule.unit;
  return 'custom';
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
  const [endTime, setEndTime] = useState(task.endTime ?? '10:00');
  const [repeat, setRepeat] = useState<RepeatChoice>(choiceOf(parsed));
  const [every, setEvery] = useState(parsed?.every ?? 1);
  const [unit, setUnit] = useState<RepeatUnit>(parsed?.unit ?? 'week');
  const [whenDone, setWhenDone] = useState(parsed?.whenDone === true);
  const [ends, setEnds] = useState<EndChoice>(parsed?.until ? 'on' : parsed?.count ? 'after' : 'never');
  const [until, setUntil] = useState<string | null>(parsed?.until ?? null);
  const [count, setCount] = useState(parsed?.count ?? 5);
  const [notes, setNotes] = useState(task.notes);
  // the reminders it has, read back as how long before it starts each goes off
  const [reminds, setReminds] = useState<number[]>(() => {
    if (!task.date) return [];
    const start = startOf(task.date, task.time ?? '09:00');
    return [
      ...new Set(
        remindersFor(task.pageId, task.date).map((item) =>
          Math.max(0, Math.round((start - item.at) / 60_000)),
        ),
      ),
    ].sort((a, b) => a - b);
  });
  const [custom, setCustom] = useState<{ amount: number; unit: CustomUnit } | null>(null);
  const addRemind = (minutes: number) =>
    setReminds((list) => (list.includes(minutes) ? list : [...list, minutes].sort((a, b) => a - b)));
  const page = getState().pages[task.pageId];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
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
    if (ends === 'on' && until) base.until = until;
    if (ends === 'after') base.count = Math.max(1, count);
    return base;
  };

  const save = (link?: { id: string; label: string }) => {
    const doc = getState().docs[task.pageId];
    if (!doc) return;
    const ruleNow = rule();
    const next = updateTask(
      doc,
      task.index,
      {
        text,
        date,
        time: allDay ? null : time,
        end: end && date && end >= date ? end : null,
        endTime: allDay ? null : endTime,
        repeat: ruleNow ? formatRepeat(ruleNow) : null,
        notes,
        ...(link ? { link } : {}),
      },
      task.text,
    );
    if (!next) return;
    run({ type: 'page.setDoc', id: task.pageId, doc: next, now: Date.now() });
    // the reminder follows the task's day and time
    if (task.date) removeReminders(task.pageId, task.date);
    if (date && reminds.length) {
      const start = startOf(date, allDay ? '09:00' : time);
      setRemindersAt(
        task.pageId,
        date,
        reminds.map((minutes) => start - minutes * 60_000),
        ruleNow ? formatRepeat(ruleNow) : null,
      );
    }
    onClose();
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
            {!allDay && (
              <input
                type="time"
                className="text-input small"
                value={time}
                aria-label={t('tasks.startTime')}
                onChange={(event) => setTime(event.target.value)}
              />
            )}
          </span>
          <span>{t('tasks.ends')}</span>
          <span className="task-details-when">
            <DateField
              label={t('tasks.ends')}
              value={end}
              placeholder={t('tasks.sameDay')}
              onChange={setEnd}
            />
            {!allDay && end && (
              <input
                type="time"
                className="text-input small"
                value={endTime}
                aria-label={t('tasks.endTime')}
                onChange={(event) => setEndTime(event.target.value)}
              />
            )}
          </span>
          <span>{t('tasks.remindMe')}</span>
          <span className="task-details-when task-reminders">
            {reminds.map((minutes) => (
              <span key={minutes} className="task-remind-chip">
                <Bell size={12} /> {remindLabel(minutes, allDay)}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('tasks.remindRemove', { when: remindLabel(minutes, allDay) })}
                  onClick={() => setReminds((list) => list.filter((each) => each !== minutes))}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            {custom ? (
              <span className="task-details-when">
                <input
                  type="number"
                  min={1}
                  max={999}
                  autoFocus
                  className="text-input small task-details-number"
                  aria-label={t('tasks.remindAmount')}
                  value={custom.amount}
                  onChange={(event) => setCustom({ ...custom, amount: Number(event.target.value) || 1 })}
                />
                <select
                  className="text-input small"
                  aria-label={t('tasks.remindUnit')}
                  value={custom.unit}
                  onChange={(event) => setCustom({ ...custom, unit: event.target.value as CustomUnit })}
                >
                  {!allDay && <option value="minutes">{t('tasks.remindUnits.minutes')}</option>}
                  {!allDay && <option value="hours">{t('tasks.remindUnits.hours')}</option>}
                  <option value="days">{t('tasks.remindUnits.days')}</option>
                </select>
                {t('tasks.remindEarly')}
                <button
                  type="button"
                  className="button small"
                  onClick={() => {
                    addRemind(Math.max(1, Math.round(custom.amount)) * UNIT_MINUTES[custom.unit]);
                    setCustom(null);
                  }}
                >
                  {t('tasks.remindAdd')}
                </button>
              </span>
            ) : (
              <select
                className="text-input small"
                aria-label={t('tasks.remindAdd')}
                value=""
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === 'custom')
                    setCustom({ amount: allDay ? 7 : 30, unit: allDay ? 'days' : 'minutes' });
                  else if (value) addRemind(Number(value));
                }}
              >
                <option value="">{reminds.length ? t('tasks.remindAnother') : t('tasks.remindNone')}</option>
                {REMIND_PRESETS.filter((minutes) => !reminds.includes(minutes))
                  .filter((minutes) => !allDay || minutes === 0 || minutes % 1440 === 0)
                  .map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {remindLabel(minutes, allDay)}
                    </option>
                  ))}
                <option value="custom">{t('tasks.remindCustom')}</option>
              </select>
            )}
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
