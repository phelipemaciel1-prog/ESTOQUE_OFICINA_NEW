import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type UserRole = 'ADMINISTRADOR' | 'SUPERVISOR' | 'OPERADOR' | 'TECNICO' | 'CONSULTA' | 'AUDITOR';

export type PermissionKey =
  // Estoque
  | 'view_stock'
  | 'create_stock'
  | 'edit_stock'
  | 'batch_edit'
  | 'delete_stock'
  | 'import_logsmart'
  | 'approve_import'
  | 'manage_attachments'
  // NF de Retorno & Fiscal / Sucata
  | 'view_nf_retorno'
  | 'create_nf_retorno'
  | 'edit_nf_retorno'
  | 'delete_nf_retorno'
  | 'import_nf_retorno'
  | 'manage_fiscal'
  | 'manage_scrap'
  // Inventário & Saídas
  | 'run_inventory'
  | 'approve_inventory'
  | 'record_exit'
  // Oficina (OS)
  | 'view_oficina'
  | 'create_os'
  | 'edit_os'
  | 'conclude_os'
  | 'return_os_to_tech'
  | 'reopen_os'
  | 'delete_os'
  | 'import_os'
  // Peças (Oficina)
  | 'view_parts'
  | 'create_parts'
  | 'edit_parts'
  | 'delete_parts'
  | 'manage_parts'
  // Rotas & Logística
  | 'view_rotas'
  | 'create_rotas'
  | 'edit_rotas'
  | 'delete_rotas'
  | 'import_rotas'
  // Mural
  | 'view_mural'
  | 'create_mural'
  | 'edit_mural'
  | 'delete_mural'
  // Diárias
  | 'view_diarias'
  | 'create_diarias'
  | 'edit_diarias'
  | 'delete_diarias'
  // Auditoria Campo
  | 'view_audit'
  | 'create_audit'
  | 'edit_audit'
  | 'delete_audit'
  // Relatórios (geral + por módulo)
  | 'export_reports'
  | 'print_reports'
  | 'report_stock'
  | 'report_oficina'
  | 'report_rotas'
  | 'report_nf_retorno'
  | 'report_exits'
  | 'report_audit'
  // Administração & Sistema
  | 'manage_backups'
  | 'manage_settings'
  | 'manage_users'
  | 'reset_user_passwords'
  | 'system_update';

export const ALL_PERMISSIONS: PermissionKey[] = [
  'view_stock',
  'create_stock',
  'edit_stock',
  'batch_edit',
  'delete_stock',
  'import_logsmart',
  'approve_import',
  'manage_attachments',
  'view_nf_retorno',
  'create_nf_retorno',
  'edit_nf_retorno',
  'delete_nf_retorno',
  'import_nf_retorno',
  'manage_fiscal',
  'manage_scrap',
  'run_inventory',
  'approve_inventory',
  'record_exit',
  'view_oficina',
  'create_os',
  'edit_os',
  'conclude_os',
  'return_os_to_tech',
  'reopen_os',
  'delete_os',
  'import_os',
  'view_parts',
  'create_parts',
  'edit_parts',
  'delete_parts',
  'manage_parts',
  'view_rotas',
  'create_rotas',
  'edit_rotas',
  'delete_rotas',
  'import_rotas',
  'view_mural',
  'create_mural',
  'edit_mural',
  'delete_mural',
  'view_diarias',
  'create_diarias',
  'edit_diarias',
  'delete_diarias',
  'view_audit',
  'create_audit',
  'edit_audit',
  'delete_audit',
  'export_reports',
  'print_reports',
  'report_stock',
  'report_oficina',
  'report_rotas',
  'report_nf_retorno',
  'report_exits',
  'report_audit',
  'manage_backups',
  'manage_settings',
  'manage_users',
  'reset_user_passwords',
  'system_update',
];

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  ADMINISTRADOR: [...ALL_PERMISSIONS],
  SUPERVISOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'batch_edit',
    'delete_stock',
    'import_logsmart',
    'approve_import',
    'manage_attachments',
    'view_nf_retorno',
    'create_nf_retorno',
    'edit_nf_retorno',
    'delete_nf_retorno',
    'import_nf_retorno',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'approve_inventory',
    'record_exit',
    'view_oficina',
    'create_os',
    'edit_os',
    'conclude_os',
    'return_os_to_tech',
    'reopen_os',
    'delete_os',
    'import_os',
    'view_parts',
    'create_parts',
    'edit_parts',
    'delete_parts',
    'manage_parts',
    'view_rotas',
    'create_rotas',
    'edit_rotas',
    'delete_rotas',
    'import_rotas',
    'view_mural',
    'create_mural',
    'edit_mural',
    'delete_mural',
    'view_audit',
    'create_audit',
    'edit_audit',
    'export_reports',
    'print_reports',
    'report_stock',
    'report_oficina',
    'report_rotas',
    'report_nf_retorno',
    'report_exits',
    'report_audit',
    'reset_user_passwords',
  ],
  OPERADOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'manage_attachments',
    'view_nf_retorno',
    'create_nf_retorno',
    'edit_nf_retorno',
    'import_nf_retorno',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'view_rotas',
    'create_rotas',
    'edit_rotas',
    'import_rotas',
    'view_mural',
    'create_mural',
    'export_reports',
    'print_reports',
    'report_stock',
    'report_rotas',
    'report_nf_retorno',
  ],
  TECNICO: [
    'view_oficina',
    'edit_os',
    'manage_attachments',
    'view_parts',
    'view_mural',
  ],
  CONSULTA: [
    'view_stock',
    'view_oficina',
    'view_parts',
    'view_rotas',
    'view_nf_retorno',
    'view_mural',
    'export_reports',
    'print_reports',
    'report_stock',
    'report_oficina',
    'report_rotas',
    'report_nf_retorno',
  ],
  AUDITOR: ['view_audit', 'create_audit', 'edit_audit', 'report_audit'],
};

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  permissions: PermissionKey[];
  is_active: boolean;
}

