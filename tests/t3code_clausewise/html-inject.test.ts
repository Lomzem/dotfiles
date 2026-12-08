import { describe, expect, test } from 'bun:test';
import {
  injectOverlay,
  MissingHeadError
} from '../../dot_local/lib/t3code_clausewise/html-inject.ts';
import { INDEX_HTML } from './fixtures.ts';

const count = (text: string, needle: string): number => text.split(needle).length - 1;
const head = (html: string): string => html.slice(0, html.search(/<\/head>/u));

describe('injectOverlay', () => {
  test('adds a stylesheet and a module script inside head once, at URLs that resolve to the frontend root from any route', () => {
    const once = injectOverlay(INDEX_HTML);
    const url = (pattern: RegExp): string =>
      new URL(head(once).match(pattern)![1]!, 'http://app.test/settings/providers/thread').pathname;

    expect(url(/<link rel="stylesheet" href="([^"]*clausewise[^"]*)">/u)).toBe('/clausewise-overlay.css');
    expect(url(/<script type="module" src="([^"]*clausewise[^"]*)"><\/script>/u)).toBe('/clausewise-overlay.js');
    expect(injectOverlay(once)).toBe(once);
  });

  test('adds only the tag that is missing', () => {
    const partial = INDEX_HTML.replace(
      '</head>',
      '<link rel="stylesheet" href="/clausewise-overlay.css">\n  </head>'
    );

    const result = injectOverlay(partial);

    expect(count(result, 'href="/clausewise-overlay.css"')).toBe(1);
    expect(count(result, 'src="/clausewise-overlay.js"')).toBe(1);
  });

  test('keeps the original document around the inserted tags', () => {
    const result = injectOverlay(INDEX_HTML);
    const removed = result
      .replace(/\s*<link rel="stylesheet" href="\/clausewise-overlay.css">/u, '')
      .replace(/\s*<script type="module" src="\/clausewise-overlay.js"><\/script>/u, '');
    expect(removed.replace(/\s+/gu, ' ')).toBe(INDEX_HTML.replace(/\s+/gu, ' '));
  });

  test('rejects a document without </head>', () => {
    expect(() => injectOverlay('<html><body></body></html>')).toThrow(MissingHeadError);
  });
});
