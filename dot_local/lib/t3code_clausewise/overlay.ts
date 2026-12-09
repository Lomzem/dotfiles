// Browser runtime injected into T3 Code's desktop frontend.
//
// React owns every node under `.chat-markdown`, so the overlay never edits
// those nodes' children. For each top-level prose block it inserts a sibling
// `.cw-mirror` with the Clausewise rows, marks the source with
// `data-cw-source="1"`, and CSS hides the source. The hidden source also
// carries `aria-hidden` and `data-thread-find-ignore`, which T3 Code's copy,
// citation, thread find and read-aloud walkers skip, so each message is read
// once. Turning formatting off removes every mirror. A MutationObserver
// rebuilds a mirror when React changes its source, removes it when React
// removes the source, and leaves streaming messages alone.

import { fitOptions, SAMPLE } from 'clausewise:measure';
import { formatInline, proxyOf, readInline, type InlineText } from './inline-map.ts';

const STORAGE_KEY = 't3code:clausewise:enabled';
const ROOT_SELECTOR = '[data-message-role="assistant"] .chat-markdown';
const SOURCE_ATTR = 'data-cw-source';
const MIRROR_ATTR = 'data-cw-mirror';
const DIGITS_ATTR = 'data-cw-digits';
const RTL_ATTR = 'data-cw-rtl';
const LINE_ATTR = 'data-line';
const GUTTER_X_VAR = '--cw-gutter-x';
const NUM_SIZE_VAR = '--cw-num-size';
const DISABLED_CLASS = 'cw-disabled';
// Attributes a hidden source carries while its mirror is shown.
const HIDDEN_ATTRS = { 'aria-hidden': 'true', 'data-thread-find-ignore': 'true' } as const;
const CANDIDATES = 'p, ul, ol, blockquote';
// A popover anchors to its trigger's box, which is empty while the source is
// hidden; a footnote link scrolls to a target that must stay visible; T3
// Code's copy serializer reads a task checkbox only as a child of its li or of
// the li's p; a nested Markdown root formats itself.
const KEEP_RAW =
  '[aria-haspopup], [data-footnote-ref], li > input[type="checkbox"], li > p > input[type="checkbox"], .chat-markdown';
// A candidate inside one of these is not top-level: its owner formats it, or
// it must stay untouched (tables, code, headings, alert labels).
const BARRIERS =
  'p, li, ul, ol, blockquote, table, pre, .chat-markdown-table-container, .chat-markdown-codeblock, [data-markdown-alert-label], [data-footnotes], h1, h2, h3, h4, h5, h6, [data-cw-mirror], .chat-markdown';
const OWN_NODES = '[data-cw-mirror], .cw-probe, .cw-toggle';
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul'
]);
const RESIZE_DEBOUNCE_MS = 120;

type Slot = { readonly el: HTMLElement; readonly inline: InlineText };
type SlotMeasure = { readonly width: number; readonly gutterX: number };
type Metrics = { readonly samplePx: number; readonly indentPx: number };
type RootState = { width: number; font: string; metrics: Metrics | null };
type Pending = {
  readonly block: HTMLElement;
  readonly mirror: HTMLElement;
  readonly slots: Slot[];
};
type Job = {
  readonly root: HTMLElement;
  readonly state: RootState;
  readonly pending: Pending[];
  readonly probe: HTMLElement | null;
  measured?: {
    readonly rtl: boolean;
    readonly numSize: number;
    readonly metrics: Metrics;
    readonly slots: SlotMeasure[][];
  };
};

class Unmeasurable extends Error {}

