const express = require('express');
const crypto = require('crypto');
const { getDb } = require('../db');
const { requireAuth, isSuperOrAdmin } = require('../middleware/auth');
const { publicAppUrl } = require('../lib/mailer');
const { generateDivisionSchedule } = require('../utils/tournamentBracket');
const {
  applyTournamentEventImport,
  buildTournamentEventImportPreview,
} = require('../utils/tournamentEventImport');
const {
  applyTournamentAttendeePartnerImport,
  applyTournamentPlayerImport,
  buildTournamentPlayerImportPreview,
} = require('../utils/tournamentPlayerImport');

const router = express.Router();

// Helper: can the requesting user organise tournaments?
function canOrganise(user) {
  return isSuperOrAdmin(user.role) || user.tournamentRole === 'organiser';
}

// Helper: can the user participate (register themselves into a tournament)?
function canParticipate(user) {
  return canOrganise(user) || user.tournamentRole === 'participant';
}

const DIVISION_TYPES = ['singles', 'doubles', 'mixed_doubles'];
const DIVISION_FORMATS = ['round_robin', 'pool_playoff', 'single_elim'];
const DIVISION_DRAW_METHODS = ['random', 'seeded'];
const REGISTRATION_STATUSES = ['pending', 'confirmed', 'waitlisted', 'withdrawn'];
const SEGMENT_STAGES = ['pool', 'playoff', 'final', 'third_place'];

function normaliseInteger(value) {
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return value;
}

function positiveIntegerError(value, field) {
  if (!Number.isInteger(value) || value <= 0) return `${field} must be a positive integer.`;
  return null;
}

function nonNegativeIntegerError(value, field) {
  if (!Number.isInteger(value) || value < 0) return `${field} must be a non-negative integer.`;
  return null;
}

function validateDivisionValues(values) {
  const pointsToWin = normaliseInteger(values.pointsToWin);
  const maxSets = normaliseInteger(values.maxSets);
  const setsToWin = normaliseInteger(values.setsToWin);
  const sortOrder = normaliseInteger(values.sortOrder);

  const error =
    positiveIntegerError(pointsToWin, 'pointsToWin') ||
    positiveIntegerError(maxSets, 'maxSets') ||
    positiveIntegerError(setsToWin, 'setsToWin') ||
    nonNegativeIntegerError(sortOrder, 'sortOrder');
  if (error) return { error };
  if (setsToWin > maxSets) return { error: 'setsToWin cannot be greater than maxSets.' };
  return { pointsToWin, maxSets, setsToWin, sortOrder };
}

function validateOptionalPlayerId(db, value, field) {
  if (value === undefined || value === null || value === '') return { value: null };
  const playerId = normaliseInteger(value);
  if (!Number.isInteger(playerId) || playerId <= 0) {
    return { error: `${field} must be a positive integer.` };
  }
  const player = db.prepare('SELECT id FROM players WHERE id = ?').get(playerId);
  if (!player) return { error: `${field} does not reference an existing player.` };
  return { value: playerId };
}

function validateRegistrationPlayers(db, values) {
  const player1 = validateOptionalPlayerId(db, values.player1Id, 'player1Id');
  if (player1.error) return { error: player1.error };
  const player2 = validateOptionalPlayerId(db, values.player2Id, 'player2Id');
  if (player2.error) return { error: player2.error };
  if (player1.value && player2.value && player1.value === player2.value) {
    return { error: 'A registration cannot use the same player twice.' };
  }
  return { player1Id: player1.value, player2Id: player2.value };
}

function findRegistrationPlayerConflict(db, tournamentId, divisionId, playerIds, excludeRegistrationId = null) {
  const ids = [...new Set(playerIds.filter(Boolean))];
  if (ids.length === 0) return null;
  const placeholders = ids.map(() => '?').join(',');
  const params = [tournamentId, divisionId];
  let excludeClause = '';
  if (excludeRegistrationId) {
    excludeClause = 'AND id != ?';
    params.push(excludeRegistrationId);
  }
  params.push(...ids, ...ids);
  return db.prepare(`
    SELECT id, player1Id, player2Id
    FROM tournament_registrations
    WHERE tournamentId = ?
      AND divisionId = ?
      AND status != 'withdrawn'
      ${excludeClause}
      AND (
        player1Id IN (${placeholders})
        OR player2Id IN (${placeholders})
      )
    LIMIT 1
  `).get(...params) || null;
}

function findRegistrationUserConflict(db, tournamentId, divisionId, userIds, excludeRegistrationId = null) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return null;
  const placeholders = ids.map(() => '?').join(',');
  const params = [tournamentId, divisionId];
  let excludeClause = '';
  if (excludeRegistrationId) {
    excludeClause = 'AND id != ?';
    params.push(excludeRegistrationId);
  }
  params.push(...ids, ...ids);
  return db.prepare(`
    SELECT id, user1Id, user2Id
    FROM tournament_registrations
    WHERE tournamentId = ?
      AND divisionId = ?
      AND status != 'withdrawn'
      ${excludeClause}
      AND (
        user1Id IN (${placeholders})
        OR user2Id IN (${placeholders})
      )
    LIMIT 1
  `).get(...params) || null;
}

function validateRegistrationSeed(seed) {
  if (seed === undefined || seed === null || seed === '') return { value: null };
  const parsed = normaliseInteger(seed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { error: 'seed must be a positive integer.' };
  }
  return { value: parsed };
}

function validateSegmentValues(values) {
  const roundNumber = normaliseInteger(values.roundNumber);
  const sortOrder = normaliseInteger(values.sortOrder);
  const pointsToWin = normaliseInteger(values.pointsToWin);
  const maxSets = normaliseInteger(values.maxSets);
  const setsToWin = normaliseInteger(values.setsToWin);
  const qualifierCount = values.qualifierCount === undefined || values.qualifierCount === null || values.qualifierCount === ''
    ? null
    : normaliseInteger(values.qualifierCount);
  const error =
    positiveIntegerError(roundNumber, 'roundNumber') ||
    nonNegativeIntegerError(sortOrder, 'sortOrder') ||
    positiveIntegerError(pointsToWin, 'pointsToWin') ||
    positiveIntegerError(maxSets, 'maxSets') ||
    positiveIntegerError(setsToWin, 'setsToWin') ||
    (qualifierCount === null ? null : positiveIntegerError(qualifierCount, 'qualifierCount'));
  if (error) return { error };
  if (setsToWin > maxSets) return { error: 'setsToWin cannot be greater than maxSets.' };
  return { roundNumber, sortOrder, pointsToWin, maxSets, setsToWin, qualifierCount };
}

