const express = require('express');
const { getDb } = require('../db');
const { generateRatingMatchups } = require('../utils/matchups');
const { validateIntercourtCourts } = require('../utils/intercourtValidation');
const { notifyLiveRoundPublished } = require('../utils/notificationEvents');
const { syncExistingSessionThreadParticipants } = require('../utils/messages');

const sessionsRouter = express.Router();
const roundsRouter = express.Router();

const VALID_GAME_TYPES = new Set(['skill', 'variety', 'rating', 'development', 'kotc', 'intercourt']);
const PUBLISHABLE_GAME_TYPES = new Set(['skill', 'variety', 'rating', 'development', 'intercourt']);

function requireClub(req, res) {
  if (req.isAllClubs) {
    res.status(403).json({ error: 'Select a specific club to use live rounds.' });
    return false;
  }
  if (!req.clubId) {
    res.status(403).json({ error: 'Your account is not assigned to a club.' });
    return false;
  }
  return true;
}

function requireCoordinator(req, res) {
  if (req.user.role === 'viewer') {
    res.status(403).json({ error: 'Not authorised.' });
    return false;
  }
  return requireClub(req, res);
}

function parsePositiveInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function parseScore(value) {
  const score = Number.parseInt(value, 10);
  return Number.isInteger(score) && score >= 0 && score <= 99 ? score : null;
}

function parseGenerationSettings(round) {
  if (!round?.generationSettings) return null;
  try {
    const parsed = JSON.parse(round.generationSettings);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadActiveSession(db, clubId, userId = null) {
  if (userId) {
    const owned = db.prepare(`
      SELECT s.*, u.username AS ownerUsername
      FROM sessions s
      JOIN session_active_users sau ON sau.sessionId = s.id AND sau.clubId = s.clubId
      LEFT JOIN users u ON u.id = s.ownerUserId
      WHERE s.clubId = ? AND sau.userId = ?
      ORDER BY sau.activatedAt DESC, s.id DESC
      LIMIT 1
    `).get(clubId, userId);
    if (owned) return owned;
  }
  return db.prepare(`
    SELECT s.*, u.username AS ownerUsername
    FROM sessions s
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE s.clubId = ? AND s.isActive = 1 AND s.ownerUserId IS NULL
    ORDER BY s.id DESC
    LIMIT 1
  `).get(clubId);
}

function loadActiveSessionForViewer(db, clubId, linkedPlayerId) {
  return db.prepare(`
    SELECT DISTINCT s.*, u.username AS ownerUsername
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    JOIN sessions s ON s.id = r.sessionId
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE s.clubId = ?
      AND s.isActive = 1
      AND r.status = 'open'
      AND (
        ? IN (c.team1Player1Id, c.team1Player2Id, c.team2Player1Id, c.team2Player2Id)
        OR EXISTS (
          SELECT 1 FROM session_round_sitouts so
          WHERE so.roundId = r.id AND so.playerId = ?
        )
      )
    ORDER BY r.createdAt DESC, r.id DESC
    LIMIT 1
  `).get(clubId, linkedPlayerId, linkedPlayerId);
}

function loadVisibleActiveSession(db, clubId, user) {
  if (user.role !== 'viewer') {
    const ownedSession = loadActiveSession(db, clubId, user.id);
    if (ownedSession) return ownedSession;
  }
  if (user.linkedPlayerId) {
    const assignedSession = loadActiveSessionForViewer(db, clubId, user.linkedPlayerId);
    if (assignedSession) return assignedSession;
  }
  return loadActiveSession(db, clubId, null);
}

function loadSession(db, clubId, sessionId) {
  return db.prepare(`
    SELECT s.*, u.username AS ownerUsername
    FROM sessions s
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE s.clubId = ? AND s.id = ?
    LIMIT 1
  `).get(clubId, sessionId);
}

function requireSessionOwner(req, res, session) {
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return false;
  }
  if (!session.isActive) {
    res.status(400).json({ error: 'Live rounds can only be changed on the active session.' });
    return false;
  }
  return true;
}

function loadRoundWithSession(db, clubId, roundId) {
  return db.prepare(`
    SELECT
      r.*,
      s.clubId,
      s.isActive,
      s.ownerUserId,
      u.username AS ownerUsername,
      s.name AS sessionName
    FROM session_rounds r
    JOIN sessions s ON s.id = r.sessionId
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE r.id = ? AND s.clubId = ?
    LIMIT 1
  `).get(roundId, clubId);
}

function notifyRoundPublishedById(db, req, roundId) {
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!round) return;
  syncExistingSessionThreadParticipants(db, round.sessionId);
  notifyLiveRoundPublished(db, {
    clubId: req.clubId,
    sessionId: round.sessionId,
    sessionName: round.sessionName,
    roundId: round.id,
    roundNumber: round.roundNumber,
  });
}

function requireRoundOwner(req, res, round) {
  if (!round) {
    res.status(404).json({ error: 'Round not found.' });
    return false;
  }
  if (!round.isActive) {
    res.status(400).json({ error: 'Live round is not on the active session.' });
    return false;
  }
  return true;
}

function loadOpenRoundForSession(db, sessionId) {
  return db.prepare(`
    SELECT *
    FROM session_rounds
    WHERE sessionId = ? AND status = 'open'
    ORDER BY roundNumber DESC, id DESC
    LIMIT 1
  `).get(sessionId);
}

