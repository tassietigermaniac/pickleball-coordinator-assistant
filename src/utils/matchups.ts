import type { Player } from '@/db/database';
import type { Court, Team } from '@/store/useAppStore';
import type { OpponentFrequency } from '@/db/database';

const REPEAT_SIT_OUT_WEIGHT = 1000000;

// Each recent rester ranks behind everyone else, so nobody sits out twice in a
// row unless too few others are available. Use the result only to choose
// sit-outs; never save it as the players' real sit-out counts.
export function avoidRepeatSitOuts(
  sitOutCounts: Record<number, number>,
  lastSitOutIds: number[] | null,
): Record<number, number> {
  const weighted = { ...sitOutCounts };
  for (const id of new Set(lastSitOutIds ?? [])) weighted[id] = (weighted[id] ?? 0) + REPEAT_SIT_OUT_WEIGHT;
  return weighted;
}

export function selectSitOuts(
  players: Player[],
  numSitOuts: number,
  sitOutCounts: Record<number, number>,
): { playing: Player[]; sittingOut: Player[] } {
  if (numSitOuts === 0) return { playing: players, sittingOut: [] };
  const sorted = [...players].sort((a, b) => {
    const diff = (sitOutCounts[a.id] ?? 0) - (sitOutCounts[b.id] ?? 0);
    return diff !== 0 ? diff : Math.random() - 0.5;
  });
  return { sittingOut: sorted.slice(0, numSitOuts), playing: sorted.slice(numSitOuts) };
}

export function buildFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) map.set(`${f.playerId1}_${f.playerId2}`, f.opponentCount ?? f.count);
  return map;
}

export function buildPartnerFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) map.set(`${f.playerId1}_${f.playerId2}`, f.partnerCount ?? f.count);
  return map;
}

export function buildRecentPartnerFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) {
    if (f.recentPartnerCount) map.set(`${f.playerId1}_${f.playerId2}`, f.recentPartnerCount);
  }
  return map;
}

// Opponents in the session's latest completed round, for the Variety tie-break.
export function buildRecentOpponentFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) {
    if (f.recentOpponentCount) map.set(`${f.playerId1}_${f.playerId2}`, f.recentOpponentCount);
  }
  return map;
}

export function opponentFreq(a: Player, b: Player, freqMap: Map<string, number>): number {
  const key = a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
  return freqMap.get(key) ?? 0;
}

const RECENT_PARTNER_REPEAT_WEIGHT = 1000000000;
const PARTNER_REPEAT_WEIGHT = 1000000;
const FRESH_OPPONENT_REWARD = 10000;
const REPEAT_OPPONENT_PENALTY = 2500;
const OPEN_COVERAGE_REPEAT_PENALTY = 50000;
// Grows with the square of past meetings, so a third meeting costs far more than
// a second and is only used when nothing better fits. Keep in step with the server.
const OPPONENT_FREQUENCY_PENALTY = 60000;

function playerPairKey(a: Player | number, b: Player | number): string {
  const idA = typeof a === 'number' ? a : a.id;
  const idB = typeof b === 'number' ? b : b.id;
  return idA < idB ? `${idA}_${idB}` : `${idB}_${idA}`;
}

function opponentCoverageScore(
  team1: Team,
  team2: Team,
  freqMap: Map<string, number>,
  missedByPlayer: Map<number, number> | null = null,
): number {
  const pairings: [Player, Player][] = [
    [team1[0], team2[0]],
    [team1[0], team2[1]],
    [team1[1], team2[0]],
    [team1[1], team2[1]],
  ];
  return pairings.reduce((score, [a, b]) => {
    const freq = freqMap.get(playerPairKey(a, b)) ?? 0;
    if (freq === 0) return score - FRESH_OPPONENT_REWARD;
    const openCoveragePenalty = (missedByPlayer?.get(a.id) ?? 0) > 0 || (missedByPlayer?.get(b.id) ?? 0) > 0
      ? OPEN_COVERAGE_REPEAT_PENALTY
      : 0;
    return score + REPEAT_OPPONENT_PENALTY + openCoveragePenalty + (freq * freq * OPPONENT_FREQUENCY_PENALTY);
  }, 0);
}

