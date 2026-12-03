import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { SessionUser } from './auth';

export interface AuthSessionState {
  loading: boolean;
  authenticated: boolean;
  user: SessionUser | null;
  needsBootstrap: boolean;
  envAdminConfigured: boolean;
  envMarketerConfigured: boolean;
  hasMarketerConfigured: boolean;
}

interface AuthContextValue extends AuthSessionState {
  refreshSession: () => Promise<void>;
  login: (username: string, password: string) => Promise<SessionUser>;
  bootstrapAdmin: (username: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
}

// Held strictly in JS module memory (never written to localStorage/sessionStorage).
// Same-origin HttpOnly cookies handle page reloads seamlessly; Bearer token guarantees
// instant cross-origin iframe API auth when third-party cookies are restricted.
let inMemoryToken: string | null = null;
let unauthorizedListener: (() => void) | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export interface ApiFetchInit extends RequestInit {
  timeoutMs?: number;
}

function getDefaultTimeoutMs(input: RequestInfo | URL): number {
  const urlStr = typeof input === 'string' ? input : input.toString();
  if (
    urlStr.includes('/api/builder/generate') ||
    urlStr.includes('/api/builder/edit') ||
    urlStr.includes('/api/demo/generate') ||
    urlStr.includes('/api/leads/search')
  ) {
    return 75000;
  }
  if (urlStr.startsWith('/api/auth/')) {
    return 20000;
  }
  return 45000;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: ApiFetchInit = {}
): Promise<Response> {
  const { timeoutMs, signal: callerSignal, ...restInit } = init;
  const headers = new Headers(restInit.headers || {});
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const effectiveTimeout = timeoutMs ?? getDefaultTimeoutMs(input);
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);

  let response: Response;
  try {
    response = await fetch(input, {
      ...restInit,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        'Request timed out before the server finished responding. Please tap retry (if on Cloudflare, confirm GEMINI_API_KEY is set in Variables & Secrets).'
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }

  if (response.status === 401) {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (!urlStr.startsWith('/api/auth/')) {
      inMemoryToken = null;
      unauthorizedListener?.();
    }
  }
  return response;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthSessionState>({
    loading: true,
    authenticated: false,
    user: null,
    needsBootstrap: false,
    envAdminConfigured: false,
    envMarketerConfigured: false,
    hasMarketerConfigured: false,
  });

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/session');
      if (!res.ok) throw new Error('Unable to verify session');
      const data = await res.json();
      setState({
        loading: false,
        authenticated: Boolean(data.authenticated && data.user),
        user: data.user || null,
        needsBootstrap: Boolean(data.needsBootstrap),
        envAdminConfigured: Boolean(data.envAdminConfigured),
        envMarketerConfigured: Boolean(data.envMarketerConfigured),
        hasMarketerConfigured: Boolean(data.hasMarketerConfigured),
      });
    } catch {
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: false,
        user: null,
      }));
    }
  }, []);

  useEffect(() => {
    unauthorizedListener = () => {
      setState((prev) => ({
        ...prev,
        authenticated: false,
        user: null,
      }));
    };
    refreshSession();
    return () => {
      unauthorizedListener = null;
    };
  }, [refreshSession]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username.trim(), password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.user) {
      throw new Error(data.error || 'Invalid username or password.');
    }
    if (typeof data.token === 'string' && data.token) {
      inMemoryToken = data.token;
    }
    setState((prev) => ({
      ...prev,
      loading: false,
      authenticated: true,
      user: data.user,
      needsBootstrap: false,
    }));
    return data.user as SessionUser;
  }, []);

  const bootstrapAdmin = useCallback(
    async (username: string, password: string) => {
      const res = await apiFetch('/api/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Unable to create admin account.');
      }
      if (typeof data.token === 'string' && data.token) {
        inMemoryToken = data.token;
      }
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: true,
        user: data.user,
        needsBootstrap: false,
      }));
      return data.user as SessionUser;
    },
    []
  );

  const logout = useCallback(async () => {
    inMemoryToken = null;
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setState((prev) => ({
      ...prev,
      authenticated: false,
      user: null,
    }));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        ...state,
        refreshSession,
        login,
        bootstrapAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
