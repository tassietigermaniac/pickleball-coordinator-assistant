const express = require('express');
const { getDb } = require('../db');

const router = express.Router();

const EMPTY_STATE = {
  unavailablePlayerIds: [],
  generatedCourts: null,
  generatedSittingOutIds: null,
  generatedConfig: null,
  sitOutCounts: {},
  lastSitOutIds: null,
  sitOutsRecordedThisRound: false,
  matchupMode: null,
  matchupIsRanked: true,
  kotcResults: null,
  kotcNumCourts: null,
  kotcPlayerCount: null,
  intercourtGroupSize: null,
};

const VALID_GAME_TYPES = new Set(['skill', 'variety', 'rating', 'development', 'kotc', 'intercourt']);

function requirePlanningClub(req, res) {
  if (req.isAllClubs) {
    res.status(403).json({ error: 'Select a specific club to manage your planning state.' });
    return false;
  }
  if (!req.clubId) {
    res.status(403).json({ error: 'Your account is not assigned to a club.' });
    return false;
  }
  return true;
}

function numberArray(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isFinite(id) && id > 0);
}

function normalizeCourts(value) {
  if (!Array.isArray(value)) return null;
  const courts = [];
  for (const court of value) {
    const team1 = numberArray(court?.team1).slice(0, 2);
    const team2 = numberArray(court?.team2).slice(0, 2);
    const courtNumber = Number.parseInt(court?.courtNumber, 10);
    const matchupNumber = court?.matchupNumber === undefined || court?.matchupNumber === null
      ? undefined
      : Number.parseInt(court.matchupNumber, 10);
    if (team1.length !== 2 || team2.length !== 2 || !Number.isFinite(courtNumber) || courtNumber < 1) continue;
    courts.push({
      team1,
      team2,
      courtNumber,
      ...(Number.isFinite(matchupNumber) && matchupNumber > 0 ? { matchupNumber } : {}),
    });
  }
  return courts.length > 0 ? courts : null;
}

function normalizeSitOutCounts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const counts = {};
  for (const [key, rawCount] of Object.entries(value)) {
    const id = Number.parseInt(key, 10);
    const count = Number.parseInt(rawCount, 10);
    if (Number.isFinite(id) && id > 0 && Number.isFinite(count) && count > 0) {
      counts[String(id)] = count;
    }
  }
  return counts;
}

function normalizeKotcResults(value) {
  if (!Array.isArray(value)) return null;
  const results = [];
  for (const result of value) {
    const courtNumber = Number.parseInt(result?.courtNumber, 10);
    const winnerIds = numberArray(result?.winnerIds).slice(0, 2);
    const loserIds = numberArray(result?.loserIds).slice(0, 2);
    if (!Number.isFinite(courtNumber) || courtNumber < 1 || winnerIds.length !== 2 || loserIds.length !== 2) continue;
    results.push({ courtNumber, winnerIds, loserIds });
  }
  return results.length > 0 ? results : null;
}

