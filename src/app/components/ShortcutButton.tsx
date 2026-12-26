import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from '../i18n';
import { formatShortcut, recordKeys } from '../keys';
import {
  commandById,
  commandName,
  commandsOn,
  hasOwnKeys,
  setShortcut,
  shortcutOf,
  usualKeys,
} from '../shortcuts';
import { confirmAction } from '../ui';

// the keys of a command, on a button that takes others: press it, then the keys. escape leaves them as they
// were and backspace takes them away
export function ShortcutButton({ id }: { id: string }) {
  const { t } = useTranslation();
  // what it says while it waits: to press the keys, or why the ones pressed can't be used
  const [waiting, setWaiting] = useState<'press' | 'alone' | 'fixed' | null>(null);
  const command = commandById(id);
  if (!command) return null;
  const keys = shortcutOf(id);

  // keys of another command only move over when that is what is wanted
  const put = (next: string | null) => {
    setWaiting(null);
    const wanted = next ?? usualKeys(id);
    const others = wanted ? commandsOn(wanted, id) : [];
    if (!others.length) return setShortcut(id, next);
    const shortcut = formatShortcut(wanted);
    confirmAction({
      title: t('shortcuts.takenTitle', { shortcut }),
      body: t('shortcuts.takenBody', { shortcut, name: others.map(commandName).join(', ') }),
      confirmLabel: t('shortcuts.takenButton'),
      onConfirm: () => setShortcut(id, next),
    });
  };

  return (
    <span className="shortcut-control">
      {hasOwnKeys(id) && !waiting && (
        <button
          type="button"
          className="icon-button small"
          aria-label={t('shortcuts.reset')}
          title={t('shortcuts.reset')}
          onClick={() => put(null)}
        >
          <RotateCcw size={13} />
        </button>
      )}
      <button
        type="button"
        className={`shortcut-button${waiting ? ' is-waiting' : keys ? '' : ' is-empty'}`}
        aria-label={`${commandName(command)}: ${keys || t('shortcuts.none')}`}
        title={t('shortcuts.change')}
        {...(waiting ? { 'data-own-keys': '', 'data-own-escape': '' } : {})}
        onClick={(event) => {
          // a mac does not focus a button that is clicked, and the keys go to what has the focus
          event.currentTarget.focus();
          setWaiting('press');
        }}
        onBlur={() => setWaiting(null)}
        onKeyDown={(event) => {
          if (!waiting) return;
          const alone = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          // tab still leaves it
          if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) return;
          event.preventDefault();
          event.stopPropagation();
          if (alone && event.key === 'Escape') return setWaiting(null);
          if (alone && (event.key === 'Backspace' || event.key === 'Delete')) return put('');
          const pressed = recordKeys(event.nativeEvent);
          if (!pressed) return;
          if ('problem' in pressed) setWaiting(pressed.problem);
          else put(pressed.keys);
        }}
      >
        <span aria-live="polite">
          {waiting
            ? t(`shortcuts.${waiting}`, { mod: formatShortcut('Mod'), alt: formatShortcut('Alt') })
            : keys || t('shortcuts.none')}
        </span>
      </button>
    </span>
  );
}
