import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPageToSection,
  addSection,
  getSidebarSections,
  leaveSections,
  placeInSection,
  removeSection,
  restoreSection,
} from './sidebarSections';

const pagesOf = (name: string) => getSidebarSections().find((section) => section.name === name)!.pages;
const idOf = (name: string) => getSidebarSections().find((section) => section.name === name)!.id;

describe('pages dragged between sections and Pages', () => {
  beforeEach(async () => {
    for (const section of getSidebarSections()) await removeSection(section.id);
    await addSection('Work', 'plan');
    await addPageToSection(idOf('Work'), 'notes');
    await addSection('Home', 'garden');
  });

  it('puts a page from another section where it is dropped, in one section only', async () => {
    await placeInSection(idOf('Home'), 'plan', 'garden', 'before');
    expect(pagesOf('Home')).toEqual(['plan', 'garden']);
    expect(pagesOf('Work')).toEqual(['notes']);
    // and one that was in no section
    await placeInSection(idOf('Work'), 'ideas', 'notes', 'after');
    expect(pagesOf('Work')).toEqual(['notes', 'ideas']);
  });

  it('lets a page dragged back to Pages leave its section', async () => {
    await leaveSections('plan');
    expect(pagesOf('Work')).toEqual(['notes']);
    expect(pagesOf('Home')).toEqual(['garden']);
  });
});

describe('a deleted section', () => {
  it('comes back in its place with its pages', async () => {
    for (const section of getSidebarSections()) await removeSection(section.id);
    await addSection('Reading', 'book');
    await addSection('Work');
    await addSection('Home');
    const [reading, work] = getSidebarSections();
    await removeSection(work!.id);
    await removeSection(reading!.id);
    expect(getSidebarSections().map((section) => section.name)).toEqual(['Home']);
    await restoreSection(reading!, 0);
    await restoreSection(work!, 1);
    // asked for twice, it is still there once
    await restoreSection(work!, 1);
    expect(getSidebarSections().map((section) => section.name)).toEqual(['Reading', 'Work', 'Home']);
    expect(pagesOf('Reading')).toEqual(['book']);
  });
});
