const REPEAT_SIT_OUT_WEIGHT = 1000000;

// Each recent rester ranks behind everyone else, so nobody sits out twice in a
// row unless too few others are available. Use the result only to choose
// sit-outs; never save it as the players' real sit-out counts.
function avoidRepeatSitOuts(sitOutCounts, lastSitOutIds) {
  const weighted = { ...sitOutCounts };
  for (const id of new Set(lastSitOutIds ?? [])) weighted[id] = (weighted[id] ?? 0) + REPEAT_SIT_OUT_WEIGHT;
  return weighted;
}

function selectSitOuts(players, numSitOuts, sitOutCounts) {
  if (numSitOuts <= 0) return { playing: players, sittingOut: [] };
  const sorted = [...players].sort((a, b) => {
    const diff = (sitOutCounts[a.id] ?? 0) - (sitOutCounts[b.id] ?? 0);
    if (diff !== 0) return diff;
    return a.rating - b.rating || a.name.localeCompare(b.name);
  });
  return {
    sittingOut: sorted.slice(0, numSitOuts),
    playing: sorted.slice(numSitOuts),
  };
}

function shuffle(items, rng = Math.random) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function selectRandomFairSitOuts(players, numSitOuts, sitOutCounts, rng = Math.random) {
  if (numSitOuts <= 0) return { playing: players, sittingOut: [] };
  const byCount = new Map();
  for (const player of players) {
    const count = sitOutCounts[player.id] ?? 0;
    if (!byCount.has(count)) byCount.set(count, []);
    byCount.get(count).push(player);
  }

  const sittingOut = [];
  for (const count of [...byCount.keys()].sort((a, b) => a - b)) {
    const eligible = shuffle(byCount.get(count), rng);
    for (const player of eligible) {
      if (sittingOut.length >= numSitOuts) break;
      sittingOut.push(player);
    }
    if (sittingOut.length >= numSitOuts) break;
  }

  const sittingOutIds = new Set(sittingOut.map((player) => player.id));
  return {
    sittingOut,
    playing: players.filter((player) => !sittingOutIds.has(player.id)),
  };
}

function buildFreqMap(frequencies) {
  const map = new Map();
  for (const row of frequencies) map.set(`${row.playerId1}_${row.playerId2}`, row.count);
  return map;
}

function opponentFreq(a, b, freqMap) {
  const key = a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
  return freqMap.get(key) ?? 0;
}

const RECENT_PARTNER_REPEAT_WEIGHT = 1000000000;
const PARTNER_REPEAT_WEIGHT = 1000000;
const FRESH_OPPONENT_REWARD = 10000;
const REPEAT_OPPONENT_PENALTY = 2500;
const OPEN_COVERAGE_REPEAT_PENALTY = 50000;
// Grows with the square of past meetings, so a third meeting costs far more than
// a second and is only used when nothing better fits.
const OPPONENT_FREQUENCY_PENALTY = 60000;
const FRESH_COURTMATE_REWARD = 100;
const REPEAT_COURTMATE_PENALTY = 100;
const OPEN_COURTMATE_REPEAT_PENALTY = 250;
const VARIETY_SCORE_TIE_JITTER = 0.001;

function playerPairKey(a, b) {
  const idA = typeof a === 'number' ? a : a.id;
  const idB = typeof b === 'number' ? b : b.id;
  return idA < idB ? `${idA}_${idB}` : `${idB}_${idA}`;
}

function buildOpponentCoverageContext(players, freqMap, ignoredOpponentKeys = new Set()) {
  const missedByPlayer = new Map(players.map((player) => [player.id, 0]));
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const key = playerPairKey(players[i], players[j]);
      if (ignoredOpponentKeys.has(key)) continue;
      if ((freqMap.get(key) ?? 0) === 0) {
        missedByPlayer.set(players[i].id, (missedByPlayer.get(players[i].id) ?? 0) + 1);
        missedByPlayer.set(players[j].id, (missedByPlayer.get(players[j].id) ?? 0) + 1);
      }
    }
  }
  return { missedByPlayer, ignoredOpponentKeys };
}

function buildCourtMateFreqMap(opponentFreqMap, partnerFreqMap = new Map()) {
  const courtMateFreqMap = new Map(opponentFreqMap);
  for (const [key, count] of partnerFreqMap.entries()) {
    courtMateFreqMap.set(key, (courtMateFreqMap.get(key) ?? 0) + count);
  }
  return courtMateFreqMap;
}

function courtMateCoverageScore(group, courtMateFreqMap, coverageContext = null) {
  const players = group.flatMap((unit) => unit.players);
  let score = 0;
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const key = playerPairKey(players[i], players[j]);
      if (coverageContext?.ignoredOpponentKeys?.has(key)) continue;
      const freq = courtMateFreqMap.get(key) ?? 0;
      if (freq === 0) {
        score -= FRESH_COURTMATE_REWARD;
        continue;
      }
      const missedA = coverageContext?.missedByPlayer.get(players[i].id) ?? 0;
      const missedB = coverageContext?.missedByPlayer.get(players[j].id) ?? 0;
      const openCoveragePenalty = missedA > 0 || missedB > 0 ? OPEN_COURTMATE_REPEAT_PENALTY : 0;
      score += REPEAT_COURTMATE_PENALTY + openCoveragePenalty + (freq * freq * REPEAT_COURTMATE_PENALTY);
    }
  }
  return score;
}

