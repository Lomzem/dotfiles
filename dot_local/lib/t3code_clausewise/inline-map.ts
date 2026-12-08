// DOM adapter between T3 Code's rendered Markdown and Clausewise's layout.
//
// readInline() flattens inline DOM into the normalized prose Clausewise lays
// out, plus runs that remember where each stretch of text came from.
// formatInline() lays the prose out and rebuilds it as `.cw-line` rows that
// keep the inline formatting. Interactive elements (links, buttons, chips),
// media and code are atoms: Clausewise sees each one as an opaque word of the
// same length, so its keywords and punctuation never split a clause, and the
// row shows it once, as a proxy clone that forwards input to the live
// original, so React's handlers on the original still run.

import { layoutParagraph, type Line } from 'clausewise:layout';

export type LayoutOptions = { readonly maxChars: number; readonly indentWidth: number };

type Run = {
  /** Offsets into InlineText.text; an atom spans its placeholder. */
  readonly start: number;
  end: number;
  /** Formatting ancestors below the container, outermost first. */
  readonly path: readonly Element[];
  /** The element shown whole as one proxy, or null for plain text. */
  readonly atom: Element | null;
};

export type InlineText = { readonly text: string; readonly runs: readonly Run[] };

export class LayoutMismatchError extends Error {
  override name = 'LayoutMismatchError';
}

const INTERACTIVE =
  'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [tabindex]:not([tabindex="-1"])';
const MEDIA = 'img, picture, video, audio, iframe, svg, canvas, object, embed, math';
const ATOM_TAGS = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'img',
  'picture',
  'video',
  'audio',
  'iframe',
  'svg',
  'canvas',
  'object',
  'embed',
  'math',
  'code',
  'kbd',
  'samp',
  'label',
  'output'
]);
const SEMANTIC_FORMATTING = new Set([
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'strike',
  'mark',
  'sup',
  'sub',
  'u',
  'small',
  'ins',
  'abbr',
  'q',
  'cite',
  'dfn',
  'var',
  'time',
  'bdi',
  'bdo'
]);
const SKIPPED_TAGS = new Set(['script', 'style', 'template', 'noscript']);
// Breaking whitespace only: a no-break space is part of the prose.
const WHITESPACE = /[ \t\n\r\f]/u;
const SEPARATOR = /\s/u;
// Compromise tags a run of x as a plain noun: no cue, no clause boundary.
const PLACEHOLDER = 'x';

const isSkipped = (el: Element): boolean =>
  SKIPPED_TAGS.has(el.localName) ||
  el.classList.contains('sr-only') ||
  el.classList.contains('katex-mathml');

const isAtom = (el: Element): boolean => {
  if (ATOM_TAGS.has(el.localName) || el.classList.contains('katex')) return true;
  if (el.getAttribute('aria-hidden') === 'true' || el.matches(INTERACTIVE)) return true;
  // A wrapper such as a chip span counts as one unit when it holds controls or
  // media; semantic formatting (strong around a link) keeps its structure.
  return (
    !SEMANTIC_FORMATTING.has(el.localName) && el.querySelector(`${INTERACTIVE}, ${MEDIA}`) !== null
  );
};

const visibleText = (node: Node): string => {
  if (node.nodeType === node.TEXT_NODE) return node.nodeValue ?? '';
  if (node.nodeType !== node.ELEMENT_NODE) return '';
  const el = node as Element;
  // SVG text (titles, MathJax glyph labels) is never read as prose.
  if (isSkipped(el) || el.localName === 'svg' || el.getAttribute('aria-hidden') === 'true')
    return '';
  if (el.localName === 'br') return ' ';
  let text = '';
  for (const child of el.childNodes) text += visibleText(child);
  return text;
};

const samePath = (a: readonly Element[], b: readonly Element[]): boolean =>
  a.length === b.length && a.every((el, index) => el === b[index]);

/** Flattens inline nodes into normalized prose and its source runs. */
export const readInline = (nodes: Iterable<Node>): InlineText => {
  let text = '';
  const runs: Run[] = [];
  let pendingSpace = false;
  let open: Run | null = null;

  const flushSpace = (): void => {
    if (pendingSpace && text.length > 0) text += ' ';
    pendingSpace = false;
  };

  const addText = (chars: string, path: readonly Element[]): void => {
    for (const char of chars) {
      if (WHITESPACE.test(char)) {
        pendingSpace = true;
        continue;
      }
      flushSpace();
      if (open && samePath(open.path, path)) {
        open.end = text.length + char.length;
      } else {
        open = { start: text.length, end: text.length + char.length, path, atom: null };
        runs.push(open);
      }
      text += char;
    }
  };

  const addAtom = (el: Element, path: readonly Element[]): void => {
    const shown = visibleText(el);
    const length = shown.replace(/\s+/gu, ' ').trim().length;
    if (length > 0 && WHITESPACE.test(shown[0]!)) pendingSpace = true;
    flushSpace();
    const width = Math.max(1, length);
    runs.push({ start: text.length, end: text.length + width, path, atom: el });
    text += PLACEHOLDER.repeat(width);
    open = null;
    if (length > 0 && WHITESPACE.test(shown.at(-1)!)) pendingSpace = true;
  };

  const walk = (node: Node, path: readonly Element[]): void => {
    if (node.nodeType === node.TEXT_NODE) {
      addText(node.nodeValue ?? '', path);
      return;
    }
    if (node.nodeType !== node.ELEMENT_NODE) return;
    const el = node as Element;
    if (isSkipped(el)) return;
    if (el.localName === 'br') {
      pendingSpace = true;
      return;
    }
    if (isAtom(el)) {
      addAtom(el, path);
      return;
    }
    const inner = [...path, el];
    for (const child of el.childNodes) walk(child, inner);
  };

  for (const node of nodes) walk(node, []);
  return { text, runs };
};

