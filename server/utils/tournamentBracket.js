function sortRegistrationsForSeed(registrations) {
  return [...registrations].sort((a, b) => {
    const aSeeded = a.seed !== null && a.seed !== undefined;
    const bSeeded = b.seed !== null && b.seed !== undefined;
    if (aSeeded && bSeeded && a.seed !== b.seed) return a.seed - b.seed;
    if (aSeeded !== bSeeded) return aSeeded ? -1 : 1;
    const ratingDiff = (b.averageRating ?? 0) - (a.averageRating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    const created = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
    if (created !== 0) return created;
    return a.id - b.id;
  });
}

function shuffleRegistrations(registrations, random = Math.random) {
  const shuffled = [...registrations];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function orderRegistrationsForDraw(registrations, drawMethod = 'random', random = Math.random) {
  if (drawMethod === 'seeded') return sortRegistrationsForSeed(registrations);
  return shuffleRegistrations(registrations, random);
}

function buildRoundRobinMatches(registrations, { poolKey = null, stage = 'pool', roundNumber = 1 } = {}) {
  const matches = [];
  let position = 1;
  for (let i = 0; i < registrations.length; i += 1) {
    for (let j = i + 1; j < registrations.length; j += 1) {
      matches.push({
        poolKey,
        stage,
        roundNumber,
        position,
        reg1Id: registrations[i].id,
        reg2Id: registrations[j].id,
        isBye: false,
        winnerId: null,
        status: 'pending',
      });
      position += 1;
    }
  }
  return matches;
}

function choosePoolCount(teamCount) {
  if (teamCount <= 7) return 1;
  let poolCount = Math.ceil(teamCount / 6);
  while (poolCount > 1 && Math.floor(teamCount / poolCount) < 4) {
    poolCount -= 1;
  }
  return poolCount;
}

function buildPoolAssignments(registrations) {
  const poolCount = choosePoolCount(registrations.length);
  const pools = Array.from({ length: poolCount }, (_, index) => ({
    key: `pool-${index + 1}`,
    name: `Pool ${String.fromCharCode(65 + index)}`,
    roundNumber: 1,
    registrations: [],
  }));

  registrations.forEach((registration, index) => {
    const row = Math.floor(index / poolCount);
    const column = index % poolCount;
    const poolIndex = row % 2 === 0 ? column : poolCount - 1 - column;
    pools[poolIndex].registrations.push(registration);
  });

  return pools;
}

function buildSingleElimFirstRound(registrations) {
  const bracketSize = 2 ** Math.ceil(Math.log2(registrations.length));
  const byeCount = bracketSize - registrations.length;
  const matches = [];
  let low = registrations.length - 1;

  for (let high = 0; high < Math.ceil(bracketSize / 2); high += 1) {
    const topSeed = registrations[high];
    if (!topSeed) break;
    if (high < byeCount) {
      matches.push({
        poolKey: null,
        stage: 'playoff',
        roundNumber: 1,
        position: high + 1,
        reg1Id: topSeed.id,
        reg2Id: null,
        isBye: true,
        winnerId: topSeed.id,
        status: 'complete',
      });
      continue;
    }
    const bottomSeed = registrations[low];
    matches.push({
      poolKey: null,
      stage: 'playoff',
      roundNumber: 1,
      position: high + 1,
      reg1Id: topSeed.id,
      reg2Id: bottomSeed?.id ?? null,
      isBye: !bottomSeed,
      winnerId: bottomSeed ? null : topSeed.id,
      status: bottomSeed ? 'pending' : 'complete',
    });
    low -= 1;
  }

  return matches;
}

function generateDivisionSchedule(division, registrations, options = {}) {
  if (registrations.length < 2) {
    throw new Error('At least two confirmed registrations are required to generate matches.');
  }

  const ordered = orderRegistrationsForDraw(registrations, division.drawMethod, options.random);
  if (division.format === 'round_robin') {
    return {
      pools: [],
      matches: buildRoundRobinMatches(ordered),
    };
  }

  if (division.format === 'pool_playoff') {
    const pools = buildPoolAssignments(ordered);
    const matches = pools.flatMap((pool) =>
      buildRoundRobinMatches(pool.registrations, { poolKey: pool.key, stage: 'pool', roundNumber: 1 })
    );
    return { pools, matches };
  }

  if (division.format === 'single_elim') {
    return {
      pools: [],
      matches: buildSingleElimFirstRound(ordered),
    };
  }

  throw new Error(`Unsupported division format: ${division.format}`);
}

module.exports = {
  buildPoolAssignments,
  buildRoundRobinMatches,
  buildSingleElimFirstRound,
  generateDivisionSchedule,
  orderRegistrationsForDraw,
  shuffleRegistrations,
  sortRegistrationsForSeed,
};
