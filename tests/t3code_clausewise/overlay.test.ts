// The built overlay bundle running against T3 Code-shaped markup in jsdom.
// jsdom has no layout engine, so each page fakes the layout reads the overlay
// makes (probe and column widths, boxes, resize notifications, font loads).

import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  useTempDirs,
  CLAUSEWISE,
  isolated,
  runSync,
  INDEX_HTML,
  UNLAYABLE,
  writeClientAsar,
  writeStubClausewise
} from './fixtures.ts';

const tempDir = useTempDirs();

const { JSDOM } = (await import(join(CLAUSEWISE, 'node_modules/jsdom/lib/api.js'))) as {
  JSDOM: new (html: string, options: Record<string, unknown>) => { window: Window & typeof globalThis };
};

const buildOverlay = (clausewise?: string): { bundle: string; css: string } => {
  const dir = tempDir();
  const asar = join(dir, 'app.asar');
  writeClientAsar(asar, { 'index.html': INDEX_HTML });
  if (clausewise !== undefined) writeStubClausewise(join(dir, clausewise));
  const run = runSync(
    clausewise === undefined ? isolated(dir, asar) : isolated(dir, asar, join(dir, clausewise))
  );
  if (run.code !== 0) throw new Error(run.stderr);
  const read = (name: string) => readFileSync(join(dir, 'out/frontend', name), 'utf8');
  return { bundle: read('clausewise-overlay.js'), css: read('clausewise-overlay.css') };
};

let bundle = '';
let css = '';
/** Built against a stub Clausewise whose layout fails on UNLAYABLE text. */
let stubBundle = '';
beforeAll(() => {
  ({ bundle, css } = buildOverlay());
  stubBundle = buildOverlay('stub-clausewise').bundle;
});

const CHAR_PX = 8;
const INDENT_PX = 20;

type Box = { top?: number; right?: number; bottom?: number; width?: number };

type Page = {
  window: Window & typeof globalThis;
  document: Document;
  /** Whether formatting is on, as the toggle button reports it. */
  enabled(): boolean;
  /** Clicks the floating toggle button. */
  clickToggle(): void;
  /** Sets the column width and notifies every resize observer. */
  setWidth(width: number): void;
  /** Sets the column width, then turns formatting off and on, which lays every message out again at once. */
  relayout(width: number): void;
  /** Notifies the resize observers of `targets`, or of every observed element. */
  resize(...targets: Element[]): void;
  /** Sets the box `getBoundingClientRect` reports for `el`. */
  setBox(el: Element, box: Box): void;
  /** Sets the glyph width, as a font change would; the indent scales with it. */
  setCharPx(px: number): void;
  /** Fires the font-set `loadingdone` event. */
  loadFonts(): void;
  settle(ms?: number): Promise<void>;
};

const assistant = (inner: string, streaming = false): string =>
  `<div data-timeline-row-kind="message" data-message-role="assistant">
     <div class="chat-markdown w-full"${streaming ? ' data-streaming=""' : ''}>${inner}</div>
   </div>`;
const user = (inner: string): string =>
  `<div data-timeline-row-kind="message" data-message-role="user">
     <div class="chat-markdown">${inner}</div>
   </div>`;

type Options = {
  readonly storage?: Record<string, string>;
  /** Scales every client rect, as a CSS zoom on the page does. */
  readonly zoom?: number;
  readonly bundle?: string;
  readonly extraCss?: string;
};

