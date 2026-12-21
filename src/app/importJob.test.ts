import { describe, expect, it, vi } from 'vitest';
import { ImportJob } from './importJob';

describe('an import under way', () => {
  it('moves its bar over the pages and then the files, and never back', () => {
    const job = new ImportJob('Export.zip', () => undefined);
    const shares: Array<number | null> = [];
    job.subscribe(() => shares.push(job.step().share));
    job.say('opening', null);
    job.plan(100, 300);
    job.say('reading', 0);
    job.say('reading', 0.5);
    // half of the files turn out not to be used by any page
    job.planFiles(100);
    job.say('copying', null, 0);
    job.say('copying', null, 50);
    job.say('adding', 1);
    expect(shares).toEqual([null, 0, 0.125, 0.5, 0.75, 1]);
  });

  it('stops once, at the next moment there is', async () => {
    const onStop = vi.fn();
    const job = new ImportJob('Export.zip', onStop);
    expect(await job.breathe()).toBe(false);
    expect(await job.breathe(true)).toBe(true);
    job.stop();
    job.stop();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(() => job.check()).toThrow();
    await expect(job.breathe(true)).rejects.toThrow();
  });
});