function loadLatestRoundForSession(db, sessionId) {
  return db.prepare(`
    SELECT *
    FROM session_rounds
    WHERE sessionId = ?
    ORDER BY roundNumber DESC, id DESC
    LIMIT 1
  `).get(sessionId);
}

function loadManualPendingRatingRoundForSession(db, sessionId) {
  const round = loadLatestRoundForSession(db, sessionId);
  if (!round || round.status !== 'complete' || round.gameType !== 'rating') return null;
  const settings = parseGenerationSettings(round);
  return settings?.ratingSitOutMode === 'manual' ? round : null;
}

function loadPlayersMap(db, clubId, ids) {
  if (ids.length === 0) return new Map();
  const uniqueIds = Array.from(new Set(ids));
  const rows = db.prepare(
    `SELECT id, name, rating FROM players WHERE clubId = ? AND id IN (${uniqueIds.map(() => '?').join(',')})`,
  ).all(clubId, ...uniqueIds);
  return new Map(rows.map((player) => [player.id, player]));
}

function courtPlayerIds(court) {
  return [court.team1Player1Id, court.team1Player2Id, court.team2Player1Id, court.team2Player2Id];
}

function serializeCourt(court, players) {
  const player = (id) => {
    const p = players.get(id);
    return p ? { id: p.id, name: p.name, rating: p.rating } : { id, name: 'Unknown', rating: 0 };
  };
  return {
    id: court.id,
    courtNumber: court.courtNumber,
    matchupNumber: court.matchupNumber ?? 1,
    status: court.status,
    team1Score: court.team1Score,
    team2Score: court.team2Score,
    finalMatchId: court.finalMatchId,
    submittedByUserId: court.submittedByUserId,
    submittedByPlayerId: court.submittedByPlayerId,
    submittedAt: court.submittedAt,
    team1: [player(court.team1Player1Id), player(court.team1Player2Id)],
    team2: [player(court.team2Player1Id), player(court.team2Player2Id)],
  };
}

function buildRoundPayload(db, round, session) {
  const settings = parseGenerationSettings(round);
  const courts = db.prepare(`
    SELECT *
    FROM session_round_courts
    WHERE roundId = ?
    ORDER BY courtNumber ASC, matchupNumber ASC
  `).all(round.id);
  const sitouts = db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ? ORDER BY playerId ASC').all(round.id);
  const ids = [...courts.flatMap(courtPlayerIds), ...sitouts.map((row) => row.playerId)];
  const players = loadPlayersMap(db, session.clubId, ids);
  return {
    session: {
      id: session.id,
      name: session.name,
      ownerUserId: session.ownerUserId,
      ownerUsername: session.ownerUsername ?? null,
    },
    round: {
      id: round.id,
      sessionId: round.sessionId,
      roundNumber: round.roundNumber,
      status: round.status,
      gameType: round.gameType,
      isRanked: round.isRanked,
      autoGenerateNext: round.autoGenerateNext,
      scoreApprovalRequired: round.scoreApprovalRequired ?? 0,
      ratingSitOutMode: round.gameType === 'rating' ? settings?.ratingSitOutMode ?? 'auto' : null,
      fixedPairIds: round.gameType === 'variety' ? settings?.fixedPairIds ?? [] : [],
      generationPlayerIds: round.gameType === 'variety' ? settings?.activePlayerIds ?? [] : [],
      createdAt: round.createdAt,
      completedAt: round.completedAt,
      submittedCourts: courts.filter((court) => court.status === 'submitted').length,
      totalCourts: courts.length,
      courts: courts.map((court) => serializeCourt(court, players)),
      sittingOut: sitouts.map((row) => players.get(row.playerId)).filter(Boolean),
    },
  };
}

function buildSitOutCountsForNextRound(db, completedRound, settings) {
  const sitOutCounts = {};
  const storedCounts = settings?.sitOutCounts && typeof settings.sitOutCounts === 'object' && !Array.isArray(settings.sitOutCounts)
    ? settings.sitOutCounts
    : {};
  for (const [id, count] of Object.entries(storedCounts)) {
    const playerId = parsePositiveInt(id);
    if (playerId) sitOutCounts[playerId] = Math.max(0, Number.parseInt(count, 10) || 0);
  }
  const currentSitouts = db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(completedRound.id);
  for (const sitout of currentSitouts) {
    sitOutCounts[sitout.playerId] = (sitOutCounts[sitout.playerId] ?? 0) + 1;
  }
  return sitOutCounts;
}

function resolveActivePlayerIds(settings) {
  return Array.isArray(settings?.activePlayerIds)
    ? Array.from(new Set(settings.activePlayerIds.map(parsePositiveInt).filter(Boolean)))
    : [];
}

function resolveCourtCount(settings, activePlayerCount) {
  return Math.max(1, Math.min(
    Number.parseInt(settings?.courtCount, 10) || Math.floor(activePlayerCount / 4),
    Math.floor(activePlayerCount / 4),
  ));
}

