const { messagingEnabled } = require('./features');
const { createNotificationForUser, resolveNotificationsByDedupeKey } = require('./notifications');

const MAX_MESSAGE_BODY_LENGTH = 1000;
const MAX_ANNOUNCEMENT_TITLE_LENGTH = 120;

function isAdminRole(role) {
  return role === 'admin' || role === 'superuser';
}

function parsePositiveId(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function cleanMessageBody(value) {
  if (typeof value !== 'string') {
    const error = new Error('Message body is required.');
    error.status = 400;
    throw error;
  }
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!cleaned) {
    const error = new Error('Message body is required.');
    error.status = 400;
    throw error;
  }
  if (cleaned.length > MAX_MESSAGE_BODY_LENGTH) {
    const error = new Error(`Message body must be ${MAX_MESSAGE_BODY_LENGTH} characters or fewer.`);
    error.status = 400;
    throw error;
  }
  return cleaned;
}

function cleanAnnouncementTitle(value) {
  const fallback = 'Club announcement';
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') {
    const error = new Error('Announcement title must be text.');
    error.status = 400;
    throw error;
  }
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return fallback;
  if (cleaned.length > MAX_ANNOUNCEMENT_TITLE_LENGTH) {
    const error = new Error(`Announcement title must be ${MAX_ANNOUNCEMENT_TITLE_LENGTH} characters or fewer.`);
    error.status = 400;
    throw error;
  }
  return cleaned;
}

function userHasCurrentClubAccess(db, userId, clubId) {
  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
  if (!user || !clubId) return false;
  if (isAdminRole(user.role)) return true;
  return Boolean(db.prepare(`
    SELECT 1
    FROM user_clubs
    WHERE userId = ? AND clubId = ?
    LIMIT 1
  `).get(userId, clubId));
}

function requestCanUseThreadClub(req, thread) {
  if (!thread?.clubId) return false;
  if (req.isAllClubs) return isAdminRole(req.user?.role);
  return req.clubId === thread.clubId;
}

function buildDirectKey(clubId, userAId, userBId) {
  const low = Math.min(userAId, userBId);
  const high = Math.max(userAId, userBId);
  return `direct:${clubId}:${low}:${high}`;
}

function parseMetadata(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function serializeMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    threadId: row.threadId,
    senderUserId: row.senderUserId,
    senderUsername: row.senderUsername ?? null,
    body: row.body,
    createdAt: row.createdAt,
    editedAt: row.editedAt ?? null,
    deletedAt: row.deletedAt ?? null,
  };
}

function serializeThread(row) {
  if (!row) return null;
  const lastMessage = row.lastMessageId ? {
    id: row.lastMessageId,
    senderUserId: row.lastMessageSenderUserId ?? null,
    senderUsername: row.lastMessageSenderUsername ?? null,
    body: row.lastMessageBody ?? '',
    createdAt: row.lastMessageCreatedAt,
  } : null;
  return {
    id: row.id,
    type: row.type,
    clubId: row.clubId,
    sessionId: row.sessionId ?? null,
    title: row.title ?? null,
    createdByUserId: row.createdByUserId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastReadAt: row.lastReadAt ?? null,
    unreadCount: row.unreadCount ?? 0,
    lastMessage,
  };
}

function threadListSelect(extraWhereSql = '') {
  return `
    SELECT
      t.id, t.type, t.clubId, t.sessionId, t.title, t.createdByUserId, t.createdAt, t.updatedAt,
      p.lastReadAt,
      (
        SELECT COUNT(*)
        FROM messages unread
        WHERE unread.threadId = t.id
          AND unread.deletedAt IS NULL
          AND unread.senderUserId != @currentUserId
          AND (p.lastReadAt IS NULL OR unread.createdAt > p.lastReadAt)
      ) AS unreadCount,
      last.id AS lastMessageId,
      last.senderUserId AS lastMessageSenderUserId,
      lastSender.username AS lastMessageSenderUsername,
      last.body AS lastMessageBody,
      last.createdAt AS lastMessageCreatedAt
    FROM message_threads t
    JOIN message_thread_participants p ON p.threadId = t.id AND p.userId = @currentUserId
    LEFT JOIN messages last ON last.id = (
      SELECT m.id
      FROM messages m
      WHERE m.threadId = t.id AND m.deletedAt IS NULL
      ORDER BY m.createdAt DESC, m.id DESC
      LIMIT 1
    )
    LEFT JOIN users lastSender ON lastSender.id = last.senderUserId
    WHERE 1=1
      ${extraWhereSql}
  `;
}

