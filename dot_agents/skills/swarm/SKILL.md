---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
disable-model-invocation: true
---

# Swarm

Requires T3 Code orchestration (`orchestrator_capabilities` and `delegate_task`) for cross-provider runs, custom model options, or worktree isolation. For same-provider read-only fan-out with no extra settings, use the harness's native subagent tool per T3 rules; if T3 tools are absent when cross-provider or worktree isolation is required, stop and report that prerequisite.

Track the four phases (Frame, Fan out, Aggregate, Report) before launching anything.

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape: partition into disjoint slices, race N workers on identical briefs, or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or `best-of` before spawning.
3. Resolve worker models from `orchestrator_capabilities` following `~/.agents/global-instructions.md`:
   - Read-only research, scouting, auditing, or verification slices: GPT-6.1 Sol at `reasoningEffort: high` (use GPT Luna at `reasoningEffort: xhigh` only when the user asks for it or approves high-volume bulk sharding).
   - For code-editing slices, use GPT-6.3 Astra (Codex, `reasoningEffort: high`), latest Gemini Neon (Antigravity), or latest Claude Opus at `effort: high` (run `t3-usage` first to pick `providerInstanceId`).
   - For a model race, name each arm's provider and model up front. Never substitute an explicitly named unavailable provider.
4. Isolate writes:
   - Read-only workers: use `isolation: "shared"` and do not edit the checkout while any shared worker is running.
   - Writing workers: use `isolation: "worktree"` (note it starts from `HEAD` and excludes uncommitted edits) or disjoint `/tmp/swarm-<slug>/slice-<n>/` paths.
   - When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order). The worker records both in its result.

## Phase B: Fan out

Launch all N workers in one parallel batch via `delegate_task` (`mode: "async"`, or native subagents when same-provider and shared with no extra settings). Do not poll `task_status`; end your turn and let completion wake you.

Every brief stands alone and instructs the worker not to spawn subagents. Include:
- Goal and scope
- Exact slice or race arm
- How to verify
- What to report: `PASS`, `ISSUES`, or `BLOCKED` with concrete evidence (`file:line`, quotes, command output). A worker that proves a defect reports `ISSUES` and lists every defect it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop any result that omits the SHAs or measurement method required by its brief, and respawn that worker once. After a second miss, record a gap. A gap never counts as a pass.

- For coverage, every required slice needs a result.
- For a race, apply the selection rule declared up front (`first pass`, `rank all`, or `best-of`).
- Do not paste raw worker dumps.

## Phase D: Report

Return one consolidated in-chat report with:
- Result table
- Issue one-liners with evidence
- Gaps or dropouts
- The race rule when used