function buildRatingNextPayload(db, session, round) {
  const settings = parseGenerationSettings(round);
  const activePlayerIds = resolveActivePlayerIds(settings);
  if (activePlayerIds.length < 4) {
    return { payload: null, error: 'Cannot prepare the next Rating round because fewer than 4 active players are saved on this round.' };
  }
  const players = db.prepare(
    `SELECT id, name, rating FROM players WHERE clubId = ? AND id IN (${activePlayerIds.map(() => '?').join(',')})`,
  ).all(session.clubId, ...activePlayerIds);
  if (players.length !== activePlayerIds.length) {
    return { payload: null, error: 'Cannot prepare the next Rating round because one or more active players are no longer in this club.' };
  }
  const courtCount = resolveCourtCount(settings, activePlayerIds.length);
  const sitOutCounts = buildSitOutCountsForNextRound(db, round, settings);
  const lastSitOutIds = new Set(
    db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(round.id).map((row) => row.playerId),
  );
  return {
    payload: {
      activePlayers: players
        .map((player) => ({
          ...player,
          sitOutCount: sitOutCounts[player.id] ?? 0,
          satOutLastRound: lastSitOutIds.has(player.id),
        }))
        .sort((a, b) => {
          if (a.satOutLastRound !== b.satOutLastRound) return a.satOutLastRound ? 1 : -1;
          const countDiff = a.sitOutCount - b.sitOutCount;
          if (countDiff !== 0) return countDiff;
          return b.rating - a.rating || a.name.localeCompare(b.name);
        }),
      requiredSitOutCount: activePlayerIds.length - courtCount * 4,
      completedRoundId: round.id,
    },
    error: null,
  };
}

function cleanSettings(settings, playerIds, courtCount) {
  const safe = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const activePlayerIds = Array.isArray(safe.activePlayerIds)
    ? safe.activePlayerIds.map(parsePositiveInt).filter(Boolean)
    : playerIds;
  const uniqueActivePlayerIds = Array.from(new Set(activePlayerIds));
  const developmentSkillGap = Number.parseFloat(safe.developmentSkillGap);
  const intercourtGroupSize = [4, 5, 6].includes(Number(safe.intercourtGroupSize))
    ? Number(safe.intercourtGroupSize) : undefined;
  const intercourtGroupingMode = safe.intercourtGroupingMode === 'skilled' ? 'skilled'
    : safe.intercourtGroupingMode === 'random' ? 'random' : undefined;
  const fixedPairIds = [];
  const usedFixedPairPlayers = new Set();
  if (Array.isArray(safe.fixedPairIds)) {
    for (const pair of safe.fixedPairIds) {
      const ids = Array.isArray(pair)
        ? Array.from(new Set(pair.map(parsePositiveInt).filter(Boolean))).sort((a, b) => a - b)
        : [];
      if (ids.length !== 2 || ids.some((id) => usedFixedPairPlayers.has(id))) continue;
      ids.forEach((id) => usedFixedPairPlayers.add(id));
      fixedPairIds.push(ids);
    }
  }
  return {
    activePlayerIds: uniqueActivePlayerIds,
    sitOutCounts: safe.sitOutCounts && typeof safe.sitOutCounts === 'object' && !Array.isArray(safe.sitOutCounts)
      ? Object.fromEntries(Object.entries(safe.sitOutCounts).map(([id, count]) => [String(parsePositiveInt(id) ?? id), Math.max(0, Number.parseInt(count, 10) || 0)]))
      : {},
    courtCount,
    developmentSkillGap: Number.isFinite(developmentSkillGap) ? Math.max(0, developmentSkillGap) : 3,
    developmentBalanceMode: safe.developmentBalanceMode === 'random' ? 'random' : 'balanced',
    ratingSitOutMode: safe.ratingSitOutMode === 'manual' ? 'manual' : 'auto',
    fixedPairIds,
    ...(intercourtGroupingMode !== undefined ? { intercourtGroupingMode } : {}),
    ...(intercourtGroupSize !== undefined ? { intercourtGroupSize } : {}),
  };
}

