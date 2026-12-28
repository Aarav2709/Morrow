// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readHtml } from './Html';

const shown = (html: string) => renderToStaticMarkup(createElement('div', null, readHtml(html)));

describe('html in a formula', () => {
  it('keeps words and how they look', () => {
    expect(shown('<b>Due</b> <span style="color: red; font-weight: 700">now</span><br>')).toBe(
      '<div><b>Due</b> <span style="color:red;font-weight:700">now</span><br/></div>',
    );
    expect(shown('<progress value="3" max="10"></progress>')).toBe(
      '<div><progress value="3" max="10"></progress></div>',
    );
    expect(shown('<a href="https://example.com">site</a>')).toContain('href="https://example.com"');
  });

  it('leaves out what runs or fetches something', () => {
    expect(shown('<img alt="a" onerror="alert(1)">')).toBe('<div><span></span></div>');
    expect(shown('a<script>alert(1)</script><iframe></iframe>b')).toBe('<div>ab</div>');
    expect(shown('<b onclick="alert(1)" class="modal" id="root">x</b>')).toBe('<div><b>x</b></div>');
    expect(shown('<a href="javascript:alert(1)">x</a>')).toBe('<div><span>x</span></div>');
    expect(shown('<p style="background: url(https://x.y/a.png); position: fixed; color: blue">x</p>')).toBe(
      '<div><p style="color:blue">x</p></div>',
    );
    expect(shown('<form><input value="secret"><blink>words</blink></form>')).toBe(
      '<div><span><span></span><span>words</span></span></div>',
    );
  });
});
