// Node-only adapter: native addons must never enter the browser module graph.
import { createRequire } from 'node:module';
import { initializeTensorRuntime, tf } from '../src/rl/tfRuntime';

export const BENCH_BACKENDS = ['cpu', 'wasm', 'native-cpu', 'native-gpu', 'native-cpu-via-gpu-package'] as const;
export type BenchBackend = typeof BENCH_BACKENDS[number];

export async function initializeBenchBackend(requested: string): Promise<string> {
  if (requested === 'cpu' || requested === 'wasm') return initializeTensorRuntime(requested);
  if (!BENCH_BACKENDS.some(backend => backend === requested)) {
    throw new Error(`backend=${requested} must be one of ${BENCH_BACKENDS.join(', ')}`);
  }
  if (Number(process.versions.node.split('.')[0]) >= 23) {
    throw new Error('TensorFlow.js native 4.22 requires Node 22 or earlier (use nvm use 22)');
  }
  const cpuViaGpuPackage = requested === 'native-cpu-via-gpu-package';
  const pkg = requested === 'native-gpu' || cpuViaGpuPackage ? '@tensorflow/tfjs-node-gpu' : '@tensorflow/tfjs-node';
  try {
    const require = createRequire(import.meta.url);
    const nativeTf = require(pkg) as typeof tf;
    if (nativeTf.engine() !== tf.engine()) throw new Error('native package and learner use different TensorFlow engines');
    if (!await tf.setBackend('tensorflow')) throw new Error('native backend registration failed');
    await tf.ready();
    const native = tf.backend() as unknown as { isGPUPackage?: boolean; isUsingGpuDevice?: boolean };
    if (requested === 'native-gpu' && (!native.isGPUPackage || !native.isUsingGpuDevice)) {
      throw new Error('native GPU package loaded but no CUDA GPU device is available');
    }
    if (cpuViaGpuPackage && (!native.isGPUPackage || native.isUsingGpuDevice !== false)) {
      throw new Error('Expected the native GPU package with CUDA unavailable or hidden');
    }
    if (requested === 'native-cpu' && native.isGPUPackage) throw new Error('GPU backend registered instead of CPU');
    // Test actual native kernel execution before constructing the learner.
    tf.tidy(() => tf.ones([2, 2]).matMul(tf.ones([2, 2])).dataSync());
    return tf.getBackend();
  } catch (error) {
    throw Object.assign(new Error(`Cannot initialize ${requested}: ${String(error)}. Install ${pkg}@4.22.0 with npm install --no-save --package-lock=false and use Node 22. No CPU fallback.`), { cause: error });
  }
}