function validatePublishPayload(db, clubId, payload) {
  const courts = Array.isArray(payload?.courts) ? payload.courts : null;
  if (!courts || courts.length === 0) throw new Error('At least one court is required.');
  if (courts.length > 256) throw new Error('Too many courts in one round.');

  const isIntercourt = payload?.gameType === 'intercourt';

  const safeCourts = courts.map((court, idx) => {
    const courtNumber = parsePositiveInt(court?.courtNumber) ?? idx + 1;
    const matchupNumber = Number.isInteger(court?.matchupNumber) && court.matchupNumber > 0
      ? court.matchupNumber : 1;
    const team1 = Array.isArray(court?.team1) ? court.team1.map(parsePositiveInt) : [];
    const team2 = Array.isArray(court?.team2) ? court.team2.map(parsePositiveInt) : [];
    if (team1.length !== 2 || team1.some((id) => !id) || team2.length !== 2 || team2.some((id) => !id)) {
      throw new Error('Each court must have exactly two players per team.');
    }
    return { courtNumber, matchupNumber, team1, team2 };
  });
  let physicalCourtCount = safeCourts.length;

  if (isIntercourt) {
    physicalCourtCount = validateIntercourtCourts(safeCourts).physicalCourtCount;
  } else {
    const courtNumbers = safeCourts.map((court) => court.courtNumber);
    if (new Set(courtNumbers).size !== courtNumbers.length) throw new Error('Court numbers must be unique.');
    const playerIds = safeCourts.flatMap((court) => [...court.team1, ...court.team2]);
    if (new Set(playerIds).size !== playerIds.length) throw new Error('A player can only appear on one court.');
  }

  const sittingOutIds = Array.isArray(payload?.sittingOutIds)
    ? payload.sittingOutIds.map(parsePositiveInt).filter(Boolean)
    : [];
  if (new Set(sittingOutIds).size !== sittingOutIds.length) throw new Error('Sitting-out players must be unique.');

  const allPlayerIds = safeCourts.flatMap((court) => [...court.team1, ...court.team2]);
  const uniquePlayerIds = Array.from(new Set(allPlayerIds));
  const overlap = sittingOutIds.find((id) => uniquePlayerIds.includes(id));
  if (overlap) throw new Error('A player cannot be both playing and sitting out.');

  const allIds = [...uniquePlayerIds, ...sittingOutIds];
  const players = loadPlayersMap(db, clubId, allIds);
  if (players.size !== new Set(allIds).size) throw new Error('All players must exist in this club.');

  if (!VALID_GAME_TYPES.has(payload?.gameType)) throw new Error('Invalid game type.');
  if (!PUBLISHABLE_GAME_TYPES.has(payload.gameType)) throw new Error(`Live rounds do not support ${payload.gameType} mode yet.`);
  const gameType = payload.gameType;
  const autoGenerateNext = payload?.autoGenerateNext ? 1 : 0;
  const scoreApprovalRequired = payload?.scoreApprovalRequired ? 1 : 0;
  const generationSettings = cleanSettings(payload?.generationSettings, allIds, physicalCourtCount);
  const unknownActive = generationSettings.activePlayerIds.find((id) => !players.has(id));
  if (unknownActive) throw new Error('Auto-generation players must exist in this club.');
  const activeSet = new Set(generationSettings.activePlayerIds);
  const unknownFixedPairPlayer = generationSettings.fixedPairIds
    .flat()
    .find((id) => !activeSet.has(id));
  if (unknownFixedPairPlayer) throw new Error('Locked-pair players must be active in this round.');

  const canAutoGenerate = ['skill', 'variety', 'development', 'rating', 'intercourt'].includes(gameType);
  return {
    courts: safeCourts,
    sittingOutIds,
    gameType,
    isRanked: payload?.isRanked ? 1 : 0,
    autoGenerateNext: canAutoGenerate ? autoGenerateNext : 0,
    scoreApprovalRequired,
    generationSettings,
  };
}

function nextQueueOrder(db, sessionId) {
  return (db.prepare('SELECT MAX(queueOrder) AS n FROM queued_session_rounds WHERE sessionId = ?').get(sessionId).n ?? 0) + 1;
}

function buildQueuedRoundPayload(db, queuedRound, clubId) {
  const courts = db.prepare(`
    SELECT *
    FROM queued_session_round_courts
    WHERE queuedRoundId = ?
    ORDER BY courtNumber ASC, matchupNumber ASC
  `).all(queuedRound.id);
  const sitouts = db.prepare('SELECT playerId FROM queued_session_round_sitouts WHERE queuedRoundId = ? ORDER BY playerId ASC').all(queuedRound.id);
  const ids = [...courts.flatMap(courtPlayerIds), ...sitouts.map((row) => row.playerId)];
  const players = loadPlayersMap(db, clubId, ids);
  return {
    id: queuedRound.id,
    sessionId: queuedRound.sessionId,
    queueOrder: queuedRound.queueOrder,
    status: queuedRound.status,
    gameType: queuedRound.gameType,
    isRanked: queuedRound.isRanked,
    scoreApprovalRequired: queuedRound.scoreApprovalRequired ?? 0,
    createdAt: queuedRound.createdAt,
    publishedAt: queuedRound.publishedAt,
    publishedRoundId: queuedRound.publishedRoundId,
    courts: courts.map((court) => serializeCourt({ ...court, status: 'pending', team1Score: null, team2Score: null, finalMatchId: null, submittedByUserId: null, submittedByPlayerId: null, submittedAt: null }, players)),
    sittingOut: sitouts.map((row) => players.get(row.playerId)).filter(Boolean),
  };
}

