export const API_URL = window.location.origin;
export const DASHBOARD_HOME = '/app';

const storage = window.sessionStorage;
const legacyToken = localStorage.getItem('whatabotz_token');
if (legacyToken && !storage.getItem('whatabotz_token')) {
  storage.setItem('whatabotz_token', legacyToken);
  localStorage.removeItem('whatabotz_token');
  localStorage.removeItem('whatabotz_user');
}

export const fetchWithAuth = async (url, options = {}) => {
  const token = storage.getItem('whatabotz_token');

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
      storage.removeItem('whatabotz_token');
      storage.removeItem('whatabotz_user');
      window.location.href = '/login';
    }
  }

  return response;
};

// Helpers de Autenticação
export const login = async (loginIdentifier, password) => {
  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: loginIdentifier, password }),
  });

  if (response.ok) {
    const data = await response.json();
    storage.setItem('whatabotz_token', data.token);
    storage.setItem('whatabotz_user', JSON.stringify(data.user));
    return data;
  } else {
    const error = await response.json();
    throw new Error(error.error || 'Falha no login');
  }
};

export const fetchPublicEntry = async () => {
  const response = await fetch(`${API_URL}/api/public/platform-entry`);
  if (!response.ok) {
    throw new Error('Falha ao carregar a camada pública do produto.');
  }

  return response.json();
};

export const submitSignupRequest = async (payload) => {
  const response = await fetch(`${API_URL}/api/public/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Falha ao enviar solicitação de cadastro');
  }

  return data;
};

export const logout = () => {
  storage.removeItem('whatabotz_token');
  storage.removeItem('whatabotz_user');
  window.location.href = '/login';
};

export const getCurrentUser = () => {
  const user = storage.getItem('whatabotz_user');
  return user ? JSON.parse(user) : null;
};

export const getAuthToken = () => storage.getItem('whatabotz_token');

export const isAdminLike = (user = getCurrentUser()) => (
  user?.role === 'admin' || user?.role === 'superadmin'
);