function getClubScopedWhere(req, alias = 't') {
  if (req.isAllClubs) return { sql: '', params: {} };
  if (!req.clubId) return { sql: 'AND 1=0', params: {} };
  return { sql: `AND ${alias}.clubId = @clubId`, params: { clubId: req.clubId } };
}

function listThreads(db, req, { limit = 50, cursor = null } = {}) {
  const cappedLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 100);
  const club = getClubScopedWhere(req);
  const cursorSql = cursor ? 'AND (t.updatedAt < @cursorUpdatedAt OR (t.updatedAt = @cursorUpdatedAt AND t.id < @cursorId))' : '';
  const rows = db.prepare(`
    ${threadListSelect(`${club.sql} ${cursorSql}`)}
    ORDER BY t.updatedAt DESC, t.id DESC
    LIMIT @limit
  `).all({
    currentUserId: req.user.id,
    ...club.params,
    ...(cursor ? { cursorUpdatedAt: cursor.updatedAt, cursorId: cursor.id } : {}),
    limit: cappedLimit + 1,
  });
  return {
    threads: rows.slice(0, cappedLimit).map(serializeThread),
    hasMore: rows.length > cappedLimit,
  };
}

function loadAccessibleThread(db, req, threadId) {
  const id = parsePositiveId(threadId);
  if (!id) return null;
  const row = db.prepare(`
    ${threadListSelect('AND t.id = @threadId')}
    LIMIT 1
  `).get({ currentUserId: req.user.id, threadId: id });
  if (!row) return null;
  if (!requestCanUseThreadClub(req, row)) return null;
  if (!userHasCurrentClubAccess(db, req.user.id, row.clubId)) return null;
  return row;
}

function resolveDirectClubId(db, req, requestedClubId) {
  const bodyClubId = requestedClubId === undefined || requestedClubId === null || requestedClubId === ''
    ? null
    : parsePositiveId(requestedClubId);
  if (requestedClubId !== undefined && requestedClubId !== null && requestedClubId !== '' && !bodyClubId) {
    const error = new Error('Invalid club id.');
    error.status = 400;
    throw error;
  }

  const clubId = req.isAllClubs ? bodyClubId : req.clubId;
  if (!clubId) {
    const error = new Error('Select a specific club.');
    error.status = 400;
    throw error;
  }
  const club = db.prepare('SELECT id FROM clubs WHERE id = ?').get(clubId);
  if (!club) {
    const error = new Error('Club not found.');
    error.status = 404;
    throw error;
  }
  if (!isAdminRole(req.user.role) && !userHasCurrentClubAccess(db, req.user.id, clubId)) {
    const error = new Error('Not assigned to this club.');
    error.status = 403;
    throw error;
  }
  return clubId;
}

function createOrGetDirectThread(db, req, { targetUserId, clubId }) {
  const targetId = parsePositiveId(targetUserId);
  if (!targetId) {
    const error = new Error('Target user is required.');
    error.status = 400;
    throw error;
  }
  if (targetId === req.user.id) {
    const error = new Error('Choose another user to message.');
    error.status = 400;
    throw error;
  }
  const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId);
  if (!target) {
    const error = new Error('User not found.');
    error.status = 404;
    throw error;
  }
  if (!userHasCurrentClubAccess(db, targetId, clubId)) {
    const error = new Error('User is not assigned to this club.');
    error.status = 403;
    throw error;
  }

  const directKey = buildDirectKey(clubId, req.user.id, targetId);
  const create = db.transaction(() => {
    let thread = db.prepare('SELECT * FROM message_threads WHERE type = ? AND directKey = ?').get('direct', directKey);
    if (!thread) {
      try {
        const result = db.prepare(`
          INSERT INTO message_threads (type, clubId, directKey, createdByUserId)
          VALUES ('direct', ?, ?, ?)
        `).run(clubId, directKey, req.user.id);
        thread = db.prepare('SELECT * FROM message_threads WHERE id = ?').get(result.lastInsertRowid);
      } catch (err) {
        if (!String(err?.message || '').includes('UNIQUE')) throw err;
        thread = db.prepare('SELECT * FROM message_threads WHERE type = ? AND directKey = ?').get('direct', directKey);
      }
    }
    const insertParticipant = db.prepare(`
      INSERT OR IGNORE INTO message_thread_participants (threadId, userId)
      VALUES (?, ?)
    `);
    insertParticipant.run(thread.id, req.user.id);
    insertParticipant.run(thread.id, targetId);
    return thread;
  });
  return create();
}

