# Upstream

Adapted from [pstack/interrogate](https://github.com/cursor/plugins/tree/4d5593ed7f5d978ab643800443aad3d8c131d289/pstack/skills/interrogate) at commit `4d5593ed7f5d978ab643800443aad3d8c131d289`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: Adapted from Cursor `Task` and `in-your-own-words` to T3 Code `delegate_task`, explicit patch handling for uncommitted edits under `isolation: "worktree"`, and local multi-vendor panel routing.

Invoke in Claude Code with `/interrogate` or in Codex with `$interrogate`. Installed in the shared global `~/.agents/skills` directory used across harnesses.
