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
      setHasUsers(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const detected = await detectBackendOnBoot();
      if (cancelled) return;
      setBackendMode(detected.mode);
      setNodeRedUrl(detected.url);
      await refreshStatusFor(detected.mode, detected.url);
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshStatusFor]);

  const connectNodeRed = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      const normalized = normalizeNodeRedUrl(rawUrl);
      if (!normalized) return false;
      const ok = await testNodeRedUrl(normalized, 2200);
      if (!ok) return false;
      saveNodeRedUrl(normalized);
      setBackendMode('nodered');
      setNodeRedUrl(normalized);
      setToken(null);
      setUser(null);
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
