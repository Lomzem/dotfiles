# Comment What Code Cannot Express

A comment earns its place by carrying a constraint the code cannot express: a legal notice, a public API contract, a formatter or tool directive, or a concise explanation of a proven external constraint, with the issue or RFC link that proves it. Narration that repeats the code, decorative headings, commented-out code, and stale rationale carry nothing.

When code seems to need an explanation, change the code first. Rename the symbol, extract the step, or restructure the surprising behavior until it reads plainly. When the constraint is real, enforce it with a type, runtime check, test, or lint where [Encode Lessons in Structure](encode-lessons-in-structure.md) allows, and keep the comment until that enforcement exists and passes.

Look up the rule before writing a lint or type suppression. A suppression for a style-only or faulty rule can stay, with its reason, while that reason holds. A suppression that masks a correctness or safety check needs a code fix instead.
