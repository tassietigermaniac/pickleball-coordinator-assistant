const test = require('node:test');
const assert = require('node:assert/strict');
const {
  avoidRepeatSitOuts,
  bestVarietySplit,
  generateDevelopmentMatchups,
  generateIntercourtMatchups,
  generateRatingMatchups,
  generateSkillMatchups,
  generateVarietyMatchups,
  loadOpponentFrequencies,
  loadPartnerFrequencies,
  loadRoundPartnerFrequencies,
  selectRandomFairSitOuts,
} = require('./matchups');

const players = [
  { id: 1, name: 'A', rating: 6.0 },
  { id: 2, name: 'B', rating: 5.8 },
  { id: 3, name: 'C', rating: 5.2 },
  { id: 4, name: 'D', rating: 5.0 },
  { id: 5, name: 'E', rating: 4.8 },
];

function withMockedRandom(values, fn) {
  const original = Math.random;
  let index = 0;
  Math.random = () => values[index++ % values.length];
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

test('skill generator fills courts and rotates the lowest sit-out count first', () => {
  const generated = generateSkillMatchups(players, { 1: 2, 2: 2, 3: 1, 4: 1, 5: 0 }, 1);
  assert.equal(generated.courts.length, 1);
  assert.equal(generated.sittingOut.length, 1);
  assert.equal(generated.sittingOut[0].id, 5);
  const courtPlayers = new Set([
    ...generated.courts[0].team1.map((player) => player.id),
    ...generated.courts[0].team2.map((player) => player.id),
  ]);
  assert.equal(courtPlayers.size, 4);
});

test('variety generator returns a valid four-player court', () => {
  const generated = generateVarietyMatchups(players.slice(0, 4), {}, new Map(), 1);
  assert.equal(generated.courts.length, 1);
  assert.equal(generated.sittingOut.length, 0);
  assert.equal(new Set([
    ...generated.courts[0].team1.map((player) => player.id),
    ...generated.courts[0].team2.map((player) => player.id),
  ]).size, 4);
});

test('development generator treats skill gap as a maximum court spread', () => {
  const developmentPlayers = [
    { id: 1, name: 'Top', rating: 8 },
    { id: 2, name: 'Upper', rating: 7 },
    { id: 3, name: 'HighMid', rating: 6 },
    { id: 4, name: 'Mid', rating: 5 },
    { id: 5, name: 'LowMid', rating: 4 },
    { id: 6, name: 'Lower', rating: 3 },
    { id: 7, name: 'Newer', rating: 2 },
    { id: 8, name: 'Newest', rating: 1 },
  ];
  const generated = generateDevelopmentMatchups(developmentPlayers, {}, 3, 'balanced', 2);
  assert.equal(generated.courts.length, 2);
  for (const court of generated.courts) {
    const ratings = [...court.team1, ...court.team2].map((player) => player.rating);
    assert.equal(Math.max(...ratings) - Math.min(...ratings), 3);
  }
});

test('rating generator orders courts strongest to weakest and shuffles teams directly', () => {
  const ratingPlayers = [
    { id: 1, name: 'One', rating: 8 },
    { id: 2, name: 'Two', rating: 7 },
    { id: 3, name: 'Three', rating: 6 },
    { id: 4, name: 'Four', rating: 5 },
    { id: 5, name: 'Five', rating: 4 },
    { id: 6, name: 'Six', rating: 3 },
    { id: 7, name: 'Seven', rating: 2 },
    { id: 8, name: 'Eight', rating: 1 },
  ];
  const generated = generateRatingMatchups(ratingPlayers, {}, 2, undefined, () => 0);
  assert.equal(generated.courts.length, 2);

  const court1Ratings = [...generated.courts[0].team1, ...generated.courts[0].team2].map((player) => player.rating);
  const court2Ratings = [...generated.courts[1].team1, ...generated.courts[1].team2].map((player) => player.rating);
  assert.equal(Math.min(...court1Ratings) >= Math.max(...court2Ratings), true);
  assert.equal(new Set([
    ...generated.courts[0].team1.map((player) => player.id),
    ...generated.courts[0].team2.map((player) => player.id),
  ]).size, 4);

  const court1Team1Ids = generated.courts[0].team1.map((player) => player.id).sort((a, b) => a - b);
  assert.notDeepEqual(court1Team1Ids, [1, 4]);
});

test('random fair sit-outs stay within the lowest sit-out count band first', () => {
  const generated = selectRandomFairSitOuts(players, 2, { 1: 1, 2: 1, 3: 0, 4: 0, 5: 0 }, () => 0.5);
  assert.equal(generated.sittingOut.length, 2);
  assert.equal(generated.sittingOut.every((player) => (player.id === 3 || player.id === 4 || player.id === 5)), true);
});

test('opponent frequency query counts opposing player pairings only', () => {
  let sql = '';
  let args = [];
  const db = {
    prepare(statement) {
      sql = statement;
      return {
        all(...params) {
          args = params;
          return [
            { playerId1: 1, playerId2: 3, count: 1 },
            { playerId1: 1, playerId2: 4, count: 1 },
            { playerId1: 2, playerId2: 3, count: 1 },
            { playerId1: 2, playerId2: 4, count: 1 },
          ];
        },
      };
    },
  };
  const freqMap = loadOpponentFrequencies(db, 99, 7);
  assert.match(sql, /mp2\.team != mp1\.team/);
  assert.match(sql, /m\.clubId = \?/);
  assert.doesNotMatch(sql, /m\.team/);
  assert.deepEqual(args, [99, 7]);
  assert.equal(freqMap.get('1_3'), 1);
  assert.equal(freqMap.get('1_4'), 1);
  assert.equal(freqMap.get('2_3'), 1);
  assert.equal(freqMap.get('2_4'), 1);
  assert.equal(freqMap.has('1_2'), false);
});

test('partner frequency query counts same-team player pairings only', () => {
  let sql = '';
  let args = [];
  const db = {
    prepare(statement) {
      sql = statement;
      return {
        all(...params) {
          args = params;
          return [
            { playerId1: 1, playerId2: 2, count: 3 },
            { playerId1: 3, playerId2: 4, count: 1 },
          ];
        },
      };
    },
  };
  const freqMap = loadPartnerFrequencies(db, 99, 7);
  assert.match(sql, /mp2\.team = mp1\.team/);
  assert.match(sql, /m\.clubId = \?/);
  assert.deepEqual(args, [99, 7]);
  assert.equal(freqMap.get('1_2'), 3);
  assert.equal(freqMap.get('3_4'), 1);
});

test('round partner frequency query counts same-team pairs from one live round', () => {
  let sql = '';
  let args = [];
  const db = {
    prepare(statement) {
      sql = statement;
      return {
        all(...params) {
          args = params;
          return [
            { playerId1: 1, playerId2: 2, count: 1 },
          ];
        },
      };
    },
  };
  const freqMap = loadRoundPartnerFrequencies(db, 42, 7);
  assert.match(sql, /session_round_courts c/);
  assert.match(sql, /c\.roundId = \?/);
  assert.match(sql, /mp2\.team = mp1\.team/);
  assert.deepEqual(args, [42, 7]);
  assert.equal(freqMap.get('1_2'), 1);
});

test('variety split prioritises never-seen opponent pairings when court grouping is fixed', () => {
  const group = players.slice(0, 4);
  const freqMap = new Map([
    ['1_3', 5],
    ['1_4', 5],
    ['2_3', 5],
    ['2_4', 5],
  ]);
  const [team1, team2] = bestVarietySplit(group, freqMap);
  const opponentKeys = team1.flatMap((a) => team2.map((b) => [a.id, b.id].sort((x, y) => x - y).join('_')));
  const repeatedOpponents = opponentKeys.filter((key) => freqMap.has(key));
  assert.equal(repeatedOpponents.length, 2);
});

test('variety split avoids repeated partners before opponent coverage', () => {
  const group = players.slice(0, 4);
  const freqMap = new Map([
    ['1_3', 5],
    ['1_4', 5],
    ['2_3', 5],
    ['2_4', 5],
  ]);
  const partnerFreqMap = new Map([
    ['1_2', 5],
    ['3_4', 5],
  ]);
  const [team1, team2] = bestVarietySplit(group, freqMap, partnerFreqMap);
  const partnerKeys = [team1, team2]
    .map(([a, b]) => [a.id, b.id].sort((x, y) => x - y).join('_'));
  assert.equal(partnerKeys.includes('1_2'), false);
  assert.equal(partnerKeys.includes('3_4'), false);
});

test('variety split avoids latest-round partners even when they have fresher opponents', () => {
  const group = players.slice(0, 4);
  const freqMap = new Map([
    ['1_3', 5],
    ['1_4', 5],
    ['2_3', 5],
    ['2_4', 5],
  ]);
  const recentPartnerFreqMap = new Map([['1_2', 1]]);
  const [team1, team2] = bestVarietySplit(group, freqMap, new Map(), recentPartnerFreqMap);
  const partnerKeys = [team1, team2]
    .map(([a, b]) => [a.id, b.id].sort((x, y) => x - y).join('_'));
  assert.equal(partnerKeys.includes('1_2'), false);
});

test('variety generator searches court groupings for never-seen opponent pairings', () => {
  const practicePlayers = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    name: `Player ${index + 1}`,
    rating: 5,
  }));
  const freshOpponentKeys = new Set([
    '1_3', '1_4', '2_3', '2_4',
    '5_7', '5_8', '6_7', '6_8',
  ]);
  const freqMap = new Map();
  for (let a = 1; a <= 8; a += 1) {
    for (let b = a + 1; b <= 8; b += 1) {
      const key = `${a}_${b}`;
      if (!freshOpponentKeys.has(key)) freqMap.set(key, 5);
    }
  }

  const generated = generateVarietyMatchups(practicePlayers, {}, freqMap, 2);
  const opponentKeys = new Set(generated.courts.flatMap((court) =>
    court.team1.flatMap((a) => court.team2.map((b) => [a.id, b.id].sort((x, y) => x - y).join('_'))),
  ));
  for (const key of freshOpponentKeys) assert.equal(opponentKeys.has(key), true);
});

