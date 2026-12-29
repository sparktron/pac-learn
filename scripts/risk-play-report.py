"""Paired full-game comparison of scripts/risk-label-play.ts outputs.
Usage: python3 scripts/risk-play-report.py DIR   (files POLICY-MODE-FIRST.json)
Intervals resample shared game seeds, 4,000 times, with the policies held fixed.
"""
import collections, glob, json, random, sys

data = collections.defaultdict(dict)
for path in sorted(glob.glob(sys.argv[1] + '/*-*-*.json')):
    run = json.load(open(path))
    for row in run['rows']:
        key = (run['policySha256'][:8], row['seed'])
        assert key not in data[run['mode']], f'duplicate {key}'
        data[run['mode']][key] = row
keys = set(data['none'])
assert all(set(d) == keys for d in data.values()), 'modes do not cover the same games'
policies = sorted({p for p, _ in keys}); seeds = sorted({s for _, s in keys})
rate = lambda d, k: d[k]['outcome'] == 'clear'

def paired(a, b):
    per = [sum(rate(data[a], (p, s)) - rate(data[b], (p, s)) for p in policies) / len(policies) for s in seeds]
    rng = random.Random(1)
    draws = sorted(sum(rng.choices(per, k=len(per))) / len(per) for _ in range(4000))
    gained = sum(rate(data[a], k) and not rate(data[b], k) for k in keys)
    lost = sum(rate(data[b], k) and not rate(data[a], k) for k in keys)
    by = [round(100 * sum(rate(data[a], (p, s)) - rate(data[b], (p, s)) for s in seeds) / len(seeds), 1) for p in policies]
    print(f'{a:7} - {b:7} {100*sum(per)/len(per):+.1f} [{100*draws[100]:+.1f}, {100*draws[3899]:+.1f}]  gained {gained} lost {lost}  by policy {by}')

print(len(policies), 'policies', len(seeds), 'games')
for mode, d in data.items():
    n = collections.Counter(r['outcome'] for r in d.values()); steps = sum(r['steps'] for r in d.values())
    firsts = sorted(r['firstChange'] for r in d.values() if r['firstChange'] is not None)
    print(f"{mode:7} clear {n['clear']} capture {n['capture']} timeout {n['timeout']}  changed {sum(r['changed'] for r in d.values())} "
          f"({100*sum(r['changed'] for r in d.values())/steps:.2f}% of moves), games changed {len(firsts)}, median first change {firsts[len(firsts)//2] if firsts else None}, "
          f"all moves lost {sum(r['unavoidable'] for r in d.values())}, s/game {sum(r['ms'] for r in d.values())/len(d)/1000:.2f}, mean steps {steps/len(d):.0f}")
for mode in data:
    if mode != 'none': paired(mode, 'none')
paired('lowest', 'escape'); paired('margin', 'lowest')
