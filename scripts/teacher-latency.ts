import { measure, type Input } from './policy-latency';
const inputs: Input[] = JSON.parse(document.getElementById('inputs')!.textContent!);
const output = document.getElementById('results')!;
for (const input of inputs) output.textContent += JSON.stringify({ ...measure(input), browser: navigator.userAgent })+'\n';