function opponentCoverageScore(team1, team2, freqMap, coverageContext = null) {
  const pairings = [
    [team1[0], team2[0]],
    [team1[0], team2[1]],
    [team1[1], team2[0]],
    [team1[1], team2[1]],
  ];
  return pairings.reduce((score, [a, b]) => {
    const key = playerPairKey(a, b);
    const freq = freqMap.get(key) ?? 0;
    if (freq === 0) return score - FRESH_OPPONENT_REWARD;
    const missedA = coverageContext?.missedByPlayer.get(a.id) ?? 0;
    const missedB = coverageContext?.missedByPlayer.get(b.id) ?? 0;
    const openCoveragePenalty = missedA > 0 || missedB > 0 ? OPEN_COVERAGE_REPEAT_PENALTY : 0;
    return score + REPEAT_OPPONENT_PENALTY + openCoveragePenalty + (freq * freq * OPPONENT_FREQUENCY_PENALTY);
  }, 0);
}

function partnerRepeatScore(team1, team2, freqMap, ignoredPartnerKeys = new Set()) {
  const teamKeys = [
    team1[0].id < team1[1].id ? `${team1[0].id}_${team1[1].id}` : `${team1[1].id}_${team1[0].id}`,
    team2[0].id < team2[1].id ? `${team2[0].id}_${team2[1].id}` : `${team2[1].id}_${team2[0].id}`,
  ];
  const teamPairings = [
    [team1[0], team1[1]],
    [team2[0], team2[1]],
  ];
  return teamPairings.reduce((score, [a, b], index) => {
    if (ignoredPartnerKeys.has(teamKeys[index])) return score;
    const freq = opponentFreq(a, b, freqMap);
    return score + (freq * freq);
  }, 0);
}

function varietyCourtScore(
  team1,
  team2,
  freqMap,
  partnerFreqMap = new Map(),
  ignoredPartnerKeys = new Set(),
  recentPartnerFreqMap = new Map(),
  coverageContext = null,
) {
  return (partnerRepeatScore(team1, team2, recentPartnerFreqMap, ignoredPartnerKeys) * RECENT_PARTNER_REPEAT_WEIGHT)
    + (partnerRepeatScore(team1, team2, partnerFreqMap, ignoredPartnerKeys) * PARTNER_REPEAT_WEIGHT)
    + opponentCoverageScore(team1, team2, freqMap, coverageContext);
}

function bestVarietySplit(group, freqMap, partnerFreqMap = new Map(), recentPartnerFreqMap = new Map(), coverageContext = null) {
  return bestOpponentVarietySplit(group, freqMap, partnerFreqMap, recentPartnerFreqMap, coverageContext);
}

function bestOpponentVarietySplit(group, freqMap, partnerFreqMap = new Map(), recentPartnerFreqMap = new Map(), coverageContext = null) {
  const [a, b, c, d] = group;
  const pairings = [
    [[a, b], [c, d]],
    [[a, c], [b, d]],
    [[a, d], [b, c]],
  ];
  const ratingDiff = ([team1, team2]) =>
    Math.abs((team1[0].rating + team1[1].rating) - (team2[0].rating + team2[1].rating));
  return pairings.reduce((prev, curr) => {
    const currScore = varietyCourtScore(curr[0], curr[1], freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, coverageContext);
    const prevScore = varietyCourtScore(prev[0], prev[1], freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, coverageContext);
    if (currScore !== prevScore) return currScore < prevScore ? curr : prev;
    const currRatingDiff = ratingDiff(curr);
    const prevRatingDiff = ratingDiff(prev);
    if (currRatingDiff !== prevRatingDiff) return currRatingDiff < prevRatingDiff ? curr : prev;
    return Math.random() < 0.5 ? curr : prev;
  });
}

function normalizeFixedPairIds(fixedPairIds, players) {
  if (!Array.isArray(fixedPairIds) || fixedPairIds.length === 0) return [];
  const playerIds = new Set(players.map((player) => player.id));
  const used = new Set();
  const pairs = [];
  for (const pair of fixedPairIds) {
    const ids = Array.isArray(pair)
      ? Array.from(new Set(pair.map((id) => Number.parseInt(id, 10)).filter((id) => Number.isInteger(id) && id > 0))).sort((a, b) => a - b)
      : [];
    if (ids.length !== 2 || ids.some((id) => !playerIds.has(id) || used.has(id))) continue;
    ids.forEach((id) => used.add(id));
    pairs.push(ids);
  }
  return pairs;
}

function buildFixedPairUnits(players, fixedPairIds) {
  const byId = new Map(players.map((player) => [player.id, player]));
  const lockedIds = new Set();
  const units = [];
  for (const [id1, id2] of fixedPairIds) {
    const player1 = byId.get(id1);
    const player2 = byId.get(id2);
    if (!player1 || !player2) continue;
    lockedIds.add(id1);
    lockedIds.add(id2);
    units.push({ players: [player1, player2], locked: true });
  }
  for (const player of players) {
    if (!lockedIds.has(player.id)) units.push({ players: [player], locked: false });
  }
  return units;
}

function selectSitOutUnits(units, numSitOuts, sitOutCounts) {
  if (numSitOuts <= 0) return { playingUnits: units, sittingOut: [] };
  let best = null;
  const visit = (index, selected, size, score) => {
    if (size > numSitOuts) return;
    if (size === numSitOuts) {
      const tieScore = score + Math.random() * VARIETY_SCORE_TIE_JITTER;
      if (!best || tieScore < best.score) best = { selected: [...selected], score: tieScore };
      return;
    }
    if (index >= units.length) return;
    const remainingSize = units.slice(index).reduce((sum, unit) => sum + unit.players.length, 0);
    if (size + remainingSize < numSitOuts) return;

    const unit = units[index];
    const unitScore = unit.players.reduce((sum, player) => sum + (sitOutCounts[player.id] ?? 0), 0);
    selected.push(index);
    visit(index + 1, selected, size + unit.players.length, score + unitScore);
    selected.pop();
    visit(index + 1, selected, size, score);
  };
  visit(0, [], 0, 0);

  if (!best) {
    const playerResult = selectSitOuts(
      units.flatMap((unit) => unit.players),
      numSitOuts,
      sitOutCounts,
    );
    const sittingOutIds = new Set(playerResult.sittingOut.map((player) => player.id));
    return {
      sittingOut: playerResult.sittingOut,
      playingUnits: units
        .map((unit) => ({ ...unit, players: unit.players.filter((player) => !sittingOutIds.has(player.id)) }))
        .filter((unit) => unit.players.length > 0),
    };
  }

  const selectedIndexes = new Set(best.selected);
  return {
    sittingOut: best.selected.flatMap((index) => units[index].players),
    playingUnits: units.filter((_, index) => !selectedIndexes.has(index)),
  };
}

