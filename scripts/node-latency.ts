import { readFileSync, writeFileSync } from 'node:fs';
import { measure, type Input } from './policy-latency';
const out = process.argv[2];
const html = readFileSync(out+'/browser-benchmark.html','utf8');
const inputs: Input[] = JSON.parse(html.split('type="application/json">')[1].split('</script>')[0]);
const results = inputs.map(input => measure(input));
writeFileSync(out+'/node-latency.json',JSON.stringify({runtime:process.version,results}));