function nullablePositiveInt(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function sortUniqueIds(ids) {
  return Array.from(new Set(ids)).sort((a, b) => a - b);
}

function normalizeFixedPairs(value) {
  if (!Array.isArray(value)) return null;
  const pairs = [];
  const used = new Set();
  for (const rawPair of value) {
    const ids = sortUniqueIds(numberArray(rawPair)).slice(0, 2);
    if (ids.length !== 2 || ids[0] === ids[1] || ids.some((id) => used.has(id))) continue;
    ids.forEach((id) => used.add(id));
    pairs.push(ids);
  }
  return pairs.length > 0 ? pairs : null;
}

function normalizeGeneratedConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const mode = VALID_GAME_TYPES.has(value.mode) ? value.mode : null;
  const availablePlayerIds = sortUniqueIds(numberArray(value.availablePlayerIds));
  const courtCount = nullablePositiveInt(value.courtCount);
  const developmentSkillGap = value.developmentSkillGap === undefined || value.developmentSkillGap === null
    ? null
    : Number.parseFloat(value.developmentSkillGap);
  const ratingSitOutMode = value.ratingSitOutMode === 'manual' ? 'manual' : value.ratingSitOutMode === 'auto' ? 'auto' : null;
  const developmentBalanceMode = value.developmentBalanceMode === 'random' ? 'random' : value.developmentBalanceMode === 'balanced' ? 'balanced' : null;
  const intercourtGroupingMode = value.intercourtGroupingMode === 'skilled' ? 'skilled' : value.intercourtGroupingMode === 'random' ? 'random' : null;
  const intercourtGroupSize = [4, 5, 6].includes(Number(value.intercourtGroupSize))
    ? Number(value.intercourtGroupSize)
    : null;
  const ratingManualSitOutIds = Array.isArray(value.ratingManualSitOutIds)
    ? sortUniqueIds(numberArray(value.ratingManualSitOutIds))
    : null;
  const fixedPairIds = normalizeFixedPairs(value.fixedPairIds);

  if (!mode || !courtCount || availablePlayerIds.length === 0) return null;

  return {
    mode,
    availablePlayerIds,
    courtCount,
    ...(Number.isFinite(developmentSkillGap) && developmentSkillGap >= 0 ? { developmentSkillGap } : { developmentSkillGap: null }),
    developmentBalanceMode,
    ratingSitOutMode,
    ratingManualSitOutIds: ratingSitOutMode === 'manual' ? ratingManualSitOutIds : null,
    fixedPairIds,
    intercourtGroupingMode,
    intercourtGroupSize,
  };
}

function normalizeState(value) {
  const mode = VALID_GAME_TYPES.has(value?.matchupMode) ? value.matchupMode : null;
  return {
    unavailablePlayerIds: numberArray(value?.unavailablePlayerIds),
    generatedCourts: normalizeCourts(value?.generatedCourts),
    generatedSittingOutIds: Array.isArray(value?.generatedSittingOutIds)
      ? numberArray(value.generatedSittingOutIds)
      : null,
    generatedConfig: normalizeGeneratedConfig(value?.generatedConfig),
    sitOutCounts: normalizeSitOutCounts(value?.sitOutCounts),
    lastSitOutIds: Array.isArray(value?.lastSitOutIds) ? numberArray(value.lastSitOutIds) : null,
    sitOutsRecordedThisRound: Boolean(value?.sitOutsRecordedThisRound),
    matchupMode: mode,
    matchupIsRanked: value?.matchupIsRanked === undefined ? true : Boolean(value.matchupIsRanked),
    kotcResults: normalizeKotcResults(value?.kotcResults),
    kotcNumCourts: nullablePositiveInt(value?.kotcNumCourts),
    kotcPlayerCount: nullablePositiveInt(value?.kotcPlayerCount),
    intercourtGroupSize: [4, 5, 6].includes(Number(value?.intercourtGroupSize))
      ? Number(value.intercourtGroupSize)
      : null,
  };
}

router.get('/', (req, res) => {
  if (!requirePlanningClub(req, res)) return;
  const row = getDb()
    .prepare('SELECT stateJson FROM user_planning_states WHERE userId = ? AND clubId = ?')
    .get(req.user.id, req.clubId);

  if (!row) return res.json(EMPTY_STATE);

  try {
    res.json(normalizeState(JSON.parse(row.stateJson)));
  } catch {
    res.json(EMPTY_STATE);
  }
});

router.put('/', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requirePlanningClub(req, res)) return;

  const state = normalizeState(req.body || {});
  getDb()
    .prepare(`
      INSERT INTO user_planning_states (userId, clubId, stateJson, updatedAt)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(userId, clubId)
      DO UPDATE SET stateJson = excluded.stateJson, updatedAt = datetime('now')
    `)
    .run(req.user.id, req.clubId, JSON.stringify(state));

  res.json(state);
});

module.exports = router;
