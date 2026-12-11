import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  type BackendMode,
  detectBackendOnBoot,
  normalizeNodeRedUrl,
  requestBackend,
  saveNodeRedUrl,
  scanNodeRedServers,
  testNodeRedUrl,
  UnauthorizedError,
} from '../lib/noderedClient';
import type { UserProfile } from '../types';

interface AuthContextValue {
  user: UserProfile | null;
  token: string | null;
  hasUsers: boolean | null;
  loading: boolean;
  backendMode: BackendMode;
  nodeRedUrl: string;
  connectNodeRed: (rawUrl: string) => Promise<boolean>;
  disconnectNodeRed: () => Promise<void>;
  scanNodeRed: () => Promise<string[]>;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const AUTH_TOKEN_KEY = 'chicksight_auth_token';

function readSavedToken() {
  try {
    const raw = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; backendMode?: BackendMode; nodeRedUrl?: string };
    if (!parsed.token) return null;
    return {
      token: parsed.token,
      backendMode: (parsed.backendMode === 'nodered' ? 'nodered' : 'local') as BackendMode,
      nodeRedUrl: typeof parsed.nodeRedUrl === 'string' ? parsed.nodeRedUrl : '',
    };
  } catch {
    return null;
  }
}

function persistToken(token: string | null, backendMode: BackendMode, nodeRedUrl: string) {
  if (!token) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    return;
  }
  localStorage.setItem(AUTH_TOKEN_KEY, JSON.stringify({ token, backendMode, nodeRedUrl }));
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [hasUsers, setHasUsers] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendMode, setBackendMode] = useState<BackendMode>('local');
  const [nodeRedUrl, setNodeRedUrl] = useState<string>('');

  const refreshStatusFor = useCallback(async (mode: BackendMode, url: string) => {
    try {
      const data = await requestBackend<{ hasUsers: boolean }>(
        mode,
        url,
        '/api/auth/status',
        { method: 'GET' },
        null,
      );
      setHasUsers(data.hasUsers);
    } catch {
      // Keep unknown on probe/network errors so UI doesn't falsely fall into "register".
      setHasUsers((prev) => (mode === 'local' ? false : prev));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const savedAuth = readSavedToken();
        const detected = await detectBackendOnBoot();
        if (cancelled) return;

        let mode: BackendMode = detected.mode;
        let url = detected.url;

        if (savedAuth) {
          if (savedAuth.backendMode === 'local') {
            if (detected.mode !== 'nodered') {
              mode = 'local';
              url = '';
            }
          } else if (savedAuth.backendMode === 'nodered') {
            if (detected.mode === 'nodered') {
              // Use the currently reachable Node-RED URL (e.g. new Wi-Fi IP)
              mode = 'nodered';
              url = detected.url;
            } else if (savedAuth.nodeRedUrl && (await testNodeRedUrl(savedAuth.nodeRedUrl, 1500))) {
              mode = 'nodered';
              url = savedAuth.nodeRedUrl;
            }
          }
        }

        if (cancelled) return;
        setBackendMode(mode);
        setNodeRedUrl(url);
        await refreshStatusFor(mode, url);

        if (savedAuth?.token && mode === savedAuth.backendMode) {
          try {
            const me = await requestBackend<{ user: UserProfile }>(
              mode,
              url,
              '/api/auth/me',
              { method: 'GET' },
              savedAuth.token,
            );
            if (!cancelled) {
              setToken(savedAuth.token);
              setUser(me.user);
              setHasUsers(true);
              if (mode === 'nodered' && url !== savedAuth.nodeRedUrl) {
                persistToken(savedAuth.token, mode, url);
              }
            }
          } catch (err) {
            if (err instanceof UnauthorizedError) {
              persistToken(null, mode, url);
            }
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshStatusFor]);

  const connectNodeRed = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      const normalized = normalizeNodeRedUrl(rawUrl);
      if (!normalized) return false;
      const ok = await testNodeRedUrl(normalized, 5000);
      if (!ok) return false;
      saveNodeRedUrl(normalized);
      setBackendMode('nodered');
      setNodeRedUrl(normalized);
      setToken(null);
      setUser(null);
      persistToken(null, 'nodered', normalized);
      await refreshStatusFor('nodered', normalized);
      return true;
    },
    [refreshStatusFor],
  );

  const disconnectNodeRed = useCallback(async () => {
    saveNodeRedUrl('');
    setBackendMode('local');
    setNodeRedUrl('');
    setToken(null);
    setUser(null);
    persistToken(null, 'local', '');
    await refreshStatusFor('local', '');
  }, [refreshStatusFor]);

  const scanNodeRed = useCallback(async () => {
    return scanNodeRedServers();
  }, []);

  const apiFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      try {
        return await requestBackend<T>(backendMode, nodeRedUrl, path, init, token);
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          setToken(null);
          setUser(null);
          persistToken(null, backendMode, nodeRedUrl);
        }
        throw err;
      }
    },
    [backendMode, nodeRedUrl, token],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await requestBackend<{ token: string; user: UserProfile }>(
        backendMode,
        nodeRedUrl,
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        },
        null,
      );
      setToken(data.token);
      setUser(data.user);
      setHasUsers(true);
      persistToken(data.token, backendMode, nodeRedUrl);
    },
    [backendMode, nodeRedUrl],
  );

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      const data = await requestBackend<{ token: string; user: UserProfile }>(
        backendMode,
        nodeRedUrl,
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        },
        null,
      );
      setToken(data.token);
      setUser(data.user);
      setHasUsers(true);
      persistToken(data.token, backendMode, nodeRedUrl);
    },
    [backendMode, nodeRedUrl],
  );

  const logout = useCallback(async () => {
    if (token) {
      try {
        await requestBackend(backendMode, nodeRedUrl, '/api/auth/logout', { method: 'POST' }, token);
      } catch {
        // ignore network error during logout
      }
    }
    setToken(null);
    setUser(null);
    persistToken(null, backendMode, nodeRedUrl);
  }, [backendMode, nodeRedUrl, token]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        hasUsers,
        loading,
        backendMode,
        nodeRedUrl,
        connectNodeRed,
        disconnectNodeRed,
        scanNodeRed,
        login,
        register,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