function parsePairingSlot(value, field) {
  if (value === null || value === undefined || String(value).trim().toLowerCase() === 'bye') return { value: null };
  const parsed = normaliseInteger(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return { error: `${field} must be a positive integer or bye.` };
  return { value: parsed };
}

function validateSegmentPairingMap(value) {
  if (value === undefined) return { unchanged: true };
  if (value === null || value === '') return { pairingMap: null, pairingMapJson: null };
  let rawPairs = value;
  if (typeof value === 'string') {
    const tokens = value.split(/[,;\n]/).map((token) => token.trim()).filter(Boolean);
    if (tokens.length === 0) return { pairingMap: null, pairingMapJson: null };
    rawPairs = tokens.map((token) => token.split(/\s*(?:vs?\.?|[-:])\s*/i).filter(Boolean));
  }
  if (!Array.isArray(rawPairs) || rawPairs.length === 0) {
    return { error: 'pairingMap must contain one or more pairings.' };
  }

  const seen = new Set();
  const pairingMap = [];
  for (let index = 0; index < rawPairs.length; index += 1) {
    const pair = rawPairs[index];
    const slot1Raw = Array.isArray(pair) ? pair[0] : pair?.slot1;
    const slot2Raw = Array.isArray(pair) ? pair[1] : pair?.slot2;
    const slot1 = parsePairingSlot(slot1Raw, `pairingMap[${index}].slot1`);
    if (slot1.error) return { error: slot1.error };
    const slot2 = parsePairingSlot(slot2Raw, `pairingMap[${index}].slot2`);
    if (slot2.error) return { error: slot2.error };
    if (slot1.value === null) return { error: `pairingMap[${index}].slot1 cannot be bye.` };
    if (slot2.value !== null && slot1.value === slot2.value) return { error: 'A pairing cannot use the same slot twice.' };
    for (const slot of [slot1.value, slot2.value].filter((item) => item !== null)) {
      if (seen.has(slot)) return { error: `Pairing slot ${slot} is used more than once.` };
      seen.add(slot);
    }
    pairingMap.push({ slot1: slot1.value, slot2: slot2.value });
  }

  return { pairingMap, pairingMapJson: JSON.stringify(pairingMap) };
}

function validateNullablePositiveInteger(value, field) {
  if (value === undefined) return { unchanged: true };
  if (value === null || value === '') return { value: null };
  const parsed = normaliseInteger(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return { error: `${field} must be a positive integer.` };
  return { value: parsed };
}

function validateNullableNonNegativeNumber(value, field) {
  if (value === undefined) return { unchanged: true };
  if (value === null || value === '') return { value: null };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return { error: `${field} must be a non-negative number.` };
  return { value: parsed };
}

function validateNullableText(value, field) {
  if (value === undefined) return { unchanged: true };
  if (value === null) return { value: null };
  if (typeof value !== 'string') return { error: `${field} must be a string or null.` };
  const trimmed = value.trim();
  return { value: trimmed || null };
}

function parseStoredPairingMap(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    const validation = validateSegmentPairingMap(parsed);
    return validation.error ? null : validation.pairingMap;
  } catch {
    return null;
  }
}

function insertTournamentSegment(db, divisionId, data) {
  const pairingMap = validateSegmentPairingMap(data.pairingMap ?? null);
  if (pairingMap.error) throw new Error(pairingMap.error);
  const result = db.prepare(`
    INSERT INTO tournament_segments
      (divisionId, name, stage, roundNumber, sortOrder, pointsToWin, winByTwo, maxSets, setsToWin, qualifierCount, pairingMap)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    divisionId,
    data.name,
    data.stage,
    data.roundNumber,
    data.sortOrder,
    data.pointsToWin,
    data.winByTwo ? 1 : 0,
    data.maxSets,
    data.setsToWin,
    data.qualifierCount ?? null,
    pairingMap.pairingMapJson,
  );
  return result.lastInsertRowid;
}

function createDefaultSegments(db, division) {
  const base = {
    pointsToWin: division.pointsToWin,
    winByTwo: division.winByTwo === true || division.winByTwo === 1,
    maxSets: division.maxSets,
    setsToWin: division.setsToWin,
  };
  const finals = {
    ...base,
    maxSets: Math.max(base.maxSets, 3),
    setsToWin: Math.max(base.setsToWin, 2),
  };
  const defaults = division.format === 'pool_playoff'
    ? [
        { name: 'Pool Play', stage: 'pool', roundNumber: 1, sortOrder: 0, ...base },
        { name: 'Semi Finals', stage: 'playoff', roundNumber: 1, sortOrder: 10, qualifierCount: 4, ...finals },
        { name: 'Final', stage: 'final', roundNumber: 1, sortOrder: 20, qualifierCount: 2, ...finals },
      ]
    : division.format === 'single_elim'
      ? [
          { name: 'Playoff Round 1', stage: 'playoff', roundNumber: 1, sortOrder: 0, ...base },
          { name: 'Final', stage: 'final', roundNumber: 1, sortOrder: 10, qualifierCount: 2, ...finals },
        ]
      : [
          { name: 'Round Robin', stage: 'pool', roundNumber: 1, sortOrder: 0, ...base },
        ];
  for (const segment of defaults) insertTournamentSegment(db, division.id, segment);
}

function loadDivisionSegments(db, divisionId) {
  return db.prepare(`
    SELECT *
    FROM tournament_segments
    WHERE divisionId = ?
    ORDER BY sortOrder ASC, roundNumber ASC, id ASC
  `).all(divisionId).map(segment => ({
    ...segment,
    winByTwo: segment.winByTwo === 1,
    pairingMap: parseStoredPairingMap(segment.pairingMap),
  }));
}

function segmentForMatch(segments, match) {
  return segments.find(segment => segment.stage === match.stage && segment.roundNumber === match.roundNumber)
    || segments.find(segment => segment.stage === match.stage)
    || segments[0]
    || null;
}

function validateMatchScore(match, rawSets) {
  if (!Array.isArray(rawSets) || rawSets.length === 0) {
    return { error: 'At least one set score is required.' };
  }
  if (rawSets.length > match.maxSets) {
    return { error: `This match allows at most ${match.maxSets} set${match.maxSets === 1 ? '' : 's'}.` };
  }

  const pointsToWin = Number(match.pointsToWin);
  const setsToWin = Number(match.setsToWin);
  const winByTwo = match.winByTwo === true || match.winByTwo === 1;
  let reg1SetWins = 0;
  let reg2SetWins = 0;
  const sets = [];

  for (let i = 0; i < rawSets.length; i += 1) {
    const reg1Score = normaliseInteger(rawSets[i]?.reg1Score);
    const reg2Score = normaliseInteger(rawSets[i]?.reg2Score);
    const scoreError =
      nonNegativeIntegerError(reg1Score, `sets[${i}].reg1Score`) ||
      nonNegativeIntegerError(reg2Score, `sets[${i}].reg2Score`);
    if (scoreError) return { error: scoreError };
    if (reg1Score === reg2Score) return { error: 'A set cannot end in a tie.' };

    const winnerScore = Math.max(reg1Score, reg2Score);
    const loserScore = Math.min(reg1Score, reg2Score);
    if (winnerScore < pointsToWin) {
      return { error: `Set ${i + 1} winner must reach at least ${pointsToWin} points.` };
    }
    if (winByTwo && winnerScore - loserScore < 2) {
      return { error: `Set ${i + 1} must be won by 2.` };
    }

    const winnerId = reg1Score > reg2Score ? match.reg1Id : match.reg2Id;
    if (winnerId === match.reg1Id) reg1SetWins += 1;
    else reg2SetWins += 1;
    sets.push({ setNumber: i + 1, reg1Score, reg2Score, winnerId });

    const matchDecided = reg1SetWins === setsToWin || reg2SetWins === setsToWin;
    if (matchDecided && i < rawSets.length - 1) {
      return { error: 'Do not enter extra sets after the match is decided.' };
    }
  }

  if (reg1SetWins !== setsToWin && reg2SetWins !== setsToWin) {
    return { error: `Match score must include enough sets for one team to win ${setsToWin}.` };
  }

  return {
    sets,
    winnerId: reg1SetWins === setsToWin ? match.reg1Id : match.reg2Id,
  };
}

function registrationSortValue(registration) {
  return registration.seed === null || registration.seed === undefined ? Number.MAX_SAFE_INTEGER : registration.seed;
}

function calculateStandings(registrations, matches) {
  const byRegistrationId = new Map(registrations.map((registration) => [
    registration.id,
    {
      ...registration,
      registrationId: registration.id,
      played: 0,
      wins: 0,
      losses: 0,
      setsWon: 0,
      setsLost: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      setDiff: 0,
      pointDiff: 0,
      rank: 0,
    },
  ]));

  for (const match of matches) {
    if (match.status !== 'complete' || match.isBye || !match.reg1Id || !match.reg2Id) continue;
    const reg1 = byRegistrationId.get(match.reg1Id);
    const reg2 = byRegistrationId.get(match.reg2Id);
    if (!reg1 || !reg2) continue;

    reg1.played += 1;
    reg2.played += 1;
    if (match.winnerId === match.reg1Id) {
      reg1.wins += 1;
      reg2.losses += 1;
    } else if (match.winnerId === match.reg2Id) {
      reg2.wins += 1;
      reg1.losses += 1;
    }

    for (const set of match.sets || []) {
      reg1.pointsFor += set.reg1Score;
      reg1.pointsAgainst += set.reg2Score;
      reg2.pointsFor += set.reg2Score;
      reg2.pointsAgainst += set.reg1Score;
      if (set.winnerId === match.reg1Id) {
        reg1.setsWon += 1;
        reg2.setsLost += 1;
      } else if (set.winnerId === match.reg2Id) {
        reg2.setsWon += 1;
        reg1.setsLost += 1;
      }
    }
  }

  const standings = Array.from(byRegistrationId.values()).map((standing) => ({
    ...standing,
    setDiff: standing.setsWon - standing.setsLost,
    pointDiff: standing.pointsFor - standing.pointsAgainst,
  })).sort((a, b) => (
    b.wins - a.wins ||
    b.setDiff - a.setDiff ||
    b.pointDiff - a.pointDiff ||
    b.pointsFor - a.pointsFor ||
    registrationSortValue(a) - registrationSortValue(b) ||
    a.registrationId - b.registrationId
  ));

  return standings.map((standing, index) => ({ ...standing, rank: index + 1 }));
}

function inferQualifierCount(segment, eligibleCount) {
  if (Number.isInteger(segment.qualifierCount) && segment.qualifierCount > 0) {
    return Math.min(segment.qualifierCount, eligibleCount);
  }
  const name = String(segment.name || '').toLowerCase();
  if (name.includes('semi')) return Math.min(4, eligibleCount);
  if (name.includes('quarter')) return Math.min(8, eligibleCount);
  if (name.includes('16')) return Math.min(16, eligibleCount);
  if (segment.stage === 'final' || name.includes('final')) return Math.min(2, eligibleCount);
  return Math.min(4, eligibleCount);
}

function getDownstreamMatchImpact(db, match) {
  if (!match.segmentId) return { pendingCount: 0, startedCount: 0, totalCount: 0 };
  const row = db.prepare(`
    SELECT
      SUM(CASE WHEN downstream.status = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
      SUM(CASE WHEN downstream.status IN ('in_progress', 'complete') THEN 1 ELSE 0 END) AS startedCount,
      COUNT(*) AS totalCount
    FROM tournament_matches current
    JOIN tournament_segments currentSegment ON currentSegment.id = current.segmentId
    JOIN tournament_segments downstreamSegment
      ON downstreamSegment.divisionId = currentSegment.divisionId
     AND downstreamSegment.sortOrder > currentSegment.sortOrder
    JOIN tournament_matches downstream ON downstream.segmentId = downstreamSegment.id
    WHERE current.id = ? AND downstream.divisionId = current.divisionId
  `).get(match.id);
  return {
    pendingCount: row?.pendingCount ?? 0,
    startedCount: row?.startedCount ?? 0,
    totalCount: row?.totalCount ?? 0,
  };
}

function clearPendingDownstreamMatches(db, match) {
  if (!match.segmentId) return 0;
  return db.prepare(`
    DELETE FROM tournament_matches
    WHERE id IN (
      SELECT downstream.id
      FROM tournament_matches current
      JOIN tournament_segments currentSegment ON currentSegment.id = current.segmentId
      JOIN tournament_segments downstreamSegment
        ON downstreamSegment.divisionId = currentSegment.divisionId
       AND downstreamSegment.sortOrder > currentSegment.sortOrder
      JOIN tournament_matches downstream ON downstream.segmentId = downstreamSegment.id
      WHERE current.id = ?
        AND downstream.divisionId = current.divisionId
        AND downstream.status = 'pending'
    )
  `).run(match.id).changes;
}

function pairSeededRegistrations(registrationIds) {
  const matches = [];
  let low = 0;
  let high = registrationIds.length - 1;
  while (low < high) {
    matches.push([registrationIds[low], registrationIds[high]]);
    low += 1;
    high -= 1;
  }
  if (low === high) matches.push([registrationIds[low], null]);
  return matches;
}

function pairRegistrationsForSegment(registrationIds, segment) {
  if (!segment.pairingMap || segment.pairingMap.length === 0) {
    return { pairs: pairSeededRegistrations(registrationIds) };
  }
  const used = new Set();
  const pairs = [];
  for (const pair of segment.pairingMap) {
    if (pair.slot1 > registrationIds.length || (pair.slot2 !== null && pair.slot2 > registrationIds.length)) {
      return { error: `${segment.name} pairing map references a qualifier slot that does not exist.` };
    }
    for (const slot of [pair.slot1, pair.slot2].filter((item) => item !== null)) {
      if (used.has(slot)) return { error: `${segment.name} pairing map uses qualifier slot ${slot} more than once.` };
      used.add(slot);
    }
    pairs.push([
      registrationIds[pair.slot1 - 1],
      pair.slot2 === null ? null : registrationIds[pair.slot2 - 1],
    ]);
  }
  for (let slot = 1; slot <= registrationIds.length; slot += 1) {
    if (!used.has(slot)) return { error: `${segment.name} pairing map does not include qualifier slot ${slot}.` };
  }
  return { pairs };
}

function insertProgressionMatch(db, tournamentId, divisionId, segment, position, reg1Id, reg2Id) {
  const isBye = !reg2Id;
  db.prepare(`
    INSERT INTO tournament_matches
      (tournamentId, divisionId, segmentId, poolId, stage, roundNumber, position, reg1Id, reg2Id, isBye, winnerId, status, pointsToWin, winByTwo, maxSets, setsToWin, completedAt)
    VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tournamentId,
    divisionId,
    segment.id,
    segment.stage,
    segment.roundNumber,
    position,
    reg1Id,
    reg2Id,
    isBye ? 1 : 0,
    isBye ? reg1Id : null,
    isBye ? 'complete' : 'pending',
    segment.pointsToWin,
    segment.winByTwo ? 1 : 0,
    segment.maxSets,
    segment.setsToWin,
    isBye ? new Date().toISOString() : null,
  );
}

function loadConfirmedRegistrations(db, divisionId) {
  return db.prepare(`
    SELECT r.*,
           p1.name AS player1Name,
           p2.name AS player2Name,
           u1.username AS user1Username,
           u2.username AS user2Username,
           CASE
             WHEN p1.rating IS NOT NULL AND p2.rating IS NOT NULL THEN (p1.rating + p2.rating) / 2.0
             WHEN p1.rating IS NOT NULL THEN p1.rating
             WHEN p2.rating IS NOT NULL THEN p2.rating
             ELSE 0
           END AS averageRating
    FROM tournament_registrations r
    LEFT JOIN players p1 ON p1.id = r.player1Id
    LEFT JOIN players p2 ON p2.id = r.player2Id
    LEFT JOIN users u1 ON u1.id = r.user1Id
    LEFT JOIN users u2 ON u2.id = r.user2Id
    WHERE r.divisionId = ? AND r.status = 'confirmed'
    ORDER BY CASE WHEN r.seed IS NULL THEN 1 ELSE 0 END, r.seed ASC, r.createdAt ASC, r.id ASC
  `).all(divisionId);
}

function loadTournamentBracket(db, tournamentId) {
  const divisions = db.prepare(
    'SELECT * FROM tournament_divisions WHERE tournamentId = ? ORDER BY sortOrder ASC, id ASC'
  ).all(tournamentId);

  return divisions.map((division) => {
    const segments = loadDivisionSegments(db, division.id);
    const pools = db.prepare(`
      SELECT * FROM tournament_pools
      WHERE divisionId = ?
      ORDER BY roundNumber ASC, name ASC, id ASC
    `).all(division.id);
    const poolsWithMembers = pools.map((pool) => ({
      ...pool,
      members: db.prepare(`
        SELECT r.*,
               p1.name AS player1Name,
               p2.name AS player2Name,
               u1.username AS user1Username,
               u2.username AS user2Username
        FROM tournament_pool_members pm
        JOIN tournament_registrations r ON r.id = pm.registrationId
        LEFT JOIN players p1 ON p1.id = r.player1Id
        LEFT JOIN players p2 ON p2.id = r.player2Id
        LEFT JOIN users u1 ON u1.id = r.user1Id
        LEFT JOIN users u2 ON u2.id = r.user2Id
        WHERE pm.poolId = ?
        ORDER BY CASE WHEN r.seed IS NULL THEN 1 ELSE 0 END, r.seed ASC, r.createdAt ASC, r.id ASC
      `).all(pool.id),
    }));

    const matches = db.prepare(`
      SELECT m.*,
             s.name AS segmentName,
             s.sortOrder AS segmentSortOrder,
             r1.teamName AS reg1TeamName,
             r1.seed AS reg1Seed,
             p11.name AS reg1Player1Name,
             p12.name AS reg1Player2Name,
             r2.teamName AS reg2TeamName,
             r2.seed AS reg2Seed,
             p21.name AS reg2Player1Name,
             p22.name AS reg2Player2Name
      FROM tournament_matches m
      LEFT JOIN tournament_segments s ON s.id = m.segmentId
      LEFT JOIN tournament_registrations r1 ON r1.id = m.reg1Id
      LEFT JOIN players p11 ON p11.id = r1.player1Id
      LEFT JOIN players p12 ON p12.id = r1.player2Id
      LEFT JOIN tournament_registrations r2 ON r2.id = m.reg2Id
      LEFT JOIN players p21 ON p21.id = r2.player1Id
      LEFT JOIN players p22 ON p22.id = r2.player2Id
      WHERE m.divisionId = ?
      ORDER BY COALESCE(s.sortOrder, 999), m.stage ASC, m.roundNumber ASC, m.position ASC, m.id ASC
    `).all(division.id).map(match => ({
      ...match,
      isBye: match.isBye === 1,
      winByTwo: match.winByTwo === 1,
      sets: db.prepare(`
        SELECT id, matchId, setNumber, reg1Score, reg2Score, winnerId
        FROM tournament_match_sets
        WHERE matchId = ?
        ORDER BY setNumber ASC
      `).all(match.id),
    }));

    const poolsWithStandings = poolsWithMembers.map((pool) => ({
      ...pool,
      standings: calculateStandings(
        pool.members,
        matches.filter(match => match.poolId === pool.id && match.stage === 'pool'),
      ),
    }));
    const divisionStandings = calculateStandings(
      poolsWithMembers.length > 0
        ? poolsWithMembers.flatMap(pool => pool.members)
        : loadConfirmedRegistrations(db, division.id),
      matches.filter(match => match.stage === 'pool'),
    );

    return {
      ...division,
      winByTwo: division.winByTwo === 1,
      segments,
      pools: poolsWithStandings,
      matches,
      standings: divisionStandings,
    };
  });
}

function progressDivision(db, tournamentId, division) {
  const segments = loadDivisionSegments(db, division.id);
  const nextSegment = segments.find(segment => segment.stage !== 'pool' && !db.prepare(
    'SELECT id FROM tournament_matches WHERE segmentId = ? LIMIT 1'
  ).get(segment.id));
  if (!nextSegment) return { error: 'No ungenerated progression segment is available.' };

  const priorSegments = segments.filter(segment => segment.sortOrder < nextSegment.sortOrder);
  const priorNonPool = [...priorSegments].reverse().find(segment => segment.stage !== 'pool' && db.prepare(
    'SELECT id FROM tournament_matches WHERE segmentId = ? LIMIT 1'
  ).get(segment.id));

  let entrants = [];
  if (priorNonPool) {
    const priorMatches = db.prepare(`
      SELECT *
      FROM tournament_matches
      WHERE segmentId = ?
      ORDER BY position ASC, id ASC
    `).all(priorNonPool.id);
    if (priorMatches.some(match => match.status !== 'complete' || !match.winnerId)) {
      return { error: `${priorNonPool.name} must be complete before advancing.` };
    }
    entrants = priorMatches.map(match => match.winnerId);
  } else {
    const bracket = loadTournamentBracket(db, tournamentId).find(item => item.id === division.id);
    const poolMatches = bracket.matches.filter(match => match.stage === 'pool' && !match.isBye);
    if (poolMatches.length === 0) return { error: 'Generate pool matches before advancing.' };
    if (poolMatches.some(match => match.status !== 'complete')) {
      return { error: 'All pool matches must be complete before advancing.' };
    }

    const qualifierCount = inferQualifierCount(nextSegment, bracket.standings.length);
    if (bracket.pools.length > 1 && qualifierCount % bracket.pools.length === 0) {
      const perPool = qualifierCount / bracket.pools.length;
      entrants = bracket.pools
        .flatMap(pool => pool.standings.slice(0, perPool))
        .sort((a, b) => (
          a.rank - b.rank ||
          b.wins - a.wins ||
          b.setDiff - a.setDiff ||
          b.pointDiff - a.pointDiff ||
          registrationSortValue(a) - registrationSortValue(b) ||
          a.registrationId - b.registrationId
        ))
        .map(standing => standing.registrationId);
    } else {
      entrants = bracket.standings.slice(0, qualifierCount).map(standing => standing.registrationId);
    }
  }

  const requiredEntrants = nextSegment.stage === 'final' ? Math.min(2, entrants.length) : entrants.length;
  entrants = entrants.slice(0, requiredEntrants);
  if (entrants.length < 2) return { error: 'At least two entrants are required to advance.' };

  const pairingResult = pairRegistrationsForSegment(entrants, nextSegment);
  if (pairingResult.error) return { error: pairingResult.error };
  const pairs = pairingResult.pairs;
  const createMatches = db.transaction(() => {
    pairs.forEach(([reg1Id, reg2Id], index) => {
      insertProgressionMatch(db, tournamentId, division.id, nextSegment, index + 1, reg1Id, reg2Id);
    });
  });
  createMatches();

  return {
    segmentId: nextSegment.id,
    segmentName: nextSegment.name,
    matchCount: pairs.length,
  };
}

// ── Tournaments ──────────────────────────────────────────────────────────────

// GET /api/tournaments — list all (any authenticated user)
function validateTournamentCompletion(db, tournamentId) {
  const playableMatches = db.prepare(`
    SELECT COUNT(*) AS n
    FROM tournament_matches
    WHERE tournamentId = ? AND isBye = 0 AND status != 'cancelled'
  `).get(tournamentId).n;
  if (playableMatches === 0) {
    return { error: 'Generate and complete tournament matches before completing the tournament.' };
  }

  const incompleteMatches = db.prepare(`
    SELECT COUNT(*) AS n
    FROM tournament_matches
    WHERE tournamentId = ?
      AND isBye = 0
      AND status NOT IN ('complete', 'cancelled')
  `).get(tournamentId).n;
  if (incompleteMatches > 0) {
    return { error: 'All generated matches must be complete or cancelled before completing the tournament.' };
  }

  const ungeneratedSegments = db.prepare(`
    SELECT s.name, d.name AS divisionName
    FROM tournament_segments s
    JOIN tournament_divisions d ON d.id = s.divisionId
    WHERE d.tournamentId = ?
      AND s.stage != 'pool'
      AND NOT EXISTS (
        SELECT 1 FROM tournament_matches m WHERE m.segmentId = s.id
      )
    ORDER BY d.sortOrder ASC, s.sortOrder ASC
    LIMIT 1
  `).get(tournamentId);
  if (ungeneratedSegments) {
    return { error: `${ungeneratedSegments.divisionName} still has an ungenerated ${ungeneratedSegments.name} segment.` };
  }

  return { ok: true };
}

router.get('/', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.id, t.name, t.status, t.ratingImpact, t.notes,
           t.publicToken, t.createdByUserId, t.createdAt, t.startsAt, t.endsAt,
           t.timezone,
           u.username AS createdByUsername,
           COUNT(DISTINCT td.id) AS divisionCount
    FROM tournaments t
    LEFT JOIN users u ON u.id = t.createdByUserId
    LEFT JOIN tournament_divisions td ON td.tournamentId = t.id
    GROUP BY t.id
    ORDER BY t.createdAt DESC
  `).all();
  res.json(rows.map(r => ({ ...r, ratingImpact: r.ratingImpact === 1 })));
});

// POST /api/tournaments — create (organiser only)
router.post('/', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const { name, notes = '', startsAt = null, endsAt = null, timezone = 'UTC', ratingImpact = false } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Tournament name is required.' });
  if (typeof notes !== 'string') return res.status(400).json({ error: 'Tournament notes must be a string.' });
  const db = getDb();
  const result = db.prepare(`
    INSERT INTO tournaments (name, notes, startsAt, endsAt, timezone, ratingImpact, createdByUserId)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(name.trim(), notes, startsAt || null, endsAt || null, String(timezone || 'UTC').trim() || 'UTC', ratingImpact ? 1 : 0, req.user.id);
  res.status(201).json({ id: result.lastInsertRowid });
});

// GET /api/tournaments/:id — full detail (any authenticated user)
router.get('/:id', requireAuth, (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });

  const divisions = db.prepare(
    'SELECT * FROM tournament_divisions WHERE tournamentId = ? ORDER BY sortOrder ASC, id ASC'
  ).all(t.id);

  const divisionsWithRegs = divisions.map(div => {
    const regs = db.prepare(`
      SELECT r.*,
             p1.name AS player1Name, p2.name AS player2Name,
             u1.username AS user1Username, u2.username AS user2Username
      FROM tournament_registrations r
      LEFT JOIN players p1 ON p1.id = r.player1Id
      LEFT JOIN players p2 ON p2.id = r.player2Id
      LEFT JOIN users u1 ON u1.id = r.user1Id
      LEFT JOIN users u2 ON u2.id = r.user2Id
      WHERE r.divisionId = ?
      ORDER BY CASE WHEN r.seed IS NULL THEN 1 ELSE 0 END, r.seed ASC, r.createdAt ASC
    `).all(div.id);
    return { ...div, winByTwo: div.winByTwo === 1, registrations: regs };
  });

  res.json({ ...t, ratingImpact: t.ratingImpact === 1, divisions: divisionsWithRegs });
});

