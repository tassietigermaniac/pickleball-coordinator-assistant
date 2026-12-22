const express = require('express');
const rateLimit = require('express-rate-limit');
const { getDb } = require('../db');
const { requireMessagingEnabled } = require('../utils/features');
const {
  countUnreadMessages,
  createClubAnnouncementThread,
  createMessageInThread,
  createOrGetDirectThread,
  listThreadMessages,
  listThreadParticipants,
  listThreads,
  loadAccessibleThread,
  markThreadRead,
  parsePositiveId,
  resolveDirectClubId,
  serializeMessage,
  serializeThread,
  syncSessionThreadParticipants,
  userHasCurrentClubAccess,
} = require('../utils/messages');

const router = express.Router();

router.use(requireMessagingEnabled);

const messageRateLimitMax = Number.parseInt(process.env.MESSAGE_RATE_LIMIT_MAX || '60', 10);
const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number.isFinite(messageRateLimitMax) && messageRateLimitMax > 0 ? messageRateLimitMax : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages. Please slow down and try again shortly.' },
});

function parseLimit(value, fallback = 50, max = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function parseCursor(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const [date, idText] = value.split('|');
  const id = parsePositiveId(idText);
  if (!date || !id) return null;
  return { createdAt: date, updatedAt: date, id };
}

function serializeCursor(row, dateField = 'createdAt') {
  return row ? `${row[dateField]}|${row.id}` : null;
}

function sendError(res, err, fallback = 'Request failed.') {
  const status = Number.isSafeInteger(err?.status) ? err.status : 400;
  res.status(status).json({ error: err?.message || fallback });
}

function requireThread(req, res) {
  const db = getDb();
  const thread = loadAccessibleThread(db, req, req.params.threadId);
  if (!thread) {
    res.status(404).json({ error: 'Thread not found.' });
    return null;
  }
  return { db, thread };
}

router.get('/threads', (req, res) => {
  const db = getDb();
  const limit = parseLimit(req.query.limit, 50, 100);
  const cursor = parseCursor(req.query.cursor);
  const page = listThreads(db, req, { limit, cursor });
  res.json({
    threads: page.threads,
    nextCursor: page.hasMore ? serializeCursor(page.threads[page.threads.length - 1], 'updatedAt') : null,
  });
});

router.get('/unread-count', (req, res) => {
  res.json({ count: countUnreadMessages(getDb(), req) });
});

router.post('/threads/direct', (req, res) => {
  if (req.user.role === 'viewer') {
    return res.status(403).json({ error: 'Viewers can reply to messages, but cannot start new direct messages.' });
  }
  try {
    const db = getDb();
    const clubId = resolveDirectClubId(db, req, req.body?.clubId);
    const thread = createOrGetDirectThread(db, req, {
      clubId,
      targetUserId: req.body?.targetUserId,
    });
    const accessible = loadAccessibleThread(db, req, thread.id);
    res.status(201).json({ thread: serializeThread(accessible || thread) });
  } catch (err) {
    sendError(res, err, 'Could not create direct thread.');
  }
});

router.post('/threads/session', (req, res) => {
  if (req.user.role === 'viewer') {
    return res.status(403).json({ error: 'Viewers can reply to session messages, but cannot start session chats.' });
  }
  try {
    const db = getDb();
    const sessionId = parsePositiveId(req.body?.sessionId);
    if (!sessionId) return res.status(400).json({ error: 'Session is required.' });
    const session = db.prepare('SELECT id, clubId FROM sessions WHERE id = ?').get(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (!userHasCurrentClubAccess(db, req.user.id, session.clubId)) {
      return res.status(403).json({ error: 'Not assigned to this club.' });
    }
    if (!req.isAllClubs && req.clubId !== session.clubId) {
      return res.status(403).json({ error: 'Not authorised.' });
    }
    const { result, accessible } = db.transaction(() => {
      const synced = syncSessionThreadParticipants(db, sessionId, {
        create: true,
        createdByUserId: req.user.id,
      });
      if (!synced.thread) {
        const error = new Error('Session not found.');
        error.status = 404;
        throw error;
      }
      const visibleThread = loadAccessibleThread(db, req, synced.thread.id);
      if (!visibleThread) {
        const error = new Error('Not authorised.');
        error.status = 403;
        throw error;
      }
      return { result: synced, accessible: visibleThread };
    })();
    res.status(201).json({ thread: serializeThread(accessible), addedParticipants: result.added });
  } catch (err) {
    sendError(res, err, 'Could not create session thread.');
  }
});

router.post('/threads/club-announcement', messageLimiter, (req, res) => {
  if (req.user.role === 'viewer') {
    return res.status(403).json({ error: 'Viewers cannot create club announcements.' });
  }
  try {
    const db = getDb();
    const clubId = resolveDirectClubId(db, req, req.body?.clubId);
    const result = createClubAnnouncementThread(db, req, {
      clubId,
      title: req.body?.title,
      body: req.body?.body,
    });
    const accessible = loadAccessibleThread(db, req, result.thread.id);
    if (!accessible) return res.status(403).json({ error: 'Not authorised.' });
    res.status(201).json({
      thread: serializeThread(accessible),
      message: serializeMessage(result.message),
      participantCount: result.participantCount,
    });
  } catch (err) {
    sendError(res, err, 'Could not create club announcement.');
  }
});

router.get('/threads/:threadId', (req, res) => {
  const loaded = requireThread(req, res);
  if (!loaded) return;
  const { db, thread } = loaded;
  const limit = parseLimit(req.query.limit, 100, 200);
  const cursor = parseCursor(req.query.cursor);
  const page = listThreadMessages(db, thread.id, { limit, cursor });
  res.json({
    thread: serializeThread(thread),
    participants: listThreadParticipants(db, thread.id),
    messages: page.messages,
    nextCursor: page.hasMore ? serializeCursor(page.messages[0]) : null,
  });
});

router.post('/threads/:threadId/messages', messageLimiter, (req, res) => {
  const loaded = requireThread(req, res);
  if (!loaded) return;
  const { db, thread } = loaded;
  try {
    const message = createMessageInThread(db, thread, req.user, req.body?.body);
    res.status(201).json({ message: serializeMessage(message) });
  } catch (err) {
    sendError(res, err, 'Could not send message.');
  }
});

router.put('/threads/:threadId/read', (req, res) => {
  const loaded = requireThread(req, res);
  if (!loaded) return;
  const { db, thread } = loaded;
  markThreadRead(db, thread, req.user.id);
  res.json({ ok: true });
});

module.exports = router;