const doc = document;
const html = doc.documentElement;
const mirrors = new WeakMap<Element, HTMLElement>();
const sources = new WeakMap<Element, Element>();
const roots = new Map<HTMLElement, RootState>();
const dirty = new WeakSet<Element>();
// Blocks shrinking on a digit-change settling pass: if non-monotonic wrapping
// ever gave 100 rows at 2-digit width and 99 rows at 3-digit width, 3 digits
// is the only stable fixed point.
const digitRelayouts = new WeakSet<HTMLElement>();
const lastDigits = new WeakMap<HTMLElement, string>();
// A block whose layout failed, with its markup then: it stays raw until it
// changes or its root is laid out again. A block with no width yet, as under
// a closed <details>, is not a failure: it formats once it is shown.
const failed = new WeakMap<Element, string>();
const savedAttrs = new WeakMap<Element, Map<string, string | null>>();

const readEnabled = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
};
let enabled = readEnabled();

const isAssistantRoot = (el: Element): el is HTMLElement => el.matches(ROOT_SELECTOR);
const isStreaming = (root: Element): boolean => root.hasAttribute('data-streaming');
const owns = (root: HTMLElement, el: Element): boolean => el.closest('.chat-markdown') === root;
const digitsFor = (lines: number): string => String(Math.min(5, Math.max(2, String(lines).length)));

const isTopBlock = (el: Element, root: Element): boolean => {
  if (el.matches('[data-markdown-alert-label]')) return false;
  for (let up = el.parentElement; up !== root; up = up.parentElement) {
    if (up === null || up.matches(BARRIERS)) return false;
  }
  return true;
};

const topBlocks = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(CANDIDATES)].filter((el) => isTopBlock(el, root));

const markAllDirty = (root: HTMLElement): void => {
  for (const block of topBlocks(root)) dirty.add(block);
};

const shallow = <T extends Element>(source: T): T => {
  const clone = source.cloneNode(false) as T;
  clone.removeAttribute('id');
  clone.removeAttribute(SOURCE_ATTR);
  return clone;
};

// Only no-break spaces stay raw: Clausewise has no word to lay out.
const hasContent = (inline: InlineText): boolean => inline.text.trim() !== '';

const rowsSlot = (el: HTMLElement, inline: InlineText, slots: Slot[]): HTMLElement => {
  el.classList.add('cw-rows');
  slots.push({ el, inline });
  return el;
};

// Children of li and blockquote: runs of inline nodes become one rows slot,
// block children are mirrored on their own.
const mirrorChildren = (source: Element, target: Element, slots: Slot[]): void => {
  let group: Node[] = [];
  const flush = (): void => {
    const inline = readInline(group);
    if (hasContent(inline)) target.append(rowsSlot(doc.createElement('div'), inline, slots));
    group = [];
  };
  for (const node of source.childNodes) {
    if (node instanceof Element && BLOCK_TAGS.has(node.localName)) {
      flush();
      target.append(mirrorBlock(node, slots));
    } else {
      group.push(node);
    }
  }
  flush();
};

const mirrorBlock = (block: Element, slots: Slot[]): Node => {
  switch (block.localName) {
    case 'p': {
      return rowsSlot(shallow(block as HTMLElement), readInline(block.childNodes), slots);
    }
    case 'ul':
    case 'ol': {
      const list = shallow(block);
      for (const child of block.children) {
        if (child.localName === 'li') {
          const item = shallow(child);
          mirrorChildren(child, item, slots);
          list.append(item);
        } else {
          list.append(proxyOf(child));
        }
      }
      return list;
    }
    case 'blockquote': {
      const quote = shallow(block);
      mirrorChildren(block, quote, slots);
      return quote;
    }
    default:
      // Code blocks, tables, headings and the like stay as they are.
      return proxyOf(block);
  }
};

const px = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// Writes the probe; the caller reads it in its read pass, then removes it.
const appendProbe = (root: HTMLElement): HTMLElement => {
  const probe = doc.createElement('div');
  probe.className = 'cw-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.setAttribute('data-thread-find-ignore', 'true');
  const sample = doc.createElement('span');
  sample.className = 'cw-probe-sample';
  sample.textContent = SAMPLE;
  const indent = doc.createElement('span');
  indent.className = 'cw-probe-indent';
  probe.append(sample, indent);
  root.append(probe);
  return probe;
};

