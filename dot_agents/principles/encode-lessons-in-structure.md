# Encode Lessons in Structure

When a correction recurs or the same instruction needs repeating, encode the rule where it can be enforced. Verify that the mechanism catches the original mistake.

Enforce at the highest level that works:

1. **Architecture** makes the mistake impossible to write; see [Minimize Reader Load](minimize-reader-load.md#make-the-local-change-the-correct-one).
2. **Types** reject the bad state at compile time.
3. **A lint, CI check, metadata flag, runtime check, or script** catches bad code that still compiles. Its error names the file, type, or function to use instead. If the pattern is already common, fail only when a change adds more.
4. **A behavior test** proves the rule, following [Test Behavior, Not Implementation](test-behavior-not-implementation.md).
5. **Docs or agent rules** come last and carry only judgment calls, because nothing fails when an agent skips them.

If the lesson needs judgment and cannot be encoded, make the instruction more prominent and add an example of the failure mode.

**Corollary:** If the fix is structural, only use the structural fix. The instruction is the symptom.

## Agent-facing prose

Before writing prose an agent will read, such as `AGENTS.md`, `CLAUDE.md`, skills, rules, or docs, delete each claim that restates code, types, package scripts, or a rule an existing linter or compiler check already enforces. Convert each mechanically enforceable claim into a type, typed API, lint, or test as above, verify that it fails on a real violation, and then delete the replaced prose completely. Prose kept beside its check is a duplicate.

Keep always-on root files such as `AGENTS.md` and `CLAUDE.md` to concise judgment calls that no check can catch. Put task-specific judgment calls in on-demand skills or path-scoped rules.
