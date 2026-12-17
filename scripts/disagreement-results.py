"""Summarize terminal counterfactuals and resample complete paired game seeds."""
import json
import sys
from pathlib import Path

import numpy as np

out = Path(sys.argv[1])
def read(name):
    return json.loads((out/name).read_text())

for policy in (7,11):
    fit = read(f'fit-{policy}.json')
    differences = []
    for label, audit in zip(fit['labels'], fit['audit'], strict=True):
        assert (label['seed'],label['step']) == (audit['seed'],audit['step'])
        rows = {r['action']:r for r in label['outcomes']}
        differences.append(rows[audit['teacher']]['value'] - rows[audit['student']]['value'])
    x = np.array(differences)
    print('fit',policy,'queries',fit['queries'],'disagreements',len(x),'teacher better/equal/worse',
          (x>0).sum(),(x==0).sum(),(x<0).sum(),'net sampled wins',x.sum(),
          'live/short/terminal steps',fit['live'],fit['shortSteps'],fit['terminalSteps'])
indices = np.random.default_rng(7).integers(0,200,(20000,200))
for split in ('screen','confirm'):
    data = [read(f'{split}-{p}.json') for p in (7,11)]
    keys = ['baseline','teacher','student','updated']
    seeds = [[r['seed'] for r in g] for g in data]
    assert seeds[0] == seeds[1] and len(set(seeds[0])) == 200
    wins = {k:np.array([[int(r[k]) for r in group] for group in data]) for k in keys}
    print(split,'wins by policy', {k:w.sum(1).tolist() for k,w in wins.items()})
    for control in ('baseline','student'):
        d = wins['updated']-wins[control]
        print('updated minus', control, 'gains/losses', (d>0).sum(),(d<0).sum(),
              'delta pp',round(100*d.mean(),2),'95% CI',np.round(100*np.quantile(d.mean(0)[indices].mean(1),[.025,.975]),2))