test('variety generator prioritises fresh courtmates when opponent scores tie', () => {
  const practicePlayers = Array.from({ length: 16 }, (_, index) => ({
    id: index + 1,
    name: `Player ${index + 1}`,
    rating: 5,
  }));
  const previousCourtGroups = [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
  ];
  const opponentFreqMap = new Map();
  const partnerFreqMap = new Map();
  const pairKey = (a, b) => a < b ? `${a}_${b}` : `${b}_${a}`;
  const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const group of previousCourtGroups) {
    increment(partnerFreqMap, pairKey(group[0], group[1]));
    increment(partnerFreqMap, pairKey(group[2], group[3]));
    for (const a of [group[0], group[1]]) {
      for (const b of [group[2], group[3]]) increment(opponentFreqMap, pairKey(a, b));
    }
  }

  const generated = withMockedRandom([0], () =>
    generateVarietyMatchups(practicePlayers, {}, opponentFreqMap, 4, [], partnerFreqMap, new Map()));

  const previousGroupByPlayer = new Map();
  previousCourtGroups.forEach((group, groupIndex) => {
    for (const playerId of group) previousGroupByPlayer.set(playerId, groupIndex);
  });
  for (const court of generated.courts) {
    const previousGroupsOnCourt = [...court.team1, ...court.team2].map((player) => previousGroupByPlayer.get(player.id));
    assert.equal(new Set(previousGroupsOnCourt).size, 4);
  }
});