function fixedPairGroupScore(
  group,
  freqMap,
  partnerFreqMap = new Map(),
  recentPartnerFreqMap = new Map(),
  coverageContext = null,
  courtMateFreqMap = null,
  courtMateCoverageContext = null,
) {
  const lockedUnits = group.filter((unit) => unit.locked);
  const singles = group.filter((unit) => !unit.locked).flatMap((unit) => unit.players);
  const ignoredPartnerKeys = new Set(lockedUnits.map((unit) => {
    const [a, b] = unit.players;
    return a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
  }));

  const courtMateScore = courtMateCoverageScore(group, courtMateFreqMap ?? buildCourtMateFreqMap(freqMap, partnerFreqMap), courtMateCoverageContext);

  if (lockedUnits.length === 0) {
    const [team1, team2] = bestOpponentVarietySplit(singles, freqMap, partnerFreqMap, recentPartnerFreqMap, coverageContext);
    return courtMateScore + varietyCourtScore(team1, team2, freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, coverageContext);
  }
  if (lockedUnits.length === 1) {
    return courtMateScore + varietyCourtScore(lockedUnits[0].players, singles, freqMap, partnerFreqMap, ignoredPartnerKeys, recentPartnerFreqMap, coverageContext);
  }
  return courtMateScore + varietyCourtScore(lockedUnits[0].players, lockedUnits[1].players, freqMap, partnerFreqMap, ignoredPartnerKeys, recentPartnerFreqMap, coverageContext);
}

function buildFixedPairGroups(units, courtCount, freqMap, partnerFreqMap = new Map(), recentPartnerFreqMap = new Map()) {
  const unitIndexes = units.map((_, index) => index);
  const lockedOpponentKeys = new Set(units.filter((unit) => unit.locked).map((unit) => playerPairKey(unit.players[0], unit.players[1])));
  const allPlayers = units.flatMap((unit) => unit.players);
  const coverageContext = buildOpponentCoverageContext(
    allPlayers,
    freqMap,
    lockedOpponentKeys,
  );
  const courtMateFreqMap = buildCourtMateFreqMap(freqMap, partnerFreqMap);
  const courtMateCoverageContext = buildOpponentCoverageContext(allPlayers, courtMateFreqMap, lockedOpponentKeys);
  const candidates = [];
  const visit = (start, indexes, size) => {
    if (size === 4) {
      const group = indexes.map((index) => units[index]);
      const score = fixedPairGroupScore(
        group,
        freqMap,
        partnerFreqMap,
        recentPartnerFreqMap,
        coverageContext,
        courtMateFreqMap,
        courtMateCoverageContext,
      );
      candidates.push({ indexes: [...indexes], group, score: score + Math.random() * VARIETY_SCORE_TIE_JITTER });
      return;
    }
    if (size > 4) return;
    for (let i = start; i < units.length; i += 1) {
      indexes.push(i);
      visit(i + 1, indexes, size + units[i].players.length);
      indexes.pop();
    }
  };
  visit(0, [], 0);
  candidates.sort((a, b) => a.score - b.score);

  const byFirstUnit = new Map();
  for (const candidate of candidates) {
    for (const index of candidate.indexes) {
      if (!byFirstUnit.has(index)) byFirstUnit.set(index, []);
      byFirstUnit.get(index).push(candidate);
    }
  }

  let bestGroups = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const search = (chosen, used, score) => {
    if (score >= bestScore) return;
    if (chosen.length === courtCount) {
      if (used.size === units.length) {
        bestGroups = chosen.map((candidate) => candidate.group);
        bestScore = score;
      }
      return;
    }
    const firstUnused = unitIndexes.find((index) => !used.has(index));
    if (firstUnused == null) return;
    const optionLimit = units.length <= 18 ? 40 : 120;
    const options = (byFirstUnit.get(firstUnused) ?? [])
      .filter((candidate) => candidate.indexes.every((index) => !used.has(index)))
      .slice(0, optionLimit);
    for (const candidate of options) {
      candidate.indexes.forEach((index) => used.add(index));
      chosen.push(candidate);
      search(chosen, used, score + candidate.score);
      chosen.pop();
      candidate.indexes.forEach((index) => used.delete(index));
    }
  };
  search([], new Set(), 0);
  if (bestGroups) return bestGroups;

  let fallbackBestGroups = null;
  let fallbackBestScore = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const remaining = shuffle(units);
    const groups = [];
    let failed = false;
    for (let courtIndex = 0; courtIndex < courtCount; courtIndex += 1) {
      const group = [];
      let size = 0;
      while (size < 4) {
        const nextIndex = remaining.findIndex((unit) => size + unit.players.length <= 4);
        if (nextIndex < 0) {
          failed = true;
          break;
        }
        const [next] = remaining.splice(nextIndex, 1);
        group.push(next);
        size += next.players.length;
      }
      if (failed) break;
      groups.push(group);
    }
    if (failed || groups.length !== courtCount) continue;
    const score = groups.reduce((sum, group) => sum + fixedPairGroupScore(
      group,
      freqMap,
      partnerFreqMap,
      recentPartnerFreqMap,
      coverageContext,
      courtMateFreqMap,
      courtMateCoverageContext,
    ), 0);
    if (score < fallbackBestScore) {
      fallbackBestGroups = groups;
      fallbackBestScore = score;
    }
  }
  return fallbackBestGroups;
}