// Probe and column widths are both layout widths (offsetWidth, clientWidth),
// so a CSS zoom on the page scales neither and their ratio holds.
const readProbe = (probe: HTMLElement): Metrics => {
  const samplePx = probe.querySelector<HTMLElement>('.cw-probe-sample')!.offsetWidth;
  const indentPx = probe.querySelector<HTMLElement>('.cw-probe-indent')!.offsetWidth;
  if (!(samplePx > 0 && indentPx > 0)) throw new Unmeasurable();
  return { samplePx, indentPx };
};

const edgeInset = (style: CSSStyleDeclaration, rtl: boolean): number =>
  rtl
    ? px(style.borderRightWidth) + px(style.paddingRight)
    : px(style.borderLeftWidth) + px(style.paddingLeft);

// Chromium 131+ hides closed <details> via ::details-content { content-visibility: hidden },
// keeping non-zero clientWidth on descendants outside the first direct <summary>.
const inClosedDetails = (el: Element): boolean => {
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    if (cur.parentElement?.localName === 'details' && !cur.parentElement.hasAttribute('open')) {
      if (cur !== cur.parentElement.querySelector(':scope > summary')) return true;
    }
  }
  return false;
};

const hideSource = (block: Element): void => {
  if (!savedAttrs.has(block)) {
    savedAttrs.set(
      block,
      new Map(Object.keys(HIDDEN_ATTRS).map((name) => [name, block.getAttribute(name)]))
    );
  }
  for (const [name, value] of Object.entries(HIDDEN_ATTRS)) block.setAttribute(name, value);
  block.setAttribute(SOURCE_ATTR, '1');
};

const unformat = (block: Element): void => {
  const mirror = mirrors.get(block);
  if (mirror) {
    mirror.remove();
    mirrors.delete(block);
  }
  if (block.hasAttribute(SOURCE_ATTR)) block.removeAttribute(SOURCE_ATTR);
  const saved = savedAttrs.get(block);
  if (!saved) return;
  for (const [name, value] of saved) {
    if (value === null) block.removeAttribute(name);
    else block.setAttribute(name, value);
  }
  savedAttrs.delete(block);
};

/** Builds and inserts an empty mirror for `block`, or leaves the block raw. */
const mount = (block: HTMLElement): Pending | null => {
  unformat(block);
  if (block.matches(KEEP_RAW) || block.querySelector(KEEP_RAW)) return null;
  const slots: Slot[] = [];
  const content = mirrorBlock(block, slots);
  if (!slots.some((slot) => hasContent(slot.inline))) return null;
  const mirror = doc.createElement('div');
  mirror.className = 'cw-mirror';
  mirror.setAttribute(MIRROR_ATTR, '1');
  mirror.append(content);
  block.after(mirror);
  return { block, mirror, slots };
};

const fill = (
  item: Pending,
  measured: readonly SlotMeasure[],
  metrics: Metrics,
  rtl: boolean,
  numSize: number
): void => {
  if (rtl) item.mirror.setAttribute(RTL_ATTR, '1');
  else item.mirror.removeAttribute(RTL_ATTR);
  item.slots.forEach((slot, index) => {
    const { width, gutterX } = measured[index]!;
    const options = fitOptions({ columnPx: width, ...metrics });
    slot.el.style.setProperty(GUTTER_X_VAR, `${gutterX}px`);
    if (numSize > 0) slot.el.style.setProperty(NUM_SIZE_VAR, `${numSize}px`);
    else slot.el.style.removeProperty(NUM_SIZE_VAR);
    slot.el.replaceChildren(
      ...formatInline(doc, slot.inline, {
        maxChars: options.maxChars,
        indentWidth: options.indentWidth ?? 2
      })
    );
  });
};

