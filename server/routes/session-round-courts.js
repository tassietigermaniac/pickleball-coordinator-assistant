const express = require('express');
const { getDb } = require('../db');
const { recordMatchInTx } = require('../utils/recordMatch');
const { avoidRepeatSitOuts, generateDevelopmentMatchups, generateIntercourtMatchups, generateRatingMatchups, generateSkillMatchups, generateVarietyMatchups, loadSessionPairHistory } = require('../utils/matchups');
const {
  notifyAutoGenerateFailed,
  notifyLiveRoundPublished,
  notifyScoreApprovalNeeded,
  notifyScoreApproved,
  resolveScoreApprovalNeeded,
} = require('../utils/notificationEvents');
const {
  roundsRouter,
  loadRoundWithSession,
  loadPlayersMap,
  parseScore,
  requireClub,
  requireCoordinator,
  requireRoundOwner,
  httpError,
  publishNextQueuedRoundInTx,
} = require('./session-rounds');

const router = express.Router();

function parsePositiveInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function loadCourtWithRound(db, clubId, courtId) {
  return db.prepare(`
    SELECT
      c.*,
      r.sessionId,
      r.roundNumber,
      r.status AS roundStatus,
      r.gameType,
      r.isRanked,
      r.autoGenerateNext,
      r.scoreApprovalRequired,
      r.generationSettings,
      s.clubId,
      s.isActive,
      s.ownerUserId,
      u.username AS ownerUsername
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    JOIN sessions s ON s.id = r.sessionId
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE c.id = ? AND s.clubId = ?
    LIMIT 1
  `).get(courtId, clubId);
}

function teamIds(court, team) {
  return team === 1
    ? [court.team1Player1Id, court.team1Player2Id]
    : [court.team2Player1Id, court.team2Player2Id];
}

function courtPlayerIds(court) {
  return [...teamIds(court, 1), ...teamIds(court, 2)];
}

function recordAudit(db, req, matchId) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  const players = db.prepare(`
    SELECT mp.playerId, mp.team, mp.ratingBefore, mp.ratingDelta, p.name AS playerName
    FROM match_players mp
    LEFT JOIN players p ON p.id = mp.playerId
    WHERE mp.matchId = ?
    ORDER BY mp.team ASC, p.name COLLATE NOCASE ASC
  `).all(matchId);
  db.prepare(`
    INSERT INTO match_audit_events
      (matchId, clubId, actorUserId, actorUsername, action, beforeJson, afterJson)
    VALUES (?, ?, ?, ?, 'create', NULL, ?)
  `).run(
    matchId,
    req.clubId,
    req.user.id,
    req.user.username,
    JSON.stringify({
      matchId,
      team1Score: match.team1Score,
      team2Score: match.team2Score,
      sessionId: match.sessionId,
      sessionName: null,
      courtNumber: match.courtNumber,
      isRanked: match.isRanked,
      gameType: match.gameType,
      clubId: match.clubId,
      playedAt: match.playedAt,
      players: players.map((player) => ({
        playerId: player.playerId,
        playerName: player.playerName ?? 'Unknown',
        team: player.team,
        ratingBefore: player.ratingBefore,
        ratingDelta: player.ratingDelta,
      })),
    }),
  );
}

