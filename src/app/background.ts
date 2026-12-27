// morrow in the background: opening with the computer, staying in the system tray once its window is closed, and
// quick capture from any app. the desktop app keeps these itself, it needs them before there is a window
import { useSyncExternalStore } from 'react';
import { t, tAction } from './i18n';
import { systemKeys } from './keys';
import { desktop } from './platform/desktop';
import type { BackgroundSettings } from './platform/desktop';
import { subscribePreferences } from './platform/preferences';
import { mainKeys, shortcutOf } from './shortcuts';
import { openDialog, toast } from './ui';

// the keys someone was told another app has, so they hear it once
const TOLD_KEY = 'morrow.capture-told';

let current: BackgroundSettings | null = null;
const listeners = new Set<() => void>();

function show(settings: BackgroundSettings | null): void {
  current = settings;
  for (const listener of listeners) listener();
}

// null while they are not known, and in a browser or on a phone, which have none
export function useBackground(): BackgroundSettings | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

// closing the window only puts it away, so ending morrow has a command of its own
export const keepsRunning = (): boolean => current?.keepRunning === true;

// asks again whether quick capture has its keys, the app that had them may be gone by now
export function readBackground(): void {
  void desktop
    ?.backgroundSettings?.()
    .then(show)
    .catch(() => show(null));
}

export async function saveBackground(change: Partial<BackgroundSettings>): Promise<void> {
  const before = current;
  if (!before || !desktop?.setBackgroundSettings) return;
  const next = { ...before, ...change };
  show(next);
  try {
    show(await desktop.setBackgroundSettings(next));
  } catch (error) {
    show(before);
    throw error;
  }
}

// keeps the desktop app listening for the keys quick capture is on now, and says so once when another app
// already has them, as they would seem to do nothing
export function startBackground(): () => void {
  let told = '';
  const follow = () => {
    const labels = {
      open: t('settings.general.trayOpen'),
      capture: tAction('capture'),
      quit: tAction('app.quit'),
    };
    // only when the language changed, this runs for every setting
    if (told !== labels.quit) {
      told = labels.quit;
      void desktop?.setTrayLabels?.(labels).catch(() => undefined);
    }
    // empty when it has none, or only ones that work inside morrow
    const captureShortcut = systemKeys(mainKeys('capture')) ?? '';
    if (current && current.captureShortcut !== captureShortcut)
      void saveBackground({ captureShortcut }).catch(() => undefined);
  };
  void desktop
    ?.backgroundSettings?.()
    .then((settings) => {
      show(settings);
      follow();
      const keys = settings.captureShortcut;
      if (!settings.captureFailed || !keys || localStorage.getItem(TOLD_KEY) === keys) return;
      localStorage.setItem(TOLD_KEY, keys);
      toast(t('settings.general.captureTaken', { shortcut: shortcutOf('capture') }), {
        durationMs: 12000,
        action: { label: t('settings.title'), run: () => openDialog({ kind: 'settings' }) },
      });
    })
    .catch(() => undefined);
  return subscribePreferences(follow);
}
