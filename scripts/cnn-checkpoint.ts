import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CnnDqnAgent, parseCnnObservation, type CnnDqnHyperParams } from '../src/rl/cnnDqn';
import { tf } from '../src/rl/tfRuntime';

export function loadCnnCheckpoint(dir: string, expectedSteps: number) {
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')) as {
    totalSteps: number;
    config: { hyper: CnnDqnHyperParams; observation: string; maxSteps: number };
  };
  if (summary.totalSteps !== expectedSteps) throw new Error(`Expected ${expectedSteps} trained steps in ${dir}`);
  const agent = new CnnDqnAgent({ ...summary.config.hyper, epsilon: 0 }, parseCnnObservation(summary.config.observation));
  const weightsSha256 = loadCnnWeights(agent, join(dir, 'online.f32'));
  return { agent, maxSteps: summary.config.maxSteps, weightsSha256 };
}

export function loadCnnWeights(agent: CnnDqnAgent, path: string) {
  const raw = readFileSync(path);
  const values = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  let offset = 0;
  tf.tidy(() => {
    const weights = agent.online.getWeights().map(weight => {
      const data = values.subarray(offset, offset + weight.size);
      offset += weight.size;
      if (data.length !== weight.size || data.some(value => !Number.isFinite(value))) {
        throw new Error(`Invalid weights in ${path}`);
      }
      return tf.tensor(data, weight.shape);
    });
    if (offset !== values.length) throw new Error(`Weights do not match the model in ${path}`);
    agent.online.setWeights(weights);
  });
  return createHash('sha256').update(raw).digest('hex');
}
