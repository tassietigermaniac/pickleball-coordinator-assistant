const express = require('express');
const { getDb } = require('../db');
const {
  compareAttendeeSnapshots,
  fetchOpenSportsEvent,
  normaliseOpenSportsName,
  sendOpenSportsFailure,
  validateOpenSportsUrl,
} = require('../utils/opensports');
const { loadSkippedRoundPairs } = require('../utils/matchups');
const { syncExistingSessionThreadParticipants } = require('../utils/messages');
const { MAX_PLAYER_NAME_LENGTH, playerNameError } = require('../utils/playerNames');

const router = express.Router();

function requireClub(req, res) {
  if (req.isAllClubs) { res.status(403).json({ error: 'Select a specific club to modify data.' }); return false; }
  if (!req.clubId) { res.status(403).json({ error: 'Your account is not assigned to a club.' }); return false; }
  return true;
}

function sessionSelect(whereSql = '', orderSql = '') {
  return `
    SELECT s.*, u.username AS ownerUsername
    FROM sessions s
    LEFT JOIN users u ON u.id = s.ownerUserId
    ${whereSql}
    ${orderSql}
  `;
}

function activeSessionForClub(db, clubId) {
  return db.prepare(sessionSelect('WHERE s.isActive = 1 AND s.clubId = ?', 'LIMIT 1')).get(clubId);
}

function activeSessionForUser(db, clubId, userId) {
  return db.prepare(`
    ${sessionSelect('JOIN session_active_users sau ON sau.sessionId = s.id AND sau.clubId = s.clubId WHERE s.clubId = ? AND sau.userId = ?', 'ORDER BY sau.activatedAt DESC, s.id DESC LIMIT 1')}
  `).get(clubId, userId);
}

function activeUnlockedSession(db, clubId) {
  return db.prepare(sessionSelect('WHERE s.isActive = 1 AND s.clubId = ? AND s.ownerUserId IS NULL', 'ORDER BY s.id DESC LIMIT 1')).get(clubId);
}

function ownsActiveSession(req, session) {
  return true;
}

function requireActiveSessionOwner(req, res, session) {
  if (ownsActiveSession(req, session)) return true;
  res.status(403).json({ error: `Session is owned by ${session.ownerUsername ?? 'another user'}. Only the owner can change results while it is active.` });
  return false;
}

function hasOpenLiveRound(db, sessionId) {
  return Boolean(db.prepare("SELECT id FROM session_rounds WHERE sessionId = ? AND status = 'open' LIMIT 1").get(sessionId));
}

function cleanNotes(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 500);
}

function cleanOptionalText(value, maxLength) {
  if (value === null || value === undefined) return null;
  const clean = String(value).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return clean ? clean.slice(0, maxLength) : null;
}

function parseOptionalDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw Object.assign(new Error('Scheduled date/time is invalid.'), { statusCode: 400 });
  return date.toISOString();
}

function parseOptionalRating(value, label) {
  if (value === null || value === undefined || value === '') return null;
  const rating = Number.parseFloat(value);
  if (!Number.isFinite(rating) || rating < 1 || rating > 10) {
    throw Object.assign(new Error(`${label} must be between 1 and 10.`), { statusCode: 400 });
  }
  return Math.round(rating * 100) / 100;
}

function parseOpenSportsSnapshot(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function storedAttendeeNames(session) {
  return (parseOpenSportsSnapshot(session?.opensportsSnapshotJson)?.attendees ?? [])
    .map((attendee) => attendee?.name)
    .filter(Boolean);
}

function uniqueAttendeeNames(event) {
  return Array.from(new Map(
    (event?.attendees ?? [])
      .map((attendee) => String(attendee?.name || '').trim())
      .filter(Boolean)
      .map((name) => [normaliseOpenSportsName(name), name]),
  ).values());
}

function duprValue(player) {
  return player.duprDoubles ?? player.duprSingles ?? null;
}

function parsePlayerIdList(value) {
  if (!Array.isArray(value)) {
    const error = new Error('Player list is required.');
    error.statusCode = 400;
    throw error;
  }
  const ids = [];
  const seen = new Set();
  for (const raw of value) {
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+$/.test(raw))) {
      const error = new Error('Player ids must be positive integers.');
      error.statusCode = 400;
      throw error;
    }
    const id = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) {
      const error = new Error('Player ids must be positive integers.');
      error.statusCode = 400;
      throw error;
    }
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

