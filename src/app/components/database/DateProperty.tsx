// a database's date property: a date, a time and a day it runs to, how they read, and the reminders they set
import { Bell, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { dateKey, parseDateKey } from '../../../core/daily';
import {
  DATE_STYLES,
  dateDays,
  formatDateValue,
  MAX_REMIND_MINUTES,
  MAX_REMINDS,
  parseDateValue,
  TIME_STYLES,
} from '../../../core/dates';
import type { DateStyle, DateValue, TimeStyle } from '../../../core/dates';
import type { PageId, PropDef, PropValue } from '../../../core/model';
import { DEFAULT_PATTERN, describeClock, describeDateValue } from '../../dateValues';
import { dateLocale, t } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { allTimeZones, zoneOffsetLabel } from '../../zones';
import { MonthPicker } from '../MonthPicker';
import { Popover } from '../Popover';
import { Select } from '../Select';
import { remindLabel, REMIND_PRESETS, UNIT_MINUTES } from '../ReminderOffsets';
import type { CustomUnit } from '../ReminderOffsets';
import { Switch } from '../primitives';
import { updateProp } from './data';
import { DraftInput } from './PropertyValue';

const VALID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const plusHour = (time: string | null) => {
  if (!time) return null;
  const [hour, minute] = time.split(':').map(Number);
  return `${String(Math.min(23, hour! + 1)).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

// the calendar for a date property's value, with an end date and a time of day that can each be turned on
function DateValuePopover({
  anchor,
  value,
  label,
  onChange,
  onClose,
}: {
  anchor: HTMLElement;
  value: PropValue;
  label: string;
  onChange: (value: string | null) => void;
  onClose: () => void;
}) {
  const parsed = parseDateValue(value);
  const [editing, setEditing] = useState<'start' | 'end'>('start');
  const set = (next: DateValue) => onChange(formatDateValue(next));
  const current: DateValue = parsed ?? {
    start: dateKey(new Date()),
    startTime: null,
    end: null,
    endTime: null,
  };
  const hasEnd = parsed?.end != null;
  const hasTime = parsed?.startTime != null;
  const picking = editing === 'end' && hasEnd ? 'end' : 'start';
  const pick = (date: Date) => {
    const key = dateKey(date);
    if (picking === 'end') {
      // an end picked before the start becomes the start, the range stays the right way round
      if (key < current.start) set({ ...current, start: key, end: current.start });
      else set({ ...current, end: key });
      return;
    }
    const end = current.end && current.end < key ? key : current.end;
    set({ ...current, start: key, end });
    if (hasEnd) setEditing('end');
    // a plain day is picked and done, a range or a time has more to set
    else if (!hasTime) onClose();
  };
  const setTime = (which: 'start' | 'end', time: string) => {
    if (!VALID_TIME.test(time)) return;
    const next = which === 'start' ? { ...current, startTime: time } : { ...current, endTime: time };
    // an end at the very moment it starts would undo the range, so it waits for another time
    if (next.end === next.start && next.endTime === next.startTime) return;
    set(next);
  };
  const days = useMemo(() => new Set(hasEnd ? dateDays(value) : []), [hasEnd, value]);
  const partLabel = (key: string | null) =>
    key ? (parseDateKey(key)?.toLocaleDateString(dateLocale(), { dateStyle: 'medium' }) ?? key) : '';

  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      label={label}
      className="date-picker-popover date-value-popover"
    >
      {hasEnd && (
        <div className="segmented date-value-parts" role="radiogroup" aria-label={label}>
          {(['start', 'end'] as const).map((which) => (
            <button
              key={which}
              type="button"
              role="radio"
              aria-checked={picking === which}
              className={picking === which ? 'is-active' : ''}
              onClick={() => setEditing(which)}
            >
              <span className="muted">
                {t(which === 'start' ? 'dateProperty.start' : 'dateProperty.end')}
              </span>{' '}
              {partLabel(which === 'start' ? current.start : current.end)}
            </button>
          ))}
        </div>
      )}
      <MonthPicker
        key={picking}
        selected={picking === 'end' ? current.end : parsed ? current.start : null}
        marked={days}
        markedLabel={(date) => t('dateProperty.inRange', { date })}
        onPick={pick}
        footer={
          parsed ? (
            <button
              type="button"
              className="button small"
              onClick={() => {
                onChange(null);
                onClose();
              }}
            >
              <X size={13} /> {t('common.clear')}
            </button>
          ) : null
        }
      />
      {hasTime && (
        <div className="date-value-times">
          <input
            type="time"
            className="text-input small"
            aria-label={t('dateProperty.startTime')}
            value={current.startTime ?? ''}
            onChange={(event) => setTime('start', event.target.value)}
          />
          {hasEnd && (
            <>
              →
              <input
                type="time"
                className="text-input small"
                aria-label={t('dateProperty.endTime')}
                value={current.endTime ?? ''}
                onChange={(event) => setTime('end', event.target.value)}
              />
            </>
          )}
        </div>
      )}
      <label className="field-inline">
        <span>{t('dateProperty.endDate')}</span>
        <Switch
          label={t('dateProperty.endDate')}
          checked={hasEnd}
          onChange={(on) => {
            if (on) {
              // an hour later the same day, or the next day for a whole day, as an end that is the start
              // would be no range at all
              const endTime = plusHour(current.startTime);
              const day = parseDateKey(current.start)!;
              const next = dateKey(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1));
              set({
                ...current,
                end: endTime && endTime !== current.startTime ? current.start : next,
                endTime,
              });
              setEditing('end');
            } else {
              set({ ...current, end: null, endTime: null });
              setEditing('start');
            }
          }}
        />
      </label>
      <label className="field-inline">
        <span>{t('dateProperty.includeTime')}</span>
        <Switch
          label={t('dateProperty.includeTime')}
          checked={hasTime}
          onChange={(on) =>
            set(
              on
                ? { ...current, startTime: '09:00', endTime: current.end ? '10:00' : null }
                : { ...current, startTime: null, endTime: null },
            )
          }
        />
      </label>
    </Popover>
  );
}

// a date property's value in a cell, on a row page or in a form: the date as the property shows it, the
// calendar opens to change it
export function DateValueField({
  prop,
  value,
  onChange,
  label,
  disabled,
  placeholder,
}: {
  prop: PropDef;
  value: PropValue;
  onChange: (value: string | null) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const text = describeDateValue(prop, value);
  return (
    <>
      <button
        type="button"
        className={`prop-input date-field${text ? '' : ' is-empty'}`}
        aria-label={label}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        {text || (placeholder ?? '')}
      </button>
      {anchor && (
        <DateValuePopover
          anchor={anchor}
          value={value}
          label={label}
          onChange={onChange}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}

// a reminder of a date property in words. one when it starts is at 9:00 for a date without a time
function propRemindLabel(minutes: number): string {
  return minutes === 0 ? t('dateProperty.remindAtStart') : remindLabel(minutes, false);
}

// how a date property's dates read, the zone its times are in, and the reminders every row's date sets
export function DateSettings({ dbId, prop }: { dbId: PageId; prop: PropDef }) {
  const [custom, setCustom] = useState<{ amount: number; unit: CustomUnit } | null>(null);
  const [pattern, setPattern] = useState<string | null>(null);
  const reminds = prop.remind ?? [];
  const today = new Date();
  // a date a week and a half from now shows each format the way a cell would
  const sample = dateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 10));
  const zones = useMemo(
    () =>
      allTimeZones().map((zone) => ({
        value: zone,
        label: zone.replaceAll('_', ' '),
        detail: zoneOffsetLabel(zone),
      })),
    [],
  );
  const change = (
    patch: Partial<PropDef>,
    drop: Array<'dateStyle' | 'datePattern' | 'timeStyle' | 'timeZone' | 'remind'>,
  ) =>
    updateProp(dbId, prop.id, (current) => {
      const next: PropDef = { ...current, ...patch };
      for (const key of drop) delete next[key];
      return next;
    });
  const setReminds = (list: number[]) =>
    list.length ? change({ remind: [...new Set(list)].sort((a, b) => a - b) }, []) : change({}, ['remind']);
  const AUTO = 'auto';
  return (
    <>
      <div className="field">
        <span>{t('dateProperty.dateFormat')}</span>
        <Select<DateStyle>
          label={t('dateProperty.dateFormat')}
          value={prop.dateStyle ?? 'short'}
          options={DATE_STYLES.map((style) => ({
            value: style,
            label:
              style === 'custom'
                ? t('dateProperty.custom')
                : t(`settings.language.dateFormats.${style}` as TranslationKey),
            detail: describeDateValue({ ...prop, dateStyle: style }, sample, today),
          }))}
          onChange={(style) =>
            style === 'short'
              ? change({}, ['dateStyle', 'datePattern'])
              : style === 'custom'
                ? change({ dateStyle: style, datePattern: prop.datePattern || DEFAULT_PATTERN }, [])
                : change({ dateStyle: style }, ['datePattern'])
          }
        />
      </div>
      {prop.dateStyle === 'custom' && (
        <label className="field">
          <span>{t('dateProperty.pattern')}</span>
          <DraftInput
            type="text"
            label={t('dateProperty.pattern')}
            className="text-input small"
            value={prop.datePattern ?? DEFAULT_PATTERN}
            editable
            placeholder={DEFAULT_PATTERN}
            onDraft={setPattern}
            onDone={() => setPattern(null)}
            onCommit={(text) => change({ datePattern: text.trim().slice(0, 100) || DEFAULT_PATTERN }, [])}
          />
          {/* what the pattern gives, while it is being written too */}
          <output className="date-pattern-sample">
            {describeDateValue(
              { ...prop, datePattern: (pattern ?? prop.datePattern)?.trim().slice(0, 100) },
              sample,
              today,
            )}
          </output>
          <small className="muted">{t('dateProperty.patternHelp')}</small>
        </label>
      )}
      <div className="field">
        <span>{t('dateProperty.timeFormat')}</span>
        <Select<TimeStyle | typeof AUTO>
          label={t('dateProperty.timeFormat')}
          value={prop.timeStyle ?? AUTO}
          options={[
            { value: AUTO, label: t('dateProperty.timeAuto'), detail: describeClock('17:05', undefined) },
            ...TIME_STYLES.map((style) => ({
              value: style,
              label: t(style === '12h' ? 'dateProperty.time12' : 'dateProperty.time24'),
              detail: describeClock('17:05', style),
            })),
          ]}
          onChange={(style) =>
            style === AUTO ? change({}, ['timeStyle']) : change({ timeStyle: style }, [])
          }
        />
      </div>
      <div className="field">
        <span>{t('dateProperty.timeZone')}</span>
        <Select<string>
          label={t('dateProperty.timeZone')}
          value={prop.timeZone ?? AUTO}
          options={[{ value: AUTO, label: t('dateProperty.zoneDefault') }, ...zones]}
          onChange={(zone) => (zone === AUTO ? change({}, ['timeZone']) : change({ timeZone: zone }, []))}
        />
        <small className="muted">{t('dateProperty.zoneHelp')}</small>
      </div>
      <div className="field">
        <span>{t('dateProperty.reminders')}</span>
        <span className="task-details-when task-reminders">
          {reminds.map((minutes) => (
            <span key={minutes} className="task-remind-chip">
              <Bell size={12} /> {propRemindLabel(minutes)}
              <button
                type="button"
                className="icon-button"
                aria-label={t('tasks.remindRemove', { when: propRemindLabel(minutes) })}
                onClick={() => setReminds(reminds.filter((each) => each !== minutes))}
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
                <option value="minutes">{t('tasks.remindUnits.minutes')}</option>
                <option value="hours">{t('tasks.remindUnits.hours')}</option>
                <option value="days">{t('tasks.remindUnits.days')}</option>
              </select>
              {t('tasks.remindEarly')}
              <button
                type="button"
                className="button small"
                onClick={() => {
                  // the file keeps reminders up to a year ahead, so a longer one is a year rather than lost
                  const minutes = Math.max(1, Math.round(custom.amount)) * UNIT_MINUTES[custom.unit];
                  setReminds([...reminds, Math.min(MAX_REMIND_MINUTES, minutes)]);
                  setCustom(null);
                }}
              >
                {t('tasks.remindAdd')}
              </button>
            </span>
          ) : reminds.length < MAX_REMINDS ? (
            <select
              className="text-input small"
              aria-label={t('tasks.remindAdd')}
              value=""
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'custom') setCustom({ amount: 1, unit: 'days' });
                else if (value) setReminds([...reminds, Number(value)]);
              }}
            >
              <option value="">{reminds.length ? t('tasks.remindAnother') : t('tasks.remindNone')}</option>
              {REMIND_PRESETS.filter((minutes) => !reminds.includes(minutes)).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {propRemindLabel(minutes)}
                </option>
              ))}
              <option value="custom">{t('tasks.remindCustom')}</option>
            </select>
          ) : null}
        </span>
        <small className="muted">{t('dateProperty.remindHelp')}</small>
      </div>
    </>
  );
}
