# Independent validation protocol

Neutral neural output initialization improves mean full-board clear rate over
random output on fresh paired training seeds. Confirm the gain only if the
lower bound of a 95% paired interval exceeds zero and the mean gain is at
least 2 percentage points. A practical advantage over linear motion uses
the same gate and is secondary. Report captures, timeouts, worst training
seed and per-seed rates regardless of result.

Use training seeds 103, 107, 109, 113, 127, 131, 137, 139, 149, 151, and frozen
game seeds 836000000 through 836000499, disjoint from both previous panels.
Freeze only the final 250k checkpoint and do no intermediate selection.
Use Classic with strict v2 rules, legal moves only and no escape planner.
Keep both neural recipes identical except output initialization. Fit a fresh
matched linear motion reference with the published stability recipe.
Pair comparisons by both training seed and game seed. Independently resample
the two sets of indices with replacement and compute each paired difference
over their Cartesian product. Use 20,000 replicates with bootstrap seed
20270101. Report percentile intervals. All three training arms are fixed
before the run.

Reproduction uses Node 22 and the commands in the accompanying runner.