// PUT /api/tournaments/:id — update name/notes/dates (organiser only)
router.put('/:id', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot edit a completed tournament.' });

  const { name, notes, startsAt, endsAt, timezone, ratingImpact } = req.body || {};
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'Tournament name cannot be empty.' });
  }
  if (notes !== undefined && typeof notes !== 'string') {
    return res.status(400).json({ error: 'Tournament notes must be a string.' });
  }
  const fields = [];
  const params = [];
  if (name !== undefined) { fields.push('name = ?'); params.push(name.trim()); }
  if (notes !== undefined) { fields.push('notes = ?'); params.push(notes); }
  if (startsAt !== undefined) { fields.push('startsAt = ?'); params.push(startsAt || null); }
  if (endsAt !== undefined) { fields.push('endsAt = ?'); params.push(endsAt || null); }
  if (timezone !== undefined) { fields.push('timezone = ?'); params.push(String(timezone || 'UTC').trim() || 'UTC'); }
  if (ratingImpact !== undefined) { fields.push('ratingImpact = ?'); params.push(ratingImpact ? 1 : 0); }
  if (fields.length === 0) return res.json({ ok: true });
  params.push(t.id);
  db.prepare(`UPDATE tournaments SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  res.json({ ok: true });
});

// PUT /api/tournaments/:id/status — advance to next status
const STATUS_NEXT = { draft: 'registration', registration: 'active', active: 'complete' };
router.put('/:id/status', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  const next = STATUS_NEXT[t.status];
  if (!next) return res.status(400).json({ error: 'Tournament is already complete.' });
  if (next === 'complete') {
    const completion = validateTournamentCompletion(db, t.id);
    if (completion.error) return res.status(400).json({ error: completion.error });
  }
  db.prepare('UPDATE tournaments SET status = ? WHERE id = ?').run(next, t.id);
  res.json({ status: next });
});

// DELETE /api/tournaments/:id — only draft tournaments
router.delete('/:id', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status !== 'draft') return res.status(400).json({ error: 'Only draft tournaments can be deleted.' });
  db.prepare('DELETE FROM tournaments WHERE id = ?').run(t.id);
  res.json({ ok: true });
});

// POST /api/tournaments/:id/share — generate public token
router.post('/:id/share', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT id FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  const token = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE tournaments SET publicToken = ? WHERE id = ?').run(token, t.id);
  res.json({ publicToken: token });
});

// DELETE /api/tournaments/:id/share — revoke public token
router.delete('/:id/share', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  db.prepare('UPDATE tournaments SET publicToken = NULL WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Divisions ────────────────────────────────────────────────────────────────

// POST /api/tournaments/:id/import/events/preview
router.post('/:id/import/events/preview', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT id FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  const csvText = req.body?.csvText;
  if (typeof csvText !== 'string' || csvText.trim() === '') {
    return res.status(400).json({ error: 'csvText is required.' });
  }
  const preview = buildTournamentEventImportPreview(db, t.id, csvText, {
    includeInactive: req.body?.includeInactive === true,
  });
  if (!preview.ok) return res.status(400).json(preview);
  return res.json(preview);
});

// POST /api/tournaments/:id/import/events/apply
router.post('/:id/import/events/apply', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot import into a completed tournament.' });
  const csvText = req.body?.csvText;
  if (typeof csvText !== 'string' || csvText.trim() === '') {
    return res.status(400).json({ error: 'csvText is required.' });
  }
  const result = applyTournamentEventImport(db, t.id, csvText, {
    includeInactive: req.body?.includeInactive === true,
  });
  if (!result.ok) return res.status(400).json(result);
  return res.json(result);
});

// POST /api/tournaments/:id/import/players/preview
router.post('/:id/import/players/preview', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT id FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  const importText = req.body?.text;
  if (typeof importText !== 'string' || importText.trim() === '') {
    return res.status(400).json({ error: 'text is required.' });
  }
  const preview = buildTournamentPlayerImportPreview(db, t.id, importText);
  if (!preview.ok) return res.status(400).json(preview);
  return res.json(preview);
});

// POST /api/tournaments/:id/import/players/apply
router.post('/:id/import/players/apply', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const createViewerAccounts = req.body?.createViewerAccounts === true;
  const canCreateViewerAccounts = isSuperOrAdmin(req.user.role) || req.user.role === 'coordinator';
  if (createViewerAccounts && !canCreateViewerAccounts) {
    return res.status(403).json({ error: 'Only admins and coordinators can create viewer accounts during import.' });
  }
  if (createViewerAccounts && req.user.role === 'coordinator' && !req.clubId) {
    return res.status(400).json({ error: 'Select a club before creating viewer accounts.' });
  }
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot import into a completed tournament.' });
  const importText = req.body?.text;
  if (typeof importText !== 'string' || importText.trim() === '') {
    return res.status(400).json({ error: 'text is required.' });
  }
  const result = applyTournamentPlayerImport(db, t.id, importText, {
    createViewerAccounts,
    clubId: req.clubId || null,
    loginUrl: publicAppUrl('/'),
  });
  if (!result.ok) return res.status(400).json(result);
  return res.json(result);
});

// POST /api/tournaments/:id/import/attendee-partners/apply
router.post('/:id/import/attendee-partners/apply', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot import into a completed tournament.' });
  const importText = req.body?.text;
  if (typeof importText !== 'string' || importText.trim() === '') {
    return res.status(400).json({ error: 'text is required.' });
  }
  const result = applyTournamentAttendeePartnerImport(db, t.id, importText);
  if (!result.ok) return res.status(400).json(result);
  return res.json(result);
});

// POST /api/tournaments/:id/imports/purge
router.post('/:id/imports/purge', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (req.body?.confirmation !== 'PURGE IMPORTS') {
    return res.status(400).json({ error: 'Type PURGE IMPORTS to confirm.' });
  }

  const importedDivisionIds = db.prepare(`
    SELECT id
    FROM tournament_divisions
    WHERE tournamentId = ?
      AND (
        importedAt IS NOT NULL
        OR sourceEventPayload IS NOT NULL
        OR sourceEventTitle IS NOT NULL
        OR sourceImportCode IS NOT NULL
        OR sourceThirdPartyCode IS NOT NULL
      )
  `).all(t.id).map(row => row.id);

  if (importedDivisionIds.length === 0) {
    return res.json({ ok: true, purged: { divisions: 0, registrations: 0, matches: 0, matchSets: 0, pools: 0, poolMembers: 0, segments: 0 } });
  }

  const placeholders = importedDivisionIds.map(() => '?').join(',');
  const counts = {
    divisions: importedDivisionIds.length,
    registrations: db.prepare(`SELECT COUNT(*) AS n FROM tournament_registrations WHERE divisionId IN (${placeholders})`).get(...importedDivisionIds).n,
    matches: db.prepare(`SELECT COUNT(*) AS n FROM tournament_matches WHERE divisionId IN (${placeholders})`).get(...importedDivisionIds).n,
    matchSets: db.prepare(`
      SELECT COUNT(*) AS n
      FROM tournament_match_sets
      WHERE matchId IN (SELECT id FROM tournament_matches WHERE divisionId IN (${placeholders}))
    `).get(...importedDivisionIds).n,
    pools: db.prepare(`SELECT COUNT(*) AS n FROM tournament_pools WHERE divisionId IN (${placeholders})`).get(...importedDivisionIds).n,
    poolMembers: db.prepare(`
      SELECT COUNT(*) AS n
      FROM tournament_pool_members
      WHERE poolId IN (SELECT id FROM tournament_pools WHERE divisionId IN (${placeholders}))
    `).get(...importedDivisionIds).n,
    segments: db.prepare(`SELECT COUNT(*) AS n FROM tournament_segments WHERE divisionId IN (${placeholders})`).get(...importedDivisionIds).n,
  };

  db.pragma('secure_delete = ON');
  const purge = db.transaction(() => {
    db.prepare(`DELETE FROM tournament_divisions WHERE id IN (${placeholders})`).run(...importedDivisionIds);
  });
  purge();
  return res.json({ ok: true, purged: counts });
});

// POST /api/tournaments/:id/divisions
router.post('/:id/divisions', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT id FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });

  const {
    name, type = 'doubles', format = 'round_robin', drawMethod = 'random',
    pointsToWin = 11, winByTwo = true, maxSets = 1, setsToWin = 1, sortOrder = 0,
    startsAt = null, venue = null, eventCost = null, maxEntrants = null,
  } = req.body || {};

  if (!name?.trim()) return res.status(400).json({ error: 'Division name is required.' });
  if (!DIVISION_TYPES.includes(type)) {
    return res.status(400).json({ error: "type must be 'singles', 'doubles', or 'mixed_doubles'." });
  }
  if (!DIVISION_FORMATS.includes(format)) {
    return res.status(400).json({ error: "format must be 'round_robin', 'pool_playoff', or 'single_elim'." });
  }
  if (!DIVISION_DRAW_METHODS.includes(drawMethod)) {
    return res.status(400).json({ error: "drawMethod must be 'random' or 'seeded'." });
  }
  if (winByTwo !== true && winByTwo !== false) {
    return res.status(400).json({ error: 'winByTwo must be a boolean.' });
  }
  const divisionValues = validateDivisionValues({ pointsToWin, maxSets, setsToWin, sortOrder });
  if (divisionValues.error) return res.status(400).json({ error: divisionValues.error });
  const venueValue = validateNullableText(venue, 'venue');
  if (venueValue.error) return res.status(400).json({ error: venueValue.error });
  const startsAtValue = validateNullableText(startsAt, 'startsAt');
  if (startsAtValue.error) return res.status(400).json({ error: startsAtValue.error });
  const eventCostValue = validateNullableNonNegativeNumber(eventCost, 'eventCost');
  if (eventCostValue.error) return res.status(400).json({ error: eventCostValue.error });
  const maxEntrantsValue = validateNullablePositiveInteger(maxEntrants, 'maxEntrants');
  if (maxEntrantsValue.error) return res.status(400).json({ error: maxEntrantsValue.error });

  const result = db.prepare(`
    INSERT INTO tournament_divisions
      (tournamentId, name, type, format, drawMethod, pointsToWin, winByTwo, maxSets, setsToWin, sortOrder,
       startsAt, venue, eventCost, maxEntrants)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    t.id,
    name.trim(),
    type,
    format,
    drawMethod,
    divisionValues.pointsToWin,
    winByTwo ? 1 : 0,
    divisionValues.maxSets,
    divisionValues.setsToWin,
    divisionValues.sortOrder,
    startsAtValue.value,
    venueValue.value,
    eventCostValue.value,
    maxEntrantsValue.value
  );
  createDefaultSegments(db, {
    id: result.lastInsertRowid,
    format,
    pointsToWin: divisionValues.pointsToWin,
    winByTwo,
    maxSets: divisionValues.maxSets,
    setsToWin: divisionValues.setsToWin,
  });
  res.status(201).json({ id: result.lastInsertRowid });
});

