# Upstream

Adapted from [pstack/architect](https://github.com/cursor/plugins/tree/4d5593ed7f5d978ab643800443aad3d8c131d289/pstack/skills/architect) at commit `4d5593ed7f5d978ab643800443aad3d8c131d289`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: enabled implicit model invocation (removed `disable-model-invocation: true` and Codex manual-only policy) so agents can load `architect` automatically before non-trivial design changes, and gated `arena` behind a suggestion so an auto-loaded `architect` does not spawn manual multi-agent runs unasked.

Invoke in Claude Code with `/architect` or in Codex with `$architect`. Installed in the shared global `~/.agents/skills` directory used across harnesses.
