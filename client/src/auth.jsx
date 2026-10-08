import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);

const RANK = { staff: 1, manager: 2, admin: 3 };

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Set when a session ends under someone (it timed out, or they signed out
  // in another tab), so the sign-in page can say why they are there.
  const [expired, setExpired] = useState(false);
  const current = useRef(null);
  current.current = user;

  useEffect(() => {
    api('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onExpired = () => {
      if (current.current) setExpired(true);
      setUser(null);
    };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  // Another tab may have signed out, or signed in as someone else — and every
  // tab shares the one session cookie. Check again when this tab comes back
  // into view, so it never shows one person's name and buttons while acting
  // as another. Only a 401 ends the session here; a dropped connection does not.
  useEffect(() => {
    let last = 0;
    const recheck = () => {
      if (document.visibilityState !== 'visible' || !current.current || Date.now() - last < 15000) return;
      last = Date.now();
      api('/auth/me')
        .then((u) => {
          const was = current.current;
          if (was && (u.id !== was.id || u.role !== was.role || u.full_name !== was.full_name
            || !!u.new_password_without_current !== !!was.new_password_without_current)) setUser(u);
        })
        .catch((err) => {
          if (err.status === 401 && current.current) {
            setExpired(true);
            setUser(null);
          }
        });
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => {
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
    };
  }, []);

  const login = useCallback(async (username, password) => {
    const u = await api('/auth/login', { method: 'POST', body: { username, password } });
    setExpired(false);
    setUser(u);
    return u;
  }, []);

  // An email sign-in link's code (pages/SignInLink.jsx): signs in once.
  const signInWithLink = useCallback(async (token) => {
    const u = await api('/auth/link', { method: 'POST', body: { token } });
    setExpired(false);
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  }, []);

  const can = useCallback((minRole) => !!user && RANK[user.role] >= RANK[minRole], [user]);

  return <AuthContext.Provider value={{ user, loading, expired, login, signInWithLink, logout, can }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