const BUTTON_LIKE =
  'button, summary, [role="button"], [role="checkbox"], [role="switch"], input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"]';
const ENTER_ACTIVATES = 'a[href], button, summary, [role="button"], [role="link"]';

/** Returns false when a handler on the original canceled the event. */
const forwardMouse = (original: Element, event: MouseEvent): boolean => {
  const view = original.ownerDocument.defaultView!;
  return original.dispatchEvent(
    new view.MouseEvent(event.type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view,
      detail: event.detail,
      screenX: event.screenX,
      screenY: event.screenY,
      clientX: event.clientX,
      clientY: event.clientY,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      button: event.button,
      buttons: event.buttons
    })
  );
};

// The key's native default on the proxy, if any, is what the forwarded click
// reproduces on the original.
const activates = (original: Element, event: KeyboardEvent): boolean =>
  event.key === 'Enter' ? original.matches(ENTER_ACTIVATES) : original.matches(BUTTON_LIKE);

/** Returns false when a handler on the original canceled the keydown. */
const forwardKey = (original: Element, event: KeyboardEvent): boolean => {
  const view = original.ownerDocument.defaultView!;
  const modifiers = {
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey
  };
  const proceed = original.dispatchEvent(
    new view.KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      ...modifiers
    })
  );
  if (proceed && activates(original, event) && !event.repeat)
    original.dispatchEvent(
      new view.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        composed: true,
        view,
        detail: 0,
        ...modifiers
      })
    );
  return proceed;
};

const FORM_CONTROLS = 'input, textarea, select';

// Checkedness, indeterminate state and current values are properties, not
// attributes, so neither cloneNode nor the attribute observer carries them all.
const copyControlState = (from: Element, to: Element): void => {
  if (from.localName === 'input') {
    const source = from as HTMLInputElement;
    const target = to as HTMLInputElement;
    target.checked = source.checked;
    target.indeterminate = source.indeterminate;
    if (source.type !== 'file') target.value = source.value;
  } else if (from.localName === 'textarea' || from.localName === 'select') {
    (to as HTMLTextAreaElement).value = (from as HTMLTextAreaElement).value;
  }
};

const copyControls = (original: Element, proxy: Element): void => {
  const controls = (root: Element): Element[] => [
    ...(root.matches(FORM_CONTROLS) ? [root] : []),
    ...root.querySelectorAll(FORM_CONTROLS)
  ];
  const twins = controls(proxy);
  controls(original).forEach((el, index) => {
    const twin = twins[index];
    if (twin) copyControlState(el, twin);
  });
};

const wire = (proxy: Element, original: Element): void => {
  const view = original.ownerDocument.defaultView!;
  // A canceled click on the proxy checkbox reverts it after every listener
  // returns, and React settles the original in a microtask; a task runs later
  // than both.
  const syncLater = (): void => {
    if (original.localName === 'input') view.setTimeout(() => copyControlState(original, proxy), 0);
  };
  // The React handlers above the proxy must not run; the original's run
  // instead. A forwarded click activates the original (navigation, toggling),
  // so the proxy's own click default must not run too. A forwarded auxclick or
  // context menu has no native default, so the proxy keeps its own (a
  // middle-click opens the link, the menu opens) unless the original cancels.
  proxy.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    forwardMouse(original, event as MouseEvent);
    syncLater();
  });
  for (const type of ['auxclick', 'contextmenu'] as const) {
    proxy.addEventListener(type, (event) => {
      event.stopPropagation();
      if (!forwardMouse(original, event as MouseEvent)) event.preventDefault();
      syncLater();
    });
  }
  // Space on a link scrolls the page; it stays unless the original cancels.
  proxy.addEventListener('keydown', (event) => {
    const key = event as KeyboardEvent;
    if (key.key !== 'Enter' && key.key !== ' ') return;
    key.stopPropagation();
    if (!forwardKey(original, key) || activates(original, key)) key.preventDefault();
    syncLater();
  });
};

/**
 * Deep-clones `original` for display, with the live state of its form
 * controls, and forwards click, auxclick, contextmenu, Enter and Space on
 * every interactive part of the clone to the matching part of the original.
 */