function parseGenerationSettings(round) {
  if (!round.generationSettings) return null;
  try {
    const parsed = JSON.parse(round.generationSettings);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadRoundCourts(db, roundId) {
  return db.prepare(`
    SELECT *
    FROM session_round_courts
    WHERE roundId = ?
    ORDER BY courtNumber ASC, matchupNumber ASC
  `).all(roundId);
}

function loadRoundActionContext(db, clubId, roundId) {
  return db.prepare(`
    SELECT
      r.id AS roundId,
      r.sessionId,
      r.roundNumber,
      s.name AS sessionName,
      s.clubId
    FROM session_rounds r
    JOIN sessions s ON s.id = r.sessionId
    WHERE r.id = ? AND s.clubId = ?
    LIMIT 1
  `).get(roundId, clubId);
}

function loadCourtSubmissionSummary(db, roundId) {
  return db.prepare(`
    SELECT
      COUNT(*) AS totalCourts,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
      SUM(CASE WHEN status = 'pending_approval' THEN 1 ELSE 0 END) AS pendingApprovalCount,
      SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS submittedCount
    FROM session_round_courts
    WHERE roundId = ?
  `).get(roundId);
}

function notifyApprovalState(db, req, roundId, courtNumber) {
  const context = loadRoundActionContext(db, req.clubId, roundId);
  if (!context) return;
  const summary = loadCourtSubmissionSummary(db, roundId);
  const pendingApprovalCount = summary?.pendingApprovalCount ?? 0;
  const pendingCount = summary?.pendingCount ?? 0;
  const totalCourts = summary?.totalCourts ?? 0;
  if (pendingApprovalCount <= 0) return;
  notifyScoreApprovalNeeded(db, {
    clubId: req.clubId,
    sessionId: context.sessionId,
    sessionName: context.sessionName,
    roundId,
    roundNumber: context.roundNumber,
    courtNumber,
    pendingCount: pendingApprovalCount,
    totalCourts,
    allCourtsSubmitted: pendingCount === 0,
  });
}

function notifyAutoGenerateFailureFromCourt(db, req, court, reason) {
  const context = loadRoundActionContext(db, req.clubId, court.roundId);
  notifyAutoGenerateFailed(db, {
    clubId: req.clubId,
    sessionId: context?.sessionId ?? court.sessionId,
    sessionName: context?.sessionName ?? 'the active session',
    roundId: court.roundId,
    roundNumber: context?.roundNumber ?? court.roundNumber,
    reason,
  });
}

function notifyPublishedRoundById(db, req, roundId) {
  if (!roundId) return;
  const context = loadRoundActionContext(db, req.clubId, roundId);
  if (!context) return;
  notifyLiveRoundPublished(db, {
    clubId: req.clubId,
    sessionId: context.sessionId,
    sessionName: context.sessionName,
    roundId,
    roundNumber: context.roundNumber,
  });
}

function insertGeneratedRound(db, req, completedRound, settings) {
  if (!settings || !Array.isArray(settings.activePlayerIds)) return null;
  if (!['skill', 'variety', 'development', 'rating', 'intercourt'].includes(completedRound.gameType)) return null;

  const activePlayerIds = Array.from(new Set(settings.activePlayerIds.map(parsePositiveInt).filter(Boolean)));
  if (activePlayerIds.length < 4) return null;
  const players = db.prepare(
    `SELECT * FROM players WHERE clubId = ? AND id IN (${activePlayerIds.map(() => '?').join(',')})`,
  ).all(req.clubId, ...activePlayerIds);
  if (players.length !== activePlayerIds.length) throw new Error('Cannot auto-generate: one or more players are no longer in this club.');

  const currentSitouts = db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(completedRound.id);
  const sitOutCounts = {};
  const storedCounts = settings.sitOutCounts && typeof settings.sitOutCounts === 'object' ? settings.sitOutCounts : {};
  for (const [id, count] of Object.entries(storedCounts)) {
    const playerId = parsePositiveInt(id);
    if (playerId) sitOutCounts[playerId] = Math.max(0, Number.parseInt(count, 10) || 0);
  }
  for (const sitout of currentSitouts) {
    sitOutCounts[sitout.playerId] = (sitOutCounts[sitout.playerId] ?? 0) + 1;
  }
  const sitOutOrder = avoidRepeatSitOuts(sitOutCounts, currentSitouts.map((sitout) => sitout.playerId));

  const effectiveGroupSize = completedRound.gameType === 'intercourt'
    ? ([4, 5, 6].includes(settings.intercourtGroupSize) ? settings.intercourtGroupSize : 4)
    : 4;
  const courtCount = Math.max(1, Math.min(
    Number.parseInt(settings.courtCount, 10) || Math.floor(players.length / effectiveGroupSize),
    Math.floor(players.length / effectiveGroupSize),
  ));
  let generated;
  if (completedRound.gameType === 'variety') {
    const history = loadSessionPairHistory(db, completedRound.sessionId, req.clubId, completedRound.id);
    generated = generateVarietyMatchups(
      players,
      sitOutOrder,
      history.opponents,
      courtCount,
      settings.fixedPairIds,
      history.partners,
      history.recentPartners,
      history.recentOpponents,
    );
  } else if (completedRound.gameType === 'development') {
    generated = generateDevelopmentMatchups(
      players,
      sitOutOrder,
      settings.developmentSkillGap,
      settings.developmentBalanceMode,
      courtCount,
    );
  } else if (completedRound.gameType === 'rating') {
    if (settings.ratingSitOutMode === 'manual') return null;
    generated = generateRatingMatchups(players, sitOutOrder, courtCount);
  } else if (completedRound.gameType === 'intercourt') {
    const groupSize = [4, 5, 6].includes(settings.intercourtGroupSize) ? settings.intercourtGroupSize : 4;
    const groupingMode = settings.intercourtGroupingMode === 'skilled' ? 'skilled' : 'random';
    const freqMap = loadSessionPairHistory(db, completedRound.sessionId, req.clubId, completedRound.id).opponents;
    generated = generateIntercourtMatchups(players, sitOutOrder, freqMap, groupingMode, groupSize, courtCount);
  } else {
    generated = generateSkillMatchups(players, sitOutOrder, courtCount);
  }
  if (generated.courts.length === 0) return null;

  const existingOpen = db.prepare("SELECT id FROM session_rounds WHERE sessionId = ? AND status = 'open' LIMIT 1").get(completedRound.sessionId);
  if (existingOpen) throw new Error('Cannot auto-generate: an open round already exists.');
  const nextRoundNumber = (db.prepare('SELECT MAX(roundNumber) AS n FROM session_rounds WHERE sessionId = ?').get(completedRound.sessionId).n ?? 0) + 1;
  const nextSettings = {
    ...settings,
    activePlayerIds,
    sitOutCounts,
    // A smaller roster limits this round, not the courts available after returns.
    courtCount: Math.max(courtCount, Number.parseInt(settings.courtCount, 10) || 0),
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

function finalizeRoundInTx(db, req, roundId) {
  const round = loadRoundWithSession(db, req.clubId, roundId);
  if (!round) throw new Error('Round not found.');
  if (round.status !== 'open') return { completed: false, nextRoundId: null };

  const pending = db.prepare("SELECT COUNT(*) AS count FROM session_round_courts WHERE roundId = ? AND status != 'submitted'").get(roundId).count;
  if (pending > 0) return { completed: false, nextRoundId: null };

  const courts = loadRoundCourts(db, roundId);
  if (courts.length === 0) throw new Error('Cannot finalise an empty round.');
  for (const court of courts) {
    if (court.team1Score == null || court.team2Score == null) throw new Error(`Court ${court.courtNumber} is missing a score.`);
    const ids = courtPlayerIds(court);
    const players = loadPlayersMap(db, req.clubId, ids);
    if (players.size !== 4) throw new Error(`Court ${court.courtNumber} has players outside this club or missing players.`);
    // Skip match recording for intercourt 0-0 rows (sit-out skip)
    if (round.gameType === 'intercourt' && court.team1Score === 0 && court.team2Score === 0) continue;
    const matchId = recordMatchInTx(db, {
      clubId: req.clubId,
      team1Score: court.team1Score,
      team2Score: court.team2Score,
      team1Ids: teamIds(court, 1),
      team2Ids: teamIds(court, 2),
      sessionId: round.sessionId,
      courtNumber: court.courtNumber,
      isRanked: Boolean(round.isRanked),
      gameType: round.gameType,
    });
    recordAudit(db, req, matchId);
    db.prepare('UPDATE session_round_courts SET finalMatchId = ? WHERE id = ?').run(matchId, court.id);
  }

  db.prepare("UPDATE session_rounds SET status = 'complete', completedAt = datetime('now') WHERE id = ?").run(roundId);
  const nextRoundId = round.autoGenerateNext
    ? insertGeneratedRound(db, req, round, parseGenerationSettings(round))
    : publishNextQueuedRoundInTx(db, req, round.sessionId);
  return { completed: true, nextRoundId };
}

// Advance a Variety round without recording results. The round is kept as
// rotation history: sit-outs and pairings count, matches and player stats do not.
roundsRouter.post('/:roundId/next-matchup', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const roundId = parsePositiveInt(req.params.roundId);
  if (!roundId) return res.status(400).json({ error: 'Invalid round.' });
  const db = getDb();
  if (!requireRoundOwner(req, res, loadRoundWithSession(db, req.clubId, roundId))) return;

  try {
    const nextRoundId = db.transaction(() => {
      const round = loadRoundWithSession(db, req.clubId, roundId);
      if (!round) throw httpError(404, 'Round not found.');
      if (!round.isActive) throw httpError(400, 'Live round is not on the active session.');
      if (round.status !== 'open') throw httpError(409, 'This round has already finished. Refresh to see the current round.');
      if (round.gameType !== 'variety') throw httpError(400, 'Next matchup is only available for Variety rounds.');
      const scored = db.prepare("SELECT COUNT(*) AS count FROM session_round_courts WHERE roundId = ? AND status != 'pending'").get(roundId).count;
      if (scored > 0 && req.body?.discardScores !== true) {
        throw httpError(409, 'Scores have been entered for this round. Confirm that they should not be recorded.');
      }

      db.prepare("UPDATE session_rounds SET status = 'complete', resultsSkipped = 1, completedAt = datetime('now') WHERE id = ?").run(roundId);
      const queuedRoundId = round.autoGenerateNext ? null : publishNextQueuedRoundInTx(db, req, round.sessionId);
      const createdRoundId = queuedRoundId ?? insertGeneratedRound(db, req, round, parseGenerationSettings(round));
      if (!createdRoundId) throw httpError(400, 'Could not create the next matchup. At least four players need to be available.');
      return createdRoundId;
    })();
    resolveScoreApprovalNeeded(db, { clubId: req.clubId, roundId });
    notifyPublishedRoundById(db, req, nextRoundId);
    res.json({ ok: true, nextRoundId });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Could not create the next matchup.' });
  }
});

router.put('/:courtId/score', (req, res) => {
  if (!requireCoordinator(req, res)) return;
  const courtId = parsePositiveInt(req.params.courtId);
  if (!courtId) return res.status(400).json({ error: 'Invalid court.' });
  const team1Score = parseScore(req.body?.team1Score);
  const team2Score = parseScore(req.body?.team2Score);
  if (team1Score === null || team2Score === null) return res.status(400).json({ error: 'Scores must be numbers between 0 and 99.' });

  const db = getDb();
  const court = loadCourtWithRound(db, req.clubId, courtId);
  if (!court) return res.status(404).json({ error: 'Court not found.' });

  const isZeroZero = team1Score === 0 && team2Score === 0;
  const allowsDraw = court.gameType === 'variety' || (isZeroZero && court.gameType === 'intercourt');
  if (team1Score === team2Score && !allowsDraw) {
    return res.status(400).json({ error: 'Scores cannot be equal.' });
  }
  if (!requireRoundOwner(req, res, court)) return;
  if (court.roundStatus !== 'open') return res.status(400).json({ error: 'Round is already closed.' });

  try {
    let approvedSubmission = null;
    const result = db.transaction(() => {
      const lockedCourt = loadCourtWithRound(db, req.clubId, courtId);
      if (!lockedCourt) throw new Error('Court not found.');
      if (!lockedCourt.isActive || lockedCourt.roundStatus !== 'open') throw new Error('Round is not open.');
      if (lockedCourt.status === 'pending_approval' && lockedCourt.submittedByUserId) {
        approvedSubmission = {
          userId: lockedCourt.submittedByUserId,
          roundId: lockedCourt.roundId,
          sessionId: lockedCourt.sessionId,
          roundNumber: lockedCourt.roundNumber,
          courtNumber: lockedCourt.courtNumber,
        };
      }
      db.prepare(`
        UPDATE session_round_courts
        SET team1Score = ?, team2Score = ?, status = 'submitted',
            submittedByUserId = ?, submittedByPlayerId = NULL, submittedAt = datetime('now')
        WHERE id = ?
      `).run(team1Score, team2Score, req.user.id, courtId);
      return finalizeRoundInTx(db, req, court.roundId);
    })();
    if (approvedSubmission) {
      const context = loadRoundActionContext(db, req.clubId, approvedSubmission.roundId);
      const summary = loadCourtSubmissionSummary(db, approvedSubmission.roundId);
      if ((summary?.pendingApprovalCount ?? 0) > 0) {
        notifyApprovalState(db, req, approvedSubmission.roundId, approvedSubmission.courtNumber);
      } else {
        resolveScoreApprovalNeeded(db, {
          clubId: req.clubId,
          roundId: approvedSubmission.roundId,
        });
      }
      notifyScoreApproved(db, {
        userId: approvedSubmission.userId,
        clubId: req.clubId,
        sessionId: approvedSubmission.sessionId,
        sessionName: context?.sessionName ?? 'the active session',
        roundId: approvedSubmission.roundId,
        roundNumber: approvedSubmission.roundNumber,
        courtNumber: approvedSubmission.courtNumber,
      });
    }
    notifyPublishedRoundById(db, req, result.nextRoundId);
    res.json({ ok: true, ...result });
  } catch (err) {
    if (court?.autoGenerateNext && /auto-generate/i.test(String(err.message || ''))) {
      notifyAutoGenerateFailureFromCourt(db, req, court, err.message || 'Unknown error');
    }
    res.status(err.status || 400).json({ error: err.message || 'Failed to submit score.' });
  }
});

router.put('/:courtId/my-score', (req, res) => {
  if (!requireClub(req, res)) return;
  const courtId = parsePositiveInt(req.params.courtId);
  if (!courtId) return res.status(400).json({ error: 'Invalid court.' });
  if (!req.user.linkedPlayerId) return res.status(403).json({ error: 'Your account is not linked to a player.' });
  const myScore = parseScore(req.body?.myScore);
  const opponentScore = parseScore(req.body?.opponentScore);
  if (myScore === null || opponentScore === null) return res.status(400).json({ error: 'Scores must be numbers between 0 and 99.' });

  const db = getDb();
  const court = loadCourtWithRound(db, req.clubId, courtId);
  if (!court) return res.status(404).json({ error: 'Court not found.' });

  const isZeroZero = myScore === 0 && opponentScore === 0;
  const allowsDraw = court.gameType === 'variety' || (isZeroZero && court.gameType === 'intercourt');
  if (myScore === opponentScore && !allowsDraw) {
    return res.status(400).json({ error: 'Scores cannot be equal.' });
  }
  if (!court.isActive || court.roundStatus !== 'open') return res.status(400).json({ error: 'Round is not open.' });

  const onTeam1 = teamIds(court, 1).includes(req.user.linkedPlayerId);
  const onTeam2 = teamIds(court, 2).includes(req.user.linkedPlayerId);
  if (!onTeam1 && !onTeam2) return res.status(403).json({ error: 'You can only submit scores for your own court.' });

  try {
    let notificationContext = null;
    const result = db.transaction(() => {
      const lockedCourt = loadCourtWithRound(db, req.clubId, courtId);
      if (!lockedCourt) throw httpError(404, 'Court not found.');
      if (!lockedCourt.isActive || lockedCourt.roundStatus !== 'open') throw new Error('Round is not open.');
      const lockedOnTeam1 = teamIds(lockedCourt, 1).includes(req.user.linkedPlayerId);
      const lockedOnTeam2 = teamIds(lockedCourt, 2).includes(req.user.linkedPlayerId);
      if (!lockedOnTeam1 && !lockedOnTeam2) throw httpError(403, 'You can only submit scores for your own court.');
      const lockedTeam1Score = lockedOnTeam1 ? myScore : opponentScore;
      const lockedTeam2Score = lockedOnTeam1 ? opponentScore : myScore;
      const nextStatus = lockedCourt.scoreApprovalRequired ? 'pending_approval' : 'submitted';
      if (lockedCourt.status !== 'pending' && lockedCourt.submittedByUserId !== req.user.id) {
        throw new Error('A score has already been submitted for this court.');
      }
      const update = db.prepare(`
        UPDATE session_round_courts
        SET team1Score = ?, team2Score = ?, status = ?,
            submittedByUserId = ?, submittedByPlayerId = ?, submittedAt = datetime('now')
        WHERE id = ?
          AND (status = 'pending' OR submittedByUserId = ?)
      `).run(lockedTeam1Score, lockedTeam2Score, nextStatus, req.user.id, req.user.linkedPlayerId, courtId, req.user.id);
      if (update.changes !== 1) throw new Error('This score can no longer be edited.');
      notificationContext = { roundId: lockedCourt.roundId, courtNumber: lockedCourt.courtNumber, nextStatus };
      return finalizeRoundInTx(db, req, lockedCourt.roundId);
    })();
    if (notificationContext?.nextStatus === 'pending_approval') {
      notifyApprovalState(db, req, notificationContext.roundId, notificationContext.courtNumber);
    }
    notifyPublishedRoundById(db, req, result.nextRoundId);
    res.json({ ok: true, ...result });
  } catch (err) {
    if (court?.autoGenerateNext && /auto-generate/i.test(String(err.message || ''))) {
      notifyAutoGenerateFailureFromCourt(db, req, court, err.message || 'Unknown error');
    }
    res.status(err.status || 400).json({ error: err.message || 'Failed to submit score.' });
  }
});

module.exports = router;
