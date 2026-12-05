---
name: no-prose
description: Audit agent instructions, replace enforceable rules with checks, and use blinded trials to decide which prose to keep.
disable-model-invocation: true
---

# No prose

Use the files or directories the caller names. Otherwise use the repository root. For a read-only audit, finish after the inventory and recommendations.

## Inventory

Find agent-facing instructions in scope, including root and nested instruction files, rules, skills, and architecture or spec docs they reference. For a multi-file audit, record bytes per file and in total before and after edits.

Classify each claim using the current code and checks. Identify claims already enforced, claims that can be enforced, and claims that require judgment. Cite the source or check behind each classification.

## Enforce and prune

Read [Encode Lessons in Structure](~/.agents/principles/encode-lessons-in-structure.md) before pruning.

1. Remove claims the code, types, commands, or existing checks already express. Trace operational, security, and policy guardrails to enforcement before removing them.
2. For a rule that needs enforcement, add the smallest suitable type, runtime check, lint, or test within scope. Demonstrate that a representative violation fails and a valid case passes. Then delete the replaced prose. Keep the rule if its enforcement is outside scope or unverified.
3. Keep essential judgment in the instructions that need it. Move task-specific guidance into an existing on-demand skill or path-scoped rule when one fits.

If nothing remains, or one short file contains only essential operational or policy guardrails, report the changes and checks. If discretionary prose remains, use the [blinded ablation procedure](ABLATION.md) before deciding which text to remove. Report any decision the evidence leaves open.