// Resolves :id to a session the caller may read, or sends 400/404 and returns null.
// Handlers must use the returned id/clubId, never req.params.id, so the authorised
// session and the queried session cannot differ.
function loadScopedSession(req, res) {
  const raw = String(req.params.id);
  const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session.' });
    return null;
  }
  const db = getDb();
  const session = req.isAllClubs
    ? db.prepare('SELECT id, clubId FROM sessions WHERE id = ?').get(id)
    : req.clubId
      ? db.prepare('SELECT id, clubId FROM sessions WHERE id = ? AND clubId = ?').get(id, req.clubId)
      : null;
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return null;
  }
  return session;
}

function loadSessionPlayerRows(db, sessionId, clubId) {
  return db.prepare(`
    SELECT p.*
    FROM session_players sp
    JOIN players p ON p.id = sp.playerId
    WHERE sp.sessionId = ? AND p.clubId = ?
    ORDER BY lower(p.name) ASC, p.id ASC
  `).all(sessionId, clubId);
}

router.get('/', (req, res) => {
  const db = getDb();
  const { isAllClubs, clubId } = req;
  const sessions = isAllClubs
    ? db.prepare(sessionSelect('', 'ORDER BY s.createdAt DESC')).all()
    : clubId
    ? db.prepare(sessionSelect('WHERE s.clubId = ?', 'ORDER BY s.createdAt DESC')).all(clubId)
    : [];

  const sessionIds = sessions.map((s) => s.id);
  if (sessionIds.length === 0) return res.json([]);
  const ph = sessionIds.map(() => '?').join(',');
  const counts = db.prepare(
    `SELECT sessionId, COUNT(*) as count FROM matches WHERE sessionId IN (${ph}) GROUP BY sessionId`,
  ).all(...sessionIds);
  const countMap = new Map(counts.map((r) => [r.sessionId, r.count]));
  const playerCounts = db.prepare(
    `SELECT sessionId, COUNT(*) as count FROM session_players WHERE sessionId IN (${ph}) GROUP BY sessionId`,
  ).all(...sessionIds);
  const playerCountMap = new Map(playerCounts.map((r) => [r.sessionId, r.count]));
  res.json(sessions.map((s) => ({
    ...s,
    matchCount: countMap.get(s.id) ?? 0,
    selectedPlayerCount: playerCountMap.get(s.id) ?? 0,
  })));
});

router.get('/active', (req, res) => {
  const { isAllClubs, clubId } = req;
  if (isAllClubs || !clubId) return res.json(null);
  const db = getDb();
  const session = req.user.role === 'viewer'
    ? null
    : activeSessionForUser(db, clubId, req.user.id) ?? activeUnlockedSession(db, clubId);
  res.json(session ?? null);
});

