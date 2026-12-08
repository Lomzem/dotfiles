# Model roles

- Run research, scouting, and other token-heavy legwork on GPT-6.1 Sol (`gpt-6.1-sol`) at `reasoningEffort: xhigh`. From another parent model, delegate it through `delegate_task` and keep quick lookups inline.
- Before delegating to Claude Opus (including in a council), run `t3-usage` and use its recommended `providerInstanceId`, with the effort set through its `effortOptionId`, unless I named a specific instance.
- Give a Sol delegate a closed brief: one deliverable, the constraints, the decisions already made, and a checkable completion criterion. It returns evidence (`file:line` references, quotes, command output) and options, and it stops at an open decision.
- A Sol delegate edits files only when a tool generated the edit or I approved Sol code for that task.

# Workflow

- Proceed on reversible work without asking; pause only for irreversible actions (force-push, deploys, data deletion, external messages). Push back directly when an idea does not earn its place.
- When a fork can be settled by running code, prototype it instead of asking. Use `architect` across module boundaries, `blast-radius` before risky shared edits, and `tdd` when a bug has a cheap local regression test.
- Keep multi-agent and explicit-request skills manual (such as `swarm`, `arena`, `interrogate`, `no-comments`, `grill-me`, `sharpen`, `correct`); suggest them when a task fits rather than running them unasked. If the user names a manual skill (for example `$name` or `/name`) and the harness did not dispatch it, read `~/.agents/skills/<name>/SKILL.md` directly and follow it.
- Never hand the user a check you can run yourself. Label unmeasured claims as inferred or guess.

# Pull requests

- Council members: Claude Opus at `high`, GPT-6.1 Sol at `xhigh`, Gemini Neon at `high`.
- When a `full-send` or `full-stop` request also says "council", the review step runs `council` in place of `sol-loop`.

# Replies

- Write replies to the user in plain technical English modeled on ASD-STE100 Simplified Technical English: one topic per sentence, active voice, keep articles and short words, one name for one thing, and put a condition before its instruction. This applies to chat replies, not to files, code, or commit messages.

# Context

- **Principles:** Before substantive implementation, debugging, refactoring, or verification work, read `~/.agents/principles/README.md` and follow the references whose triggers apply. Reassess when the task enters a new phase.
- **Scratch and plans:** Write throwaway files and temporary multi-phase plans to `/tmp/<task-slug>/`, not repo `.scratch/`. Delete temporary plans when the work lands. Ignore existing repo `.scratch/` files unless the user names a path.
- When a repository defines a task record (such as `RICE.json` in chezmoi), update it at major task boundaries with decisions, changed files, verification results, and remaining work needed to resume after a handoff or compaction.

# Secrets

- Inspect environment variable names and credential presence without printing values. Read only the configuration fields needed for the task; keep secrets out of tool output, logs, diffs, screenshots, and chat.
- Supply credentials through the available secret-input tool or an existing password manager. Never put a secret in chat, a command argument, or a tracked file.
- If a credential was exposed, stop propagating it and have it revoked or rotated before cleaning up history.
