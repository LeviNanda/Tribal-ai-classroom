const TOKEN_KEY = 't', USER_KEY = 'u';
const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const getUser = () => {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
};
export const setAuth = (token, user) => {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
};
export const clearAuth = () => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
};

export class ApiError extends Error {
  constructor(data, status) {
    super((data && data.error) || 'Something went wrong.');
    this.data = data || {};
    this.status = status;
  }
}

/** Same API contract as the original server: /api + path, JSON, Bearer token. */
export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const token = getToken();
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(API_BASE + '/api' + path, {
    method,
    headers: {
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers
    },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined
  });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (res.status === 401 && token && !path.startsWith('/auth/')) {
    window.dispatchEvent(new Event('auth:logout'));
    throw new ApiError(data, 401);
  }
  if (!res.ok) throw new ApiError(data, res.status);
  // A non-JSON 200 means the request hit an old/unknown server: never let
  // callers receive an HTML page as if it were data.
  if (!isJson) throw new ApiError({ error: 'The server returned an unexpected response. Please restart the backend with the latest code.' }, res.status);
  return data;
}