router.post('/', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const { name, notes = '' } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name is required.' });
  let scheduledAt;
  let opensportsUrl;
  let duprMinimum;
  try {
    scheduledAt = parseOptionalDate(req.body?.scheduledAt);
    opensportsUrl = cleanOptionalText(req.body?.opensportsUrl, 1000);
    if (opensportsUrl) opensportsUrl = validateOpenSportsUrl(opensportsUrl);
    duprMinimum = parseOptionalRating(req.body?.duprMinimum, 'DUPR minimum');
  } catch (err) {
    return res.status(err.statusCode ?? 400).json({ error: err.message });
  }
  const result = getDb().prepare(`
    INSERT INTO sessions (name, notes, ownerUserId, clubId, scheduledAt, opensportsUrl, duprMinimum)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(name.trim(), cleanNotes(notes), req.user.id, req.clubId, scheduledAt, opensportsUrl, duprMinimum);
  res.json({ id: result.lastInsertRowid });
});

router.put('/:id/planning', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  let scheduledAt;
  let opensportsUrl;
  let duprMinimum;
  try {
    scheduledAt = parseOptionalDate(req.body?.scheduledAt);
    opensportsUrl = cleanOptionalText(req.body?.opensportsUrl, 1000);
    if (opensportsUrl) opensportsUrl = validateOpenSportsUrl(opensportsUrl);
    duprMinimum = parseOptionalRating(req.body?.duprMinimum, 'DUPR minimum');
  } catch (err) {
    return res.status(err.statusCode ?? 400).json({ error: err.message });
  }
  const result = getDb().prepare(`
    UPDATE sessions
    SET scheduledAt = ?, opensportsUrl = ?, duprMinimum = ?
    WHERE id = ? AND clubId = ?
  `).run(scheduledAt, opensportsUrl, duprMinimum, req.params.id, req.clubId);
  if (result.changes !== 1) return res.status(404).json({ error: 'Session not found.' });
  res.json({ ok: true });
});

router.put('/:id/name', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name is required.' });
  getDb().prepare('UPDATE sessions SET name = ? WHERE id = ? AND clubId = ?').run(name.trim(), req.params.id, req.clubId);
  res.json({ ok: true });
});

router.put('/:id/notes', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const { notes = '' } = req.body || {};
  getDb().prepare('UPDATE sessions SET notes = ? WHERE id = ? AND clubId = ?').run(cleanNotes(notes), req.params.id, req.clubId);
  res.json({ ok: true });
});

router.get('/:id/players', (req, res) => {
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const round = latestParticipationRound(db, session.id);
  const settings = round ? JSON.parse(round.generationSettings || '{}') : null;
  const activeIds = settings?.activePlayerIds;
  const players = Array.isArray(activeIds)
    ? (activeIds.length ? db.prepare(`SELECT * FROM players WHERE clubId = ? AND id IN (${activeIds.map(() => '?').join(',')})`).all(req.clubId, ...activeIds) : [])
    : loadSessionPlayerRows(db, session.id, req.clubId);
  const sitOutCounts = { ...settings?.sitOutCounts };
  if (round && round.status !== 'cancelled') {
    for (const { playerId } of db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(round.id)) {
      sitOutCounts[playerId] = (sitOutCounts[playerId] ?? 0) + 1;
    }
  }
  res.json({ playerIds: players.map((player) => player.id), players, hasPublishedRound: !!round, roundStatus: round?.status ?? null, sitOutCounts, lastSitOutIds: loadLastSitOutIds(db, session.id) });
});

// Who rests immediately before the next generated round: the last queued round
// if there is a queue, otherwise the latest live round. Null without either.
function loadLastSitOutIds(db, sessionId) {
  const queued = db.prepare("SELECT id FROM queued_session_rounds WHERE sessionId = ? AND status = 'queued' ORDER BY queueOrder DESC LIMIT 1").get(sessionId);
  if (queued) {
    return db.prepare('SELECT playerId FROM queued_session_round_sitouts WHERE queuedRoundId = ?').all(queued.id).map((row) => row.playerId);
  }
  const round = db.prepare("SELECT id FROM session_rounds WHERE sessionId = ? AND status != 'cancelled' ORDER BY roundNumber DESC LIMIT 1").get(sessionId);
  return round
    ? db.prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(round.id).map((row) => row.playerId)
    : null;
}

function latestParticipationRound(db, sessionId) {
  return db.prepare('SELECT * FROM session_rounds WHERE sessionId = ? ORDER BY roundNumber DESC LIMIT 1').get(sessionId);
}

router.put('/:id/players', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  let playerIds;
  let previousPlayerIds;
  try {
    playerIds = parsePlayerIdList(req.body?.playerIds);
    if (req.body?.previousPlayerIds !== undefined) previousPlayerIds = parsePlayerIdList(req.body.previousPlayerIds);
  } catch (err) {
    return res.status(err.statusCode ?? 400).json({ error: err.message });
  }
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });

  if (playerIds.length > 0) {
    const ph = playerIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id FROM players WHERE clubId = ? AND id IN (${ph})`).all(req.clubId, ...playerIds);
    if (rows.length !== playerIds.length) {
      return res.status(400).json({ error: 'Every selected player must belong to this club.' });
    }
  }

  db.transaction(() => {
    const round = latestParticipationRound(db, session.id);
    const settings = round ? JSON.parse(round.generationSettings || '{}') : null;
    if (previousPlayerIds) {
      // Apply only this editor's additions/removals to the latest roster. A stale
      // checkbox list must not undo changes made by another coordinator.
      const currentIds = settings?.activePlayerIds ?? loadSessionPlayerRows(db, session.id, req.clubId).map((player) => player.id);
      const removed = new Set(previousPlayerIds.filter((id) => !playerIds.includes(id)));
      const added = playerIds.filter((id) => !previousPlayerIds.includes(id));
      playerIds = [...new Set([...currentIds.filter((id) => !removed.has(id)), ...added])];
    }
    db.prepare('DELETE FROM session_players WHERE sessionId = ?').run(session.id);
    const insert = db.prepare(`
      INSERT INTO session_players (sessionId, playerId, addedByUserId)
      VALUES (?, ?, ?)
    `);
    for (const playerId of playerIds) insert.run(session.id, playerId, req.user.id);
    // These settings are the source for automatic and manual Rating next rounds.
    // Keep the published assignments and all accumulated sit-outs untouched.
    if (round) {
      const previousIds = settings.activePlayerIds ?? [];
      const changed = previousIds.length !== playerIds.length || previousIds.some((id) => !playerIds.includes(id));
      settings.activePlayerIds = playerIds;
      settings.fixedPairIds = (settings.fixedPairIds ?? []).filter((pair) => pair.every((id) => playerIds.includes(id)));
      db.prepare('UPDATE session_rounds SET generationSettings = ? WHERE id = ?').run(JSON.stringify(settings), round.id);
      if (changed) {
        // Prebuilt courts cannot be reused after the participating pool changes.
        db.prepare("UPDATE queued_session_rounds SET status = 'cancelled' WHERE sessionId = ? AND status = 'queued'").run(session.id);
      }
    }
    syncExistingSessionThreadParticipants(db, session.id);
  })();

  res.json({ ok: true, playerIds, count: playerIds.length });
});

