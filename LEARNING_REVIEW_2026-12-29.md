# Can Pac learn to beat the ghosts?

December 29, 2026 · [Replays and raw counts](test_history.md#2026-12-29--independent-play-controls)

**The nine-feature learner uses ghost information effectively. Its advantage over a fixed avoidance rule remains unproven.** Keep the assisted player available. Measure the next learner by full boards cleared when it controls every legal move.

## What counts as learning

For this review, independent play permits visible board geometry, legal moves, observed ghosts, recent history and the existing nearest-pellet BFS. It excludes escape search, action vetoes, stall routing and simulator queries at play time. This still uses engineered perception. A stricter raw-board track should omit the BFS and report separately. A policy trained with simulator labels is teacher-assisted during training even if it runs independently. A reward-only RL control is essential to distinguish those effects.

Success means clearing a full board before capture or the 1,000-step limit. Survival, score and ghost-eating alone can reward a player that never finishes. Keep Classic, Heatmap and Hybrid separate. They are fixed algorithms, including Hybrid's random choices. These experiments say nothing about beating an opponent that learns during play.

## Findings in priority order

### 1. The best clear rates have different sources

The separate observation-reuse worktree's [arm history](.claude/worktrees/observation-reuse/test_history.md) records 250k steps per training seed. On the same 1,000 development games per seed starting at 153M, the following are historical legacy-rule results.

| Policy | Training | Inference | Clears / 5,000 |
|---|---|---|---:|
| A | All legal | Nine features | 1,669 |
| C | All legal | Plus escape depth | 4,674 |
| G | Endgame filter and clipping | Plus escape depth | 4,941 |
| F | Endgame filter and clipping | Nine features | 0 |
| F | Same frozen weights | Verified endgame | 4,990 |

C versus A isolates the benefit of adding a search-derived signal. F's two rows show how much a planner can mask. G versus C changes both clipping and training support. Calling the difference a filter effect alone would be wrong. The [default preset](src/rl/trainingPreset.ts) applies assistance during learning and play. In [trainingController](src/rl/trainingController.ts), filtering also restricts the bootstrap maximum. Moves excluded during training can be poorly ranked when exposed during evaluation.

### 2. The learner survives the opening, then loses later

I replayed five frozen A policies on the current checkout. Against Classic v1, disabling ghost weights caused all 500 games to end in capture by step 15. The intact learner had zero such early captures but lost 337 games to capture, median step 229. Under v2 it lost 331, median step 223. Removing the pellet features left only three v1 clears and zero v2 clears. These are inference ablations on fixed weights. Retraining without each input could have different effects.

A follow-up fixed control ranks legal moves by avoiding danger within one tile, avoiding danger within two, approaching the nearest pellet, then avoiding reversals. It requires no training. On Classic v1 the learned mean trailed by 2.4 percentage points (paired 95% interval −6.2 to +1.4). On v2 the difference was −2.2 (−7.6 to +3.0). Both intervals include zero. The rule was designed after the first ablations, on familiar games. Freeze it now for a new comparison. No result here establishes equivalence or superiority on unseen games.

### 3. The model cannot express several relevant choices

[extractFeatures](src/rl/linearQlearning.ts#L168) gives every legal move the same bias, wall indicator and current pellet distance. These terms cancel in greedy ranking. The other six inputs compress danger into Manhattan proximity and thresholds, edible approach, pellet direction and reversal. Ghost approach versus retreat, a separating wall, a closing corridor, and a nearly expired power effect can require opposite actions with the same scores. The [observation](src/env/observation.ts) already contains headings. Strict rules also expose timers. The nine-feature scorer ignores them.

**Inference.** More training alone may reproduce the same decisions. Test this directly by grouping junctions by their candidate feature vectors and measuring how often the safest productive action changes within a group. Use independent futures for this diagnostic only. Compare recent motion and local wall geometry before changing the reward. The current reward combines pellet escalation, reversals, deaths and a large clear bonus. Keep it fixed while isolating the representation.

### 4. A useful risk signal exists, but its cost and transfer need testing

The other worktree's December 29 risk report gives A 165/500 clears and A with simulated 16-step risk overrides 490/500 on 182M. The longest-escape filter reached 482/500 and G reached 497/500. The simulated rule changed about 1.2% of decisions. Its advantage over the filter was inconclusive. This is evidence for where to look. The simulated rule is neither a deployable learned result nor a mathematical upper bound. A different policy could improve on it.

**Inference.** Overall prediction accuracy can look excellent while missing every consequential junction. Track capture recall, calibration, lost clears and progress for the decisions the proposed learner actually changes. Prior recovery CNNs also failed to clear unassisted in the [history](test_history.md). A larger network alone has weak justification.

## Recommended experiment

1. Freeze the fixed control, A and G. Use strict v2 for new training and report v1 replay separately. Keep two Classic ghosts, one Pac, tile capture, full spawn, 1,000 steps, five training seeds (31, 43, 59, 71, 89), 250k environment steps, identical episode lists, separate exploration streams and the same step schedule. Port and verify the worktree schedule before treating these runs as matched. Record the exact dirty source and policy hashes.
2. Compare a fresh A with a linear extension using observed ghost heading relative to each move, local walls, exit count, visible timer and recent progress. Then compare a small shared per-action network on the same inputs. Use all legal actions in exploration, bootstrap and play. Retain a reward-only arm. Test clipping separately, keeping discount, target sync and exploration fixed. Keep trained weights separate by rules version.
3. If needed, add an auxiliary head for capture in 4/8/16 steps and pellet progress. Sample learner states from wins and losses. Label alternatives offline under a declared continuation policy. Split source games before branching. Keep siblings together, exclude seed IDs and future outcomes from model inputs, and prohibit simulator calls during play. Compare with the same network trained without labels. Account for simulated transitions separately.
4. Screen cost and stability at 50k. At 250k report per-seed clears, captures, timeouts, remaining pellets, worst seed, gained and lost games, action latency and paired intervals clustered by game. Require at least two points above both A and the fixed rule, fewer captures, at most half a point more timeouts and improvement in four of five training seeds. Confirm one frozen candidate on unused boards before promotion. Treat this as a proposed research gate. Matching G and achieving the assisted production target are separate goals.
5. Test frozen transfer to Hybrid and Heatmap, followed by new layouts and speeds. Introduce learning ghosts only after a stable fixed-opponent baseline. Keep a frozen opponent pool, cross-play matrix and retention tests so a weaker ghost cannot look like Pac progress.

## Evidence limits

The main checkout contains uncommitted rules changes. The training and teacher experiments live in a different worktree. Only A was replayed here under both rule versions. The panels were already open, the fixed control is exploratory, and the five training seeds sometimes produce identical actions. The intervals describe game variation conditional on these policies. No new training, browser latency measurement, clean-room replication or confirmation panel was used for this review.
