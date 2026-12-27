import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// f-droid reads the version code from tauri.android.conf.json to know when a new release is out,
// so keep it in step with the package version using tauri's default android version code formula
describe('android release version', () => {
  it('matches the Tauri version code derived from the package version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    const config = JSON.parse(
      readFileSync(new URL('../../src-tauri/tauri.android.conf.json', import.meta.url), 'utf8'),
    ) as {
      bundle: { android: { versionCode?: number } };
    };
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(pkg.version);
    expect(match).not.toBeNull();
    const [, major, minor, patch] = match!;
    const expected = Number(major) * 1_000_000 + Number(minor) * 1_000 + Number(patch);
    expect(config.bundle.android.versionCode).toBe(expected);
  });
});