router.put('/:id/activate', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  db.transaction(() => {
    db.prepare('DELETE FROM session_active_users WHERE userId = ? AND clubId = ?').run(req.user.id, req.clubId);
    db.prepare(`
      INSERT INTO session_active_users (userId, clubId, sessionId, activatedAt)
      VALUES (?, ?, ?, datetime('now'))
    `).run(req.user.id, req.clubId, session.id);
    db.prepare('UPDATE sessions SET isActive = 1 WHERE id = ? AND clubId = ?').run(session.id, req.clubId);
  })();
  res.json({ ok: true });
});

router.post('/:id/opensports/refresh', async (req, res, next) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const url = cleanOptionalText(req.body?.url, 1000) ?? session.opensportsUrl;
  if (!url) return res.status(400).json({ error: 'Add an OpenSports URL before refreshing.' });

  let event;
  let cleanUrl;
  try {
    cleanUrl = validateOpenSportsUrl(url);
    event = await fetchOpenSportsEvent(cleanUrl);
  } catch (err) {
    return sendOpenSportsFailure(res, err);
  }

  const previous = parseOpenSportsSnapshot(session.opensportsSnapshotJson);
  const changes = previous
    ? compareAttendeeSnapshots(previous, event)
    : { added: event.attendees.map((a) => a.name), removed: [], attendeeDelta: event.attendeeCount, waitlistDelta: event.waitlistCount };

  try {
    const saved = db.prepare(`
      UPDATE sessions
      SET opensportsUrl = ?,
          opensportsTitle = ?,
          opensportsStart = ?,
          opensportsAttendeeCount = ?,
          opensportsWaitlistCount = ?,
          opensportsLastSyncAt = datetime('now'),
          opensportsSnapshotJson = ?
      WHERE id = ? AND clubId = ?
    `).run(
      cleanUrl,
      event.title,
      event.start,
      event.attendeeCount,
      event.waitlistCount,
      JSON.stringify(event),
      session.id,
      req.clubId,
    );
    // The session can be deleted while the OpenSports page is loading.
    if (saved.changes === 0) return res.status(404).json({ error: 'Session not found.' });
    return res.json({ event, changes, lastSyncAt: db.prepare("SELECT datetime('now') AS now").get().now });
  } catch (err) {
    // Express 4 does not catch errors thrown after an await, so pass them on.
    return next(err);
  }
});

