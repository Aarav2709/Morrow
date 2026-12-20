// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pluginApi } from './index';

// everything a plugin can call, as it is written in PLUGINS.md: pages.read( or notice(
function calls(value: object, path = ''): string[] {
  return Object.entries(value).flatMap(([name, child]: [string, unknown]) => {
    if (typeof child === 'function') return [`${path}${name}(`];
    return child && typeof child === 'object' ? calls(child, `${path}${name}.`) : [];
  });
}

describe('PLUGINS.md', () => {
  it('has every call of the plugin api', () => {
    const docs = readFileSync('PLUGINS.md', 'utf8');
    const all = calls(pluginApi('demo', { cleanups: [] }));
    expect(all).toContain('plugin.read(');
    expect(all.filter((call) => !docs.includes(`\`${call}`))).toEqual([]);
  });
});
