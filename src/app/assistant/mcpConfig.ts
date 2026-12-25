// the same MCP server set up the way each kind of agent reads it: the mcpServers json most apps share,
// opencode v2's own config, a command for claude code, and codex's toml
export type AgentKind = 'json' | 'opencode' | 'claudeCode' | 'codex';

export const AGENT_KINDS: Array<[AgentKind, string]> = [
  ['json', 'Claude Desktop, Cursor'],
  ['opencode', 'Opencode'],
  ['claudeCode', 'Claude Code'],
  ['codex', 'Codex'],
];

const quote = (part: string) => (/[\s"']/.test(part) ? JSON.stringify(part) : part);

export function mcpConfigFor(agent: AgentKind, command: string[]): string {
  if (agent === 'opencode')
    return JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        // v2 nests servers under mcp.servers, and connects them unless disabled is true
        mcp: { servers: { morrow: { type: 'local', command } } },
      },
      null,
      2,
    );
  if (agent === 'claudeCode') return `claude mcp add morrow -- ${command.map(quote).join(' ')}`;
  if (agent === 'codex')
    return `[mcp_servers.morrow]\ncommand = ${JSON.stringify(command[0])}\nargs = ${JSON.stringify(command.slice(1))}`;
  return JSON.stringify(
    {
      mcpServers: {
        morrow: { command: command[0], ...(command.length > 1 ? { args: command.slice(1) } : {}) },
      },
    },
    null,
    2,
  );
}