// PUT /api/tournaments/:id/divisions/:divId
router.put('/:id/divisions/:divId', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const div = db.prepare(
    'SELECT * FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(req.params.divId, req.params.id);
  if (!div) return res.status(404).json({ error: 'Division not found.' });

  const {
    name, type, format, drawMethod, pointsToWin, winByTwo, maxSets, setsToWin, sortOrder,
    startsAt, venue, eventCost, maxEntrants,
  } = req.body || {};
  if (name !== undefined && !name?.trim()) {
    return res.status(400).json({ error: 'Division name cannot be empty.' });
  }
  if (type !== undefined && !DIVISION_TYPES.includes(type)) {
    return res.status(400).json({ error: "type must be 'singles', 'doubles', or 'mixed_doubles'." });
  }
  if (format !== undefined && !DIVISION_FORMATS.includes(format)) {
    return res.status(400).json({ error: "format must be 'round_robin', 'pool_playoff', or 'single_elim'." });
  }
  if (drawMethod !== undefined && !DIVISION_DRAW_METHODS.includes(drawMethod)) {
    return res.status(400).json({ error: "drawMethod must be 'random' or 'seeded'." });
  }
  if (winByTwo !== undefined && winByTwo !== true && winByTwo !== false) {
    return res.status(400).json({ error: 'winByTwo must be a boolean.' });
  }
  const divisionValues = validateDivisionValues({
    pointsToWin: pointsToWin ?? div.pointsToWin,
    maxSets: maxSets ?? div.maxSets,
    setsToWin: setsToWin ?? div.setsToWin,
    sortOrder: sortOrder ?? div.sortOrder,
  });
  if (divisionValues.error) return res.status(400).json({ error: divisionValues.error });
  const startsAtValue = validateNullableText(startsAt, 'startsAt');
  if (startsAtValue.error) return res.status(400).json({ error: startsAtValue.error });
  const venueValue = validateNullableText(venue, 'venue');
  if (venueValue.error) return res.status(400).json({ error: venueValue.error });
  const eventCostValue = validateNullableNonNegativeNumber(eventCost, 'eventCost');
  if (eventCostValue.error) return res.status(400).json({ error: eventCostValue.error });
  const maxEntrantsValue = validateNullablePositiveInteger(maxEntrants, 'maxEntrants');
  if (maxEntrantsValue.error) return res.status(400).json({ error: maxEntrantsValue.error });

  db.prepare(`
    UPDATE tournament_divisions
    SET name        = COALESCE(?, name),
        type        = COALESCE(?, type),
        format      = COALESCE(?, format),
        drawMethod  = COALESCE(?, drawMethod),
        pointsToWin = COALESCE(?, pointsToWin),
        winByTwo    = COALESCE(?, winByTwo),
        maxSets     = COALESCE(?, maxSets),
        setsToWin   = COALESCE(?, setsToWin),
        sortOrder   = COALESCE(?, sortOrder),
        startsAt    = ?,
        venue       = ?,
        eventCost   = ?,
        maxEntrants = ?
    WHERE id = ?
  `).run(
    name?.trim() || null, type || null, format || null, drawMethod || null,
    pointsToWin !== undefined ? divisionValues.pointsToWin : null,
    winByTwo !== undefined ? (winByTwo ? 1 : 0) : null,
    maxSets !== undefined ? divisionValues.maxSets : null,
    setsToWin !== undefined ? divisionValues.setsToWin : null,
    sortOrder !== undefined ? divisionValues.sortOrder : null,
    startsAtValue.unchanged ? div.startsAt : startsAtValue.value,
    venueValue.unchanged ? div.venue : venueValue.value,
    eventCostValue.unchanged ? div.eventCost : eventCostValue.value,
    maxEntrantsValue.unchanged ? div.maxEntrants : maxEntrantsValue.value,
    div.id
  );
  res.json({ ok: true });
});

