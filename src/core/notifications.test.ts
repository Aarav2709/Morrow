import { describe, expect, it } from 'vitest';
import {
  addNotifications,
  MAX_NOTIFICATIONS,
  readNotifications,
  snoozeTime,
  unreadCount,
  wakeSnoozed,
  wasMissed,
  writeNotifications,
} from './notifications';
import type { NotificationEntry } from './notifications';

const entry = (id: string, extra: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id,
  kind: 'reminder',
  title: `Page ${id}`,
  body: 'A reminder for Tuesday',
  at: 1000,
  firedAt: 1000,
  read: false,
  missed: false,
  target: { pageId: id, date: '2026-11-10' },
  ...extra,
});

describe('the notifications log', () => {
  it('is read back as it was written', () => {
    const entries = [
      entry('a', { kind: 'task', target: { pageId: 'a', date: '2026-11-10', task: 'Pay rent' } }),
      entry('b', { read: true, missed: true, snoozedUntil: 5000 }),
      entry('c', { kind: 'event', target: { calendarId: 'h', uid: 'carnival', date: '2027-02-08' } }),
    ];
    const text = writeNotifications(entries);
    expect(text.endsWith('\n')).toBe(true);
    expect(readNotifications(JSON.parse(text))).toEqual(entries);
  });

  it('lets go of what is not a notification', () => {
    const raw = {
      entries: [
        entry('a'),
        { ...entry('b'), kind: 'nonsense' },
        { ...entry('c'), at: 'soon' },
        entry('a', { title: 'twice' }),
        null,
        { ...entry('d'), target: { pageId: 4, date: '2026-11-10', extra: true } },
      ],
    };
    const read = readNotifications(raw);
    expect(read.map((item) => item.id)).toEqual(['a', 'd']);
    expect(read[1]!.target).toEqual({ date: '2026-11-10' });
    expect(readNotifications(null)).toEqual([]);
    expect(readNotifications({ entries: 'no' })).toEqual([]);
  });

  it('keeps the newest first, and no more than it can hold', () => {
    const many = Array.from({ length: MAX_NOTIFICATIONS + 5 }, (_, index) =>
      entry(`n${index}`, { firedAt: index }),
    );
    const kept = addNotifications([], many);
    expect(kept).toHaveLength(MAX_NOTIFICATIONS);
    expect(kept[0]!.id).toBe(`n${MAX_NOTIFICATIONS + 4}`);
    // one logged again takes the old one's place
    const again = addNotifications(kept, [entry('n10', { firedAt: 10_000 })]);
    expect(again[0]!.id).toBe('n10');
    expect(again.filter((item) => item.id === 'n10')).toHaveLength(1);
  });

  it('counts what is unread and not snoozed', () => {
    const entries = [entry('a'), entry('b', { read: true }), entry('c', { snoozedUntil: 2000 })];
    expect(unreadCount(entries, 1500)).toBe(1);
    expect(unreadCount(entries, 2500)).toBe(2);
  });

  it('brings snoozed ones back as new and unread when their time comes', () => {
    const entries = [entry('a', { firedAt: 3000 }), entry('b', { read: true, snoozedUntil: 5000 })];
    expect(wakeSnoozed(entries, 4000).woke).toEqual([]);
    expect(wakeSnoozed(entries, 4000).entries).toBe(entries);
    const { entries: next, woke } = wakeSnoozed(entries, 6000);
    expect(woke).toEqual([entry('b', { read: false, firedAt: 6000 })]);
    expect(next.map((item) => item.id)).toEqual(['b', 'a']);
    expect(next[0]!.snoozedUntil).toBeUndefined();
  });

  it('snoozes for ten minutes, an hour, or until nine the next morning', () => {
    const now = new Date(2026, 10, 20, 22, 30);
    expect(snoozeTime('10m', now)).toBe(now.getTime() + 600_000);
    expect(snoozeTime('1h', now)).toBe(now.getTime() + 3_600_000);
    expect(snoozeTime('tomorrow', now)).toBe(new Date(2026, 10, 21, 9, 0).getTime());
  });

  it('marks one as missed when it went off well after it was due', () => {
    expect(wasMissed(1000, 1000 + 30_000)).toBe(false);
    expect(wasMissed(1000, 1000 + 3 * 60_000)).toBe(true);
  });
});