test('variety generator randomises empty-history ties instead of using alphabetical court chunks', () => {
  const practicePlayers = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    name: String.fromCharCode(65 + index),
    rating: 5,
  }));
  const generated = withMockedRandom([0.73, 0.17, 0.91, 0.42, 0.05, 0.66, 0.28, 0.84, 0.12, 0.57], () =>
    generateVarietyMatchups(practicePlayers, {}, new Map(), 2));

  const courtGroups = generated.courts.map((court) =>
    [...court.team1, ...court.team2].map((player) => player.id).sort((a, b) => a - b).join('_'));
  assert.notDeepEqual(courtGroups, ['1_2_3_4', '5_6_7_8']);
});

test('variety generator randomises equal sit-out candidates instead of picking by name', () => {
  const practicePlayers = Array.from({ length: 9 }, (_, index) => ({
    id: index + 1,
    name: String.fromCharCode(65 + index),
    rating: 5,
  }));
  const generated = withMockedRandom([0.73, 0.17, 0.91, 0.42, 0.05, 0.66, 0.28, 0.84, 0.12, 0.57], () =>
    generateVarietyMatchups(practicePlayers, {}, new Map(), 2));

  assert.notEqual(generated.sittingOut[0].id, 1);
});

test('variety generator randomises locked-pair empty-history groups', () => {
  const practicePlayers = Array.from({ length: 21 }, (_, index) => ({
    id: index + 1,
    name: String.fromCharCode(65 + (index % 26)) + index,
    rating: 5,
  }));
  const generated = withMockedRandom([0.73, 0.17, 0.91, 0.42, 0.05, 0.66, 0.28, 0.84, 0.12, 0.57, 0.31, 0.99, 0.44, 0.21], () =>
    generateVarietyMatchups(practicePlayers, {}, new Map(), 5, [[13, 20]], new Map(), new Map()));

  const courtGroups = generated.courts.map((court) =>
    [...court.team1, ...court.team2].map((player) => player.id).sort((a, b) => a - b).join('_'));
  assert.notDeepEqual(courtGroups, ['1_2_3_4', '6_7_8_9', '10_11_12_13', '14_15_16_17', '18_19_20_21']);
  assert.equal(generated.courts.some((court) =>
    [court.team1, court.team2].some((team) =>
      team.map((player) => player.id).sort((a, b) => a - b).join('_') === '13_20')), true);
});