function loadSession(db, sessionId) {
  return db.prepare(`
    SELECT s.id, s.name, s.ownerUserId, s.clubId, c.name AS clubName
    FROM sessions s
    LEFT JOIN clubs c ON c.id = s.clubId
    WHERE s.id = ?
    LIMIT 1
  `).get(sessionId);
}

function collectSessionParticipantIds(db, session) {
  const ids = new Set();
  if (session.ownerUserId && userHasCurrentClubAccess(db, session.ownerUserId, session.clubId)) {
    ids.add(session.ownerUserId);
  }

  const managers = db.prepare(`
    SELECT DISTINCT u.id
    FROM users u
    LEFT JOIN user_clubs uc ON uc.userId = u.id AND uc.clubId = ?
    WHERE u.role IN ('admin', 'superuser')
       OR (u.role = 'coordinator' AND uc.clubId IS NOT NULL)
  `).all(session.clubId);
  for (const user of managers) ids.add(user.id);

  const linkedRoundUsers = db.prepare(`
    SELECT DISTINCT u.id
    FROM users u
    JOIN user_clubs uc ON uc.userId = u.id AND uc.clubId = ?
    WHERE u.linkedPlayerId IN (
      SELECT team1Player1Id FROM session_round_courts c JOIN session_rounds r ON r.id = c.roundId WHERE r.sessionId = ? AND r.status = 'open'
      UNION
      SELECT team1Player2Id FROM session_round_courts c JOIN session_rounds r ON r.id = c.roundId WHERE r.sessionId = ? AND r.status = 'open'
      UNION
      SELECT team2Player1Id FROM session_round_courts c JOIN session_rounds r ON r.id = c.roundId WHERE r.sessionId = ? AND r.status = 'open'
      UNION
      SELECT team2Player2Id FROM session_round_courts c JOIN session_rounds r ON r.id = c.roundId WHERE r.sessionId = ? AND r.status = 'open'
      UNION
      SELECT playerId FROM session_round_sitouts so JOIN session_rounds r ON r.id = so.roundId WHERE r.sessionId = ? AND r.status = 'open'
    )
  `).all(session.clubId, session.id, session.id, session.id, session.id, session.id);
  for (const user of linkedRoundUsers) ids.add(user.id);

  const linkedPlannedUsers = db.prepare(`
    SELECT DISTINCT u.id
    FROM users u
    JOIN user_clubs uc ON uc.userId = u.id AND uc.clubId = ?
    JOIN session_players sp ON sp.playerId = u.linkedPlayerId AND sp.sessionId = ?
    JOIN players p ON p.id = sp.playerId AND p.clubId = ?
  `).all(session.clubId, session.id, session.clubId);
  for (const user of linkedPlannedUsers) ids.add(user.id);

  return Array.from(ids).sort((a, b) => a - b);
}

function collectClubAnnouncementParticipantIds(db, clubId) {
  return db.prepare(`
    SELECT DISTINCT u.id
    FROM users u
    LEFT JOIN user_clubs uc ON uc.userId = u.id AND uc.clubId = ?
    WHERE u.role IN ('admin', 'superuser')
       OR uc.clubId IS NOT NULL
    ORDER BY u.id ASC
  `).all(clubId).map((row) => row.id);
}

