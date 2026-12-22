const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildDirectKey,
  cleanAnnouncementTitle,
  cleanMessageBody,
  countUnreadMessages,
  createMessageInThread,
  createOrGetDirectThread,
  listThreadParticipants,
  loadAccessibleThread,
  markThreadRead,
  syncSessionThreadParticipants,
} = require('./messages');

function fakeDb() {
  const state = {
    clubs: [],
    users: [],
    userClubs: [],
    sessions: [],
    sessionPlayers: [],
    rounds: [],
    courts: [],
    sitouts: [],
    threads: [],
    participants: [],
    messages: [],
    nextThreadId: 1,
    nextMessageId: 1,
    nowTick: 1,
  };

  const now = () => `2026-05-17 00:00:${String(state.nowTick++).padStart(2, '0')}`;

  function userHasClub(userId, clubId) {
    const user = state.users.find((row) => row.id === userId);
    if (!user || !clubId) return false;
    if (user.role === 'admin' || user.role === 'superuser') return true;
    return state.userClubs.some((row) => row.userId === userId && row.clubId === clubId);
  }

  function threadRow(thread, currentUserId) {
    const participant = state.participants.find((row) => row.threadId === thread.id && row.userId === currentUserId);
    if (!participant) return null;
    const threadMessages = state.messages
      .filter((message) => message.threadId === thread.id && !message.deletedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    const last = threadMessages[0] || null;
    const sender = last ? state.users.find((user) => user.id === last.senderUserId) : null;
    const unreadCount = state.messages.filter((message) => (
      message.threadId === thread.id
      && !message.deletedAt
      && message.senderUserId !== currentUserId
      && (!participant.lastReadAt || message.createdAt > participant.lastReadAt)
    )).length;
    return {
      ...thread,
      lastReadAt: participant.lastReadAt ?? null,
      unreadCount,
      lastMessageId: last?.id ?? null,
      lastMessageSenderUserId: last?.senderUserId ?? null,
      lastMessageSenderUsername: sender?.username ?? null,
      lastMessageBody: last?.body ?? null,
      lastMessageCreatedAt: last?.createdAt ?? null,
    };
  }

  const api = {
    state,
    transaction(fn) {
      return (...args) => fn(...args);
    },
    prepare(sql) {
      return {
        get(...args) {
          if (sql.includes('SELECT id, role FROM users')) {
            const [userId] = args;
            return state.users.find((user) => user.id === userId);
          }
          if (sql.includes('FROM user_clubs') && sql.includes('LIMIT 1')) {
            const [userId, clubId] = args;
            return state.userClubs.find((row) => row.userId === userId && row.clubId === clubId) || null;
          }
          if (sql.includes('SELECT id FROM clubs')) {
            const [clubId] = args;
            return state.clubs.find((club) => club.id === clubId) || null;
          }
          if (sql.includes('SELECT id, username, role FROM users')) {
            const [userId] = args;
            return state.users.find((user) => user.id === userId) || null;
          }
          if (sql.includes('SELECT * FROM message_threads WHERE type = ? AND directKey = ?')) {
            const [, directKey] = args;
            return state.threads.find((thread) => thread.type === 'direct' && thread.directKey === directKey) || null;
          }
          if (sql.includes('SELECT * FROM message_threads WHERE id = ?')) {
            const [threadId] = args;
            return state.threads.find((thread) => thread.id === threadId) || null;
          }
          if (sql.includes("SELECT * FROM message_threads WHERE type = 'session' AND sessionId = ?")) {
            const [sessionId] = args;
            return state.threads.find((thread) => thread.type === 'session' && thread.sessionId === sessionId) || null;
          }
          if (sql.includes('FROM sessions s')) {
            const [sessionId] = args;
            const session = state.sessions.find((row) => row.id === sessionId);
            if (!session) return null;
            const club = state.clubs.find((row) => row.id === session.clubId);
            return { ...session, clubName: club?.name ?? null };
          }
          if (sql.includes('FROM message_threads t') && sql.includes('AND t.id = @threadId')) {
            const params = args[0];
            const thread = state.threads.find((row) => row.id === params.threadId);
            return thread ? threadRow(thread, params.currentUserId) : null;
          }
          if (sql.includes('SELECT m.*, u.username AS senderUsername')) {
            const [messageId] = args;
            const message = state.messages.find((row) => row.id === messageId);
            const sender = message ? state.users.find((user) => user.id === message.senderUserId) : null;
            return message ? { ...message, senderUsername: sender?.username ?? null } : null;
          }
          if (sql.includes('SELECT COUNT(*) AS count') && sql.includes('FROM messages m')) {
            const params = args[0];
            const count = state.messages.filter((message) => {
              const thread = state.threads.find((row) => row.id === message.threadId);
              const participant = state.participants.find((row) => row.threadId === message.threadId && row.userId === params.currentUserId);
              if (!thread || !participant || message.deletedAt || message.senderUserId === params.currentUserId) return false;
              if (params.clubId && thread.clubId !== params.clubId) return false;
              return !participant.lastReadAt || message.createdAt > participant.lastReadAt;
            }).length;
            return { count };
          }
          throw new Error(`Unhandled get SQL: ${sql}`);
        },
        all(...args) {
          if (sql.includes('FROM users u') && sql.includes("u.role IN ('admin', 'superuser')")) {
            const [clubId] = args;
            return state.users
              .filter((user) => user.role === 'admin' || user.role === 'superuser' || (user.role === 'coordinator' && userHasClub(user.id, clubId)))
              .map((user) => ({ id: user.id }));
          }
          if (sql.includes('WHERE u.linkedPlayerId IN')) {
            const [clubId, sessionId] = args;
            const openRoundIds = state.rounds
              .filter((round) => round.sessionId === sessionId && round.status === 'open')
              .map((round) => round.id);
            const playerIds = new Set();
            for (const court of state.courts.filter((row) => openRoundIds.includes(row.roundId))) {
              for (const id of [court.team1Player1Id, court.team1Player2Id, court.team2Player1Id, court.team2Player2Id]) {
                if (id) playerIds.add(id);
              }
            }
            for (const sitout of state.sitouts.filter((row) => openRoundIds.includes(row.roundId))) {
              playerIds.add(sitout.playerId);
            }
            return state.users
              .filter((user) => userHasClub(user.id, clubId) && playerIds.has(user.linkedPlayerId))
              .map((user) => ({ id: user.id }));
          }
          if (sql.includes('JOIN session_players sp')) {
            const [clubId, sessionId] = args;
            const plannedPlayerIds = new Set(
              state.sessionPlayers
                .filter((row) => row.sessionId === sessionId)
                .map((row) => row.playerId),
            );
            return state.users
              .filter((user) => userHasClub(user.id, clubId) && plannedPlayerIds.has(user.linkedPlayerId))
              .map((user) => ({ id: user.id }));
          }
          if (sql.includes('FROM message_thread_participants p')) {
            const [threadId] = args;
            return state.participants
              .filter((participant) => participant.threadId === threadId)
              .map((participant) => {
                const user = state.users.find((row) => row.id === participant.userId);
                return { ...participant, username: user.username, role: user.role };
              })
              .sort((a, b) => a.username.localeCompare(b.username) || a.userId - b.userId);
          }
          throw new Error(`Unhandled all SQL: ${sql}`);
        },
        run(...args) {
          if (sql.includes('INSERT INTO message_threads') && sql.includes("VALUES ('direct'")) {
            const [clubId, directKey, createdByUserId] = args;
            if (state.threads.some((thread) => thread.type === 'direct' && thread.directKey === directKey)) {
              throw new Error('UNIQUE constraint failed: message_threads.directKey');
            }
            const thread = {
              id: state.nextThreadId++,
              type: 'direct',
              clubId,
              sessionId: null,
              directKey,
              createdByUserId,
              title: null,
              createdAt: now(),
              updatedAt: now(),
            };
            state.threads.push(thread);
            return { lastInsertRowid: thread.id, changes: 1 };
          }
          if (sql.includes('INSERT INTO message_threads') && sql.includes("VALUES ('session'")) {
            const [clubId, sessionId, createdByUserId, title] = args;
            if (state.threads.some((thread) => thread.type === 'session' && thread.sessionId === sessionId)) {
              throw new Error('UNIQUE constraint failed: message_threads.sessionId');
            }
            const thread = {
              id: state.nextThreadId++,
              type: 'session',
              clubId,
              sessionId,
              directKey: null,
              createdByUserId,
              title,
              createdAt: now(),
              updatedAt: now(),
            };
            state.threads.push(thread);
            return { lastInsertRowid: thread.id, changes: 1 };
          }
          if (sql.includes('INSERT OR IGNORE INTO message_thread_participants')) {
            const [threadId, userId] = args;
            if (state.participants.some((row) => row.threadId === threadId && row.userId === userId)) {
              return { changes: 0 };
            }
            state.participants.push({ threadId, userId, lastReadAt: null, mutedAt: null, createdAt: now() });
            return { changes: 1 };
          }
          if (sql.includes('INSERT INTO messages')) {
            const [threadId, senderUserId, body] = args;
            const message = {
              id: state.nextMessageId++,
              threadId,
              senderUserId,
              body,
              createdAt: now(),
              editedAt: null,
              deletedAt: null,
            };
            state.messages.push(message);
            return { lastInsertRowid: message.id, changes: 1 };
          }
          if (sql.includes('UPDATE message_threads SET updatedAt')) {
            const [threadId] = args;
            const thread = state.threads.find((row) => row.id === threadId);
            if (thread) thread.updatedAt = now();
            return { changes: thread ? 1 : 0 };
          }
          if (sql.includes('UPDATE message_thread_participants')) {
            const [threadId, userId] = args;
            const participant = state.participants.find((row) => row.threadId === threadId && row.userId === userId);
            if (participant) participant.lastReadAt = now();
            return { changes: participant ? 1 : 0 };
          }
          if (sql.includes('UPDATE notifications')) {
            return { changes: 0 };
          }
          if (sql.includes('DELETE FROM message_thread_participants') && sql.includes('NOT IN')) {
            const [threadId, ...keepIds] = args;
            const before = state.participants.length;
            state.participants = state.participants.filter((row) => (
              row.threadId !== threadId || keepIds.includes(row.userId)
            ));
            return { changes: before - state.participants.length };
          }
          if (sql.includes('DELETE FROM message_thread_participants WHERE threadId = ?')) {
            const [threadId] = args;
            const before = state.participants.length;
            state.participants = state.participants.filter((row) => row.threadId !== threadId);
            return { changes: before - state.participants.length };
          }
          throw new Error(`Unhandled run SQL: ${sql}`);
        },
      };
    },
  };
  return api;
}

function addClub(db, id, name = `Club ${id}`) {
  db.state.clubs.push({ id, name });
}

function addUser(db, id, username, role, clubIds = [], linkedPlayerId = null) {
  db.state.users.push({ id, username, role, linkedPlayerId });
  for (const clubId of clubIds) db.state.userClubs.push({ userId: id, clubId });
}

function req(user, clubId = null, isAllClubs = false) {
  return { user, clubId, isAllClubs };
}

test('message body cleanup rejects empty and overlong text', () => {
  assert.equal(cleanMessageBody('  hello\u0000 world  '), 'hello world');
  assert.throws(() => cleanMessageBody('\u0000  '), /Message body is required/);
  assert.throws(() => cleanMessageBody('x'.repeat(1001)), /1000 characters/);
  assert.equal(cleanAnnouncementTitle('  Courts\u0000 ready  '), 'Courts ready');
  assert.equal(cleanAnnouncementTitle('  '), 'Club announcement');
  assert.throws(() => cleanAnnouncementTitle('x'.repeat(121)), /120 characters/);
});

test('direct threads are deduped and scoped by club in their direct key', () => {
  const db = fakeDb();
  addClub(db, 1);
  addClub(db, 2);
  addUser(db, 1, 'Admin', 'admin');
  addUser(db, 2, 'Viewer', 'viewer', [1, 2]);

  const adminReq = req({ id: 1, username: 'Admin', role: 'admin' }, null, true);
  const clubOne = createOrGetDirectThread(db, adminReq, { clubId: 1, targetUserId: 2 });
  const clubOneAgain = createOrGetDirectThread(db, adminReq, { clubId: 1, targetUserId: 2 });
  const clubTwo = createOrGetDirectThread(db, adminReq, { clubId: 2, targetUserId: 2 });

  assert.equal(clubOne.id, clubOneAgain.id);
  assert.notEqual(clubOne.id, clubTwo.id);
  assert.equal(buildDirectKey(1, 1, 2), 'direct:1:1:2');
  assert.equal(buildDirectKey(2, 2, 1), 'direct:2:1:2');
});

test('thread access requires both participant row and current club membership', () => {
  const db = fakeDb();
  addClub(db, 1);
  addUser(db, 1, 'Coordinator', 'coordinator', [1]);
  addUser(db, 2, 'Viewer', 'viewer', [1]);

  const coordinatorReq = req({ id: 1, username: 'Coordinator', role: 'coordinator' }, 1);
  const viewerReq = req({ id: 2, username: 'Viewer', role: 'viewer' }, 1);
  const thread = createOrGetDirectThread(db, coordinatorReq, { clubId: 1, targetUserId: 2 });

  assert.equal(loadAccessibleThread(db, viewerReq, thread.id).id, thread.id);
  db.state.userClubs = db.state.userClubs.filter((row) => !(row.userId === 2 && row.clubId === 1));
  assert.equal(loadAccessibleThread(db, viewerReq, thread.id), null);
});

test('creating and reading messages updates unread counts without sender spoofing surface', () => {
  delete process.env.NOTIFICATIONS_ENABLED;

  const db = fakeDb();
  addClub(db, 1);
  addUser(db, 1, 'Coordinator', 'coordinator', [1]);
  addUser(db, 2, 'Viewer', 'viewer', [1]);

  const coordinatorReq = req({ id: 1, username: 'Coordinator', role: 'coordinator' }, 1);
  const viewerReq = req({ id: 2, username: 'Viewer', role: 'viewer' }, 1);
  const thread = createOrGetDirectThread(db, coordinatorReq, { clubId: 1, targetUserId: 2 });
  const accessible = loadAccessibleThread(db, coordinatorReq, thread.id);
  const message = createMessageInThread(db, accessible, coordinatorReq.user, '  <b>Hello</b>\u0000  ');

  assert.equal(message.senderUserId, 1);
  assert.equal(message.body, '<b>Hello</b>');
  assert.equal(countUnreadMessages(db, viewerReq), 1);

  const viewerThread = loadAccessibleThread(db, viewerReq, thread.id);
  markThreadRead(db, viewerThread, viewerReq.user.id);
  assert.equal(countUnreadMessages(db, viewerReq), 0);
});

test('session thread sync adds owner, managers, and users linked to the open round', () => {
  const db = fakeDb();
  addClub(db, 1);
  addUser(db, 1, 'Admin', 'admin');
  addUser(db, 2, 'Owner', 'coordinator', [1]);
  addUser(db, 3, 'Court Player', 'viewer', [1], 10);
  addUser(db, 4, 'Sit Out Player', 'viewer', [1], 14);
  addUser(db, 5, 'Not In Round', 'viewer', [1], 20);
  addUser(db, 6, 'Other Club Coordinator', 'coordinator', []);

  db.state.sessions.push({ id: 10, name: 'Friday Social', ownerUserId: 2, clubId: 1 });
  db.state.rounds.push({ id: 20, sessionId: 10, status: 'open' });
  db.state.courts.push({
    id: 30,
    roundId: 20,
    team1Player1Id: 10,
    team1Player2Id: 11,
    team2Player1Id: 12,
    team2Player2Id: 13,
  });
  db.state.sitouts.push({ roundId: 20, playerId: 14 });

  const result = syncSessionThreadParticipants(db, 10, { create: true, createdByUserId: 2 });
  const participantIds = listThreadParticipants(db, result.thread.id)
    .map((participant) => participant.userId)
    .sort((a, b) => a - b);

  assert.deepEqual(participantIds, [1, 2, 3, 4]);
});

test('session thread sync includes users linked to planned session players', () => {
  const db = fakeDb();
  addClub(db, 1);
  addUser(db, 1, 'Admin', 'admin');
  addUser(db, 2, 'Owner', 'coordinator', [1]);
  addUser(db, 3, 'Planned Viewer', 'viewer', [1], 40);
  addUser(db, 4, 'Other Viewer', 'viewer', [1], 41);
  addUser(db, 5, 'Other Club Planned', 'viewer', [2], 40);

  db.state.sessions.push({ id: 10, name: 'Saturday Session', ownerUserId: 2, clubId: 1 });
  db.state.sessionPlayers.push({ sessionId: 10, playerId: 40 });

  const result = syncSessionThreadParticipants(db, 10, { create: true, createdByUserId: 2 });
  const participantIds = listThreadParticipants(db, result.thread.id)
    .map((participant) => participant.userId)
    .sort((a, b) => a - b);

  assert.deepEqual(participantIds, [1, 2, 3]);
});

test('session thread sync removes users no longer linked to planned session players', () => {
  const db = fakeDb();
  addClub(db, 1);
  addUser(db, 1, 'Admin', 'admin');
  addUser(db, 2, 'Owner', 'coordinator', [1]);
  addUser(db, 3, 'Planned Viewer', 'viewer', [1], 40);

  db.state.sessions.push({ id: 10, name: 'Sunday Session', ownerUserId: 2, clubId: 1 });
  db.state.sessionPlayers.push({ sessionId: 10, playerId: 40 });

  const result = syncSessionThreadParticipants(db, 10, { create: true, createdByUserId: 2 });
  assert.deepEqual(
    listThreadParticipants(db, result.thread.id).map((participant) => participant.userId).sort((a, b) => a - b),
    [1, 2, 3],
  );

  db.state.sessionPlayers = [];
  syncSessionThreadParticipants(db, 10, { create: true, createdByUserId: 2 });

  assert.deepEqual(
    listThreadParticipants(db, result.thread.id).map((participant) => participant.userId).sort((a, b) => a - b),
    [1, 2],
  );
});
