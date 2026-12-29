"""Check a risk dataset from scripts/collect-risk-data.ts and report its coverage.
Usage: python3 scripts/risk-data-check.py DIR FIRST GAMES   (files ARM-SEED-SOURCE-FIRST.jsonl)
Split by game number: first 60% training, next 20% calibration, last 20% development.
"""
import collections, glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor

root, first, games = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
CATS = ['risky', 'stall', 'junction', 'ordinary']

def split(seed):
    share = (seed - first) / games
    return 'train' if share < .6 else 'calibration' if share < .8 else 'development'

def read(path):
    _, policy, source, _ = os.path.basename(path)[:-6].split('-')
    out, seen = collections.Counter(), []
    with open(path) as f:
        head = json.loads(next(f))
        assert head['guided'] == (source == 'guided'), path
        for line in f:
            g = json.loads(line)
            part = (source, split(g['seed']))
            seen.append((policy, source, g['seed']))
            out[part + ('games',)] += 1
            out[part + (g['outcome'],)] += 1
            sampled = collections.Counter(s['category'] for s in g['states'])
            assert all(sampled[c] == min(g['frequency'][c], head['perCategory']) for c in CATS), g['seed']
            for s in g['states']:
                moves = {a['action']: a for a in s['actions']}
                assert s['chosen'] in moves and len(moves) == len(s['actions'])
                for a in s['actions']:
                    assert len(a['futures']) == head['futures'] and len(a['features']) == 9
                    assert all(1 <= x['end'] <= head['horizon'] and (x['why'] != 'cut' or x['end'] == head['horizon']) for x in a['futures'])
                risk = {k: sum(x['why'] == 'capture' for x in a['futures']) for k, a in moves.items()}
                w = g['frequency'][s['category']] / sampled[s['category']]
                gain = risk[s['chosen']] - min(risk.values())
                for key in (s['category'], 'all'):
                    out[part + (key, 'states')] += 1
                    out[part + (key, 'weight')] += w
                    out[part + (key, 'risk')] += w * risk[s['chosen']] / head['futures']
                    out[part + (key, 'avoidable')] += gain >= 2
                    out[part + (key, 'avoidable weight')] += w * (gain >= 2)
                out[part + ('late',)] += s['step'] >= 316
    return out, seen, (policy, head['policySha256'], json.dumps(head['code'], sort_keys=True))

if __name__ == '__main__':
    paths = sorted(glob.glob(f'{root}/*.jsonl'))
    with ProcessPoolExecutor(8) as pool:
        results = list(pool.map(read, paths))
    total = sum((r[0] for r in results), collections.Counter())
    seen = [x for r in results for x in r[1]]
    policies = {x[0] for x in seen}
    assert len(seen) == len(set(seen)) == len(policies) * 2 * games, 'missing or repeated games'
    assert {x[2] for x in seen} == set(range(first, first + games))
    assert len({r[2][:2] for r in results}) == len(policies), 'policy changed during collection'
    print(f'{len(paths)} files, {len(seen)} games, {sum(map(os.path.getsize, paths)) / 1e6:.0f} MB, code versions {len({r[2][2] for r in results})}')
    for source in ('own', 'guided'):
        for part in ('train', 'calibration', 'development'):
            t = lambda *k: total[(source, part) + k]
            print(f"\n{source} {part}: games {t('games')} clear/capture/timeout {t('clear')}/{t('capture')}/{t('timeout')}, states from step 316 on {t('late')}")
            for c in CATS + ['all']:
                if t(c, 'states'):
                    print(f"  {c:9} states {t(c, 'states'):7} decisions {t(c, 'weight'):8.0f} own-move risk {100 * t(c, 'risk') / t(c, 'weight'):5.2f}%  "
                          f"2+ fewer captures possible: {t(c, 'avoidable'):6} states, {100 * t(c, 'avoidable weight') / t(c, 'weight'):.2f}% of decisions")
