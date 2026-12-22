import { request } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, BASE_URL } from './helpers/config';

async function globalTeardown() {
  if (process.env.PLAYWRIGHT_ENABLE_TEST_CLEANUP !== 'true') return;
  const cleanupToken = process.env.PLAYWRIGHT_TEST_CLEANUP_TOKEN;
  if (!cleanupToken) return;

  const api = await request.newContext({ baseURL: BASE_URL });
  try {
    const login = await api.post('/api/auth/login', {
      data: { username: ADMIN_USER, password: ADMIN_PASSWORD },
    });
    if (!login.ok()) return;
    const { token } = await login.json();
    const cleanup = await api.delete('/api/admin/test-data', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Test-Cleanup-Token': cleanupToken,
      },
    });
    if (!cleanup.ok() && cleanup.status() !== 404) {
      console.warn(`Test cleanup failed: ${cleanup.status()} ${await cleanup.text()}`);
    }
  } finally {
    await api.dispose();
  }
}

export default globalTeardown;
