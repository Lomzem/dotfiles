---
name: interrogate
description: "Use for 'interrogate', 'adversarial review', 'multi-model review', 'challenge this', 'stress test this code', 'find blind spots', or 'tear this apart'. Adversaries try to break a change or design, and only findings proven by a run survive."
disable-model-invocation: true
---

# Interrogate

Adversaries try to break a change or a design. A finding survives only when a run proves it. Report the findings. Do not apply fixes.

## Frame

The scope is what the user names. Otherwise it is the branch diff from its merge base with the base branch, through the working tree.

Restate the intent concisely in plain language from the user's message, the commits, and the PR description. Ask the user when the intent is unclear.

## Fan out

Check `orchestrator_capabilities` once per thread, then fan out 2-3 independent adversaries in parallel via T3 `delegate_task` (`mode: "async"`, `isolation: "worktree"`):

- Default panel (matching `~/.agents/global-instructions.md`): `gpt-6.2-sol` at `reasoningEffort: xhigh` (Codex), `claude-opus-5-5` at `effort: high` (Claude via `t3-usage`), and `gemini-4-neon` (Antigravity). If a provider is unavailable, run at least two distinct available vendors and note the omission.
- **Uncommitted edits:** T3 `isolation: "worktree"` starts from `HEAD` and excludes uncommitted edits. When uncommitted edits are in scope, write `git diff HEAD` (plus any untracked in-scope files) to `/tmp/interrogate-<slug>/scope.patch` before fanning out, and instruct each adversary to apply that patch inside its own disposable worktree before running repros.
- Give each adversary the scope, the restated intent, an instruction not to spawn subagents, and this brief:

> Break this change. Prove each finding with a run against the real code, such as a failing test, a repro script, or command output that shows the wrong behavior. For a design or plan, run a prototype or probe the current tree. Keep repro scripts inside your own disposable worktree or `/tmp`; never edit the parent checkout. Report each finding with a title, the exact command, the output it printed, and the output the intent requires. Leave out anything you did not run. That covers style, naming, structure, and risks that need a future change to matter. No findings is a valid result.

Follow T3 async wakeup; do not poll `task_status`.

## Verify

Rerun each reported finding's command yourself against the real tree per [Prove It Works](../../principles/prove-it-works.md). Keep a finding only when the output reproduces the failure and the failure breaks the intent. Drop unproven findings. Merge findings that share a root cause.

Adversaries find different failures, so keep every verified finding across all adversaries rather than choosing one adversary's list. Clean up `/tmp/interrogate-<slug>/` when done.

## Output

- **Intent:** the plain-language restatement.
- **Findings:** for each verified finding, the command, its output, how it breaks the intent, and which adversaries found it. Say "no verified findings" when none survive.
- **Dropped:** for each adversary, the count of dropped findings and why.