function partnerRepeatScore(team1: Team, team2: Team, freqMap: Map<string, number>): number {
  return (opponentFreq(team1[0], team1[1], freqMap) ** 2)
    + (opponentFreq(team2[0], team2[1], freqMap) ** 2);
}

function varietyCourtScore(
  team1: Team,
  team2: Team,
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number>,
  recentPartnerFreqMap: Map<string, number>,
  missedByPlayer: Map<number, number> | null = null,
): number {
  return (partnerRepeatScore(team1, team2, recentPartnerFreqMap) * RECENT_PARTNER_REPEAT_WEIGHT)
    + (partnerRepeatScore(team1, team2, partnerFreqMap) * PARTNER_REPEAT_WEIGHT)
    + opponentCoverageScore(team1, team2, freqMap, missedByPlayer);
}

/** Picks the 2v2 split by fresh opponents first, repeated partners second, rating balance last. */
export function bestVarietySplit(
  group: Player[],
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
  missedByPlayer: Map<number, number> | null = null,
): [Team, Team] {
  const [a, b, c, d] = group;
  const pairings: [Team, Team][] = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const ratingDiff = ([t1, t2]: [Team, Team]) =>
    Math.abs((t1[0].rating + t1[1].rating) - (t2[0].rating + t2[1].rating));
  return pairings.reduce((prev, curr) => {
    const currScore = varietyCourtScore(curr[0], curr[1], freqMap, partnerFreqMap, recentPartnerFreqMap, missedByPlayer);
    const prevScore = varietyCourtScore(prev[0], prev[1], freqMap, partnerFreqMap, recentPartnerFreqMap, missedByPlayer);
    if (currScore !== prevScore) return currScore < prevScore ? curr : prev;
    const currRatingDiff = ratingDiff(curr);
    const prevRatingDiff = ratingDiff(prev);
    if (currRatingDiff !== prevRatingDiff) return currRatingDiff < prevRatingDiff ? curr : prev;
    return Math.random() < 0.5 ? curr : prev;
  });
}

// ---------------------------------------------------------------------------
// Variety without locked pairs: partner variety first, then opponent variety.
// Keep in step with server/utils/matchups.js, which generates later live rounds.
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
const VARIETY_SPLITS = [
  [0, 1, 2, 3],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
] as const;

export type VarietyHistory = {
  opponents: Map<string, number>;
  partners: Map<string, number>;
  recentPartners: Map<string, number>;
  recentOpponents: Map<string, number>;
};

export type VarietyOptions = { rng?: () => number; timeBudgetMs?: number };

type VarietyScore = [number, number];
type VarietyMatrices = { partner: Float64Array[]; partnerTieBreak: Float64Array[]; opponent: Float64Array[] };
type VarietySearch = { rng: () => number; deadline: number };
type VarietyRound = { score: VarietyScore; courts: Court[]; sittingOut: Player[]; key: string };

function compareVarietyScores(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i] - b[i]) > VARIETY_EPSILON) return a[i] - b[i];
  }
  return 0;
}

function shuffleWith<T>(items: T[], rng: () => number): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Lowest sit-out counts sit out first; ties are broken at random.
function selectRandomFairSitOuts(
  players: Player[],
  numSitOuts: number,
  sitOutCounts: Record<number, number>,
  rng: () => number,
): { playing: Player[]; sittingOut: Player[] } {
  if (numSitOuts <= 0) return { playing: players, sittingOut: [] };
  const byCount = new Map<number, Player[]>();
  for (const player of players) {
    const count = sitOutCounts[player.id] ?? 0;
    byCount.set(count, [...(byCount.get(count) ?? []), player]);
  }
  const sittingOut: Player[] = [];
  for (const count of [...byCount.keys()].sort((a, b) => a - b)) {
    for (const player of shuffleWith(byCount.get(count) ?? [], rng)) {
      if (sittingOut.length >= numSitOuts) break;
      sittingOut.push(player);
    }
    if (sittingOut.length >= numSitOuts) break;
  }
  const sittingOutIds = new Set(sittingOut.map((player) => player.id));
  return { sittingOut, playing: players.filter((player) => !sittingOutIds.has(player.id)) };
}