function teamsForFixedPairGroup(group, freqMap, partnerFreqMap = new Map(), recentPartnerFreqMap = new Map(), coverageContext = null) {
  const lockedUnits = group.filter((unit) => unit.locked);
  const singles = group.filter((unit) => !unit.locked).flatMap((unit) => unit.players);
  if (lockedUnits.length === 0) return bestOpponentVarietySplit(singles, freqMap, partnerFreqMap, recentPartnerFreqMap, coverageContext);
  if (lockedUnits.length === 1) return [lockedUnits[0].players, singles];
  return [lockedUnits[0].players, lockedUnits[1].players];
}

function generateSkillMatchups(players, sitOutCounts, numCourts) {
  const courtCount = numCourts || Math.floor(players.length / 4);
  const { playing, sittingOut } = selectSitOuts(players, players.length - courtCount * 4, sitOutCounts);
  const sorted = [...playing].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
  const courtGroups = Array.from({ length: courtCount }, () => []);
  for (let i = 0; i < sorted.length; i += 1) {
    const round = Math.floor(i / courtCount);
    const courtIndex = round % 2 === 0 ? i % courtCount : courtCount - 1 - (i % courtCount);
    courtGroups[courtIndex].push(sorted[i]);
  }
  const courts = courtGroups.map((group, idx) => {
    const [a, b, c, d] = group;
    const pairings = [
      [[a, b], [c, d]],
      [[a, c], [b, d]],
      [[a, d], [b, c]],
    ];
    const avg = (team) => (team[0].rating + team[1].rating) / 2;
    const best = pairings.reduce((prev, curr) =>
      Math.abs(avg(curr[0]) - avg(curr[1])) < Math.abs(avg(prev[0]) - avg(prev[1])) ? curr : prev);
    return { team1: best[0], team2: best[1], courtNumber: idx + 1 };
  });
  return { courts, sittingOut };
}

// ---------------------------------------------------------------------------
// Variety without locked pairs: partner variety first, then opponent variety.
//
// Every candidate round gets two scores, compared in order:
//   1. Partner score. Each team adds 3^(times those two have partnered before),
//      plus a large penalty if they partnered last round.
//   2. Opponent score. Each opponent pair adds 3^(times they have faced each
//      other before). Small tie-breaks are added here too: the pair faced each
//      other last round, a pair shares a court again in the other role (past
//      partners now opponents, or past opponents now partners), and the gap
//      between team ratings.
// A round with a lower partner score always beats one with a higher partner
// score, whatever their opponent scores. Because each meeting triples a pair's
// cost, a pair's next meeting costs more than all its earlier meetings together,
// which steers the search to new pairs and keeps repeats even.
//
// The search is a heuristic, not an exhaustive one: local search (swap two
// players between courts) from random starts and fair sit-out choices, plus one
// round of lookahead. It usually finds the best round but cannot promise it.
// All of the searching for one round shares one time budget. It is a target,
// not a hard cap: the first start of a search always runs to completion so
// there is always an answer, even when time has already run out.
// ---------------------------------------------------------------------------
const VARIETY_REPEAT_GROWTH = 3;
const VARIETY_RECENT_PARTNER_SCORE = 1e9;
const VARIETY_RECENT_OPPONENT_SCORE = 1.5;
const VARIETY_ROLE_SWAP_SCORE = 0.25;
const VARIETY_RATING_GAP_SCORE = 0.001;
const VARIETY_RESTARTS = 24;
const VARIETY_SIT_OUT_TRIES = 6;
const VARIETY_LOOKAHEAD_OPTIONS = 8;
const VARIETY_HARD_SEARCH_FACTOR = 4;
const VARIETY_TIME_BUDGET_MS = 300;
const VARIETY_EPSILON = 1e-9;

function compareVarietyScores(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i] - b[i]) > VARIETY_EPSILON) return a[i] - b[i];
  }
  return 0;
}

function emptyMatrix(n) {
  return Array.from({ length: n }, () => new Float64Array(n));
}

// partner: partner history only. opponent and partnerTieBreak: everything that
// counts towards the opponent score.
function buildVarietyScoreMatrices(players, history) {
  const n = players.length;
  const partner = emptyMatrix(n);
  const partnerTieBreak = emptyMatrix(n);
  const opponent = emptyMatrix(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const key = playerPairKey(players[i], players[j]);
      const partnerCount = history.partners.get(key) ?? 0;
      const opponentCount = history.opponents.get(key) ?? 0;
      const partnerScore = (history.recentPartners.get(key) ? VARIETY_RECENT_PARTNER_SCORE : 0)
        + (VARIETY_REPEAT_GROWTH ** partnerCount);
      const tieBreak = opponentCount * VARIETY_ROLE_SWAP_SCORE;
      const opponentScore = (history.recentOpponents.get(key) ? VARIETY_RECENT_OPPONENT_SCORE : 0)
        + (VARIETY_REPEAT_GROWTH ** opponentCount)
        + partnerCount * VARIETY_ROLE_SWAP_SCORE;
      partner[i][j] = partner[j][i] = partnerScore;
      partnerTieBreak[i][j] = partnerTieBreak[j][i] = tieBreak;
      opponent[i][j] = opponent[j][i] = opponentScore;
    }
  }
  return { partner, partnerTieBreak, opponent };
}

const VARIETY_SPLITS = [
  [0, 1, 2, 3],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
];

