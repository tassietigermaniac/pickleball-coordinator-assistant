import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ScrollView,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { HintIcon } from '@/components/HintIcon';
import { LiveLockedPairsEditor } from '@/components/LiveLockedPairsEditor';
import { TourHighlight } from '@/components/TourHighlight';
import { useAppStore, type Court, type GameType, type Team, type KotcCourtResult } from '@/store/useAppStore';
import { type GeneratedMatchupConfig, type Player, type OpponentFrequency, type RoundBoardRound, getRoundBoard, getSessionOpponentFrequencies, publishRound, queueRound } from '@/db/database';
import { avoidRepeatSitOuts, generateCoverageVarietyMatchups, generateDevelopmentMixMatchups, type DevelopmentBalanceMode } from '@/utils/matchups';
import { waitForLockedPairSave } from '@/utils/lockedPairSaves';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';
import { formatServerDateTime } from '@/utils/dates';
import type { RootTabParamList } from '@/navigation/AppNavigator';
import { ClubChooser } from '@/components/ClubChooser';

type MatchupMode = GameType;
type IntercourtGroupingMode = 'random' | 'skilled';
type RatingSitOutMode = 'auto' | 'manual';
type LockedPairIds = [number, number];
type LockedPairDraft = { id: number; player1Id: number | null; player2Id: number | null };
type PlayerUnit = { players: Player[]; locked: boolean };
type EditTeam = [Player | null, Player | null];
type EditCourt = { team1: EditTeam; team2: EditTeam; courtNumber: number; additionalPlayers?: (Player | null)[] };

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function selectSitOuts(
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

function buildFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) map.set(`${f.playerId1}_${f.playerId2}`, f.opponentCount ?? f.count);
  return map;
}

function buildPartnerFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) map.set(`${f.playerId1}_${f.playerId2}`, f.partnerCount ?? f.count);
  return map;
}

function buildRecentPartnerFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) {
    if (f.recentPartnerCount) map.set(`${f.playerId1}_${f.playerId2}`, f.recentPartnerCount);
  }
  return map;
}

// Opponents in the session's latest completed round, for the Variety tie-break.
function buildRecentOpponentFreqMap(frequencies: OpponentFrequency[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const f of frequencies) {
    if (f.recentOpponentCount) map.set(`${f.playerId1}_${f.playerId2}`, f.recentOpponentCount);
  }
  return map;
}

function opponentFreq(a: Player, b: Player, freqMap: Map<string, number>): number {
  const key = a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
  return freqMap.get(key) ?? 0;
}

const RECENT_PARTNER_REPEAT_WEIGHT = 1000000000;
const PARTNER_REPEAT_WEIGHT = 1000000;
const FRESH_OPPONENT_REWARD = 10000;
const REPEAT_OPPONENT_PENALTY = 2500;
const OPEN_COVERAGE_REPEAT_PENALTY = 50000;
const FRESH_COURTMATE_REWARD = 100;
const REPEAT_COURTMATE_PENALTY = 100;
const OPEN_COURTMATE_REPEAT_PENALTY = 250;
const VARIETY_SCORE_TIE_JITTER = 0.001;

function playerPairKey(a: Player | number, b: Player | number): string {
  const idA = typeof a === 'number' ? a : a.id;
  const idB = typeof b === 'number' ? b : b.id;
  return idA < idB ? `${idA}_${idB}` : `${idB}_${idA}`;
}

function buildOpponentCoverageContext(
  players: Player[],
  freqMap: Map<string, number>,
  ignoredOpponentKeys = new Set<string>(),
): Map<number, number> {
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
  return missedByPlayer;
}

function buildCourtMateFreqMap(
  opponentFreqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
): Map<string, number> {
  const courtMateFreqMap = new Map(opponentFreqMap);
  for (const [key, count] of partnerFreqMap.entries()) {
    courtMateFreqMap.set(key, (courtMateFreqMap.get(key) ?? 0) + count);
  }
  return courtMateFreqMap;
}

function courtMateCoverageScore(
  group: PlayerUnit[],
  courtMateFreqMap: Map<string, number>,
  missedCourtMatesByPlayer: Map<number, number> | null = null,
  ignoredCourtMateKeys = new Set<string>(),
): number {
  const players = group.flatMap((unit) => unit.players);
  let score = 0;
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const key = playerPairKey(players[i], players[j]);
      if (ignoredCourtMateKeys.has(key)) continue;
      const freq = courtMateFreqMap.get(key) ?? 0;
      if (freq === 0) {
        score -= FRESH_COURTMATE_REWARD;
        continue;
      }
      const openCoveragePenalty = (missedCourtMatesByPlayer?.get(players[i].id) ?? 0) > 0
        || (missedCourtMatesByPlayer?.get(players[j].id) ?? 0) > 0
        ? OPEN_COURTMATE_REPEAT_PENALTY
        : 0;
      score += REPEAT_COURTMATE_PENALTY + openCoveragePenalty + (freq * freq * REPEAT_COURTMATE_PENALTY);
    }
  }
  return score;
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
    return score + REPEAT_OPPONENT_PENALTY + openCoveragePenalty + (freq * freq * REPEAT_OPPONENT_PENALTY);
  }, 0);
}

function partnerRepeatScore(
  team1: Team,
  team2: Team,
  freqMap: Map<string, number>,
  ignoredPartnerKeys = new Set<string>(),
): number {
  const teamKeys = [
    team1[0].id < team1[1].id ? `${team1[0].id}_${team1[1].id}` : `${team1[1].id}_${team1[0].id}`,
    team2[0].id < team2[1].id ? `${team2[0].id}_${team2[1].id}` : `${team2[1].id}_${team2[0].id}`,
  ];
  const teamPairings: [Player, Player][] = [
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
  team1: Team,
  team2: Team,
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
  ignoredPartnerKeys = new Set<string>(),
  recentPartnerFreqMap = new Map<string, number>(),
  missedByPlayer: Map<number, number> | null = null,
): number {
  return (partnerRepeatScore(team1, team2, recentPartnerFreqMap, ignoredPartnerKeys) * RECENT_PARTNER_REPEAT_WEIGHT)
    + (partnerRepeatScore(team1, team2, partnerFreqMap, ignoredPartnerKeys) * PARTNER_REPEAT_WEIGHT)
    + opponentCoverageScore(team1, team2, freqMap, missedByPlayer);
}

function courtResultKey(court: Pick<Court, 'courtNumber' | 'matchupNumber'>): string {
  return court.matchupNumber ? `${court.courtNumber}-${court.matchupNumber}` : String(court.courtNumber);
}

function courtDisplayLabel(court: Pick<Court, 'courtNumber' | 'matchupNumber'>): string {
  return court.matchupNumber
    ? `Court ${court.courtNumber} - Matchup ${court.matchupNumber}`
    : `Court ${court.courtNumber}`;
}

function matchupModeLabel(mode: MatchupMode): string {
  if (mode === 'skill') return 'Skill Balanced';
  if (mode === 'variety') return 'Max Variety';
  if (mode === 'rating') return 'Rating Order';
  if (mode === 'development') return 'Development Mix';
  if (mode === 'kotc') return 'King of the Court';
  return 'Intercourt Battle';
}

function matchupModeHint(mode: MatchupMode): { title: string; body: string; tip?: string } {
  if (mode === 'skill') {
    return {
      title: 'Skill Balanced',
      body: 'Sorts players roughly by rating, snakes them across the available courts, then picks the most balanced 2v2 team split on each court.',
    };
  }
  if (mode === 'variety') {
    return {
      title: 'Max Variety',
      body: 'Prioritises fresh opponent combinations so players do not keep facing the same people all session.',
      tip: 'Best for regular groups who play together often.',
    };
  }
  if (mode === 'development') {
    return {
      title: 'Development Mix',
      body: 'Pairs stronger and newer players together where possible so courts stay useful for learning and progression.',
    };
  }
  if (mode === 'rating') {
    return {
      title: 'Rating Order',
      body: 'Sorts players by rating and groups them from the top court downward before randomising teammate pairs inside each court.',
    };
  }
  if (mode === 'intercourt') {
    return {
      title: 'Intercourt Battle',
      body: 'Builds fixed 4, 5, or 6-player court groups, then creates a sequence of 2v2 sub-matchups between those same players.',
    };
  }
  return {
    title: 'King of the Court',
    body: 'Winners move up, losers move down, and each new round reshuffles teams on every court.',
  };
}

function countPhysicalCourts(courts: Court[]): number {
  return new Set(courts.map((c) => c.courtNumber)).size;
}

function countUniquePlayers(courts: Court[]): number {
  return new Set(courts.flatMap((c) => [...c.team1, ...c.team2].map((p) => p.id))).size;
}

function normalizeIdList(ids: number[]): number[] {
  return Array.from(new Set(ids)).sort((a, b) => a - b);
}

function normalizeLockedPairIds(pairs: (number[] | LockedPairIds)[]): LockedPairIds[] | null {
  const normalized: LockedPairIds[] = [];
  const used = new Set<number>();
  for (const pair of pairs) {
    const ids = normalizeIdList(pair.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0));
    if (ids.length !== 2 || ids.some((id) => used.has(id))) continue;
    ids.forEach((id) => used.add(id));
    normalized.push([ids[0], ids[1]]);
  }
  return normalized.length > 0 ? normalized : null;
}

function normalizeGeneratedConfig(config: GeneratedMatchupConfig): GeneratedMatchupConfig {
  return {
    mode: config.mode,
    availablePlayerIds: normalizeIdList(config.availablePlayerIds),
    courtCount: config.courtCount,
    developmentSkillGap: config.developmentSkillGap ?? null,
    developmentBalanceMode: config.developmentBalanceMode ?? null,
    ratingSitOutMode: config.ratingSitOutMode ?? null,
    ratingManualSitOutIds: config.ratingSitOutMode === 'manual'
      ? normalizeIdList(config.ratingManualSitOutIds ?? [])
      : null,
    fixedPairIds: normalizeLockedPairIds(config.fixedPairIds ?? []),
    intercourtGroupingMode: config.intercourtGroupingMode ?? null,
    intercourtGroupSize: config.intercourtGroupSize ?? null,
  };
}

function areGeneratedConfigsEqual(a: GeneratedMatchupConfig, b: GeneratedMatchupConfig): boolean {
  return JSON.stringify(normalizeGeneratedConfig(a)) === JSON.stringify(normalizeGeneratedConfig(b));
}

function resolveDraftCourtCount(rawCourtCount: string, maxCourts: number): number | null {
  if (maxCourts < 1) return null;
  if (rawCourtCount.trim() === '') return maxCourts;
  const parsed = Number.parseInt(rawCourtCount, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxCourts) return null;
  return parsed;
}

function describeCourtCapacity(playerCount: number, maxCourts: number): string {
  if (maxCourts < 1) {
    return `${playerCount} available players is not enough to fill a court yet.`;
  }
  return `${playerCount} available player${playerCount !== 1 ? 's' : ''} can fill up to ${maxCourts} court${maxCourts !== 1 ? 's' : ''}.`;
}

function validateStandardCourtCount(rawCourtCount: string, playerCount: number, maxCourts: number): string | null {
  if (maxCourts < 1) {
    return 'Mark at least 4 players as available before generating matchups.';
  }
  if (rawCourtCount.trim() === '') return null;
  const parsed = Number.parseInt(rawCourtCount, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return 'Court count must be 1 or more.';
  }
  if (parsed > maxCourts) {
    return `${playerCount} players can fill at most ${maxCourts} court${maxCourts !== 1 ? 's' : ''}. Leave this blank or enter ${maxCourts}.`;
  }
  return null;
}

function validateKotcCourtCount(rawCourtCount: string, playerCount: number, maxCourts: number): string | null {
  if (maxCourts < 1) {
    return 'Mark at least 4 players as available before starting King of the Court.';
  }
  if (rawCourtCount.trim() === '') {
    return 'Enter a court count of 1 or more.';
  }
  const parsed = Number.parseInt(rawCourtCount, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return 'Enter a court count of 1 or more.';
  }
  if (parsed > maxCourts) {
    return `${parsed} courts need at least ${parsed * 4} players, but only ${playerCount} are available.`;
  }
  return null;
}

function collectGeneratedDraftIds(courts: Court[] | null, sittingOutIds: number[] | null): number[] {
  if (!courts) return [];
  return normalizeIdList([
    ...courts.flatMap((court) => [...court.team1, ...court.team2].map((player) => player.id)),
    ...(sittingOutIds ?? []),
  ]);
}

function groupIntercourtCourts(courts: Court[]): { courtNumber: number; matchups: Court[] }[] {
  const groups = new Map<number, Court[]>();
  for (const court of courts) {
    groups.set(court.courtNumber, [...(groups.get(court.courtNumber) ?? []), court]);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a - b)
    .map(([courtNumber, matchups]) => ({
      courtNumber,
      matchups: [...matchups].sort((a, b) => (a.matchupNumber ?? 0) - (b.matchupNumber ?? 0)),
    }));
}

function getIntercourtGroupPlayers(matchups: Court[]): Player[] {
  const byId = new Map<number, Player>();
  for (const court of matchups) {
    for (const player of [...court.team1, ...court.team2]) {
      if (!byId.has(player.id)) byId.set(player.id, player);
    }
  }
  return Array.from(byId.values());
}

/** Picks the 2v2 split that minimises opponent repetition; rating balance as tiebreaker. */
function bestVarietySplit(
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
    const currScore = varietyCourtScore(curr[0], curr[1], freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, missedByPlayer);
    const prevScore = varietyCourtScore(prev[0], prev[1], freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, missedByPlayer);
    if (currScore !== prevScore) return currScore < prevScore ? curr : prev;
    const currRatingDiff = ratingDiff(curr);
    const prevRatingDiff = ratingDiff(prev);
    if (currRatingDiff !== prevRatingDiff) return currRatingDiff < prevRatingDiff ? curr : prev;
    return Math.random() < 0.5 ? curr : prev;
  });
}