const unformatRoot = (root: HTMLElement): void => {
  for (const block of root.querySelectorAll(`[${SOURCE_ATTR}]`)) {
    if (owns(root, block)) unformat(block);
  }
  for (const mirror of root.querySelectorAll(`[${MIRROR_ATTR}]`)) {
    if (owns(root, mirror)) mirror.remove();
  }
  root.removeAttribute(DIGITS_ATTR);
  digitRelayouts.delete(root);
};

const fontOf = (root: HTMLElement): string => {
  const style = getComputedStyle(root);
  return `${style.fontSize} ${style.fontFamily}`;
};

const resized = new Set<HTMLElement>();
let resizeTimer: number | undefined;

// A root that changed width or font size is laid out again once it settles.
const resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const root = entry.target as HTMLElement;
    const state = roots.get(root);
    if (!state || (root.clientWidth === state.width && fontOf(root) === state.font)) continue;
    resized.add(root);
  }
  if (resized.size === 0) return;
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    for (const root of resized) {
      const state = roots.get(root);
      if (!state) continue;
      state.width = root.clientWidth;
      state.metrics = null;
      markAllDirty(root);
    }
    schedule(...resized);
    resized.clear();
  }, RESIZE_DEBOUNCE_MS);
});

const track = (root: HTMLElement): RootState => {
  let state = roots.get(root);
  if (!state) {
    state = { width: root.clientWidth, font: fontOf(root), metrics: null };
    roots.set(root, state);
    resizeObserver.observe(root);
  }
  return state;
};

const forget = (root: HTMLElement): void => {
  unformatRoot(root);
  roots.delete(root);
  resized.delete(root);
  lastDigits.delete(root);
  resizeObserver.unobserve(root);
};

// A loaded font changes layout only when it changes the probe widths.
const checkFonts = (): void => {
  if (!enabled) return;
  const live = [...roots].filter(([root, state]) => root.isConnected && state.metrics);
  const probes = live.map(([root]) => appendProbe(root));
  const changed = live.filter(([, state], index) => {
    try {
      const metrics = readProbe(probes[index]!);
      return (
        metrics.samplePx !== state.metrics!.samplePx || metrics.indentPx !== state.metrics!.indentPx
      );
    } catch {
      return true;
    }
  });
  for (const probe of probes) probe.remove();
  for (const [root, state] of changed) {
    state.metrics = null;
    markAllDirty(root);
  }
  if (changed.length > 0) schedule(...changed.map(([root]) => root));
};

const isFailed = (block: Element): boolean => {
  const markup = failed.get(block);
  return markup !== undefined && markup === block.outerHTML;
};

/** Writes: drops stale mirrors, then mounts empty mirrors and a probe. */
const prepare = (root: HTMLElement, state: RootState, font: string): Job | null => {
  if (!enabled || isStreaming(root)) {
    unformatRoot(root);
    return null;
  }
  if (font !== state.font) {
    state.font = font;
    state.metrics = null;
    markAllDirty(root);
  }
  for (const mirror of root.querySelectorAll<HTMLElement>(`[${MIRROR_ATTR}]`)) {
    if (!owns(root, mirror)) continue;
    const source = sources.get(mirror);
    if (!source || !source.isConnected || source.nextElementSibling !== mirror) {
      mirror.remove();
      if (source) unformat(source);
    }
  }
  const pending: Pending[] = [];
  for (const block of topBlocks(root)) {
    if (dirty.has(block) || (!mirrors.has(block) && !isFailed(block))) {
      failed.delete(block);
      const item = mount(block);
      if (item) pending.push(item);
    }
    dirty.delete(block);
  }
  if (pending.length === 0) return null;
  if (!root.hasAttribute(DIGITS_ATTR)) root.setAttribute(DIGITS_ATTR, lastDigits.get(root) ?? '2');
  return { root, state, pending, probe: state.metrics ? null : appendProbe(root) };
};