test('variety generator keeps locked pairs together and avoids splitting them for sit-outs', () => {
  const practicePlayers = [
    { id: 1, name: 'Pair A1', rating: 6.0 },
    { id: 2, name: 'Pair A2', rating: 5.9 },
    { id: 3, name: 'Pair B1', rating: 5.8 },
    { id: 4, name: 'Pair B2', rating: 5.7 },
    { id: 5, name: 'Other 1', rating: 5.6 },
    { id: 6, name: 'Other 2', rating: 5.5 },
  ];
  const generated = generateVarietyMatchups(practicePlayers, { 1: 3, 2: 3, 5: 0, 6: 0 }, new Map(), 1, [[1, 2]]);
  const court = generated.courts[0];
  const teams = [court.team1.map((player) => player.id).sort((a, b) => a - b), court.team2.map((player) => player.id).sort((a, b) => a - b)];
  assert.equal(teams.some((team) => team[0] === 1 && team[1] === 2), true);

  const sittingOutIds = generated.sittingOut.map((player) => player.id).sort((a, b) => a - b);
  assert.equal(sittingOutIds.includes(1), false);
  assert.equal(sittingOutIds.includes(2), false);
});

test('variety generator covers every feasible opponent pair with one locked pair', () => {
  const practicePlayers = Array.from({ length: 16 }, (_, index) => ({
    id: index + 1,
    name: `Player ${index + 1}`,
    rating: 5,
  }));
  const fixedPairIds = [[2, 12]];
  const lockedKey = '2_12';
  const opponentFreqMap = new Map();
  const partnerFreqMap = new Map();
  let recentPartnerFreqMap = new Map();
  const pairKey = (a, b) => {
    const idA = typeof a === 'number' ? a : a.id;
    const idB = typeof b === 'number' ? b : b.id;
    return idA < idB ? `${idA}_${idB}` : `${idB}_${idA}`;
  };
  const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

  for (let round = 0; round < 12; round += 1) {
    const generated = generateVarietyMatchups(
      practicePlayers,
      {},
      opponentFreqMap,
      4,
      fixedPairIds,
      partnerFreqMap,
      recentPartnerFreqMap,
    );
    recentPartnerFreqMap = new Map();
    for (const court of generated.courts) {
      for (const team of [court.team1, court.team2]) {
        increment(partnerFreqMap, pairKey(team[0], team[1]));
        increment(recentPartnerFreqMap, pairKey(team[0], team[1]));
      }
      for (const a of court.team1) {
        for (const b of court.team2) increment(opponentFreqMap, pairKey(a, b));
      }
    }
  }

  for (let i = 0; i < practicePlayers.length; i += 1) {
    for (let j = i + 1; j < practicePlayers.length; j += 1) {
      const key = pairKey(practicePlayers[i], practicePlayers[j]);
      if (key === lockedKey) continue;
      assert.equal(opponentFreqMap.has(key), true, `missing opponent pair ${key}`);
    }
  }
  assert.equal(partnerFreqMap.get(lockedKey), 12);
});

