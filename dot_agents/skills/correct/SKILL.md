---
name: correct
description: "Prevent recurring agent mistakes with architecture, types, checks, and tests."
disable-model-invocation: true
---

# Correct

The operator keeps correcting agents in this repo for the same mistakes. Change the repo so the next agent can't make them. The target design is in [Make the local change the correct one](~/.agents/principles/minimize-reader-load.md#make-the-local-change-the-correct-one), and the enforcement levels are in [Encode Lessons in Structure](~/.agents/principles/encode-lessons-in-structure.md). Read both in full first.

## Find the mistake classes

First, read recent commits, reverts, review comments, agent instruction files, and comments that explain workarounds. Group the mistakes into classes. A class counts once it has happened twice.

## Fix each class at the highest level that works

For each class, pick the highest level of the enforcement ladder that eliminates it. While at the test level, fix or delete tests in the class's area that fail the two imagined edits in [Test Behavior, Not Implementation](~/.agents/principles/test-behavior-not-implementation.md).

## Fix and prove

Then fix the most frequent classes now, one commit each. Prove each new check fails on a real past mistake. Run the same command locally and in CI. Exceptions go on the offending line with a reason, an expiry date, and a human's approval.

## Keep the rule table

Last, keep a table in the agent instruction file that pairs each rule with what enforces it. When the operator corrects you, fix the mistake and add the rule. If the rule was already there and nothing enforces it, that's a repeat, so fix it at the highest level in the same change. Drop a rule once its mistake can't happen.

**Reply:** each class with its evidence, the level you picked, and why a higher level didn't work.