router.post('/:id/opensports/sync-planned', async (req, res, next) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const url = cleanOptionalText(req.body?.url, 1000) ?? session.opensportsUrl;
  if (!url) return res.status(400).json({ error: 'Add an OpenSports URL before syncing.' });

  let event;
  let cleanUrl;
  try {
    cleanUrl = validateOpenSportsUrl(url);
    event = await fetchOpenSportsEvent(cleanUrl);
  } catch (err) {
    return sendOpenSportsFailure(res, err);
  }

  const previous = parseOpenSportsSnapshot(session.opensportsSnapshotJson);
  const changes = previous
    ? compareAttendeeSnapshots(previous, event)
    : { added: event.attendees.map((a) => a.name), removed: [], attendeeDelta: event.attendeeCount, waitlistDelta: event.waitlistCount };
  const attendeeNames = uniqueAttendeeNames(event);
  const added = [];
  const matched = [];
  const failed = [];
  let plannedPlayerIds = [];
  // Thrown inside the transaction so a partial import rolls back every write:
  // the saved event details, any players created so far, and the planned list.
  const incomplete = new Error('incomplete OpenSports import');
  // The session can be deleted while the OpenSports page is loading.
  const gone = new Error('session deleted during OpenSports import');

  const applySync = db.transaction(() => {
    const saved = db.prepare(`
      UPDATE sessions
      SET opensportsUrl = ?,
          opensportsTitle = ?,
          opensportsStart = ?,
          opensportsAttendeeCount = ?,
          opensportsWaitlistCount = ?,
          opensportsLastSyncAt = datetime('now'),
          opensportsSnapshotJson = ?
      WHERE id = ? AND clubId = ?
    `).run(
      cleanUrl,
      event.title,
      event.start,
      event.attendeeCount,
      event.waitlistCount,
      JSON.stringify(event),
      session.id,
      req.clubId,
    );
    if (saved.changes === 0) throw gone;

    const players = db.prepare('SELECT id, name FROM players WHERE clubId = ?').all(req.clubId);
    const playerByName = new Map(players.map((player) => [normaliseOpenSportsName(player.name), player]));
    for (const name of attendeeNames) {
      const key = normaliseOpenSportsName(name);
      const existing = playerByName.get(key);
      if (existing) {
        matched.push(existing.name);
        continue;
      }
      const nameError = playerNameError(name);
      if (nameError) {
        failed.push({ name: `${name.trim().slice(0, MAX_PLAYER_NAME_LENGTH)}…`, error: nameError });
        continue;
      }
      try {
        const inserted = db.prepare('INSERT INTO players (name, rating, clubId) VALUES (?, ?, ?)').run(name, 5, req.clubId);
        const player = { id: Number(inserted.lastInsertRowid), name };
        playerByName.set(key, player);
        added.push(name);
      } catch (err) {
        failed.push({ name, error: err instanceof Error ? err.message : 'Could not add player.' });
      }
    }
    if (failed.length > 0) throw incomplete;

    plannedPlayerIds = Array.from(new Set(
      attendeeNames
        .map((name) => playerByName.get(normaliseOpenSportsName(name))?.id)
        .filter((id) => Number.isSafeInteger(id)),
    ));
    db.prepare('DELETE FROM session_players WHERE sessionId = ?').run(session.id);
    const insertSessionPlayer = db.prepare(`
      INSERT INTO session_players (sessionId, playerId, addedByUserId)
      VALUES (?, ?, ?)
    `);
    for (const playerId of plannedPlayerIds) insertSessionPlayer.run(session.id, playerId, req.user.id);
    syncExistingSessionThreadParticipants(db, session.id);
  });
  try {
    applySync();
  } catch (err) {
    if (err === gone) return res.status(404).json({ error: 'Session not found.' });
    // Express 4 does not catch errors thrown after an await, so pass them on.
    if (err !== incomplete) return next(err);
    const count = `${failed.length} attendee${failed.length !== 1 ? 's' : ''}`;
    return res.status(422).json({
      error: `Couldn't add ${count} from OpenSports (${failed.map((item) => item.name).join(', ')}), so nothing was changed. You can still add players by hand.`,
      failed,
    });
  }

  res.json({
    event,
    changes,
    attendeeCount: attendeeNames.length,
    plannedCount: plannedPlayerIds.length,
    playerIds: plannedPlayerIds,
    added,
    matched,
    failed,
    lastSyncAt: db.prepare("SELECT datetime('now') AS now").get().now,
  });
});