// DELETE /api/tournaments/:id/divisions/:divId
router.delete('/:id/divisions/:divId', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const div = db.prepare(
    'SELECT id FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(req.params.divId, req.params.id);
  if (!div) return res.status(404).json({ error: 'Division not found.' });
  const count = db.prepare(
    'SELECT COUNT(*) AS n FROM tournament_registrations WHERE divisionId = ?'
  ).get(div.id).n;
  if (count > 0) {
    return res.status(400).json({ error: 'Cannot delete a division that has registrations.' });
  }
  db.prepare('DELETE FROM tournament_divisions WHERE id = ?').run(div.id);
  res.json({ ok: true });
});

router.get('/:id/divisions/:divId/segments', requireAuth, (req, res) => {
  const db = getDb();
  const div = db.prepare(
    'SELECT id FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(req.params.divId, req.params.id);
  if (!div) return res.status(404).json({ error: 'Division not found.' });
  res.json(loadDivisionSegments(db, div.id));
});

router.post('/:id/divisions/:divId/segments', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const div = db.prepare(
    'SELECT * FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(req.params.divId, req.params.id);
  if (!div) return res.status(404).json({ error: 'Division not found.' });

  const {
    name,
    stage = 'pool',
    roundNumber = 1,
    sortOrder = 0,
    pointsToWin = div.pointsToWin,
    winByTwo = Boolean(div.winByTwo),
    maxSets = div.maxSets,
    setsToWin = div.setsToWin,
    qualifierCount = null,
    pairingMap = null,
  } = req.body || {};
  if (!name?.trim()) return res.status(400).json({ error: 'Segment name is required.' });
  if (!SEGMENT_STAGES.includes(stage)) return res.status(400).json({ error: 'Invalid segment stage.' });
  if (winByTwo !== true && winByTwo !== false) {
    return res.status(400).json({ error: 'winByTwo must be a boolean.' });
  }
  const segmentValues = validateSegmentValues({ roundNumber, sortOrder, pointsToWin, maxSets, setsToWin, qualifierCount });
  if (segmentValues.error) return res.status(400).json({ error: segmentValues.error });
  const pairingValues = validateSegmentPairingMap(pairingMap);
  if (pairingValues.error) return res.status(400).json({ error: pairingValues.error });
  const id = insertTournamentSegment(db, div.id, {
    name: name.trim(),
    stage,
    roundNumber: segmentValues.roundNumber,
    sortOrder: segmentValues.sortOrder,
    pointsToWin: segmentValues.pointsToWin,
    winByTwo,
    maxSets: segmentValues.maxSets,
    setsToWin: segmentValues.setsToWin,
    qualifierCount: segmentValues.qualifierCount,
    pairingMap: pairingValues.pairingMap,
  });
  res.status(201).json({ id });
});

router.put('/:id/divisions/:divId/segments/:segmentId', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const segment = db.prepare(`
    SELECT s.*, d.tournamentId
    FROM tournament_segments s
    JOIN tournament_divisions d ON d.id = s.divisionId
    WHERE s.id = ? AND s.divisionId = ? AND d.tournamentId = ?
  `).get(req.params.segmentId, req.params.divId, req.params.id);
  if (!segment) return res.status(404).json({ error: 'Segment not found.' });

  const { name, stage, roundNumber, sortOrder, pointsToWin, winByTwo, maxSets, setsToWin, qualifierCount, pairingMap } = req.body || {};
  if (name !== undefined && !name?.trim()) return res.status(400).json({ error: 'Segment name cannot be empty.' });
  if (stage !== undefined && !SEGMENT_STAGES.includes(stage)) return res.status(400).json({ error: 'Invalid segment stage.' });
  if (winByTwo !== undefined && winByTwo !== true && winByTwo !== false) {
    return res.status(400).json({ error: 'winByTwo must be a boolean.' });
  }

  const segmentValues = validateSegmentValues({
    roundNumber: roundNumber ?? segment.roundNumber,
    sortOrder: sortOrder ?? segment.sortOrder,
    pointsToWin: pointsToWin ?? segment.pointsToWin,
    maxSets: maxSets ?? segment.maxSets,
    setsToWin: setsToWin ?? segment.setsToWin,
    qualifierCount: qualifierCount !== undefined ? qualifierCount : segment.qualifierCount,
  });
  if (segmentValues.error) return res.status(400).json({ error: segmentValues.error });
  const pairingValues = validateSegmentPairingMap(pairingMap);
  if (pairingValues.error) return res.status(400).json({ error: pairingValues.error });
  const winByTwoValue = winByTwo !== undefined ? (winByTwo ? 1 : 0) : segment.winByTwo;

  db.prepare(`
    UPDATE tournament_segments
    SET name        = COALESCE(?, name),
        stage       = COALESCE(?, stage),
        roundNumber = COALESCE(?, roundNumber),
        sortOrder   = COALESCE(?, sortOrder),
        pointsToWin = COALESCE(?, pointsToWin),
        winByTwo    = COALESCE(?, winByTwo),
        maxSets     = COALESCE(?, maxSets),
        setsToWin   = COALESCE(?, setsToWin),
        qualifierCount = ?,
        pairingMap = ?
    WHERE id = ?
  `).run(
    name?.trim() || null,
    stage || null,
    roundNumber !== undefined ? segmentValues.roundNumber : null,
    sortOrder !== undefined ? segmentValues.sortOrder : null,
    pointsToWin !== undefined ? segmentValues.pointsToWin : null,
    winByTwo !== undefined ? winByTwoValue : null,
    maxSets !== undefined ? segmentValues.maxSets : null,
    setsToWin !== undefined ? segmentValues.setsToWin : null,
    qualifierCount !== undefined ? segmentValues.qualifierCount : segment.qualifierCount,
    pairingValues.unchanged ? segment.pairingMap : pairingValues.pairingMapJson,
    segment.id,
  );

  db.prepare(`
    UPDATE tournament_matches
    SET pointsToWin = ?, winByTwo = ?, maxSets = ?, setsToWin = ?
    WHERE segmentId = ? AND status = 'pending'
  `).run(
    segmentValues.pointsToWin,
    winByTwoValue,
    segmentValues.maxSets,
    segmentValues.setsToWin,
    segment.id,
  );
  res.json({ ok: true });
});

