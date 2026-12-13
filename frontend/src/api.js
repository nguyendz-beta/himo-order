export const TOKEN_KEY = 'himo_token';

let token = '';
try {
  token = localStorage.getItem(TOKEN_KEY) || '';
} catch {
  token = '';
}

export function getToken() {
  return token;
}

export function setToken(next) {
  token = next || '';
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be disabled by the browser; the in-memory token still works.
  }
}

export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Không kết nối được máy chủ');
  }

  let json = null;
  try {
    json = await response.json();
  } catch {
    // Some successful responses do not have a JSON body.
  }

  if (!response.ok) {
    const error = new Error(json?.error?.message || `Lỗi ${response.status}`);
    error.status = response.status;
    error.code = json?.error?.code;
    error.details = json?.error?.details;
    throw error;
  }
  return json;
}

export async function fetchAll(path, params = {}) {
  const out = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const query = new URLSearchParams({ ...params, limit, offset });
    const result = await api('GET', `${path}?${query}`);
    out.push(...(result?.data || []));
    if (!result?.meta || offset + limit >= result.meta.total) break;
  }
  return out;
}

export async function fetchAllPlain(path) {
  const out = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const query = new URLSearchParams({ limit, offset });
    const result = await api('GET', `${path}?${query}`);
    out.push(...(result?.data || []));
    if ((result?.data || []).length < limit) break;
  }
  return out;
}