// Best split of four players (indexes into players) into two teams.
function bestVarietyCourt(group, matrices, players) {
  let best = null;
  for (const [w, x, y, z] of VARIETY_SPLITS) {
    const a = group[w];
    const b = group[x];
    const c = group[y];
    const d = group[z];
    const ratingGap = Math.abs((players[a].rating + players[b].rating) - (players[c].rating + players[d].rating));
    const partnerScore = matrices.partner[a][b] + matrices.partner[c][d];
    const opponentScore = matrices.opponent[a][c] + matrices.opponent[a][d] + matrices.opponent[b][c] + matrices.opponent[b][d]
      + matrices.partnerTieBreak[a][b] + matrices.partnerTieBreak[c][d]
      + ratingGap * VARIETY_RATING_GAP_SCORE;
    const score = [partnerScore, opponentScore];
    if (!best || compareVarietyScores(score, best.score) < 0) best = { score, team1: [a, b], team2: [c, d] };
  }
  return best;
}

function addScores(a, b) {
  return [a[0] + b[0], a[1] + b[1]];
}

function isPastDeadline(search) {
  return Date.now() > search.deadline;
}

// Local search over court groupings from several random starts. Returns one
// candidate per start. The first start always runs, even past the deadline.
function optimiseVarietyCourts(playerCount, courtCount, matrices, players, search, restarts) {
  const candidates = [];
  for (let restart = 0; restart < restarts; restart += 1) {
    if (restart > 0 && isPastDeadline(search)) break;
    const order = shuffle(Array.from({ length: playerCount }, (_, i) => i), search.rng);
    const groups = Array.from({ length: courtCount }, (_, c) => order.slice(c * 4, c * 4 + 4));
    const courtScores = groups.map((group) => bestVarietyCourt(group, matrices, players).score);
    let improved = true;
    while (improved) {
      improved = false;
      for (let c1 = 0; c1 < courtCount; c1 += 1) {
        for (let c2 = c1 + 1; c2 < courtCount; c2 += 1) {
          for (let p1 = 0; p1 < 4; p1 += 1) {
            for (let p2 = 0; p2 < 4; p2 += 1) {
              const g1 = groups[c1];
              const g2 = groups[c2];
              [g1[p1], g2[p2]] = [g2[p2], g1[p1]];
              const score1 = bestVarietyCourt(g1, matrices, players).score;
              const score2 = bestVarietyCourt(g2, matrices, players).score;
              if (compareVarietyScores(addScores(score1, score2), addScores(courtScores[c1], courtScores[c2])) < 0) {
                courtScores[c1] = score1;
                courtScores[c2] = score2;
                improved = true;
              } else {
                [g1[p1], g2[p2]] = [g2[p2], g1[p1]];
              }
            }
          }
        }
      }
    }
    candidates.push({ score: courtScores.reduce(addScores, [0, 0]), groups: groups.map((group) => [...group]) });
  }
  return candidates;
}

function varietyRoundKey(courts) {
  const team = (players) => players.map((player) => player.id).sort((x, y) => x - y).join('+');
  return courts
    .map(({ team1, team2 }) => [team(team1), team(team2)].sort().join(' v '))
    .sort()
    .join(' | ');
}

function varietyHistoryAfterRound(history, courts) {
  const opponents = new Map(history.opponents);
  const partners = new Map(history.partners);
  const recentPartners = new Map();
  const recentOpponents = new Map();
  const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const { team1, team2 } of courts) {
    for (const [a, b] of [team1, team2]) {
      add(partners, playerPairKey(a, b));
      add(recentPartners, playerPairKey(a, b));
    }
    for (const a of team1) {
      for (const b of team2) {
        add(opponents, playerPairKey(a, b));
        add(recentOpponents, playerPairKey(a, b));
      }
    }
  }
  return { opponents, partners, recentPartners, recentOpponents };
}

// Distinct rounds found, best first. With keepAll, every round whose partner
// score equals the best one is kept, whatever its opponent score.
function findVarietyRounds(players, sitOutCounts, courtCount, history, search, { sitOutTries, restarts, keepAll }) {
  const numSitOuts = players.length - courtCount * 4;
  const tries = numSitOuts > 0 ? sitOutTries : 1;
  let options = [];
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0 && isPastDeadline(search)) break;
    const { playing, sittingOut } = selectRandomFairSitOuts(players, numSitOuts, sitOutCounts, search.rng);
    const matrices = buildVarietyScoreMatrices(playing, history);
    for (const candidate of optimiseVarietyCourts(playing.length, courtCount, matrices, playing, search, restarts)) {
      const courts = candidate.groups.map((group, i) => {
        const court = bestVarietyCourt(group, matrices, playing);
        return {
          team1: court.team1.map((index) => playing[index]),
          team2: court.team2.map((index) => playing[index]),
          courtNumber: i + 1,
        };
      });
      const key = varietyRoundKey(courts);
      if (!options.some((option) => option.key === key)) options.push({ score: candidate.score, courts, sittingOut, key });
    }
  }
  options.sort((a, b) => compareVarietyScores(a.score, b.score));
  if (!keepAll) return options.slice(0, 1);
  const bestPartnerScore = options[0].score[0];
  return options.filter((option) => Math.abs(option.score[0] - bestPartnerScore) <= VARIETY_EPSILON);
}

function sitOutCountsAfterRound(sitOutCounts, sittingOut) {
  const next = { ...sitOutCounts };
  for (const player of sittingOut) next[player.id] = (next[player.id] ?? 0) + 1 + REPEAT_SIT_OUT_WEIGHT;
  return next;
}

