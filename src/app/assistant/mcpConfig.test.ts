import { describe, expect, it } from 'vitest';
import { mcpConfigFor } from './mcpConfig';

describe('MCP agent setup', () => {
  const command = ['/opt/node', '/home/me/.config/Morrow/mcp-server.mjs'];

  it('writes opencode v2 config with servers under mcp.servers', () => {
    const config = JSON.parse(mcpConfigFor('opencode', command));
    expect(config).toEqual({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          morrow: { type: 'local', command },
        },
      },
    });
    expect(config.mcp.morrow).toBeUndefined();
    expect(JSON.stringify(config)).not.toContain('enabled');
  });

  it('keeps the shared json, claude code command and codex toml', () => {
    expect(JSON.parse(mcpConfigFor('json', command))).toEqual({
      mcpServers: { morrow: { command: command[0], args: [command[1]] } },
    });
    expect(mcpConfigFor('claudeCode', command)).toBe(`claude mcp add morrow -- ${command.join(' ')}`);
    expect(mcpConfigFor('codex', command)).toBe(
      `[mcp_servers.morrow]\ncommand = ${JSON.stringify(command[0])}\nargs = ${JSON.stringify([command[1]])}`,
    );
  });
});
