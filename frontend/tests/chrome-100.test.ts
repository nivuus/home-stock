/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

/** The wall tablets run Chrome 100: no `inset` shorthand, `:has()`, `dvh`
 *  or `<dialog>` anywhere in the panel's source, inline styles included
 *  (the scanner's viewfinder once used `inset:0`). Comments may name them. */

/** Every source file's text, read by Vite at import time. */
const SOURCES = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const BANNED: Array<[string, RegExp]> = [
  ['inset', /(^|[^-\w])inset\s*:/],
  [':has()', /:has\(/],
  ['dvh', /\d(dvh|svh|lvh)\b/],
  ['<dialog>', /<dialog[\s>]/],
];

describe('the panel’s source on Chrome 100', () => {
  it('reads the whole source', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
  });

  it.each(BANNED)('uses no %s', (_name, pattern) => {
    const offenders = Object.entries(SOURCES)
      .filter(([, text]) => pattern.test(withoutComments(text))).map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
