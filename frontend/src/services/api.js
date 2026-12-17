/**
 * Small fetch wrapper for the local FastAPI backend.
 * Error messages come from the backend's { detail, code } response.
 * The signed-in session token is kept in localStorage and sent as a Bearer token.
 */
const TOKEN_KEY = 'smart-irrigation-session';
let memoryToken = null;

export function getToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setToken(token) {
  memoryToken = token || null;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage may be unavailable; the in-memory token still works for this tab
  }
}

export function clearToken() {
  setToken(null);
}

function notifyUnauthorized() {
  clearToken();
  try {
    window.dispatchEvent(new Event('si-auth-expired'));
  } catch {
    // ignore
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const wrapped = new Error('Cannot reach the server. Check your connection and try again. If the website was idle, wait up to one minute for it to wake.');
    wrapped.code = 'network_error';
    throw wrapped;
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      payload = await response.text();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const detail = payload && typeof payload === 'object' ? payload.detail : null;
    const message = typeof detail === 'string' && detail
      ? detail
      : `Request failed with status ${response.status}.`;
    const error = new Error(message);
    error.status = response.status;
    error.code = payload && typeof payload === 'object' ? payload.code : 'request_failed';
    const isAuthCall = path.startsWith('/api/auth/login') || path.startsWith('/api/auth/register');
    if (response.status === 401 && token && !isAuthCall) {
      notifyUnauthorized();
      error.code = error.code || 'session_expired';
      error.message = 'Your session has ended. Please sign in again.';
    }
    throw error;
  }
  return payload;
}

export async function downloadFile(path, fallbackName = 'download.csv') {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(path, { headers });
  } catch {
    const error = new Error('Cannot reach the server. Check your connection and try again. If the website was idle, wait up to one minute for it to wake.');
    error.code = 'network_error';
    throw error;
  }
  if (response.status === 401) {
    notifyUnauthorized();
    const error = new Error('Your session has ended. Please sign in again.');
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    let message = `Download failed with status ${response.status}.`;
    try {
      const payload = await response.json();
      if (typeof payload?.detail === 'string') message = payload.detail;
    } catch {
      // keep the default message
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildQuery(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}
