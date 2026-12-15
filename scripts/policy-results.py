"""Aggregate complete paired boards, retaining the game seed as resampling unit."""
import json
import sys
from pathlib import Path

import numpy as np

out, split = Path(sys.argv[1]), sys.argv[2]
seeds = [7, 11, 23, 47, 71]
def load(mode):
    return [json.loads((out / f'{split}-{p}-{mode}.json').read_text()) for p in seeds]

baseline = load('baseline')
if len(baseline[0]) != 200 or len({r['seed'] for r in baseline[0]}) != 200:
    raise ValueError('missing or repeated games')
indices = np.random.default_rng(7).integers(0, 200, (20000, 200))
def wins(data):
    return np.array([[int(r['won']) for r in rows] for rows in data])
b = wins(baseline)
summary = {}
for mode in sys.argv[3:] or ['baseline', 'replay', 'offset', 'corrected']:
    rows = load(mode)
    for group in rows + baseline:
        assert [r['seed'] for r in group] == [r['seed'] for r in baseline[0]]
    if mode == 'offset':
        for old, new in zip(load('replay'), rows):
            for a, c in zip(old, new):
                assert all(a[k] == c[k] for k in a if k not in ('ms', 'prefix'))
    w = wins(rows)
    delta = w-b
    s = dict(wins=int(w.sum()), gains=int((delta>0).sum()), losses=int((delta<0).sum()),
             pp=round(100*delta.mean(), 3), ci=(100*np.quantile(delta.mean(0)[indices].mean(1), [.025,.975])).round(3).tolist(),
             panels=w.reshape(5,4,50).sum((0,2)).tolist(), byPolicy=w.sum(1).tolist(),
             gainsByPolicy=(delta>0).sum(1).tolist(), lossesByPolicy=(delta<0).sum(1).tolist())
    for k in ['live','branches','prefix','ms','queries']:
        s[k] = sum(r[k] for group in rows for r in group)
    summary[mode] = s
print(json.dumps(summary, indent=2))
