const K = 0.6;     // max rating shift per match
const SCALE = 3.0; // rating points that represent ~10x win-probability difference

/**
 * DUPR-inspired rating calculation.
 *
 * Instead of treating the result as a binary win/loss, the actual score ratio
 * (your points / total points) is used as the performance measure. This means:
 *  - Dominant wins (11-0) earn significantly more than narrow wins (11-9)
 *  - Losing narrowly (9-11) to a higher-rated team costs very little
 *  - A highly-rated team winning 11-9 against a much weaker team may lose a
 *    small amount of rating because they performed below expectation
 *
 * Scores of 0 are capped at 1 internally to avoid division-by-zero.
 */
export function calculateElo(
  ratingA: number,
  ratingB: number,
  scoreA: number,
  scoreB: number,
): { delta1: number; delta2: number } {
  const cappedA = Math.max(scoreA, 1);
  const cappedB = Math.max(scoreB, 1);
  const scoreRatioA = cappedA / (cappedA + cappedB);

  // Expected score ratio based on rating difference (logistic curve)
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / SCALE));

  const delta1 = parseFloat((K * (scoreRatioA - expectedA)).toFixed(2));
  const delta2 = parseFloat((-delta1).toFixed(2));

  return { delta1, delta2 };
}