function insertQueuedRoundInTx(db, req, sessionId, validated) {
  const queued = db.prepare(`
    INSERT INTO queued_session_rounds
      (sessionId, queueOrder, gameType, isRanked, autoGenerateNext, scoreApprovalRequired, generationSettings, createdByUserId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sessionId,
    nextQueueOrder(db, sessionId),
    validated.gameType,
    validated.isRanked,
    validated.autoGenerateNext,
    validated.scoreApprovalRequired,
    JSON.stringify(validated.generationSettings),
    req.user.id,
  );
  const insertCourt = db.prepare(`
    INSERT INTO queued_session_round_courts
      (queuedRoundId, courtNumber, matchupNumber, team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const court of validated.courts) {
    insertCourt.run(
      queued.lastInsertRowid,
      court.courtNumber,
      court.matchupNumber ?? 1,
      court.team1[0], court.team1[1],
      court.team2[0], court.team2[1],
    );
  }
  const insertSitout = db.prepare('INSERT INTO queued_session_round_sitouts (queuedRoundId, playerId) VALUES (?, ?)');
  for (const playerId of validated.sittingOutIds) insertSitout.run(queued.lastInsertRowid, playerId);
  return queued.lastInsertRowid;
}

function publishQueuedRoundInTx(db, req, queuedRound) {
  const existingOpen = loadOpenRoundForSession(db, queuedRound.sessionId);
  if (existingOpen) throw new Error('This session already has an open live round.');
  const courts = db.prepare(`
    SELECT *
    FROM queued_session_round_courts
    WHERE queuedRoundId = ?
    ORDER BY courtNumber ASC, matchupNumber ASC
  `).all(queuedRound.id);
  if (courts.length === 0) throw new Error('Queued round has no courts.');
  const sitouts = db.prepare('SELECT playerId FROM queued_session_round_sitouts WHERE queuedRoundId = ?').all(queuedRound.id);
  const nextRoundNumber = (db.prepare('SELECT MAX(roundNumber) AS n FROM session_rounds WHERE sessionId = ?').get(queuedRound.sessionId).n ?? 0) + 1;
  const round = db.prepare(`
    INSERT INTO session_rounds
      (sessionId, roundNumber, gameType, isRanked, autoGenerateNext, scoreApprovalRequired, generationSettings, createdByUserId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    queuedRound.sessionId,
    nextRoundNumber,
    queuedRound.gameType,
    queuedRound.isRanked,
    queuedRound.autoGenerateNext,
    queuedRound.scoreApprovalRequired ?? 0,
    queuedRound.generationSettings,
    req.user.id,
  );
  const insertCourt = db.prepare(`
    INSERT INTO session_round_courts
      (roundId, courtNumber, matchupNumber, team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const court of courts) {
    insertCourt.run(
      round.lastInsertRowid,
      court.courtNumber,
      court.matchupNumber ?? 1,
      court.team1Player1Id,
      court.team1Player2Id,
      court.team2Player1Id,
      court.team2Player2Id,
    );
  }
  const insertSitout = db.prepare('INSERT INTO session_round_sitouts (roundId, playerId) VALUES (?, ?)');
  for (const sitout of sitouts) insertSitout.run(round.lastInsertRowid, sitout.playerId);
  db.prepare(`
    UPDATE queued_session_rounds
    SET status = 'published', publishedRoundId = ?, publishedAt = datetime('now')
    WHERE id = ?
  `).run(round.lastInsertRowid, queuedRound.id);
  return round.lastInsertRowid;
}

function publishNextQueuedRoundInTx(db, req, sessionId) {
  const queuedRound = db.prepare(`
    SELECT *
    FROM queued_session_rounds
    WHERE sessionId = ? AND status = 'queued'
    ORDER BY queueOrder ASC, id ASC
    LIMIT 1
  `).get(sessionId);
  return queuedRound ? publishQueuedRoundInTx(db, req, queuedRound) : null;
}

function insertManualRatingNextRound(db, req, completedRound, settings, explicitSitOutIds) {
  const activePlayerIds = resolveActivePlayerIds(settings);
  if (activePlayerIds.length < 4) throw new Error('Cannot generate Rating round: not enough active players.');
  const players = db.prepare(
    `SELECT * FROM players WHERE clubId = ? AND id IN (${activePlayerIds.map(() => '?').join(',')})`,
  ).all(req.clubId, ...activePlayerIds);
  if (players.length !== activePlayerIds.length) throw new Error('Cannot generate Rating round: one or more players are no longer in this club.');

  const courtCount = resolveCourtCount(settings, activePlayerIds.length);
  const requiredSitOutCount = activePlayerIds.length - courtCount * 4;
  if (!Array.isArray(explicitSitOutIds)) throw new Error('Sitting-out players must be provided as a list.');
  const sitOutIds = explicitSitOutIds.map(parsePositiveInt).filter(Boolean);
  if (sitOutIds.length !== explicitSitOutIds.length) throw new Error('Sitting-out players must be valid player IDs.');
  if (new Set(sitOutIds).size !== sitOutIds.length) throw new Error('Sitting-out players must be unique.');
  if (sitOutIds.length !== requiredSitOutCount) throw new Error(`Choose exactly ${requiredSitOutCount} player${requiredSitOutCount === 1 ? '' : 's'} to sit out.`);
  const activeSet = new Set(activePlayerIds);
  if (sitOutIds.some((id) => !activeSet.has(id))) throw new Error('Sitting-out players must be active in this round.');

  const sitOutCounts = buildSitOutCountsForNextRound(db, completedRound, settings);
  const generated = generateRatingMatchups(players, sitOutCounts, courtCount, sitOutIds);
  if (generated.courts.length === 0) throw new Error('Cannot generate an empty Rating round.');

  const existingOpen = db.prepare("SELECT id FROM session_rounds WHERE sessionId = ? AND status = 'open' LIMIT 1").get(completedRound.sessionId);
  if (existingOpen) throw new Error('Cannot generate Rating round: an open round already exists.');
  const nextRoundNumber = (db.prepare('SELECT MAX(roundNumber) AS n FROM session_rounds WHERE sessionId = ?').get(completedRound.sessionId).n ?? 0) + 1;
  const nextSettings = {
    ...settings,
    activePlayerIds,
    sitOutCounts,
    // Preserve the configured capacity while attendance temporarily drops.
    courtCount: Math.max(courtCount, Number.parseInt(settings.courtCount, 10) || 0),
    ratingSitOutMode: 'manual',
  };
  const round = db.prepare(`
    INSERT INTO session_rounds
      (sessionId, roundNumber, gameType, isRanked, autoGenerateNext, scoreApprovalRequired, generationSettings, createdByUserId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    completedRound.sessionId,
    nextRoundNumber,
    completedRound.gameType,
    completedRound.isRanked,
    completedRound.autoGenerateNext,
    completedRound.scoreApprovalRequired ?? 0,
    JSON.stringify(nextSettings),
    req.user.id,
  );
  const insertCourt = db.prepare(`
    INSERT INTO session_round_courts
      (roundId, courtNumber, matchupNumber, team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const court of generated.courts) {
    insertCourt.run(
      round.lastInsertRowid,
      court.courtNumber,
      court.matchupNumber ?? 1,
      court.team1[0].id,
      court.team1[1].id,
      court.team2[0].id,
      court.team2[1].id,
    );
  }
  const insertSitout = db.prepare('INSERT INTO session_round_sitouts (roundId, playerId) VALUES (?, ?)');
  for (const player of generated.sittingOut) insertSitout.run(round.lastInsertRowid, player.id);
  return round.lastInsertRowid;
}

sessionsRouter.get('/active/round-board', (req, res) => {
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = loadVisibleActiveSession(db, req.clubId, req.user);
  if (!session) return res.json({ status: 'none', session: null, round: null });
  const round = loadOpenRoundForSession(db, session.id);
  if (!round) {
    if (req.user.role !== 'viewer') {
      const pendingRound = loadManualPendingRatingRoundForSession(db, session.id);
      if (pendingRound) {
        const ratingNext = buildRatingNextPayload(db, session, pendingRound);
        return res.json({
          status: 'rating_manual_pending',
          ...buildRoundPayload(db, pendingRound, session),
          ratingNext: ratingNext.payload,
          ratingNextError: ratingNext.error,
        });
      }
    }
    return res.json({ status: 'none', session, round: null });
  }
  res.json({ status: 'open', ...buildRoundPayload(db, round, session) });
});

sessionsRouter.get('/active/my-round', (req, res) => {
  if (!requireClub(req, res)) return;
  if (!req.user.linkedPlayerId) return res.json({ status: 'no_player_linked', session: null, round: null, assignment: null });
  const db = getDb();
  const session = loadActiveSessionForViewer(db, req.clubId, req.user.linkedPlayerId)
    || (req.user.role !== 'viewer' ? loadActiveSession(db, req.clubId, req.user.id) : null)
    || loadActiveSession(db, req.clubId, null);
  if (!session) return res.json({ status: 'none', session: null, round: null, assignment: null });
  const round = loadOpenRoundForSession(db, session.id);
  if (!round) return res.json({ status: 'none', session, round: null, assignment: null });

  const court = db.prepare(`
    SELECT *
    FROM session_round_courts
    WHERE roundId = ?
      AND ? IN (team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id)
    LIMIT 1
  `).get(round.id, req.user.linkedPlayerId);
  const payload = buildRoundPayload(db, round, session);
  if (court) {
    const assignment = payload.round.courts.find((c) => c.id === court.id);
    return res.json({ status: 'assigned', ...payload, assignment });
  }

  const sitout = db.prepare('SELECT 1 FROM session_round_sitouts WHERE roundId = ? AND playerId = ?').get(round.id, req.user.linkedPlayerId);
  res.json({ status: sitout ? 'sitting_out' : 'not_in_round', ...payload, assignment: null });
});

sessionsRouter.post('/:id/rounds', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) return res.status(400).json({ error: 'Invalid session.' });
  const db = getDb();
  const session = loadSession(db, req.clubId, sessionId);
  if (!requireSessionOwner(req, res, session)) return;

  let validated;
  try {
    validated = validatePublishPayload(db, req.clubId, req.body || {});
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid round.' });
  }

  try {
    const roundId = db.transaction(() => {
      const lockedSession = loadSession(db, req.clubId, sessionId);
      if (!lockedSession) throw new Error('Session not found.');
      if (!lockedSession.isActive) throw new Error('Live rounds can only be changed on the active session.');
      const existingOpen = loadOpenRoundForSession(db, sessionId);
      if (existingOpen) throw new Error('This session already has an open live round.');
      const nextRoundNumber = (db.prepare('SELECT MAX(roundNumber) AS n FROM session_rounds WHERE sessionId = ?').get(sessionId).n ?? 0) + 1;
      const round = db.prepare(`
        INSERT INTO session_rounds
          (sessionId, roundNumber, gameType, isRanked, autoGenerateNext, scoreApprovalRequired, generationSettings, createdByUserId)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sessionId,
        nextRoundNumber,
        validated.gameType,
        validated.isRanked,
        validated.autoGenerateNext,
        validated.scoreApprovalRequired,
        JSON.stringify(validated.generationSettings),
        req.user.id,
      );
      const insertCourt = db.prepare(`
        INSERT INTO session_round_courts
          (roundId, courtNumber, matchupNumber, team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const court of validated.courts) {
        insertCourt.run(
          round.lastInsertRowid,
          court.courtNumber,
          court.matchupNumber ?? 1,
          court.team1[0], court.team1[1],
          court.team2[0], court.team2[1],
        );
      }
      const insertSitout = db.prepare('INSERT INTO session_round_sitouts (roundId, playerId) VALUES (?, ?)');
      for (const playerId of validated.sittingOutIds) insertSitout.run(round.lastInsertRowid, playerId);
      return round.lastInsertRowid;
    })();
    const round = db.prepare('SELECT * FROM session_rounds WHERE id = ?').get(roundId);
    notifyRoundPublishedById(db, req, roundId);
    res.json({ ok: true, status: 'open', ...buildRoundPayload(db, round, session) });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to publish round.' });
  }
});

sessionsRouter.get('/:id/queued-rounds', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) return res.status(400).json({ error: 'Invalid session.' });
  const db = getDb();
  const session = loadSession(db, req.clubId, sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const queued = db.prepare(`
    SELECT *
    FROM queued_session_rounds
    WHERE sessionId = ?
    ORDER BY queueOrder ASC, id ASC
  `).all(sessionId);
  res.json(queued.map((round) => buildQueuedRoundPayload(db, round, req.clubId)));
});

sessionsRouter.post('/:id/queued-rounds', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) return res.status(400).json({ error: 'Invalid session.' });
  const db = getDb();
  const session = loadSession(db, req.clubId, sessionId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  let validated;
  try {
    validated = validatePublishPayload(db, req.clubId, req.body || {});
    validated.autoGenerateNext = 0;
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid queued round.' });
  }

  try {
    const queuedRoundId = db.transaction(() => insertQueuedRoundInTx(db, req, sessionId, validated))();
    const queuedRound = db.prepare('SELECT * FROM queued_session_rounds WHERE id = ?').get(queuedRoundId);
    res.json({ ok: true, queuedRound: buildQueuedRoundPayload(db, queuedRound, req.clubId) });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to queue round.' });
  }
});