/** Reads: probe, column widths and root-anchored gutter offsets, with no write in between. */
const measure = (job: Job): void => {
  try {
    const metrics = job.state.metrics ?? readProbe(job.probe!);
    const rootStyle = getComputedStyle(job.root);
    const rootRect = job.root.getBoundingClientRect();
    const rtl = rootStyle.direction === 'rtl';
    const scale =
      job.root.offsetWidth > 0 && rootRect.width > 0 ? rootRect.width / job.root.offsetWidth : 1;
    const rootBorder = rtl ? px(rootStyle.borderRightWidth) : px(rootStyle.borderLeftWidth);
    const rootFontPx = px(rootStyle.fontSize);
    const numSize = rootFontPx > 0 ? Math.round(rootFontPx * 0.8 * 100) / 100 : 0;
    const slots = job.pending.map((item) =>
      item.slots.map((slot) => {
        if (
          inClosedDetails(slot.el) ||
          (typeof slot.el.checkVisibility === 'function' && !slot.el.checkVisibility())
        ) {
          return { width: 0, gutterX: 0 };
        }
        const style = getComputedStyle(slot.el);
        const width = slot.el.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
        const rect = slot.el.getBoundingClientRect();
        const delta = rtl ? rootRect.right - rect.right : rect.left - rootRect.left;
        const rawGutterX = delta / scale + edgeInset(style, rtl) - rootBorder;
        const gutterX = rawGutterX > 0.01 ? Math.round(rawGutterX * 100) / 100 : 0;
        return { width, gutterX };
      })
    );
    job.measured = { rtl, numSize, metrics, slots };
  } catch (error) {
    if (!(error instanceof Unmeasurable)) console.warn('[clausewise]', error);
  }
};

/** Writes: fills every mirror with rows, or drops it when its layout fails. */
const write = (job: Job): void => {
  if (!job.measured) {
    for (const item of job.pending) item.mirror.remove();
    return;
  }
  const { rtl, numSize, metrics, slots } = job.measured;
  job.state.metrics = metrics;
  job.pending.forEach((item, index) => {
    const measured = slots[index]!;
    try {
      if (!measured.every(({ width }) => width > 0)) throw new Unmeasurable();
      fill(item, measured, metrics, rtl, numSize);
    } catch (error) {
      item.mirror.remove();
      if (!(error instanceof Unmeasurable)) {
        failed.set(item.block, item.block.outerHTML);
        console.warn('[clausewise]', error);
      }
      return;
    }
    hideSource(item.block);
    mirrors.set(item.block, item.mirror);
    sources.set(item.mirror, item.block);
  });
};

/** Numbers every formatted row owned by `root` 1..N; returns true when the gutter width changed. */
const renumber = (root: HTMLElement, allowShrink: boolean): boolean => {
  let count = 0;
  for (const line of root.querySelectorAll<HTMLElement>('.cw-line')) {
    if (!owns(root, line)) continue;
    count += 1;
    const value = String(count);
    if (line.getAttribute(LINE_ATTR) !== value) line.setAttribute(LINE_ATTR, value);
  }
  const current = root.getAttribute(DIGITS_ATTR);
  if (count === 0) {
    if (current !== null) root.removeAttribute(DIGITS_ATTR);
    return false;
  }
  const needed = digitsFor(count);
  if (current === needed || (!allowShrink && current !== null && Number(needed) < Number(current))) {
    lastDigits.set(root, current);
    return false;
  }
  root.setAttribute(DIGITS_ATTR, needed);
  lastDigits.set(root, needed);
  return true;
};