function createClubAnnouncementThread(db, req, { clubId, title, body }) {
  const cleanTitle = cleanAnnouncementTitle(title);
  const cleanBody = cleanMessageBody(body);
  const result = db.transaction(() => {
    const insert = db.prepare(`
      INSERT INTO message_threads (type, clubId, createdByUserId, title)
      VALUES ('club_announcement', ?, ?, ?)
    `).run(clubId, req.user.id, cleanTitle);
    const thread = db.prepare('SELECT * FROM message_threads WHERE id = ?').get(insert.lastInsertRowid);
    const participantIds = collectClubAnnouncementParticipantIds(db, clubId);
    const insertParticipant = db.prepare(`
      INSERT OR IGNORE INTO message_thread_participants (threadId, userId)
      VALUES (?, ?)
    `);
    for (const userId of participantIds) insertParticipant.run(thread.id, userId);
    return { thread, participantCount: participantIds.length, body: cleanBody };
  })();

  const message = createMessageInThread(db, result.thread, req.user, result.body);
  return {
    thread: db.prepare('SELECT * FROM message_threads WHERE id = ?').get(result.thread.id),
    message,
    participantCount: result.participantCount,
  };
}

function syncSessionThreadParticipants(db, sessionId, { create = false, createdByUserId = null } = {}) {
  const numericSessionId = parsePositiveId(sessionId);
  if (!numericSessionId) {
    const error = new Error('Invalid session.');
    error.status = 400;
    throw error;
  }
  const session = loadSession(db, numericSessionId);
  if (!session) {
    const error = new Error('Session not found.');
    error.status = 404;
    throw error;
  }

  return db.transaction(() => {
    let thread = db.prepare("SELECT * FROM message_threads WHERE type = 'session' AND sessionId = ?").get(numericSessionId);
    if (!thread && create) {
      try {
        const result = db.prepare(`
          INSERT INTO message_threads (type, clubId, sessionId, createdByUserId, title)
          VALUES ('session', ?, ?, ?, ?)
        `).run(session.clubId, numericSessionId, createdByUserId, session.name);
        thread = db.prepare('SELECT * FROM message_threads WHERE id = ?').get(result.lastInsertRowid);
      } catch (err) {
        if (!String(err?.message || '').includes('UNIQUE')) throw err;
        thread = db.prepare("SELECT * FROM message_threads WHERE type = 'session' AND sessionId = ?").get(numericSessionId);
      }
    }
    if (!thread) return { thread: null, added: 0, session };

    const participantIds = collectSessionParticipantIds(db, session);
    const insertParticipant = db.prepare(`
      INSERT OR IGNORE INTO message_thread_participants (threadId, userId)
      VALUES (?, ?)
    `);
    let added = 0;
    for (const userId of participantIds) {
      const result = insertParticipant.run(thread.id, userId);
      added += result.changes;
    }
    if (participantIds.length > 0) {
      const placeholders = participantIds.map(() => '?').join(',');
      db.prepare(`
        DELETE FROM message_thread_participants
        WHERE threadId = ?
          AND userId NOT IN (${placeholders})
      `).run(thread.id, ...participantIds);
    } else {
      db.prepare('DELETE FROM message_thread_participants WHERE threadId = ?').run(thread.id);
    }
    return { thread, added, session };
  })();
}

function syncExistingSessionThreadParticipants(db, sessionId) {
  if (!messagingEnabled()) return { thread: null, added: 0, skipped: 'messaging-disabled' };
  try {
    return syncSessionThreadParticipants(db, sessionId, { create: false });
  } catch (err) {
    console.error('session message participant sync failed', err);
    return { thread: null, added: 0, failed: true };
  }
}

function listThreadParticipants(db, threadId) {
  return db.prepare(`
    SELECT p.userId, u.username, u.role, p.lastReadAt, p.mutedAt, p.createdAt
    FROM message_thread_participants p
    JOIN users u ON u.id = p.userId
    WHERE p.threadId = ?
    ORDER BY lower(u.username) ASC, u.id ASC
  `).all(threadId);
}

