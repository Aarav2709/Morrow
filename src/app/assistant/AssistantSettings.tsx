import { Check, CircleAlert, Copy, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatShortcut } from '../actions';
import { Switch } from '../components/primitives';
import { Select } from '../components/Select';
import { SettingRow, SettingsGroup, Segmented } from '../components/SettingsRows';
import { openHref } from '../editor/EditorMenus';
import { useTranslation } from '../i18n';
import { tr } from '../i18n/rich';
import { copyText, desktop } from '../platform/desktop';
import type {
  AssistantProviderId,
  AssistantSearchProvider,
  AssistantSettings as Settings,
  McpLaunch,
} from '../platform/desktop';
import { setPreferences, usePreferences } from '../platform/preferences';
import { AcpSettings } from './AcpSettings';

// the open panel listens for this to show the provider and model that were just picked
export const SETTINGS_CHANGED = 'morrow:assistant-settings';

// who makes each provider's models, under its name in the list
const MAKERS: Record<AssistantProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google',
  openrouter: 'Many models, one key',
  groq: 'Open models, quickly',
  opencode: 'Models picked for coding, one key',
  custom: 'Ollama, LM Studio, your own',
};

export const SEARCH_NAMES: Record<AssistantSearchProvider, string> = {
  auto: 'Exa',
  exa: 'Exa',
  tavily: 'Tavily',
  searxng: 'SearXNG',
};
const SEARCH_KEY_URLS: Partial<Record<AssistantSearchProvider, string>> = {
  exa: 'https://dashboard.exa.ai/api-keys',
  tavily: 'https://app.tavily.com/home',
};

type Connection =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; models: string[] }
  | { state: 'error'; message: string };

// the assistant section of settings: off by default, nothing is sent anywhere until you turn it on
type AgentKind = 'json' | 'opencode' | 'claudeCode' | 'codex';
const AGENT_KINDS: Array<[AgentKind, string]> = [
  ['json', 'Claude Desktop, Cursor'],
  ['opencode', 'Opencode'],
  ['claudeCode', 'Claude Code'],
  ['codex', 'Codex'],
];

