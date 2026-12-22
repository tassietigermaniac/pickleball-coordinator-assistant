import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { authHeaders, createClub, createUser, getAdminToken, login, loginPageWithToken } from '../helpers/api';

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function requirePhase4Features(request: APIRequestContext, adminToken: string) {
  const featuresResponse = await request.get('/api/features', {
    headers: authHeaders(adminToken),
  });
  expect(featuresResponse.ok(), `Features failed: ${await featuresResponse.text()}`).toBe(true);
  const features = await featuresResponse.json();
  test.skip(!features.messagingEnabled, 'Messaging is disabled for this environment.');
  test.skip(!features.notificationsEnabled, 'Notifications are disabled for this environment.');
}

async function setupUnreadDirect(request: APIRequestContext, label: string) {
  const adminToken = await getAdminToken(request);
  await requirePhase4Features(request, adminToken);

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const clubId = await createClub(request, adminToken, `Messages UI ${label} ${suffix}`);
  const viewerUserId = await createUser(request, adminToken, {
    username: `msg-ui-${label}-viewer-${suffix}`,
    password: 'pass123',
    role: 'viewer',
    clubId,
  });
  const viewerToken = await login(request, `msg-ui-${label}-viewer-${suffix}`, 'pass123');

  const direct = await request.post('/api/messages/threads/direct', {
    headers: authHeaders(adminToken),
    data: { clubId, targetUserId: viewerUserId },
  });
  expect(direct.ok(), `Create direct failed: ${await direct.text()}`).toBe(true);
  const thread = (await direct.json()).thread;
  const body = `Phase 4 UI hello ${label} ${suffix}`;
  const send = await request.post(`/api/messages/threads/${thread.id}/messages`, {
    headers: authHeaders(adminToken),
    data: { body },
  });
  expect(send.ok(), `Seed message failed: ${await send.text()}`).toBe(true);

  return { adminToken, clubId, viewerToken, threadId: thread.id as number, body };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(2);
}

