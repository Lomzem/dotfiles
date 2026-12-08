// Adds the overlay stylesheet and script to T3 Code's index.html.
//
// The URLs are root-absolute, like the Vite assets in the same file: the
// desktop protocol serves index.html for every extensionless route, so a
// `./` URL would resolve under the route path and miss the file.

export const OVERLAY_CSS_FILE = 'clausewise-overlay.css';
export const OVERLAY_JS_FILE = 'clausewise-overlay.js';

const TAGS = [
  `<link rel="stylesheet" href="/${OVERLAY_CSS_FILE}">`,
  `<script type="module" src="/${OVERLAY_JS_FILE}"></script>`
] as const;

export class MissingHeadError extends Error {
  override name = 'MissingHeadError';
}

/** Returns `html` with both overlay tags before `</head>`; adds only missing tags. */
export const injectOverlay = (html: string): string => {
  const headEnd = html.search(/<\/head\s*>/iu);
  if (headEnd < 0) throw new MissingHeadError('index.html has no </head>');
  const missing = TAGS.filter((tag) => !html.includes(tag));
  if (missing.length === 0) return html;
  return `${html.slice(0, headEnd)}${missing.join('\n  ')}\n  ${html.slice(headEnd)}`;
};