function emptyMatrix(n: number): Float64Array[] {
  return Array.from({ length: n }, () => new Float64Array(n));
}

// partner: partner history only. opponent and partnerTieBreak: everything that
// counts towards the opponent score.
function buildVarietyScoreMatrices(players: Player[], history: VarietyHistory): VarietyMatrices {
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

// Best split of four players (indexes into players) into two teams.
function bestVarietyCourt(group: number[], matrices: VarietyMatrices, players: Player[]) {
  let best: { score: VarietyScore; team1: [number, number]; team2: [number, number] } | null = null;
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
    const score: VarietyScore = [partnerScore, opponentScore];
    if (!best || compareVarietyScores(score, best.score) < 0) best = { score, team1: [a, b], team2: [c, d] };
  }
  return best!;
}

function addScores(a: VarietyScore, b: VarietyScore): VarietyScore {
  return [a[0] + b[0], a[1] + b[1]];
}

function isPastDeadline(search: VarietySearch): boolean {
  return Date.now() > search.deadline;
}

// Local search over court groupings from several random starts. Returns one
// candidate per start. The first start always runs, even past the deadline.
function optimiseVarietyCourts(
  playerCount: number,
  courtCount: number,
  matrices: VarietyMatrices,
  players: Player[],
  search: VarietySearch,
  restarts: number,
) {
  const candidates: { score: VarietyScore; groups: number[][] }[] = [];
  for (let restart = 0; restart < restarts; restart += 1) {
    if (restart > 0 && isPastDeadline(search)) break;
    const order = shuffleWith(Array.from({ length: playerCount }, (_, i) => i), search.rng);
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
    candidates.push({ score: courtScores.reduce(addScores, [0, 0] as VarietyScore), groups: groups.map((group) => [...group]) });
  }
  return candidates;
}

function varietyRoundKey(courts: Court[]): string {
  const team = (players: Team) => players.map((player) => player.id).sort((x, y) => x - y).join('+');
  return courts.map(({ team1, team2 }) => [team(team1), team(team2)].sort().join(' v ')).sort().join(' | ');
}

function varietyHistoryAfterRound(history: VarietyHistory, courts: Court[]): VarietyHistory {
  const opponents = new Map(history.opponents);
  const partners = new Map(history.partners);
  const recentPartners = new Map<string, number>();
  const recentOpponents = new Map<string, number>();
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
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
function findVarietyRounds(
  players: Player[],
  sitOutCounts: Record<number, number>,
  courtCount: number,
  history: VarietyHistory,
  search: VarietySearch,
  settings: { sitOutTries: number; restarts: number; keepAll: boolean },
): VarietyRound[] {
  const numSitOuts = players.length - courtCount * 4;
  const tries = numSitOuts > 0 ? settings.sitOutTries : 1;
  const rounds: VarietyRound[] = [];
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0 && isPastDeadline(search)) break;
    const { playing, sittingOut } = selectRandomFairSitOuts(players, numSitOuts, sitOutCounts, search.rng);
    const matrices = buildVarietyScoreMatrices(playing, history);
    for (const candidate of optimiseVarietyCourts(playing.length, courtCount, matrices, playing, search, settings.restarts)) {
      const courts: Court[] = candidate.groups.map((group, i) => {
        const court = bestVarietyCourt(group, matrices, playing);
        return {
          team1: court.team1.map((index) => playing[index]) as Team,
          team2: court.team2.map((index) => playing[index]) as Team,
          courtNumber: i + 1,
        };
      });
      const key = varietyRoundKey(courts);
      if (!rounds.some((round) => round.key === key)) rounds.push({ score: candidate.score, courts, sittingOut, key });
    }
  }
  rounds.sort((a, b) => compareVarietyScores(a.score, b.score));
  if (!settings.keepAll) return rounds.slice(0, 1);
  const bestPartnerScore = rounds[0].score[0];
  return rounds.filter((round) => Math.abs(round.score[0] - bestPartnerScore) <= VARIETY_EPSILON);
}