sessionsRouter.post('/:id/queued-rounds/publish-next', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const sessionId = parsePositiveInt(req.params.id);
  if (!sessionId) return res.status(400).json({ error: 'Invalid session.' });
  const db = getDb();
  const session = loadSession(db, req.clubId, sessionId);
  if (!requireSessionOwner(req, res, session)) return;

  try {
    const roundId = db.transaction(() => {
      const lockedSession = loadSession(db, req.clubId, sessionId);
      if (!lockedSession) throw new Error('Session not found.');
      if (!lockedSession.isActive) throw new Error('Queue can only be published after the session is live.');
      return publishNextQueuedRoundInTx(db, req, sessionId);
    })();
    if (!roundId) return res.status(404).json({ error: 'No queued rounds are waiting.' });
    const round = db.prepare('SELECT * FROM session_rounds WHERE id = ?').get(roundId);
    notifyRoundPublishedById(db, req, roundId);
    res.json({ ok: true, status: 'open', ...buildRoundPayload(db, round, session) });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to publish queued round.' });
  }
});

roundsRouter.post('/:roundId/rating-next', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = parsePositiveInt(req.params.roundId);
  if (!roundId) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!requireRoundOwner(req, res, round)) return;
  if (round.gameType !== 'rating') return res.status(400).json({ error: 'Only Rating rounds can use this endpoint.' });
  if (round.status !== 'complete') return res.status(400).json({ error: 'Only completed Rating rounds can generate a manual next round.' });
  const settings = parseGenerationSettings(round);
  if (settings?.ratingSitOutMode !== 'manual') return res.status(400).json({ error: 'This Rating round is not waiting for manual sit-outs.' });

  try {
    const nextRoundId = db.transaction(() => {
      const lockedRound = loadRoundWithSession(db, req.clubId, roundId);
      if (!lockedRound) throw new Error('Round not found.');
      if (!lockedRound.isActive) throw new Error('Live round is not on the active session.');
      if (lockedRound.gameType !== 'rating') throw new Error('Only Rating rounds can use this endpoint.');
      if (lockedRound.status !== 'complete') throw new Error('Only completed Rating rounds can generate a manual next round.');
      const lockedSettings = parseGenerationSettings(lockedRound);
      if (lockedSettings?.ratingSitOutMode !== 'manual') throw new Error('This Rating round is not waiting for manual sit-outs.');
      return insertManualRatingNextRound(db, req, lockedRound, lockedSettings, req.body?.sitOutIds ?? []);
    })();
    const nextRound = db.prepare('SELECT * FROM session_rounds WHERE id = ?').get(nextRoundId);
    const session = loadSession(db, req.clubId, nextRound.sessionId);
    notifyRoundPublishedById(db, req, nextRoundId);
    res.json({ ok: true, status: 'open', ...buildRoundPayload(db, nextRound, session) });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to generate next Rating round.' });
  }
});

