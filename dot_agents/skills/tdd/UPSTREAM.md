# Upstream

Adapted from [pstack/tdd](https://github.com/cursor/plugins/tree/4d5593ed7f5d978ab643800443aad3d8c131d289/pstack/skills/tdd) at commit `4d5593ed7f5d978ab643800443aad3d8c131d289`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: enabled implicit model invocation (removed `disable-model-invocation: true` and Codex manual-only policy) so agents can load `tdd` automatically when a bug has a cheap local test target. The workflow is unchanged.

Invoke in Claude Code with `/tdd` or in Codex with `$tdd`. Installed in the shared global `~/.agents/skills` directory used across harnesses.