function listThreadMessages(db, threadId, { limit = 100, cursor = null } = {}) {
  const cappedLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 200);
  const cursorSql = cursor ? 'AND (m.createdAt < @cursorCreatedAt OR (m.createdAt = @cursorCreatedAt AND m.id < @cursorId))' : '';
  const rows = db.prepare(`
    SELECT m.*, u.username AS senderUsername
    FROM messages m
    LEFT JOIN users u ON u.id = m.senderUserId
    WHERE m.threadId = @threadId
      AND m.deletedAt IS NULL
      ${cursorSql}
    ORDER BY m.createdAt DESC, m.id DESC
    LIMIT @limit
  `).all({
    threadId,
    ...(cursor ? { cursorCreatedAt: cursor.createdAt, cursorId: cursor.id } : {}),
    limit: cappedLimit + 1,
  });
  return {
    messages: rows.slice(0, cappedLimit).reverse().map(serializeMessage),
    hasMore: rows.length > cappedLimit,
  };
}

function notifyNewMessageRecipients(db, thread, message, senderUser) {
  try {
    const participants = listThreadParticipants(db, thread.id);
    for (const participant of participants) {
      if (participant.userId === senderUser.id) continue;
      if (!userHasCurrentClubAccess(db, participant.userId, thread.clubId)) continue;
      createNotificationForUser(participant.userId, {
        clubId: thread.clubId,
        type: 'new_message',
        title: thread.type === 'session' ? 'New session message' : 'New message',
        body: `${senderUser.username}: ${message.body}`,
        entityType: 'message_thread',
        entityId: thread.id,
        dedupeKey: `new-message:${thread.id}:${participant.userId}`,
        metadata: { threadId: thread.id, messageId: message.id },
      }, { db });
    }
  } catch (err) {
    console.error('new message notification failed', err);
  }
}

function createMessageInThread(db, thread, senderUser, body) {
  const cleanBody = cleanMessageBody(body);
  const message = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO messages (threadId, senderUserId, body)
      VALUES (?, ?, ?)
    `).run(thread.id, senderUser.id, cleanBody);
    db.prepare("UPDATE message_threads SET updatedAt = datetime('now') WHERE id = ?").run(thread.id);
    db.prepare(`
      UPDATE message_thread_participants
      SET lastReadAt = datetime('now')
      WHERE threadId = ? AND userId = ?
    `).run(thread.id, senderUser.id);
    return db.prepare(`
      SELECT m.*, u.username AS senderUsername
      FROM messages m
      LEFT JOIN users u ON u.id = m.senderUserId
      WHERE m.id = ?
    `).get(result.lastInsertRowid);
  })();
  notifyNewMessageRecipients(db, thread, message, senderUser);
  return message;
}

function markThreadRead(db, thread, userId) {
  const result = db.prepare(`
    UPDATE message_thread_participants
    SET lastReadAt = datetime('now')
    WHERE threadId = ? AND userId = ?
  `).run(thread.id, userId);
  try {
    resolveNotificationsByDedupeKey(`new-message:${thread.id}:${userId}`, { db, clubId: thread.clubId });
  } catch (err) {
    console.error('message notification resolve failed', err);
  }
  return result.changes;
}

function countUnreadMessages(db, req) {
  const club = getClubScopedWhere(req, 't');
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM messages m
    JOIN message_threads t ON t.id = m.threadId
    JOIN message_thread_participants p ON p.threadId = t.id AND p.userId = @currentUserId
    WHERE m.deletedAt IS NULL
      AND m.senderUserId != @currentUserId
      AND (p.lastReadAt IS NULL OR m.createdAt > p.lastReadAt)
      ${club.sql}
  `).get({ currentUserId: req.user.id, ...club.params });
  return row?.count ?? 0;
}

module.exports = {
  MAX_MESSAGE_BODY_LENGTH,
  MAX_ANNOUNCEMENT_TITLE_LENGTH,
  buildDirectKey,
  cleanAnnouncementTitle,
  cleanMessageBody,
  countUnreadMessages,
  createClubAnnouncementThread,
  createMessageInThread,
  createOrGetDirectThread,
  listThreadMessages,
  listThreadParticipants,
  listThreads,
  loadAccessibleThread,
  parseMetadata,
  parsePositiveId,
  resolveDirectClubId,
  serializeMessage,
  serializeThread,
  syncExistingSessionThreadParticipants,
  syncSessionThreadParticipants,
  userHasCurrentClubAccess,
  markThreadRead,
};