export function auditorMayAccessPath(pathname: string): boolean {
  return (
    pathname === '/auth/me' ||
    pathname === '/auth/session' ||
    pathname === '/auth/change-password' ||
    pathname === '/auth/logout' ||
    pathname.startsWith('/audit/') ||
    pathname.startsWith('/preferences/')
  );
}

export function mayJoinSync(role: UserRole): boolean {
  return Boolean(role);
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  authToken?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export const DEFAULT_ACCOUNT_PASSWORDS: Record<string, string> = {
  admin: 'tec1234',
  supervisor: 'sup1234',
  operador: 'op1234',
  consulta: 'con1234',
};

const KNOWN_FACTORY_PASSWORD_SET = new Set(Object.values(DEFAULT_ACCOUNT_PASSWORDS));

export function isKnownFactoryPassword(password: string): boolean {
  return KNOWN_FACTORY_PASSWORD_SET.has(String(password || ''));
}

export function isUserUsingDefaultPassword(
  username: string,
  passwordHash: string,
  mustChangePassword?: number | boolean | null
): boolean {
  if (Boolean(mustChangePassword)) return true;
  const key = String(username || '').trim().toLowerCase();
  const defaultPw = DEFAULT_ACCOUNT_PASSWORDS[key];
  if (!defaultPw || !passwordHash) return false;
  try {
    return verifyPassword(defaultPw, passwordHash);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function resolveEffectivePermissions(role: UserRole, customJson?: string | null): PermissionKey[] {
  if (role === 'ADMINISTRADOR') return [...ALL_PERMISSIONS];
  const base = ROLE_DEFAULT_PERMISSIONS[role] || ROLE_DEFAULT_PERMISSIONS.CONSULTA;
  if (!customJson) return [...base];
  try {
    const parsed = JSON.parse(customJson);
    if (Array.isArray(parsed)) {
      return Array.from(
        new Set(parsed.filter((p): p is PermissionKey => ALL_PERMISSIONS.includes(p)))
      );
    }
  } catch {
    // Fallback to role defaults
  }
  return [...base];
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export function extractTokenFromRequest(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  const cookieToken = parseCookieValue(req.headers.cookie, 'tec_session');
  if (cookieToken) {
    return cookieToken;
  }
  return null;
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (req.user.role === 'ADMINISTRADOR' || req.user.permissions.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Permissão insuficiente (${permission}) para o perfil ${req.user.role}.`,
    });
  };
}

export function requireAnyPermission(permissions: PermissionKey[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (
      req.user.role === 'ADMINISTRADOR' ||
      permissions.some((p) => req.user!.permissions.includes(p))
    ) {
      next();
      return;
    }
    res.status(403).json({
      error: `Permissão insuficiente para o perfil ${req.user.role}.`,
    });
  };
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return;
  }
  if (req.user.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Acesso restrito exclusivamente ao Administrador.' });
    return;
  }
  next();
}
