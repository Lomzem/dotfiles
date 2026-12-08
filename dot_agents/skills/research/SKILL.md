---
name: research
description: Delegate research to GPT-6.1 Sol (xhigh) to preserve parent context, then return unslopped cited findings.
disable-model-invocation: true
---

# Research

Offload research to a fresh, read-only GPT-6.1 Sol delegate at `reasoningEffort: xhigh` so the top-level agent saves its context window and usage, then run the final human-facing output through `unslop`.

## 1. Frame

Extract the question, scope, and constraints from the conversation. Keep parent context clean: inspect only what is needed to name starting paths or constraints for the brief, and leave reading, searching, and verification to the delegate. Ask one concise question only when a missing constraint would change what the delegate investigates.

Done when the question, scope, constraints, and a checkable completion criterion are fixed.

## 2. Delegate

Launch one fresh, read-only GPT-6.1 Sol delegate at `reasoningEffort: xhigh`:

- **Another model, another effort, or cross-provider in T3 Code.** Resolve the GPT-6.1 Sol model via `orchestrator_capabilities` once per thread, then call `delegate_task` with `role: "research"`, `mode: "async"`, `isolation: "shared"`, and `reasoningEffort: "xhigh"`. End the turn and let completion wake you. Keep the shared checkout unmodified while the delegate runs.
- **Already running on GPT-6.1 Sol at `reasoningEffort: xhigh` in Codex.** Spawn a fresh-context, read-only subagent with `spawn_agent` and wait for it so parent context stays clean.
- **GPT-6.1 Sol at `xhigh` or delegation unavailable.** Stop, report the missing prerequisite, and ask whether to run inline. Never substitute another model or silently spend parent context on inline legwork.

Give the delegate a standalone closed brief covering:

- The exact question, scope, and known constraints.
- Read-only research performed directly without spawning subagents.
- Verification against **primary sources** (source code, official docs, specs, first-party APIs, command output).
- A compact, cited return (`file:line`, URL, quote, or command output for every claim), explicit gaps or blockers, and options for any open decision.
- A checkable completion criterion: every sub-question answered with primary-source citations or marked blocked with the reason.

Done when the delegate returns a cited report matching the brief. If a key claim lacks a primary-source citation, run one targeted follow-up delegate before reporting.

## 3. Report and unslop

Distill the delegate's findings into a clear answer for the human. Present findings inline in chat by default, or write one Markdown file when the user explicitly asks for a file.

Read `~/.agents/skills/unslop/SKILL.md` and apply every applicable rule to the full final output before sending or saving it. Preserve exact citations, file paths, quotes, commands, and numbers.

Done when every claim carries its citation, open gaps are named, and the full output passes all applicable `unslop` rules.
