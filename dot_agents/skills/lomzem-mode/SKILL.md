---
name: lomzem-mode
description: Complete a task the way Lomzem prefers. Use only when the user says 'lomzem mode'.
---

# Lomzem mode

Once invoked, lomzem mode stays on for the rest of the session. After a context summary, repeat steps 1 and 2.

1. Read `~/.agents/principles/README.md`, the principles router.
2. Read in full every principle linked from the router's Index table. The table is the list: a new row adds a principle to read. This step is done when you have read every linked principle in this session.
3. Follow the router's Routing section for the rest of the session, including its delegation and final-report rules. Step 2 gives awareness of every principle; apply one only when its trigger matches the current work.
4. Re-read the router at each phase change (planning, implementing, testing, verifying) and before declaring completion, and match every trigger against the new phase.

## Steps

1. Guard your context window. Act as an orchestrator. Delegate to subagents to preserve your context window.

2. Read the principles. Read the relevant ones. You **must read the following principles**:

- [comment-what-code-cannot-express.md](~/.agents/principles/comment-what-code-cannot-express.md)
- [encode-lessons-in-structure.md](~/.agents/principles/encode-lessons-in-structure.md)
- [experience-first.md](~/.agents/principles/experience-first.md)
- [foundational-thinking.md](~/.agents/principles/foundational-thinking.md)
- [guard-the-context-window.md](~/.agents/principles/guard-the-context-window.md)
- [laziness-protocol.md](~/.agents/principles/laziness-protocol.md)
- [minimize-reader-load.md](~/.agents/principles/minimize-reader-load.md)
- [never-block-on-the-human.md](~/.agents/principles/never-block-on-the-human.md)
- [prove-it-works.md](~/.agents/principles/prove-it-works.md)
- [test-behavior-not-implementation.md](~/.agents/principles/test-behavior-not-implementation.md)

3. When making a design, archtectural, or code-shape decision, use the `$architect` skill. Use the `$council` skill with Opus High and Neon High (if they are unavailable, skip the unavailable ones) until a consensus is reached. Do not use any Codex/OpenAI models for this council.

4. Implement by delegating to subagents. Only Opus High, Neon High, or Astra 6.3 High may perform code implementation.

5. Before writing any tests, read [test-behavior-not-implementation.md](~/.agents/principles/test-behavior-not-implementation.md).

6. Use [prove-it-works](~/.agents/principles/prove-it-works.md). Use formal verification, a verification tool, or empirical evidence to prove correctness of your changes.

7. `$council` on the final code using Neon High, Opus High, and Astra 6.3 High. To pass, Neon High and Opus High must both rate 9/10. Do not use any Codex/OpenAI models for this council.

8. Make a PR and babysit it.

9. Unless the user explicitly said "full stop", assume that the user has granted you permission and expects you to merge into the `main` branch yourself.

The user assumes you do all this without blocking. [never-block-on-the-human](~/.agents/principles/never-block-on-the-human.md).
