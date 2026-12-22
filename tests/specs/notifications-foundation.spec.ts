import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from '../helpers/config';

async function login(request: APIRequestContext) {
  const response = await request.post('/api/auth/login', {
    data: { username: ADMIN_USER, password: ADMIN_PASSWORD },
  });
  expect(response.ok(), `Login failed: ${await response.text()}`).toBe(true);
  return (await response.json()).token as string;
}

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

test.describe('Messaging and notifications foundation', () => {
  test('feature flags are reported and disabled notification routes stay inert', async ({ request }) => {
    const token = await login(request);
    const featuresResponse = await request.get('/api/features', {
      headers: authHeaders(token),
    });
    expect(featuresResponse.ok(), `Features failed: ${await featuresResponse.text()}`).toBe(true);
    const features = await featuresResponse.json();
    expect(typeof features.notificationsEnabled).toBe('boolean');
    expect(typeof features.messagingEnabled).toBe('boolean');

    const notificationsResponse = await request.get('/api/notifications/unread-count', {
      headers: authHeaders(token),
    });
    if (features.notificationsEnabled) {
      expect(notificationsResponse.ok(), `Notifications failed: ${await notificationsResponse.text()}`).toBe(true);
      const payload = await notificationsResponse.json();
      expect(typeof payload.count).toBe('number');
    } else {
      expect(notificationsResponse.status()).toBe(404);
    }
  });
});
