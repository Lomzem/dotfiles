# Upstream

Adapted from [pbakaus/impeccable](https://github.com/pbakaus/impeccable/tree/e133001fee028d577d3640aecc107f4d6805cf34/.agents/skills/impeccable) at release `skill-v4.12.1` (commit `e133001fee028d577d3640aecc107f4d6805cf34`). Copyright Paul Bakaus; see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

Local adaptations:
- Installed from the `.agents/skills/impeccable` build into the shared global `~/.agents/skills/impeccable` directory used across Claude Code (`~/.claude/skills`, `~/.claude_team/skills`), Codex (`~/.agents/skills`), and Antigravity (`~/.gemini/config/skills`).
- Kept strict Agent Skills spec frontmatter (`name`, `description`, `metadata.version`) and nested Codex `agents/` sidecars so the single copy validates across all three hosts.
- Rewrote project-relative `.agents/skills/impeccable/scripts` launcher references to `~/.agents/skills/impeccable/scripts` so the global install resolves from any project working directory.

Invoke in Claude Code or Antigravity with `/impeccable` (or auto-load on UI tasks), and in Codex with `$impeccable`.
