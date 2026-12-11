---
name: arena
description: "Spawn N parallel candidates at the same task, pick a base, graft the strongest parts of the losers into it. Use for /arena, 'arena this', 'throw it in the arena', or when one attempt at a non-trivial artifact would lock in the wrong shape."
disable-model-invocation: true
---

# Arena

Requires T3 Code orchestration (`orchestrator_capabilities` and `delegate_task`) for cross-provider runs or worktree isolation. If T3 tools are absent, report that clearly before starting and ask whether to run single-provider native subagents or stop.

Track the six phases (Frame, Fan out, Cross-judge, Pick, Graft, Verify) before launching anything.

## Phase A: Frame

Every candidate gets the same prompt, so the prompt is the contract.

1. State the artifact each candidate is producing.
2. Derive the rubric: 3-6 concrete gradeable criteria for what success looks like on *this* task. The rubric is the picker's tool in Phase D. Candidates only see the task.
3. Resolve candidate models from `orchestrator_capabilities` following `~/.agents/global-instructions.md`:
   - For coding tasks, choose two of GPT-6.3 Astra (Codex, `reasoningEffort: high`), latest Gemini Neon (Antigravity, `high`), and latest Claude Opus (`effort: high`, run `t3-usage` first to pick `providerInstanceId`). When exploring distinct design directions, use all three.
   - For design-only or read-only artifacts (or when the user approved Sol code for this task), add GPT-6.1 Sol (`reasoningEffort: xhigh`, Codex).
   - Keep at least two runners. If a user-named provider or model is unavailable, report it and stop rather than substituting unasked. For default seats when a provider is unavailable, say so and proceed with available providers or repeat one with distinct framing.
4. Isolate each candidate per [Separate Before Serializing Shared State](~/.agents/principles/separate-before-serializing-shared-state.md):
   - **Git repositories:** Use `delegate_task` with `isolation: "worktree"`. Remember `isolation: "worktree"` starts from `HEAD` and excludes both unstaged and staged edits; commit required base state first, or write tracked base edits with `git diff --binary HEAD > /tmp/arena-<slug>/base.patch` and instruct each candidate to run `git apply --check /tmp/arena-<slug>/base.patch && git apply /tmp/arena-<slug>/base.patch` in its worktree before starting. T3 allocates each worktree path after spawn, so do not pre-assign a path in the brief.
   - **Non-code artifacts:** Pre-assign disjoint `/tmp/arena-<slug>/candidate-<n>/` output directories.

## Phase B: Fan out

Launch all N delegates in one parallel batch via `delegate_task` (`mode: "async"`), or use the native subagent tool when a candidate is same-provider with no extra settings and no worktree isolation. Give every candidate a closed brief with the task, paths to shared grounding, its output target (worktree for git repos, `/tmp/arena-<slug>/candidate-<n>/` for non-code), an instruction not to spawn subagents, and a request for a short rationale naming the alternatives it considered and rejected plus its worktree path and diff summary. Follow T3 async wakeup; do not poll `task_status`.

If a candidate produces no output or fails, proceed with N-1 and note the dropout.

## Phase C: Cross-judge

After all Phase B candidates complete, prepare neutral, anonymized candidate packages under `/tmp/arena-<slug>/judge/candidate-<n>/` (copy each candidate's diff/files and rationale without provider or model names so the judge scores blind for both code and non-code runs).

Launch one read-only judge via `delegate_task` from a vendor different from the parent:

- When parent is Antigravity or Claude: GPT-6.1 Sol (`reasoningEffort: xhigh`, Codex).
- When parent is Codex: latest Claude Opus (`effort: high` via `t3-usage`) or latest Gemini Neon (Antigravity, `high`).
- If no other vendor is available, skip the judge and say so.

The judge scores each candidate by neutral label (`candidate-1`, `candidate-2`, ...) on each rubric criterion and recommends a base.

## Phase D: Pick a base

Read every candidate end to end before picking. Score each against the rubric criterion by criterion, not on holistic feel, and compare with the cross-judge when Phase C ran one. Agreement on the base confirms the pick. Disagreement means one of you is biased or the rubric was ambiguous; read both rationales before deciding.

Pick the base a future maintainer can extend most easily without breaking invariants. When two feel tied, prefer the cleaner boundary or smaller surface per [Laziness Protocol](~/.agents/principles/laziness-protocol.md).

## Phase E: Graft

Walk each losing candidate once more for what is worth porting into the base, usually one or two ideas per candidate, not most of it. Fold each graft in by hand per [Redesign from First Principles](~/.agents/principles/redesign-from-first-principles.md) so the result stays coherent under one mental model. Do not paste mechanically.

If the candidates converge on one shape, note the convergence and ship the consensus shape with no graft. If they wildly diverge, Phase A was under-specified; reframe and re-run rather than averaging the divergence.

## Phase F: Verify

Verify the synthesized artifact directly per [Prove It Works](~/.agents/principles/prove-it-works.md). If verification finds a problem the arena missed, either Phase A was wrong (re-frame and re-run) or a candidate caught it and you missed the graft (return to Phase E). Clean up temporary `/tmp/arena-<slug>/` files after the validated result lands.

## Outputs

One synthesized artifact, plus a short synthesis note naming:
- The chosen base and why
- The cross-judge's verdict (or that Phase C was skipped)
- Each graft and its source candidate
- What was rejected and why
- Any convergence or dropouts
- The verification result
