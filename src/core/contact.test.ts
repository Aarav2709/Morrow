import { describe, expect, it } from 'vitest';
import { formulaAs } from './automations';
import { contactHref, contactType, validContact, validEmail, validPhone } from './contact';
import { inferType } from './database';
import { newPageMeta, PROP_TYPES } from './model';
import type { DatabaseDef, PropDef } from './model';
import { inferFrontmatterType } from './properties';
import { databaseHtml } from './site';

const email: PropDef = { id: 'e', name: 'Email', type: 'email', options: [] };
const phone: PropDef = { id: 'p', name: 'Phone', type: 'phone', options: [] };

describe('email and phone properties', () => {
  it('are offered in the type menu after links', () => {
    expect(PROP_TYPES.slice(PROP_TYPES.indexOf('url'), PROP_TYPES.indexOf('url') + 3)).toEqual([
      'url',
      'email',
      'phone',
    ]);
  });

  it('tells an email address from a typo', () => {
    for (const address of [
      'ada@example.com',
      ' a.b+tag@mail.example.co.uk ',
      'éva@exemple.fr',
      'ivan@пример.рф',
      'ivan@example.xn--p1ai',
      'Ada@Example.COM',
    ])
      expect(validEmail(address)).toBe(true);
    for (const typo of [
      'ada',
      'ada@',
      'ada@example',
      'ada@@example.com',
      'ada @example.com',
      'ada@example.c',
    ])
      expect(validEmail(typo)).toBe(false);
    // what would add a subject, a copy or a second line to the mail written from the link
    expect(validEmail('ada@example.com?bcc=eve@example.com')).toBe(false);
    expect(validEmail('ada%0A@example.com')).toBe(false);
  });

  it('takes a phone number however it is written', () => {
    for (const number of ['+44 20 7946 0000', '(555) 123-4567', '555.123.4567', '112'])
      expect(validPhone(number)).toBe(true);
    for (const typo of ['call me', '12', '+1 555 CALL', '5+5', '1'.repeat(21)])
      expect(validPhone(typo)).toBe(false);
  });

  it('counts an empty value as fine and leaves other types alone', () => {
    expect(validContact('email', null)).toBe(true);
    expect(validContact('email', '')).toBe(true);
    expect(validContact('email', 'nope')).toBe(false);
    expect(validContact('phone', 'nope')).toBe(false);
    expect(validContact('text', 'nope')).toBe(true);
  });

  it('opens the mail app with the address and the call app with the number alone', () => {
    expect(contactHref('email', ' ada@example.com ')).toBe('mailto:ada@example.com');
    expect(contactHref('phone', '+44 (20) 7946-0000')).toBe('tel:+442079460000');
    // the 0 written in brackets after a country code is not dialled from abroad
    expect(contactHref('phone', '+44 (0)20 7946 0000')).toBe('tel:+442079460000');
    expect(contactHref('phone', '(020) 7946 0000')).toBe('tel:02079460000');
    expect(contactHref('email', 'ada')).toBeNull();
    expect(contactHref('phone', 'soon')).toBeNull();
    expect(contactHref('url', 'https://example.com')).toBeNull();
    expect(contactHref('email', null)).toBeNull();
  });

  it('picks the type for a column of addresses or numbers, and leaves other numbers alone', () => {
    expect(contactType(['ada@example.com', 'bo@example.org'])).toBe('email');
    expect(contactType(['+44 20 7946 0000', '(555) 123-4567', '555-123-4567'])).toBe('phone');
    expect(contactType(['ada@example.com', 'later'])).toBeNull();
    // versions, addresses of computers, years and short codes are not phone numbers
    expect(contactType(['1.2.3', '192.168.1.1'])).toBeNull();
    expect(contactType(['2024', '1999'])).toBeNull();
    expect(contactType(['12-25-24'])).toBeNull();
    expect(contactType([])).toBeNull();
  });

  it('becomes the type of an imported column and of frontmatter that joins a database', () => {
    expect(inferType(['ada@example.com', '', 'bo@example.org'])).toBe('email');
    expect(inferType(['+44 20 7946 0000', '+1 555 123 4567'])).toBe('phone');
    // plain digits stay numbers
    expect(inferType(['5551234567', '5559876543'])).toBe('number');
    expect(inferFrontmatterType(['ada@example.com', 'bo@example.org'])).toBe('email');
    expect(inferFrontmatterType(['+44 20 7946 0000'])).toBe('phone');
    expect(inferFrontmatterType([5551234567])).toBe('number');
  });

  it('is set by an automation as written', () => {
    expect(formulaAs(email, 'ada@example.com')).toBe('ada@example.com');
    expect(formulaAs(phone, '+1 555 123 4567')).toBe('+1 555 123 4567');
  });

  it('links to the mail and call apps from an exported site', () => {
    const database: DatabaseDef = { properties: [email, phone], views: [] };
    const db = newPageMeta({ id: 'db', parentId: null, title: 'People', kind: 'database', database });
    const ada = newPageMeta({
      id: 'ada',
      parentId: 'db',
      title: 'Ada',
      properties: { e: 'ada@example.com', p: '+44 20 7946 0000' },
    });
    const bo = newPageMeta({
      id: 'bo',
      parentId: 'db',
      title: 'Bo',
      order: 1,
      properties: { e: 'bo at home' },
    });
    const html = databaseHtml({ pages: { db, ada, bo }, docs: {} }, db, {
      href: () => null,
      assetPath: (id: string) => id,
      titleOf: () => null,
      renderMath: undefined,
    });
    expect(html).toContain('<a href="mailto:ada@example.com">ada@example.com</a>');
    expect(html).toContain('<a href="tel:+442079460000">+44 20 7946 0000</a>');
    expect(html).toContain('<td>bo at home</td>');
  });
});
