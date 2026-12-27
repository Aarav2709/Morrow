import { CalendarDays } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { CUSTOM_CSS_KEY } from '../customCss';
import { desktop } from '../platform/desktop';
import { getPreferences, resolvedPalette, resolvedTheme } from '../platform/preferences';
import { Logo } from './primitives';

// the box takes the look the app has: its theme, colours, accent, the writing font and your own styles. the
// box stays open hidden between notes, so this is done again whenever it shows or a setting changes
function applyLook(): string {
  const prefs = getPreferences();
  const root = document.documentElement;
  const theme = resolvedTheme(prefs.theme);
  root.dataset.theme = theme;
  root.dataset.palette = resolvedPalette(prefs);
  root.dataset.accent = prefs.accent;
  root.style.colorScheme = theme;
  let style = document.getElementById('morrow-custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'morrow-custom-css';
    document.head.append(style);
  }
  style.textContent = localStorage.getItem(CUSTOM_CSS_KEY) ?? '';
  return prefs.font;
}

// the small box the shortcut brings up over any app. what is written goes to today's note, written by the
// main window, which stays where it was. enter saves, shift and enter starts a new line, escape closes
export function QuickCaptureWindow() {
  const [text, setText] = useState('');
  const [font, setFont] = useState(() => applyLook());
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const focus = () => {
      setFont(applyLook());
      requestAnimationFrame(() => input.current?.focus());
    };
    focus();
    const onStorage = () => setFont(applyLook());
    const media = matchMedia('(prefers-color-scheme: dark)');
    window.addEventListener('focus', focus);
    window.addEventListener('storage', onStorage);
    media.addEventListener('change', onStorage);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('storage', onStorage);
      media.removeEventListener('change', onStorage);
    };
  }, []);

  const save = () => {
    const note = text.trim();
    if (!note) return void desktop?.hideCapture?.();
    void desktop?.captureSubmit?.(note);
    setText('');
  };

  return (
    <div className={`quick-capture-window font-${font}`}>
      <header className="quick-capture-head" data-tauri-drag-region>
        <Logo size={16} />
        <span className="quick-capture-title" data-tauri-drag-region>
          {t('dialogs.captureWindowTitle')}
        </span>
        <span className="quick-capture-target" data-tauri-drag-region>
          <CalendarDays size={13} /> {t('dialogs.captureWindowTarget')}
        </span>
      </header>
      <textarea
        ref={input}
        className="quick-capture-input"
        placeholder={t('dialogs.quickNotePlaceholder')}
        aria-label={t('dialogs.quickNotePlaceholder')}
        value={text}
        rows={3}
        spellCheck
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            save();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            void desktop?.hideCapture?.();
          }
        }}
      />
      <footer className="quick-capture-hint">
        <span>
          <kbd>Enter</kbd> {t('dialogs.captureWindowSave')}
        </span>
        <span>
          <kbd>Shift</kbd>+<kbd>Enter</kbd> {t('dialogs.captureWindowNewLine')}
        </span>
        <span>
          <kbd>Esc</kbd> {t('dialogs.captureWindowClose')}
        </span>
      </footer>
    </div>
  );
}
