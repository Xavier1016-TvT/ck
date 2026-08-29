import { createContext, useContext, useEffect, useState } from 'react';
import { fetchMe, login as loginApi } from '../api/auth';
import { clearToken, getToken, setToken } from '../api/client';

const AuthContext = createContext(null);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientAuthError(err) {
  if (!err) return false;
  if (err.offline) return true;
  if (err.status >= 500) return true;
  const msg = String(err.message || '');
  return msg.includes('连不上') || msg.includes('暂时不可用');
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState('');

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return undefined;
    }

    let cancelled = false;

    (async () => {
      for (let i = 0; i < 8; i += 1) {
        try {
          const u = await fetchMe();
          if (cancelled) return;
          setUser(u);
          setBootError('');
          return;
        } catch (e) {
          if (cancelled) return;
          if (e.status === 401) {
            clearToken();
            setUser(null);
            setBootError('');
            return;
          }
          if (isTransientAuthError(e) && i < 7) {
            await sleep(350 * (i + 1));
            continue;
          }
          setBootError(e.message || '连不上后端，请稍后重试');
          return;
        }
      }
    })().finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  async function login(username, password) {
    const data = await loginApi(username, password);
    setToken(data.token);
    setUser(data.user);
    setBootError('');
    return data.user;
  }

  function logout() {
    clearToken();
    setUser(null);
    setBootError('');
  }

  return (
    <AuthContext.Provider value={{ user, loading, bootError, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth 必须在 AuthProvider 内使用');
  }
  return ctx;
}