router.get('/:id/dupr-check', (req, res) => {
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const minimum = req.query.minimum !== undefined
    ? Number.parseFloat(req.query.minimum)
    : session.duprMinimum;
  if (!Number.isFinite(minimum) || minimum < 1 || minimum > 10) {
    return res.status(400).json({ error: 'DUPR minimum must be between 1 and 10.' });
  }
  const attendeeNames = storedAttendeeNames(session);
  if (attendeeNames.length === 0) {
    return res.json({ minimum, checked: [], belowMinimum: [], missingRating: [], missingPlayer: attendeeNames });
  }
  const players = db.prepare('SELECT id, name, duprStatus, duprId, duprSingles, duprDoubles, duprCheckedAt FROM players WHERE clubId = ?').all(req.clubId);
  const playerMap = new Map(players.map((player) => [normaliseOpenSportsName(player.name), player]));
  const checked = [];
  const belowMinimum = [];
  const missingRating = [];
  const missingPlayer = [];
  for (const name of attendeeNames) {
    const player = playerMap.get(normaliseOpenSportsName(name));
    if (!player) {
      missingPlayer.push({ attendeeName: name });
      continue;
    }
    const rating = duprValue(player);
    const row = {
      attendeeName: name,
      playerId: player.id,
      playerName: player.name,
      duprStatus: player.duprStatus,
      duprSingles: player.duprSingles,
      duprDoubles: player.duprDoubles,
      duprRating: rating,
      duprCheckedAt: player.duprCheckedAt,
      meetsMinimum: rating !== null && rating >= minimum,
    };
    checked.push(row);
    if (rating === null) missingRating.push(row);
    else if (rating < minimum) belowMinimum.push(row);
  }
  res.json({ minimum, checked, belowMinimum, missingRating, missingPlayer });
});

function joinActiveSession(req, res) {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  if (!session.isActive) return res.status(400).json({ error: 'Can only join an active session.' });
  db.transaction(() => {
    db.prepare('DELETE FROM session_active_users WHERE userId = ? AND clubId = ?').run(req.user.id, req.clubId);
    db.prepare(`
      INSERT INTO session_active_users (userId, clubId, sessionId, activatedAt)
      VALUES (?, ?, ?, datetime('now'))
    `).run(req.user.id, req.clubId, session.id);
  })();
  res.json({ ok: true, activeForUsername: req.user.username });
}

router.put('/:id/join-active', joinActiveSession);
// Legacy alias kept so older clients can join a shared active session after deployment.
router.put('/:id/take-ownership', joinActiveSession);

