# Upstream

Adapted from [pstack/statechart](https://github.com/cursor/plugins/tree/b87eb865a58305cf57ce461ee02dec56ce4166bd/pstack/skills/statechart) at commit `b87eb865a58305cf57ce461ee02dec56ce4166bd`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: shared manual invocation metadata for Claude Code and Codex, temporary file location, tool prerequisites, T3 Code chart display, and chezmoi executable file naming. The CLI, renderer reference, and upstream tests are unchanged.

Invoke with `/statechart` in Claude Code or `$statechart` in Codex. In T3 Code use the current harness's skill invocation; in Antigravity, explicitly request the statechart skill.