// ── Nobody sits out twice in a row while someone else could ─────────────────
const pool = (count) => Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `P${String(i + 1).padStart(2, '0')}`, rating: 8 - i * 0.2 }));
const sitOutModes = {
  skill: (p, counts, courts) => generateSkillMatchups(p, counts, courts),
  variety: (p, counts, courts) => generateVarietyMatchups(p, counts, new Map(), courts),
  'variety with locked pairs': (p, counts, courts) => generateVarietyMatchups(p, counts, new Map(), courts, [[1, 2], [3, 4]]),
  rating: (p, counts, courts) => generateRatingMatchups(p, counts, courts),
  development: (p, counts, courts) => generateDevelopmentMatchups(p, counts, 3, 'balanced', courts),
  intercourt: (p, counts, courts) => generateIntercourtMatchups(p, counts, new Map(), 'random', 4, courts),
};

for (const [mode, generate] of Object.entries(sitOutModes)) {
  test(`${mode} rests someone else even when last round's resters have the lowest counts`, () => {
    const players = pool(11);
    const counts = Object.fromEntries(players.map((player) => [player.id, 5]));
    for (const id of [5, 6, 7]) counts[id] = 1;
    for (let i = 0; i < 20; i += 1) {
      const { sittingOut } = generate(players, avoidRepeatSitOuts(counts, [5, 6, 7]), 2);
      assert.equal(sittingOut.length, 3);
      assert.deepEqual(sittingOut.filter((player) => [5, 6, 7].includes(player.id)), []);
    }
    assert.equal(counts[5], 1, 'the real counts are not changed');
  });

  test(`${mode} repeats as few resters as possible when a repeat cannot be avoided`, () => {
    // Three must rest but only players 1 and 2 played last round, so one rester
    // repeats: player 7, who has rested least.
    const players = pool(7);
    const counts = { 1: 9, 2: 9, 3: 4, 4: 4, 5: 4, 6: 4, 7: 2 };
    for (let i = 0; i < 20; i += 1) {
      const { sittingOut } = generate(players, avoidRepeatSitOuts(counts, [3, 4, 5, 6, 7]), 1);
      assert.deepEqual(sittingOut.map((player) => player.id).sort(), [1, 2, 7]);
    }
  });
}

// ---------------------------------------------------------------------------
// Variety sessions, simulated round by round. Seeded so any failure can be
// replayed exactly, with a time budget large enough that machine speed never
// changes how much searching happens.
// ---------------------------------------------------------------------------
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const varietyPairKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const mixedRatingPlayers = (count, firstId = 1) => Array.from({ length: count }, (_, index) => ({
  id: firstId + index,
  name: `Player ${firstId + index}`,
  rating: 2 + ((index * 37) % 60) / 10,
}));