// Style reads, then every mirror and probe write, then every layout read, then
// every row write, so one pass forces one layout however many roots changed.
const reconcile = (targets: Iterable<HTMLElement>): void => {
  const live = [...new Set(targets)].filter((root) => {
    if (root.isConnected && isAssistantRoot(root)) return true;
    forget(root);
    return false;
  });
  const read = live.map((root) => ({ root, state: track(root), font: fontOf(root) }));
  const jobs = read.flatMap(({ root, state, font }) => prepare(root, state, font) ?? []);
  for (const job of jobs) measure(job);
  for (const job of jobs) job.probe?.remove();
  for (const job of jobs) write(job);
  const relayout: HTMLElement[] = [];
  for (const { root } of read) {
    const settling = digitRelayouts.has(root);
    digitRelayouts.delete(root);
    if (enabled && !isStreaming(root) && renumber(root, !settling)) {
      markAllDirty(root);
      relayout.push(root);
    }
  }
  if (relayout.length > 0) {
    schedule(...relayout);
    for (const root of relayout) digitRelayouts.add(root);
  }
};

const reconcileAll = (): void =>
  reconcile(
    [...doc.querySelectorAll<HTMLElement>(ROOT_SELECTOR)].filter(
      (root) => !root.closest(`[${MIRROR_ATTR}]`)
    )
  );

const isOwnNode = (node: Node): boolean =>
  node instanceof Element && (node.matches(OWN_NODES) || node.closest(OWN_NODES) !== null);

const pruneRoots = (): void => {
  for (const root of roots.keys()) if (!root.isConnected) forget(root);
};

const queued = new Set<HTMLElement>();
let flushQueued = false;

const flush = (): void => {
  flushQueued = false;
  const batch = [...queued];
  queued.clear();
  reconcile(batch);
  followColumn();
};

// React commits several times per frame while a message settles; one
// reconcile per frame covers them all.
function schedule(...targets: HTMLElement[]): void {
  for (const root of targets) {
    queued.add(root);
    digitRelayouts.delete(root);
  }
  if (flushQueued) return;
  flushQueued = true;
  window.requestAnimationFrame(flush);
}

const mutationObserver = new MutationObserver((records) => {
  const touched = new Set<HTMLElement>();
  let removed = false;
  let foreign = false;
  for (const record of records) {
    const target = record.target;
    const el = target instanceof Element ? target : target.parentElement;
    if (!el || isOwnNode(el)) continue;
    if (record.type === 'attributes' && record.attributeName?.startsWith('data-cw')) continue;
    if (record.type === 'childList') {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (nodes.length > 0 && nodes.every(isOwnNode)) continue;
    }
    foreign = true;
    if (record.type === 'attributes' && record.attributeName === 'data-message-role') {
      // The role sits on the message row, above its Markdown roots.
      for (const root of el.querySelectorAll<HTMLElement>('.chat-markdown')) {
        if (isAssistantRoot(root)) touched.add(root);
        else forget(root);
      }
      continue;
    }
    if (record.type === 'childList') {
      for (const node of record.removedNodes) {
        if (!(node instanceof Element)) continue;
        removed = true;
        // React removed or moved a source block: drop its mirror at once and
        // show the block wherever it lands; its new root formats it again.
        unformat(node);
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (isAssistantRoot(node)) touched.add(node);
        for (const root of node.querySelectorAll<HTMLElement>(ROOT_SELECTOR)) touched.add(root);
      }
    }
    if (record.type === 'attributes' && record.attributeName === 'dir') {
      for (const desc of el.querySelectorAll<HTMLElement>(ROOT_SELECTOR)) {
        markAllDirty(desc);
        touched.add(desc);
      }
    }
    const root = el.closest<HTMLElement>('.chat-markdown');
    if (!root || !isAssistantRoot(root)) continue;
    const source = el.closest(`[${SOURCE_ATTR}]`);
    if (source) {
      dirty.add(source);
    } else if (record.type === 'attributes') {
      if (el === root) {
        if (record.attributeName === 'dir') markAllDirty(root);
      } else {
        for (const block of topBlocks(root)) if (el.contains(block)) dirty.add(block);
      }
    }
    touched.add(root);
  }
  if (removed) pruneRoots();
  // A page change can move or hide the chat column without touching a message.
  if (foreign) schedule(...touched);
});