function buildLockedPairUnits(players: Player[], fixedPairIds: LockedPairIds[]): PlayerUnit[] {
  const byId = new Map(players.map((player) => [player.id, player]));
  const lockedIds = new Set<number>();
  const units: PlayerUnit[] = [];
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

function selectSitOutUnits(
  units: PlayerUnit[],
  numSitOuts: number,
  sitOutCounts: Record<number, number>,
): { playingUnits: PlayerUnit[]; sittingOut: Player[] } {
  if (numSitOuts <= 0) return { playingUnits: units, sittingOut: [] };
  let best: { indexes: number[]; score: number } | null = null;
  const visit = (index: number, selected: number[], size: number, score: number) => {
    if (size > numSitOuts) return;
    if (size === numSitOuts) {
      const tieScore = score + Math.random() * VARIETY_SCORE_TIE_JITTER;
      if (!best || tieScore < best.score) best = { indexes: [...selected], score: tieScore };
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
    const playerResult = selectSitOuts(units.flatMap((unit) => unit.players), numSitOuts, sitOutCounts);
    const sittingOutIds = new Set(playerResult.sittingOut.map((player) => player.id));
    return {
      sittingOut: playerResult.sittingOut,
      playingUnits: units
        .map((unit) => ({ ...unit, players: unit.players.filter((player) => !sittingOutIds.has(player.id)) }))
        .filter((unit) => unit.players.length > 0),
    };
  }

  const bestResult = best as { indexes: number[]; score: number };
  const selectedIndexes = new Set(bestResult.indexes);
  return {
    sittingOut: bestResult.indexes.flatMap((index: number) => units[index].players),
    playingUnits: units.filter((_, index) => !selectedIndexes.has(index)),
  };
}

function fixedPairGroupScore(
  group: PlayerUnit[],
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
  missedByPlayer: Map<number, number> | null = null,
  courtMateFreqMap: Map<string, number> | null = null,
  missedCourtMatesByPlayer: Map<number, number> | null = null,
  ignoredCourtMateKeys = new Set<string>(),
): number {
  const lockedUnits = group.filter((unit) => unit.locked);
  const singles = group.filter((unit) => !unit.locked).flatMap((unit) => unit.players);
  const ignoredPartnerKeys = new Set(lockedUnits.map((unit) => {
    const [a, b] = unit.players;
    return a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
  }));

  const courtMateScore = courtMateCoverageScore(
    group,
    courtMateFreqMap ?? buildCourtMateFreqMap(freqMap, partnerFreqMap),
    missedCourtMatesByPlayer,
    ignoredCourtMateKeys,
  );

  if (lockedUnits.length === 0) {
    const [team1, team2] = bestVarietySplit(singles, freqMap, partnerFreqMap, recentPartnerFreqMap, missedByPlayer);
    return courtMateScore + varietyCourtScore(team1, team2, freqMap, partnerFreqMap, new Set(), recentPartnerFreqMap, missedByPlayer);
  }
  if (lockedUnits.length === 1) {
    return courtMateScore + varietyCourtScore(lockedUnits[0].players as Team, singles as Team, freqMap, partnerFreqMap, ignoredPartnerKeys, recentPartnerFreqMap, missedByPlayer);
  }
  return courtMateScore + varietyCourtScore(lockedUnits[0].players as Team, lockedUnits[1].players as Team, freqMap, partnerFreqMap, ignoredPartnerKeys, recentPartnerFreqMap, missedByPlayer);
}

function shufflePlayerUnits(units: PlayerUnit[]): PlayerUnit[] {
  const shuffled = [...units];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function buildLockedPairGroups(
  units: PlayerUnit[],
  courtCount: number,
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
): PlayerUnit[][] | null {
  const unitIndexes = units.map((_, index) => index);
  const lockedOpponentKeys = new Set(units
    .filter((unit) => unit.locked)
    .map((unit) => playerPairKey(unit.players[0], unit.players[1])));
  const allPlayers = units.flatMap((unit) => unit.players);
  const missedByPlayer = buildOpponentCoverageContext(
    allPlayers,
    freqMap,
    lockedOpponentKeys,
  );
  const courtMateFreqMap = buildCourtMateFreqMap(freqMap, partnerFreqMap);
  const missedCourtMatesByPlayer = buildOpponentCoverageContext(allPlayers, courtMateFreqMap, lockedOpponentKeys);
  const candidates: { indexes: number[]; group: PlayerUnit[]; score: number }[] = [];
  const visit = (start: number, indexes: number[], size: number) => {
    if (size === 4) {
      const group = indexes.map((index) => units[index]);
      const score = fixedPairGroupScore(
        group,
        freqMap,
        partnerFreqMap,
        recentPartnerFreqMap,
        missedByPlayer,
        courtMateFreqMap,
        missedCourtMatesByPlayer,
        lockedOpponentKeys,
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

  const byFirstUnit = new Map<number, typeof candidates>();
  for (const candidate of candidates) {
    for (const index of candidate.indexes) {
      if (!byFirstUnit.has(index)) byFirstUnit.set(index, []);
      byFirstUnit.get(index)!.push(candidate);
    }
  }

  let bestGroups: PlayerUnit[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const search = (chosen: typeof candidates, used: Set<number>, score: number) => {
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
    const options = (byFirstUnit.get(firstUnused) ?? [])
      .filter((candidate) => candidate.indexes.every((index) => !used.has(index)))
      .slice(0, units.length <= 18 ? 40 : 120);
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

  let fallbackBestGroups: PlayerUnit[][] | null = null;
  let fallbackBestScore = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const remaining = shufflePlayerUnits(units);
    const groups: PlayerUnit[][] = [];
    let failed = false;
    for (let courtIndex = 0; courtIndex < courtCount; courtIndex += 1) {
      const group: PlayerUnit[] = [];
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
      missedByPlayer,
      courtMateFreqMap,
      missedCourtMatesByPlayer,
      lockedOpponentKeys,
    ), 0);
    if (score < fallbackBestScore) {
      fallbackBestGroups = groups;
      fallbackBestScore = score;
    }
  }
  return fallbackBestGroups;
}

function teamsForLockedPairGroup(
  group: PlayerUnit[],
  freqMap: Map<string, number>,
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
  missedByPlayer: Map<number, number> | null = null,
): [Team, Team] {
  const lockedUnits = group.filter((unit) => unit.locked);
  const singles = group.filter((unit) => !unit.locked).flatMap((unit) => unit.players);
  if (lockedUnits.length === 0) return bestVarietySplit(singles, freqMap, partnerFreqMap, recentPartnerFreqMap, missedByPlayer);
  if (lockedUnits.length === 1) return [lockedUnits[0].players as Team, singles as Team];
  return [lockedUnits[0].players as Team, lockedUnits[1].players as Team];
}

function allIntercourtPairings(group: Player[], freqMap: Map<string, number>): [Team, Team][] {
  const [a, b, c, d] = group;
  const pairings: [Team, Team][] = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
  const novelty = ([t1, t2]: [Team, Team]) =>
    opponentFreq(t1[0], t2[0], freqMap) + opponentFreq(t1[0], t2[1], freqMap) +
    opponentFreq(t1[1], t2[0], freqMap) + opponentFreq(t1[1], t2[1], freqMap);
  const ratingDiff = ([t1, t2]: [Team, Team]) =>
    Math.abs((t1[0].rating + t1[1].rating) - (t2[0].rating + t2[1].rating));
  return [...pairings].sort((p1, p2) => {
    const n = novelty(p1) - novelty(p2);
    return n !== 0 ? n : ratingDiff(p1) - ratingDiff(p2);
  });
}

function buildIntercourtSchedule(
  group: Player[],
  freqMap: Map<string, number>,
): { team1: Team; team2: Team; matchupNumber: number }[] {
  if (group.length === 4) {
    return allIntercourtPairings(group, freqMap).map(([team1, team2], i) => ({
      team1, team2, matchupNumber: i + 1,
    }));
  }
  const opponentScore = (team1: Team, team2: Team) =>
    opponentFreq(team1[0], team2[0], freqMap)
    + opponentFreq(team1[0], team2[1], freqMap)
    + opponentFreq(team1[1], team2[0], freqMap)
    + opponentFreq(team1[1], team2[1], freqMap);
  if (group.length === 5) {
    const schedule: [number[], number[]][] = [
      [[0, 1], [2, 3]],
      [[0, 2], [3, 4]],
      [[0, 4], [1, 2]],
      [[0, 3], [1, 4]],
      [[1, 3], [2, 4]],
    ];
    return schedule
      .map(([t1, t2]) => ({
        team1: [group[t1[0]], group[t1[1]]] as Team,
        team2: [group[t2[0]], group[t2[1]]] as Team,
      }))
      .sort((a, b) => opponentScore(a.team1, a.team2) - opponentScore(b.team1, b.team2))
      .map(({ team1, team2 }, i) => ({ team1, team2, matchupNumber: i + 1 }));
  }
  // n=6
  const schedule: [number[], number[]][] = [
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
      team1: [group[t1[0]], group[t1[1]]] as Team,
      team2: [group[t2[0]], group[t2[1]]] as Team,
    }))
    .sort((a, b) => opponentScore(a.team1, a.team2) - opponentScore(b.team1, b.team2))
    .map(({ team1, team2 }, i) => ({ team1, team2, matchupNumber: i + 1 }));
}

// ---------------------------------------------------------------------------
// Skill Balanced
// ---------------------------------------------------------------------------

function generateSkillMatchups(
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

// ---------------------------------------------------------------------------
// Max Variety
// ---------------------------------------------------------------------------

function generateVarietyMatchups(
  players: Player[],
  sitOutCounts: Record<number, number>,
  freqMap: Map<string, number>,
  numCourts?: number,
  fixedPairIds: LockedPairIds[] = [],
  partnerFreqMap: Map<string, number> = new Map(),
  recentPartnerFreqMap = new Map<string, number>(),
  recentOpponentFreqMap = new Map<string, number>(),
): { courts: Court[]; sittingOut: Player[] } {
  if (!numCourts) numCourts = Math.floor(players.length / 4);
  if (fixedPairIds.length > 0) {
    const units = buildLockedPairUnits(players, fixedPairIds);
    const { playingUnits, sittingOut } = selectSitOutUnits(units, players.length - numCourts * 4, sitOutCounts);
    const ignoredOpponentKeys = new Set(fixedPairIds.map(([id1, id2]) => playerPairKey(id1, id2)));
    const missedByPlayer = buildOpponentCoverageContext(
      playingUnits.flatMap((unit) => unit.players),
      freqMap,
      ignoredOpponentKeys,
    );
    const groups = buildLockedPairGroups(shufflePlayerUnits(playingUnits), numCourts, freqMap, partnerFreqMap, recentPartnerFreqMap);
    if (groups) {
      const courts = groups.map((group, i) => {
        const [team1, team2] = teamsForLockedPairGroup(group, freqMap, partnerFreqMap, recentPartnerFreqMap, missedByPlayer);
        return { team1, team2, courtNumber: i + 1 };
      });
      return { courts, sittingOut };
    }
  }
  return generateCoverageVarietyMatchups(players, sitOutCounts, numCourts, {
    opponents: freqMap,
    partners: partnerFreqMap,
    recentPartners: recentPartnerFreqMap,
    recentOpponents: recentOpponentFreqMap,
  });
}

// ---------------------------------------------------------------------------
// Rating Order
// ---------------------------------------------------------------------------

function sortByRatingOrder(a: Player, b: Player): number {
  const ratingDiff = b.rating - a.rating;
  return ratingDiff !== 0 ? ratingDiff : a.name.localeCompare(b.name);
}

function generateRatingOrderMatchups(
  players: Player[],
  manualSitOutIds: Set<number>,
  numCourts: number,
): { courts: Court[]; sittingOut: Player[] } {
  const sittingOut = players.filter((p) => manualSitOutIds.has(p.id)).sort(sortByRatingOrder);
  const playing = players.filter((p) => !manualSitOutIds.has(p.id)).sort(sortByRatingOrder);
  const courts = Array.from({ length: numCourts }, (_, idx) => {
    // Assign the correct rating-ordered group to this court, then randomise team split
    const group = [...playing.slice(idx * 4, idx * 4 + 4)].sort(() => Math.random() - 0.5);
    return {
      courtNumber: idx + 1,
      team1: [group[0], group[1]] as Team,
      team2: [group[2], group[3]] as Team,
    };
  });
  return { courts, sittingOut };
}

// ---------------------------------------------------------------------------
// Intercourt Battle
// ---------------------------------------------------------------------------

function generateIntercourtBattle(
  players: Player[],
  sitOutCounts: Record<number, number>,
  freqMap: Map<string, number>,
  groupingMode: IntercourtGroupingMode,
  groupSize: 4 | 5 | 6 = 4,
  numCourts?: number,
): { courts: Court[]; sittingOut: Player[] } {
  if (!numCourts) numCourts = Math.floor(players.length / groupSize);
  const { playing, sittingOut } = selectSitOuts(players, players.length - numCourts * groupSize, sitOutCounts);
  const overallAvg = playing.reduce((sum, p) => sum + p.rating, 0) / Math.max(1, playing.length);

  const groupScore = (group: Player[]) => {
    let repeatScore = 0;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        repeatScore += opponentFreq(group[i], group[j], freqMap);
      }
    }
    const ratings = group.map((p) => p.rating);
    const spread = Math.max(...ratings) - Math.min(...ratings);
    if (groupingMode === 'random') return repeatScore * 100;
    const groupAvg = ratings.reduce((sum, r) => sum + r, 0) / ratings.length;
    return repeatScore * 100 + Math.abs(groupAvg - overallAvg) * 8 + spread * 2;
  };

  let bestGroups: Player[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 80; attempt++) {
    const shuffled = [...playing].sort(() => Math.random() - 0.5);
    const groups = Array.from({ length: numCourts }, (_, i) =>
      shuffled.slice(i * groupSize, i * groupSize + groupSize),
    );
    const score = groups.reduce((sum, group) => sum + groupScore(group), 0);
    if (score < bestScore) { bestGroups = groups; bestScore = score; }
  }

  const courts = (bestGroups ?? []).flatMap((group, courtIdx) =>
    buildIntercourtSchedule(group, freqMap).map(({ team1, team2, matchupNumber }) => ({
      team1, team2, courtNumber: courtIdx + 1, matchupNumber,
    })),
  );
  return { courts, sittingOut };
}

// ---------------------------------------------------------------------------
// King of the Court - first round
// ---------------------------------------------------------------------------

function generateKotcFirstRound(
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

// ---------------------------------------------------------------------------
// King of the Court — subsequent rounds
// ---------------------------------------------------------------------------

function generateKotcNextRound(
  allPlayers: Player[],
  numCourts: number,
  kotcResults: KotcCourtResult[],
  sitOutCounts: Record<number, number>,
  freqMap: Map<string, number>,
): { courts: Court[]; sittingOut: Player[]; effectiveCourts: number } {
  // Clamp court count to what the current available pool can fill.
  // If players left/joined since the last round, this adjusts gracefully.
  const effectiveCourts = Math.min(numCourts, Math.floor(allPlayers.length / 4));

  const numSitOuts = Math.max(0, allPlayers.length - effectiveCourts * 4);
  const { playing, sittingOut } = selectSitOuts(allPlayers, numSitOuts, sitOutCounts);
  const sittingOutIds = new Set(sittingOut.map((p) => p.id));
  const playerById = new Map(allPlayers.map((p) => [p.id, p]));
  const byCourtNum = new Map(kotcResults.map((r) => [r.courtNumber, r]));

  // Only keep IDs that are currently available and not sitting out
  const filterIds = (ids: number[]) =>
    ids.filter((id) => playerById.has(id) && !sittingOutIds.has(id));

  // Build two groups per court using movement rules (for effectiveCourts only):
  //   groupA: court-1 winners (stay) OR court-(i-1) losers (move down)
  //   groupB: effectiveCourts losers (stay) OR court-(i+1) winners (move up)
  // Courts beyond effectiveCourts are eliminated; their players join the returning pool.
  const groups: { groupA: number[]; groupB: number[] }[] = [];
  for (let i = 1; i <= effectiveCourts; i++) {
    const curr = byCourtNum.get(i);
    if (!curr) { groups.push({ groupA: [], groupB: [] }); continue; }
    const groupA = filterIds(i === 1 ? curr.winnerIds : (byCourtNum.get(i - 1)?.loserIds ?? []));
    // At the new bottom court (effectiveCourts), losers stay rather than moving to an eliminated court
    const groupB = filterIds(
      i === effectiveCourts ? curr.loserIds : (byCourtNum.get(i + 1)?.winnerIds ?? [])
    );
    groups.push({ groupA, groupB });
  }

  // Players who are playing but not yet assigned:
  // - returning from sit-out rotation, OR
  // - from courts that were eliminated (> effectiveCourts), OR
  // - newly made available since the last round
  const assignedIds = new Set(groups.flatMap((g) => [...g.groupA, ...g.groupB]));
  const returning = [...playing]
    .filter((p) => !assignedIds.has(p.id))
    .sort((a, b) => b.rating - a.rating);

  // Fill courts that are short, prioritising courts with the biggest deficits first.
  // New players go to the highest courts (highest deficit last, so they end up there).
  const sortedByDeficit = groups
    .map((g, idx) => ({ idx, deficit: 4 - g.groupA.length - g.groupB.length }))
    .sort((a, b) => b.deficit - a.deficit);
  for (const { idx } of sortedByDeficit) {
    const g = groups[idx];
    while (g.groupA.length + g.groupB.length < 4 && returning.length > 0) {
      (g.groupA.length <= g.groupB.length ? g.groupA : g.groupB).push(returning.shift()!.id);
    }
  }

  const courts: Court[] = groups
    .map((g, idx) => {
      const courtNumber = idx + 1;
      const allIds = [...g.groupA, ...g.groupB];
      const courtPlayers = allIds.map((id) => playerById.get(id)).filter((p): p is Player => !!p);

      // Skip any court that still couldn't be filled (shouldn't happen after clamping, but guard anyway)
      if (courtPlayers.length < 4) return null;

      // Resolve current player objects for groups (filter out any that dropped out)
      const groupAPlayers = g.groupA.map((id) => playerById.get(id)).filter((p): p is Player => !!p);
      const groupBPlayers = g.groupB.map((id) => playerById.get(id)).filter((p): p is Player => !!p);

      // Pure KOTC split: exactly 2 in each group → mix one from each group per team
      if (groupAPlayers.length === 2 && groupBPlayers.length === 2) {
        const [a1, a2] = groupAPlayers;
        const [b1, b2] = groupBPlayers;
        const s1: [Team, Team] = [[a1, b1], [a2, b2]];
        const s2: [Team, Team] = [[a1, b2], [a2, b1]];
        const n1 = opponentFreq(a1, b2, freqMap) + opponentFreq(a2, b1, freqMap);
        const n2 = opponentFreq(a1, b1, freqMap) + opponentFreq(a2, b2, freqMap);
        const rd1 = Math.abs(a1.rating + b1.rating - a2.rating - b2.rating);
        const rd2 = Math.abs(a1.rating + b2.rating - a2.rating - b1.rating);
        let chosen: [Team, Team];
        if (n1 !== n2) chosen = n1 < n2 ? s1 : s2;
        else if (Math.abs(rd1 - rd2) > 0.05) chosen = rd1 < rd2 ? s1 : s2;
        else chosen = Math.random() < 0.5 ? s1 : s2;
        return { team1: chosen[0], team2: chosen[1], courtNumber };
      }

      // Mixed (wildcard present): best-variety split among all 3 options
      const [team1, team2] = bestVarietySplit(courtPlayers, freqMap);
      return { team1, team2, courtNumber };
    })
    .filter((c): c is Court => c !== null);

  return { courts, sittingOut, effectiveCourts: courts.length };
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export function MatchupScreen() {
  const {
    players, loadPlayers, unavailablePlayerIds, sitOutCounts, activeSession, sessions,
    loadSessions, setGeneratedCourts, resetRound, resetSitOutCounts, resolveLastSitOutIds, clearRecordedSitOuts,
    generatedCourts, generatedSittingOutIds, generatedConfig, kotcResults, kotcNumCourts, kotcPlayerCount,
    startKotc, endKotc, setMatchupMode, authUser, selectedClubId, matchupMode,
    matchupIsRanked, setMatchupIsRanked, createSession, activateSession,
    intercourtGroupSize, setIntercourtGroupSize, tourStep, advanceTour,
  } = useAppStore();
  const isViewer = authUser?.role === 'viewer';
  const route = useRoute<any>();
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const isAdminAllClubs = (authUser?.role === 'admin' || authUser?.role === 'superuser') && selectedClubId === 'all';
  const { theme } = useTheme();
  const themed = matchupThemeStyles(theme.colors);

  const [courtCount, setCourtCount] = useState('');
  const [kotcCourtCount, setKotcCourtCount] = useState('');
  const [mode, setMode] = useState<MatchupMode>(() => useAppStore.getState().matchupMode ?? 'skill');
  const [developmentSkillGap, setDevelopmentSkillGap] = useState('3');
  const [developmentBalanceMode, setDevelopmentBalanceMode] = useState<DevelopmentBalanceMode>('balanced');
  const [ratingSitOutMode, setRatingSitOutMode] = useState<RatingSitOutMode>('auto');
  const [lockedPairDrafts, setLockedPairDrafts] = useState<LockedPairDraft[]>([]);
  const [openLockedPairSlot, setOpenLockedPairSlot] = useState<{ pairId: number; slot: 1 | 2 } | null>(null);
  const [intercourtGroupingMode, setIntercourtGroupingMode] = useState<IntercourtGroupingMode>('random');
  const [ratingSitOutSelectionOpen, setRatingSitOutSelectionOpen] = useState(false);
  const [ratingManualSitOutIds, setRatingManualSitOutIds] = useState<Set<number>>(new Set());
  const [ratingLastSitOutIds, setRatingLastSitOutIds] = useState<number[]>([]);
  const [result, setResult] = useState<{ courts: Court[]; sittingOut: Player[] } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [queueSessionId, setQueueSessionId] = useState<number | null>(null);
  const [livePairsState, setLivePairsState] = useState<{ sessionId: number; round: RoundBoardRound | null; error: string | null } | null>(null);
  const livePairsRequest = useRef(0);
  const loadLivePairs = useCallback(async () => {
    const requestId = ++livePairsRequest.current;
    if (!activeSession || isViewer || isAdminAllClubs) return;
    try {
      const board = await getRoundBoard();
      if (requestId !== livePairsRequest.current) return;
      const current = board.status === 'open' && board.round?.sessionId === activeSession.id && board.round.gameType === 'variety' ? board.round : null;
      setLivePairsState({ sessionId: activeSession.id, round: current, error: null });
    } catch (err) {
      if (requestId === livePairsRequest.current) setLivePairsState(previous => ({ sessionId: activeSession.id, round: previous?.sessionId === activeSession.id ? previous.round : null, error: err instanceof Error ? err.message : 'Could not load locked pairs.' }));
    }
  }, [activeSession?.id, selectedClubId, isViewer, isAdminAllClubs]);
  useFocusEffect(useCallback(() => {
    void loadLivePairs();
    const timer = setInterval(() => void loadLivePairs(), 5000);
    return () => { clearInterval(timer); livePairsRequest.current++; };
  }, [loadLivePairs]));
  const pairsStateCurrent = livePairsState?.sessionId === activeSession?.id;
  const livePairsRound = pairsStateCurrent ? livePairsState?.round ?? null : null;
  const livePairsUnavailable = !!activeSession && (!pairsStateCurrent || (!!livePairsState?.error && !livePairsRound));

  // Inline session creation prompt (replaces window.confirm / window.prompt)
  const [sessionPromptFor, setSessionPromptFor] = useState<'matchup' | 'kotc' | null>(null);
  const [sessionPromptName, setSessionPromptName] = useState('');
  const [sessionPromptShowSessions, setSessionPromptShowSessions] = useState(false);

  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const [editCourts, setEditCourts] = useState<EditCourt[]>([]);
  const [editSittingOut, setEditSittingOut] = useState<Player[]>([]);
  const [openPickerSlot, setOpenPickerSlot] = useState<{
    courtIdx: number; team: 'team1' | 'team2'; slotIdx: 0 | 1;
  } | null>(null);

  useFocusEffect(useCallback(() => {
    void Promise.all([loadPlayers(), loadSessions()])
      .then(() => useAppStore.getState().loadLiveAvailability())
      .catch((err) => setPublishError(err instanceof Error ? err.message : String(err)));
    const preferredMode = useAppStore.getState().matchupMode;
    if (preferredMode) setMode(preferredMode);
    const wizardCourtCount = route.params?.courtCount;
    if (typeof wizardCourtCount === 'string') {
      if (preferredMode === 'kotc') setKotcCourtCount(wizardCourtCount);
      else setCourtCount(wizardCourtCount);
    }
  }, [route.params?.courtCount]));

  // Keep local result in sync with store: hydrate on wizard navigation, clear on resetAll,
  // and hard-reset drafts that reference players who no longer exist.
  useEffect(() => {
    if (generatedCourts === null) {
      setResult(null);
      return;
    }

    const currentPlayerIds = new Set(players.map((player) => player.id));
    const hasMissingDraftPlayers = collectGeneratedDraftIds(generatedCourts, generatedSittingOutIds)
      .some((id) => !currentPlayerIds.has(id));

    if (hasMissingDraftPlayers) {
      setResult(null);
      setPublishError(null);
      setEditMode(false);
      setOpenPickerSlot(null);
      setGeneratedCourts(null);
      return;
    }

    const sittingOutIds = new Set(generatedSittingOutIds ?? []);
    const sittingOut = players.filter((p) => sittingOutIds.has(p.id));
    setResult({ courts: generatedCourts, sittingOut });
  }, [generatedCourts, generatedSittingOutIds, players, setGeneratedCourts]);

  useEffect(() => {
    if (!generatedConfig?.fixedPairIds?.length) return;
    setLockedPairDrafts(generatedConfig.fixedPairIds.map((pair, index) => ({
      id: Date.now() + index,
      player1Id: pair[0],
      player2Id: pair[1],
    })));
  }, [generatedConfig?.fixedPairIds]);

  const availablePlayers = players.filter((p) => !unavailablePlayerIds.has(p.id));
  const availablePlayerIdsKey = availablePlayers.map((p) => p.id).sort((a, b) => a - b).join(',');
  const kotcActive = kotcResults !== null;
  // If players left mid-session, the effective court count may be lower than kotcNumCourts.
  // We only need results for courts that can actually be filled.
  const kotcEffectiveCourts = kotcNumCourts !== null
    ? Math.min(kotcNumCourts, Math.floor(availablePlayers.length / 4))
    : 0;
  const kotcAllRecorded = kotcActive && kotcEffectiveCourts > 0 &&
    kotcResults!.filter((r) => r.courtNumber <= kotcEffectiveCourts).length === kotcEffectiveCourts;
  const validLockedPairs = (() => {
    if (livePairsRound) return livePairsRound.fixedPairIds ?? [];
    if (livePairsUnavailable) return [];
    const availableIds = new Set(availablePlayers.map((player) => player.id));
    const used = new Set<number>();
    const pairs: LockedPairIds[] = [];
    for (const draft of lockedPairDrafts) {
      const ids = [draft.player1Id, draft.player2Id]
        .filter((id): id is number => typeof id === 'number' && availableIds.has(id));
      const normalized = normalizeIdList(ids);
      if (normalized.length !== 2 || normalized.some((id) => used.has(id))) continue;
      normalized.forEach((id) => used.add(id));
      pairs.push([normalized[0], normalized[1]]);
    }
    return pairs;
  })();
  const lockedPairLabel = (pair: LockedPairIds) => {
    const byId = new Map(players.map((player) => [player.id, player.name]));
    return `${byId.get(pair[0]) ?? 'Player'} + ${byId.get(pair[1]) ?? 'Player'}`;
  };

  useEffect(() => {
    setRatingSitOutSelectionOpen(false);
    setRatingManualSitOutIds(new Set());
  }, [mode, courtCount, availablePlayerIdsKey]);

  const addLockedPairDraft = () => {
    setLockedPairDrafts((prev) => [...prev, { id: Date.now(), player1Id: null, player2Id: null }]);
  };

  const removeLockedPairDraft = (pairId: number) => {
    setLockedPairDrafts((prev) => prev.filter((pair) => pair.id !== pairId));
    setOpenLockedPairSlot((prev) => prev?.pairId === pairId ? null : prev);
  };

  const setLockedPairPlayer = (pairId: number, slot: 1 | 2, playerId: number) => {
    setLockedPairDrafts((prev) => prev.map((pair) => {
      if (pair.id !== pairId) return pair;
      return slot === 1
        ? { ...pair, player1Id: playerId, player2Id: pair.player2Id === playerId ? null : pair.player2Id }
        : { ...pair, player2Id: playerId, player1Id: pair.player1Id === playerId ? null : pair.player1Id };
    }));
    setOpenLockedPairSlot(null);
  };

  const getLockedPairCandidates = (pairId: number, slot: 1 | 2): Player[] => {
    const draft = lockedPairDrafts.find((pair) => pair.id === pairId);
    const currentSlotId = slot === 1 ? draft?.player1Id : draft?.player2Id;
    const otherSlotId = slot === 1 ? draft?.player2Id : draft?.player1Id;
    const usedIds = new Set(
      lockedPairDrafts
        .flatMap((pair) => [pair.player1Id, pair.player2Id])
        .filter((id): id is number => typeof id === 'number' && id !== currentSlotId),
    );
    return availablePlayers
      .filter((player) => player.id !== otherSlotId && !usedIds.has(player.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  const clearCurrentDraft = useCallback((clearKotc = false) => {
    setResult(null);
    setPublishError(null);
    setQueueNotice(null);
    setEditMode(false);
    setOpenPickerSlot(null);
    setOpenLockedPairSlot(null);
    setRatingSitOutSelectionOpen(false);
    setRatingManualSitOutIds(new Set());
    setGeneratedCourts(null);
    if (clearKotc) {
      endKotc();
    }
  }, [endKotc, setGeneratedCourts]);

  const handleSelectMode = (nextMode: MatchupMode) => {
    if (nextMode === mode) {
      return;
    }
    const shouldClearDraft = result !== null || generatedCourts !== null || editMode || publishError !== null || queueNotice !== null;
    if (shouldClearDraft) {
      clearCurrentDraft(kotcActive && nextMode !== 'kotc');
    } else if (kotcActive && nextMode !== 'kotc') {
      endKotc();
    }
    setMode(nextMode);
    setMatchupMode(nextMode);
    if (tourStep === 5) {
      advanceTour();
    }
  };

  const ratingOrderPlan = (() => {
    const maxCourts = Math.floor(availablePlayers.length / 4);
    if (maxCourts < 1) return null;
    if (courtCount.trim() === '') {
      return { numCourts: maxCourts, numSitOuts: availablePlayers.length - maxCourts * 4 };
    }
    const courts = parseInt(courtCount, 10);
    if (!Number.isInteger(courts) || courts < 1 || courts > maxCourts) return null;
    return { numCourts: courts, numSitOuts: availablePlayers.length - courts * 4 };
  })();

  const ratingSelectedSitOutCount = Array.from(ratingManualSitOutIds)
    .filter((id) => availablePlayers.some((p) => p.id === id)).length;
  const maxStandardCourts = Math.floor(availablePlayers.length / 4);
  const standardCourtCountError = validateStandardCourtCount(courtCount, availablePlayers.length, maxStandardCourts);
  const kotcCourtCountError = validateKotcCourtCount(kotcCourtCount, availablePlayers.length, maxStandardCourts);
  const activeCourtCountError = mode === 'kotc' ? kotcCourtCountError : standardCourtCountError;
  const generateButtonDisabled = isAdminAllClubs || (mode === 'kotc'
    ? availablePlayers.length < 4 || Boolean(kotcCourtCountError)
    : availablePlayers.length < 4 || Boolean(standardCourtCountError));
  const queueableSessions = sessions
    .filter((session) => {
      if (activeSession?.id === session.id) return true;
      if (!session.scheduledAt) return false;
      const scheduledTime = new Date(session.scheduledAt).getTime();
      return Number.isFinite(scheduledTime) && scheduledTime >= Date.now();
    })
    .sort((a, b) => {
      if (activeSession?.id === a.id) return -1;
      if (activeSession?.id === b.id) return 1;
      const aTime = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.POSITIVE_INFINITY;
      const bTime = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.POSITIVE_INFINITY;
      if (aTime !== bTime) return aTime - bTime;
      return a.name.localeCompare(b.name);
    });
  const queueTargetSession = queueableSessions.find((session) => session.id === (queueSessionId ?? activeSession?.id))
    ?? activeSession
    ?? queueableSessions[0]
    ?? null;

  const buildCurrentDraftConfig = (draftPlayers = availablePlayers): GeneratedMatchupConfig | null => {
    if (mode === 'kotc') return null;
    const resolvedCourtCount = resolveDraftCourtCount(courtCount, Math.floor(draftPlayers.length / 4));
    if (!resolvedCourtCount) return null;

    const config: GeneratedMatchupConfig = {
      mode,
      availablePlayerIds: normalizeIdList(draftPlayers.map((player) => player.id)),
      courtCount: resolvedCourtCount,
      developmentSkillGap: null,
      developmentBalanceMode: null,
      ratingSitOutMode: null,
      ratingManualSitOutIds: null,
      fixedPairIds: mode === 'variety' && validLockedPairs.length > 0 ? validLockedPairs : null,
      intercourtGroupingMode: null,
    };

    if (mode === 'development') {
      const parsedSkillGap = Number.parseFloat(developmentSkillGap);
      if (!Number.isFinite(parsedSkillGap) || parsedSkillGap < 0) return null;
      config.developmentSkillGap = parsedSkillGap;
      config.developmentBalanceMode = developmentBalanceMode;
    }

    if (mode === 'rating') {
      config.ratingSitOutMode = ratingSitOutMode;
      if (ratingSitOutMode === 'manual') {
        config.ratingManualSitOutIds = normalizeIdList(
          Array.from(ratingManualSitOutIds).filter((id) => draftPlayers.some((player) => player.id === id)),
        );
      }
    }

    if (mode === 'intercourt') {
      config.intercourtGroupingMode = intercourtGroupingMode;
      config.intercourtGroupSize = intercourtGroupSize;
    }

    return config;
  };

  const currentDraftConfig = buildCurrentDraftConfig();
  const resultMode: MatchupMode = generatedConfig?.mode ?? matchupMode ?? mode;
  const isTrackedGeneratedResult = result !== null && resultMode !== 'kotc';
  const isGeneratedResultStale = isTrackedGeneratedResult
    ? !generatedConfig || !currentDraftConfig || !areGeneratedConfigsEqual(generatedConfig, currentDraftConfig)
    : false;

  const sortRatingSitOutPickerPlayers = (a: Player, b: Player) => {
    const aRestedLast = ratingLastSitOutIds.includes(a.id);
    const bRestedLast = ratingLastSitOutIds.includes(b.id);
    if (aRestedLast !== bRestedLast) return aRestedLast ? 1 : -1;
    const aSitOuts = sitOutCounts[a.id] ?? 0;
    const bSitOuts = sitOutCounts[b.id] ?? 0;
    const aHasSatOut = aSitOuts > 0;
    const bHasSatOut = bSitOuts > 0;
    if (aHasSatOut !== bHasSatOut) return aHasSatOut ? 1 : -1;
    if (aSitOuts !== bSitOuts) return aSitOuts - bSitOuts;
    return sortByRatingOrder(a, b);
  };

  const toggleRatingSitOut = (playerId: number) => {
    const requiredSitOuts = ratingOrderPlan?.numSitOuts ?? 0;
    setRatingManualSitOutIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
      } else if (next.size < requiredSitOuts) {
        next.add(playerId);
      }
      return next;
    });
  };

  // ── Standard matchup generation ───────────────────────────────────────────
  const runGenerate = async (sessionForMatchup: typeof activeSession) => {
    setPublishError(null);
    try {
      await useAppStore.getState().loadLiveAvailability();
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err));
      return;
    }
    const currentState = useAppStore.getState();
    const availablePlayers = currentState.players.filter((p) => !currentState.unavailablePlayerIds.has(p.id));
    let lastSitOutIds: number[];
    try {
      lastSitOutIds = await resolveLastSitOutIds(sessionForMatchup?.id ?? null);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err));
      return;
    }
    const sitOutCounts = avoidRepeatSitOuts(currentState.sitOutCounts, lastSitOutIds);
    let generationPairs = validLockedPairs;
    if (mode === 'variety' && sessionForMatchup?.id === activeSession?.id && activeSession) {
      try {
        await waitForLockedPairSave(activeSession.id);
        const board = await getRoundBoard();
        if (board.status === 'open' && board.round?.sessionId === activeSession.id && board.round.gameType === 'variety') {
          generationPairs = board.round.fixedPairIds ?? [];
        }
      } catch (err) {
        setPublishError(err instanceof Error ? err.message : 'Could not check saved locked pairs. Retry before generating.');
        return;
      }
    }
    const maxCourts = Math.floor(availablePlayers.length / 4);
    const courtCountError = validateStandardCourtCount(courtCount, availablePlayers.length, maxCourts);
    if (courtCountError) {
      setPublishError(courtCountError);
      return;
    }
    let resolvedCourts: number | undefined;
    if (courtCount.trim() !== '') {
      const courts = parseInt(courtCount, 10);
      resolvedCourts = courts;
    }

    const pool = availablePlayers;
    let generated: { courts: Court[]; sittingOut: Player[] };
    if (mode === 'rating') {
      const courtsToUse = resolvedCourts ?? maxCourts;
      const requiredSitOuts = pool.length - courtsToUse * 4;
      const availableIds = new Set(pool.map((p) => p.id));
      const selectedSitOutIds = new Set(Array.from(ratingManualSitOutIds).filter((id) => availableIds.has(id)));
      if (requiredSitOuts > 0 && selectedSitOutIds.size !== requiredSitOuts) {
        setRatingLastSitOutIds(lastSitOutIds);
        setRatingManualSitOutIds(selectedSitOutIds);
        setRatingSitOutSelectionOpen(true);
        return;
      }
      setRatingSitOutSelectionOpen(false);
      setRatingManualSitOutIds(new Set());
      generated = generateRatingOrderMatchups(pool, selectedSitOutIds, courtsToUse);
    } else if (mode === 'development') {
      const maxSkillGap = parseFloat(developmentSkillGap);
      if (!Number.isFinite(maxSkillGap) || maxSkillGap < 0) {
        setPublishError('Enter a skill gap of 0 or more.');
        return;
      }
      generated = generateDevelopmentMixMatchups(pool, sitOutCounts, maxSkillGap, developmentBalanceMode, resolvedCourts);
    } else if (mode === 'variety' || mode === 'intercourt') {
      let freqMap = new Map<string, number>();
      let partnerFreqMap = new Map<string, number>();
      let recentPartnerFreqMap = new Map<string, number>();
      let recentOpponentFreqMap = new Map<string, number>();
      if (sessionForMatchup) {
        try {
          const frequencies = await getSessionOpponentFrequencies(sessionForMatchup.id);
          freqMap = buildFreqMap(frequencies);
          partnerFreqMap = buildPartnerFreqMap(frequencies);
          recentPartnerFreqMap = buildRecentPartnerFreqMap(frequencies);
          recentOpponentFreqMap = buildRecentOpponentFreqMap(frequencies);
        } catch { /* ignore */ }
      }
      generated = mode === 'intercourt'
        ? generateIntercourtBattle(pool, sitOutCounts, freqMap, intercourtGroupingMode, intercourtGroupSize, resolvedCourts)
        : generateVarietyMatchups(pool, sitOutCounts, freqMap, resolvedCourts, generationPairs, partnerFreqMap, recentPartnerFreqMap, recentOpponentFreqMap);
    } else {
      generated = generateSkillMatchups(pool, sitOutCounts, resolvedCourts);
    }
    setResult(generated);
    setQueueNotice(null);
    resetRound();
    const config = buildCurrentDraftConfig(pool);
    if (config && mode === 'variety') config.fixedPairIds = generationPairs.length ? generationPairs : null;
    setGeneratedCourts(generated.courts, generated.sittingOut.map((p) => p.id), config);
    setMatchupMode(mode);
    if (tourStep === 7) {
      advanceTour();
    }
  };

  const handleGenerate = () => {
    if (isAdminAllClubs) {
      setPublishError('Choose a specific club before generating games.');
      return;
    }
    if (availablePlayers.length < 4) {
      setPublishError('Choose at least 4 players in Games › Session players.');
      return;
    }
    if (kotcActive) {
      clearCurrentDraft(true);
    }
    const sessionForGeneration = activeSession ?? queueTargetSession;
    if (!sessionForGeneration) {
      void loadSessions();
      setSessionPromptFor('matchup');
      setSessionPromptName('');
      setSessionPromptShowSessions(false);
      return;
    }
    setSessionPromptFor(null);
    setSessionPromptShowSessions(false);
    setQueueSessionId(sessionForGeneration.id);
    runGenerate(sessionForGeneration);
  };

  // ── KOTC: start new game ──────────────────────────────────────────────────
  const runKotcStart = async (session: typeof activeSession) => {
    setPublishError(null);
    let lastSitOutIds: number[];
    try {
      lastSitOutIds = await resolveLastSitOutIds(session?.id ?? null);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err));
      return;
    }
    const courts = parseInt(kotcCourtCount, 10);
    const pool = availablePlayers;
    const generated = generateKotcFirstRound(pool, courts, avoidRepeatSitOuts(sitOutCounts, lastSitOutIds));
    startKotc(courts, availablePlayers.length);
    setMatchupMode('kotc');
    setResult(generated);
    resetRound();
    setGeneratedCourts(generated.courts, generated.sittingOut.map((p) => p.id));
  };

  const handleKotcStart = () => {
    if (isAdminAllClubs) {
      setPublishError('Choose a specific club before generating games.');
      return;
    }
    if (availablePlayers.length < 4) {
      setPublishError('Choose at least 4 players in Games › Session players.');
      return;
    }
    const courtCountError = validateKotcCourtCount(kotcCourtCount, availablePlayers.length, Math.floor(availablePlayers.length / 4));
    if (courtCountError) {
      return;
    }
    const courts = parseInt(kotcCourtCount, 10);
    if (!activeSession) {
      void loadSessions();
      setSessionPromptFor('kotc');
      setSessionPromptName('');
      setSessionPromptShowSessions(false);
      return;
    }
    runKotcStart(activeSession);
  };

  // ── Inline session prompt handlers ────────────────────────────────────────
  const handleSessionPromptSkip = () => {
    const flow = sessionPromptFor;
    setSessionPromptFor(null);
    setSessionPromptShowSessions(false);
    if (flow === 'kotc') runKotcStart(null);
    else if (flow === 'matchup') runGenerate(null);
  };

  const handleSessionPromptSelect = (session: typeof sessions[number]) => {
    const flow = sessionPromptFor;
    setSessionPromptFor(null);
    setSessionPromptName('');
    setSessionPromptShowSessions(false);
    setQueueSessionId(session.id);
    if (flow === 'kotc') runKotcStart(session);
    else if (flow === 'matchup') runGenerate(session);
  };

  const handleSessionPromptCreate = async () => {
    const name = sessionPromptName.trim();
    const flow = sessionPromptFor;
    setSessionPromptFor(null);
    setSessionPromptName('');
    setSessionPromptShowSessions(false);
    let session: typeof activeSession = null;
    if (name) {
      const newId = await createSession(name);
      if (newId != null) {
        await activateSession(newId);
        session = {
          id: newId,
          name,
          notes: '',
          isActive: 1,
          ownerUserId: authUser?.id ?? null,
          ownerUsername: authUser?.username ?? null,
          clubId: null,
          scheduledAt: null,
          opensportsUrl: null,
          opensportsTitle: null,
          opensportsStart: null,
          opensportsAttendeeCount: null,
          opensportsWaitlistCount: null,
          opensportsLastSyncAt: null,
          opensportsSnapshotJson: null,
          duprMinimum: null,
          createdAt: new Date().toISOString(),
        };
      }
    }
    if (flow === 'kotc') runKotcStart(session);
    else if (flow === 'matchup') runGenerate(session);
  };

  // ── KOTC: continue round ──────────────────────────────────────────────────
  const handleKotcContinue = async () => {
    if (!kotcAllRecorded || !kotcNumCourts) return;
    const pool = availablePlayers;
    if (pool.length < 4) {
      Alert.alert('Not enough players', 'At least 4 available players are needed to continue.');
      return;
    }
    let freqMap = new Map<string, number>();
    if (activeSession) {
      try { freqMap = buildFreqMap(await getSessionOpponentFrequencies(activeSession.id)); } catch { /* ignore */ }
    }
    let lastSitOutIds: number[];
    try {
      lastSitOutIds = await resolveLastSitOutIds(activeSession?.id ?? null);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err));
      return;
    }
    const generated = generateKotcNextRound(pool, kotcNumCourts, kotcResults!, avoidRepeatSitOuts(sitOutCounts, lastSitOutIds), freqMap);
    // Update stored court count in case players joined/left since the last round
    startKotc(generated.effectiveCourts, pool.length);
    setMatchupMode('kotc');
    setResult(generated);
    resetRound();
    setGeneratedCourts(generated.courts, generated.sittingOut.map((p) => p.id));
  };

  // ── KOTC: end game ────────────────────────────────────────────────────────
  const [confirmEndKotc, setConfirmEndKotc] = useState(false);
  const handleKotcEnd = () => {
    if (confirmEndKotc) {
      endKotc();
      setResult(null);
      setConfirmEndKotc(false);
    } else {
      setConfirmEndKotc(true);
    }
  };

  // ── Edit mode ─────────────────────────────────────────────────────────────
  const handleEnterEdit = () => {
    if (!result) return;
    if (resultMode === 'intercourt') {
      const groupedCourts = groupIntercourtCourts(result.courts);
      setEditCourts(groupedCourts.map((group) => {
        const allPlayers = getIntercourtGroupPlayers(group.matchups);
        return {
          courtNumber: group.courtNumber,
          team1: [allPlayers[0] ?? null, allPlayers[1] ?? null] as EditTeam,
          team2: [allPlayers[2] ?? null, allPlayers[3] ?? null] as EditTeam,
          additionalPlayers: allPlayers.length > 4 ? allPlayers.slice(4).map((p) => p ?? null) : undefined,
        };
      }));
      setEditSittingOut([...result.sittingOut]);
      setOpenPickerSlot(null);
      setEditMode(true);
      return;
    }
    setEditCourts(result.courts.map((c) => ({
      courtNumber: c.courtNumber,
      team1: [c.team1[0], c.team1[1]] as EditTeam,
      team2: [c.team2[0], c.team2[1]] as EditTeam,
    })));
    setEditSittingOut([...result.sittingOut]);
    setOpenPickerSlot(null);
    setEditMode(true);
  };

  const handleCancelEdit = () => {
    setEditMode(false);
    setOpenPickerSlot(null);
  };

  const handleDoneEdit = async () => {
    let freqMap = new Map<string, number>();
    if (resultMode === 'intercourt' && activeSession) {
      try { freqMap = buildFreqMap(await getSessionOpponentFrequencies(activeSession.id)); } catch { /* ignore */ }
    }
    const newCourts: Court[] = resultMode === 'intercourt'
      ? editCourts.flatMap((ec) => {
        const group = [...(ec.team1 as (Player | null)[]), ...(ec.team2 as (Player | null)[]), ...(ec.additionalPlayers ?? [])]
          .filter((p): p is Player => p !== null);
        return buildIntercourtSchedule(group, freqMap).map(({ team1, team2, matchupNumber }) => ({
          courtNumber: ec.courtNumber, matchupNumber, team1, team2,
        }));
      })
      : editCourts.map((ec) => ({
        courtNumber: ec.courtNumber,
        team1: ec.team1 as Team,
        team2: ec.team2 as Team,
      }));
    setResult({ courts: newCourts, sittingOut: editSittingOut });
    setGeneratedCourts(newCourts, editSittingOut.map((p) => p.id), currentDraftConfig);
    setEditMode(false);
    setOpenPickerSlot(null);
  };

  const handleBenchPlayer = (courtIdx: number, team: 'team1' | 'team2', slotIdx: 0 | 1) => {
    const player = editCourts[courtIdx][team][slotIdx];
    if (!player) return;
    setEditCourts((prev) => prev.map((ec, i) => {
      if (i !== courtIdx) return ec;
      const newTeam: EditTeam = [...ec[team]] as EditTeam;
      newTeam[slotIdx] = null;
      return { ...ec, [team]: newTeam };
    }));
    setEditSittingOut((prev) => [...prev, player]);
    setOpenPickerSlot(null);
  };

  const handleOpenPicker = (courtIdx: number, team: 'team1' | 'team2', slotIdx: 0 | 1) => {
    setOpenPickerSlot((prev) =>
      prev?.courtIdx === courtIdx && prev.team === team && prev.slotIdx === slotIdx
        ? null
        : { courtIdx, team, slotIdx },
    );
  };

  const handlePlacePlayer = (player: Player) => {
    if (!openPickerSlot) return;
    const { courtIdx, team, slotIdx } = openPickerSlot;
    setEditCourts((prev) => prev.map((ec, i) => {
      if (i !== courtIdx) return ec;
      const newTeam: EditTeam = [...ec[team]] as EditTeam;
      newTeam[slotIdx] = player;
      return { ...ec, [team]: newTeam };
    }));
    setEditSittingOut((prev) => prev.filter((p) => p.id !== player.id));
    setOpenPickerSlot(null);
  };

  const editHasEmptySlot = editCourts.some(
    (ec) => ec.team1.includes(null) || ec.team2.includes(null),
  );

  const numCourts = result ? countPhysicalCourts(result.courts) : 0;
  const matchupCount = result ? result.courts.length : 0;
  const playingCount = result ? countUniquePlayers(result.courts) : 0;
  const canEditGeneratedDraft = Boolean(result && !isViewer && !editMode && !isGeneratedResultStale);
  const canPublishLiveRound = Boolean(result && activeSession && !editMode && !isViewer && !isGeneratedResultStale);
  const canQueueRound = Boolean(result && queueTargetSession && !editMode && !isViewer && !isGeneratedResultStale);

  const buildRoundPayload = (autoGenerateNext: boolean) => {
    if (!result) return null;
    const activePlayerIds = Array.from(new Set([
      ...result.courts.flatMap((court) => [...court.team1, ...court.team2].map((player) => player.id)),
      ...result.sittingOut.map((player) => player.id),
    ]));
    return {
      courts: result.courts.map((court) => ({
        courtNumber: court.courtNumber,
        ...(court.matchupNumber !== undefined ? { matchupNumber: court.matchupNumber } : {}),
        team1: [court.team1[0].id, court.team1[1].id] as [number, number],
        team2: [court.team2[0].id, court.team2[1].id] as [number, number],
      })),
      sittingOutIds: result.sittingOut.map((player) => player.id),
      gameType: resultMode,
      isRanked: matchupIsRanked,
      autoGenerateNext,
      generationSettings: {
        activePlayerIds,
        sitOutCounts: Object.fromEntries(Object.entries(sitOutCounts).map(([id, count]) => [String(id), count])),
        courtCount: numCourts,
        ...(resultMode === 'development' ? {
          developmentSkillGap: Math.max(0, parseFloat(developmentSkillGap) || 3),
          developmentBalanceMode,
        } : {}),
        ...(resultMode === 'rating' ? { ratingSitOutMode } : {}),
        ...(resultMode === 'variety' ? { fixedPairIds: validLockedPairs } : {}),
        ...(resultMode === 'intercourt' ? {
          intercourtGroupingMode,
          intercourtGroupSize,
        } : {}),
      },
    };
  };

  const handlePublishLiveRound = async () => {
    if (!result || !activeSession) {
      setPublishError('Create and activate a session before publishing a live round.');
      return;
    }
    if (isGeneratedResultStale) {
      setPublishError('Regenerate matchups before publishing. The current draft no longer matches your latest settings or availability.');
      return;
    }
    if (resultMode === 'kotc') {
      setPublishError('Live score entry does not support King of the Court rounds.');
      return;
    }
    setPublishing(true);
    setPublishError(null);
    try {
      const payload = buildRoundPayload(resultMode === 'skill' || resultMode === 'variety' || resultMode === 'development' || resultMode === 'rating' || resultMode === 'intercourt');
      if (!payload) throw new Error('No round is ready to publish.');
      await publishRound(activeSession.id, payload);
      clearRecordedSitOuts();
      if (tourStep === 8) {
        advanceTour();
      }
      navigation.navigate('Live', { showPublishToast: true });
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Could not publish live round.');
    } finally {
      setPublishing(false);
    }
  };

  const handleQueueRound = async () => {
    if (!result || !queueTargetSession) {
      setPublishError('Create or select a session before adding queued rounds.');
      return;
    }
    if (isGeneratedResultStale) {
      setPublishError('Regenerate matchups before queueing. The current draft no longer matches your latest settings or availability.');
      return;
    }
    if (resultMode === 'kotc') {
      setPublishError('Live score entry does not support King of the Court rounds.');
      return;
    }
    setQueueing(true);
    setPublishError(null);
    setQueueNotice(null);
    try {
      const payload = buildRoundPayload(false);
      if (!payload) throw new Error('No round is ready to queue.');
      await queueRound(queueTargetSession.id, payload);
      clearRecordedSitOuts();
      setGeneratedCourts(null);
      setQueueNotice('Round added to this session queue. Generate the next matchup when ready.');
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Could not queue this round.');
    } finally {
      setQueueing(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, themed.container]}>
      <View style={styles.topRow}>
        <Text style={[styles.availableHint, themed.primaryText]}>
          {availablePlayers.length} player{availablePlayers.length !== 1 ? 's' : ''} available
        </Text>
        {Object.keys(sitOutCounts).length > 0 && (
          <TouchableOpacity onPress={resetSitOutCounts}>
            <Text style={[styles.resetText, themed.mutedText]}>Reset sit-out rotation</Text>
          </TouchableOpacity>
        )}
      </View>

      {activeSession && (
        <View style={[styles.ownerBanner, themed.selectedCard]}>
          <Text style={[styles.ownerBannerTitle, themed.primaryText]}>
            {'\u2713 '}Session: {activeSession.name}
          </Text>
          <Text style={[styles.ownerBannerSub, themed.primaryText]}>
            {activeSession.ownerUsername
              ? `Active for you - created by ${activeSession.ownerUsername}`
              : 'Active for your workflow'}
          </Text>
        </View>
      )}

      <ClubChooser purpose="generate games" />

      {/* Mode selector — hidden for viewer */}
      {queueNotice && (
        <View style={[styles.queueNoticeBanner, themed.selectedCard]}>
          <Text style={[styles.queueNoticeText, themed.primaryText]}>{queueNotice}</Text>
        </View>
      )}

      {!isViewer && (
        <TourHighlight step={5}>
          <View style={[styles.modeRow, themed.segmentedControl]}>
            {(['skill', 'variety', 'development', 'rating', 'intercourt', 'kotc'] as MatchupMode[]).map((m) => {
              const help = matchupModeHint(m);
              return (
                <TouchableOpacity
                  key={m}
                  style={[styles.modeButton, themed.segmentButton, mode === m && styles.modeButtonActive, mode === m && themed.segmentButtonActive]}
                  onPress={() => handleSelectMode(m)}
                >
                  <View style={styles.modeButtonContent}>
                    <Text style={[styles.modeButtonText, themed.segmentButtonText, mode === m && styles.modeButtonTextActive]}>
                      {m === 'skill' ? 'Skill' : m === 'variety' ? 'Variety' : m === 'development' ? 'Dev Mix' : m === 'rating' ? 'Rating' : m === 'intercourt' ? 'Intercourt' : 'King'}
                    </Text>
                    <HintIcon title={help.title} body={help.body} tip={help.tip} />
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </TourHighlight>
      )}

      {/* Ranked / Unranked toggle — hidden for viewer and KOTC mode */}
      {!isViewer && mode === 'variety' && (
        livePairsUnavailable ? <View style={styles.intercourtOptionWrap}>
          <Text style={themed.mutedText}>{livePairsState?.error ?? 'Loading saved locked pairs…'}</Text>
          {!!livePairsState?.error && <TouchableOpacity accessibilityRole="button" onPress={() => void loadLivePairs()}><Text style={themed.primaryText}>Retry loading locked pairs</Text></TouchableOpacity>}
        </View> : livePairsRound ? <View>
          {!!livePairsState?.error && <Text accessibilityRole="alert" style={themed.dangerText}>Could not refresh saved pairs. Your edits are retained; check your connection and retry.</Text>}
          <LiveLockedPairsEditor key={livePairsRound.sessionId} round={livePairsRound} onSaved={loadLivePairs} />
        </View> :
        <View style={styles.intercourtOptionWrap}>
          <Text style={[styles.intercourtOptionLabel, themed.mutedText]}>Locked partner pairs</Text>
          <View style={styles.controlLabelRow}>
            <Text style={[styles.controlLabel, themed.textStrong]}>Tournament practice pairs</Text>
            <HintIcon
              title="Locked pairs"
              body="Keeps selected partners together in Max Variety rounds. Everyone else is still mixed with a preference for fresh opponents."
            />
          </View>
          <Text style={[styles.optionHelpText, themed.mutedText]}>
            Add any pairs that should stay together. Locked pairs are kept as teams while other players are grouped and paired for variety.
          </Text>
          {lockedPairDrafts.length > 0 && (
            <View style={styles.lockedPairList}>
              {lockedPairDrafts.map((pair, pairIndex) => {
                const player1 = players.find((player) => player.id === pair.player1Id);
                const player2 = players.find((player) => player.id === pair.player2Id);
                return (
                  <View key={pair.id} style={[styles.lockedPairRow, themed.cardAlt]}>
                    <View style={styles.lockedPairHeader}>
                      <Text style={[styles.lockedPairTitle, themed.primaryText]}>Pair {pairIndex + 1}</Text>
                      <TouchableOpacity onPress={() => removeLockedPairDraft(pair.id)}>
                        <Text style={[styles.lockedPairRemove, themed.dangerText]}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.lockedPairSlots}>
                      {([1, 2] as const).map((slot) => {
                        const selected = slot === 1 ? player1 : player2;
                        const open = openLockedPairSlot?.pairId === pair.id && openLockedPairSlot.slot === slot;
                        return (
                          <View key={slot} style={styles.lockedPairSlotWrap}>
                            <TouchableOpacity
                              onPress={() => setOpenLockedPairSlot(open ? null : { pairId: pair.id, slot })}
                              style={[styles.lockedPairSlotButton, themed.secondaryButton]}
                            >
                              <Text style={[styles.lockedPairSlotText, selected ? themed.bodyText : themed.mutedText]}>
                                {selected ? `${selected.name} (${selected.rating.toFixed(1)})` : `Select player ${slot}`}
                              </Text>
                            </TouchableOpacity>
                            {open && (
                              <View style={[styles.benchPicker, themed.warningBox]}>
                                <Text style={[styles.benchPickerTitle, themed.warningText]}>Available players</Text>
                                {getLockedPairCandidates(pair.id, slot).map((candidate) => (
                                  <TouchableOpacity
                                    key={candidate.id}
                                    onPress={() => setLockedPairPlayer(pair.id, slot, candidate.id)}
                                    style={[styles.benchPickRow, themed.benchPickRow]}
                                  >
                                    <Text style={[styles.benchPickName, themed.bodyText]}>
                                      {candidate.name}{' '}
                                      <Text style={[styles.ratingBadge, themed.mutedText]}>({candidate.rating.toFixed(1)})</Text>
                                    </Text>
                                    <Text style={styles.benchPickSelect}>Select</Text>
                                  </TouchableOpacity>
                                ))}
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
          {validLockedPairs.length > 0 && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              Locked: {validLockedPairs.map(lockedPairLabel).join(', ')}
            </Text>
          )}
          <TouchableOpacity
            onPress={addLockedPairDraft}
            style={[styles.lockedPairAddButton, themed.secondaryButton]}
          >
            <Text style={[styles.lockedPairAddText, themed.primaryText]}>+ Add locked pair</Text>
          </TouchableOpacity>
        </View>
      )}

      {!isViewer && mode === 'development' && (
        <View style={styles.intercourtOptionWrap}>
          <Text style={[styles.intercourtOptionLabel, themed.mutedText]}>Development Mix</Text>
          <View style={styles.controlLabelRow}>
            <Text style={[styles.controlLabel, themed.textStrong]}>Maximum court skill gap</Text>
            <HintIcon
              title="Skill gap"
              body="Sets the widest rating spread allowed inside a development court. Lower values keep everyone closer in level."
            />
          </View>
          <Text style={[styles.optionHelpText, themed.mutedText]}>
            The algorithm keeps all four players on a court within this rating spread where possible. Example: 3 keeps a rating 4 player on courts with players around rating 7 or below.
          </Text>
          <TextInput
            style={[styles.countInput, themed.input, { marginTop: 8 }]}
            value={developmentSkillGap}
            onChangeText={setDevelopmentSkillGap}
            keyboardType="decimal-pad"
            placeholder="e.g. 3"
            placeholderTextColor={theme.colors.mutedSubtle}
          />
          <View style={[styles.controlLabelRow, { marginTop: 10 }]}>
            <Text style={[styles.controlLabel, themed.textStrong]}>Court style</Text>
            <HintIcon
              title="Team balance"
              body="Balanced keeps team strength closer together. More random gives you looser, less even development courts."
            />
          </View>
          <View style={[styles.intercourtOptionRow, themed.accentSegmentedControl, { marginTop: 8 }]}>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, developmentBalanceMode === 'balanced' && styles.intercourtOptionButtonActive, developmentBalanceMode === 'balanced' && themed.accentSegmentButtonActive]}
              onPress={() => setDevelopmentBalanceMode('balanced')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, developmentBalanceMode === 'balanced' && styles.intercourtOptionTextActive]}>
                Balance courts
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, developmentBalanceMode === 'random' && styles.intercourtOptionButtonActive, developmentBalanceMode === 'random' && themed.accentSegmentButtonActive]}
              onPress={() => setDevelopmentBalanceMode('random')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, developmentBalanceMode === 'random' && styles.intercourtOptionTextActive]}>
                More random
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!isViewer && mode === 'rating' && (
        <View style={styles.intercourtOptionWrap}>
          <Text style={[styles.intercourtOptionLabel, themed.mutedText]}>Rating Order Live Rounds</Text>
          <Text style={[styles.controlLabel, themed.textStrong]}>Next-round sit-outs</Text>
          <Text style={[styles.optionHelpText, themed.mutedText]}>
            Auto randomises fairly across the lowest sit-out counts. Manual lets the coordinator choose on the Live screen after each round.
          </Text>
          <View style={[styles.intercourtOptionRow, themed.accentSegmentedControl, { marginTop: 8 }]}>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, ratingSitOutMode === 'auto' && styles.intercourtOptionButtonActive, ratingSitOutMode === 'auto' && themed.accentSegmentButtonActive]}
              onPress={() => setRatingSitOutMode('auto')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, ratingSitOutMode === 'auto' && styles.intercourtOptionTextActive]}>
                Auto sit-outs
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, ratingSitOutMode === 'manual' && styles.intercourtOptionButtonActive, ratingSitOutMode === 'manual' && themed.accentSegmentButtonActive]}
              onPress={() => setRatingSitOutMode('manual')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, ratingSitOutMode === 'manual' && styles.intercourtOptionTextActive]}>
                Manual sit-outs
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!isViewer && mode === 'intercourt' && (
        <View style={styles.intercourtOptionWrap}>
          <Text style={[styles.intercourtOptionLabel, themed.mutedText]}>Intercourt grouping</Text>
          <Text style={[styles.controlLabel, themed.textStrong]}>Players per court</Text>
          <View style={[styles.intercourtOptionRow, themed.accentSegmentedControl, { marginBottom: 8 }]}>
            {([4, 5, 6] as const).map((size) => (
              <TouchableOpacity
                key={size}
                onPress={() => setIntercourtGroupSize(size)}
                style={[styles.intercourtOptionButton, themed.segmentButton, intercourtGroupSize === size && styles.intercourtOptionButtonActive, intercourtGroupSize === size && themed.accentSegmentButtonActive]}
              >
                <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, intercourtGroupSize === size && styles.intercourtOptionTextActive]}>{size}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={[styles.intercourtOptionRow, themed.accentSegmentedControl]}>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, intercourtGroupingMode === 'random' && styles.intercourtOptionButtonActive, intercourtGroupingMode === 'random' && themed.accentSegmentButtonActive]}
              onPress={() => setIntercourtGroupingMode('random')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, intercourtGroupingMode === 'random' && styles.intercourtOptionTextActive]}>
                Random
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.intercourtOptionButton, themed.segmentButton, intercourtGroupingMode === 'skilled' && styles.intercourtOptionButtonActive, intercourtGroupingMode === 'skilled' && themed.accentSegmentButtonActive]}
              onPress={() => setIntercourtGroupingMode('skilled')}
            >
              <Text style={[styles.intercourtOptionText, themed.accentSegmentButtonText, intercourtGroupingMode === 'skilled' && styles.intercourtOptionTextActive]}>
                Skilled
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!isViewer && mode !== 'kotc' && (
        <View style={[styles.rankedRow, themed.neutralSegmentedControl]}>
          <TouchableOpacity
            style={[styles.rankedButton, themed.segmentButton, matchupIsRanked && styles.rankedButtonActive]}
            onPress={() => setMatchupIsRanked(true)}
          >
            <Text style={[styles.rankedButtonText, themed.bodyText, matchupIsRanked && styles.rankedButtonTextActive]}>Ranked</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.rankedButton, themed.segmentButton, !matchupIsRanked && styles.unrankedButtonActive]}
            onPress={() => setMatchupIsRanked(false)}
          >
            <Text style={[styles.rankedButtonText, themed.bodyText, !matchupIsRanked && styles.unrankedButtonTextActive]}>Unranked</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Mode hints + controls — hidden for viewer */}
      {!isViewer && (
        <>
          {mode === 'variety' && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              {activeSession
                ? `Minimises repeated opponents from session "${activeSession.name}".`
                : 'No active session — start a session to track opponent history.'}
            </Text>
          )}
          {mode === 'rating' && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              Highest-rated players go to Court 1, then flow down through the courts. If there are spare players, choose who sits out before matchups are generated.
            </Text>
          )}
          {mode === 'development' && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              Builds development pairings while keeping each court within your skill-gap limit where possible.
            </Text>
          )}
          {mode === 'intercourt' && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              {intercourtGroupingMode === 'random'
                ? `Random prioritises fresh ${intercourtGroupSize}-player court groups, then builds a rotating set of 2v2 sub-matchups for each court.`
                : `Skilled still avoids repeats, but also keeps each ${intercourtGroupSize}-player court group closer in overall level before building the sub-matchups.`}
            </Text>
          )}
          {mode === 'kotc' && !kotcActive && (
            <Text style={[styles.modeHint, themed.mutedText]}>
              Winners move up a court, losers move down. Players split teams each round.
            </Text>
          )}

          {/* KOTC active banner */}
          {mode === 'kotc' && kotcActive && (
            <View style={[styles.kotcBanner, themed.warningBox]}>
              <Text style={[styles.kotcBannerTitle, themed.warningText]}>👑 King of the Court in progress</Text>
              <Text style={[styles.kotcBannerSub, themed.bodyText]}>
                {kotcResults!.filter((r) => r.courtNumber <= kotcEffectiveCourts).length}/{kotcEffectiveCourts} court{kotcEffectiveCourts !== 1 ? 's' : ''} recorded
                {kotcAllRecorded ? ' — ready for next round' : ' — record remaining courts first'}
                {kotcEffectiveCourts < (kotcNumCourts ?? 0) ? ` · court count adjusted to ${kotcEffectiveCourts} (player count changed)` : ''}
              </Text>
              <View style={styles.kotcBannerButtons}>
                <TouchableOpacity
                  style={[styles.kotcContinueBtn, !kotcAllRecorded && styles.kotcContinueBtnDisabled]}
                  onPress={handleKotcContinue}
                  disabled={!kotcAllRecorded}
                >
                  <Text style={styles.kotcContinueBtnText}>▶ Continue Round</Text>
                </TouchableOpacity>
                {confirmEndKotc ? (
                  <>
                    <TouchableOpacity style={styles.kotcEndBtnConfirm} onPress={handleKotcEnd}>
                      <Text style={styles.kotcEndBtnConfirmText}>Confirm End</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.kotcEndBtn} onPress={() => setConfirmEndKotc(false)}>
                      <Text style={styles.kotcEndBtnText}>Cancel</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity style={styles.kotcEndBtn} onPress={handleKotcEnd}>
                    <Text style={styles.kotcEndBtnText}>End Game</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

          {/* Inline session creation prompt */}
          {sessionPromptFor !== null && (
            <View style={[styles.sessionPromptBox, themed.promptBox]}>
              <Text style={[styles.sessionPromptTitle, themed.textStrong]}>No active session</Text>
              <Text style={[styles.sessionPromptSub, themed.mutedText]}>
                Create a session, select a planned session, or skip to generate without one.
              </Text>
              <TextInput
                style={[styles.sessionPromptInput, themed.input]}
                placeholder="Session name (e.g. Tuesday Night)"
                placeholderTextColor={theme.colors.mutedSubtle}
                value={sessionPromptName}
                onChangeText={setSessionPromptName}
                autoFocus
              />
              <View style={styles.sessionPromptButtons}>
                <TouchableOpacity style={[styles.sessionPromptSkip, themed.secondaryButton]} onPress={handleSessionPromptSkip}>
                  <Text style={[styles.sessionPromptSkipText, themed.mutedText]}>Skip</Text>
                </TouchableOpacity>
                {sessionPromptFor === 'matchup' && (
                  <TouchableOpacity
                    style={[styles.sessionPromptSelect, themed.secondaryButton, queueableSessions.length === 0 && styles.sessionPromptCreateDisabled]}
                    onPress={() => setSessionPromptShowSessions((value) => !value)}
                    disabled={queueableSessions.length === 0}
                  >
                    <Text style={[styles.sessionPromptSelectText, themed.bodyText]}>
                      {queueableSessions.length === 0 ? 'No Upcoming' : 'Select Session'}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.sessionPromptCreate, !sessionPromptName.trim() && styles.sessionPromptCreateDisabled]}
                  onPress={handleSessionPromptCreate}
                  disabled={!sessionPromptName.trim()}
                >
                  <Text style={styles.sessionPromptCreateText}>Create & Continue</Text>
                </TouchableOpacity>
              </View>
              {sessionPromptShowSessions && sessionPromptFor === 'matchup' && (
                <View style={styles.sessionPromptSessionList}>
                  {queueableSessions.map((session) => (
                    <TouchableOpacity
                      key={session.id}
                      testID={`session-prompt-select-${session.id}`}
                      style={[styles.sessionPromptSessionButton, themed.secondaryButton]}
                      onPress={() => handleSessionPromptSelect(session)}
                    >
                      <Text style={[styles.sessionPromptSessionName, themed.bodyText]} numberOfLines={1}>
                        {session.name}
                      </Text>
                      <Text style={[styles.sessionPromptSessionMeta, themed.mutedText]} numberOfLines={1}>
                        {session.scheduledAt ? formatServerDateTime(session.scheduledAt) : `${session.matchCount ?? 0} match${session.matchCount === 1 ? '' : 'es'}`}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* Inputs — shown for skill/variety always, KOTC only when no game active */}
          {mode === 'rating' && ratingSitOutSelectionOpen && ratingOrderPlan && ratingOrderPlan.numSitOuts > 0 && (
            <View style={[styles.ratingSitOutPanel, themed.warningBox]}>
              <Text style={[styles.ratingSitOutTitle, themed.warningText]}>
                Choose {ratingOrderPlan.numSitOuts} player{ratingOrderPlan.numSitOuts !== 1 ? 's' : ''} to sit out
              </Text>
              <Text style={[styles.ratingSitOutSub, themed.bodyText]}>
                Selected {ratingSelectedSitOutCount}/{ratingOrderPlan.numSitOuts}. Everyone else will be sorted by rating, with the highest-rated group on Court 1.
              </Text>
              <View style={styles.ratingSitOutList}>
                {[...availablePlayers].sort(sortRatingSitOutPickerPlayers).map((player) => {
                  const selected = ratingManualSitOutIds.has(player.id);
                  return (
                    <TouchableOpacity
                      key={player.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Rating order sit out ${player.name}`}
                      onPress={() => toggleRatingSitOut(player.id)}
                      style={[styles.ratingSitOutPlayer, themed.benchPickRow, selected && styles.ratingSitOutPlayerSelected, selected && themed.selectedCard]}
                    >
                      <Text style={[styles.ratingSitOutName, themed.bodyText, selected && themed.primaryText]}>
                        {player.name}
                      </Text>
                      <Text style={[styles.ratingSitOutRating, themed.mutedText]}>
                        {player.rating.toFixed(1)}  ·  {sitOutCounts[player.id] ?? 0} sit-out{(sitOutCounts[player.id] ?? 0) !== 1 ? 's' : ''}{ratingLastSitOutIds.includes(player.id) ? '  ·  Sat out last round' : ''}  ·  {selected ? 'Sitting out' : 'Playing'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity
                style={[styles.ratingSitOutGenerate, ratingSelectedSitOutCount !== ratingOrderPlan.numSitOuts && styles.sessionPromptCreateDisabled]}
                disabled={ratingSelectedSitOutCount !== ratingOrderPlan.numSitOuts}
                onPress={() => runGenerate(activeSession)}
              >
                <Text style={styles.generateButtonText}>Generate Rating Order</Text>
              </TouchableOpacity>
            </View>
          )}

          {(mode !== 'kotc' || !kotcActive) && (
            <View style={styles.generateControlGroup}>
              <View style={styles.controlLabelRow}>
                <Text style={[styles.controlLabel, themed.textStrong]}>
                  {mode === 'kotc' ? 'Courts for King of the Court' : 'Courts to generate'}
                </Text>
                <HintIcon
                  title="Court count"
                  body="Sets how many courts to fill. Leave it blank to use the full available player pool automatically."
                />
              </View>
              <Text style={[styles.optionHelpText, styles.generateHelpText, themed.mutedText]}>
                {mode === 'kotc'
                  ? describeCourtCapacity(availablePlayers.length, maxStandardCourts)
                  : `Leave blank to use as many courts as the available players can fill. ${describeCourtCapacity(availablePlayers.length, maxStandardCourts)}`}
              </Text>
              <View style={styles.inputRow}>
                <TourHighlight step={6}>
                  <TextInput
                    style={[styles.countInput, styles.courtCountInput, themed.input]}
                    placeholder="Automatic"
                    placeholderTextColor={theme.colors.mutedSubtle}
                    value={mode === 'kotc' ? kotcCourtCount : courtCount}
                    onChangeText={(value) => {
                      if (mode === 'kotc') setKotcCourtCount(value);
                      else setCourtCount(value);
                      if (tourStep === 6) {
                        const nextError = mode === 'kotc'
                          ? validateKotcCourtCount(value, availablePlayers.length, maxStandardCourts)
                          : validateStandardCourtCount(value, availablePlayers.length, maxStandardCourts);
                        if (!nextError) {
                          advanceTour();
                        }
                      }
                    }}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                </TourHighlight>
                <TourHighlight step={7}>
                  <TouchableOpacity
                    style={[styles.generateButton, generateButtonDisabled && styles.generateButtonDisabled]}
                    onPress={mode === 'kotc' ? handleKotcStart : handleGenerate}
                    disabled={generateButtonDisabled}
                  >
                    <Text style={[styles.generateButtonText, generateButtonDisabled && styles.generateButtonTextDisabled]}>
                      {mode === 'kotc'
                        ? 'Start'
                        : result
                        ? (isGeneratedResultStale ? 'Regenerate' : 'Generate Again')
                        : 'Generate'}
                    </Text>
                  </TouchableOpacity>
                </TourHighlight>
              </View>
              {activeCourtCountError ? (
                <Text style={[styles.courtCountError, themed.dangerText]}>{activeCourtCountError}</Text>
              ) : null}
            </View>
          )}
        </>
      )}

      {publishError && <Text accessibilityRole="alert" style={[styles.publishError, themed.dangerText]}>{publishError}</Text>}

      {/* Results */}
      {result && (
        <>
          {isGeneratedResultStale && (
            <View style={[styles.editBanner, themed.warningBox]}>
              <Text style={[styles.editBannerTitle, themed.warningText]}>{livePairsRound ? 'Earlier matchup draft' : 'Matchups need regeneration'}</Text>
              <Text style={[styles.editBannerSub, themed.bodyText]}>
                {livePairsRound
                  ? 'This draft uses earlier settings. Saved locked pairs already apply to the next automatic live round. Regenerate only if you want to replace this draft.'
                  : 'Settings or availability changed since these matchups were generated. Regenerate before editing or publishing.'}
              </Text>
            </View>
          )}
          <Text style={[styles.summary, themed.mutedText]}>
            {matchupModeLabel(resultMode)}
            {'  ·  '}
            {resultMode === 'intercourt'
              ? `${numCourts} court${numCourts !== 1 ? 's' : ''} × ${intercourtGroupSize} players = ${playingCount} playing, ${result.sittingOut.length} sitting out`
              : `${numCourts} court${numCourts !== 1 ? 's' : ''} · ${playingCount} playing`}
            {resultMode !== 'intercourt' && result.sittingOut.length > 0 ? ` · ${result.sittingOut.length} sitting out` : ''}
            {resultMode === 'intercourt' ? ` · ${matchupCount} matchups · ${intercourtGroupingMode === 'random' ? 'Random' : 'Skilled'}` : ''}
            {resultMode !== 'kotc' ? (matchupIsRanked ? '  ·  Ranked' : '  ·  Unranked') : ''}
          </Text>

          {canEditGeneratedDraft && (
            <TouchableOpacity onPress={handleEnterEdit} style={[styles.editMatchupBtn, themed.editMatchupBtn]}>
              <Text style={[styles.editMatchupBtnText, themed.primaryText]}>Edit Matchup</Text>
            </TouchableOpacity>
          )}

          {!isViewer && !editMode && (
            <View style={[styles.publishPanel, themed.cardAlt]}>
              <TourHighlight step={8}>
                <TouchableOpacity
                  onPress={handlePublishLiveRound}
                  disabled={!canPublishLiveRound || publishing}
                  style={[styles.publishButton, (!canPublishLiveRound || publishing) && styles.publishButtonDisabled]}
                >
                  <Text style={styles.publishButtonText}>
                    {publishing ? 'Publishing...' : 'Publish Round for Player Scores'}
                  </Text>
                </TouchableOpacity>
              </TourHighlight>
              <Text style={[styles.publishHint, themed.mutedText]}>
                Players with viewer accounts will see their court on the Live tab and can submit their own score.
              </Text>
              {queueableSessions.length > 0 && (
                <View style={styles.queueSessionPicker}>
                  <Text style={[styles.publishHint, themed.mutedText]}>Queue target</Text>
                  <View style={styles.queueSessionButtons}>
                    {queueableSessions.slice(0, 5).map((session) => {
                      const selected = queueTargetSession?.id === session.id;
                      return (
                        <TouchableOpacity
                          key={session.id}
                          onPress={() => setQueueSessionId(session.id)}
                          style={[styles.queueSessionButton, themed.secondaryButton, selected && themed.selectedCard]}
                        >
                          <Text style={[styles.queueSessionButtonText, selected ? themed.primaryText : themed.bodyText]} numberOfLines={1}>
                            {session.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
              <TouchableOpacity
                onPress={handleQueueRound}
                disabled={!canQueueRound || queueing}
                style={[styles.queueButton, (!canQueueRound || queueing) && styles.publishButtonDisabled]}
              >
                <Text style={[styles.queueButtonText, themed.primaryText]}>
                  {queueing ? 'Adding to Queue...' : 'Add Round to Session Queue'}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.publishHint, themed.mutedText]}>
                Queued rounds publish in order as soon as the session is live and the previous live round is completed.
              </Text>
            </View>
          )}

          {/* Edit mode banner + action bar */}
          {editMode && (
            <>
              <View style={[styles.editBanner, themed.warningBox]}>
                <Text style={[styles.editBannerTitle, themed.warningText]}>
                  {resultMode === 'intercourt' ? 'Editing Intercourt groups' : 'Editing matchup'}
                </Text>
                <Text style={[styles.editBannerSub, themed.bodyText]}>
                  {resultMode === 'intercourt'
                    ? `Adjust the ${intercourtGroupSize}-player court group. Done regenerates the full sub-matchup schedule for each court.`
                    : 'Tap Bench to bench a player. Tap Add Player to fill an empty slot.'}
                </Text>
              </View>
              <View style={styles.editBar}>
                <TouchableOpacity onPress={handleCancelEdit} style={[styles.editCancelBtn, themed.secondaryButton]}>
                  <Text style={[styles.editCancelBtnText, themed.bodyText]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleDoneEdit}
                  style={[styles.editDoneBtn, editHasEmptySlot && styles.editDoneBtnDisabled]}
                  disabled={editHasEmptySlot}
                >
                  <Text style={styles.editDoneBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {/* Edit mode court cards */}
          {editMode ? (
            editCourts.map((ec, cIdx) => (
              <View key={ec.courtNumber} style={[styles.courtCard, themed.card, styles.courtCardEdit]}>
                <Text style={[styles.courtLabel, themed.titleText]}>
                  {resultMode === 'intercourt' ? `Court ${ec.courtNumber} group` : `Court ${ec.courtNumber}`}
                </Text>
                {(['team1', 'team2'] as const).map((teamKey, tIdx) => (
                  <React.Fragment key={teamKey}>
                    {tIdx === 1 && resultMode !== 'intercourt' && <Text style={[styles.vs, themed.mutedSubtleText]}>VS</Text>}
                    <View style={[styles.teamCard, themed.teamCard]}>
                      <Text style={[styles.teamLabel, themed.primaryText]}>
                        {resultMode === 'intercourt'
                          ? teamKey === 'team1' ? 'Players 1-2' : 'Players 3-4'
                          : teamKey === 'team1' ? 'Team 1' : 'Team 2'}
                      </Text>
                      {ec[teamKey].map((player, slotIdx) =>
                        player ? (
                          <View key={player.id} style={[styles.editPlayerRow, themed.editPlayerRow]}>
                            <Text style={[styles.editPlayerName, themed.bodyText]}>
                              {player.name}{' '}
                              <Text style={[styles.ratingBadge, themed.mutedText]}>({player.rating.toFixed(1)})</Text>
                            </Text>
                            <TouchableOpacity
                              onPress={() => handleBenchPlayer(cIdx, teamKey, slotIdx as 0 | 1)}
                              style={styles.benchBtn}
                            >
                              <Text style={styles.benchBtnText}>→ Bench</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <View key={`empty-${slotIdx}`}>
                            <TouchableOpacity
                              onPress={() => handleOpenPicker(cIdx, teamKey, slotIdx as 0 | 1)}
                              style={[styles.emptySlot, themed.emptySlot]}
                            >
                              <Text style={[styles.emptySlotText, themed.mutedSubtleText]}>Empty slot</Text>
                              <Text style={styles.addPlayerBtnText}>+ Add Player</Text>
                            </TouchableOpacity>
                            {openPickerSlot?.courtIdx === cIdx &&
                              openPickerSlot.team === teamKey &&
                              openPickerSlot.slotIdx === slotIdx && (
                                <View style={[styles.benchPicker, themed.warningBox]}>
                                  <Text style={[styles.benchPickerTitle, themed.warningText]}>Bench players</Text>
                                  {editSittingOut.map((bp) => (
                                    <TouchableOpacity
                                      key={bp.id}
                                      onPress={() => handlePlacePlayer(bp)}
                                      style={[styles.benchPickRow, themed.benchPickRow]}
                                    >
                                      <Text style={[styles.benchPickName, themed.bodyText]}>
                                        {bp.name}{' '}
                                        <Text style={[styles.ratingBadge, themed.mutedText]}>({bp.rating.toFixed(1)})</Text>
                                      </Text>
                                      <Text style={styles.benchPickSelect}>Place here →</Text>
                                    </TouchableOpacity>
                                  ))}
                                </View>
                              )}
                          </View>
                        ),
                      )}
                    </View>
                  </React.Fragment>
                ))}
              </View>
            ))
          ) : resultMode === 'intercourt' ? (
            groupIntercourtCourts(result.courts).map((group) => (
              <View key={group.courtNumber} style={[styles.intercourtCourtGroup, themed.card]}>
                <Text style={[styles.intercourtCourtTitle, themed.titleText]}>Court {group.courtNumber}</Text>
                {group.matchups.map((court, matchupIdx) => (
                  <View
                    key={courtResultKey(court)}
                    style={[
                      styles.intercourtMatchupCard,
                      matchupIdx > 0 && styles.intercourtMatchupDivider,
                      matchupIdx > 0 && themed.divider,
                    ]}
                  >
                    <Text style={[styles.intercourtMatchupLabel, themed.primaryText]}>Matchup {court.matchupNumber}</Text>
                    <TeamCard label="Team 1" team={court.team1} />
                    <Text style={[styles.vs, themed.mutedSubtleText]}>VS</Text>
                    <TeamCard label="Team 2" team={court.team2} />
                  </View>
                ))}
              </View>
            ))
          ) : (
            result.courts.map((court) => (
              <View key={courtResultKey(court)} style={[styles.courtCard, themed.card]}>
                <Text style={[styles.courtLabel, themed.titleText]}>{courtDisplayLabel(court)}</Text>
                <TeamCard label="Team 1" team={court.team1} />
                <Text style={[styles.vs, themed.mutedSubtleText]}>VS</Text>
                <TeamCard label="Team 2" team={court.team2} />
              </View>
            ))
          )}

          {/* Sitting out / bench card */}
          {editMode ? (
            <View style={[styles.sittingOutCard, themed.cardAlt, styles.sittingOutCardEdit]}>
              <Text style={[styles.sittingOutLabel, themed.mutedText]}>Bench</Text>
              {editSittingOut.length === 0 ? (
                <Text style={[styles.sittingOutPlayer, themed.bodyText]}>No players on bench</Text>
              ) : (
                editSittingOut.map((p) => (
                  <Text key={p.id} style={[styles.sittingOutPlayer, themed.bodyText]}>
                    {p.name} <Text style={[styles.ratingBadge, themed.mutedText]}>({p.rating.toFixed(1)})</Text>
                  </Text>
                ))
              )}
            </View>
          ) : (
            result.sittingOut.length > 0 && (
              <View style={[styles.sittingOutCard, themed.cardAlt]}>
                <Text style={[styles.sittingOutLabel, themed.mutedText]}>Sitting Out</Text>
                {result.sittingOut.map((p) => (
                  <Text key={p.id} style={[styles.sittingOutPlayer, themed.bodyText]}>
                    {p.name} <Text style={[styles.ratingBadge, themed.mutedText]}>({p.rating.toFixed(1)})</Text>
                  </Text>
                ))}
              </View>
            )
          )}

        </>
      )}

      {!result && (
        <Text style={[styles.hint, themed.mutedText]}>
          {mode === 'skill'
            ? 'Snakes players across courts by rating, then balances the two teams inside each court as evenly as possible.\n\nLeave Courts blank to fill all courts, or enter a lower number to force more players to sit out.'
            : mode === 'variety'
            ? 'Prioritises matchups where players haven\'t faced each other recently. Add locked partner pairs when tournament teams need to stay together.\n\nLeave Courts blank to fill all courts, or enter a lower number to force more players to sit out.'
            : mode === 'rating'
            ? 'Orders players by rating from Court 1 downward.\n\nIf there are spare players after the court count is applied, Generate will ask you to choose who sits out.'
            : mode === 'development'
            ? 'Pairs stronger and newer players together where possible.\n\nSet the maximum skill spread allowed on each court, then choose whether courts should stay balanced or more random.'
            : mode === 'intercourt'
            ? 'Builds fixed 4, 5, or 6-player court groups, then creates a rotating sequence of 2v2 sub-matchups for each court.\n\nChoose Random for maximum variety, or Skilled to keep each court group closer in level. Enter 0-0 on Record to skip a matchup.'
            : 'Enter the number of courts and tap Start.\n\nWinners move up a court each round, losers move down.'}
        </Text>
      )}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// TeamCard
// ---------------------------------------------------------------------------

function TeamCard({ label, team }: { label: string; team: Team }) {
  const { theme } = useTheme();
  const themed = matchupThemeStyles(theme.colors);
  const avg = ((team[0].rating + team[1].rating) / 2).toFixed(1);
  return (
    <View style={[styles.teamCard, themed.teamCard]}>
      <Text style={[styles.teamLabel, themed.primaryText]}>{label}</Text>
      {team.map((p) => (
        <Text key={p.id} style={[styles.playerRow, themed.bodyText]}>
          {p.name} <Text style={[styles.ratingBadge, themed.mutedText]}>({p.rating.toFixed(1)})</Text>
        </Text>
      ))}
      <Text style={[styles.avgText, themed.mutedText]}>Avg rating: {avg}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 20, backgroundColor: '#fff' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  availableHint: { color: '#2e7d32', fontWeight: '600', fontSize: 13 },
  resetText: { fontSize: 12, color: '#888', textDecorationLine: 'underline' },

  modeRow: { flexDirection: 'row', borderWidth: 1, borderColor: '#2e7d32', borderRadius: 8, overflow: 'hidden', marginBottom: 8, gap: 2, backgroundColor: '#2e7d32' },
  modeButton: { flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: '#fff' },
  modeButtonContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  modeButtonActive: { backgroundColor: '#2e7d32' },
  modeButtonText: { fontSize: 13, fontWeight: '600', color: '#2e7d32' },
  modeButtonTextActive: { color: '#fff' },
  modeHint: { fontSize: 12, color: '#777', textAlign: 'center', marginBottom: 10, fontStyle: 'italic' },
  intercourtOptionWrap: { marginBottom: 10 },
  intercourtOptionLabel: { fontSize: 12, fontWeight: '700', color: '#666', marginBottom: 4, textAlign: 'center' },
  controlLabel: { fontSize: 13, fontWeight: '800', color: '#1b1b1b', marginBottom: 3 },
  controlLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  optionHelpText: { fontSize: 12, lineHeight: 17, color: '#777', textAlign: 'center' },
  generateHelpText: { textAlign: 'left', marginBottom: 8 },
  intercourtOptionRow: { flexDirection: 'row', borderWidth: 1, borderColor: '#00897b', borderRadius: 8, overflow: 'hidden' },
  intercourtOptionButton: { flex: 1, paddingVertical: 8, alignItems: 'center', backgroundColor: '#fff' },
  intercourtOptionButtonActive: { backgroundColor: '#00897b' },
  intercourtOptionText: { fontSize: 13, fontWeight: '700', color: '#00897b' },
  intercourtOptionTextActive: { color: '#fff' },
  lockedPairList: { gap: 8, marginTop: 10 },
  lockedPairRow: { borderWidth: 1, borderColor: '#e0e0e0', borderRadius: 8, padding: 10, gap: 8 },
  lockedPairHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  lockedPairTitle: { fontSize: 13, fontWeight: '800', color: '#2e7d32' },
  lockedPairRemove: { fontSize: 12, fontWeight: '800', color: '#c62828' },
  lockedPairSlots: { gap: 8 },
  lockedPairSlotWrap: { gap: 4 },
  lockedPairSlotButton: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, paddingVertical: 9, paddingHorizontal: 10 },
  lockedPairSlotText: { fontSize: 13, fontWeight: '700', color: '#555' },
  lockedPairAddButton: { marginTop: 10, borderWidth: 1, borderColor: '#2e7d32', borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  lockedPairAddText: { fontSize: 13, fontWeight: '800', color: '#2e7d32' },

  rankedRow: { flexDirection: 'row', borderWidth: 1, borderColor: '#888', borderRadius: 8, overflow: 'hidden', marginBottom: 10 },
  rankedButton: { flex: 1, paddingVertical: 8, alignItems: 'center', backgroundColor: '#fff' },
  rankedButtonActive: { backgroundColor: '#1565c0' },
  unrankedButtonActive: { backgroundColor: '#f57f17' },
  rankedButtonText: { fontSize: 13, fontWeight: '600', color: '#555' },
  rankedButtonTextActive: { color: '#fff' },
  unrankedButtonTextActive: { color: '#fff' },

  kotcBanner: {
    borderWidth: 1,
    borderColor: '#f9a825',
    borderRadius: 10,
    backgroundColor: '#fffde7',
    padding: 14,
    marginBottom: 14,
  },
  kotcBannerTitle: { fontSize: 15, fontWeight: '800', color: '#f57f17', marginBottom: 4 },
  kotcBannerSub: { fontSize: 12, color: '#795548', marginBottom: 12 },
  kotcBannerButtons: { flexDirection: 'row', gap: 10 },
  kotcContinueBtn: {
    flex: 1, backgroundColor: '#2e7d32', borderRadius: 8,
    paddingVertical: 10, alignItems: 'center',
  },
  kotcContinueBtnDisabled: { backgroundColor: '#a5d6a7' },
  kotcContinueBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  kotcEndBtn: {
    borderWidth: 1, borderColor: '#c62828', borderRadius: 8,
    paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center',
  },
  kotcEndBtnConfirm: {
    backgroundColor: '#c62828', borderRadius: 8,
    paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center',
  },
  kotcEndBtnText: { color: '#c62828', fontWeight: '700', fontSize: 14 },
  kotcEndBtnConfirmText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  generateControlGroup: { marginBottom: 20 },
  inputRow: { flexDirection: 'row', gap: 10 },
  countInput: { flex: 1, borderWidth: 1, borderColor: '#ccc', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  courtCountInput: { flex: 1 },
  generateButton: { backgroundColor: '#2e7d32', borderRadius: 8, paddingHorizontal: 20, justifyContent: 'center' },
  generateButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  generateButtonDisabled: { backgroundColor: '#9eb7a0' },
  generateButtonTextDisabled: { color: '#f6faf6' },
  courtCountError: { marginTop: 8, fontSize: 12, fontWeight: '700' },

  summary: { textAlign: 'center', color: '#555', marginBottom: 16, fontSize: 13 },
  courtCard: { borderWidth: 1, borderColor: '#ddd', borderRadius: 12, padding: 16, marginBottom: 20, backgroundColor: '#fff', gap: 10, alignItems: 'center' },
  courtLabel: { fontSize: 17, fontWeight: '800', color: '#1b5e20', alignSelf: 'flex-start' },
  intercourtCourtGroup: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
    backgroundColor: '#fff',
  },
  intercourtCourtTitle: { fontSize: 18, fontWeight: '900', color: '#1b5e20', marginBottom: 4 },
  intercourtMatchupCard: { width: '100%', paddingTop: 10, paddingBottom: 12, gap: 10, alignItems: 'center' },
  intercourtMatchupDivider: { borderTopWidth: 1, borderTopColor: '#e0e0e0', marginTop: 2 },
  intercourtMatchupLabel: { fontSize: 14, fontWeight: '800', color: '#2e7d32', alignSelf: 'flex-start' },
  teamCard: { width: '100%', borderWidth: 1, borderColor: '#ddd', borderRadius: 10, padding: 12, backgroundColor: '#f9fbe7' },
  teamLabel: { fontSize: 15, fontWeight: '700', marginBottom: 6, color: '#2e7d32' },
  playerRow: { fontSize: 14, marginBottom: 3 },
  ratingBadge: { color: '#777' },
  avgText: { marginTop: 6, fontSize: 12, color: '#555' },
  vs: { fontSize: 20, fontWeight: '900', color: '#aaa' },
  sittingOutCard: { borderWidth: 1, borderColor: '#e0e0e0', borderRadius: 12, padding: 16, backgroundColor: '#fafafa' },
  sittingOutLabel: { fontSize: 15, fontWeight: '700', color: '#888', marginBottom: 8 },
  sittingOutPlayer: { fontSize: 14, color: '#666', marginBottom: 3 },
  ratingSitOutPanel: { borderWidth: 1, borderColor: '#f9a825', borderRadius: 10, backgroundColor: '#fff8e1', padding: 14, marginBottom: 14, gap: 10 },
  ratingSitOutTitle: { fontSize: 15, fontWeight: '800', color: '#f57f17' },
  ratingSitOutSub: { fontSize: 12, color: '#795548', lineHeight: 18 },
  ratingSitOutList: { borderRadius: 10, overflow: 'hidden' },
  ratingSitOutPlayer: { backgroundColor: '#fffdf5', paddingVertical: 9, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: '#fff3c0', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  ratingSitOutPlayerSelected: { backgroundColor: '#fff3c0' },
  ratingSitOutName: { fontSize: 14, color: '#1b1b1b', fontWeight: '700', flex: 1 },
  ratingSitOutRating: { fontSize: 12, color: '#795548' },
  ratingSitOutGenerate: { backgroundColor: '#2e7d32', borderRadius: 8, paddingVertical: 12, alignItems: 'center' },
  hint: { color: '#aaa', marginTop: 40, textAlign: 'center', lineHeight: 22 },
  sessionPromptBox: { backgroundColor: '#1a1a2e', borderRadius: 10, padding: 16, marginVertical: 12, borderWidth: 1, borderColor: '#333' },
  sessionPromptTitle: { fontSize: 16, fontWeight: '700', color: '#fff', marginBottom: 4 },
  sessionPromptSub: { fontSize: 13, color: '#aaa', marginBottom: 12, lineHeight: 18 },
  sessionPromptInput: { backgroundColor: '#111', color: '#fff', borderRadius: 8, borderWidth: 1, borderColor: '#444', paddingHorizontal: 12, paddingVertical: 8, fontSize: 15, marginBottom: 12 },
  sessionPromptButtons: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  sessionPromptSkip: { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: '#555', alignItems: 'center' },
  sessionPromptSkipText: { color: '#aaa', fontSize: 14, fontWeight: '600' },
  sessionPromptSelect: { flex: 1.1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: '#555', alignItems: 'center' },
  sessionPromptSelectText: { fontSize: 14, fontWeight: '700' },
  sessionPromptCreate: { flex: 2, paddingVertical: 10, borderRadius: 8, backgroundColor: '#4CAF50', alignItems: 'center' },
  sessionPromptCreateDisabled: { backgroundColor: '#2a5c2e' },
  sessionPromptCreateText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  sessionPromptSessionList: { marginTop: 12, gap: 8 },
  sessionPromptSessionButton: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9 },
  sessionPromptSessionName: { fontSize: 14, fontWeight: '700' },
  sessionPromptSessionMeta: { fontSize: 12, marginTop: 2 },

  // ── Edit mode ────────────────────────────────────────────────────────────
  editMatchupBtn: {
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2e7d32',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  editMatchupBtnText: { color: '#2e7d32', fontWeight: '600', fontSize: 13 },
  publishPanel: {
    marginBottom: 16,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  publishButton: {
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#2e7d32',
  },
  publishButtonDisabled: { opacity: 0.5 },
  publishButtonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  queueButton: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2e7d32',
    paddingVertical: 11,
    alignItems: 'center',
  },
  queueButtonText: { fontSize: 13, fontWeight: '800' },
  queueSessionPicker: { gap: 6 },
  queueSessionButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  queueSessionButton: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, maxWidth: 180 },
  queueSessionButtonText: { fontSize: 12, fontWeight: '800' },
  publishHint: { fontSize: 12, lineHeight: 18 },
  publishError: { fontSize: 12, fontWeight: '700' },

  editBanner: {
    backgroundColor: '#fff8e1',
    borderWidth: 1,
    borderColor: '#ffe082',
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
  },
  editBannerTitle: { fontSize: 13, fontWeight: '700', color: '#5c3900', marginBottom: 2 },
  editBannerSub: { fontSize: 12, color: '#7b4a00' },

  editBar: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  editCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    alignItems: 'center',
  },
  editCancelBtnText: { color: '#555', fontSize: 13, fontWeight: '600' },
  editDoneBtn: {
    flex: 1,
    backgroundColor: '#2e7d32',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  editDoneBtnDisabled: { backgroundColor: '#a5d6a7' },
  editDoneBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  courtCardEdit: { borderColor: '#ffa726' },

  editPlayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    paddingHorizontal: 6,
    marginHorizontal: -2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f0e0d0',
    marginBottom: 4,
  },
  editPlayerName: { fontSize: 14, color: '#1b1b1b', flex: 1 },
  benchBtn: {
    backgroundColor: '#ffebee',
    borderWidth: 1,
    borderColor: '#ffcdd2',
    borderRadius: 6,
    paddingVertical: 3,
    paddingHorizontal: 8,
  },
  benchBtnText: { color: '#c62828', fontSize: 12, fontWeight: '700' },

  emptySlot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginHorizontal: -2,
    marginBottom: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#ffa726',
    borderStyle: 'dashed',
    backgroundColor: '#fff8f0',
  },
  emptySlotText: { fontSize: 13, color: '#aaa', fontStyle: 'italic' },
  addPlayerBtnText: { fontSize: 12, color: '#e65100', fontWeight: '700' },

  benchPicker: {
    backgroundColor: '#fffde7',
    borderWidth: 1,
    borderColor: '#ffe082',
    borderRadius: 8,
    marginBottom: 6,
    overflow: 'hidden',
  },
  benchPickerTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7b4a00',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 4,
  },
  benchPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderTopWidth: 1,
    borderTopColor: '#fff3c0',
  },
  benchPickName: { fontSize: 14, color: '#1b1b1b', fontWeight: '600' },
  benchPickSelect: { fontSize: 12, color: '#f57f17', fontWeight: '700' },

  sittingOutCardEdit: { borderColor: '#ffa726', marginTop: 4 },

  ownerBanner: {
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  ownerBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  ownerBannerSub: {
    fontSize: 12,
    lineHeight: 18,
  },
  queueNoticeBanner: {
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  queueNoticeText: {
    fontSize: 13,
    fontWeight: '700',
  },
});

function matchupThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    teamCard: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    cardAlt: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    selectedCard: {
      backgroundColor: isV2 ? colors.accentSoft : colors.primarySoft,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    textStrong: { color: colors.textStrong },
    bodyText: { color: colors.text },
    primaryText: { color: colors.primary },
    titleText: { color: colors.primaryStrong },
    dangerText: { color: colors.danger },
    mutedText: { color: colors.muted },
    mutedSubtleText: { color: colors.mutedSubtle },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    segmentedControl: {
      borderColor: isV2 ? colors.border : colors.primary,
      backgroundColor: isV2 ? colors.surfaceAlt : colors.primary,
      ...(isV2 ? chrome.softCard : {}),
    },
    accentSegmentedControl: { borderColor: colors.accent },
    neutralSegmentedControl: { borderColor: colors.border },
    segmentButton: { backgroundColor: colors.surface },
    segmentButtonActive: { backgroundColor: isV2 ? colors.textStrong : colors.primary },
    segmentButtonText: { color: colors.primary },
    accentSegmentButtonActive: { backgroundColor: colors.accent, ...(isV2 ? chrome.button : {}) },
    accentSegmentButtonText: { color: colors.accent },
    warningBox: {
      backgroundColor: colors.warningSoft,
      borderColor: colors.warning,
      ...(isV2 ? chrome.card : {}),
    },
    warningText: { color: colors.warning },
    promptBox: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    secondaryButton: { borderColor: colors.border, ...(isV2 ? chrome.button : {}) },
    editMatchupBtn: { borderColor: isV2 ? colors.border : colors.primary, ...(isV2 ? chrome.button : {}) },
    editPlayerRow: { borderColor: colors.border, ...(isV2 ? chrome.softCard : {}) },
    emptySlot: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.warning,
    },
    benchPickRow: { borderTopColor: colors.border },
    divider: { borderTopColor: colors.border },
  });
}
