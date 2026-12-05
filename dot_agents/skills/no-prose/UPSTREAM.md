# Upstream

Adapted from pstack's [no-prose skill](https://github.com/cursor/plugins/blob/a0ddd1a6e4d568ff68fd6a7c3612192808f19c8e/pstack/skills/no-prose/SKILL.md) and [eval playbook](https://github.com/cursor/plugins/blob/a0ddd1a6e4d568ff68fd6a7c3612192808f19c8e/pstack/skills/poteto-mode/playbooks/eval.md) at `a0ddd1a6e4d568ff68fd6a7c3612192808f19c8e`. The upstream MIT notice is in [LICENSE](LICENSE).

The skill uses the local engineering principle for enforcement and carries a provider-neutral ablation procedure. Invoke it by name in T3 Code with `$no-prose` for Codex or `/no-prose` for Claude Code and Antigravity.

On 2026-12-04, T3 Code delegated runs on Claude Sonnet 5.5 and Codex GPT-6.2 Sol opened the shared `SKILL.md` after the named request and correctly classified three fixture rules. A Claude edit run removed redundant prose, checked the new title length limit through the CLI, and kept a finance approval rule. These runs used the direct-read fallback. The full ablation procedure was outside the fixture's scope. Antigravity's installed skill files matched the source. Gemini Neon had no weekly quota for a live run.
