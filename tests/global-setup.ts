import path from 'path';
import { chromium } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, AUTH_STATE, BASE_URL } from './helpers/config';

async function cleanupOldTestData(page: import('@playwright/test').Page, token: string) {
  if (process.env.PLAYWRIGHT_ENABLE_TEST_CLEANUP !== 'true') return;
  const cleanupToken = process.env.PLAYWRIGHT_TEST_CLEANUP_TOKEN;
  if (!cleanupToken) return;
  const cleanup = await page.request.delete(`${BASE_URL}/api/admin/test-data`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Test-Cleanup-Token': cleanupToken,
    },
  });
  if (!cleanup.ok() && cleanup.status() !== 404) {
    console.warn(`Pre-test cleanup failed: ${cleanup.status()} ${await cleanup.text()}`);
  }
}

async function globalSetup() {
  const authPath = path.join(__dirname, AUTH_STATE);

  const browser = await chromium.launch();
  const page = await browser.newPage();

  const res = await page.request.post(`${BASE_URL}/api/auth/login`, {
    data: { username: ADMIN_USER, password: ADMIN_PASSWORD },
  });
  if (!res.ok()) {
    throw new Error(`Global setup login failed: ${await res.text()}`);
  }
  const { token } = await res.json();

  await cleanupOldTestData(page, token);

  const clubsRes = await page.request.get(`${BASE_URL}/api/clubs`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const clubs = await clubsRes.json();
  const clubId = clubs[0]?.id ?? null;

  // Mark tour as offered so the onboarding modal does not intercept test clicks.
  await page.request.put(`${BASE_URL}/api/auth/tour-state`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { tourOffered: true, tourCompleted: false },
  });
  // Re-login to get an updated JWT with tourOffered=true.
  const res2 = await page.request.post(`${BASE_URL}/api/auth/login`, {
    data: { username: ADMIN_USER, password: ADMIN_PASSWORD },
  });
  const { token: token2 } = await res2.json();

  await page.goto(BASE_URL);
  await page.evaluate(
    ({ t, c }: { t: string; c: string }) => {
      localStorage.setItem('pb_auth_token', t);
      if (c) localStorage.setItem('pb_club_id', c);
    },
    { t: token2, c: clubId !== null ? String(clubId) : '' },
  );
  await page.context().storageState({ path: authPath });

  await browser.close();
}

export default globalSetup;