// Runs a session. rosterForRound(round, previous) returns who is available.
function simulateVarietySession({ rosterForRound, rounds, maxCourts = 4, seed, fixedPairIds = [] }) {
  const rng = seededRandom(seed);
  const history = { opponents: new Map(), partners: new Map(), recentPartners: new Map(), recentOpponents: new Map() };
  const sitOutCounts = {};
  let lastSitOuts = [];
  let roster = [];
  const log = [];
  for (let round = 0; round < rounds; round += 1) {
    roster = rosterForRound(round, roster);
    const courtCount = Math.min(maxCourts, Math.floor(roster.length / 4));
    const generated = generateVarietyMatchups(
      roster,
      avoidRepeatSitOuts(sitOutCounts, lastSitOuts),
      history.opponents,
      courtCount,
      fixedPairIds,
      history.partners,
      history.recentPartners,
      history.recentOpponents,
      { rng, timeBudgetMs: 60000 },
    );
    const placed = [
      ...generated.courts.flatMap((court) => [...court.team1, ...court.team2]),
      ...generated.sittingOut,
    ].map((player) => player.id).sort((a, b) => a - b);
    assert.equal(generated.courts.length, courtCount, `round ${round + 1}: court count`);
    assert.deepEqual(placed, roster.map((player) => player.id).sort((a, b) => a - b), `round ${round + 1}: everyone placed once`);
    history.recentPartners = new Map();
    history.recentOpponents = new Map();
    for (const court of generated.courts) {
      for (const team of [court.team1, court.team2]) {
        const key = varietyPairKey(team[0].id, team[1].id);
        history.partners.set(key, (history.partners.get(key) ?? 0) + 1);
        history.recentPartners.set(key, 1);
      }
      for (const a of court.team1) {
        for (const b of court.team2) {
          const key = varietyPairKey(a.id, b.id);
          history.opponents.set(key, (history.opponents.get(key) ?? 0) + 1);
          history.recentOpponents.set(key, 1);
        }
      }
    }
    for (const player of generated.sittingOut) sitOutCounts[player.id] = (sitOutCounts[player.id] ?? 0) + 1;
    lastSitOuts = generated.sittingOut.map((player) => player.id);
    log.push({ courts: generated.courts, sittingOut: generated.sittingOut });
  }
  return { history, sitOutCounts, log };
}

function maxValue(map) {
  return Math.max(0, ...map.values());
}

test('variety, 13 equal players over 8 rounds: no repeat partner and no third opponent meeting', () => {
  const roster = mixedRatingPlayers(13).map((player) => ({ ...player, rating: 5 }));
  for (const seed of [1, 2, 3]) {
    const { history, sitOutCounts } = simulateVarietySession({ rosterForRound: () => roster, rounds: 8, maxCourts: 3, seed });
    assert.equal(maxValue(history.partners), 1, `seed ${seed}`);
    assert.ok(maxValue(history.opponents) <= 2, `seed ${seed}`);
    assert.equal(Object.keys(sitOutCounts).length, 8, `seed ${seed}: eight different people sat out`);
  }
});

// Bounds are what the generator reaches in benchmarks: partners at the
// arithmetic minimum, opponents within one meeting of it, sit-outs within one.
test('variety, mixed ratings, 8 to 20 players on up to 4 courts over 20 rounds', () => {
  for (const [count, seed] of [[8, 11], [12, 12], [13, 13], [16, 16], [17, 17], [18, 18], [19, 19], [20, 20]]) {
    const roster = mixedRatingPlayers(count);
    const rounds = 20;
    const courts = Math.min(4, Math.floor(count / 4));
    const pairs = (count * (count - 1)) / 2;
    const { history, sitOutCounts, log } = simulateVarietySession({ rosterForRound: () => roster, rounds, seed });
    const label = `${count} players, seed ${seed}`;
    assert.ok(maxValue(history.partners) <= Math.ceil((rounds * courts * 2) / pairs), `${label}: partner repeats`);
    assert.ok(maxValue(history.opponents) <= Math.ceil((rounds * courts * 4) / pairs) + 1, `${label}: opponent repeats`);
    const sitOuts = roster.map((player) => sitOutCounts[player.id] ?? 0);
    assert.ok(Math.max(...sitOuts) - Math.min(...sitOuts) <= 1, `${label}: sit-outs`);
    for (let round = 1; round < log.length; round += 1) {
      const previous = new Set(log[round - 1].courts.flatMap((court) => [court.team1, court.team2])
        .map((team) => varietyPairKey(team[0].id, team[1].id)));
      for (const court of log[round].courts) {
        for (const team of [court.team1, court.team2]) {
          assert.ok(!previous.has(varietyPairKey(team[0].id, team[1].id)), `${label}: same partner in rounds ${round} and ${round + 1}`);
        }
      }
    }
  }
});

