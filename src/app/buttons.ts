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
import { vaultKey } from './platform/vaultStorage';
import { openPage } from './router';
import { confirmAction, toast } from './ui';
import { getState, runAll } from './workspace';

// a button still waiting on a question or a webhook is not run again by a second click
const running = new Set<string>();

// the websites buttons of this vault were allowed to send to. a button can come with a page from someone else, so
// the first time one sends to a website it is asked about, on each computer the vault is opened on
const SITES_KEY = 'morrow.webhookSites';

function allowedSites(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(vaultKey(SITES_KEY)) ?? '[]');
    return Array.isArray(kept) ? kept.filter((site) => typeof site === 'string') : [];
  } catch {
    return [];
  }
}

function askToSend(site: string, button: string): Promise<boolean> {
  return new Promise((resolve) =>
    confirmAction({
      title: t('buttons.sendTitle', { site }),
      body: t('buttons.sendBody', { site, button }),
      confirmLabel: t('buttons.send'),
      onConfirm: () => {
        try {
          localStorage.setItem(vaultKey(SITES_KEY), JSON.stringify([...new Set([...allowedSites(), site])]));
        } catch {
          // it is asked again the next time
        }
        resolve(true);
      },
      onCancel: () => resolve(false),
    }),
  );
}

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
      // without the desktop app nothing can be sent, which the step then says
      maySend: async (site) =>
        !desktop?.postWebhook || allowedSites().includes(site) || askToSend(site, label),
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