function generateCoverageVarietyMatchups(players, sitOutCounts, numCourts, history, options = {}) {
  const courtCount = numCourts || Math.floor(players.length / 4);
  if (courtCount <= 0) return { courts: [], sittingOut: [] };
  const search = {
    rng: options.rng ?? Math.random,
    deadline: Date.now() + (options.timeBudgetMs ?? VARIETY_TIME_BUDGET_MS),
  };
  let rounds = findVarietyRounds(players, sitOutCounts, courtCount, history, search, {
    sitOutTries: VARIETY_SIT_OUT_TRIES,
    restarts: VARIETY_RESTARTS,
    keepAll: true,
  });
  // Every team new together scores exactly 1 per team. If nothing that good was
  // found, search harder while time allows: such a round often exists but is
  // hard to reach.
  const teamCount = courtCount * 2;
  if (rounds[0].score[0] > teamCount + VARIETY_EPSILON && !isPastDeadline(search)) {
    const harder = findVarietyRounds(players, sitOutCounts, courtCount, history, search, {
      sitOutTries: VARIETY_SIT_OUT_TRIES * 2,
      restarts: VARIETY_RESTARTS * VARIETY_HARD_SEARCH_FACTOR,
      keepAll: true,
    });
    if (compareVarietyScores([harder[0].score[0]], [rounds[0].score[0]]) < 0) rounds = harder;
    else if (compareVarietyScores([harder[0].score[0]], [rounds[0].score[0]]) === 0) {
      const keys = new Set(rounds.map((round) => round.key));
      rounds = rounds.concat(harder.filter((round) => !keys.has(round.key)))
        .sort((a, b) => compareVarietyScores(a.score, b.score));
    }
  }
  // Lookahead: all these rounds tie on partners. Pick the one that leaves the
  // best partner score next round, then the best opponent score now, then next.
  let best = { rank: null, round: rounds[0] };
  if (rounds.length > 1) {
    for (const round of rounds.slice(0, VARIETY_LOOKAHEAD_OPTIONS)) {
      if (best.rank && isPastDeadline(search)) break;
      const [next] = findVarietyRounds(
        players,
        sitOutCountsAfterRound(sitOutCounts, round.sittingOut),
        courtCount,
        varietyHistoryAfterRound(history, round.courts),
        search,
        { sitOutTries: 2, restarts: VARIETY_RESTARTS, keepAll: false },
      );
      const rank = [next.score[0], round.score[1], next.score[1]];
      if (!best.rank || compareVarietyScores(rank, best.rank) < 0) best = { rank, round };
    }
  }
  return { courts: best.round.courts, sittingOut: best.round.sittingOut };
}

function generateVarietyMatchups(
  players,
  sitOutCounts,
  freqMap,
  numCourts,
  fixedPairIds = [],
  partnerFreqMap = new Map(),
  recentPartnerFreqMap = new Map(),
  recentOpponentFreqMap = new Map(),
  options = {},
) {
  const courtCount = numCourts || Math.floor(players.length / 4);
  const fixedPairs = normalizeFixedPairIds(fixedPairIds, players);
  if (fixedPairs.length > 0) {
    const units = buildFixedPairUnits(players, fixedPairs);
    const { playingUnits, sittingOut } = selectSitOutUnits(units, players.length - courtCount * 4, sitOutCounts);
    const ignoredOpponentKeys = new Set(fixedPairs.map(([id1, id2]) => playerPairKey(id1, id2)));
    const coverageContext = buildOpponentCoverageContext(playingUnits.flatMap((unit) => unit.players), freqMap, ignoredOpponentKeys);
    const groups = buildFixedPairGroups(shuffle(playingUnits), courtCount, freqMap, partnerFreqMap, recentPartnerFreqMap);
    if (groups) {
      const courts = groups.map((group, i) => {
        const [team1, team2] = teamsForFixedPairGroup(group, freqMap, partnerFreqMap, recentPartnerFreqMap, coverageContext);
        return { team1, team2, courtNumber: i + 1 };
      });
      return { courts, sittingOut };
    }
  }
  return generateCoverageVarietyMatchups(players, sitOutCounts, courtCount, {
    opponents: freqMap,
    partners: partnerFreqMap,
    recentPartners: recentPartnerFreqMap,
    recentOpponents: recentOpponentFreqMap,
  }, options);
}

function generateRatingMatchups(players, sitOutCounts, numCourts, explicitSitOutIds, rng = Math.random) {
  const courtCount = numCourts || Math.floor(players.length / 4);
  const numSitOuts = Math.max(0, players.length - courtCount * 4);
  let playing;
  let sittingOut;

  if (Array.isArray(explicitSitOutIds)) {
    const explicitIds = new Set(explicitSitOutIds);
    sittingOut = players.filter((player) => explicitIds.has(player.id));
    playing = players.filter((player) => !explicitIds.has(player.id));
  } else {
    ({ playing, sittingOut } = selectRandomFairSitOuts(players, numSitOuts, sitOutCounts, rng));
  }

  const sorted = [...playing].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
  const courts = Array.from({ length: courtCount }, (_, idx) => {
    const group = shuffle(sorted.slice(idx * 4, idx * 4 + 4), rng);
    return {
      team1: [group[0], group[1]],
      team2: [group[2], group[3]],
      courtNumber: idx + 1,
    };
  });
  return { courts, sittingOut };
}

function developmentPairingScore(pairing, balanceMode) {
  const partnerGap = (team) => Math.abs(team[0].rating - team[1].rating);
  const teamTotal = (team) => team[0].rating + team[1].rating;
  const gap1 = partnerGap(pairing[0]);
  const gap2 = partnerGap(pairing[1]);
  const mixPreference = -(gap1 + gap2) * 0.05;
  const balancePenalty = balanceMode === 'balanced'
    ? Math.abs(teamTotal(pairing[0]) - teamTotal(pairing[1])) * 8
    : 0;
  return balancePenalty + mixPreference;
}

