"""Account for historical head collection/fitting and train the inclusive linear controls."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

out = Path(sys.argv[1])
p = int(sys.argv[2])
prefix = '' if p == 7 else f'{p}-'
policy = Path(f'bench-out/2026-12-04-plateau/{prefix}102958/policy-latest.json')
riskdir = Path('bench-out/2026-12-05-action-spatial')
runner = 'node_modules/.bin/vite-node'
def read(path):
    return json.loads(path.read_text())
def run(cmd, log):
    t = time.monotonic()
    with log.open('w') as stream:
        subprocess.run(cmd, stdout=stream, stderr=subprocess.STDOUT, check=True,
                       env={**os.environ, 'OPENBLAS_NUM_THREADS':'1'})
    return time.monotonic()-t

total = 102958
for kind in ('train','valid'):
    total += read(riskdir/f'{kind}-{p}.json')['simulatorSteps']
if sys.argv[3] == 'linear':
    labels = read(out/f'labels-{p}-dagger.json')
    label_cost = sum(r['live']+r['branches'] for r in labels['costs'])
    for name, steps in [('search',total), ('student',total+label_cost)]:
        d = out/f'linear-{p}-{name}'
        run([runner, 'scripts/overnight-bench.ts','--',f'seed={p}',f'trainingSteps={steps}',
             'evalEvery=0','snapshotEvery=0',f'outDir={d}'],out/f'cost-{p}-{name}.log')
elif sys.argv[3] == 'risk':
    # Reproduce the full historical fitting program (both inputs, five initializations).
    wall = {}
    for kind in ('train','valid'):
        old = read(riskdir/f'{kind}-{p}.json')
        new = out/f'risk-{p}-{kind}.json'
        wall[kind] = run([runner,'scripts/collect-capture-data.ts',str(policy),str(new),
                          str(old['firstSeed']),str(old['games']),str(old['stride'])], new.with_suffix('.log'))
        again = read(new)
        assert old['simulatorSteps'] == again['simulatorSteps']
        fields = ('seed', 'step', 'action', 'spatial', 'captured')
        assert len(old['rows']) == len(again['rows'])
        assert all(all(a[k] == b[k] for k in fields) for a, b in zip(old['rows'], again['rows']))
    model = out/f'risk-{p}-model.json'
    wall['fit'] = run([sys.executable,'scripts/train-capture-predictor.py',str(out/f'risk-{p}-train.json'),
                       str(out/f'risk-{p}-valid.json'),str(model)],model.with_suffix('.log'))
    wall['sameHead'] = read(model)['runs']['spatial'][0]['parameters'] == read(riskdir/f'model-{p}.json')['runs']['spatial'][0]['parameters']
    wall['parentSeconds'] = read(policy.with_name('summary.json'))['elapsedSec']
    (out/f'risk-{p}-time.json').write_text(json.dumps(wall))
else:
    sys.exit('Specify risk or linear')
