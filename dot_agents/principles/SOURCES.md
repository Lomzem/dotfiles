# Sources and maintenance

Adapted from all 24 `principle-<name>/SKILL.md` files in [cursor/plugins pstack](https://github.com/cursor/plugins/tree/main/pstack/skills). The initial 22 references were adapted on 2026-11-02 from `main`; `exhaust-the-design-space.md` and `never-block-on-the-human.md` were added on 2026-11-30 from pinned commit `4d5593ed7f5d978ab643800443aad3d8c131d289`. This is a local adaptation, not an automatically synchronized upstream installation. The original material is copyright 2026 Lauren Tan, under the MIT license. The notice is kept in `THIRD_PARTY_NOTICES.md` at the root of the chezmoi `dot_agents` source directory.

The filenames map directly to upstream names. For example, `build-the-lever.md` comes from `pstack/skills/principle-build-the-lever/SKILL.md`.

Local adaptations:

- Plain references and one routing index replace per-principle skills and invocation metadata. The manual `principles` skill reads this same index.
- Internal cross-references use local Markdown paths. Unbundled pstack workflow dependencies use existing project tooling and evidence artifacts.
- Foundational scaffolding and subtraction stay within the actual task. First-principles redesign is a design lens for choosing a scoped implementation.
- Reader load judges boundaries by the complexity they hide. A single caller is not sufficient reason to inline a boundary.
- Boundary validation preserves checks for invariants not established by types; semantic branding targets plausible value mixups.
- Outcome-oriented work preserves live installations and verifies delivery boundaries. Sequencing establishes a baseline without mandating a rebase or separately landing a failing test.
- Root-cause work preserves legitimate explanatory comments. Experience prototypes answer an actual uncertainty.
- Context management follows the user's existing model ownership and delegation rules.

Forward rules from four audit skills now live in these references, and the skills link here instead of restating them. These skills came from pstack under the same MIT license, except `test-audit`, which is a local skill:

- `comment-what-code-cannot-express.md` has no `principle-*` counterpart. It adapts the review rules of pstack's [no-comments skill](https://github.com/cursor/plugins/blob/2f87c854fe3e2fcda44ca86b46ede35aad3c46b7/pstack/skills/no-comments/SKILL.md) and [comment-sicko reviewer](https://github.com/cursor/plugins/blob/2f87c854fe3e2fcda44ca86b46ede35aad3c46b7/pstack/agents/comment-sicko.md) at `2f87c854fe3e2fcda44ca86b46ede35aad3c46b7`, phrased for writing new code.
- `encode-lessons-in-structure.md` gains the enforcement ladder from [pstack/correct](https://github.com/cursor/plugins/tree/ae5650febf4320793844c12c4adaa937f417f8da/pstack/skills/correct) at `ae5650febf4320793844c12c4adaa937f417f8da` and the enforce-first rules for agent-facing prose from the [no-prose skill](https://github.com/cursor/plugins/blob/a0ddd1a6e4d568ff68fd6a7c3612192808f19c8e/pstack/skills/no-prose/SKILL.md) at `a0ddd1a6e4d568ff68fd6a7c3612192808f19c8e`.
- `minimize-reader-load.md` gains correct's architecture rules: one owner per piece of state, one supported way per task, hidden internals, and deletion of copyable old ways.
- `test-behavior-not-implementation.md` gains the local `test-audit` skill's authoring gate and junk patterns for new tests. The audit workflow, retention bar, and full audit checklist stay in that skill.

Compare future upstream changes with these adaptations before merging them.
