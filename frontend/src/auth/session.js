export const AUTH_STORAGE_KEYS = {
  token: 'nexus_auth_token',
  user: 'nexus_auth_user',
  companyId: 'nexus_company_id',
};

export const LEGACY_AUTH_STORAGE_KEYS = {
  token: 'whatabotz_token',
  user: 'whatabotz_user',
  companyId: 'whatabotz_company_id',
};

const canUseBrowserStorage = () => typeof window !== 'undefined' && !!window.sessionStorage;

const getSessionStorage = () => window.sessionStorage;
const getLocalStorage = () => window.localStorage;

export const normalizeUser = (user) => {
  if (!user || typeof user !== 'object') return null;

  const companyId = user.companyId ?? user.company_id ?? null;
  if (!companyId) return null;

  return {
    ...user,
    companyId: String(companyId),
    company_id: user.company_id ?? String(companyId),
  };
};

export const buildAuthSession = ({ token, user, companyId }) => {
  if (!token) return null;

  const normalizedUser = normalizeUser(user);
  const resolvedCompanyId = companyId ?? normalizedUser?.companyId ?? null;

  if (!normalizedUser || !resolvedCompanyId) return null;

  return {
    token,
    user: {
      ...normalizedUser,
      companyId: String(resolvedCompanyId),
      company_id: normalizedUser.company_id ?? String(resolvedCompanyId),
    },
    companyId: String(resolvedCompanyId),
  };
};

export const isValidAuthSession = (session) => Boolean(
  session?.token &&
  session?.user &&
  session?.companyId &&
  session?.user?.companyId
);

const removeKey = (storage, key) => {
  try {
    storage.removeItem(key);
  } catch {
    // ignore storage cleanup failures
  }
};

const readKey = (storage, key) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const writeKey = (storage, key, value) => {
  try {
    storage.setItem(key, value);
  } catch {
    // ignore storage write failures
  }
};

const parseStoredUser = (rawUser) => {
  if (!rawUser) return null;

  try {
    return JSON.parse(rawUser);
  } catch {
    return null;
  }
};

export const clearAuthStorage = () => {
  if (!canUseBrowserStorage()) return;

  const sessionStorage = getSessionStorage();
  const localStorage = getLocalStorage();
  const keys = [
    AUTH_STORAGE_KEYS.token,
    AUTH_STORAGE_KEYS.user,
    AUTH_STORAGE_KEYS.companyId,
    LEGACY_AUTH_STORAGE_KEYS.token,
    LEGACY_AUTH_STORAGE_KEYS.user,
    LEGACY_AUTH_STORAGE_KEYS.companyId,
  ];

  keys.forEach((key) => {
    removeKey(sessionStorage, key);
    removeKey(localStorage, key);
  });
};

export const persistAuthSession = (session) => {
  if (!canUseBrowserStorage()) return;
  if (!isValidAuthSession(session)) {
    clearAuthStorage();
    return;
  }

  const storage = getSessionStorage();
  writeKey(storage, AUTH_STORAGE_KEYS.token, session.token);
  writeKey(storage, AUTH_STORAGE_KEYS.user, JSON.stringify(session.user));
  writeKey(storage, AUTH_STORAGE_KEYS.companyId, session.companyId);

  removeKey(storage, LEGACY_AUTH_STORAGE_KEYS.token);
  removeKey(storage, LEGACY_AUTH_STORAGE_KEYS.user);
  removeKey(storage, LEGACY_AUTH_STORAGE_KEYS.companyId);
  removeKey(getLocalStorage(), LEGACY_AUTH_STORAGE_KEYS.token);
  removeKey(getLocalStorage(), LEGACY_AUTH_STORAGE_KEYS.user);
  removeKey(getLocalStorage(), LEGACY_AUTH_STORAGE_KEYS.companyId);
};

const readCurrentStorageSession = () => {
  if (!canUseBrowserStorage()) return null;

  const storage = getSessionStorage();
  const token = readKey(storage, AUTH_STORAGE_KEYS.token);
  const user = parseStoredUser(readKey(storage, AUTH_STORAGE_KEYS.user));
  const companyId = readKey(storage, AUTH_STORAGE_KEYS.companyId);

  return buildAuthSession({ token, user, companyId });
};

const readLegacyStorageSession = () => {
  if (!canUseBrowserStorage()) return null;

  const sessionStorage = getSessionStorage();
  const localStorage = getLocalStorage();

  const token = readKey(sessionStorage, LEGACY_AUTH_STORAGE_KEYS.token)
    || readKey(localStorage, LEGACY_AUTH_STORAGE_KEYS.token);
  const user = parseStoredUser(readKey(sessionStorage, LEGACY_AUTH_STORAGE_KEYS.user))
    || parseStoredUser(readKey(localStorage, LEGACY_AUTH_STORAGE_KEYS.user));
  const companyId = readKey(sessionStorage, LEGACY_AUTH_STORAGE_KEYS.companyId)
    || readKey(localStorage, LEGACY_AUTH_STORAGE_KEYS.companyId)
    || user?.companyId
    || user?.company_id
    || null;

  return buildAuthSession({ token, user, companyId });
};

export const hydrateAuthSession = () => {
  const currentSession = readCurrentStorageSession();
  if (isValidAuthSession(currentSession)) {
    persistAuthSession(currentSession);
    return currentSession;
  }

  const legacySession = readLegacyStorageSession();
  if (isValidAuthSession(legacySession)) {
    persistAuthSession(legacySession);
    return legacySession;
  }

  clearAuthStorage();
  return null;
};

export const buildAuthSessionFromLoginResponse = (payload) => buildAuthSession({
  token: payload?.token ?? null,
  user: payload?.user ?? null,
  companyId: payload?.companyId ?? payload?.company_id ?? payload?.user?.companyId ?? payload?.user?.company_id ?? null,
});