router.delete('/:id/divisions/:divId/segments/:segmentId', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const segment = db.prepare(`
    SELECT s.*
    FROM tournament_segments s
    JOIN tournament_divisions d ON d.id = s.divisionId
    WHERE s.id = ? AND s.divisionId = ? AND d.tournamentId = ?
  `).get(req.params.segmentId, req.params.divId, req.params.id);
  if (!segment) return res.status(404).json({ error: 'Segment not found.' });
  const matchCount = db.prepare('SELECT COUNT(*) AS n FROM tournament_matches WHERE segmentId = ?').get(segment.id).n;
  if (matchCount > 0) {
    return res.status(400).json({ error: 'Cannot delete a segment that has generated matches.' });
  }
  db.prepare('DELETE FROM tournament_segments WHERE id = ?').run(segment.id);
  res.json({ ok: true });
});

// ── Registrations ────────────────────────────────────────────────────────────

// GET /api/tournaments/:id/registrations
router.get('/:id/registrations', requireAuth, (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT id FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  const rows = db.prepare(`
    SELECT r.*,
           p1.name AS player1Name, p2.name AS player2Name,
           u1.username AS user1Username, u2.username AS user2Username,
           d.name AS divisionName
    FROM tournament_registrations r
    LEFT JOIN players p1 ON p1.id = r.player1Id
    LEFT JOIN players p2 ON p2.id = r.player2Id
    LEFT JOIN users u1 ON u1.id = r.user1Id
    LEFT JOIN users u2 ON u2.id = r.user2Id
    LEFT JOIN tournament_divisions d ON d.id = r.divisionId
    WHERE r.tournamentId = ?
    ORDER BY r.divisionId, CASE WHEN r.seed IS NULL THEN 1 ELSE 0 END, r.seed ASC, r.createdAt ASC
  `).all(t.id);
  res.json(rows);
});

