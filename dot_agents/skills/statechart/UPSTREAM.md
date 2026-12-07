# Upstream

Adapted from [pstack/statechart](https://github.com/cursor/plugins/tree/b87eb865a58305cf57ce461ee02dec56ce4166bd/pstack/skills/statechart) at commit `b87eb865a58305cf57ce461ee02dec56ce4166bd`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: shared manual invocation metadata for Claude Code and Codex, temporary file location, tool prerequisites, T3 Code chart display, and chezmoi executable file naming. The CLI, renderer reference, and upstream tests are unchanged.

Invoke with `/statechart` in Claude Code or `$statechart` in Codex. In T3 Code use the current harness's skill invocation; in Antigravity, explicitly request the statechart skill.

## Local verification

The installed launcher passed live TLC checks for the upstream `Counter` and `CounterAction` fixtures. The selected upstream CLI, chart, corpus, Lean replay and pipeline tests on Node 26.14.0 reported 277 passes, 51 skips and one failure: Node printed an extra stack trace when a view module threw `null`. The same test passed on Node 24.23.0 with `mise exec node@24 -- node --test --test-name-pattern='a view module that throws null' test/cli.test.ts` from the installed `scripts/` directory. For diagnostic parity, run the launcher through `mise exec node@24 --`. Live Lean extraction was not run; the pinned Lean toolchain installs on demand.