function bestDevelopmentSplit(group, balanceMode) {
  const [a, b, c, d] = group;
  const pairings = [
    [[a, b], [c, d]],
    [[a, c], [b, d]],
    [[a, d], [b, c]],
  ];
  return pairings.reduce((prev, curr) =>
    developmentPairingScore(curr, balanceMode) < developmentPairingScore(prev, balanceMode)
      ? curr
      : prev);
}

function buildDevelopmentGroups(players, courtCount, maxSkillGap) {
  const remaining = [...players].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
  const groups = [];
  for (let i = 0; i < courtCount; i += 1) {
    const lead = remaining.shift();
    if (!lead) break;
    const group = [lead];

    while (group.length < 4 && remaining.length > 0) {
      const eligible = remaining
        .filter((player) => lead.rating - player.rating <= maxSkillGap)
        .sort((a, b) => a.rating - b.rating || a.name.localeCompare(b.name));
      const next = eligible[0] || remaining[0];
      group.push(next);
      remaining.splice(remaining.findIndex((player) => player.id === next.id), 1);
    }

    groups.push(group);
  }
  return groups;
}

function generateDevelopmentMatchups(players, sitOutCounts, maxSkillGap, balanceMode, numCourts) {
  const courtCount = numCourts || Math.floor(players.length / 4);
  const safeMaxSkillGap = Number.isFinite(Number(maxSkillGap)) ? Math.max(0, Number(maxSkillGap)) : 3;
  const safeBalanceMode = balanceMode === 'random' ? 'random' : 'balanced';
  const { playing, sittingOut } = selectSitOuts(players, players.length - courtCount * 4, sitOutCounts);
  const groups = buildDevelopmentGroups(playing, courtCount, safeMaxSkillGap);
  const courts = groups.map((group, idx) => {
    const [team1, team2] = bestDevelopmentSplit(group, safeBalanceMode);
    return { team1, team2, courtNumber: idx + 1 };
  });
  return { courts, sittingOut };
}

function loadOpponentFrequencies(db, sessionId, clubId) {
  const clubClause = clubId ? 'AND m.clubId = ?' : '';
  const params = clubId ? [sessionId, clubId] : [sessionId];
  const rows = db.prepare(`
    SELECT
      MIN(mp1.playerId, mp2.playerId) AS playerId1,
      MAX(mp1.playerId, mp2.playerId) AS playerId2,
      COUNT(*) AS count
    FROM match_players mp1
    JOIN match_players mp2
      ON mp2.matchId = mp1.matchId
     AND mp2.playerId > mp1.playerId
     AND mp2.team != mp1.team
    JOIN matches m ON m.id = mp1.matchId
    WHERE m.sessionId = ?
      ${clubClause}
    GROUP BY playerId1, playerId2
  `).all(...params);
  return buildFreqMap(rows);
}

function loadPartnerFrequencies(db, sessionId, clubId) {
  const clubClause = clubId ? 'AND m.clubId = ?' : '';
  const params = clubId ? [sessionId, clubId] : [sessionId];
  const rows = db.prepare(`
    SELECT
      MIN(mp1.playerId, mp2.playerId) AS playerId1,
      MAX(mp1.playerId, mp2.playerId) AS playerId2,
      COUNT(*) AS count
    FROM match_players mp1
    JOIN match_players mp2
      ON mp2.matchId = mp1.matchId
     AND mp2.playerId > mp1.playerId
     AND mp2.team = mp1.team
    JOIN matches m ON m.id = mp1.matchId
    WHERE m.sessionId = ?
      ${clubClause}
    GROUP BY playerId1, playerId2
  `).all(...params);
  return buildFreqMap(rows);
}

function loadRoundPartnerFrequencies(db, roundId, clubId) {
  const clubClause = clubId ? 'AND m.clubId = ?' : '';
  const params = clubId ? [roundId, clubId] : [roundId];
  const rows = db.prepare(`
    SELECT
      MIN(mp1.playerId, mp2.playerId) AS playerId1,
      MAX(mp1.playerId, mp2.playerId) AS playerId2,
      COUNT(*) AS count
    FROM session_round_courts c
    JOIN matches m ON m.id = c.finalMatchId
    JOIN match_players mp1 ON mp1.matchId = m.id
    JOIN match_players mp2
      ON mp2.matchId = mp1.matchId
     AND mp2.playerId > mp1.playerId
     AND mp2.team = mp1.team
    WHERE c.roundId = ?
      ${clubClause}
    GROUP BY playerId1, playerId2
  `).all(...params);
  return buildFreqMap(rows);
}

// Rounds finished with "Next matchup" have no match rows, so their pairings are
// read from the published courts instead.
function loadSkippedRoundPairs(db, sessionId) {
  const courts = db.prepare(`
    SELECT c.roundId, c.team1Player1Id, c.team1Player2Id, c.team2Player1Id, c.team2Player2Id
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    WHERE r.sessionId = ? AND r.status = 'complete' AND r.resultsSkipped = 1
  `).all(sessionId);
  return courts.flatMap((court) => {
    const team1 = [court.team1Player1Id, court.team1Player2Id];
    const team2 = [court.team2Player1Id, court.team2Player2Id];
    const pair = (a, b, partners) => ({
      roundId: court.roundId,
      playerId1: Math.min(a, b),
      playerId2: Math.max(a, b),
      partners,
    });
    return [
      pair(...team1, true),
      pair(...team2, true),
      ...team1.flatMap((a) => team2.map((b) => pair(a, b, false))),
    ];
  });
}

