import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  buildAuthSessionFromLoginResponse,
  clearAuthStorage,
  hydrateAuthSession,
  isValidAuthSession,
  persistAuthSession,
} from './session';
import { performLoginRequest } from '../api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isInvalid, setIsInvalid] = useState(false);

  const refreshSession = useCallback(() => {
    const nextSession = hydrateAuthSession();
    const valid = isValidAuthSession(nextSession);

    setSession(valid ? nextSession : null);
    setIsInvalid(!valid);
    setIsLoading(false);

    return nextSession;
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = useCallback(async (loginIdentifier, password) => {
    const response = await performLoginRequest(loginIdentifier, password);
    const nextSession = buildAuthSessionFromLoginResponse(response);

    if (!isValidAuthSession(nextSession)) {
      clearAuthStorage();
      setSession(null);
      setIsInvalid(true);
      throw new Error('Sessão inválida: resposta autenticada sem companyId.');
    }

    persistAuthSession(nextSession);
    setSession(nextSession);
    setIsInvalid(false);

    return response;
  }, []);

  const logout = useCallback(({ redirect = true } = {}) => {
    clearAuthStorage();
    setSession(null);
    setIsInvalid(false);
    setIsLoading(false);

    if (redirect) {
      window.location.href = '/login';
    }
  }, []);

  const invalidateSession = useCallback(({ redirect = true } = {}) => {
    clearAuthStorage();
    setSession(null);
    setIsInvalid(true);
    setIsLoading(false);

    if (redirect) {
      window.location.href = '/login';
    }
  }, []);

  const value = useMemo(() => ({
    isAuthenticated: isValidAuthSession(session),
    isLoading,
    isInvalid,
    token: session?.token ?? null,
    user: session?.user ?? null,
    companyId: session?.companyId ?? null,
    session,
    login,
    logout,
    refreshSession,
    invalidateSession,
  }), [invalidateSession, isInvalid, isLoading, login, logout, refreshSession, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }

  return context;
}
