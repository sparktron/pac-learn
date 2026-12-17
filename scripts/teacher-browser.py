"""Write a standalone benchmark and optionally measure it with local Chrome."""
import html
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    js = work / 'runner.js'
    subprocess.run(['node_modules/.bin/rolldown', 'scripts/teacher-latency.ts',
                    '--format', 'iife', '--file', js], check=True)
    inputs = []
    for seed in (7, 11):
        base = '' if seed == 7 else f'{seed}-'
        policy = json.loads(Path(f'bench-out/2026-12-04-plateau/{base}102958/policy-latest.json').read_text())
        head = json.loads(Path(f'bench-out/2026-12-05-action-spatial/model-{seed}.json').read_text())['runs']['spatial'][0]['parameters']
        for mode in ('baseline', 'replay', 'offset', 'corrected'):
            inputs.append(dict(policy=policy, head=head, seed=seed, name=mode, mode=mode))
        for arm in ('teacher', 'dagger'):
            labels = json.loads((out / f'labels-{seed}-{arm}.json').read_text())['data']
            for full in (False, True):
                inputs.append(dict(policy=policy, head=head, seed=seed, name=arm+('-board' if full else '-local'),
                                   mode='corrected', student=dict(data=labels, full=full)))
    page = out / 'browser-benchmark.html'
    data = json.dumps(inputs, separators=(',', ':')).replace('<', r'\u003c')
    page.write_text('<title>Pac-Man decision benchmark</title><pre id="results"></pre>'
                    f'<script id="inputs" type="application/json">{data}</script><script>{js.read_text()}</script>')
    if '--page' not in sys.argv:
        proc = subprocess.run(['google-chrome', '--headless', '--disable-gpu', '--disable-dev-shm-usage',
                               f'--user-data-dir={work}/profile', '--dump-dom', page.resolve().as_uri()],
                              capture_output=True, text=True, timeout=300)
        if proc.returncode:
            sys.exit(proc.stderr or str(proc.returncode))
        body = re.search(r'<pre id="results">(.*?)</pre>', proc.stdout, re.S)
        for line in html.unescape(body[1]).splitlines():
            result = json.loads(line)
            (out / f"browser-{result['seed']}-{result['name']}.json").write_text(json.dumps(result))
