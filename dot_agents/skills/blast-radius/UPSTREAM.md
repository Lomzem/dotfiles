# Upstream

Adapted from [pstack/blast-radius](https://github.com/cursor/plugins/tree/4d5593ed7f5d978ab643800443aad3d8c131d289/pstack/skills/blast-radius) at commit `4d5593ed7f5d978ab643800443aad3d8c131d289`. Copyright 2026 Lauren Tan; see [LICENSE](LICENSE).

Local adaptations: removed references to unported `how`/`why` skills, replaced the `unslop` reference with direct concise-writing guidance, enabled implicit model invocation, and gated `arena` behind a suggestion so an auto-loaded `blast-radius` does not spawn manual multi-agent runs unasked.

Invoke in Claude Code with `/blast-radius` or in Codex with `$blast-radius`. Installed in the shared global `~/.agents/skills` directory used across harnesses.
