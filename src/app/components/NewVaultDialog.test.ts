// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { pathInside } from './NewVaultDialog';

describe('where a new vault goes', () => {
  it('is written the way the computer writes its folders', () => {
    expect(pathInside('C:\\Users\\me\\Documents', 'Work')).toBe('C:\\Users\\me\\Documents\\Work');
    expect(pathInside('D:\\', 'Work')).toBe('D:\\Work');
    expect(pathInside('/home/me/Documents', 'Work')).toBe('/home/me/Documents/Work');
    expect(pathInside('/', 'Work')).toBe('/Work');
  });
});
