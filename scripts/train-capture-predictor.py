"""Train fixed capture-prediction screens on game-separated JSON datasets."""
import json
import sys
from pathlib import Path

import numpy as np


def read(path, key, label):
    data = json.loads(Path(path).read_text())
    rows = data["rows"]
    return (np.asarray([r[key] for r in rows], dtype=np.float64),
            np.asarray([r[label] for r in rows], dtype=np.float64),
            {r["seed"] for r in rows})


def fit(x, y, xv, yv, seed):
    rng = np.random.default_rng(seed)
    n, d = x.shape
    params = [rng.normal(0, np.sqrt(2 / d), (d, 32)), np.zeros(32),
              rng.normal(0, np.sqrt(2 / 32), 32), np.zeros(())]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    step = 0
    for _ in range(40):
        for ids in np.array_split(rng.permutation(n), (n + 255) // 256):
            xb, yb = x[ids], y[ids]
            w1, b1, w2, b2 = params
            h = np.maximum(0, xb @ w1 + b1)
            z = np.clip(h @ w2 + b2, -30, 30)
            delta = (1 / (1 + np.exp(-z)) - yb) / len(ids)
            dh = np.outer(delta, w2) * (h > 0)
            grads = [xb.T @ dh, dh.sum(axis=0), h.T @ delta, delta.sum()]
            step += 1
            for i, grad in enumerate(grads):
                m[i] = .9 * m[i] + .1 * grad
                v[i] = .999 * v[i] + .001 * grad * grad
                params[i] -= .001 * (m[i] / (1 - .9 ** step)) / (np.sqrt(v[i] / (1 - .999 ** step)) + 1e-8)
    w1, b1, w2, b2 = params
    p = 1 / (1 + np.exp(-np.clip(np.maximum(0, xv @ w1 + b1) @ w2 + b2, -30, 30)))
    pred = p >= .5
    return {"seed": seed, "logLoss": float(-np.mean(yv * np.log(p) + (1-yv) * np.log1p(-p))),
            "brier": float(np.mean((p-yv)**2)), "tp": int(np.sum(pred & (yv == 1))),
            "fn": int(np.sum(~pred & (yv == 1))), "fp": int(np.sum(pred & (yv == 0))),
            "tn": int(np.sum(~pred & (yv == 0))), "parameters": [p.tolist() for p in params]}


def main():
    if len(sys.argv) not in (4, 5):
        raise SystemExit("usage: train-capture-predictor.py TRAIN VALIDATION OUTPUT [captured|immediateCapture]")
    label = sys.argv[4] if len(sys.argv) == 5 else "captured"
    if label not in ("captured", "immediateCapture"):
        raise ValueError("unknown label")
    output = {"epochs": 40, "batchSize": 256, "learningRate": .001, "hidden": 32, "label": label, "runs": {}}
    for key in ("basic", "spatial"):
        x, y, train_seeds = read(sys.argv[1], key, label)
        xv, yv, valid_seeds = read(sys.argv[2], key, label)
        if train_seeds & valid_seeds:
            raise ValueError("training and validation games overlap")
        output["runs"][key] = [fit(x, y, xv, yv, seed) for seed in (1, 2, 3, 4, 5)]
        for run in output["runs"][key]:
            print(key, run["seed"], "log loss", round(run["logLoss"], 4),
                  "tp/fn/fp/tn", *(run[k] for k in ("tp", "fn", "fp", "tn")), flush=True)
    Path(sys.argv[3]).write_text(json.dumps(output))


if __name__ == "__main__":
    main()
