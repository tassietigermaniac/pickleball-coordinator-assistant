const API_BASE = '/api';
const PASSWORD_PATH = '/auth/password';

let _token: string | null = null;
let _clubId: string | null = null; // 'all', number as string, or null
let _onUnauthorized: (() => void) | null = null;
let pendingPasswordChange: { token: string | null; result: Promise<void> } | undefined;

export function setAuthToken(token: string | null) {
  _token = token;
  if (token) {
    localStorage.setItem('pb_auth_token', token);
  } else {
    localStorage.removeItem('pb_auth_token');
  }
}

export function loadStoredToken(): string | null {
  _token = localStorage.getItem('pb_auth_token');
  return _token;
}

export function setClubId(id: number | 'all' | null) {
  _clubId = id === null ? null : String(id);
  if (_clubId !== null) {
    localStorage.setItem('pb_club_id', _clubId);
  } else {
    localStorage.removeItem('pb_club_id');
  }
}

export function loadStoredClubId(): number | 'all' | null {
  const stored = localStorage.getItem('pb_club_id');
  if (!stored) return 'all';
  if (stored === 'all') return 'all';
  const n = parseInt(stored, 10);
  return Number.isFinite(n) ? n : 'all';
}

export function setUnauthorizedHandler(fn: () => void) {
  _onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const tokenAtSend = _token;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (tokenAtSend) headers['Authorization'] = `Bearer ${tokenAtSend}`;
  if (_clubId !== null) headers['X-Club-Id'] = _clubId;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    if (res.status === 401 && payload?.code === 'SESSION_INVALID' && tokenAtSend && _token === tokenAtSend) {
      const pending = pendingPasswordChange;
      // An overlapping request can get a 401 before password rotation delivers its replacement token.
      if (path !== PASSWORD_PATH && pending?.token === tokenAtSend) {
        await pending.result.catch(() => {});
      }
      if (_token === tokenAtSend) {
        setAuthToken(null);
        _onUnauthorized?.();
      }
    }
    throw new Error(typeof payload?.error === 'string' ? payload.error : 'Request failed');
  }

  return res.json() as Promise<T>;
}

export async function changeAuthPassword(currentPassword: string, newPassword: string): Promise<void> {
  const tokenAtStart = _token;
  if (pendingPasswordChange?.token === tokenAtStart) {
    throw new Error('A password change is already in progress.');
  }
  const result = request<{ token?: string }>('PUT', PASSWORD_PATH, { currentPassword, newPassword })
    .then(({ token }) => {
      if (token && tokenAtStart && _token === tokenAtStart) setAuthToken(token);
    });
  const pending = { token: tokenAtStart, result };
  pendingPasswordChange = pending;
  try {
    await result;
  } finally {
    if (pendingPasswordChange === pending) pendingPasswordChange = undefined;
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};