const open = async (body: string, options: Options = {}): Promise<Page> => {
  const { storage = {}, zoom = 1, extraCss = '' } = options;
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${css}\n${extraCss}</style></head><body>${body}</body></html>`,
    {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'http://app.test/'
    }
  );
  const { window } = dom;
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  let width = 640;
  let charPx = CHAR_PX;
  const boxes = new Map<Element, Box>();
  const observers: { callback: ResizeObserverCallback; targets: Set<Element> }[] = [];
  const px = (value: string): number => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const isProbe = (el: HTMLElement): boolean =>
    el.classList.contains('cw-probe-sample') || el.classList.contains('cw-probe-indent');
  const ancestorInsets = (el: HTMLElement): { left: number; right: number } => {
    let left = 0;
    let right = 0;
    for (let up = el.parentElement; up && up !== window.document.body; up = up.parentElement) {
      const style = window.getComputedStyle(up);
      left += px(style.paddingLeft) + px(style.borderLeftWidth);
      right += px(style.paddingRight) + px(style.borderRightWidth);
    }
    return { left, right };
  };
  const boxWidth = (el: HTMLElement): number => {
    // Chromium 131+ hides closed <details> via ::details-content { content-visibility: hidden },
    // keeping non-zero clientWidth on non-summary descendants.
    if (el.closest('[hidden]')) return 0;
    if (!el.closest('.chat-markdown')) return width;
    const { left, right } = ancestorInsets(el);
    return Math.max(0, width - left - right);
  };
  // Layout widths: a [hidden] element has none.
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      const outer = boxWidth(this);
      if (outer === 0 || !this.closest('.chat-markdown')) return outer;
      const style = window.getComputedStyle(this);
      return Math.max(0, outer - px(style.borderLeftWidth) - px(style.borderRightWidth));
    }
  });
  const probeWidth = (el: HTMLElement): number =>
    el.classList.contains('cw-probe-sample')
      ? (el.textContent ?? '').length * charPx
      : el.classList.contains('cw-probe-indent')
        ? (INDENT_PX * charPx) / CHAR_PX
        : 0;
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return isProbe(this) ? probeWidth(this) : boxWidth(this);
    }
  });
  window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const explicit = boxes.get(this);
    if (explicit || !this.closest('.chat-markdown') || isProbe(this)) {
      const { top = 0, right = 0, bottom = 0, width: w = probeWidth(this) } = explicit ?? {};
      const [t, r, b, x] = [top, right, bottom, w].map((value) => value * zoom) as [
        number,
        number,
        number,
        number
      ];
      return { x: r - x, y: t, top: t, left: r - x, right: r, bottom: b, width: x, height: b - t, toJSON() {} } as DOMRect;
    }
    const { left, right } = ancestorInsets(this);
    const w = boxWidth(this);
    const l = left * zoom;
    const r = (w > 0 ? Math.max(left, width - right) : left) * zoom;
    const scaledW = w * zoom;
    return { x: l, y: 0, top: 0, left: l, right: r, bottom: 0, width: scaledW, height: 0, toJSON() {} } as DOMRect;
  };
  const fonts = Object.assign(new window.EventTarget(), { ready: Promise.resolve() });
  Object.defineProperty(window.document, 'fonts', { configurable: true, value: fonts });
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    entry: { callback: ResizeObserverCallback; targets: Set<Element> };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, targets: new Set() };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.add(target);
    }
    unobserve(target: Element) {
      this.entry.targets.delete(target);
    }
    disconnect() {
      this.entry.targets.clear();
    }
  };
  window.eval(options.bundle ?? bundle);
  // Mutations are reconciled on the next animation frame.
  const settle = (ms = 0) =>
    new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => window.setTimeout(resolve, ms))
    );
  await settle();
  const button = window.document.querySelector<HTMLButtonElement>('button.cw-toggle')!;
  const resize = (...only: Element[]): void => {
    for (const { callback, targets } of observers) {
      const hit = [...targets].filter((target) => only.length === 0 || only.includes(target));
      if (hit.length > 0)
        callback(
          hit.map((target) => ({ target }) as ResizeObserverEntry),
          {} as ResizeObserver
        );
    }
  };
  return {
    window,
    document: window.document,
    enabled: () => button.getAttribute('aria-pressed') === 'true',
    clickToggle: () => button.click(),
    relayout(next) {
      width = next;
      button.click();
      button.click();
    },
    setWidth(next) {
      width = next;
      resize();
    },
    resize,
    setBox: (el, box) => boxes.set(el, box),
    setCharPx(px) {
      charPx = px;
    },
    loadFonts: () => fonts.dispatchEvent(new window.Event('loadingdone')),
    settle
  };
};

const squash = (text: string | null | undefined): string => (text ?? '').replace(/\s+/gu, ' ').trim();
const mirrorOf = (el: Element): HTMLElement | null => {
  const next = el.nextElementSibling;
  return next?.matches('[data-cw-mirror="1"]') ? (next as HTMLElement) : null;
};
const rows = (el: Element | null): HTMLElement[] => [...(el?.querySelectorAll<HTMLElement>('.cw-line') ?? [])];

const PROSE =
  'It was the best of times, it was the worst of times; and we had everything before us, though Holmes said nothing about the letter that NASA sent in 1895.';

describe('formatting', () => {
  test('an assistant paragraph becomes depth-indented rows with cues, and its source is hidden', async () => {
    const page = await open(assistant(`<p id="para">${PROSE}</p>`));
    const p = page.document.getElementById('para')!;
    const mirror = mirrorOf(p);

    expect(p.getAttribute('data-cw-source')).toBe('1');
    expect(mirror).not.toBeNull();
    const lines = rows(mirror);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(['0', '1', '2', '3']).toContain(line.getAttribute('data-depth')!);
    expect(lines.some((line) => line.getAttribute('data-depth') !== '0')).toBe(true);
    expect(squash(mirror!.textContent)).toBe(squash(PROSE));
    const cue = (word: string) =>
      [...mirror!.querySelectorAll('[data-cue]')].find((el) => el.textContent === word)?.getAttribute('data-cue');
    expect(cue('Holmes')).toBe('name');
    expect(cue('NASA')).toBe('acronym');
    expect(cue('1895')).toBe('number');
    expect(page.window.getComputedStyle(p).display).toBe('none');
  });

  test('every paragraph of the Clausewise chapter corpus is formatted with its text conserved', async () => {
    const chapter = readFileSync(
      join(CLAUSEWISE, 'src/lib/layout/corpus/chapter-scandal-in-bohemia.txt'),
      'utf8'
    );
    const escape = (word: string) => word.replace(/&/gu, '&amp;').replace(/</gu, '&lt;');
    const paragraphs = chapter
      .split(/\n\s*\n/u)
      .map((para) => para.trim().split(/\s+/u))
      .filter((words) => words[0] !== '')
      .map((words) =>
        words
          .map((word, i) =>
            i % 11 === 5 ? `<code>${escape(word)}</code>` : i % 7 === 3 ? `<strong>${escape(word)}</strong>` : escape(word)
          )
          .join(' ')
      );
    const page = await open(assistant(paragraphs.map((html) => `<p>${html}</p>`).join('')));
    const sources = [...page.document.querySelectorAll('.chat-markdown > p:not(.cw-rows)')];

    expect(sources.length).toBe(paragraphs.length);
    for (const p of sources) {
      const mirror = mirrorOf(p);
      expect(rows(mirror).length).toBeGreaterThan(0);
      expect(squash(mirror!.textContent)).toBe(squash(p.textContent));
    }
  });

  test('user messages are never touched', async () => {
    const page = await open(user(`<p id="mine">${PROSE}</p>`));
    const p = page.document.getElementById('mine')!;
    expect(p.hasAttribute('data-cw-source')).toBe(false);
    expect(page.document.querySelector('[data-cw-mirror]')).toBeNull();
  });

  test('tables, code blocks, headings, and alert labels stay as they are', async () => {
    const page = await open(
      assistant(`
        <h2 id="heading">A heading that is long enough to wrap if it were prose at all</h2>
        <div class="chat-markdown-table-container"><table><tbody><tr><td><p id="cell">${PROSE}</p></td></tr></tbody></table></div>
        <div class="chat-markdown-codeblock"><pre id="code"><code>const x = 1;</code></pre></div>
        <div role="note" data-markdown-alert="note">
          <p id="label" data-markdown-alert-label="">Note</p>
          <p id="alert-body">${PROSE}</p>
        </div>`)
    );
    const { document } = page;
    for (const id of ['heading', 'cell', 'code', 'label']) {
      const el = document.getElementById(id)!;
      expect(el.hasAttribute('data-cw-source')).toBe(false);
      expect(mirrorOf(el)).toBeNull();
    }
    expect(document.getElementById('code')!.outerHTML).toBe('<pre id="code"><code>const x = 1;</code></pre>');
    expect(rows(mirrorOf(document.getElementById('alert-body')!)).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-cw-mirror]').length).toBe(1);
  });

  test('lists keep their nesting and numbering with every item in rows; nested code stays intact', async () => {
    const page = await open(
      assistant(`
        <ol id="list" start="3">
          <li>Tight item that says ${PROSE}
            <ul><li>Nested bullet about Holmes and the letter.</li></ul>
          </li>
          <li><p>Loose item paragraph that continues for a while, though it ends.</p>
            <pre id="nested-code"><code>bun test</code></pre>
          </li>
        </ol>`)
    );
    const list = page.document.getElementById('list')!;
    const mirror = mirrorOf(list)!;

    expect(list.getAttribute('data-cw-source')).toBe('1');
    const mirrored = mirror.querySelector(':scope > ol')!;
    expect(mirrored.getAttribute('start')).toBe('3');
    const items = mirrored.querySelectorAll(':scope > li');
    expect(items.length).toBe(2);
    expect(rows(items[0]!.querySelector(':scope > .cw-rows')).length).toBeGreaterThan(1);
    expect(squash(items[0]!.querySelector(':scope > ul > li .cw-line')?.parentElement?.textContent)).toBe(
      'Nested bullet about Holmes and the letter.'
    );
    expect(rows(items[1]!.querySelector(':scope > p')).length).toBeGreaterThan(0);
    expect(items[1]!.querySelector('pre')?.textContent).toBe('bun test');
    expect(page.document.getElementById('nested-code')!.parentElement!.localName).toBe('li');
  });

  test('a blockquote keeps its quote element and formats the prose and lists inside', async () => {
    const page = await open(
      assistant(`<blockquote id="quote" class="border-s-2"><p>${PROSE}</p><ul><li>Quoted bullet text.</li></ul></blockquote>`)
    );
    const mirror = mirrorOf(page.document.getElementById('quote')!)!;
    const quote = mirror.querySelector(':scope > blockquote')!;
    expect(quote.className).toContain('border-s-2');
    expect(rows(quote.querySelector(':scope > p')).length).toBeGreaterThan(1);
    expect(squash(quote.querySelector('ul li')?.textContent)).toBe('Quoted bullet text.');
  });

  test('a streaming message waits until streaming ends', async () => {
    const page = await open(assistant(`<p id="live">${PROSE}</p>`, true));
    const root = page.document.querySelector('.chat-markdown')!;
    expect(page.document.querySelector('[data-cw-mirror]')).toBeNull();

    root.removeAttribute('data-streaming');
    await page.settle();

    expect(rows(mirrorOf(page.document.getElementById('live')!)).length).toBeGreaterThan(1);
  });

  test('inline strong, em and code survive, code stays whole and uncolored', async () => {
    const page = await open(
      assistant(
        `<p id="rich">The <strong>bold claim</strong> and an <em>emphatic aside</em> sit beside <code>layoutParagraph(text, options)</code>, though Holmes never ran it.</p>`
      )
    );
    const mirror = mirrorOf(page.document.getElementById('rich')!)!;
    expect(squash([...mirror.querySelectorAll('strong')].map((el) => el.textContent).join(' '))).toBe('bold claim');
    expect(squash([...mirror.querySelectorAll('em')].map((el) => el.textContent).join(' '))).toBe('emphatic aside');
    const codes = mirror.querySelectorAll('code');
    expect(codes.length).toBe(1);
    expect(codes[0]!.textContent).toBe('layoutParagraph(text, options)');
    expect(codes[0]!.querySelector('[data-cue]')).toBeNull();
  });

  // Collapses breaking whitespace only: a no-break space is content.
  const collapse = (text: string | null): string => (text ?? '').replace(/[ \t\n]+/gu, ' ').replace(/^ | $/gu, '');
  const NB = '\u00A0';
  test.each([
    ['inside', `The trail is 10${NB}km long, though Holmes walked it${NB}twice before the letter came.`],
    ['leading', `${NB}${NB}Indented by hand, though Holmes walked it twice before the letter came.`],
    ['trailing', `Held open at the end, though Holmes walked it twice before the letter came.${NB}`]
  ])('a no-break space %s the prose stays in the rows at every width', async (_, text) => {
    const page = await open(assistant(`<p id="nb">${text}</p>`));
    const p = page.document.getElementById('nb')!;
    for (let width = 96; width <= 400; width += 8) {
      page.relayout(width);
      const mirror = mirrorOf(p)!;
      expect(rows(mirror).length).toBeGreaterThan(0);
      expect(collapse(mirror.textContent)).toBe(text);
    }
  });

  test('a paragraph of only no-break spaces stays raw', async () => {
    const page = await open(assistant(`<p id="blank">${NB}${NB}</p><p id="plain">${PROSE}</p>`));
    const blank = page.document.getElementById('blank')!;
    expect(blank.hasAttribute('data-cw-source')).toBe(false);
    expect(mirrorOf(blank)).toBeNull();
    expect(rows(mirrorOf(page.document.getElementById('plain')!)).length).toBeGreaterThan(1);
  });

  test('footnote references and the footnote section stay raw', async () => {
    const page = await open(
      assistant(`
        <p id="ref">${PROSE}<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref="" aria-describedby="footnote-label">1</a></sup></p>
        <p id="plain">${PROSE}</p>
        <section data-footnotes="" class="footnotes">
          <h2 class="sr-only" id="footnote-label">Footnotes</h2>
          <ol id="notes"><li id="user-content-fn-1"><p>${PROSE} <a href="#user-content-fnref-1" data-footnote-backref="" aria-label="Back to reference 1">↩</a></p></li></ol>
        </section>`)
    );
    const { document } = page;
    for (const id of ['ref', 'notes']) {
      const el = document.getElementById(id)!;
      expect(el.hasAttribute('data-cw-source')).toBe(false);
      expect(mirrorOf(el)).toBeNull();
    }
    expect(document.querySelector('section [data-cw-mirror]')).toBeNull();
    expect(rows(mirrorOf(document.getElementById('plain')!)).length).toBeGreaterThan(1);
  });

  test('a task list stays raw, so copying it keeps each checkbox', async () => {
    const page = await open(
      assistant(`
        <ul id="tight" class="contains-task-list">
          <li class="task-list-item"><input type="checkbox" checked disabled> Done task, though it took a while.</li>
          <li class="task-list-item"><input type="checkbox" disabled> Next task, if Holmes agrees.</li>
        </ul>
        <ul id="loose" class="contains-task-list">
          <li class="task-list-item"><p><input type="checkbox" disabled> Loose task that runs on, though short.</p></li>
        </ul>
        <p id="plain">${PROSE}</p>`)
    );
    const { document } = page;
    for (const id of ['tight', 'loose']) {
      const list = document.getElementById(id)!;
      expect(list.hasAttribute('data-cw-source')).toBe(false);
      expect(mirrorOf(list)).toBeNull();
    }
    expect(rows(mirrorOf(document.getElementById('plain')!)).length).toBeGreaterThan(1);
  });
});

describe('interactive elements', () => {
  const MARKUP = assistant(
    `<p id="links">Read <a id="link" href="https://example.com/docs" target="_blank">the docs</a> and open <span class="chip"><button id="chip" type="button">layout.ts</button></span> before Holmes replies.</p>`
  );

  test('a click on a proxied link reaches the original once, with no duplicate', async () => {
    const page = await open(MARKUP);
    const { document } = page;
    const original = document.getElementById('link')!;
    const seen: { target: EventTarget | null; x: number }[] = [];
    original.addEventListener('click', (event) => {
      seen.push({ target: event.target, x: (event as MouseEvent).clientX });
      event.preventDefault();
    });
    const delegated: EventTarget[] = [];
    document.querySelector('.chat-markdown')!.addEventListener('click', (event) => delegated.push(event.target!));
    const proxy = mirrorOf(document.getElementById('links')!)!.querySelector('a')!;

    const proceeded = proxy.dispatchEvent(
      new page.window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 42 })
    );

    expect(proxy.getAttribute('href')).toBe('https://example.com/docs');
    expect(proceeded).toBe(false);
    expect(seen).toEqual([{ target: original, x: 42 }]);
    expect(delegated).toEqual([original]);
  });

  test('auxclick and contextmenu reach the original chip with their pointer data', async () => {
    const page = await open(MARKUP);
    const original = page.document.getElementById('chip')!;
    const seen: string[] = [];
    for (const type of ['auxclick', 'contextmenu'])
      original.addEventListener(type, (event) => {
        const mouse = event as MouseEvent;
        seen.push(`${type}:${mouse.button}:${mouse.clientX},${mouse.clientY}`);
      });
    const proxy = mirrorOf(page.document.getElementById('links')!)!.querySelector('button')!;

    proxy.dispatchEvent(new page.window.MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1, clientX: 5, clientY: 6 }));
    proxy.dispatchEvent(new page.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 7, clientY: 8 }));

    expect(seen).toEqual(['auxclick:1:5,6', 'contextmenu:2:7,8']);
  });

  // The proxy keeps a key's native default only when the forwarded events do
  // not reproduce it: Space on a link scrolls the page.
  test.each([
    ['chip', 'button', 'Enter', ['keydown:Enter', 'click'], false],
    ['chip', 'button', ' ', ['keydown: ', 'click'], false],
    ['link', 'a', 'Enter', ['keydown:Enter', 'click'], false],
    ['link', 'a', ' ', ['keydown: '], true],
    ['chip', 'button', 'a', [], true]
  ])('on the %s proxy (%s), key %j reaches the original as %j; native default kept: %p', async (id, tag, key, expected, kept) => {
    const page = await open(MARKUP);
    const original = page.document.getElementById(id)!;
    const seen: string[] = [];
    original.addEventListener('keydown', (event) => seen.push(`keydown:${(event as KeyboardEvent).key}`));
    original.addEventListener('click', (event) => {
      seen.push('click');
      event.preventDefault();
    });
    const proxy = mirrorOf(page.document.getElementById('links')!)!.querySelector(tag)!;

    const proceeded = proxy.dispatchEvent(new page.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    expect(seen).toEqual(expected);
    expect(proceeded).toBe(kept);
  });
});

describe('lifecycle', () => {
  test('removing the source block removes its mirror', async () => {
    const page = await open(assistant(`<p id="gone">${PROSE}</p><p id="kept">Another paragraph stays here.</p>`));
    page.document.getElementById('gone')!.remove();
    await page.settle();
    const mirrors = page.document.querySelectorAll('[data-cw-mirror]');
    expect(mirrors.length).toBe(1);
    expect(mirrors[0]!.previousElementSibling?.id).toBe('kept');
  });

  test('changed source text is laid out again', async () => {
    const page = await open(assistant(`<p id="edit">First version of the text.</p>`));
    const p = page.document.getElementById('edit')!;
    p.firstChild!.nodeValue = 'Second version, though Holmes rewrote it.';
    await page.settle();
    expect(squash(mirrorOf(p)?.textContent)).toBe('Second version, though Holmes rewrote it.');
    expect(page.document.querySelectorAll('[data-cw-mirror]').length).toBe(1);
  });

  test('a message added later is formatted', async () => {
    const page = await open('<div id="timeline"></div>');
    page.document.getElementById('timeline')!.insertAdjacentHTML('beforeend', assistant(`<p id="late">${PROSE}</p>`));
    await page.settle();
    expect(rows(mirrorOf(page.document.getElementById('late')!)).length).toBeGreaterThan(1);
  });

  test('a narrower column produces more rows', async () => {
    const page = await open(assistant(`<p id="wide">${PROSE}</p>`));
    const p = page.document.getElementById('wide')!;
    const before = rows(mirrorOf(p)).length;

    page.setWidth(260);
    await page.settle(200);

    expect(rows(mirrorOf(p)).length).toBeGreaterThan(before);
  });

  test('a larger font at the same width produces more rows', async () => {
    const page = await open(assistant(`<p id="font">${PROSE}</p>`));
    const p = page.document.getElementById('font')!;
    const before = rows(mirrorOf(p)).length;

    page.document.querySelector<HTMLElement>('.chat-markdown')!.style.fontSize = '32px';
    page.setCharPx(CHAR_PX * 2);
    page.setWidth(640);
    await page.settle(200);

    expect(rows(mirrorOf(p)).length).toBeGreaterThan(before);
  });

  test('a font load lays messages out again only when it changes the glyph widths', async () => {
    const page = await open(assistant(`<p id="fonts">${PROSE}</p>`));
    const p = page.document.getElementById('fonts')!;
    const mirror = mirrorOf(p);
    const before = rows(mirror).length;

    page.loadFonts();
    await page.settle();
    expect(mirrorOf(p)).toBe(mirror);

    page.setCharPx(CHAR_PX * 2);
    page.loadFonts();
    await page.settle();
    expect(rows(mirrorOf(p)).length).toBeGreaterThan(before);
  });

  test('a page zoom leaves the rows as they are', async () => {
    const shown = async (zoom: number) => {
      const page = await open(assistant(`<p id="zoom">${PROSE}</p>`), { zoom });
      return rows(mirrorOf(page.document.getElementById('zoom')!)).map((row) => row.textContent);
    };
    expect(await shown(1.5)).toEqual(await shown(1));
  });

  test('messages that change in the same frame are all formatted', async () => {
    const page = await open(`<div id="timeline">${assistant('<p id="first">First version of the text.</p>')}</div>`);
    const { document } = page;
    document.getElementById('first')!.firstChild!.nodeValue = 'Second version, though Holmes rewrote it.';
    document
      .getElementById('timeline')!
      .insertAdjacentHTML(
        'beforeend',
        assistant(`<p id="second">${PROSE}</p>`) + assistant('<p id="third">Another message, if short, from Holmes.</p>')
      );
    await page.settle();

    for (const id of ['first', 'second', 'third']) {
      const p = document.getElementById(id)!;
      expect(rows(mirrorOf(p)).length).toBeGreaterThan(0);
      expect(squash(mirrorOf(p)!.textContent)).toBe(squash(p.textContent));
    }
    expect(document.querySelectorAll('[data-cw-mirror]').length).toBe(3);
    expect(document.querySelector('.cw-probe')).toBeNull();
  });

  test('a block whose layout fails stays raw and is tried again only when it changes', async () => {
    const page = await open(
      assistant(`<p id="bad">${UNLAYABLE} prose that the layout rejects.</p><p id="other">Another paragraph stays here.</p>`),
      { bundle: stubBundle }
    );
    const { document, window } = page;
    const bad = document.getElementById('bad')!;
    const mounted: Node[] = [];
    new window.MutationObserver((records) => {
      for (const record of records) if (record.previousSibling === bad) mounted.push(...record.addedNodes);
    }).observe(document.body, { subtree: true, childList: true });
    expect(bad.hasAttribute('data-cw-source')).toBe(false);
    expect(mirrorOf(bad)).toBeNull();
    expect(rows(mirrorOf(document.getElementById('other')!)).length).toBe(1);

    document.getElementById('other')!.firstChild!.nodeValue = 'Another paragraph, though edited.';
    await page.settle();
    expect(mounted).toEqual([]);

    bad.firstChild!.nodeValue = 'Prose that the layout accepts now.';
    await page.settle();
    expect(squash(mirrorOf(bad)?.textContent)).toBe('Prose that the layout accepts now.');
  });

  test('a block in a closed details formats when the details opens, with no text change', async () => {
    const page = await open(assistant(`<details id="more"><summary>More</summary><p id="inside">${PROSE}</p></details>`));
    const inside = page.document.getElementById('inside')!;
    expect(inside.clientWidth).toBeGreaterThan(0);
    expect(mirrorOf(inside)).toBeNull();
    expect(inside.hasAttribute('data-cw-source')).toBe(false);

    page.document.getElementById('more')!.setAttribute('open', '');
    await page.settle();

    expect(rows(mirrorOf(inside)).length).toBeGreaterThan(1);
  });

  test('a source moved into a user message is shown again, unformatted', async () => {
    const page = await open(assistant(`<p id="moved">${PROSE}</p>`) + user('<p>Mine.</p>'));
    const { document, window } = page;
    const moved = document.getElementById('moved')!;
    expect(mirrorOf(moved)).not.toBeNull();

    document.querySelector('[data-message-role="user"] .chat-markdown')!.append(moved);
    await page.settle();

    expect(document.querySelector('[data-cw-mirror]')).toBeNull();
    expect(['data-cw-source', 'aria-hidden', 'data-thread-find-ignore'].map((name) => moved.getAttribute(name))).toEqual([null, null, null]);
    expect(window.getComputedStyle(moved).display).not.toBe('none');
  });
});

describe('toggle', () => {
  const press = (page: Page) =>
    page.document.dispatchEvent(
      new page.window.KeyboardEvent('keydown', { key: 'Ç', code: 'KeyC', altKey: true, shiftKey: true, bubbles: true, cancelable: true })
    );

  test('Alt+Shift+C and the button switch between Clausewise rows and the raw Markdown and remember it', async () => {
    const page = await open(assistant(`<p id="t">${PROSE}</p>`));
    const { document, window } = page;
    const p = document.getElementById('t')!;
    expect(page.enabled()).toBe(true);

    press(page);
    expect(page.enabled()).toBe(false);
    expect(window.getComputedStyle(p).display).not.toBe('none');
    expect(window.localStorage.getItem('t3code:clausewise:enabled')).toBe('false');

    page.clickToggle();
    expect(page.enabled()).toBe(true);
    expect(window.getComputedStyle(p).display).toBe('none');
    expect(rows(mirrorOf(p)).length).toBeGreaterThan(1);
    expect(window.localStorage.getItem('t3code:clausewise:enabled')).toBe('true');
  });

  test('Alt+Shift+C while an input method composes text leaves formatting alone', async () => {
    const page = await open(assistant(`<p>${PROSE}</p>`));
    page.document.dispatchEvent(
      new page.window.KeyboardEvent('keydown', { key: 'Ç', code: 'KeyC', altKey: true, shiftKey: true, isComposing: true, bubbles: true, cancelable: true })
    );
    expect(page.enabled()).toBe(true);
  });

  test('a stored "false" starts disabled and enabling formats what arrived meanwhile', async () => {
    const page = await open(assistant(`<p id="s">${PROSE}</p>`), { storage: { 't3code:clausewise:enabled': 'false' } });
    const p = page.document.getElementById('s')!;
    expect(page.enabled()).toBe(false);

    press(page);
    await page.settle();

    expect(rows(mirrorOf(p)).length).toBeGreaterThan(1);
  });

  test('the button sits under the chat header, follows it, and hides without a visible chat column', async () => {
    const page = await open(
      `<div id="column" data-chat-column data-chat-column-maximized-away="false">
         <header id="header" data-chat-header></header>
         ${assistant(`<p>${PROSE}</p>`)}
       </div>`
    );
    const { document, window } = page;
    const button = document.querySelector<HTMLButtonElement>('button.cw-toggle')!;
    const column = document.getElementById('column')!;
    const place = () =>
      window.getComputedStyle(button).display === 'none'
        ? 'hidden'
        : `${button.style.getPropertyValue('--cw-toggle-top')} ${button.style.getPropertyValue('--cw-toggle-right')}`;
    // The fake viewport (html.clientWidth) is 640 px wide.
    expect(place()).toBe('hidden');

    page.setBox(column, { top: 0, right: 600, bottom: 900, width: 560 });
    page.setBox(document.getElementById('header')!, { top: 0, right: 600, bottom: 40, width: 560 });
    page.resize(column);
    expect(place()).toBe('48px 56px');

    page.setBox(document.getElementById('header')!, { top: 0, right: 600, bottom: 90, width: 560 });
    page.resize(document.getElementById('header')!);
    expect(place()).toBe('98px 56px');

    const next = document.createElement('header');
    next.setAttribute('data-chat-header', '');
    page.setBox(next, { top: 0, right: 600, bottom: 60, width: 560 });
    document.getElementById('header')!.replaceWith(next);
    await page.settle();
    expect(place()).toBe('68px 56px');

    page.setBox(next, { top: 120, right: 600, bottom: 120, width: 560 });
    page.resize(next);
    expect(place()).toBe('8px 56px');

    column.setAttribute('data-chat-column-maximized-away', 'true');
    await page.settle();
    expect(place()).toBe('hidden');

    column.setAttribute('data-chat-column-maximized-away', 'false');
    await page.settle();
    expect(place()).toBe('8px 56px');

    column.remove();
    await page.settle();
    expect(place()).toBe('hidden');
  });
});

// T3 Code's copy, citation, thread find and read-aloud walkers skip hidden
// subtrees and end a segment at each block element; this reads text the same way.
const BLOCK_TAGS = new Set(['p', 'li', 'ul', 'ol', 'blockquote', 'div', 'pre', 'table', 'tr', 'td']);
const walkerText = (root: Element, skip: string): string => {
  let text = '';
  const visit = (node: Node): void => {
    if (node.nodeType === node.TEXT_NODE) {
      text += node.nodeValue ?? '';
      return;
    }
    if (node.nodeType !== node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.matches(skip)) return;
    const block = BLOCK_TAGS.has(el.localName);
    if (block) text += '\n';
    for (const child of el.childNodes) visit(child);
    if (block) text += '\n';
  };
  visit(root);
  return text.split('\n').map(squash).filter(Boolean).join('\n');
};

describe('reading the formatted message', () => {
  const ITEMS = ['First item, though it is short.', 'Second item and a few more words.'];
  const QUOTE = 'Quoted line, if any at all, from Holmes.';
  const MESSAGE = assistant(
    `<p>${PROSE}</p><ul><li>${ITEMS[0]}</li><li>${ITEMS[1]}</li></ul><blockquote><p>${QUOTE}</p></blockquote>`
  );

  test.each([
    ['copy and citations', '[aria-hidden="true"], svg'],
    ['thread find and read-aloud', '[data-thread-find-ignore], svg']
  ])('%s see every block once, with a space at every row break and no line numbers in text', async (_, skip) => {
    const page = await open(MESSAGE);
    page.relayout(200);
    const root = page.document.querySelector('.chat-markdown')!;
    const lines = rows(root);

    expect(lines.length).toBeGreaterThan(6);
    expect(lines.map((line) => line.getAttribute('data-line'))).toEqual(
      lines.map((_, index) => String(index + 1))
    );
    expect(walkerText(root, skip)).toBe([PROSE, ...ITEMS, QUOTE].join('\n'));
  });

  test('turning formatting off removes every mirror and restores the source attributes', async () => {
    const page = await open(
      assistant(`<p id="a" aria-hidden="false">${PROSE}</p><p id="b" data-thread-find-ignore="kept">Other prose, though short.</p>`)
    );
    const { document } = page;
    const [a, b] = [document.getElementById('a')!, document.getElementById('b')!];
    const attrs = (el: Element) =>
      ['data-cw-source', 'aria-hidden', 'data-thread-find-ignore'].map((name) => el.getAttribute(name));
    expect([attrs(a), attrs(b)]).toEqual([
      ['1', 'true', 'true'],
      ['1', 'true', 'true']
    ]);

    page.clickToggle();

    expect(document.querySelector('[data-cw-mirror]')).toBeNull();
    expect([attrs(a), attrs(b)]).toEqual([
      [null, 'false', null],
      [null, null, 'kept']
    ]);

    page.clickToggle();

    expect(document.querySelectorAll('[data-cw-mirror]').length).toBe(2);
  });

});

describe('atoms', () => {
  const WIDTHS = [120, 200, 320, 640];

  test('code and links stay whole and their keywords and punctuation never split a clause', async () => {
    const code = 'if (ready) { go(); } else, though; stop';
    const link = 'the guide, if any; though';
    const page = await open(
      assistant(`<p id="atoms">Then run <code>${code}</code> and read <a href="https://example.com">${link}</a>.</p>`)
    );
    const p = page.document.getElementById('atoms')!;
    for (const width of WIDTHS) {
      page.relayout(width);
      const mirror = mirrorOf(p)!;
      expect([...mirror.querySelectorAll('code')].map((el) => el.textContent)).toEqual([code]);
      expect([...mirror.querySelectorAll('a')].map((el) => el.textContent)).toEqual([link]);
      expect(rows(mirror).filter((row) => /^[\p{P}\s]*$/u.test(row.textContent ?? ''))).toEqual([]);
      expect(squash(mirror.textContent)).toBe(squash(p.textContent));
    }
  });

  // Media and controls render as a bracketed label so spacing is visible.
  const rendered = (el: Element): string => {
    const copy = el.cloneNode(true) as Element;
    for (const math of copy.querySelectorAll('[data-markdown-math]')) math.replaceWith('[math]');
    for (const img of copy.querySelectorAll('img')) img.replaceWith(`[${img.getAttribute('alt')}]`);
    for (const box of copy.querySelectorAll('input[type="checkbox"]')) box.replaceWith('[ ]');
    return squash(copy.textContent);
  };
  const MATH =
    '<span data-markdown-math="inline" data-markdown-copy="x^2"><svg><title>A long MathJax title that is never prose at all</title><text>x</text></svg></span>';

  const LEAD = 'one two three four five six';
  test.each([
    ['leading', '<img alt="A"> hello world', '[A] hello world', '[A]'],
    ['before a word', `${LEAD} foo <img alt="A">bar baz`, `${LEAD} foo [A]bar baz`, '[A]bar'],
    ['after a word', `${LEAD} foo<img alt="A"> bar baz`, `${LEAD} foo[A] bar baz`, 'foo[A]'],
    ['trailing', `${LEAD} done <input type="checkbox">`, `${LEAD} done [ ]`, '[ ]'],
    ['math', `see ${MATH} here`, 'see [math] here', 'see [math] here']
  ])('a %s bare atom keeps its spacing, and the row of what it touches, at every width', async (_, html, text, together) => {
    const page = await open(assistant(`<p id="bare">${html}</p>`));
    const p = page.document.getElementById('bare')!;
    for (let width = 122; width <= 400; width += 8) {
      page.relayout(width);
      const mirror = mirrorOf(p)!;
      expect(rendered(mirror)).toBe(text);
      expect(rows(mirror).some((row) => rendered(row).includes(together))).toBe(true);
    }
  });
});

describe('interactive state', () => {
  test('a proxied checkbox shows the live state of the original, also after a click', async () => {
    const page = await open(
      assistant(`<p>Ship the release <input type="checkbox" id="cb"> once tests pass, though not before.</p>`)
    );
    const original = page.document.getElementById('cb') as HTMLInputElement;
    const proxy = () => page.document.querySelector<HTMLInputElement>('[data-cw-mirror] input')!;
    original.indeterminate = true;
    page.relayout(640);
    expect(proxy().indeterminate).toBe(true);
    original.indeterminate = false;
    page.relayout(640);

    proxy().dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await page.settle();

    expect(original.checked).toBe(true);
    expect(proxy().checked).toBe(true);
  });

  test('a block with a popover trigger stays raw so the popover can anchor to it', async () => {
    const page = await open(
      assistant(`<p id="menu">Pick <button aria-haspopup="menu">a model</button> first, though later.</p><p id="plain">${PROSE}</p>`)
    );
    const menu = page.document.getElementById('menu')!;
    expect(menu.hasAttribute('data-cw-source')).toBe(false);
    expect(mirrorOf(menu)).toBeNull();
    expect(rows(mirrorOf(page.document.getElementById('plain')!)).length).toBeGreaterThan(1);
  });

  test.each([
    ['contextmenu', 2],
    ['auxclick', 1]
  ])('a %s on a proxied link keeps its native default unless the original cancels it', async (type, button) => {
    const page = await open(
      assistant(`<p id="links">Read <a id="link" href="https://example.com/docs">the docs</a> before Holmes replies.</p>`)
    );
    const original = page.document.getElementById('link')!;
    const proxy = mirrorOf(page.document.getElementById('links')!)!.querySelector('a')!;
    const fire = () => proxy.dispatchEvent(new page.window.MouseEvent(type, { bubbles: true, cancelable: true, button }));

    const native = fire();
    original.addEventListener(type, (event) => event.preventDefault());
    const canceled = fire();

    expect([native, canceled]).toEqual([true, false]);
  });

  test.each([
    ['open', '<details id="target"><summary>More</summary>Hidden body text.</details>', 'details', ''],
    ['data-wrap', '<div id="target" class="chat-markdown-codeblock" data-wrap="false"><pre><code>bun test</code></pre></div>', '.chat-markdown-codeblock', 'true'],
    ['aria-expanded', '<button id="target" type="button" aria-expanded="false">Details</button>', 'button', 'true']
  ])('a change to %s on an original reaches its mirror', async (name, fragment, selector, value) => {
    const page = await open(assistant(`<ul><li>Item text that runs on, though short. ${fragment}</li></ul>`));
    page.document.getElementById('target')!.setAttribute(name, value);
    await page.settle();
    expect(page.document.querySelector(`[data-cw-mirror] ${selector}`)?.getAttribute(name)).toBe(value);
  });

  test('a message whose role changes between user and assistant is formatted only as assistant', async () => {
    const page = await open(user(`<p id="r">${PROSE}</p>`));
    const row = page.document.querySelector('[data-message-role]')!;
    const p = page.document.getElementById('r')!;

    row.setAttribute('data-message-role', 'assistant');
    await page.settle();
    expect(rows(mirrorOf(p)).length).toBeGreaterThan(1);

    row.setAttribute('data-message-role', 'user');
    await page.settle();
    expect(page.document.querySelector('[data-cw-mirror]')).toBeNull();
    expect(['data-cw-source', 'aria-hidden'].map((name) => p.getAttribute(name))).toEqual([null, null]);
  });

  test('a message that turns from assistant to user stays raw through a resize and a font load', async () => {
    const page = await open(assistant(`<p id="was">${PROSE}</p>`));
    const p = page.document.getElementById('was')!;
    expect(rows(mirrorOf(p)).length).toBeGreaterThan(1);

    page.document.querySelector('[data-message-role]')!.setAttribute('data-message-role', 'user');
    await page.settle();
    page.setCharPx(CHAR_PX * 2);
    page.loadFonts();
    page.setWidth(260);
    await page.settle(200);

    expect(page.document.querySelector('[data-cw-mirror]')).toBeNull();
    expect(p.hasAttribute('data-cw-source')).toBe(false);
  });
});

describe('line numbers', () => {
  const seq = (n: number): string[] => Array.from({ length: n }, (_, index) => String(index + 1));
  const ownedLines = (root: Element): HTMLElement[] =>
    rows(root).filter((line) => line.closest('.chat-markdown') === root);
  const lineNumbers = (root: Element): (string | null)[] =>
    ownedLines(root).map((line) => line.getAttribute('data-line'));

  test('numbers paragraphs, lists and blockquotes 1..N while skipping raw blocks', async () => {
    const page = await open(
      assistant(`
        <h2>Heading stays raw</h2>
        <p id="p1">${PROSE}</p>
        <div class="chat-markdown-codeblock"><pre><code>const x = 1;</code></pre></div>
        <ul>
          <li>First bullet, though Holmes checked it.
            <ul><li>Nested bullet about the letter.</li></ul>
          </li>
        </ul>
        <div class="chat-markdown-table-container"><table><tbody><tr><td><p>${PROSE}</p></td></tr></tbody></table></div>
        <ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled> Raw task item.</li></ul>
        <blockquote><p>Quoted clause, though Watson disagreed.</p></blockquote>
        <p id="ref">${PROSE}<sup><a href="#fn1" data-footnote-ref="">1</a></sup></p>
        <p id="p2">Final paragraph after the raw blocks, if any remain.</p>
        <section data-footnotes=""><ol><li id="fn1"><p>Footnote body.</p></li></ol></section>`)
    );
    const root = page.document.querySelector('.chat-markdown')!;
    const lines = ownedLines(root);

    expect(lines.length).toBeGreaterThan(5);
    expect(lineNumbers(root)).toEqual(seq(lines.length));
    expect(root.getAttribute('data-cw-digits')).toBe('2');
    expect(mirrorOf(page.document.getElementById('ref')!)).toBeNull();
    expect(
      page.document.querySelector(
        'h2 .cw-line, pre .cw-line, table .cw-line, .contains-task-list .cw-line, .task-list-item .cw-line, [data-footnotes] .cw-line'
      )
    ).toBeNull();
  });

  test('restarts numbering at 1 for each assistant message and nested chat-markdown', async () => {
    const page = await open(
      assistant(`
        <p id="outer-a">${PROSE}</p>
        <div class="embedded">
          <div class="chat-markdown" id="nested">
            <p id="inner-p">${PROSE}</p>
          </div>
        </div>
        <p id="outer-b">Second outer paragraph, though short.</p>`) +
        assistant(`<p id="msg2">${PROSE}</p>`)
    );
    const [outer, nested, second] = [...page.document.querySelectorAll('.chat-markdown')];

    const outerNums = lineNumbers(outer!);
    const nestedNums = lineNumbers(nested!);
    const secondNums = lineNumbers(second!);

    expect(outerNums.length).toBeGreaterThan(2);
    expect(nestedNums.length).toBeGreaterThan(1);
    expect(secondNums.length).toBeGreaterThan(1);
    expect(outerNums).toEqual(seq(outerNums.length));
    expect(nestedNums).toEqual(seq(nestedNums.length));
    expect(secondNums).toEqual(seq(secondNums.length));
    expect(outer!.getAttribute('data-cw-digits')).toBe('2');
    expect(nested!.getAttribute('data-cw-digits')).toBe('2');
    expect(second!.getAttribute('data-cw-digits')).toBe('2');
  });

  test('outer data-streaming leaves nested chat-markdown mirrors, numbering, and digits intact', async () => {
    const page = await open(
      assistant(`
        <p id="outer-p">${PROSE}</p>
        <div class="embedded">
          <div class="chat-markdown" id="nested">
            <p id="inner-p">${PROSE}</p>
          </div>
        </div>`)
    );
    const { document } = page;
    const outer = document.querySelector<HTMLElement>('.chat-markdown')!;
    const nested = document.getElementById('nested')!;
    const outerP = document.getElementById('outer-p')!;
    const innerP = document.getElementById('inner-p')!;
    const innerMirror = mirrorOf(innerP)!;
    const innerNums = lineNumbers(nested);

    outer.setAttribute('data-streaming', '');
    await page.settle();

    expect(mirrorOf(outerP)).toBeNull();
    expect(outer.hasAttribute('data-cw-digits')).toBe(false);
    expect(mirrorOf(innerP)).toBe(innerMirror);
    expect(lineNumbers(nested)).toEqual(innerNums);
    expect(nested.getAttribute('data-cw-digits')).toBe('2');

    outer.removeAttribute('data-streaming');
    await page.settle();

    expect(rows(mirrorOf(outerP)).length).toBeGreaterThan(1);
    expect(outer.getAttribute('data-cw-digits')).toBe('2');
    expect(mirrorOf(innerP)).toBe(innerMirror);
    expect(lineNumbers(nested)).toEqual(innerNums);
  });

  test('renumbers after a block edit, details open/close, or block removal without remounting siblings', async () => {
    const page = await open(
      assistant(`
        <p id="first">Short opening line.</p>
        <details id="more"><summary>More</summary><p id="hidden">${PROSE}</p></details>
        <p id="last">Closing paragraph, though Watson read it twice.</p>`)
    );
    const { document } = page;
    const root = document.querySelector('.chat-markdown')!;
    const first = document.getElementById('first')!;
    const details = document.getElementById('more')!;
    const hidden = document.getElementById('hidden')!;
    const last = document.getElementById('last')!;
    const lastMirror = mirrorOf(last)!;
    const initialLastStart = Number(rows(lastMirror)[0]!.getAttribute('data-line'));

    expect(hidden.clientWidth).toBeGreaterThan(0);
    expect(mirrorOf(hidden)).toBeNull();
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));

    first.firstChild!.nodeValue = `${PROSE} ${PROSE}`;
    await page.settle();
    expect(mirrorOf(last)).toBe(lastMirror);
    const afterEditLastStart = Number(rows(lastMirror)[0]!.getAttribute('data-line'));
    expect(afterEditLastStart).toBeGreaterThan(initialLastStart);
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));

    const editedFirstMirror = mirrorOf(first)!;
    details.setAttribute('open', '');
    await page.settle();
    const hiddenMirror = mirrorOf(hidden)!;
    expect(hiddenMirror).not.toBeNull();
    expect(mirrorOf(first)).toBe(editedFirstMirror);
    expect(mirrorOf(last)).toBe(lastMirror);
    const afterRevealLastStart = Number(rows(lastMirror)[0]!.getAttribute('data-line'));
    expect(afterRevealLastStart).toBeGreaterThan(afterEditLastStart);
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));

    details.removeAttribute('open');
    await page.settle();
    expect(hidden.clientWidth).toBeGreaterThan(0);
    expect(mirrorOf(hidden)).toBeNull();
    expect(hidden.hasAttribute('data-cw-source')).toBe(false);
    expect(hiddenMirror.isConnected).toBe(false);
    expect(mirrorOf(first)).toBe(editedFirstMirror);
    expect(mirrorOf(last)).toBe(lastMirror);
    expect(Number(rows(lastMirror)[0]!.getAttribute('data-line'))).toBe(afterEditLastStart);
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));

    details.setAttribute('open', '');
    await page.settle();
    expect(rows(mirrorOf(hidden)).length).toBeGreaterThan(0);
    expect(mirrorOf(first)).toBe(editedFirstMirror);
    expect(mirrorOf(last)).toBe(lastMirror);
    expect(Number(rows(lastMirror)[0]!.getAttribute('data-line'))).toBe(afterRevealLastStart);
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));

    first.remove();
    await page.settle();
    expect(mirrorOf(last)).toBe(lastMirror);
    expect(Number(rows(lastMirror)[0]!.getAttribute('data-line'))).toBeLessThan(afterRevealLastStart);
    expect(lineNumbers(root)).toEqual(seq(ownedLines(root).length));
    expect(editedFirstMirror.isConnected).toBe(false);
  });

  test('leaves data-cw-digits off a raw-only assistant message', async () => {
    const page = await open(
      assistant(`
        <h2>Only a heading</h2>
        <div class="chat-markdown-codeblock"><pre><code>bun test</code></pre></div>
        <div class="chat-markdown-table-container"><table><tbody><tr><td><p>${PROSE}</p></td></tr></tbody></table></div>
        <ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled> Raw task.</li></ul>
        <p>${PROSE}<sup><a href="#fn1" data-footnote-ref="">1</a></sup></p>`)
    );
    expect(page.document.querySelector('.chat-markdown')!.hasAttribute('data-cw-digits')).toBe(false);
  });

  test('expands data-cw-digits at 100+ lines with a narrower relayout, then shrinks back below 100', async () => {
    const probe = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho';
    const findThresholdWidth = async (): Promise<number> => {
      const p = await open(assistant(`<p id="t">${probe}</p>`));
      const root = p.document.querySelector<HTMLElement>('.chat-markdown')!;
      const el = p.document.getElementById('t')!;
      const padStart = () => Number.parseFloat(p.window.getComputedStyle(root).paddingInlineStart);
      const twoDigitGutter = padStart();
      root.setAttribute('data-cw-digits', '3');
      const step = padStart() - twoDigitGutter;
      root.setAttribute('data-cw-digits', '2');
      expect(step).toBeGreaterThan(0);
      for (let w = 240; w <= 560; w += 4) {
        p.relayout(w);
        const wide = rows(mirrorOf(el)).length;
        p.relayout(w - step);
        const narrow = rows(mirrorOf(el)).length;
        if (narrow > wide) return w;
      }
      throw new Error('no wrap threshold found');
    };
    const thresholdWidth = await findThresholdWidth();

    const page = await open(assistant(`<p id="lead">${probe}</p>`));
    const { document } = page;
    const root = document.querySelector<HTMLElement>('.chat-markdown')!;
    const lead = document.getElementById('lead')!;
    page.relayout(thresholdWidth);
    const leadAtTwoDigits = rows(mirrorOf(lead)).length;
    expect(root.getAttribute('data-cw-digits')).toBe('2');

    const extras = Array.from({ length: 30 }, (_, i) => `<p class="extra" id="e${i}">${PROSE}</p>`).join('');
    root.insertAdjacentHTML('beforeend', extras);
    await page.settle();
    await page.settle();

    const lines = ownedLines(root);
    expect(lines.length).toBeGreaterThanOrEqual(100);
    expect(root.getAttribute('data-cw-digits')).toBe('3');
    expect(lineNumbers(root)).toEqual(seq(lines.length));
    expect(rows(mirrorOf(lead)).length).toBeGreaterThan(leadAtTwoDigits);

    for (const el of root.querySelectorAll('.extra')) el.remove();
    await page.settle();
    await page.settle();
    expect(root.getAttribute('data-cw-digits')).toBe('2');
    expect(rows(mirrorOf(lead)).length).toBe(leadAtTwoDigits);
  });

  test('toggles a 100+ line message back on directly at 3 digits and clears digits on streaming or role change', async () => {
    const paragraphs = Array.from({ length: 35 }, (_, i) => `<p id="p${i}">${PROSE}</p>`).join('');
    const page = await open(assistant(paragraphs));
    await page.settle();
    const { document, window } = page;
    const row = document.querySelector('[data-message-role="assistant"]')!;
    const root = document.querySelector<HTMLElement>('.chat-markdown')!;
    const first = document.getElementById('p0')!;

    expect(ownedLines(root).length).toBeGreaterThanOrEqual(100);
    expect(root.getAttribute('data-cw-digits')).toBe('3');

    page.clickToggle();
    expect(root.hasAttribute('data-cw-digits')).toBe(false);

    const seenDigits: (string | null)[] = [];
    const observer = new window.MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === 'data-cw-digits') seenDigits.push(root.getAttribute('data-cw-digits'));
      }
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-cw-digits'] });

    page.clickToggle();
    const firstPassMirror = mirrorOf(first)!;
    expect(root.getAttribute('data-cw-digits')).toBe('3');
    expect(ownedLines(root).length).toBeGreaterThanOrEqual(100);
    await page.settle();
    observer.disconnect();
    expect(mirrorOf(first)).toBe(firstPassMirror);
    expect(seenDigits).toEqual(['3']);

    root.setAttribute('data-streaming', '');
    await page.settle();
    expect(root.hasAttribute('data-cw-digits')).toBe(false);
    root.removeAttribute('data-streaming');
    await page.settle();
    expect(root.getAttribute('data-cw-digits')).toBe('3');

    row.setAttribute('data-message-role', 'user');
    await page.settle();
    expect(root.hasAttribute('data-cw-digits')).toBe(false);
  });

  test('computes zoom-safe --cw-gutter-x and --cw-num-size for lists and blockquotes', async () => {
    const markdownCss = `
      .chat-markdown ul { padding-inline-start: 1.25rem; }
      .chat-markdown ol { padding-inline-start: 1.5rem; }
      .chat-markdown blockquote { border-inline-start: 2px solid; padding-inline-start: 0.8rem; }
    `;
    const markup = assistant(`
      <p id="plain">${PROSE}</p>
      <ul id="ul">
        <li>Outer bullet, though Holmes checked it.
          <ul><li>Nested bullet about the letter.</li></ul>
        </li>
      </ul>
      <ol id="ol"><li>Ordered item, though Watson answered.</li></ol>
      <blockquote id="bq">
        <p>Quoted paragraph, though brief.</p>
        <ul><li>Quoted list item, though nested.</li></ul>
      </blockquote>`);

    const metricsAt = async (zoom: number) => {
      const page = await open(markup, { zoom, extraCss: markdownCss });
      const { document } = page;
      const gutterX = (el: HTMLElement | null) => el?.style.getPropertyValue('--cw-gutter-x') ?? null;
      const numSize = (el: HTMLElement | null) => el?.style.getPropertyValue('--cw-num-size') ?? null;
      const plainSlot = mirrorOf(document.getElementById('plain')!)!.querySelector<HTMLElement>('.cw-rows');
      const ulMirror = mirrorOf(document.getElementById('ul')!)!;
      const olMirror = mirrorOf(document.getElementById('ol')!)!;
      const bqMirror = mirrorOf(document.getElementById('bq')!)!;
      return {
        plain: gutterX(plainSlot),
        ul: gutterX(ulMirror.querySelector<HTMLElement>(':scope > ul > li > .cw-rows')),
        nestedUl: gutterX(ulMirror.querySelector<HTMLElement>('ul ul > li > .cw-rows')),
        ol: gutterX(olMirror.querySelector<HTMLElement>(':scope > ol > li > .cw-rows')),
        bqPara: gutterX(bqMirror.querySelector<HTMLElement>(':scope > blockquote > p.cw-rows')),
        bqUl: gutterX(bqMirror.querySelector<HTMLElement>(':scope > blockquote > ul > li > .cw-rows')),
        numSize: numSize(plainSlot)
      };
    };

    const expected = {
      plain: '25.6px',
      ul: '45.6px',
      nestedUl: '65.6px',
      ol: '49.6px',
      bqPara: '40.4px',
      bqUl: '60.4px',
      numSize: '12.8px'
    };
    expect(await metricsAt(1)).toEqual(expected);
    expect(await metricsAt(1.5)).toEqual(expected);
  });

  test('anchors gutter geometry to chat-markdown direction across mixed rtl and ltr blocks', async () => {
    const markdownCss = `
      .chat-markdown blockquote { border-inline-start: 2px solid; padding-inline-start: 0.8rem; }
    `;
    const inner = `
      <p id="plain">${PROSE}</p>
      <blockquote id="ltr-bq" dir="ltr"><p>Left-to-right quote, though brief.</p></blockquote>
      <blockquote id="rtl-bq" dir="rtl"><p>Right-to-left quote, though brief.</p></blockquote>`;
    const page = await open(assistant(inner), { extraCss: markdownCss });
    const { document } = page;
    const root = document.querySelector<HTMLElement>('.chat-markdown')!;
    const read = (id: string) => {
      const mirror = mirrorOf(document.getElementById(id)!)!;
      const slot = mirror.querySelector<HTMLElement>('.cw-rows')!;
      return {
        rtl: mirror.getAttribute('data-cw-rtl'),
        gutterX: slot.style.getPropertyValue('--cw-gutter-x')
      };
    };

    // LTR root: gutter sits on the physical left, so only the LTR blockquote adds left inset.
    expect(read('plain')).toEqual({ rtl: null, gutterX: '25.6px' });
    expect(read('ltr-bq')).toEqual({ rtl: null, gutterX: '40.4px' });
    expect(read('rtl-bq')).toEqual({ rtl: null, gutterX: '25.6px' });

    // Flipping root to RTL moves the gutter to the physical right, so now only the RTL blockquote adds right inset.
    root.setAttribute('dir', 'rtl');
    await page.settle();
    expect(read('plain')).toEqual({ rtl: '1', gutterX: '25.6px' });
    expect(read('ltr-bq')).toEqual({ rtl: '1', gutterX: '25.6px' });
    expect(read('rtl-bq')).toEqual({ rtl: '1', gutterX: '40.4px' });

    // A root that starts RTL sets data-cw-rtl and anchors LTR children to the right gutter on first paint.
    const rtlPage = await open(
      `<div data-timeline-row-kind="message" data-message-role="assistant">
         <div class="chat-markdown w-full" dir="rtl">${inner}</div>
       </div>`,
      { extraCss: markdownCss }
    );
    const readRtl = (id: string) => {
      const mirror = mirrorOf(rtlPage.document.getElementById(id)!)!;
      const slot = mirror.querySelector<HTMLElement>('.cw-rows')!;
      return {
        rtl: mirror.getAttribute('data-cw-rtl'),
        gutterX: slot.style.getPropertyValue('--cw-gutter-x')
      };
    };
    expect(readRtl('plain')).toEqual({ rtl: '1', gutterX: '25.6px' });
    expect(readRtl('ltr-bq')).toEqual({ rtl: '1', gutterX: '25.6px' });
    expect(readRtl('rtl-bq')).toEqual({ rtl: '1', gutterX: '40.4px' });
  });

  test('locks --cw-num-size and --cw-gutter-x to the root font size across differently sized blocks and root font changes', async () => {
    const markdownCss = `
      .chat-markdown blockquote { border-inline-start: 2px solid; padding-inline-start: 1em; }
    `;
    const page = await open(
      assistant(`
        <p id="plain">${PROSE}</p>
        <blockquote id="big" style="font-size: 20px"><p>Larger quoted text, though brief.</p></blockquote>`),
      { extraCss: markdownCss }
    );
    const { document } = page;
    const root = document.querySelector<HTMLElement>('.chat-markdown')!;
    const read = (id: string) => {
      const slot = mirrorOf(document.getElementById(id)!)!.querySelector<HTMLElement>('.cw-rows')!;
      return {
        gutterX: slot.style.getPropertyValue('--cw-gutter-x'),
        numSize: slot.style.getPropertyValue('--cw-num-size')
      };
    };

    expect(read('plain')).toEqual({ gutterX: '25.6px', numSize: '12.8px' });
    expect(read('big')).toEqual({ gutterX: '47.6px', numSize: '12.8px' });

    root.style.fontSize = '24px';
    page.setCharPx(CHAR_PX * 1.5);
    page.setWidth(640);
    await page.settle(200);

    expect(read('plain')).toEqual({ gutterX: '38.4px', numSize: '19.2px' });
    expect(read('big')).toEqual({ gutterX: '60.4px', numSize: '19.2px' });
  });
});