const applyEnabled = (): void => {
  html.classList.toggle(DISABLED_CLASS, !enabled);
  toggleButton.setAttribute('aria-pressed', String(enabled));
  toggleButton.title = `Clausewise formatting: ${enabled ? 'on' : 'off'} (Alt+Shift+C)`;
};

const setEnabled = (next: boolean): void => {
  enabled = next;
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Storage may be unavailable; the toggle still works for this page.
  }
  applyEnabled();
  if (enabled) {
    reconcileAll();
  } else {
    for (const root of roots.keys()) unformatRoot(root);
  }
};

const toggle = (): void => setEnabled(!enabled);

const toggleButton = doc.createElement('button');
toggleButton.type = 'button';
toggleButton.className = 'cw-toggle';
toggleButton.textContent = 'Cw';
toggleButton.setAttribute('aria-label', 'Toggle Clausewise formatting');
toggleButton.addEventListener('click', toggle);

const setStyle = (name: string, value: string): void => {
  if (toggleButton.style.getPropertyValue(name) !== value)
    toggleButton.style.setProperty(name, value);
};

// Top-right corner of the chat column, under its header: clear of the
// composer below and of the diff and file panels beside the column. Hidden
// while no chat column shows, as on Settings or with a maximized panel.
let placedColumn: Element | null = null;
let placedHeader: Element | null = null;
const placeToggle = (): void => {
  const column = placedColumn?.isConnected ? placedColumn : null;
  const box = column?.closest('[inert], [data-chat-column-maximized-away="true"]')
    ? null
    : column?.getBoundingClientRect();
  const hide = !box || box.width <= 0;
  if (toggleButton.hidden !== hide) toggleButton.hidden = hide;
  if (!box || hide) return;
  const header = placedHeader?.isConnected ? placedHeader.getBoundingClientRect() : null;
  // A collapsed header (height 0) reports no useful bottom edge.
  const top = header && header.height > 0 ? header.bottom : box.top;
  setStyle('--cw-toggle-top', `${Math.round(top + 8)}px`);
  setStyle('--cw-toggle-right', `${Math.round(html.clientWidth - box.right + 16)}px`);
};
const columnObserver = new ResizeObserver(placeToggle);
const followColumn = (): void => {
  const column = doc.querySelector('[data-chat-column]');
  const header = column?.querySelector('[data-chat-header]') ?? null;
  if (column !== placedColumn || header !== placedHeader) {
    columnObserver.disconnect();
    for (const el of [column, header]) if (el) columnObserver.observe(el);
    placedColumn = column;
    placedHeader = header;
  }
  placeToggle();
};

window.addEventListener(
  'keydown',
  (event) => {
    if (
      !event.isComposing &&
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      event.code === 'KeyC' &&
      !event.repeat
    ) {
      event.preventDefault();
      event.stopPropagation();
      toggle();
    }
  },
  true
);

const start = (): void => {
  doc.body.append(toggleButton);
  applyEnabled();
  mutationObserver.observe(doc.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    // Content-bearing attributes only; style and hover churn never re-layout.
    attributeFilter: [
      'data-streaming',
      'data-message-role',
      'dir',
      'class',
      'href',
      'src',
      'title',
      'checked',
      'disabled',
      'value',
      'start',
      'aria-checked',
      'aria-label',
      'data-state',
      'open',
      'data-wrap',
      'aria-expanded',
      'inert',
      'data-chat-column-maximized-away'
    ]
  });
  doc.fonts?.addEventListener('loadingdone', checkFonts);
  void doc.fonts?.ready.then(checkFonts);
  window.addEventListener('resize', placeToggle);
  followColumn();
  reconcileAll();
};

if (doc.body) start();
else doc.addEventListener('DOMContentLoaded', start, { once: true });