export function AssistantSettings() {
  const { t, tp } = useTranslation();
  const prefs = usePreferences();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [key, setKey] = useState('');
  const [checked, setChecked] = useState<{ for: string; connection: Connection } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [typing, setTyping] = useState(false);
  const api = desktop?.assistant;

  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpLaunch, setMcpLaunch] = useState<McpLaunch | null>(null);
  const [agent, setAgent] = useState<AgentKind>('json');

  useEffect(() => {
    if (desktop?.mcp?.setEnabled) {
      void desktop.mcp.setEnabled(prefs.mcpEnabled);
    }
    // the setup starts the server bundled with this copy of morrow, nothing is downloaded
    if (prefs.mcpEnabled)
      void desktop?.mcp
        ?.launch()
        .then(setMcpLaunch)
        .catch(() => setMcpLaunch(null));
  }, [prefs.mcpEnabled]);

  const provider = settings?.providers.find((item) => item.id === settings.provider);
  const usable = Boolean(settings && (settings.hasKey || !provider?.needsKey));

  useEffect(() => {
    if (prefs.assistant) void api?.settings().then(setSettings);
  }, [api, prefs.assistant]);

  // the model list doubles as a check that the key works, so it loads whenever the provider or key changes
  const needsModel = Boolean(settings && !settings.model);
  const target = settings ? `${settings.provider}|${settings.baseUrl}|${settings.hasKey}|${refresh}` : '';
  useEffect(() => {
    if (!api || !prefs.assistant || !usable) return;
    let live = true;
    void api.models().then((result) => {
      if (!live) return;
      // a local server with a single model needs no choosing
      if (result.ok && result.models.length === 1 && needsModel)
        void api.configure({ model: result.models[0]! }).then((next) => live && setSettings(next));
      setChecked({
        for: target,
        connection: result.ok
          ? { state: 'ok', models: result.models }
          : { state: 'error', message: result.error ?? '' },
      });
    });
    return () => {
      live = false;
    };
  }, [api, prefs.assistant, usable, target, needsModel]);

  const configure = async (patch: Parameters<NonNullable<typeof api>['configure']>[0]) => {
    if (!api) return;
    const next = await api.configure(patch);
    setSettings(next);
    window.dispatchEvent(new Event(SETTINGS_CHANGED));
    return next;
  };

  if (!api) return null;
  // without a key there is nothing to connect with, and a result for other settings is out of date
  const connection: Connection = !usable
    ? { state: 'idle' }
    : checked?.for === target
      ? checked.connection
      : { state: 'checking' };
  const models = connection.state === 'ok' ? connection.models : [];
  const listed = models.length > 0 && !typing;
  const modelOptions = [
    ...(settings?.model && !models.includes(settings.model) ? [settings.model] : []),
    ...models,
  ];

  // the same server set up the way each kind of agent reads it: the mcpServers json most apps share,
  // opencode's own config, a command for claude code, and codex's toml
  const command = mcpLaunch?.available ? [mcpLaunch.command, mcpLaunch.script] : ['morrow-mcp'];
  const quote = (part: string) => (/[\s"']/.test(part) ? JSON.stringify(part) : part);
  const mcpJson =
    agent === 'opencode'
      ? JSON.stringify(
          {
            $schema: 'https://opencode.ai/config.json',
            mcp: { morrow: { type: 'local', command, enabled: true } },
          },
          null,
          2,
        )
      : agent === 'claudeCode'
        ? `claude mcp add morrow -- ${command.map(quote).join(' ')}`
        : agent === 'codex'
          ? `[mcp_servers.morrow]\ncommand = ${JSON.stringify(command[0])}\nargs = ${JSON.stringify(command.slice(1))}`
          : JSON.stringify(
              {
                mcpServers: {
                  morrow: { command: command[0], ...(command.length > 1 ? { args: command.slice(1) } : {}) },
                },
              },
              null,
              2,
            );

  const handleCopy = async () => {
    const success = await copyText(mcpJson);
    if (success) {
      setMcpCopied(true);
      setTimeout(() => setMcpCopied(false), 2000);
    }
  };

  return (
    <>
      <SettingsGroup help={prefs.assistant ? undefined : t('settings.assistant.help')}>
        <SettingRow label={t('settings.assistant.row')} help={t('settings.assistant.rowHelp')}>
          <Switch
            label={t('settings.assistant.switch')}
            checked={prefs.assistant}
            onChange={(on) => setPreferences({ assistant: on, assistantOpen: on && prefs.assistantOpen })}
          />
        </SettingRow>
        {prefs.assistant && desktop?.acp && (
          <SettingRow label={t('settings.assistant.engine')} help={t('settings.assistant.engineHelp')}>
            <Segmented<'acp' | 'api'>
              label={t('settings.assistant.engine')}
              value={prefs.assistantEngine}
              options={[
                ['acp', t('settings.assistant.engineAcp')],
                ['api', t('settings.assistant.engineApi')],
              ]}
              onChange={(assistantEngine) => setPreferences({ assistantEngine })}
            />
          </SettingRow>
        )}
      </SettingsGroup>

      {prefs.assistant && prefs.assistantEngine === 'acp' && desktop?.acp && <AcpSettings />}

      {prefs.assistant && (prefs.assistantEngine === 'api' || !desktop?.acp) && settings && (
        <>
          <SettingsGroup title={t('settings.assistant.connection')}>
            <SettingRow label={t('settings.assistant.provider')}>
              <Select<AssistantProviderId>
                label={t('settings.assistant.provider')}
                value={settings.provider}
                options={settings.providers.map((item) => ({
                  value: item.id,
                  label: item.label === 'Other' ? t('settings.assistant.otherProvider') : item.label,
                  detail: MAKERS[item.id],
                }))}
                onChange={(id) => {
                  setTyping(false);
                  setKey('');
                  void configure({ provider: id });
                }}
              />
            </SettingRow>

            {settings.provider === 'custom' && (
              <SettingRow
                label={t('settings.assistant.serverAddress')}
                help={t('settings.assistant.serverAddressHelp')}
                stacked
              >
                <input
                  className="text-input small"
                  aria-label={t('settings.assistant.serverAddress')}
                  key={settings.provider}
                  defaultValue={settings.baseUrl}
                  spellCheck={false}
                  onBlur={(event) =>
                    event.target.value !== settings.baseUrl && void configure({ baseUrl: event.target.value })
                  }
                  onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                />
              </SettingRow>
            )}

            <SettingRow
              label={
                provider?.needsKey ? t('settings.assistant.apiKey') : t('settings.assistant.apiKeyOptional')
              }
              help={
                settings.hasKey
                  ? settings.keyStorage === 'system'
                    ? t('settings.assistant.keySavedSystem')
                    : t('settings.assistant.keySavedSession')
                  : provider?.keyUrl
                    ? tr('settings.assistant.getOneAt', {
                        host: (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => openHref(provider.keyUrl)}
                          >
                            {new URL(provider.keyUrl).hostname}
                          </button>
                        ),
                      })
                    : undefined
              }
              stacked
            >
              <form
                className="settings-inline-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (key.trim()) void configure({ key }).then(() => setKey(''));
                }}
              >
                <input
                  className="text-input small"
                  type="password"
                  aria-label={t('settings.assistant.apiKey')}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    settings.hasKey ? t('settings.assistant.replaceKey') : t('settings.assistant.pasteKey')
                  }
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
                <button type="submit" className="button small primary" disabled={!key.trim()}>
                  {t('settings.assistant.saveKey')}
                </button>
                {settings.hasKey && (
                  <button
                    type="button"
                    className="button small"
                    onClick={() => void configure({ key: null })}
                  >
                    {t('settings.assistant.removeKey')}
                  </button>
                )}
              </form>
            </SettingRow>

            <SettingRow
              label={t('settings.assistant.model')}
              help={
                <span className={`connection is-${connection.state}`}>
                  {connection.state === 'checking' && (
                    <>
                      <Loader2 size={12} className="spin" /> {t('settings.assistant.checkingConnection')}
                    </>
                  )}
                  {connection.state === 'ok' && (
                    <>
                      <Check size={12} /> {t('settings.assistant.connected')}
                      {models.length > 0 ? `, ${tp('settings.assistant.modelsCount', models.length)}` : ''}
                    </>
                  )}
                  {connection.state === 'error' && (
                    <>
                      <CircleAlert size={12} /> {connection.message || t('assistant.couldNotConnect')}
                    </>
                  )}
                  {connection.state === 'idle' &&
                    (provider?.needsKey ? t('settings.assistant.saveKeyToSeeModels') : '')}
                </span>
              }
            >
              {listed ? (
                <Select<string>
                  label={t('settings.assistant.model')}
                  value={settings.model || null}
                  placeholder={t('settings.assistant.chooseModel')}
                  options={modelOptions.map((model) => ({ value: model, label: model }))}
                  footer={{ label: t('settings.assistant.typeModelName'), onSelect: () => setTyping(true) }}
                  onChange={(model) => void configure({ model })}
                />
              ) : (
                <input
                  className="text-input small settings-input"
                  aria-label={t('settings.assistant.model')}
                  key={`${settings.provider}-${settings.model}`}
                  defaultValue={settings.model}
                  placeholder={t('settings.assistant.modelNamePlaceholder')}
                  spellCheck={false}
                  autoFocus={typing}
                  onBlur={(event) => {
                    if (event.target.value !== settings.model) void configure({ model: event.target.value });
                    setTyping(false);
                  }}
                  onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                />
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={t('settings.assistant.reloadModels')}
                title={t('settings.assistant.reloadModels')}
                disabled={!usable || connection.state === 'checking'}
                onClick={() => {
                  setTyping(false);
                  setRefresh((count) => count + 1);
                }}
              >
                <RefreshCw size={14} className={connection.state === 'checking' ? 'spin' : undefined} />
              </button>
            </SettingRow>
          </SettingsGroup>

          <SearchSettings settings={settings} configure={configure} />

          <SettingsGroup
            title={t('settings.assistant.changesTitle')}
            help={t('settings.assistant.changesHelp', {
              target:
                settings.provider === 'custom'
                  ? t('settings.assistant.yourServer')
                  : (provider?.label ?? t('settings.assistant.theProvider')),
              shortcut: formatShortcut('Mod+J'),
            })}
          >
            <SettingRow
              label={t('settings.assistant.askBeforeChanging')}
              help={t('settings.assistant.askBeforeChangingHelp')}
            >
              <Switch
                label={t('settings.assistant.askBeforeChanging')}
                checked={prefs.assistantAsk}
                onChange={(assistantAsk) => setPreferences({ assistantAsk })}
              />
            </SettingRow>
            <SettingRow label={t('settings.assistant.vision')} help={t('settings.assistant.visionHelp')}>
              <Switch
                label={t('settings.assistant.vision')}
                checked={prefs.assistantVision}
                onChange={(assistantVision) => setPreferences({ assistantVision })}
              />
            </SettingRow>
          </SettingsGroup>
        </>
      )}

      <SettingsGroup
        title={t('settings.assistant.mcpGroupTitle')}
        help={t('settings.assistant.mcpGroupHelp')}
      >
        <SettingRow label={t('settings.assistant.mcpRow')} help={t('settings.assistant.mcpRowHelp')}>
          <Switch
            label={t('settings.assistant.mcpSwitch')}
            checked={prefs.mcpEnabled}
            onChange={(mcpEnabled) => setPreferences({ mcpEnabled })}
          />
        </SettingRow>

        {prefs.mcpEnabled && (
          <SettingRow
            label={t('settings.assistant.mcpConfigTitle')}
            help={t('settings.assistant.mcpConfigHelp')}
            stacked
          >
            <div className="mcp-setup">
              <div
                className="segmented mcp-agents"
                role="radiogroup"
                aria-label={t('settings.assistant.mcpAgent')}
              >
                {AGENT_KINDS.map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    role="radio"
                    aria-checked={agent === kind}
                    className={agent === kind ? 'is-active' : ''}
                    onClick={() => setAgent(kind)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="muted small mcp-where">{t(`settings.assistant.mcpWhere.${agent}`)}</p>
              <div className="mcp-setup-head">
                <span className="mcp-setup-kind">Stdio</span>
                <button type="button" className="button small mcp-copy" onClick={handleCopy}>
                  {mcpCopied ? <Check size={13} /> : <Copy size={13} />}
                  {mcpCopied ? t('settings.assistant.mcpCopied') : t('settings.assistant.mcpCopyButton')}
                </button>
              </div>
              <pre className="mcp-setup-code">
                <code>{mcpJson}</code>
              </pre>
            </div>
          </SettingRow>
        )}
      </SettingsGroup>
    </>
  );
}

// who searches the web when the globe in the panel is on, with the key or the address it needs
function SearchSettings({
  settings,
  configure,
}: {
  settings: Settings;
  configure: (patch: {
    search: Partial<{ provider: AssistantSearchProvider; url: string; key: string | null }>;
  }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState('');
  const { provider, url, hasKey } = settings.search;
  const keyUrl = SEARCH_KEY_URLS[provider];
  return (
    <SettingsGroup title={t('settings.assistant.searchTitle')} help={t('settings.assistant.searchHelp')}>
      <SettingRow label={t('settings.assistant.searchProvider')}>
        <Select<AssistantSearchProvider>
          label={t('settings.assistant.searchProvider')}
          value={provider}
          options={[
            {
              value: 'auto',
              label: t('settings.assistant.searchAuto'),
              detail: t('settings.assistant.searchAutoDetail'),
            },
            { value: 'exa', label: 'Exa', detail: t('settings.assistant.searchExaDetail') },
            { value: 'tavily', label: 'Tavily', detail: t('settings.assistant.searchTavilyDetail') },
            { value: 'searxng', label: 'SearXNG', detail: t('settings.assistant.searchSearxngDetail') },
          ]}
          onChange={(id) => {
            setKey('');
            void configure({ search: { provider: id } });
          }}
        />
      </SettingRow>
      {provider === 'searxng' && (
        <SettingRow
          label={t('settings.assistant.searxngUrl')}
          help={t('settings.assistant.searxngUrlHelp')}
          stacked
        >
          <input
            className="text-input small"
            aria-label={t('settings.assistant.searxngUrl')}
            defaultValue={url}
            placeholder="http://localhost:8080"
            spellCheck={false}
            onBlur={(event) =>
              event.target.value !== url && void configure({ search: { url: event.target.value } })
            }
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
        </SettingRow>
      )}
      {keyUrl && (
        <SettingRow
          label={provider === 'exa' ? t('settings.assistant.exaKey') : t('settings.assistant.apiKey')}
          help={
            hasKey
              ? settings.keyStorage === 'system'
                ? t('settings.assistant.keySavedSystem')
                : t('settings.assistant.keySavedSession')
              : tr('settings.assistant.getOneAt', {
                  host: (
                    <button type="button" className="link-button" onClick={() => openHref(keyUrl)}>
                      {new URL(keyUrl).hostname}
                    </button>
                  ),
                })
          }
          stacked
        >
          <form
            className="settings-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (key.trim()) void configure({ search: { key } }).then(() => setKey(''));
            }}
          >
            <input
              className="text-input small"
              type="password"
              aria-label={t('settings.assistant.searchKey', { name: SEARCH_NAMES[provider] })}
              autoComplete="off"
              spellCheck={false}
              placeholder={hasKey ? t('settings.assistant.replaceKey') : t('settings.assistant.pasteKey')}
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
            <button type="submit" className="button small primary" disabled={!key.trim()}>
              {t('settings.assistant.saveKey')}
            </button>
            {hasKey && (
              <button
                type="button"
                className="button small"
                onClick={() => void configure({ search: { key: null } })}
              >
                {t('settings.assistant.removeKey')}
              </button>
            )}
          </form>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}
