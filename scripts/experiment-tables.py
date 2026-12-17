"""Emit journal-ready tables from per-game records; fail on an incomplete or mispaired run."""
import csv
import json
from pathlib import Path
import sys

import numpy as np

out = Path(sys.argv[1])
policies = [7,11,23,47,71]
modes = ['baseline','replay','offset','corrected','teacher-local','teacher-board','dagger-local','dagger-board']
indices = np.random.default_rng(7).integers(0,200,(20000,200))
def read(path):
    return json.loads(path.read_text())
def arm(split, mode, seeds=policies):
    if mode.startswith(('linear-', 'cnn-')):
        alg, budget = mode.split('-')
        return [read(out/f'{alg}-{p}-{budget}'/f'{split}.json') for p in seeds]
    return [read(out/f'{split}-{p}-{mode}.json') for p in seeds]
def values(data,key):
    return np.array([[r.get(key,0) for r in group] for group in data])
def diff(first, second):
    assert np.array_equal(values(first,'seed'),values(second,'seed'))
    delta = values(first,'won').astype(int)-values(second,'won').astype(int)
    assert delta.shape[1] == 200 and len(set(values(first,'seed')[0])) == 200
    sampled = delta.mean(0)[indices].mean(1)
    low,high = 100*np.quantile(sampled,[.025,.975])
    return f'{delta.mean()*100:+.1f} [{low:+.1f}, {high:+.1f}]'
def table(header):
    print('| '+' | '.join(header)+' |')
    print('|'+ '|'.join(['---']*len(header))+'|')
def row(*args):
    print('| '+' | '.join(map(str,args))+' |')
def per(nums):
    return '/'.join(map(str,nums))

raw = []
for split in ('screen','confirm'):
    print(f'\n**{split.capitalize()} on 200 shared games**\n')
    table(['Mode','Wins by policy 7/11/23/47/71','Wins /1000','Gain/loss','Paired Δ pp [95% CI]','Panel wins /250','Live / branch / prefix steps','Summed game s'])
    baseline = arm(split,'baseline')
    for mode in modes+['linear-search','linear-student']:
        data = arm(split,mode)
        wins = values(data,'won')
        delta = wins.astype(int)-values(baseline,'won').astype(int)
        row(mode,per(wins.sum(1)),wins.sum(),f'{(delta>0).sum()}/{(delta<0).sum()}',diff(data,baseline),
            per(wins.reshape(5,4,50).sum((0,2))),per([values(data,k).sum() for k in ('live','branches','prefix')]),
            f"{values(data,'ms').sum()/1000:.2f}")
        for p, group in zip(policies,data):
            for r in group: raw.append(dict(split=split,policy=p,mode=mode,**r))
    print('\nDirect paired comparisons across game seeds.\n')
    table(['Treatment minus control','Δ pp [95% CI]'])
    for a,b in [('corrected','offset'),('dagger-local','teacher-local'),('dagger-board','teacher-board'),
                ('dagger-board','dagger-local'),('teacher-board','teacher-local'),('corrected','linear-search'),
                ('dagger-board','linear-student')]:
        row(f'{a} − {b}',diff(arm(split,a),arm(split,b)))
    print('\n**From-scratch controls**\n')
    table(['Budget','Agent','Train steps 7/11','Train seconds 7/11','Updates 7/11','Wins /200 by seed 7/11','Worst pooled panel /100','Δ pp vs matched linear [95% CI]','Eval live steps','Eval seconds'])
    for budget in ('512','2048','clock'):
        lin = arm(split,'linear-'+budget,[7,11])
        for alg in ('linear','cnn'):
            data = arm(split,alg+'-'+budget,[7,11])
            summaries = [read(out/f'{alg}-{p}-{budget}'/'summary.json') for p in (7,11)]
            w = values(data,'won')
            row(budget,alg,per([s['totalSteps'] for s in summaries]),
                per([round(s.get('trainingSec',s.get('elapsedSec')),2) for s in summaries]),
                per([s.get('runtime',{}).get('updates',s['totalSteps']) for s in summaries]),per(w.sum(1)),
                w.reshape(2,4,50).sum((0,2)).min(),diff(data,lin),values(data,'live').sum(),
                f"{values(data,'ms').sum()/1000:.2f}")
            for p,g in zip([7,11],data):
                for r in g: raw.append(dict(split=split,policy=p,mode=f'{alg}-{budget}',**r))
print('\n**Distillation data and training cost per fitted policy**\n')
table(['Seed','Occupancy','Distinct queries / action rows','Best ties / zero margins','Disagreements played rounds 2/3','Collection live / branch steps','Collection s','Total train steps incl. parent and risk'])
for p in policies:
    risk = sum(read(Path(f'bench-out/2026-12-05-action-spatial/{kind}-{p}.json'))['simulatorSteps'] for kind in ('train','valid'))
    for src in ('teacher','dagger'):
        payload = read(out/f'labels-{p}-{src}.json'); data,c = payload['data'],payload['costs']
        ids = {(r['seed'],r['step']) for r in data}
        assert len(ids)==len(data)==384
        for r in data:
            assert len(r['outcomes'])>=2 and all(len(o['samples'])==3 for o in r['outcomes'])
        live,branch = (sum(x[k] for x in c) for k in ('live','branches'))
        row(p,src,f"{len(ids)}/{sum(len(r['outcomes']) for r in data)}",
            f"{sum(len(r['tied'])>1 for r in data)}/{sum(r['margin']==0 for r in data)}",
            per([x['divergences'] for x in c[1:]]),per([live,branch]),f"{sum(x['ms'] for x in c)/1000:.2f}",
            102958+risk+live+branch)
with (out/'paired-games.csv').open('w') as stream:
    cols = list(dict.fromkeys(k for r in raw for k in r))
    writer = csv.DictWriter(stream,fieldnames=cols); writer.writeheader(); writer.writerows(raw)
