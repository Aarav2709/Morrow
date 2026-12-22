// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Desktop from '../platform/desktop';
import type * as Workspace from '../workspace';
import type { AssistantSettings, DesktopAssistantApi } from '../platform/desktop';

vi.mock('../router', () => ({ openPage: vi.fn(), activeRoute: () => ({ name: 'home' }) }));

const turns: Array<Parameters<DesktopAssistantApi['turn']>[0]> = [];
const search = vi.fn<DesktopAssistantApi['search']>();
let settings: AssistantSettings;

vi.mock('../platform/desktop', async (original) => ({
  ...(await original<typeof Desktop>()),
  desktop: {
    assistant: {
      settings: () => Promise.resolve(settings),
      search: (request: { id: string; query: string }) => search(request),
      cancel: () => Promise.resolve(),
      // asks for a search first, and answers once it has what was found
      turn: (request: Parameters<DesktopAssistantApi['turn']>[0]) => {
        turns.push(request);
        const asks = request.add.kind === 'user' && request.tools.some((tool) => tool.name === 'web_search');
        return Promise.resolve({
          ok: true,
          history: [],
          text: asks ? '' : 'Done',
          toolCalls: asks ? [{ id: 'c1', name: 'web_search', input: { query: 'news' } }] : [],
          stop: asks ? 'tools' : 'done',
          model: 'm',
        });
      },
    },
  },
}));
vi.mock('../workspace', async (original) => ({
  ...(await original<typeof Workspace>()),
  getState: () => ({ pages: {}, docs: {} }),
}));

const { newChat, sendMessage } = await import('./chat');
const { setPreferences } = await import('../platform/preferences');

const using = (provider: AssistantSettings['provider'], by: AssistantSettings['search']['provider']) => {
  settings = {
    provider,
    model: 'm',
    baseUrl: '',
    hasKey: true,
    keyStorage: 'system',
    providers: [],
    search: { provider: by, url: '', hasKey: false },
  };
};
const offered = () => turns[0]!.tools.some((tool) => tool.name === 'web_search');

describe('searching the web', () => {
  beforeEach(() => {
    newChat();
    turns.length = 0;
    search.mockReset().mockResolvedValue({ ok: true, text: 'A page' });
    setPreferences({ assistantWebSearch: true });
  });

  it('is done by morrow for a model on this computer, which gets what was found', async () => {
    using('custom', 'auto');
    await sendMessage('What is new?');
    expect(offered()).toBe(true);
    expect(turns[0]!.options?.webSearch).toBe(false);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: 'news' }));
    const back = turns[1]!.add;
    expect(back.kind === 'tools' && back.results[0]).toMatchObject({ id: 'c1', isError: false });
    expect(back.kind === 'tools' && back.results[0]!.content).toContain('A page');
  });

  it('is left to claude unless another search was picked', async () => {
    using('anthropic', 'auto');
    await sendMessage('What is new?');
    expect(offered()).toBe(false);
    expect(turns[0]!.options?.webSearch).toBe(true);
    newChat();
    turns.length = 0;
    using('anthropic', 'tavily');
    await sendMessage('What is new?');
    expect(offered()).toBe(true);
    expect(turns[0]!.options?.webSearch).toBe(false);
  });

  it('is not there while it is off, and tells the model when it failed', async () => {
    using('custom', 'exa');
    search.mockResolvedValue({ ok: false, error: 'Could not reach Exa.' });
    await sendMessage('What is new?');
    const back = turns[1]!.add;
    expect(back.kind === 'tools' && back.results[0]).toMatchObject({
      isError: true,
      content: 'Could not reach Exa.',
    });
    newChat();
    turns.length = 0;
    setPreferences({ assistantWebSearch: false });
    await sendMessage('What is new?');
    expect(offered()).toBe(false);
    expect(turns).toHaveLength(1);
  });
});
