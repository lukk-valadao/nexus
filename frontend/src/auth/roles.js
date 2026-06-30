export const CANONICAL_ROLES = {
  SUPERADMIN: 'superadmin',
  COMPANY_ADMIN: 'company_admin',
  STAFF: 'staff',
  VIEWER: 'viewer',
  BLOCKED_PANEL_USER: 'blocked_panel_user',
};

export function normalizeRole(role) {
  const normalized = String(role || '').trim().toLowerCase();

  switch (normalized) {
    case 'superadmin':
      return CANONICAL_ROLES.SUPERADMIN;
    case 'admin':
    case 'manager':
      return CANONICAL_ROLES.COMPANY_ADMIN;
    case 'staff':
      return CANONICAL_ROLES.STAFF;
    case 'viewer':
      return CANONICAL_ROLES.VIEWER;
    case 'professional':
      return CANONICAL_ROLES.BLOCKED_PANEL_USER;
    default:
      return CANONICAL_ROLES.BLOCKED_PANEL_USER;
  }
}

export function getUserRole(user) {
  return normalizeRole(user?.role);
}

export function isSuperAdmin(user) {
  return getUserRole(user) === CANONICAL_ROLES.SUPERADMIN;
}

export function isCompanyAdmin(user) {
  return getUserRole(user) === CANONICAL_ROLES.COMPANY_ADMIN;
}

export function isAdminLike(user) {
  const role = getUserRole(user);
  return role === CANONICAL_ROLES.SUPERADMIN || role === CANONICAL_ROLES.COMPANY_ADMIN;
}

export function canAccessAdminPanel(user) {
  return isAdminLike(user);
}

export function canManageSettings(user) {
  return isAdminLike(user);
}

export function canViewDashboard(user) {
  const role = getUserRole(user);
  return role !== CANONICAL_ROLES.BLOCKED_PANEL_USER;
}

export function canManageUsers(user) {
  return isAdminLike(user);
}

export function canManageUserPassword(requester, targetUser) {
  if (isSuperAdmin(requester)) return true;
  if (!isCompanyAdmin(requester)) return false;
  return !isSuperAdmin(targetUser);
}

export function canManageUserRecord(requester, targetUser) {
  if (isSuperAdmin(requester)) return true;
  if (!isCompanyAdmin(requester)) return false;
  return !isSuperAdmin(targetUser);
}