export const proxyOf = (original: Element): Element => {
  const proxy = original.cloneNode(true) as Element;
  copyControls(original, proxy);
  proxy.setAttribute('data-cw-proxy', '');
  for (const el of [proxy, ...proxy.querySelectorAll('[id]')]) el.removeAttribute('id');
  const originals = [...original.querySelectorAll(INTERACTIVE)];
  const proxies = [...proxy.querySelectorAll(INTERACTIVE)];
  if (original.matches(INTERACTIVE)) wire(proxy, original);
  originals.forEach((el, index) => {
    const twin = proxies[index];
    if (twin) wire(twin, el);
  });
  return proxy;
};

type Placed = { readonly start: number; readonly end: number; readonly cue: string | undefined };
type PlacedLine = { readonly depth: number; readonly tokens: readonly Placed[] };

// Clausewise tokens carry text but no offsets; walk them through the same
// normalized text to recover where each token came from.
const place = (text: string, lines: readonly Line[]): PlacedLine[] => {
  let at = 0;
  return lines.map((line) => ({
    depth: line.depth,
    tokens: line.tokens.map((token) => {
      while (SEPARATOR.test(text[at] ?? '')) at += 1;
      if (!text.startsWith(token.text, at))
        throw new LayoutMismatchError(`token ${JSON.stringify(token.text)} not found at ${at}`);
      const start = at;
      at += token.text.length;
      return { start, end: at, cue: token.cue };
    })
  }));
};

const commonPrefix = (stack: readonly { source: Element }[], path: readonly Element[]): number => {
  let k = 0;
  while (k < stack.length && k < path.length && stack[k]!.source === path[k]) k += 1;
  return k;
};

/**
 * Lays `inline` out with Clausewise and returns `.cw-line` rows. A `' '` text
 * node separates two rows wherever the source had whitespace: CSS collapses
 * it between block rows, while copy, find and read-aloud keep the word break.
 */
export const formatInline = (doc: Document, inline: InlineText, options: LayoutOptions): Node[] => {
  const { text, runs } = inline;
  // Only no-break spaces: Clausewise has no word to lay out.
  if (text.trim() === '') return text === '' ? [] : [doc.createTextNode(text)];
  const placed = place(text, layoutParagraph(text, options));
  const shown = new Set<Element>();
  const out: Node[] = [];
  let runIndex = 0;
  let lastEnd = 0;

  let row = doc.createElement('span');
  let spaceBeforeRow = false;
  let stack: { source: Element; clone: Element }[] = [];

  const newRow = (depth: number): void => {
    row = doc.createElement('span');
    row.className = 'cw-line';
    row.setAttribute('data-depth', String(depth));
    spaceBeforeRow = false;
    stack = [];
  };
  const finishRow = (): void => {
    if (!row.hasChildNodes()) return;
    if (spaceBeforeRow) out.push(doc.createTextNode(' '));
    out.push(row);
  };
  const top = (): Element => stack.at(-1)?.clone ?? row;
  const enter = (path: readonly Element[]): Element => {
    stack.length = commonPrefix(stack, path);
    for (const source of path.slice(stack.length)) {
      const clone = source.cloneNode(false) as Element;
      clone.removeAttribute('id');
      top().append(clone);
      stack.push({ source, clone });
    }
    return top();
  };
  const gapBefore = (at: number, path: readonly Element[]): void => {
    const gap = text.slice(lastEnd, at);
    if (gap === '') return;
    if (row.hasChildNodes()) {
      stack.length = commonPrefix(stack, path);
      top().append(gap);
    } else if (gap === ' ') {
      spaceBeforeRow = true;
    } else {
      // A no-break space never sits between block rows: it would render as a
      // row of its own. It ends the row before the break, or starts the first.
      (out.at(-1) ?? row).appendChild(doc.createTextNode(gap));
    }
  };

  for (const line of placed) {
    finishRow();
    newRow(line.depth);
    for (const token of line.tokens) {
      while (runIndex < runs.length && runs[runIndex]!.end <= token.start) runIndex += 1;
      for (let j = runIndex; j < runs.length && runs[j]!.start < token.end; j += 1) {
        const run = runs[j]!;
        if (run.atom) {
          if (shown.has(run.atom)) continue;
          gapBefore(run.start, run.path);
          enter(run.path).append(proxyOf(run.atom));
          shown.add(run.atom);
          lastEnd = run.end;
          continue;
        }
        const start = Math.max(token.start, run.start);
        const end = Math.min(token.end, run.end);
        gapBefore(start, run.path);
        const piece = text.slice(start, end);
        const container = enter(run.path);
        if (token.cue === undefined) {
          container.append(piece);
        } else {
          const cue = doc.createElement('span');
          cue.setAttribute('data-cue', token.cue);
          cue.textContent = piece;
          container.append(cue);
        }
        lastEnd = end;
      }
    }
  }
  // Clausewise drops no-break spaces after the last word.
  const tail = text.slice(lastEnd);
  if (tail !== '') row.append(tail);
  finishRow();
  return out;
};