test('variety, 13 players over 50 rounds keeps every pair within the expected range', () => {
  const roster = mixedRatingPlayers(13);
  const { history } = simulateVarietySession({ rosterForRound: () => roster, rounds: 50, maxCourts: 3, seed: 50 });
  // 300 partner slots over 78 pairs, 600 opponent slots over 78 pairs.
  assert.equal(maxValue(history.partners), 4);
  assert.ok(maxValue(history.opponents) <= 9);
  assert.equal(history.partners.size, 78);
  assert.equal(history.opponents.size, 78);
});

test('variety fills courts correctly as players join and leave between rounds', () => {
  const sizes = [16, 17, 19, 20, 18, 15, 12, 17, 21, 13];
  let nextId = 1;
  simulateVarietySession({
    rounds: sizes.length,
    seed: 7,
    rosterForRound: (round, previous) => {
      let roster = [...previous];
      while (roster.length < sizes[round]) roster.push(...mixedRatingPlayers(1, nextId++));
      if (roster.length > sizes[round]) roster = roster.slice(roster.length - sizes[round]);
      return roster;
    },
  });
});

test('variety with a locked pair keeps it together and still varies everyone else', () => {
  const roster = mixedRatingPlayers(13);
  const rng = seededRandom(99);
  const { history, log } = withMockedRandom(Array.from({ length: 50000 }, rng), () => simulateVarietySession({
    rosterForRound: () => roster,
    rounds: 10,
    maxCourts: 3,
    seed: 99,
    fixedPairIds: [[1, 2]],
  }));
  for (const round of log) {
    const together = round.courts.some((court) => [court.team1, court.team2]
      .some((team) => varietyPairKey(team[0].id, team[1].id) === '1_2'));
    const bothOut = round.sittingOut.some((player) => player.id === 1) && round.sittingOut.some((player) => player.id === 2);
    assert.ok(together || bothOut);
  }
  const otherPartners = [...history.partners.entries()].filter(([key]) => key !== '1_2').map(([, count]) => count);
  assert.ok(Math.max(...otherPartners) <= 2);
  assert.ok(maxValue(history.opponents) <= 3);
});

test('variety still returns valid courts when the time budget has already run out', () => {
  for (const [count, courts] of [[13, 3], [17, 4], [20, 4], [40, 10]]) {
    const roster = mixedRatingPlayers(count);
    for (const timeBudgetMs of [0, 1]) {
      const generated = generateVarietyMatchups(roster, {}, new Map(), courts, [], new Map(), new Map(), new Map(), { timeBudgetMs, rng: seededRandom(count) });
      const placed = [
        ...generated.courts.flatMap((court) => [...court.team1, ...court.team2]),
        ...generated.sittingOut,
      ].map((player) => player.id).sort((a, b) => a - b);
      assert.equal(generated.courts.length, courts, `${count} players, budget ${timeBudgetMs}`);
      assert.deepEqual(placed, roster.map((player) => player.id).sort((a, b) => a - b));
    }
  }
});

test('variety with the normal time budget stays close to it', () => {
  // The first search start always runs so there is always an answer, so the
  // budget is a target rather than a hard cap. Allow generous slack for slow CI.
  const roster = mixedRatingPlayers(40);
  const startedAt = Date.now();
  generateVarietyMatchups(roster, {}, new Map(), 10, [], new Map(), new Map(), new Map());
  assert.ok(Date.now() - startedAt < 1500);
});
