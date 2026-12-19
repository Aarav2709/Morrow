import {
  Bell,
  BellOff,
  CalendarDays,
  CheckCheck,
  CheckSquare,
  Clock,
  Mail,
  MailOpen,
  Sigma,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { isSnoozed, SNOOZE_CHOICES } from '../../core/notifications';
import type { NotificationEntry, NotificationKind, SnoozeChoice } from '../../core/notifications';
import { tasksInDoc } from '../../core/tasks';
import { dateLocale, t, useTranslation } from '../i18n';
import {
  clearNotifications,
  dismissNotification,
  markAllRead,
  markRead,
  snoozeNotification,
  useNotifications,
} from '../notifications';
import { taskReminderKey } from '../reminders';
import { navigate, openPage } from '../router';
import { toast } from '../ui';
import { getState } from '../workspace';
import { eventFocusKey } from './TasksCalendar';
import { Menu } from './Menu';
import { exactTime, useShowMore } from './primitives';
import { TopBar } from './TopBar';

const KIND_ICONS: Record<NotificationKind, LucideIcon> = {
  reminder: Bell,
  task: CheckSquare,
  event: CalendarDays,
  formula: Sigma,
};

const SNOOZE_LABELS: Record<SnoozeChoice, () => string> = {
  '10m': () => t('notifications.snooze10m'),
  '1h': () => t('notifications.snooze1h'),
  tomorrow: () => t('notifications.snoozeTomorrow'),
};

// when it was due, as a time today, a weekday this week, or a date further back
function triggerTime(at: number, now = Date.now()): string {
  const when = new Date(at);
  const today = new Date(now);
  const sameDay = when.toDateString() === today.toDateString();
  const time = when.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return time;
  const days = Math.abs(now - at) / 86_400_000;
  const day = when.toLocaleDateString(
    dateLocale(),
    days < 6
      ? { weekday: 'short' }
      : { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined },
  );
  return `${day} ${time}`;
}

// snoozed until a time still to come
const snoozedNow = (entry: NotificationEntry) => isSnoozed(entry, Date.now());

// the page, the line with the date or task on it, or the day of the event a notification is about
export function openNotification(entry: NotificationEntry): void {
  const { target } = entry;
  if (target.calendarId && target.date) {
    navigate({
      name: 'tasks',
      day: target.date,
      event: target.uid ? eventFocusKey({ calendarId: target.calendarId, uid: target.uid }) : null,
    });
    return;
  }
  if (!target.pageId) return;
  const state = getState();
  const page = state.pages[target.pageId];
  if (!page) {
    toast(t('notifications.pageGone'), { tone: 'error' });
    return;
  }
  const doc = state.docs[target.pageId];
  const task =
    target.task && doc
      ? tasksInDoc(target.pageId, doc).find((item) => taskReminderKey(item.text) === target.task)
      : undefined;
  const anchor = task ? `task:${task.index}` : target.date ? `date:${target.date}` : null;
  openPage(target.pageId, null, anchor);
}

export function NotificationsView() {
  const { t } = useTranslation();
  const entries = useNotifications();
  const listed = useShowMore(entries, 60);
  const [snoozeMenu, setSnoozeMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const unread = entries.filter((entry) => !entry.read && !snoozedNow(entry)).length;

  return (
    <div className="view">
      <TopBar>
        <span className="topbar-title">{t('notifications.title')}</span>
      </TopBar>
      <div className="page-scroll">
        <div className="collection">
          <header className="collection-header">
            <h1>{t('notifications.title')}</h1>
            <p className="muted">{t('notifications.subtitle')}</p>
            {entries.length > 0 && (
              <div className="button-row">
                <button type="button" className="button small" disabled={!unread} onClick={markAllRead}>
                  <CheckCheck size={14} /> {t('notifications.markAllRead')}
                </button>
                <button type="button" className="button small" onClick={clearNotifications}>
                  <BellOff size={14} /> {t('notifications.clearAll')}
                </button>
              </div>
            )}
          </header>
          {entries.length === 0 ? (
            <div className="empty-state compact">
              <Bell size={24} strokeWidth={1.5} />
              <p>{t('notifications.empty')}</p>
            </div>
          ) : (
            <>
              <ul className="link-list notification-list">
                {listed.shown.map((entry) => {
                  const Icon = KIND_ICONS[entry.kind];
                  const snoozed = snoozedNow(entry);
                  const unseen = !entry.read && !snoozed;
                  return (
                    <li
                      key={entry.id}
                      className={`trash-row notification-row${unseen ? ' is-unread' : ''}${snoozed ? ' is-snoozed' : ''}`}
                    >
                      <button
                        type="button"
                        className="link-row"
                        onClick={() => {
                          markRead(entry.id);
                          openNotification(entry);
                        }}
                      >
                        <span className="notification-dot" aria-hidden="true" />
                        <span className="tree-icon">
                          <Icon size={15} strokeWidth={1.75} />
                        </span>
                        <span className="link-row-title">
                          {unseen && (
                            <span className="visually-hidden">{t('notifications.unreadLabel')}</span>
                          )}
                          {entry.title || t('notifications.untitled')}
                          {entry.body && <span className="link-row-path">{entry.body}</span>}
                        </span>
                        <span className="link-row-meta" title={exactTime(entry.at)}>
                          {snoozed
                            ? t('notifications.snoozedUntil', { time: triggerTime(entry.snoozedUntil!) })
                            : entry.missed
                              ? t('notifications.missedAt', { time: triggerTime(entry.at) })
                              : triggerTime(entry.at)}
                        </span>
                      </button>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button small"
                          onClick={() => markRead(entry.id, !entry.read)}
                        >
                          {entry.read ? <Mail size={14} /> : <MailOpen size={14} />}{' '}
                          {entry.read ? t('notifications.markUnread') : t('notifications.markRead')}
                        </button>
                        <button
                          type="button"
                          className="button small"
                          aria-haspopup="menu"
                          onClick={(event) =>
                            setSnoozeMenu(
                              snoozeMenu?.id === entry.id
                                ? null
                                : { id: entry.id, anchor: event.currentTarget },
                            )
                          }
                        >
                          <Clock size={14} /> {t('notifications.snooze')}
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={t('notifications.dismiss')}
                          title={t('notifications.dismiss')}
                          onClick={() => dismissNotification(entry.id)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {listed.more}
            </>
          )}
          {snoozeMenu && (
            <Menu
              anchor={snoozeMenu.anchor}
              label={t('notifications.snooze')}
              placement="bottom-end"
              onClose={() => setSnoozeMenu(null)}
              entries={SNOOZE_CHOICES.map((choice) => ({
                label: SNOOZE_LABELS[choice](),
                onSelect: () => {
                  const until = snoozeNotification(snoozeMenu.id, choice);
                  toast(t('notifications.snoozed', { time: triggerTime(until) }));
                },
              }))}
            />
          )}
        </div>
      </div>
    </div>
  );
}
