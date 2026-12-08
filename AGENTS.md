# Chezmoi maintenance

This checkout is the source state; applications read the installed files under
the user's home. Before applying a change, compare its source and live config
with `chezmoi diff` for the affected paths. Preserve live edits in the source,
then apply only the reviewed paths. Keybindings and workspace assignments are
user-owned behavior; preserve them during visual changes.

# Rice changes

Read [the rice guide](dot_config/rice/README.md) before changing palette
generation, app adapters, fonts, transparency, or browser styles. It owns the
current workflow and application limitations. Edit templates and central
settings, then regenerate outputs through `rice`; generated themes are runtime
files. Palette approval belongs to the user, including after regeneration.

For prior decisions or regression evidence, consult the relevant sections of
[RICE.json](RICE.json). It is chronological: later follow-up decisions supersede
earlier requirements and version-specific findings need rechecking against the
installed app. Record new decisions, verification and remaining work there at
handoffs.

For controller changes, run `python3 -m unittest discover -s tests/rice`.
Keep lifecycle and preservation regressions on the public CLI seams documented
in `RICE.json`; disposable HOME/XDG fixtures keep tests off the live desktop.

For transparency changes, verify the composited desktop as well as app output.
An app screenshot can contain correct alpha while an opaque decoration behind
the window hides the wallpaper. Native background alpha is preferred so text
stays opaque; the guide describes the compositor fallbacks.
For native UI automation, verify the target control has keyboard focus before
pressing Return; window focus alone does not establish DevTools focus.

For browser-style changes, verify the actual Helium profile with its installed
Stylus and Dark Reader settings. The controller suite proves rendering and
transactions, while native UI checks establish selector coverage and extension
behavior. Preserve existing styles and exclusions through extension UIs and
export/merge/import flows; browser profile databases remain private runtime data.

# T3 Code Clausewise

`dot_local/lib/t3code_clausewise/` builds a Clausewise overlay into T3 Code's
desktop frontend; `t3code-nightly-desktop.service` runs the sync before each
start. The sync only reads `/opt/t3code-nightly-bin/resources/app.asar` and
`~/proj/clausewise`; it writes `~/.local/share/t3code-clausewise` and
`customFrontend` in T3 Code's desktop settings. Never edit those two inputs.

| Rule | Enforced by |
| --- | --- |
| Only `unformat` drops a mounted mirror and restores its source's `data-cw-source`, `aria-hidden` and `data-thread-find-ignore`; only `forget` drops a root. Every DOM transition (removal, move, role change, toggle, resize, font load, reveal) goes through them. | `lifecycle`, role-change and toggle tests in `tests/t3code_clausewise/overlay.test.ts` |
| T3 Code's copy, citation, thread find and read-aloud walkers read each formatted block once. Blocks they or popovers need (task checkboxes, footnotes, popover triggers, nested Markdown) stay raw through `KEEP_RAW` and `BARRIERS`. | `reading the formatted message`, footnote, task-list and popover tests in `overlay.test.ts` |
| Rows keep every source character, no-break spaces included, and atoms (code, links, media, controls) stay whole at every width. A block Clausewise rejects stays raw until it changes; a block with no width yet formats once shown. | no-break space, `atoms`, chapter corpus, failed-layout and closed-`details` tests in `overlay.test.ts` |
| A proxy forwards input to its original and cancels its own native default only when the forwarded event reproduces it (click, Enter, Space on a button) or the original cancels. | key and mouse tables in `overlay.test.ts` |
| File coordination uses kernel guarantees: `flock(2)` on a `.sync.lock` that is never deleted, rename swaps recovered under the lock, and one archive identity from header read to last byte. | lock, interrupted-swap and overlay-failure tests in `sync.test.ts`; archive replacement test in `asar.test.ts` |
| Tests drive the built bundle, the CLI or an archive file. No export, global or flag exists only for tests. A process test waits on output (a lock holder prints `locked`), never on two unsynchronized starts. | review with the `test-audit` skill |
| Every check below runs from this checkout and passes before a commit. | the commands below |

```sh
bun test tests/t3code_clausewise
~/proj/clausewise/node_modules/@typescript/native/bin/tsc -p tests/t3code_clausewise
systemd-analyze --user verify dot_config/systemd/user/t3code-nightly-desktop.service
```

The overlay tests build the bundle against the Clausewise checkout at
`CLAUSEWISE_DIR` (default `~/proj/clausewise`) and load its jsdom. After
`chezmoi apply`, `t3code-clausewise-sync --check` exits 0 when the live
frontend is current; restart the service after a `t3code-nightly-bin` upgrade.