// GET /api/tournaments/:id/bracket
router.get('/:id/bracket', requireAuth, (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  res.json({
    tournamentId: t.id,
    divisions: loadTournamentBracket(db, t.id),
  });
});

// POST /api/tournaments/:id/generate
router.post('/:id/generate', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') {
    return res.status(400).json({ error: 'Cannot generate matches for a completed tournament.' });
  }

  const requestedDivisionId = req.body?.divisionId ? normaliseInteger(req.body.divisionId) : null;
  if (requestedDivisionId !== null && (!Number.isInteger(requestedDivisionId) || requestedDivisionId <= 0)) {
    return res.status(400).json({ error: 'divisionId must be a positive integer.' });
  }

  const divisions = requestedDivisionId
    ? db.prepare('SELECT * FROM tournament_divisions WHERE id = ? AND tournamentId = ?').all(requestedDivisionId, t.id)
    : db.prepare('SELECT * FROM tournament_divisions WHERE tournamentId = ? ORDER BY sortOrder ASC, id ASC').all(t.id);
  if (requestedDivisionId && divisions.length === 0) {
    return res.status(404).json({ error: 'Division not found.' });
  }
  if (divisions.length === 0) {
    return res.status(400).json({ error: 'Create at least one division before generating matches.' });
  }

  const summaries = [];
  try {
    const runGeneration = db.transaction(() => {
      for (const division of divisions) {
        const startedCount = db.prepare(`
          SELECT COUNT(*) AS n
          FROM tournament_matches
          WHERE divisionId = ? AND isBye = 0 AND status IN ('in_progress', 'complete')
        `).get(division.id).n;
        if (startedCount > 0) {
          throw new Error(`Cannot regenerate ${division.name} after match play has started.`);
        }

        const registrations = loadConfirmedRegistrations(db, division.id);
        const schedule = generateDivisionSchedule(division, registrations);
        let segments = loadDivisionSegments(db, division.id);
        if (segments.length === 0) {
          createDefaultSegments(db, division);
          segments = loadDivisionSegments(db, division.id);
        }

        db.prepare('DELETE FROM tournament_matches WHERE divisionId = ?').run(division.id);
        db.prepare('DELETE FROM tournament_pool_members WHERE poolId IN (SELECT id FROM tournament_pools WHERE divisionId = ?)').run(division.id);
        db.prepare('DELETE FROM tournament_pools WHERE divisionId = ?').run(division.id);

        const poolIds = new Map();
        for (const pool of schedule.pools) {
          const result = db.prepare(`
            INSERT INTO tournament_pools (divisionId, name, roundNumber)
            VALUES (?, ?, ?)
          `).run(division.id, pool.name, pool.roundNumber);
          poolIds.set(pool.key, result.lastInsertRowid);
          for (const registration of pool.registrations) {
            db.prepare(`
              INSERT INTO tournament_pool_members (poolId, registrationId)
              VALUES (?, ?)
            `).run(result.lastInsertRowid, registration.id);
          }
        }

        for (const match of schedule.matches) {
          const segment = segmentForMatch(segments, match);
          db.prepare(`
            INSERT INTO tournament_matches
              (tournamentId, divisionId, segmentId, poolId, stage, roundNumber, position, reg1Id, reg2Id, isBye, winnerId, status, pointsToWin, winByTwo, maxSets, setsToWin)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            t.id,
            division.id,
            segment?.id ?? null,
            match.poolKey ? poolIds.get(match.poolKey) : null,
            match.stage,
            match.roundNumber,
            match.position,
            match.reg1Id,
            match.reg2Id,
            match.isBye ? 1 : 0,
            match.winnerId,
            match.status,
            segment?.pointsToWin ?? division.pointsToWin,
            (segment ? segment.winByTwo : Boolean(division.winByTwo)) ? 1 : 0,
            segment?.maxSets ?? division.maxSets,
            segment?.setsToWin ?? division.setsToWin,
          );
        }

        summaries.push({
          divisionId: division.id,
          divisionName: division.name,
          format: division.format,
          confirmedCount: registrations.length,
          poolCount: schedule.pools.length,
          matchCount: schedule.matches.length,
        });
      }
    });
    runGeneration();
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }

  res.json({
    ok: true,
    divisions: summaries,
  });
});

// PUT /api/tournaments/:id/matches/:matchId/score
router.put('/:id/matches/:matchId/score', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot score a completed tournament.' });

  const match = db.prepare(`
    SELECT *
    FROM tournament_matches
    WHERE id = ? AND tournamentId = ?
  `).get(req.params.matchId, t.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });
  if (match.status === 'cancelled') return res.status(400).json({ error: 'Cannot score a cancelled match.' });
  if (match.isBye === 1 || !match.reg1Id || !match.reg2Id) {
    return res.status(400).json({ error: 'Cannot score a bye or incomplete match.' });
  }

  const score = validateMatchScore(match, req.body?.sets);
  if (score.error) return res.status(400).json({ error: score.error });
  const downstreamImpact = getDownstreamMatchImpact(db, match);
  if (downstreamImpact.totalCount > 0 && !req.body?.confirmDownstreamImpact) {
    return res.status(409).json({
      error: 'Changing this score may invalidate downstream tournament matches.',
      code: 'DOWNSTREAM_MATCHES_EXIST',
      downstreamImpact,
    });
  }
  if (downstreamImpact.startedCount > 0) {
    return res.status(400).json({
      error: 'Cannot rebuild downstream matches because downstream match play has already started.',
      code: 'DOWNSTREAM_PLAY_STARTED',
      downstreamImpact,
    });
  }

  const saveScore = db.transaction(() => {
    const downstreamCleared = req.body?.confirmDownstreamImpact ? clearPendingDownstreamMatches(db, match) : 0;
    db.prepare('DELETE FROM tournament_match_sets WHERE matchId = ?').run(match.id);
    const insertSet = db.prepare(`
      INSERT INTO tournament_match_sets (matchId, setNumber, reg1Score, reg2Score, winnerId)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const set of score.sets) {
      insertSet.run(match.id, set.setNumber, set.reg1Score, set.reg2Score, set.winnerId);
    }
    db.prepare(`
      UPDATE tournament_matches
      SET winnerId = ?, status = 'complete', completedAt = datetime('now')
      WHERE id = ?
    `).run(score.winnerId, match.id);
    const savedSets = db.prepare(`
      SELECT id, matchId, setNumber, reg1Score, reg2Score, winnerId
      FROM tournament_match_sets
      WHERE matchId = ?
      ORDER BY setNumber ASC
    `).all(match.id);
    return { savedSets, downstreamCleared };
  });
  const { savedSets, downstreamCleared } = saveScore();

  res.json({
    ok: true,
    winnerId: score.winnerId,
    sets: savedSets,
    downstreamCleared,
  });
});

// PUT /api/tournaments/:id/matches/:matchId/schedule
router.put('/:id/matches/:matchId/schedule', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot schedule a completed tournament.' });

  const match = db.prepare('SELECT * FROM tournament_matches WHERE id = ? AND tournamentId = ?').get(req.params.matchId, t.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });

  const courtNumber = validateNullablePositiveInteger(req.body?.courtNumber, 'courtNumber');
  if (courtNumber.error) return res.status(400).json({ error: courtNumber.error });
  const scheduledAt = req.body?.scheduledAt === undefined ? undefined : (req.body.scheduledAt || null);
  if (scheduledAt !== undefined && scheduledAt !== null && typeof scheduledAt !== 'string') {
    return res.status(400).json({ error: 'scheduledAt must be a string or null.' });
  }

  const allowedStatuses = ['pending', 'in_progress', 'cancelled'];
  const status = req.body?.status;
  if (status !== undefined) {
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: "status must be 'pending', 'in_progress', or 'cancelled'." });
    }
    if (match.status === 'complete') {
      return res.status(400).json({ error: 'Completed matches cannot be moved back to another status.' });
    }
    if (match.isBye === 1 && status !== 'pending') {
      return res.status(400).json({ error: 'Bye matches cannot be started or cancelled.' });
    }
  }

  const updates = [];
  const params = [];
  if (!courtNumber.unchanged) {
    updates.push('courtNumber = ?');
    params.push(courtNumber.value);
  }
  if (scheduledAt !== undefined) {
    updates.push('scheduledAt = ?');
    params.push(scheduledAt);
  }
  if (status !== undefined) {
    updates.push('status = ?');
    params.push(status);
  }
  if (updates.length === 0) return res.json({ ok: true });
  params.push(match.id);
  db.prepare(`UPDATE tournament_matches SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  res.json({ ok: true });
});

// POST /api/tournaments/:id/divisions/:divId/progress
router.post('/:id/divisions/:divId/progress', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });
  if (t.status === 'complete') return res.status(400).json({ error: 'Cannot progress a completed tournament.' });
  const division = db.prepare(
    'SELECT * FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(req.params.divId, t.id);
  if (!division) return res.status(404).json({ error: 'Division not found.' });

  try {
    const result = progressDivision(db, t.id, division);
    if (result.error) return res.status(400).json({ error: result.error });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/tournaments/:id/registrations
// Organiser: can add any team at any tournament status, auto-confirmed.
// Participant: can only self-register during 'registration' phase, status='pending'.
router.post('/:id/registrations', requireAuth, (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tournament not found.' });

  const isOrganiser = canOrganise(req.user);
  if (!isOrganiser && !canParticipate(req.user)) {
    return res.status(403).json({ error: 'Not authorised.' });
  }
  if (!isOrganiser && t.status !== 'registration') {
    return res.status(400).json({ error: 'Registration is not currently open.' });
  }

  const { divisionId, player1Id, player2Id, user1Id, user2Id, teamName, status: requestedStatus, seed } = req.body || {};
  if (!divisionId) return res.status(400).json({ error: 'divisionId is required.' });

  const div = db.prepare(
    'SELECT * FROM tournament_divisions WHERE id = ? AND tournamentId = ?'
  ).get(divisionId, t.id);
  if (!div) return res.status(404).json({ error: 'Division not found.' });
  const registrationPlayers = isOrganiser
    ? validateRegistrationPlayers(db, { player1Id, player2Id })
    : { player1Id: null, player2Id: null };
  if (registrationPlayers.error) return res.status(400).json({ error: registrationPlayers.error });

  // Non-organisers can only register themselves — ignore any provided player/user IDs
  // and derive player1Id from their linked player profile.
  const effectiveUser1Id = isOrganiser ? (user1Id || null) : req.user.id;
  const effectiveUser2Id = isOrganiser ? (user2Id || null) : null;
  const effectivePlayer1Id = isOrganiser ? registrationPlayers.player1Id : (req.user.linkedPlayerId || null);
  const effectivePlayer2Id = isOrganiser ? registrationPlayers.player2Id : null;

  if (div.type === 'singles' && effectivePlayer2Id) {
    return res.status(400).json({ error: 'Singles divisions cannot have a second player.' });
  }
  if (isOrganiser && requestedStatus && !REGISTRATION_STATUSES.includes(requestedStatus)) {
    return res.status(400).json({ error: 'Invalid status.' });
  }
  const seedValue = validateRegistrationSeed(seed);
  if (seedValue.error) return res.status(400).json({ error: seedValue.error });

  const status = isOrganiser ? (requestedStatus || 'confirmed') : 'pending';
  const registrationSeed = isOrganiser ? seedValue.value : null;

  if (status !== 'withdrawn') {
    const playerConflict = findRegistrationPlayerConflict(db, t.id, div.id, [effectivePlayer1Id, effectivePlayer2Id]);
    if (playerConflict) {
      return res.status(409).json({ error: 'That player is already registered in this division.' });
    }
    const userConflict = findRegistrationUserConflict(db, t.id, div.id, [effectiveUser1Id, effectiveUser2Id]);
    if (userConflict) {
      return res.status(409).json({ error: 'That user is already registered in this division.' });
    }
  }

  const result = db.prepare(`
    INSERT INTO tournament_registrations
      (tournamentId, divisionId, player1Id, player2Id, user1Id, user2Id, teamName, status, seed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    t.id, divisionId,
    effectivePlayer1Id, effectivePlayer2Id,
    effectiveUser1Id, effectiveUser2Id,
    teamName?.trim() || null,
    status,
    registrationSeed
  );
  res.status(201).json({ id: result.lastInsertRowid, status });
});

