# Blinded ablation

## Set the decision rule

Choose one or two representative repository tasks. Write organic prompts, objective grading criteria, and executable probes. Before launching any runs, record the prompts, probe commands, scoring scale, exclusion rules, and the minimum improvement that earns the extra prose. For example, on a ten-point scale require a median gain of at least two points and no probe regressions.

## Run isolated trials

Compare three variants of the same code and checks. Keep required safety and policy constraints in every variant.

- Full surviving instructions and skills.
- Domain instructions only.
- Minimal root instructions only, with discretionary skills and extra docs absent.

For each task and variant, run three fresh sessions with the same model, settings, and prompt. Start each session at an isolated project root with an ordinary name. Export the variant as one clean commit in a repository with its own Git metadata and refs. Keep the condition, rubric, experiment files, and other runs out of the candidate's reach. Check global skills and inherited instructions for copies of the text under test. Keep each candidate's outputs in its own workspace.

Inspect each run's transcript to establish which instructions were supplied and which files were opened. Record failures, missing evidence, and contamination. Apply the exclusion rule and report all assigned runs as well as any valid subset. When isolation or quota prevents a valid comparison, retain the unmeasured text and report the missing evidence.

## Grade and apply

Run probes on the actual diffs and artifacts. Strip condition labels, model names, branch names, commit IDs, and agent notes before subjective review. If subjective criteria remain, give a separate judge from another vendor the anonymized artifacts and the same rubric. For pairwise grading, reverse the order in a second pass and count order-dependent verdicts as ties.

Report the median, spread, and probe pass rate for each variant, bytes before and after, unopened docs, and any contamination. Describe where the extra text helped or hurt. Apply the recorded decision rule to prune in-scope prose with a valid result. For recurring failures that can be enforced, add a verified check when it is within scope.