router.delete('/active', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const currentActive = activeSessionForUser(db, req.clubId, req.user.id);
  if (!requireActiveSessionOwner(req, res, currentActive)) return;
  db.transaction(() => {
    db.prepare('DELETE FROM session_active_users WHERE userId = ? AND clubId = ?').run(req.user.id, req.clubId);
    if (currentActive) {
      const stillActive = db.prepare('SELECT 1 FROM session_active_users WHERE sessionId = ? LIMIT 1').get(currentActive.id);
      if (!stillActive) {
        db.prepare('UPDATE sessions SET isActive = 0 WHERE id = ? AND clubId = ?').run(currentActive.id, req.clubId);
      }
    }
  })();
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const session = db.prepare(sessionSelect('WHERE s.id = ? AND s.clubId = ?', 'LIMIT 1')).get(req.params.id, req.clubId);
  if (session?.isActive && !requireActiveSessionOwner(req, res, session)) return;
  if (session && hasOpenLiveRound(db, session.id)) {
    return res.status(409).json({ error: 'Cancel or complete the open live round before deleting this session.' });
  }
  db.prepare('DELETE FROM sessions WHERE id = ? AND clubId = ?').run(req.params.id, req.clubId);
  res.json({ ok: true });
});

router.get('/:id/stats', (req, res) => {
  const session = loadScopedSession(req, res);
  if (!session) return;
  // Only matches and players belonging to the session's own club are counted.
  // A row whose club disagrees is left out here and reported by Data Health.
  const rows = getDb().prepare(`
    SELECT mp.playerId, mp.team, mp.ratingDelta,
           m.team1Score, m.team2Score, m.isRanked,
           p.name AS playerName
    FROM matches m
    JOIN match_players mp ON mp.matchId = m.id
    JOIN players p ON p.id = mp.playerId AND p.clubId = m.clubId
    WHERE m.sessionId = ? AND m.clubId = ?
  `).all(session.id, session.clubId);

  const statMap = new Map();
  for (const row of rows) {
    // Session performance includes casual games; only ranked games affect ratings.
    const myScore = row.team === 1 ? row.team1Score : row.team2Score;
    const oppScore = row.team === 1 ? row.team2Score : row.team1Score;
    if (!statMap.has(row.playerId)) {
      statMap.set(row.playerId, { playerId: row.playerId, playerName: row.playerName, wins: 0, losses: 0, totalRatingDelta: 0, pointsWon: 0, pointsLost: 0 });
    }
    const s = statMap.get(row.playerId);
    if (myScore > oppScore) s.wins++;
    if (myScore < oppScore) s.losses++;
    if (row.isRanked !== 0) s.totalRatingDelta += row.ratingDelta;
    s.pointsWon += myScore;
    s.pointsLost += oppScore;
  }
  res.json(Array.from(statMap.values()).sort((a, b) => b.wins - a.wins || a.playerName.localeCompare(b.playerName)));
});

router.get('/:id/matches', (req, res) => {
  const session = loadScopedSession(req, res);
  if (!session) return;
  res.json(getDb().prepare(
    'SELECT * FROM matches WHERE sessionId = ? AND clubId = ? ORDER BY playedAt DESC',
  ).all(session.id, session.clubId));
});

// Games from rounds finished with "Next matchup": who played whom, with no result.
// They have no match rows, so they are read from the published courts.
router.get('/:id/unrecorded-games', (req, res) => {
  const session = loadScopedSession(req, res);
  if (!session) return;
  const db = getDb();
  const viewerPlayerId = req.user.role === 'viewer' ? (req.user.linkedPlayerId ?? null) : null;
  if (req.user.role === 'viewer' && !viewerPlayerId) return res.json([]);
  const rows = db.prepare(`
    SELECT c.id AS courtId, c.roundId, r.roundNumber, r.gameType, c.courtNumber, c.matchupNumber,
           COALESCE(r.completedAt, r.createdAt) AS playedAt,
           c.team1Player1Id, c.team1Player2Id, c.team2Player1Id, c.team2Player2Id,
           p1.name AS team1Player1Name, p2.name AS team1Player2Name,
           p3.name AS team2Player1Name, p4.name AS team2Player2Name
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    JOIN players p1 ON p1.id = c.team1Player1Id AND p1.clubId = ?
    JOIN players p2 ON p2.id = c.team1Player2Id AND p2.clubId = ?
    JOIN players p3 ON p3.id = c.team2Player1Id AND p3.clubId = ?
    JOIN players p4 ON p4.id = c.team2Player2Id AND p4.clubId = ?
    WHERE r.sessionId = ? AND r.status = 'complete' AND r.resultsSkipped = 1
      AND (? IS NULL OR ? IN (c.team1Player1Id, c.team1Player2Id, c.team2Player1Id, c.team2Player2Id))
    ORDER BY r.roundNumber DESC, c.courtNumber ASC, c.matchupNumber ASC
  `).all(
    session.clubId, session.clubId, session.clubId, session.clubId,
    session.id, viewerPlayerId, viewerPlayerId,
  );
  res.json(rows.map((row) => ({
    courtId: row.courtId,
    roundId: row.roundId,
    roundNumber: row.roundNumber,
    gameType: row.gameType,
    courtNumber: row.courtNumber,
    playedAt: row.playedAt,
    team1Players: [
      { playerId: row.team1Player1Id, playerName: row.team1Player1Name },
      { playerId: row.team1Player2Id, playerName: row.team1Player2Name },
    ],
    team2Players: [
      { playerId: row.team2Player1Id, playerName: row.team2Player1Name },
      { playerId: row.team2Player2Id, playerName: row.team2Player2Name },
    ],
  })));
});

