const USAGE = 'Expected A_DIR MOTION_DIR [firstSeed] [games] [--members=31,43,...] [--transfer]';

/** Command line of scripts/eval-motion.ts. Options are named because two
 *  branches once gave the fifth position different meanings. */
export function parseEvalMotionArgs(argv: readonly string[]) {
  const options = argv.filter(arg => arg.startsWith('--'));
  const [base, candidate, start = '153000000', count = '200', ...extra] = argv.filter(arg => !arg.startsWith('--'));
  let members = [31, 43, 59, 71, 89];
  let transfer = false;
  if (new Set(options.map(option => option.split('=')[0])).size !== options.length) throw new Error(USAGE);
  for (const option of options) {
    if (option === '--transfer') transfer = true;
    else if (/^--members=\d+(,\d+)*$/.test(option)) members = option.slice('--members='.length).split(',').map(Number);
    else throw new Error(USAGE);
  }
  const first = Number(start);
  const games = Number(count);
  if (!base || !candidate || extra.length || !Number.isSafeInteger(first) || !Number.isSafeInteger(games) || games <= 0) {
    throw new Error(USAGE);
  }
  if (new Set(members).size !== members.length) throw new Error('Expected distinct training seeds');
  return { base, candidate, first, games, members, transfer };
}
