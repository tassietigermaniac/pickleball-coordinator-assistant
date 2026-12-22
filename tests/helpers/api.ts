import fs from 'fs';
import path from 'path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, AUTH_STATE, BASE_URL } from './config';

export function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

export async function login(request: APIRequestContext, username: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { username, password },
  });
  expect(response.ok(), `Login failed for ${username}: ${await response.text()}`).toBe(true);
  const payload = await response.json();
  return payload.token as string;
}

export async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  if (fs.existsSync(authPath)) {
    const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const token = stored.origins?.[0]?.localStorage?.find((item: { name: string }) => item.name === 'pb_auth_token')?.value;
    if (token) {
      const probe = await request.get('/api/clubs', { headers: authHeaders(token) });
      if (probe.ok()) return token as string;
    }
  }
  return login(request, ADMIN_USER, ADMIN_PASSWORD);
}

export async function createClub(request: APIRequestContext, adminToken: string, name: string) {
  const response = await request.post('/api/clubs', {
    headers: authHeaders(adminToken),
    data: { name },
  });
  expect(response.ok(), `Create club failed: ${await response.text()}`).toBe(true);
  const payload = await response.json();
  return payload.id as number;
}

export async function createPlayer(
  request: APIRequestContext,
  token: string,
  clubId: number,
  name: string,
  rating = 5,
) {
  const response = await request.post('/api/players', {
    headers: authHeaders(token, clubId),
    data: { name, rating },
  });
  expect(response.ok(), `Create player failed: ${await response.text()}`).toBe(true);
  const payload = await response.json();
  return payload.id as number;
}

export async function createUser(
  request: APIRequestContext,
  adminToken: string,
  data: { username: string; password: string; role: 'admin' | 'coordinator' | 'viewer'; clubId: number },
) {
  const response = await request.post('/api/auth/users', {
    headers: authHeaders(adminToken),
    data,
  });
  expect(response.ok(), `Create user failed: ${await response.text()}`).toBe(true);
  const payload = await response.json();
  return payload.id as number;
}

export async function linkUserToPlayer(
  request: APIRequestContext,
  adminToken: string,
  userId: number,
  linkedPlayerId: number,
) {
  const response = await request.put(`/api/auth/users/${userId}`, {
    headers: authHeaders(adminToken),
    data: { linkedPlayerId },
  });
  expect(response.ok(), `Link user failed: ${await response.text()}`).toBe(true);
}

export async function loginPageWithToken(page: Page, token: string, clubId: number) {
  await page.goto(BASE_URL);
  await page.evaluate(({ storedToken, storedClubId }: { storedToken: string; storedClubId: number }) => {
    localStorage.setItem('pb_auth_token', storedToken);
    localStorage.setItem('pb_club_id', String(storedClubId));
  }, { storedToken: token, storedClubId: clubId });
  await page.reload();
  await page.getByRole('link', { name: /More/ }).waitFor({ timeout: 10_000 });
}