router.get('/:id/opponent-frequencies', (req, res) => {
  const session = loadScopedSession(req, res);
  if (!session) return;
  const sessionId = session.id;
  const db = getDb();
  const matches = db.prepare('SELECT * FROM matches WHERE sessionId = ? AND clubId = ?').all(sessionId, session.clubId);
  const skippedPairs = loadSkippedRoundPairs(db, sessionId);
  if (matches.length === 0 && skippedPairs.length === 0) return res.json([]);
  const latestRound = db.prepare(`
    SELECT id
    FROM session_rounds
    WHERE sessionId = ? AND status = 'complete'
    ORDER BY roundNumber DESC, id DESC
    LIMIT 1
  `).get(sessionId);
  const recentMatchIds = latestRound
    ? new Set(db.prepare(`
      SELECT finalMatchId
      FROM session_round_courts
      WHERE roundId = ? AND finalMatchId IS NOT NULL
    `).all(latestRound.id).map((row) => row.finalMatchId))
    : new Set();

  const matchIds = matches.map((m) => m.id);
  const ph = matchIds.map(() => '?').join(',');
  const matchPlayers = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${ph})`).all(...matchIds);

  const byMatch = new Map();
  for (const mp of matchPlayers) {
    if (!byMatch.has(mp.matchId)) byMatch.set(mp.matchId, []);
    byMatch.get(mp.matchId).push(mp);
  }
  const freqMap = new Map();
  const pairRow = (id1, id2) => {
    const key = `${id1}_${id2}`;
    if (!freqMap.has(key)) {
      freqMap.set(key, {
        playerId1: id1,
        playerId2: id2,
        count: 0,
        opponentCount: 0,
        partnerCount: 0,
        recentPartnerCount: 0,
        recentOpponentCount: 0,
      });
    }
    return freqMap.get(key);
  };
  for (const mps of byMatch.values()) {
    for (let i = 0; i < mps.length; i += 1) {
      for (let j = i + 1; j < mps.length; j += 1) {
        const id1 = Math.min(mps[i].playerId, mps[j].playerId);
        const id2 = Math.max(mps[i].playerId, mps[j].playerId);
        const row = pairRow(id1, id2);
        row.count += 1;
        if (mps[i].team === mps[j].team) {
          row.partnerCount += 1;
          if (recentMatchIds.has(mps[i].matchId)) row.recentPartnerCount += 1;
        } else {
          row.opponentCount += 1;
          if (recentMatchIds.has(mps[i].matchId)) row.recentOpponentCount += 1;
        }
      }
    }
  }
  for (const pair of skippedPairs) {
    const row = pairRow(pair.playerId1, pair.playerId2);
    row.count += 1;
    if (pair.partners) {
      row.partnerCount += 1;
      if (pair.roundId === latestRound?.id) row.recentPartnerCount += 1;
    } else {
      row.opponentCount += 1;
      if (pair.roundId === latestRound?.id) row.recentOpponentCount += 1;
    }
  }
  res.json(Array.from(freqMap.values()));
});

module.exports = router;
