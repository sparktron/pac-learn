"""Cost and label quality of the phase 3 pilot (scripts/collect-risk-data.ts).
Usage: python3 scripts/risk-pilot-report.py DIR   (DIR/f8 and DIR/f64, files ARM-SEED.jsonl)
In f64, futures 0-7 or 0-31 choose a move and futures 32-63 score it, so a lucky
draw cannot count as a gain. Intervals resample whole game seeds, 1,000 times.
"""
import collections, glob, gzip, json, os, random, sys

root = sys.argv[1]
CATS = ['risky', 'stall', 'junction', 'ordinary']

def games(folder, arm):
    for path in sorted(glob.glob(f'{root}/{folder}/{arm}-*.jsonl')):
        with open(path) as f:
            next(f)
            for line in f:
                yield json.loads(line)

def risk(action, lo, hi, within=16):
    f = action['futures'][lo:hi]
    return sum(x['why'] == 'capture' and x['end'] <= within for x in f) / len(f)

def pellets(action):
    return sum(x['pellets'] for x in action['futures'][32:]) / 32

def pick(state, n):
    # Lowest estimated risk; the learner's own move wins ties.
    return min(state['actions'], key=lambda a: (risk(a, 0, n), a['action'] != state['chosen']))

def interval(rows, value):
    """rows: (game seed, numerator, denominator)."""
    by = collections.defaultdict(lambda: [0, 0])
    for seed, a, b in rows:
        by[seed][0] += a; by[seed][1] += b
    pts, rng = list(by.values()), random.Random(1)
    draws = []
    for _ in range(1000):
        s = rng.choices(pts, k=len(pts))
        den = sum(b for _, b in s)
        if den: draws.append(sum(a for a, _ in s) / den)
    draws.sort()
    total = sum(a for a, _ in pts) / max(1e-12, sum(b for _, b in pts))
    return f'{value(total)} [{value(draws[len(draws) // 40])}, {value(draws[-1 - len(draws) // 40])}]' if draws else 'n/a'

pct = lambda x: f'{100 * x:.2f}%'
for arm in ['B', 'G']:
    print(f'\n== {arm}: cost with 8 futures')
    n = steps = src = branch = 0
    for g in games('f8', arm):
        n += len(g['states']); src += g['cost']['sourceMs']; branch += g['cost']['branchMs']; steps += g['cost']['branchSteps']
    raw = b''.join(open(p, 'rb').read() for p in sorted(glob.glob(f'{root}/f8/{arm}-*.jsonl')))
    print(f'states {n}, transitions/state {steps/n:.0f}, branch ms/state {branch/n:.1f}, source ms/state {src/n:.1f}, '
          f'bytes/state {len(raw)/n:.0f}, gzipped {len(gzip.compress(raw))/n:.0f}')

    print(f'== {arm}: labels from 64 futures')
    outcomes = collections.Counter(); freq = collections.Counter(); rows = []
    for g in games('f64', arm):
        outcomes[g['outcome']] += 1
        freq.update(g['frequency'])
        sampled = collections.Counter(s['category'] for s in g['states'])
        for s in g['states']:
            own = next(a for a in s['actions'] if a['action'] == s['chosen'])
            best = max(a['depth'] for a in s['actions'])
            deep = [a for a in s['actions'] if a['depth'] == best]
            deep = [own] if own in deep else deep
            base, p8, p32 = risk(own, 32, 64), pick(s, 8), pick(s, 32)
            rows.append(dict(seed=g['seed'], cat=s['category'], w=g['frequency'][s['category']] / sampled[s['category']], base=base,
                r4=risk(own, 32, 64, 4), r8=risk(own, 32, 64, 8),
                g8=base - risk(p8, 32, 64), g32=base - risk(p32, 32, 64), gd=base - sum(risk(a, 32, 64) for a in deep) / len(deep),
                pel=pellets(p32) - pellets(own), changed=p32 is not own, spread=max(risk(a, 32, 64) for a in s['actions']) - min(risk(a, 32, 64) for a in s['actions'])))
    print(dict(outcomes), 'decisions', dict(freq))
    for cat in CATS + ['all']:
        r = [x for x in rows if cat in (x['cat'], 'all')]
        if not r: continue
        W = sum(x['w'] for x in r)
        mean = lambda k: sum(x['w'] * x[k] for x in r) / W
        big = interval([(x['seed'], x['w'] * (x['g32'] >= .25), x['w']) for x in r], pct)
        print(f"{cat:9} n {len(r):5} own-move risk 4/8/16 {pct(mean('r4'))}/{pct(mean('r8'))}/{pct(mean('base'))}  moves differ by 25+ points {pct(sum(x['w']*(x['spread']>=.25) for x in r)/W)}")
        print(f"          avoidable >=25 points {big} ({sum(x['g32'] >= .25 for x in r)} states); mean gain: 8 futures {pct(mean('g8'))}, 32 {pct(mean('g32'))}, longest escape {pct(mean('gd'))}")
        if mean('g32') > 0:
            print('          kept by 8 futures', interval([(x['seed'], x['w'] * x['g8'], x['w'] * x['g32']) for x in r], pct),
                  '| pellets change when the 32-future move differs', round(sum(x['w'] * x['pel'] for x in r if x['changed']) / max(1e-9, sum(x['w'] for x in r if x['changed'])), 2))