// Opponent pairs from one round's courts that were played: recorded, or ended
// with "Next matchup".
function loadRoundOpponentFrequencies(db, roundId) {
  const courts = db.prepare(`
    SELECT c.team1Player1Id, c.team1Player2Id, c.team2Player1Id, c.team2Player2Id
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    WHERE c.roundId = ? AND (c.finalMatchId IS NOT NULL OR r.resultsSkipped = 1)
  `).all(roundId);
  const map = new Map();
  for (const court of courts) {
    for (const a of [court.team1Player1Id, court.team1Player2Id]) {
      for (const b of [court.team2Player1Id, court.team2Player2Id]) {
        const key = playerPairKey(a, b);
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
  }
  return map;
}

function loadSessionPairHistory(db, sessionId, clubId, latestRoundId) {
  const opponents = loadOpponentFrequencies(db, sessionId, clubId);
  const partners = loadPartnerFrequencies(db, sessionId, clubId);
  const recentPartners = loadRoundPartnerFrequencies(db, latestRoundId, clubId);
  const recentOpponents = loadRoundOpponentFrequencies(db, latestRoundId);
  const add = (map, pair) => {
    const key = `${pair.playerId1}_${pair.playerId2}`;
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  for (const pair of loadSkippedRoundPairs(db, sessionId)) {
    add(pair.partners ? partners : opponents, pair);
    if (pair.partners && pair.roundId === latestRoundId) add(recentPartners, pair);
  }
  return { opponents, partners, recentPartners, recentOpponents };
}

function buildIntercourtScheduleServer(group, freqMap) {
  if (group.length === 4) {
    const [a, b, c, d] = group;
    const pairings = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
    return pairings.map(([team1, team2], i) => ({ team1, team2, matchupNumber: i + 1 }));
  }
  const opponentScore = (team1, team2) =>
    opponentFreq(team1[0], team2[0], freqMap)
    + opponentFreq(team1[0], team2[1], freqMap)
    + opponentFreq(team1[1], team2[0], freqMap)
    + opponentFreq(team1[1], team2[1], freqMap);
  if (group.length === 5) {
    const schedule = [
      [[0, 1], [2, 3]],
      [[0, 2], [3, 4]],
      [[0, 4], [1, 2]],
      [[0, 3], [1, 4]],
      [[1, 3], [2, 4]],
    ];
    return schedule
      .map(([t1, t2]) => ({
        team1: [group[t1[0]], group[t1[1]]],
        team2: [group[t2[0]], group[t2[1]]],
      }))
      .sort((a, b) => opponentScore(a.team1, a.team2) - opponentScore(b.team1, b.team2))
      .map(({ team1, team2 }, i) => ({ team1, team2, matchupNumber: i + 1 }));
  }
  // n=6
  const schedule = [
    [[0, 1], [2, 3]],
    [[0, 2], [4, 5]],
    [[0, 3], [1, 4]],
    [[0, 4], [1, 5]],
    [[0, 5], [2, 4]],
    [[1, 2], [3, 5]],
    [[1, 3], [2, 5]],
    [[3, 4], [0, 1]],
  ];
  return schedule
    .map(([t1, t2]) => ({
      team1: [group[t1[0]], group[t1[1]]],
      team2: [group[t2[0]], group[t2[1]]],
    }))
    .sort((a, b) => opponentScore(a.team1, a.team2) - opponentScore(b.team1, b.team2))
    .map(({ team1, team2 }, i) => ({ team1, team2, matchupNumber: i + 1 }));
}

function generateIntercourtMatchups(players, sitOutCounts, freqMap, groupingMode, groupSize, numCourts) {
  const safeGroupSize = [4, 5, 6].includes(groupSize) ? groupSize : 4;
  const courtCount = numCourts || Math.floor(players.length / safeGroupSize);
  const { playing, sittingOut } = selectSitOuts(players, players.length - courtCount * safeGroupSize, sitOutCounts);

  const overallAvg = playing.reduce((sum, p) => sum + p.rating, 0) / Math.max(1, playing.length);
  const groupScore = (group) => {
    let repeatScore = 0;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) repeatScore += opponentFreq(group[i], group[j], freqMap);
    }
    const ratings = group.map((p) => p.rating);
    const spread = Math.max(...ratings) - Math.min(...ratings);
    if (groupingMode !== 'skilled') return repeatScore * 100;
    const groupAvg = ratings.reduce((s, r) => s + r, 0) / ratings.length;
    return repeatScore * 100 + Math.abs(groupAvg - overallAvg) * 8 + spread * 2;
  };

  let bestGroups = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 80; attempt++) {
    const shuffled = shuffle([...playing]);
    const groups = Array.from({ length: courtCount }, (_, i) =>
      shuffled.slice(i * safeGroupSize, i * safeGroupSize + safeGroupSize),
    );
    const score = groups.reduce((sum, g) => sum + groupScore(g), 0);
    if (score < bestScore) { bestGroups = groups; bestScore = score; }
  }

  const courts = (bestGroups ?? []).flatMap((group, courtIdx) =>
    buildIntercourtScheduleServer(group, freqMap).map(({ team1, team2, matchupNumber }) => ({
      team1, team2, courtNumber: courtIdx + 1, matchupNumber,
    })),
  );
  return { courts, sittingOut };
}

module.exports = {
  avoidRepeatSitOuts,
  bestDevelopmentSplit,
  bestVarietySplit,
  buildFreqMap,
  developmentPairingScore,
  generateDevelopmentMatchups,
  generateIntercourtMatchups,
  generateRatingMatchups,
  generateSkillMatchups,
  generateCoverageVarietyMatchups,
  generateVarietyMatchups,
  loadOpponentFrequencies,
  loadPartnerFrequencies,
  loadRoundPartnerFrequencies,
  loadSessionPairHistory,
  loadSkippedRoundPairs,
  opponentFreq,
  selectRandomFairSitOuts,
  selectSitOuts,
  shuffle,
};
