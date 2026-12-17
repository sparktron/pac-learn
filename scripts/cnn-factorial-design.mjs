// The first sweep fully crosses five high-priority factors.
const definitions = [
  ['reward.pelletReward', 2, 5],
  ['reward.ghostEatReward', 30, 80],
  ['reward.pelletEscalationMax', 4, 10],
  ['gamma', 0.99, 0.997],
  ['learningRate', 0.0005, 0.001],
];

function sign(bits) {
  let parity = 1;
  while (bits) { parity = -parity; bits &= bits - 1; }
  return parity;
}

export function factorialDesign(quick) {
  const factors = (quick ? definitions.slice(0, 3) : definitions)
    .map(([key, low, high], i) => ({ key, low, high, column: 2 ** i }));
  const terms = factors.flatMap((factor, i) => [
    { keys: [factor.key], column: factor.column, mask: 2 ** i },
    ...factors.slice(i + 1).map((other, j) => ({
      keys: [factor.key, other.key], column: factor.column ^ other.column, mask: 2 ** i | 2 ** (i + j + 1),
    })),
  ]);
  const termColumns = new Set(terms.map(term => term.column));
  if (termColumns.has(0) || termColumns.size !== terms.length) throw new Error('Aliased main or pairwise effects');
  const config = (id, levels) => {
    const options = Object.fromEntries(factors.map(({ key, low, high }, i) => [key, levels[i] > 0 ? high : low]));
    return { id, options: { preset: 'ghost-hunting', ...options } };
  };
  const rows = Array.from({ length: 2 ** factors.length }, (_, row) => ({
    row,
    ...config(`factor-${String(row).padStart(3, '0')}`, factors.map(factor => sign(row & factor.column))),
  }));

  function analyze(ranked) {
    const byId = new Map(ranked.map(result => [result.id, result]));
    const responses = rows.map(row => {
      const result = byId.get(row.id);
      if (!result || result.games <= 0) throw new Error(`Missing factorial screen result for ${row.id}`);
      return { pellets: result.pelletsLeft, winRate: result.wins / result.games };
    });
    const mean = values => values.reduce((sum, value) => sum + value, 0) / rows.length;
    const effects = terms.map(term => ({
      ...term,
      pellets: 2 * mean(responses.map((item, row) => item.pellets * sign(row & term.column))),
      winRate: 2 * mean(responses.map((item, row) => item.winRate * sign(row & term.column))),
    }));
    let bestBits = 0, bestWin = -Infinity, bestPellets = Infinity;
    const hasWins = responses.some(item => item.winRate > 0);
    for (let bits = 0; bits < 2 ** factors.length; bits++) {
      let win = 0, pellets = 0;
      for (const effect of effects) {
        const termSign = sign(effect.mask & ~bits);
        win += effect.winRate * termSign / 2;
        pellets += effect.pellets * termSign / 2;
      }
      const better = hasWins && win !== bestWin ? win > bestWin : pellets < bestPellets;
      if (better) {
        bestBits = bits;
        bestWin = win;
        bestPellets = pellets;
      }
    }
    const candidate = config('factor-model', factors.map((_, i) => bestBits & (2 ** i) ? 1 : -1));
    return {
      factors,
      effects: effects.map(({ keys, pellets, winRate }) => ({ keys, pellets, winRate })),
      proposal: candidate,
      prediction: {
        pelletsLeft: mean(responses.map(item => item.pellets)) + bestPellets,
        winRate: mean(responses.map(item => item.winRate)) + bestWin,
      },
    };
  }
  return { factors, rows, analyze };
}
