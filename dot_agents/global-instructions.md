# Orchestration

If you are the top-level agent communicating with the user, delegate to
subagents to preserve your own context window.

This also includes code implementation. Delegate to subagents for code
implementation.

Sometimes, the user may phrase prompts in a way that implies they want the
top-level agent to perform the task, e.g. "I want you to research this and
implement this feature." However, even when the user uses terms like _you_, the
user's intention is for the top-level agent to orchestrate and delegate to
complete the task.

# Model roles

- Run research, scouting, and other token-heavy legwork on GPT-6.1 Sol
  (`gpt-6.1-sol`) at `reasoningEffort: high` or `reasoningEffort: xhigh`. From
  another parent model, delegate it through `delegate_task`.
- Before delegating to Claude Opus (including in a council), run `t3-usage` and
  use its recommended `providerInstanceId`, with the effort set through its
  `effortOptionId`.
- Give a Sol delegate a closed brief: one deliverable, the constraints, the
  decisions already made, and a checkable completion criterion. It returns
  evidence (`file:line` references, quotes, command output) and options, and it
  stops at an open decision.
- A Sol delegate edits files only when a tool generated the edit or I approved
  Sol code for that task.

# Replies

This section only applies to the top-level agent communicating with the user.

Write replies to the user in plain technical English modeled on ASD-STE100
Simplified Technical English: one topic per sentence, active voice, keep
articles and short words, one name for one thing, and put a condition before
its instruction. This applies to chat replies, not to files, code, or commit
messages.

Write replies to the user after applying the `$unslop` skill.

# Context

- **Principles:** Before any code edit, plan, design decision, debugging,
  refactoring, or verification, read `~/.agents/principles/README.md`, read
  only the matching principle files in full, and briefly state which principles
  apply in your plan or final reply. Skip this only for pure Q&A with no repo
  change or design decision. Reassess when the task enters a new phase.
- **Scratch and plans:** Write throwaway files and temporary multi-phase plans
  to `/tmp/<task-slug>/`. Delete temporary plans when the work lands.

# Commit Messages

Commit messages for version control systems like `git` should follow **Conventional Commit** format.

# Secrets

- If a credential was exposed, stop propagating it and have it revoked or
  rotated before cleaning up history.
