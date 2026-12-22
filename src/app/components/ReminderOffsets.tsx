import { Bell, ChevronDown, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { t } from '../i18n';
import { Popover } from './Popover';

export type CustomUnit = 'minutes' | 'hours' | 'days';
// reminders are kept as how many minutes before the start they go off. a few days early is offered so
// several can stack up, a day, three days and a week before
export const REMIND_PRESETS = [0, 5, 15, 30, 60, 1440, 2880, 4320, 10080];
export const UNIT_MINUTES: Record<CustomUnit, number> = { minutes: 1, hours: 60, days: 1440 };

export function remindLabel(minutes: number, allDay: boolean): string {
  if (minutes === 0) return allDay ? t('tasks.remindMorning') : t('tasks.remindAtStart');
  if (minutes === 60) return t('tasks.remindHourBefore');
  if (minutes === 1440) return t('tasks.remindDayBefore');
  if (minutes % 1440 === 0) return t('tasks.remindDaysBefore', { days: minutes / 1440 });
  if (minutes % 60 === 0) return t('tasks.remindHoursBefore', { hours: minutes / 60 });
  return t('tasks.remindBefore', { minutes });
}

const sorted = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);

// the reminders of something that starts at a time, ticked in a list as many at once as you like, with
// a custom number of minutes, hours or days early for any the list does not have
export function ReminderOffsets({
  value,
  onChange,
  allDay,
}: {
  value: number[];
  onChange: (next: number[]) => void;
  allDay: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [custom, setCustom] = useState<{ amount: number; unit: CustomUnit } | null>(null);
  // the custom row's add button goes once it is used, and with it the focus. the list takes it back, or
  // escape would reach the task's window and close that instead
  const refocus = useRef(false);
  // an all-day item has no hour to count minutes back from, so it is offered whole days. ones already
  // picked stay in the list, custom ones too, so each can be unticked
  const options = sorted([
    ...REMIND_PRESETS.filter((minutes) => !allDay || minutes === 0 || minutes % 1440 === 0),
    ...value,
  ]);
  const toggle = (minutes: number) =>
    onChange(
      value.includes(minutes) ? value.filter((each) => each !== minutes) : sorted([...value, minutes]),
    );
  const addCustom = () => {
    if (!custom) return;
    onChange(sorted([...value, Math.max(1, Math.round(custom.amount)) * UNIT_MINUTES[custom.unit]]));
    refocus.current = true;
    setCustom(null);
  };
  const close = () => {
    setAnchor(null);
    setCustom(null);
  };

  return (
    <>
      <button
        type="button"
        className="text-input small reminder-field"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label={t('tasks.remindChoose')}
        onClick={(event) => (anchor ? close() : setAnchor(event.currentTarget))}
      >
        {value.length ? (
          value.map((minutes) => (
            <span key={minutes} className="task-remind-chip">
              <Bell size={12} /> {remindLabel(minutes, allDay)}
            </span>
          ))
        ) : (
          <span className="reminder-field-empty">{t('tasks.remindNone')}</span>
        )}
        <ChevronDown size={13} className="reminder-field-arrow" />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={close} label={t('tasks.remindChoose')} className="reminder-options">
          {options.map((minutes) => (
            <label key={minutes} className="menu-item reminder-option">
              <input type="checkbox" checked={value.includes(minutes)} onChange={() => toggle(minutes)} />
              <span className="menu-label">{remindLabel(minutes, allDay)}</span>
            </label>
          ))}
          {custom ? (
            <span className="reminder-custom">
              <input
                type="number"
                min={1}
                max={999}
                autoFocus
                className="text-input small task-details-number"
                aria-label={t('tasks.remindAmount')}
                value={custom.amount}
                onChange={(event) => setCustom({ ...custom, amount: Number(event.target.value) || 1 })}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  addCustom();
                }}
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
              <button type="button" className="button small" onClick={addCustom}>
                {t('tasks.remindAdd')}
              </button>
            </span>
          ) : (
            <button
              ref={(element) => {
                if (!element || !refocus.current) return;
                refocus.current = false;
                element.focus();
              }}
              type="button"
              className="menu-item"
              onClick={() => setCustom({ amount: allDay ? 3 : 30, unit: allDay ? 'days' : 'minutes' })}
            >
              <span className="menu-icon">
                <Plus size={14} strokeWidth={1.75} />
              </span>
              <span className="menu-label">{t('tasks.remindCustom')}</span>
            </button>
          )}
        </Popover>
      )}
    </>
  );
}
