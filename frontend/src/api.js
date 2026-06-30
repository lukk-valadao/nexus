import {
  AUTH_STORAGE_KEYS,
  buildAuthSessionFromLoginResponse,
  clearAuthStorage,
  hydrateAuthSession,
  isValidAuthSession,
  persistAuthSession,
} from './auth/session';
import { isAdminLike as isAdminLikeRole } from './auth/roles';

const normalizeApiBaseUrl = () => {
  const configured = (import.meta.env.VITE_API_URL || '').trim();

  if (!configured) {
    return window.location.origin;
  }

  const withoutTrailingSlash = configured.replace(/\/+$/, '');
  const withoutApiSuffix = withoutTrailingSlash.replace(/\/api$/, '');

  if (/^https?:\/\//i.test(withoutApiSuffix)) {
    return withoutApiSuffix;
  }

  if (withoutApiSuffix === '') {
    return window.location.origin;
  }

  return `${window.location.origin}${withoutApiSuffix.startsWith('/') ? '' : '/'}${withoutApiSuffix}`;
};

const readResponseData = async (response) => {
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    return response.json();
  }

  const text = await response.text();
  const snippet = text.slice(0, 120).replace(/\s+/g, ' ').trim();
  const error = new Error(`Resposta inesperada do servidor (${response.status} ${response.statusText})`);
  error.responseText = snippet;
  error.responseContentType = contentType || 'unknown';
  throw error;
};

export const API_URL = normalizeApiBaseUrl();
export const DASHBOARD_HOME = '/app';

export const fetchWithAuth = async (url, options = {}) => {
  const session = hydrateAuthSession();
  const token = session?.token ?? null;

  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(url, { ...options, headers });
  
  if (response.status === 401 || response.status === 403) {
    // Se o token expirou ou é inválido, limpamos e redirecionamos para login
    if (token && !url.includes('/api/auth/login')) {
      clearAuthStorage();
      window.location.href = '/login';
    }
  }

  return response;
};

// Helpers de Autenticação
export const performLoginRequest = async (loginIdentifier, password) => {
  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: loginIdentifier, password }),
  });

  if (response.ok) {
    return readResponseData(response);
  } else {
    const error = await readResponseData(response);
    throw new Error(error.error || 'Falha no login');
  }
};

export const login = async (loginIdentifier, password) => {
  const data = await performLoginRequest(loginIdentifier, password);
  const session = buildAuthSessionFromLoginResponse(data);

  if (!isValidAuthSession(session)) {
    clearAuthStorage();
    throw new Error('Sessão inválida: resposta autenticada sem companyId.');
  }

  persistAuthSession(session);
  return data;
};

export const fetchPublicEntry = async () => {
  const response = await fetch(`${API_URL}/api/public/platform-entry`);
  if (!response.ok) {
    throw new Error('Falha ao carregar a camada pública do produto.');
  }

  return readResponseData(response);
};

export const submitSignupRequest = async (payload) => {
  const response = await fetch(`${API_URL}/api/public/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await readResponseData(response).catch((error) => {
    if (error.responseText || error.responseContentType) {
      throw error;
    }

    return {};
  });
  if (!response.ok) {
    throw new Error(data.error || 'Falha ao enviar solicitação de cadastro');
  }

  return data;
};

export const logout = () => {
  clearAuthStorage();
  window.location.href = '/login';
};

export const getCurrentUser = () => {
  const session = hydrateAuthSession();
  return session?.user ?? null;
};

export const getAuthToken = () => {
  const session = hydrateAuthSession();
  return session?.token ?? null;
};

export const getCompanyId = () => {
  const session = hydrateAuthSession();
  return session?.companyId ?? null;
};

export const getStoredAuthKeys = () => AUTH_STORAGE_KEYS;

export const isAdminLike = (user = getCurrentUser()) => isAdminLikeRole(user);