// PUT /api/tournaments/:id/registrations/:regId — update status/seed/teamName (organiser only)
router.put('/:id/registrations/:regId', requireAuth, (req, res) => {
  if (!canOrganise(req.user)) return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const reg = db.prepare(
    'SELECT * FROM tournament_registrations WHERE id = ? AND tournamentId = ?'
  ).get(req.params.regId, req.params.id);
  if (!reg) return res.status(404).json({ error: 'Registration not found.' });

  const { status, seed, teamName, player1Id, player2Id, user1Id, user2Id } = req.body || {};
  if (status && !REGISTRATION_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Invalid status.' });
  }
  const seedValue = validateRegistrationSeed(seed);
  if (seedValue.error) return res.status(400).json({ error: seedValue.error });
  const registrationPlayers = validateRegistrationPlayers(db, { player1Id, player2Id });
  if (registrationPlayers.error) return res.status(400).json({ error: registrationPlayers.error });
  const candidatePlayer1Id = player1Id !== undefined ? registrationPlayers.player1Id : reg.player1Id;
  const candidatePlayer2Id = player2Id !== undefined ? registrationPlayers.player2Id : reg.player2Id;
  if (candidatePlayer1Id && candidatePlayer2Id && candidatePlayer1Id === candidatePlayer2Id) {
    return res.status(400).json({ error: 'A registration cannot use the same player twice.' });
  }
  const div = db.prepare('SELECT type FROM tournament_divisions WHERE id = ?').get(reg.divisionId);
  if (div?.type === 'singles' && candidatePlayer2Id) {
    return res.status(400).json({ error: 'Singles divisions cannot have a second player.' });
  }
  const candidateStatus = status || reg.status;
  const candidateUser1Id = user1Id !== undefined ? user1Id : reg.user1Id;
  const candidateUser2Id = user2Id !== undefined ? user2Id : reg.user2Id;
  if (candidateStatus !== 'withdrawn') {
    const playerConflict = findRegistrationPlayerConflict(
      db,
      reg.tournamentId,
      reg.divisionId,
      [candidatePlayer1Id, candidatePlayer2Id],
      reg.id,
    );
    if (playerConflict) {
      return res.status(409).json({ error: 'That player is already registered in this division.' });
    }
    const userConflict = findRegistrationUserConflict(
      db,
      reg.tournamentId,
      reg.divisionId,
      [candidateUser1Id, candidateUser2Id],
      reg.id,
    );
    if (userConflict) {
      return res.status(409).json({ error: 'That user is already registered in this division.' });
    }
  }

  db.prepare(`
    UPDATE tournament_registrations
    SET status    = COALESCE(?, status),
        seed      = COALESCE(?, seed),
        teamName  = COALESCE(?, teamName),
        player1Id = COALESCE(?, player1Id),
        player2Id = COALESCE(?, player2Id),
        user1Id   = COALESCE(?, user1Id),
        user2Id   = COALESCE(?, user2Id)
    WHERE id = ?
  `).run(
    status || null,
    seed !== undefined ? seedValue.value : null,
    teamName?.trim() || null,
    player1Id !== undefined ? registrationPlayers.player1Id : null,
    player2Id !== undefined ? registrationPlayers.player2Id : null,
    user1Id ?? null,
    user2Id ?? null,
    reg.id
  );
  res.json({ ok: true });
});

// DELETE /api/tournaments/:id/registrations/:regId
// Organiser: can delete any. Participant: can only withdraw themselves.
router.delete('/:id/registrations/:regId', requireAuth, (req, res) => {
  const db = getDb();
  const reg = db.prepare(
    'SELECT * FROM tournament_registrations WHERE id = ? AND tournamentId = ?'
  ).get(req.params.regId, req.params.id);
  if (!reg) return res.status(404).json({ error: 'Registration not found.' });

  if (!canOrganise(req.user)) {
    if (reg.user1Id !== req.user.id && reg.user2Id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorised.' });
    }
  }

  db.prepare('DELETE FROM tournament_registrations WHERE id = ?').run(reg.id);
  res.json({ ok: true });
});

module.exports = router;
