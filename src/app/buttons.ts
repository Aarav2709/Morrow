// a click on a button, a block on a page or a button property of a row, runs its steps here with what the app
// has: commands through runAll, so automations follow and undo takes the change back, the confirm dialog,
// toasts and system notifications, the router and the desktop side for webhooks. nothing here runs by itself
import { runButton } from '../core/buttons';
import type { ButtonDef } from '../core/buttons';
import { displayTitle } from '../core/model';
import type { PageId } from '../core/model';
import { t } from './i18n';
import { desktop, openExternal } from './platform/desktop';
import { newId } from './platform/files';
import { openPage } from './router';
import { confirmAction, toast } from './ui';
import { getState, runAll } from './workspace';

// a button still waiting on a question or a webhook is not run again by a second click
const running = new Set<string>();

export function buttonLabel(button: ButtonDef | undefined, fallback: string): string {
  return button?.label.trim() || fallback;
}

export async function clickButton(
  button: ButtonDef,
  pageId: PageId,
  // tells this button from others while it runs, such as the row and property it is in
  key: string,
  label: string,
  insert?: (markdown: string, above: boolean) => void,
): Promise<void> {
  if (running.has(key)) return;
  if (button.steps.length === 0) {
    toast(t('buttons.nothingToDo'));
    return;
  }
  running.add(key);
  try {
    const outcome = await runButton(button, pageId, {
      state: getState,
      run: (commands) => runAll(commands).ok,
      newId,
      now: () => new Date(),
      confirm: (message) =>
        new Promise<boolean>((resolve) =>
          confirmAction({
            title: label,
            body: message.trim() || t('buttons.confirmDefault'),
            confirmLabel: t('buttons.continue'),
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        ),
      notify: (message, id) => {
        const page = getState().pages[id];
        toast(message);
        desktop?.notify?.(page ? displayTitle(page) : label, message, id);
      },
      openPage: (id) => openPage(id),
      openUrl: openExternal,
      webhook: async (url, body) => {
        if (!desktop?.postWebhook) throw new Error(t('buttons.webhookDesktop'));
        await desktop.postWebhook(url, body);
      },
      ...(insert ? { insert } : {}),
    });
    if (outcome.done || outcome.why === 'cancelled') return;
    if (outcome.why === 'gone') toast(t('buttons.pageGone'), { tone: 'error' });
    else if (outcome.step === 'webhook')
      toast(t('buttons.webhookFailed', { error: outcome.error ?? '' }), { tone: 'error' });
    else if (outcome.step === 'url') toast(t('buttons.badUrl'), { tone: 'error' });
    // a change that could not be made by runAll has already said why
    else if (outcome.error) toast(outcome.error, { tone: 'error' });
  } finally {
    running.delete(key);
  }
}
