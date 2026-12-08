---
name: grill-me
description: Focused chat-only interview to settle irreversible product or scope forks before building. Use only on an explicit grill-me request.
disable-model-invocation: true
---

# Grill me

Run a tight, chat-only interview to settle the few choices that cannot be answered by reading the repo or running code.

## Rules

- **Ask only irreversible product, UX, or scope forks.** Decide reversible implementation details yourself per [Never Block on the Human](~/.agents/principles/never-block-on-the-human.md) and state your defaults briefly at the end.
- **Never ask for facts you can check.** Look up codebase state, configs, and prior commits yourself (or delegate heavy scouting to GPT-6.1 Sol `xhigh`) before asking.
- **Prototype what code can settle.** If a fork is better answered by running code or comparing two small prototypes, say so instead of debating it in chat.
- **Keep rounds short.** Ask only the current frontier of open product forks (typically 2-5 numbered questions). Give concrete options and one candid recommendation per question. Push back when an idea does not earn its place.
- **Chat-only — write zero planning docs.** Do not create ADRs, specs, ticket files, glossaries, or `.scratch/` directories. Decisions made here are working intent for this task and stay reversible unless the user asks to encode them in code or docs.

## Exit

Stop once the open irreversible forks are settled. Summarize the agreed product direction and your reversible defaults in a short list, then wait for the user's go-ahead or proceed if they already authorized execution.