// Pairs are inputs for the next generation, never edits to published courts.
roundsRouter.put('/:roundId/locked-pairs', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = Number(req.params.roundId);
  if (!Number.isSafeInteger(roundId) || roundId <= 0) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  try {
    const fixedPairIds = db.transaction(() => {
      const round = loadRoundWithSession(db, req.clubId, roundId);
      if (!round) throw httpError(404, 'Round not found.');
      if (!round.isActive || round.status !== 'open') {
        throw httpError(409, 'The live round has changed. Refresh and edit the next round’s pairs again.');
      }
      if (round.gameType !== 'variety') throw httpError(400, 'Locked pairs are only available for Variety rounds.');
      const settings = parseGenerationSettings(round);
      if (!Array.isArray(settings?.activePlayerIds)) throw httpError(409, 'Generation settings are unavailable.');
      const normalize = (value) => {
        if (!Array.isArray(value) || value.length > Math.floor(settings.activePlayerIds.length / 2)) {
          throw httpError(400, 'Provide a valid list of locked pairs.');
        }
        const used = new Set();
        return value.map((pair) => {
          if (!Array.isArray(pair) || pair.length !== 2 || pair.some((id) => !Number.isSafeInteger(id) || id <= 0 || used.has(id)) || pair[0] === pair[1]) {
            throw httpError(400, 'Each pair needs two different players, and each player can belong to only one pair.');
          }
          pair.forEach((id) => used.add(id));
          return [...pair].sort((a, b) => a - b);
        }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      };
      const pairs = normalize(req.body?.fixedPairIds);
      const expected = normalize(req.body?.expectedFixedPairIds);
      const current = normalize(settings.fixedPairIds ?? []);
      if (JSON.stringify(expected) !== JSON.stringify(current)) {
        throw httpError(409, 'Locked pairs were changed elsewhere. Refresh and review them before saving again.');
      }
      const activeIds = new Set(settings.activePlayerIds);
      const ids = pairs.flat();
      const players = loadPlayersMap(db, req.clubId, ids);
      if (ids.some((id) => !activeIds.has(id) || !players.has(id))) {
        throw httpError(400, 'Choose players from this live round’s active roster.');
      }
      db.prepare('UPDATE session_rounds SET generationSettings = ? WHERE id = ?')
        .run(JSON.stringify({ ...settings, fixedPairIds: pairs }), roundId);
      return pairs;
    })();
    res.json({ ok: true, roundId, fixedPairIds });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Could not save locked pairs.' });
  }
});

