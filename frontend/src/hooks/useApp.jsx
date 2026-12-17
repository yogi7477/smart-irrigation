import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, clearToken, getToken, setToken } from '../services/api.js';

const AppContext = createContext(null);

const THEME_KEY = 'smart-irrigation-theme';

function readStoredTheme() {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => Boolean(getToken()));
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [themeOverride, setThemeOverride] = useState(() => readStoredTheme());
  const toastSeq = useRef(0);
  const timers = useRef(new Map());
  const socketRef = useRef(null);

  const removeToast = useCallback((id) => {
    setToasts((items) => items.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const pushToast = useCallback((toast) => {
    const id = ++toastSeq.current;
    setToasts((items) => [...items.slice(-3), { id, tone: 'info', ...toast }]);
    const timer = window.setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
      timers.current.delete(id);
    }, 5600);
    timers.current.set(id, timer);
  }, []);

  // Restore a saved session on first load.
  useEffect(() => {
    let cancelled = false;
    const token = getToken();
    if (!token) {
      setAuthLoading(false);
      return undefined;
    }
    (async () => {
      try {
        const data = await api('/api/auth/me');
        if (!cancelled) setUser(data.user);
      } catch (error) {
        if (error?.status === 401) clearToken();
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setState(null);
      setLoading(false);
      setFatal(null);
    };
    window.addEventListener('si-auth-expired', onExpired);
    return () => window.removeEventListener('si-auth-expired', onExpired);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api('/api/state');
      setState(next);
      setFatal(null);
      setLoading(false);
      return next;
    } catch (error) {
      setFatal(error.message || 'The backend is not reachable.');
      setLoading(false);
      throw error;
    }
  }, []);

  // Load the live snapshot only after a user signs in.
  useEffect(() => {
    if (!user) {
      setState(null);
      setLoading(false);
      setFatal(null);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    refresh().catch(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, refresh]);

  // Live WebSocket state, authenticated with the session token.
  useEffect(() => {
    if (!user) {
      setWsConnected(false);
      return undefined;
    }
    const token = getToken();
    if (!token) {
      setWsConnected(false);
      return undefined;
    }
    let closed = false;
    let retry = 0;
    let reconnectTimer = null;
    const role = user.role;

    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      let socket;
      try {
        socket = new WebSocket(`${protocol}://${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      } catch {
        reconnectTimer = window.setTimeout(connect, 2000);
        return;
      }
      socketRef.current = socket;
      socket.onopen = () => {
        retry = 0;
        setWsConnected(true);
      };
      socket.onmessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message.type === 'state') {
          setState(message.data);
          setLoading(false);
          setFatal(null);
        } else if (message.type === 'notification' && message.data) {
          // Farmers read alerts on their Alerts page in plain words; admins also get live pop-ups.
          if (role !== 'admin') return;
          const notification = message.data;
          pushToast({
            tone: notification.level === 'danger' ? 'danger' : notification.level === 'warning' ? 'warning' : 'info',
            title: notification.title,
            message: notification.message,
          });
        }
      };
      socket.onclose = (event) => {
        setWsConnected(false);
        if (event.code === 4401) {
          clearToken();
          setUser(null);
          return;
        }
        if (!closed) {
          const delay = Math.min(6000, 1000 * (retry + 1));
          retry += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
      socket.onerror = () => {
        try {
          socket.close();
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (socketRef.current) {
        try {
          socketRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [user?.id, user?.role, pushToast]);

  const storedTheme = state?.settings?.theme || themeOverride || 'dark';
  const theme = themeOverride || storedTheme;

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#07130f' : '#f1f7f4');
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // storage may be unavailable; theme still applies for this session
    }
  }, [theme]);

  useEffect(() => {
    return () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current.clear();
    };
  }, []);

  /**
   * Run an API mutation. Returns { ok, data, error } and never throws, so pages
   * can handle validation messages without unhandled rejections.
   */
  const run = useCallback(async (path, options = {}) => {
    try {
      const data = await api(path, options);
      if (data && data.state) setState(data.state);
      return { ok: true, data, error: null };
    } catch (error) {
      pushToast({
        tone: 'danger',
        title: 'Action not completed',
        message: error.message || 'The request failed.',
      });
      return { ok: false, data: null, error };
    }
  }, [pushToast]);

  const signIn = useCallback(async (username, password, portal = 'farmer') => {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: { username, password, portal },
    });
    setToken(data.token);
    setFatal(null);
    setUser(data.user);
    return data.user;
  }, []);

  const registerFarmer = useCallback(async (username, password) => {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: { username, password },
    });
    setToken(data.token);
    setFatal(null);
    setUser(data.user);
    return data.user;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: {} });
    } catch {
      // The local session is cleared even if the server is unreachable.
    }
    clearToken();
    setUser(null);
    setState(null);
    setFatal(null);
    setLoading(false);
    setToasts([]);
  }, []);

  const setTheme = useCallback(async (next) => {
    setThemeOverride(next);
    // Only the admin account can save the app-wide default theme.
    if (user?.role !== 'admin') return;
    const result = await run('/api/settings/app', { method: 'PUT', body: { theme: next } });
    if (!result.ok) {
      setThemeOverride(null);
    }
  }, [run, user?.role]);

  const value = useMemo(() => ({
    user,
    authLoading,
    state,
    loading,
    fatal,
    wsConnected,
    theme,
    toasts,
    refresh,
    run,
    pushToast,
    removeToast,
    setTheme,
    signIn,
    registerFarmer,
    signOut,
  }), [user, authLoading, state, loading, fatal, wsConnected, theme, toasts, refresh, run, pushToast, removeToast, setTheme, signIn, registerFarmer, signOut]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider');
  return context;
}
