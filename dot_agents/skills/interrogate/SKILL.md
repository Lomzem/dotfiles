---
name: interrogate
description: "Use for 'interrogate', 'adversarial review', 'multi-model review', 'challenge this', 'stress test this code', 'find blind spots', or 'tear this apart'. Adversaries try to break a change or design, and only findings proven by a run survive."
disable-model-invocation: true
---

# Interrogate

Requires T3 Code orchestration (`orchestrator_capabilities` and `delegate_task`) for multi-vendor worktree adversaries. If T3 tools are absent, report that prerequisite before starting and ask whether to run inline or stop.

Adversaries try to break a change or a design. A finding survives only when a run proves it. Report the findings. Do not apply fixes.

## Frame

The scope is what the user names. Otherwise it is the branch diff from its merge base with the base branch, through the working tree.

Restate the intent concisely in plain language from the user's message, the commits, and the PR description. Ask the user when the intent is unclear.

## Fan out

Resolve available models from `orchestrator_capabilities` once per thread, then fan out 2-3 independent adversaries in parallel via T3 `delegate_task` (`mode: "async"`, `isolation: "worktree"`):

- Default panel (matching `~/.agents/global-instructions.md`): GPT-6.1 Sol (`reasoningEffort: xhigh`, Codex), latest Claude Opus (`effort: high`, Claude via `t3-usage`), and latest Gemini Neon (`high`, Antigravity). If a user-named provider is unavailable, report it and stop rather than substituting. For default panels when a provider is unavailable, run at least two distinct available vendors and note the omission.
- **Uncommitted edits in scope:** T3 `isolation: "worktree"` starts from `HEAD` and excludes uncommitted edits. When uncommitted edits are in scope:
  1. Write tracked in-scope changes with `git diff --binary HEAD -- <in-scope paths> > /tmp/interrogate-<slug>/scope.patch` (omit `-- <in-scope paths>` only when the whole working tree is in scope).
  2. Copy any untracked in-scope files into `/tmp/interrogate-<slug>/untracked/`, preserving relative paths.
  3. Instruct each adversary to run `git apply --check /tmp/interrogate-<slug>/scope.patch && git apply /tmp/interrogate-<slug>/scope.patch` only when `scope.patch` is non-empty, and then copy `/tmp/interrogate-<slug>/untracked/` into its own worktree before running repros.
- **Throwaway repro authorization:** Invoking `interrogate` authorizes every adversary (including GPT-6.1 Sol) to apply `scope.patch`, copy in-scope untracked files, and write throwaway repro scripts or failing tests strictly inside its own disposable worktree or `/tmp`. Edits to the parent checkout or shipped production files remain prohibited.
- Give each adversary the scope, the restated intent, an instruction not to spawn subagents, and this brief:

> Break this change. Prove each finding with a run against the real code, such as a failing test, a repro script, or command output that shows the wrong behavior. For a design or plan, run a prototype or probe the current tree. Applying the provided scope patch and writing throwaway repro scripts inside your own disposable worktree or `/tmp` is authorized for this audit; never edit the parent checkout. Report each finding with a title, the exact command, the output it printed, and the output the intent requires. Leave out anything you did not run. That covers style, naming, structure, and risks that need a future change to matter. No findings is a valid result.

Follow T3 async wakeup; do not poll `task_status`.

## Verify

Rerun each reported finding's command yourself against the real tree per [Prove It Works](~/.agents/principles/prove-it-works.md). Keep a finding only when the output reproduces the failure and the failure breaks the intent. Drop unproven findings. Merge findings that share a root cause.

Adversaries find different failures, so keep every verified finding across all adversaries rather than choosing one adversary's list. Clean up `/tmp/interrogate-<slug>/` when done.

## Output

- **Intent:** the plain-language restatement.
- **Findings:** for each verified finding, the command, its output, how it breaks the intent, and which adversaries found it. Say "no verified findings" when none survive.
- **Dropped:** for each adversary, the count of dropped findings and why.