roundsRouter.put('/:roundId/auto-generate', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = parsePositiveInt(req.params.roundId);
  if (!roundId) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!requireRoundOwner(req, res, round)) return;
  if (round.status !== 'open') return res.status(400).json({ error: 'Only open rounds can be changed.' });
  const enabled = req.body?.autoGenerateNext ? 1 : 0;
  try {
    db.transaction(() => {
      const lockedRound = loadRoundWithSession(db, req.clubId, roundId);
      if (!lockedRound) throw new Error('Round not found.');
      if (!lockedRound.isActive) throw new Error('Live round is not on the active session.');
      if (lockedRound.status !== 'open') throw new Error('Only open rounds can be changed.');
      if (enabled && !['skill', 'variety', 'development', 'rating', 'intercourt'].includes(lockedRound.gameType)) {
        throw new Error('Auto-generation currently supports skill, variety, development, rating, and intercourt rounds only.');
      }
      db.prepare('UPDATE session_rounds SET autoGenerateNext = ? WHERE id = ?').run(enabled, roundId);
    })();
    res.json({ ok: true, autoGenerateNext: enabled });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to update auto-generate.' });
  }
});

roundsRouter.put('/:roundId/score-approval', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = parsePositiveInt(req.params.roundId);
  if (!roundId) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!requireRoundOwner(req, res, round)) return;
  if (round.status !== 'open') return res.status(400).json({ error: 'Only open rounds can be changed.' });
  const enabled = req.body?.scoreApprovalRequired ? 1 : 0;
  try {
    db.transaction(() => {
      const lockedRound = loadRoundWithSession(db, req.clubId, roundId);
      if (!lockedRound) throw new Error('Round not found.');
      if (!lockedRound.isActive) throw new Error('Live round is not on the active session.');
      if (lockedRound.status !== 'open') throw new Error('Only open rounds can be changed.');
      db.prepare('UPDATE session_rounds SET scoreApprovalRequired = ? WHERE id = ?').run(enabled, roundId);
    })();
    res.json({ ok: true, scoreApprovalRequired: enabled });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to update score approval.' });
  }
});

roundsRouter.post('/:roundId/cancel', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = parsePositiveInt(req.params.roundId);
  if (!roundId) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!requireRoundOwner(req, res, round)) return;
  if (round.status !== 'open') return res.status(400).json({ error: 'Only open rounds can be cancelled.' });
  try {
    db.transaction(() => {
      const lockedRound = loadRoundWithSession(db, req.clubId, roundId);
      if (!lockedRound) throw new Error('Round not found.');
      if (!lockedRound.isActive) throw new Error('Live round is not on the active session.');
      if (lockedRound.status !== 'open') throw new Error('Only open rounds can be cancelled.');
      db.prepare("UPDATE session_rounds SET status = 'cancelled', completedAt = datetime('now') WHERE id = ?").run(roundId);
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to cancel round.' });
  }
});

module.exports = {
  sessionsRouter,
  roundsRouter,
  validatePublishPayload,
  parseScore,
  requireClub,
  requireCoordinator,
  requireRoundOwner,
  httpError,
  loadRoundWithSession,
  loadPlayersMap,
  serializeCourt,
  publishNextQueuedRoundInTx,
};