function sitOutCountsAfterRound(sitOutCounts: Record<number, number>, sittingOut: Player[]): Record<number, number> {
  const next = { ...sitOutCounts };
  for (const player of sittingOut) next[player.id] = (next[player.id] ?? 0) + 1 + REPEAT_SIT_OUT_WEIGHT;
  return next;
}

export function generateCoverageVarietyMatchups(
  players: Player[],
  sitOutCounts: Record<number, number>,
  numCourts: number,
  history: VarietyHistory,
  options: VarietyOptions = {},
): { courts: Court[]; sittingOut: Player[] } {
  const courtCount = numCourts || Math.floor(players.length / 4);
  if (courtCount <= 0) return { courts: [], sittingOut: [] };
  const search: VarietySearch = {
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
  if (rounds[0].score[0] > courtCount * 2 + VARIETY_EPSILON && !isPastDeadline(search)) {
    const harder = findVarietyRounds(players, sitOutCounts, courtCount, history, search, {
      sitOutTries: VARIETY_SIT_OUT_TRIES * 2,
      restarts: VARIETY_RESTARTS * VARIETY_HARD_SEARCH_FACTOR,
      keepAll: true,
    });
    const partnerOrder = compareVarietyScores([harder[0].score[0]], [rounds[0].score[0]]);
    if (partnerOrder < 0) {
      rounds = harder;
    } else if (partnerOrder === 0) {
      const keys = new Set(rounds.map((round) => round.key));
      rounds = rounds.concat(harder.filter((round) => !keys.has(round.key)))
        .sort((a, b) => compareVarietyScores(a.score, b.score));
    }
  }
  // Lookahead: all these rounds tie on partners. Pick the one that leaves the
  // best partner score next round, then the best opponent score now, then next.
  let best: { rank: number[] | null; round: VarietyRound } = { rank: null, round: rounds[0] };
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

export function generateSkillMatchups(
  players: Player[], sitOutCounts: Record<number, number>, numCourts?: number,
): { courts: Court[]; sittingOut: Player[] } {
  if (!numCourts) numCourts = Math.floor(players.length / 4);
  const { playing, sittingOut } = selectSitOuts(players, players.length - numCourts * 4, sitOutCounts);
  const sorted = [...playing].sort((a, b) =>
    (b.rating + Math.random() * 2) - (a.rating + Math.random() * 2));
  const courtGroups: Player[][] = Array.from({ length: numCourts }, () => []);
  for (let i = 0; i < sorted.length; i++) {
    const round = Math.floor(i / numCourts);
    courtGroups[round % 2 === 0 ? i % numCourts : numCourts - 1 - (i % numCourts)].push(sorted[i]);
  }
  const courts = courtGroups.map((group, idx) => {
    const [a, b, c, d] = group;
    const pairings: [Team, Team][] = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
    const avg = (t: Team) => (t[0].rating + t[1].rating) / 2;
    const best = pairings.reduce((p, c) =>
      Math.abs(avg(c[0]) - avg(c[1])) < Math.abs(avg(p[0]) - avg(p[1])) ? c : p);
    return { team1: best[0], team2: best[1], courtNumber: idx + 1 };
  });
  return { courts, sittingOut };
}

export function generateVarietyMatchups(
  players: Player[],
  sitOutCounts: Record<number, number>,
  freqMap: Map<string, number>,
  numCourts?: number,
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
  recentOpponentFreqMap = new Map<string, number>(),
  options: VarietyOptions = {},
): { courts: Court[]; sittingOut: Player[] } {
  return generateCoverageVarietyMatchups(players, sitOutCounts, numCourts || Math.floor(players.length / 4), {
    opponents: freqMap,
    partners: partnerFreqMap,
    recentPartners: recentPartnerFreqMap,
    recentOpponents: recentOpponentFreqMap,
  }, options);
}

export type DevelopmentBalanceMode = 'balanced' | 'random';

function shufflePlayers(players: Player[]): Player[] {
  const shuffled = [...players];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function developmentPairingScore(
  pairing: [Team, Team],
  balanceMode: DevelopmentBalanceMode,
): number {
  const partnerGap = (team: Team) => Math.abs(team[0].rating - team[1].rating);
  const teamTotal = (team: Team) => team[0].rating + team[1].rating;
  const gap1 = partnerGap(pairing[0]);
  const gap2 = partnerGap(pairing[1]);
  const mixPreference = -(gap1 + gap2) * 0.05;
  const balancePenalty = balanceMode === 'balanced'
    ? Math.abs(teamTotal(pairing[0]) - teamTotal(pairing[1])) * 8
    : 0;
  return balancePenalty + mixPreference + Math.random() * 0.01;
}

function bestDevelopmentSplit(
  group: Player[],
  balanceMode: DevelopmentBalanceMode,
): [Team, Team] {
  const [a, b, c, d] = group;
  const pairings: [Team, Team][] = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const scored = pairings.map((p) => ({ pairing: p, score: developmentPairingScore(p, balanceMode) }));
  return scored.reduce((prev, curr) => curr.score < prev.score ? curr : prev).pairing;
}

function buildDevelopmentGroups(players: Player[], courtCount: number, maxSkillGap: number): Player[][] {
  const remaining = [...players].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
  const groups: Player[][] = [];
  for (let i = 0; i < courtCount; i += 1) {
    const lead = remaining.shift();
    if (!lead) break;
    const group = [lead];

    while (group.length < 4 && remaining.length > 0) {
      const eligible = remaining
        .filter((player) => lead.rating - player.rating <= maxSkillGap)
        .sort((a, b) => a.rating - b.rating || a.name.localeCompare(b.name));
      const next = eligible[0] ?? remaining[0];
      group.push(next);
      remaining.splice(remaining.findIndex((player) => player.id === next.id), 1);
    }

    groups.push(group);
  }
  return groups;
}

export function generateDevelopmentMixMatchups(
  players: Player[],
  sitOutCounts: Record<number, number>,
  maxSkillGap: number,
  balanceMode: DevelopmentBalanceMode,
  numCourts?: number,
): { courts: Court[]; sittingOut: Player[] } {
  if (!numCourts) numCourts = Math.floor(players.length / 4);
  const safeMaxSkillGap = Number.isFinite(Number(maxSkillGap)) ? Math.max(0, Number(maxSkillGap)) : 3;
  const { playing, sittingOut } = selectSitOuts(players, players.length - numCourts * 4, sitOutCounts);
  const groups = buildDevelopmentGroups(playing, numCourts, safeMaxSkillGap);
  const courts = groups.map((group, idx) => {
    const playersForSplit = balanceMode === 'random' ? shufflePlayers(group) : group;
    const [team1, team2] = bestDevelopmentSplit(playersForSplit, balanceMode);
    return { team1, team2, courtNumber: idx + 1 };
  });
  return { courts, sittingOut };
}

export function generateKotcFirstRound(
  players: Player[], numCourts: number, sitOutCounts: Record<number, number>,
): { courts: Court[]; sittingOut: Player[] } {
  const numSitOuts = Math.max(0, players.length - numCourts * 4);
  const { playing, sittingOut } = selectSitOuts(players, numSitOuts, sitOutCounts);
  const shuffled = [...playing].sort(() => Math.random() - 0.5);
  const courts = Array.from({ length: numCourts }, (_, i) => {
    const [team1, team2] = bestVarietySplit(shuffled.slice(i * 4, i * 4 + 4), new Map());
    return { team1, team2, courtNumber: i + 1 };
  });
  return { courts, sittingOut };
}
