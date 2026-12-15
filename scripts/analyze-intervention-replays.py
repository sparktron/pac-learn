"""Summarize paired loss replays and sampled training-set distances."""
import json
import sys
from pathlib import Path

import numpy as np

root = Path(sys.argv[1])
pairs = [tuple(map(int, line.split())) for line in (root / "loss-seeds.txt").read_text().splitlines()]
rng = np.random.default_rng(20261205)
summaries = []
distances = {"before": [], "intervention": [], "after": []}
for policy in sorted({p for p, _ in pairs}):
    training = json.loads((root / f"train-{policy}.json").read_text())["rows"]
    x = np.asarray([r["spatial"] for r in training], dtype=np.float32)
    std = x.std(axis=0)
    active = std > .05
    x = x[:, active] / std[active]
    w1, b1, w2, b2 = [np.asarray(v) for v in
                       json.loads((root / f"model-{policy}.json").read_text())["runs"]["spatial"][0]["parameters"]]
    for _, seed in (pair for pair in pairs if pair[0] == policy):
        def read(kind):
            return json.loads((root / f"replay-{policy}-{seed}-{kind}.json").read_text())["rows"][0]
        original, suppressed = read("trace"), read("suppress-first")
        trace = original["trace"]
        intervention = next(i for i, row in enumerate(trace) if row["action"] != row["original"])
        features = np.asarray(trace[intervention]["features"])
        logit = np.maximum(0, features @ w1 + b1) @ w2 + b2
        selected_risk = float(1 / (1 + np.exp(-logit)))
        summaries.append({"policy": policy, "seed": seed, "firstIntervention": intervention,
                          "selectedRisk": selected_risk,
                          "interventions": original["interventions"], "lostAt": original["steps"],
                          "pelletsLeft": original["pelletsLeft"], "captured": original["captured"],
                          "suppressedWon": suppressed["won"], "suppressedSteps": suppressed["steps"],
                          "suppressedInterventions": suppressed["interventions"]})
        for name, candidates in (("before", trace[:intervention]), ("intervention", trace[intervention:intervention + 1]), ("after", trace[intervention + 1:])):
            if not candidates:
                continue
            for index in rng.choice(len(candidates), size=min(20, len(candidates)), replace=False):
                q = np.asarray(candidates[index]["features"], dtype=np.float32)[active] / std[active]
                distance = np.sqrt(np.mean((x - q) ** 2, axis=1)).min()
                distances[name].append(float(distance))
out = {"seed": 20261205, "samplesPerPhasePerGame": 20,
       "distance": {k: {"n": len(v), "median": float(np.median(v)),
                         "p90": float(np.quantile(v, .9))} for k, v in distances.items()},
       "replays": summaries}
(root / "replay-analysis.json").write_text(json.dumps(out, indent=2))
print(json.dumps(out, indent=2))
