/** Read-only preflight using the same option resolution as an actual run.
 *   vite-node scripts/check-run.ts -- RUN_DIR trainingSteps=N seed=N [key=value ...]
 */
const [dir, ...args] = process.argv.slice(2);
if (!dir || !args.length) throw new Error('Expected RUN_DIR trainingSteps=N [bench key=value options]');

// Keep the original planner-arm invocation compatible. All omitted settings
// now resolve to the same defaults as a new planner-arm run.
const flags = args.length === 4 && args.every(arg => !arg.includes('='))
  ? [`trainingSteps=${args[0]}`, `seed=${args[1]}`, `algorithm=${args[2]}`, `routePlanner=${args[3]}`, 'evalEvery=0']
  : args;
process.argv.splice(2, process.argv.length - 2, ...flags, `checkRun=${dir}`);
await import('./overnight-bench');
export {};
