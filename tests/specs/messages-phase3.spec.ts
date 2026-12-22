import { test, expect } from '@playwright/test';
import { authHeaders, createClub, createPlayer, createUser, getAdminToken, linkUserToPlayer, login } from '../helpers/api';

async function requireMessagingEnabled(request: any, adminToken: string) {
  const featuresResponse = await request.get('/api/features', {
    headers: authHeaders(adminToken),
  });
  expect(featuresResponse.ok(), `Features failed: ${await featuresResponse.text()}`).toBe(true);
  const features = await featuresResponse.json();
  test.skip(!features.messagingEnabled, 'Messaging is disabled for this environment.');
}

test.describe('Messaging Phase 3 API', () => {
  test('message routes are flag-gated, and enabled routes enforce sender identity', async ({ request }) => {
    const adminToken = await getAdminToken(request);

    const featuresResponse = await request.get('/api/features', {
      headers: authHeaders(adminToken),
    });
    expect(featuresResponse.ok(), `Features failed: ${await featuresResponse.text()}`).toBe(true);
    const features = await featuresResponse.json();

    if (!features.messagingEnabled) {
      const disabled = await request.get('/api/messages/unread-count', {
        headers: authHeaders(adminToken),
      });
      expect(disabled.status()).toBe(404);
      return;
    }

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages Phase3 ${suffix}`);
    const viewerUserId = await createUser(request, adminToken, {
      username: `msg-viewer-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });
    const viewerToken = await login(request, `msg-viewer-${suffix}`, 'pass123');

    const directResponse = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(adminToken),
      data: { clubId, targetUserId: viewerUserId },
    });
    expect(directResponse.ok(), `Create direct failed: ${await directResponse.text()}`).toBe(true);
    const thread = (await directResponse.json()).thread;

    const spoofedSend = await request.post(`/api/messages/threads/${thread.id}/messages`, {
      headers: authHeaders(adminToken),
      data: { senderUserId: viewerUserId, body: 'Hello from admin' },
    });
    expect(spoofedSend.ok(), `Send failed: ${await spoofedSend.text()}`).toBe(true);
    const sent = (await spoofedSend.json()).message;
    expect(sent.senderUserId).not.toBe(viewerUserId);

    const viewerThread = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(viewerThread.ok(), `Viewer thread failed: ${await viewerThread.text()}`).toBe(true);
    const viewerPayload = await viewerThread.json();
    expect(viewerPayload.messages).toEqual([
      expect.objectContaining({ body: 'Hello from admin' }),
    ]);

    const viewerStartsDirect = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(viewerToken, clubId),
      data: { targetUserId: 1 },
    });
    expect(viewerStartsDirect.status()).toBe(403);
  });

  test('direct thread creation is idempotent and unread counts clear on read', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages Dedupe ${suffix}`);
    const viewerUserId = await createUser(request, adminToken, {
      username: `msg-dedupe-viewer-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });
    const viewerToken = await login(request, `msg-dedupe-viewer-${suffix}`, 'pass123');

    const first = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(adminToken),
      data: { clubId, targetUserId: viewerUserId },
    });
    expect(first.ok(), `Create first direct failed: ${await first.text()}`).toBe(true);
    const firstThread = (await first.json()).thread;

    const second = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(adminToken),
      data: { clubId, targetUserId: viewerUserId },
    });
    expect(second.ok(), `Create second direct failed: ${await second.text()}`).toBe(true);
    expect((await second.json()).thread.id).toBe(firstThread.id);

    const sent = await request.post(`/api/messages/threads/${firstThread.id}/messages`, {
      headers: authHeaders(adminToken),
      data: { body: 'Read me once' },
    });
    expect(sent.ok(), `Send failed: ${await sent.text()}`).toBe(true);

    const unread = await request.get('/api/messages/unread-count', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(unread.ok(), `Unread failed: ${await unread.text()}`).toBe(true);
    expect((await unread.json()).count).toBe(1);

    const read = await request.put(`/api/messages/threads/${firstThread.id}/read`, {
      headers: authHeaders(viewerToken, clubId),
      data: {},
    });
    expect(read.ok(), `Read failed: ${await read.text()}`).toBe(true);

    const unreadAfter = await request.get('/api/messages/unread-count', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(unreadAfter.ok(), `Unread after failed: ${await unreadAfter.text()}`).toBe(true);
    expect((await unreadAfter.json()).count).toBe(0);
  });

  test('thread access is participant-only and removed club membership loses access', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubAId = await createClub(request, adminToken, `Messages Access A ${suffix}`);
    const clubBId = await createClub(request, adminToken, `Messages Access B ${suffix}`);
    const viewerAId = await createUser(request, adminToken, {
      username: `msg-access-a-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId: clubAId,
    });
    const viewerBId = await createUser(request, adminToken, {
      username: `msg-access-b-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId: clubAId,
    });
    const viewerAToken = await login(request, `msg-access-a-${suffix}`, 'pass123');
    const viewerBToken = await login(request, `msg-access-b-${suffix}`, 'pass123');

    const addClubB = await request.post(`/api/auth/users/${viewerAId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addClubB.ok(), `Add second club failed: ${await addClubB.text()}`).toBe(true);

    const direct = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(adminToken),
      data: { clubId: clubAId, targetUserId: viewerAId },
    });
    expect(direct.ok(), `Create direct failed: ${await direct.text()}`).toBe(true);
    const thread = (await direct.json()).thread;

    const guessed = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerBToken, clubAId),
    });
    expect(guessed.status()).toBe(404);

    const participantRead = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerAToken, clubAId),
    });
    expect(participantRead.ok(), `Participant read failed: ${await participantRead.text()}`).toBe(true);

    const removeClubA = await request.delete(`/api/auth/users/${viewerAId}/clubs/${clubAId}`, {
      headers: authHeaders(adminToken),
    });
    expect(removeClubA.ok(), `Remove club failed: ${await removeClubA.text()}`).toBe(true);

    const staleRead = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerAToken, clubAId),
    });
    expect(staleRead.status()).toBe(403);
  });

  test('message body validation rejects empty and overlong messages', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages Body ${suffix}`);
    const viewerUserId = await createUser(request, adminToken, {
      username: `msg-body-viewer-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });

    const direct = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(adminToken),
      data: { clubId, targetUserId: viewerUserId },
    });
    expect(direct.ok(), `Create direct failed: ${await direct.text()}`).toBe(true);
    const thread = (await direct.json()).thread;

    const empty = await request.post(`/api/messages/threads/${thread.id}/messages`, {
      headers: authHeaders(adminToken),
      data: { body: ' \u0000 ' },
    });
    expect(empty.status()).toBe(400);

    const overlong = await request.post(`/api/messages/threads/${thread.id}/messages`, {
      headers: authHeaders(adminToken),
      data: { body: 'x'.repeat(1001) },
    });
    expect(overlong.status()).toBe(400);

    const htmlText = await request.post(`/api/messages/threads/${thread.id}/messages`, {
      headers: authHeaders(adminToken),
      data: { body: '<script>alert(1)</script>' },
    });
    expect(htmlText.ok(), `HTML-looking text failed: ${await htmlText.text()}`).toBe(true);
    expect((await htmlText.json()).message.body).toBe('<script>alert(1)</script>');
  });

  test('cross-club session thread creation is rejected', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubAId = await createClub(request, adminToken, `Messages Session A ${suffix}`);
    const clubBId = await createClub(request, adminToken, `Messages Session B ${suffix}`);
    const coordinatorAId = await createUser(request, adminToken, {
      username: `msg-session-coord-a-${suffix}`,
      password: 'pass123',
      role: 'coordinator',
      clubId: clubAId,
    });
    const coordinatorAToken = await login(request, `msg-session-coord-a-${suffix}`, 'pass123');

    const createSessionB = await request.post('/api/sessions', {
      headers: authHeaders(adminToken, clubBId),
      data: { name: `Messages Session ${suffix}` },
    });
    expect(createSessionB.ok(), `Create session failed: ${await createSessionB.text()}`).toBe(true);
    const sessionBId = (await createSessionB.json()).id;

    const crossClub = await request.post('/api/messages/threads/session', {
      headers: authHeaders(coordinatorAToken, clubAId),
      data: { sessionId: sessionBId },
    });
    expect(crossClub.status()).toBe(403);

    const selfTarget = await request.post('/api/messages/threads/direct', {
      headers: authHeaders(coordinatorAToken, clubAId),
      data: { targetUserId: coordinatorAId },
    });
    expect(selfTarget.status()).toBe(400);
  });

  test('unauthorised viewers cannot create session chat side effects', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages Session Guard ${suffix}`);
    await createUser(request, adminToken, {
      username: `msg-session-guard-viewer-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });
    const viewerToken = await login(request, `msg-session-guard-viewer-${suffix}`, 'pass123');

    const createSession = await request.post('/api/sessions', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `Messages Guard Session ${suffix}` },
    });
    expect(createSession.ok(), `Create session failed: ${await createSession.text()}`).toBe(true);
    const sessionId = (await createSession.json()).id;

    const viewerCreate = await request.post('/api/messages/threads/session', {
      headers: authHeaders(viewerToken, clubId),
      data: { sessionId },
    });
    expect(viewerCreate.status()).toBe(403);

    const adminThreads = await request.get('/api/messages/threads', {
      headers: authHeaders(adminToken, clubId),
    });
    expect(adminThreads.ok(), `List admin threads failed: ${await adminThreads.text()}`).toBe(true);
    const adminPayload = await adminThreads.json();
    expect(adminPayload.threads.some((thread: { type: string; sessionId: number | null }) => (
      thread.type === 'session' && thread.sessionId === sessionId
    ))).toBe(false);
  });

  test('session chat includes viewers linked to planned session players', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages Planned Session ${suffix}`);
    const playerId = await createPlayer(request, adminToken, clubId, `msg-planned-player-${suffix}`, 5);
    const viewerId = await createUser(request, adminToken, {
      username: `msg-planned-viewer-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });
    await linkUserToPlayer(request, adminToken, viewerId, playerId);
    const viewerToken = await login(request, `msg-planned-viewer-${suffix}`, 'pass123');

    const createSession = await request.post('/api/sessions', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `Messages Planned Session ${suffix}` },
    });
    expect(createSession.ok(), `Create session failed: ${await createSession.text()}`).toBe(true);
    const sessionId = (await createSession.json()).id;

    const viewerCreate = await request.post('/api/messages/threads/session', {
      headers: authHeaders(viewerToken, clubId),
      data: { sessionId },
    });
    expect(viewerCreate.status()).toBe(403);

    const createThread = await request.post('/api/messages/threads/session', {
      headers: authHeaders(adminToken, clubId),
      data: { sessionId },
    });
    expect(createThread.ok(), `Create session thread failed: ${await createThread.text()}`).toBe(true);
    const thread = (await createThread.json()).thread;

    const viewerBeforeRoster = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(viewerBeforeRoster.status()).toBe(404);

    const saveRoster = await request.put(`/api/sessions/${sessionId}/players`, {
      headers: authHeaders(adminToken, clubId),
      data: { playerIds: [playerId] },
    });
    expect(saveRoster.ok(), `Save roster failed: ${await saveRoster.text()}`).toBe(true);

    const viewerThread = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(viewerThread.ok(), `Viewer thread failed: ${await viewerThread.text()}`).toBe(true);
    const payload = await viewerThread.json();
    expect(payload.participants.map((participant: { userId: number }) => participant.userId)).toContain(viewerId);

    const clearRoster = await request.put(`/api/sessions/${sessionId}/players`, {
      headers: authHeaders(adminToken, clubId),
      data: { playerIds: [] },
    });
    expect(clearRoster.ok(), `Clear roster failed: ${await clearRoster.text()}`).toBe(true);

    const viewerAfterRemoval = await request.get(`/api/messages/threads/${thread.id}`, {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(viewerAfterRemoval.status()).toBe(404);
  });

  test('club announcements are manager-created and scoped to current club users', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    await requireMessagingEnabled(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubAId = await createClub(request, adminToken, `Messages Announcement A ${suffix}`);
    const clubBId = await createClub(request, adminToken, `Messages Announcement B ${suffix}`);
    const coordinatorAId = await createUser(request, adminToken, {
      username: `msg-announcement-coord-${suffix}`,
      password: 'pass123',
      role: 'coordinator',
      clubId: clubAId,
    });
    const viewerAId = await createUser(request, adminToken, {
      username: `msg-announcement-viewer-a-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId: clubAId,
    });
    const viewerBId = await createUser(request, adminToken, {
      username: `msg-announcement-viewer-b-${suffix}`,
      password: 'pass123',
      role: 'viewer',
      clubId: clubBId,
    });
    const coordinatorToken = await login(request, `msg-announcement-coord-${suffix}`, 'pass123');
    const viewerAToken = await login(request, `msg-announcement-viewer-a-${suffix}`, 'pass123');
    const viewerBToken = await login(request, `msg-announcement-viewer-b-${suffix}`, 'pass123');

    const viewerCreate = await request.post('/api/messages/threads/club-announcement', {
      headers: authHeaders(viewerAToken, clubAId),
      data: { title: 'Viewer announcement', body: 'Should not send' },
    });
    expect(viewerCreate.status()).toBe(403);

    const create = await request.post('/api/messages/threads/club-announcement', {
      headers: authHeaders(coordinatorToken, clubAId),
      data: {
        title: `Court update ${suffix}`,
        body: `Courts are ready ${suffix}`,
      },
    });
    expect(create.ok(), `Create announcement failed: ${await create.text()}`).toBe(true);
    const payload = await create.json();
    expect(payload.thread).toMatchObject({
      type: 'club_announcement',
      clubId: clubAId,
      title: `Court update ${suffix}`,
      createdByUserId: coordinatorAId,
    });
    expect(payload.message).toMatchObject({
      body: `Courts are ready ${suffix}`,
      senderUserId: coordinatorAId,
    });
    expect(payload.participantCount).toBeGreaterThanOrEqual(3);

    const viewerAThread = await request.get(`/api/messages/threads/${payload.thread.id}`, {
      headers: authHeaders(viewerAToken, clubAId),
    });
    expect(viewerAThread.ok(), `Viewer A announcement failed: ${await viewerAThread.text()}`).toBe(true);
    const viewerAPayload = await viewerAThread.json();
    expect(viewerAPayload.participants.map((participant: { userId: number }) => participant.userId)).toContain(viewerAId);
    expect(viewerAPayload.messages).toEqual([
      expect.objectContaining({ body: `Courts are ready ${suffix}` }),
    ]);

    const unread = await request.get('/api/messages/unread-count', {
      headers: authHeaders(viewerAToken, clubAId),
    });
    expect(unread.ok(), `Unread announcement failed: ${await unread.text()}`).toBe(true);
    expect((await unread.json()).count).toBe(1);

    const viewerBThread = await request.get(`/api/messages/threads/${payload.thread.id}`, {
      headers: authHeaders(viewerBToken, clubBId),
    });
    expect(viewerBThread.status()).toBe(404);
    expect(viewerBId).toBeGreaterThan(0);
  });
});