async function expectMinTouchTarget(page: Page, label: RegExp | string) {
  const box = await page.getByRole('button', { name: label }).boundingBox();
  expect(box, `No button box found for ${String(label)}`).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

test.describe('Messaging and notifications Phase 4 UI', () => {
  test('notification center marks read and viewer can reply from the message thread', async ({ page, request }) => {
    const fixture = await setupUnreadDirect(request, 'reply');
    await loginPageWithToken(page, fixture.viewerToken, fixture.clubId);

    await expect(page.getByRole('button', { name: /Messages, 1 unread/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /Notifications, 1 unread/ })).toBeVisible();

    await page.getByRole('button', { name: /Notifications, 1 unread/ }).click();
    await expect(page.getByText('Notifications', { exact: true })).toBeVisible();
    await expect(page.getByText(fixture.body)).toBeVisible();
    await page.getByRole('button', { name: /Open message for/ }).click();
    await expect(page.getByText('Direct message', { exact: true })).toBeVisible();
    await expect(page.getByText(fixture.body)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
    await page.getByLabel('Message text').fill('Reply from the Phase 4 UI');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByLabel('Message text')).toHaveValue('');
    await expect(page.getByText('Reply from the Phase 4 UI')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Messages' })).toBeVisible();

    const unreadMessages = await request.get('/api/messages/unread-count', {
      headers: authHeaders(fixture.viewerToken, fixture.clubId),
    });
    expect(unreadMessages.ok(), `Unread messages failed: ${await unreadMessages.text()}`).toBe(true);
    expect((await unreadMessages.json()).count).toBe(0);

    const unreadNotifications = await request.get('/api/notifications/unread-count', {
      headers: authHeaders(fixture.viewerToken, fixture.clubId),
    });
    expect(unreadNotifications.ok(), `Unread notifications failed: ${await unreadNotifications.text()}`).toBe(true);
    expect((await unreadNotifications.json()).count).toBe(0);
  });

  test('notification center mark-all clears unread state', async ({ page, request }) => {
    const fixture = await setupUnreadDirect(request, 'markall');
    await loginPageWithToken(page, fixture.viewerToken, fixture.clubId);

    await expect(page.getByRole('button', { name: /Notifications, 1 unread/ })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Notifications, 1 unread/ }).click();
    await expect(page.getByText('Notifications', { exact: true })).toBeVisible();
    await expect(page.getByText(fixture.body)).toBeVisible();
    await page.getByRole('button', { name: 'Mark all notifications read' }).click();
    await expect(page.getByText('All caught up')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark all notifications read' })).toBeDisabled();

    const unreadNotifications = await request.get('/api/notifications/unread-count', {
      headers: authHeaders(fixture.viewerToken, fixture.clubId),
    });
    expect(unreadNotifications.ok(), `Unread notifications failed: ${await unreadNotifications.text()}`).toBe(true);
    expect((await unreadNotifications.json()).count).toBe(0);
  });

  test('manager can compose a club announcement and club viewers receive it', async ({ page, request }) => {
    const adminToken = await getAdminToken(request);
    await requirePhase4Features(request, adminToken);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const clubId = await createClub(request, adminToken, `Messages UI Announcement ${suffix}`);
    const viewerUsername = `msg-ui-announcement-viewer-${suffix}`;
    await createUser(request, adminToken, {
      username: viewerUsername,
      password: 'pass123',
      role: 'viewer',
      clubId,
    });
    const viewerToken = await login(request, viewerUsername, 'pass123');
    const title = `Club update ${suffix}`;
    const body = `Courts are ready for announcement ${suffix}`;

    await loginPageWithToken(page, adminToken, clubId);
    await page.getByRole('button', { name: 'Messages' }).click();
    await expect(page.getByText('Messages', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Create club announcement' }).click();
    await expect(page.getByRole('button', { name: 'Send club announcement' })).toBeDisabled();
    await page.getByLabel('Announcement title').fill(title);
    await page.getByLabel('Announcement message').fill(body);
    await page.getByRole('button', { name: 'Send club announcement' }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();

    const unreadMessages = await request.get('/api/messages/unread-count', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(unreadMessages.ok(), `Viewer unread messages failed: ${await unreadMessages.text()}`).toBe(true);
    expect((await unreadMessages.json()).count).toBe(1);

    const unreadNotifications = await request.get('/api/notifications/unread-count', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(unreadNotifications.ok(), `Viewer unread notifications failed: ${await unreadNotifications.text()}`).toBe(true);
    expect((await unreadNotifications.json()).count).toBe(1);

    await loginPageWithToken(page, viewerToken, clubId);
    await expect(page.getByRole('button', { name: /Messages, 1 unread/ })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Messages, 1 unread/ }).click();
    await expect(page.getByRole('button', { name: 'Create club announcement' })).toHaveCount(0);
    await page.getByRole('button', { name: new RegExp(`${escapeRegExp(title)}.*1 unread`) }).click();
    await expect(page.getByText(body)).toBeVisible();
  });

  test('mobile header buttons keep 44px touch targets and message screen does not overflow', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await setupUnreadDirect(request, 'mobile');
    await loginPageWithToken(page, fixture.viewerToken, fixture.clubId);

    await expect(page.getByRole('button', { name: /Messages, 1 unread/ })).toBeVisible({ timeout: 10_000 });
    await expectMinTouchTarget(page, /Messages, 1 unread/);
    await expectMinTouchTarget(page, /Notifications, 1 unread/);
    await expectMinTouchTarget(page, 'Account menu');

    await page.getByRole('button', { name: /Messages, 1 unread/ }).click();
    await page.getByRole('button', { name: /Direct message.*1 unread/ }).click();
    await expect(page.getByText(fixture.body)).toBeVisible();
    await expect(page.getByLabel('Message text')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
