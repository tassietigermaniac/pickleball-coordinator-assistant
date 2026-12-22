import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, AUTH_STATE } from '../helpers/config';

const SUPERUSER_USERNAME = 'admin';

async function login(request: APIRequestContext, username: string, password: string) {
  const res = await request.post('/api/auth/login', { data: { username, password } });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { token: string }).token;
}

async function getSuperuserToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find(
    (item: { name: string }) => item.name === 'pb_auth_token',
  )?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  return login(request, SUPERUSER_USERNAME, ADMIN_PASSWORD);
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

test.describe('Superuser role', () => {
  // Track created user IDs for cleanup
  const createdUserIds: number[] = [];

  test.afterEach(async ({ request }) => {
    if (createdUserIds.length === 0) return;
    const token = await getSuperuserToken(request);
    for (const id of createdUserIds) {
      await request.delete(`/api/auth/users/${id}`, { headers: authHeaders(token) });
    }
    createdUserIds.length = 0;
  });

  test('admin account has role superuser after migration', async ({ request }) => {
    const token = await getSuperuserToken(request);
    const res = await request.get('/api/auth/me', { headers: authHeaders(token) });
    expect(res.ok()).toBe(true);
    const me = await res.json() as { role: string };
    expect(me.role).toBe('superuser');
  });

  test('superuser can create an admin account', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const res = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_test_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(res.ok()).toBe(true);
    const { id } = await res.json() as { id: number };
    createdUserIds.push(id);
  });

  test('superuser can edit an admin account', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create test admin
    const createRes = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_edit_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(createRes.ok()).toBe(true);
    const { id } = await createRes.json() as { id: number };
    createdUserIds.push(id);

    // Superuser edits it
    const editRes = await request.put(`/api/auth/users/${id}`, {
      headers: authHeaders(suToken),
      data: { username: `admin_renamed_${suffix}` },
    });
    expect(editRes.ok()).toBe(true);
  });

  test('superuser can demote an admin to coordinator', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create test admin
    const createRes = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_demote_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(createRes.ok()).toBe(true);
    const { id } = await createRes.json() as { id: number };
    createdUserIds.push(id);

    // Demote to coordinator
    const demoteRes = await request.put(`/api/auth/users/${id}`, {
      headers: authHeaders(suToken),
      data: { role: 'coordinator' },
    });
    expect(demoteRes.ok()).toBe(true);

    // Verify role changed
    const usersRes = await request.get('/api/auth/users', { headers: authHeaders(suToken) });
    expect(usersRes.ok()).toBe(true);
    const users = await usersRes.json() as { id: number; role: string }[];
    const updated = users.find((u) => u.id === id);
    expect(updated?.role).toBe('coordinator');
  });

  test('superuser can delete an admin account', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create test admin
    const createRes = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_del_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(createRes.ok()).toBe(true);
    const { id } = await createRes.json() as { id: number };

    // Delete it
    const delRes = await request.delete(`/api/auth/users/${id}`, { headers: authHeaders(suToken) });
    expect(delRes.ok()).toBe(true);
    // Not pushed to createdUserIds since already deleted
  });

  test('regular admin cannot edit another admin account', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create two test admin accounts
    const admin1Res = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_a_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(admin1Res.ok()).toBe(true);
    const { id: admin1Id } = await admin1Res.json() as { id: number };
    createdUserIds.push(admin1Id);

    const admin2Res = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_b_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(admin2Res.ok()).toBe(true);
    const { id: admin2Id } = await admin2Res.json() as { id: number };
    createdUserIds.push(admin2Id);

    // Log in as admin1 and try to edit admin2
    const admin1Token = await login(request, `admin_a_${suffix}`, 'testpass123');
    const editRes = await request.put(`/api/auth/users/${admin2Id}`, {
      headers: authHeaders(admin1Token),
      data: { username: `admin_b_hacked_${suffix}` },
    });
    expect(editRes.status()).toBe(403);
  });

  test('regular admin cannot create an admin account via API', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create a regular admin to use as the requester
    const createAdminRes = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `admin_creator_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(createAdminRes.ok()).toBe(true);
    const { id: adminId } = await createAdminRes.json() as { id: number };
    createdUserIds.push(adminId);

    const adminToken = await login(request, `admin_creator_${suffix}`, 'testpass123');
    const res = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: { username: `admin_attempt_${suffix}`, password: 'testpass123', role: 'admin' },
    });
    expect(res.status()).toBe(403);
  });

  test('cannot create a user with role superuser via API', async ({ request }) => {
    const suToken = await getSuperuserToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const res = await request.post('/api/auth/users', {
      headers: authHeaders(suToken),
      data: { username: `su_attempt_${suffix}`, password: 'testpass123', role: 'superuser' },
    });
    expect(res.status()).toBe(400);
  });
});
