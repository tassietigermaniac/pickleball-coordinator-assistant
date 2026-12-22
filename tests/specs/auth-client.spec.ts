import { expect, test } from '@playwright/test';
import { api, changeAuthPassword, setAuthToken } from '../../src/lib/api';

function deferredResponse() {
  let send!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { send = resolve; });
  return { response, send };
}

test('password rotation handles overlapping expired responses and sign-out', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalFetch = globalThis.fetch;
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  try {
    const passwordResponse = deferredResponse();
    const oldSessionResponse = deferredResponse();
    globalThis.fetch = async (input) => input === '/api/auth/password'
      ? passwordResponse.response
      : oldSessionResponse.response;

    setAuthToken('original-session');
    const change = changeAuthPassword('old-password', 'new-password');
    const outstanding = api.get('/auth/me').catch((error: Error) => error);
    oldSessionResponse.send(Response.json({ code: 'SESSION_INVALID', error: 'Session expired.' }, { status: 401 }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(storage.get('pb_auth_token')).toBe('original-session');

    passwordResponse.send(Response.json({ ok: true, token: 'replacement-session' }));
    await change;
    expect(await outstanding).toBeInstanceOf(Error);
    expect(storage.get('pb_auth_token')).toBe('replacement-session');

    const lateResponse = deferredResponse();
    globalThis.fetch = async () => lateResponse.response;
    const lateChange = changeAuthPassword('new-password', 'next-password');
    setAuthToken(null);
    lateResponse.send(Response.json({ ok: true, token: 'late-session' }));
    await lateChange;
    expect(storage.has('pb_auth_token')).toBe(false);
  } finally {
    setAuthToken(null);
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
