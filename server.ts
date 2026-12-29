import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { buildFiscalDownloadFilename, isInternalDanfeMirrorPdf } from './src/lib/fiscalFilename.ts';
import {
  ALL_PERMISSIONS,
  auditorMayAccessPath,
  type AuthenticatedRequest,
  extractTokenFromRequest,
  generateSessionToken,
  hashPassword,
  isKnownFactoryPassword,
  isUserUsingDefaultPassword,
  mayJoinSync,
  parseCookieValue,
  requireAdmin,
  requireAnyPermission,
  requirePermission,
  resolveEffectivePermissions,
  ROLE_DEFAULT_PERMISSIONS,
  type UserRole,
  type PermissionKey,
  verifyPassword,
} from './server/auth.ts';
import {
  authorizeAndPrepareOficinaState,
  buildSafeWindowsUpdateBat,
  filterAllowedSettingsForUser,
  findBackendOrderDuplicateConflict,
  getSafeServingMeta,
  getTechnicianLockReasonMessage,
  inspectAndValidateUpload,
  isOrderAuthorizedForTechnicianState,
  isOrderConcludedState,
  isOrderLockedForTechnicianState,
  isOrderWaitingTrocaPecaApprovalState,
  isParecerTrocaDePecaState,
  normalizeOrderRgKey,
  OFICINA_UPLOAD_FORMATS,
  requiresTrocaPecaApprovalForTechnicianState,
  sanitizeTechnicianOrderMutation,
  sanitizeUpdateFilename,
  SEGREGATED_UPLOAD_FORMATS,
  STOCK_UPLOAD_FORMATS,
  VALID_OFICINA_SLOTS,
} from './server/securityHelpers.ts';
import { getNowBrSp, getTodayBrSp, getTodayIsoSp } from './server/brTime.ts';
import { getWorkshopOrderRgs, normalizeOrderRgForLookup } from './src/oficina/utils/orderIntegration.ts';
import type { ServiceOrder } from './src/oficina/types.ts';
import {
  createFullBackup,
  createSyncSnapshotBackup,
  inspectBackupZip,
  restoreFromBackupBuffer,
  startBackupScheduler,
} from './server/backup.ts';
import {
  ALL_EQUIPMENT_COLUMNS,
  APP_VERSION,
  DEFAULT_USER_COLUMNS,
  getDb,
  normalizePtSql,
  recordAuditLog,
  reopenDb,
  syncEquipmentCatalogs,
} from './server/db.ts';
import { ensureLocalHttpsCertificate, getLanIpv4Addresses } from './server/httpsCert.ts';
import {
  ensureTecDirectories,
  copyTecDataDirectory,
  getBackupDirectory,
  getOficinaImagesDirectory,
  getTecPaths,
  inspectOficinaImagesDirectory,
  renameFileWithoutOverwrite,
  resolveBackupHistoryPath,
  resolveSafeSubpath,
  setBackupDirectory,
  setOficinaImagesDirectory,
  writeSystemLog,
} from './server/paths.ts';
import {
  getActiveTunnelHost,
  getRemoteTunnelConfig,
  getRemoteTunnelStatus,
  installCloudflaredBinary,
  saveRemoteTunnelConfig,
  startRemoteTunnel,
  stopRemoteTunnel,
} from './server/tunnel.ts';
import {
  approveAllImportVersionDiffs,
  createLogSmartImportVersion,
  resolveImportDiff,
} from './server/xlsxDiff.ts';
import {
  createAuditBackup,
  getAuditConfig,
  getAuditAttachment,
  listAuditRecords,
  moveAuditDirectory,
  saveAuditConfig,
  saveAuditRecord,
} from './server/audit.ts';

const AVAILABLE_PORTS = [3000, 5000, 8000, 8080, 8888];

function getConfiguredServerPort(): number {
  const paths = ensureTecDirectories();
  const cfgFile = path.join(paths.configuracoes, 'server_config.json');
  if (fs.existsSync(cfgFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
      const p = Number(parsed?.port);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) return p;
    } catch {
      // ignore invalid config
    }
  }
  return 3000;
}

const PORT = Number(process.env.PORT || getConfiguredServerPort() || 3000);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
  next();
});
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Brute-force login rate limiter: max 5 failed attempts per IP+username in 15 min
const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailuresMap = new Map<string, { count: number; resetAt: number }>();

function getLoginRateKey(req: express.Request, username: string): string {
  const ip = String(req.socket?.remoteAddress || req.ip || 'unknown');
  return `${ip}::${username.trim().toLowerCase()}`;
}

function pruneLoginRateMap(now: number): void {
  if (loginFailuresMap.size < 200) return;
  for (const [key, entry] of loginFailuresMap.entries()) {
    if (entry.resetAt <= now) loginFailuresMap.delete(key);
  }
}

const ALLOWED_SETTINGS_KEYS = new Set([
  'company',
  'theme',
  'inventory_rules',
  'backup_config',
  'alerts_config',
  'stock_columns_config',
]);

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 * 1024 },
});

ensureTecDirectories();
getDb();

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
let httpsServer: https.Server | null = null;
let wssHttps: WebSocketServer | null = null;

const authenticatedSyncSockets = new Set<WebSocket>();

function broadcastSync(
  domain: string,
  action: string,
  entityId?: string | number,
  actor?: string,
  extra?: { summary?: string; details?: Record<string, unknown> }
) {
  const payload = JSON.stringify({
    type: 'sync',
    domain,
    action,
    entityId: entityId ?? null,
    actor: actor || 'Sistema',
    summary: extra?.summary,
    details: extra?.details,
    timestamp: new Date().toISOString(),
  });
  for (const client of authenticatedSyncSockets) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(payload);
      } catch {
        authenticatedSyncSockets.delete(client);
      }
    } else if (client.readyState === WebSocket.CLOSED || client.readyState === WebSocket.CLOSING) {
      authenticatedSyncSockets.delete(client);
    }
  }
}

function validateSyncToken(token: string | null): boolean {
  if (!token) return false;
  const row = getDb()
    .prepare(`
      SELECT u.role, u.is_active, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?
    `)
    .get(token) as { role: UserRole; is_active: number; expires_at: string } | undefined;
  return Boolean(
    row && row.is_active && new Date(row.expires_at).getTime() >= Date.now() && mayJoinSync(row.role)
  );
}

function authorizeSyncSocket(socket: WebSocket, request: http.IncomingMessage) {
  const cookieToken = parseCookieValue(request.headers.cookie, 'tec_session');

  const markAuthorized = () => {
    if (authenticatedSyncSockets.has(socket)) return;
    authenticatedSyncSockets.add(socket);
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() }));
    }
  };

  socket.on('close', () => {
    authenticatedSyncSockets.delete(socket);
  });

  if (validateSyncToken(cookieToken)) {
    markAuthorized();
    return;
  }

  // Fallback for non-cookie clients: require first message { type: 'auth', token } within 5s (never accept ?token= in URL)
  const authTimeout = setTimeout(() => {
    if (!authenticatedSyncSockets.has(socket)) {
      socket.close(1008, 'Acesso WebSocket não autorizado.');
    }
  }, 5000);

  socket.once('message', (raw) => {
    clearTimeout(authTimeout);
    try {
      const msg = JSON.parse(String(raw || '{}')) as { type?: string; token?: string };
      if (msg.type === 'auth' && typeof msg.token === 'string' && validateSyncToken(msg.token.trim())) {
        markAuthorized();
        return;
      }
    } catch {
      // invalid auth payload
    }
    socket.close(1008, 'Acesso WebSocket não autorizado.');
  });
}

wss.on('connection', authorizeSyncSocket);

wss.on('error', (err) => {
  console.error('[TEC] Erro no WebSocketServer:', err.message);
});

// Authentication middleware for /api/* except login & public bootstrap
function authenticateMiddleware(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(`
      SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role, u.permissions_json, u.is_active
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token) as
    | {
        token: string;
        expires_at: string;
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        permissions_json: string | null;
        is_active: number;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    return;
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    return;
  }

  if (!row.is_active) {
    res.status(403).json({ error: 'Usuário bloqueado pelo administrador.' });
    return;
  }

  req.authToken = token;
  req.user = {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    permissions: resolveEffectivePermissions(row.role, row.permissions_json),
    is_active: Boolean(row.is_active),
  };

  next();
}

// CSRF protection for API mutations (Sec-Fetch-Site + Origin/Referer + custom header / bearer)
app.use('/api', (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();
  const apiPath = req.originalUrl.split('?')[0].replace(/^\/api/, '');
  if (apiPath === '/auth/login') return next();

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ error: 'Requisição cross-site bloqueada.' });
    return;
  }

  const originHeader = String(req.headers.origin || req.headers.referer || '').trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const reqHost = String(req.headers.host || '').split(',')[0].trim().toLowerCase();
  const activeTunnelHost = getActiveTunnelHost();
  const allowedHosts = new Set([reqHost, forwardedHost, activeTunnelHost].filter((v): v is string => Boolean(v)));
  let originMatchesHost = false;
  if (originHeader) {
    try {
      const parsedOriginUrl = new URL(originHeader);
      const originHost = parsedOriginUrl.host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        res.status(403).json({ error: 'Origem da requisição não autorizada.' });
        return;
      }
      originMatchesHost = allowedHosts.size > 0 && allowedHosts.has(originHost);
    } catch {
      res.status(403).json({ error: 'Origem da requisição inválida.' });
      return;
    }
  }

  const hasBearer = Boolean(req.headers.authorization && req.headers.authorization.startsWith('Bearer '));
  const hasXhr = String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest';
  if (hasBearer || hasXhr) return next();

  const hasCookieSession = Boolean(parseCookieValue(req.headers.cookie, 'tec_session'));
  if (!hasCookieSession) return next();

  if (!originMatchesHost) {
    res.status(403).json({ error: 'Validação CSRF obrigatória ausente.' });
    return;
  }
  next();
});

app.use('/api', (req, res, next) => {
  const apiPath = req.originalUrl.split('?')[0].replace(/^\/api/, '');
  if (apiPath === '/auth/login' || apiPath === '/settings/bootstrap') return next();
  const token = extractTokenFromRequest(req);
  if (!token) return next();
  const row = getDb()
    .prepare(`SELECT u.role, u.permissions_json FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`)
    .get(token) as { role: UserRole; permissions_json: string | null } | undefined;
  if (row?.role === 'AUDITOR' && !auditorMayAccessPath(apiPath)) {
    const perms = resolveEffectivePermissions(row.role, row.permissions_json);
    const hasNonAuditPerm = perms.some(
      (p) => !['view_audit', 'create_audit', 'edit_audit', 'delete_audit', 'report_audit'].includes(p)
    );
    if (!hasNonAuditPerm) {
      res.status(403).json({ error: 'O perfil Auditor possui acesso exclusivo ao módulo Auditoria Campo.' });
      return;
    }
  }
  next();
});

function requireAuditAccess(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (
    !req.user ||
    (req.user.role !== 'ADMINISTRADOR' &&
      !req.user.permissions.includes('view_audit') &&
      !req.user.permissions.includes('create_audit') &&
      !req.user.permissions.includes('edit_audit') &&
      !req.user.permissions.includes('report_audit'))
  ) {
    res.status(403).json({ error: 'Permissão insuficiente para acessar Auditoria Campo.' });
    return;
  }
  next();
}

function requireAuditWrite(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (
    !req.user ||
    (req.user.role !== 'ADMINISTRADOR' &&
      !req.user.permissions.includes('create_audit') &&
      !req.user.permissions.includes('edit_audit'))
  ) {
    res.status(403).json({ error: 'Permissão insuficiente para criar ou editar auditorias.' });
    return;
  }
  next();
}

app.get('/api/audit/config', authenticateMiddleware, requireAuditAccess, (_req, res) => {
  res.json(getAuditConfig());
});
app.put('/api/audit/config', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Somente Administrador pode configurar a auditoria.' });
    return;
  }
  saveAuditConfig(req.body);
  res.json({ ok: true });
});
app.put('/api/audit/directory', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (!['ADMINISTRADOR', 'SUPERVISOR'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Somente Administrador ou Supervisor pode alterar a pasta da auditoria.' });
    return;
  }
  try { res.json({ directory: moveAuditDirectory(String(req.body.directory || '')) }); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao mover auditoria.' }); }
});
app.get('/api/audit/records', authenticateMiddleware, requireAuditAccess, (req, res) => {
  res.json({ records: listAuditRecords({ from: String(req.query.from || ''), to: String(req.query.to || ''), pdv: String(req.query.pdv || '') }) });
});
app.post('/api/audit/backup', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (!['ADMINISTRADOR', 'SUPERVISOR'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Somente Administrador ou Supervisor pode criar backups.' });
    return;
  }
  try { res.status(201).json(createAuditBackup()); }
  catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Falha no backup.' }); }
});
app.post('/api/audit/records', authenticateMiddleware, requireAuditWrite, (req: AuthenticatedRequest, res) => {
  try {
    const id = saveAuditRecord(req.body, req.user!.full_name);
    res.status(201).json({ id });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao salvar auditoria.' });
  }
});
app.get('/api/audit/attachments/:id', authenticateMiddleware, requireAuditAccess, (req, res) => {
  try {
    const attachment = getAuditAttachment(Number(req.params.id));
    if (!attachment || !fs.existsSync(attachment.path)) {
      res.status(404).json({ error: 'Foto não encontrada.' });
      return;
    }
    const serving = getSafeServingMeta(attachment.mime_type, attachment.path);
    const safeDownloadName = path.basename(attachment.path).replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeDownloadName)}"`);
    res.type(serving.contentType).sendFile(path.resolve(attachment.path));
  } catch {
    res.status(400).json({ error: 'Caminho de anexo inválido.' });
  }
});

// Public bootstrap (theme + company name/logo for login screen)
app.get('/api/settings/bootstrap', (_req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT key, value_json FROM app_settings WHERE key IN ('company', 'theme')").all() as Array<{
    key: string;
    value_json: string;
  }>;
  const result: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      result[r.key] = JSON.parse(r.value_json);
    } catch {
      result[r.key] = {};
    }
  }
  res.json(result);
});

// Login / Logout / Me
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Informe usuário e senha.' });
    return;
  }

  const nowMs = Date.now();
  pruneLoginRateMap(nowMs);
  const rateKey = getLoginRateKey(req, username);
  const rateEntry = loginFailuresMap.get(rateKey);
  if (rateEntry && rateEntry.resetAt > nowMs && rateEntry.count >= LOGIN_MAX_FAILURES) {
    const waitMinutes = Math.max(1, Math.ceil((rateEntry.resetAt - nowMs) / 60_000));
    res.status(429).json({
      error: `Muitas tentativas de login inválidas. Aguarde ${waitMinutes} minuto(s) antes de tentar novamente.`,
    });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim()) as
    | {
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: UserRole;
        permissions_json: string | null;
        is_active: number;
        must_change_password?: number;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    const current = rateEntry && rateEntry.resetAt > nowMs ? rateEntry : { count: 0, resetAt: nowMs + LOGIN_RATE_WINDOW_MS };
    current.count += 1;
    loginFailuresMap.set(rateKey, current);
    res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    return;
  }

  if (!user.is_active) {
    res.status(403).json({ error: 'Usuário bloqueado. Procure um administrador.' });
    return;
  }

  loginFailuresMap.delete(rateKey);
  const token = generateSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  // Purge expired sessions periodically on login
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    token,
    user.id,
    expires.toISOString(),
    now.toISOString()
  );

  writeSystemLog('INFO', `Login realizado: ${user.username}`);

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const cookieAttrs = [
    `tec_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=86400',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ].join('; ');
  res.setHeader('Set-Cookie', cookieAttrs);

  const usingDefaultPassword = isUserUsingDefaultPassword(
    user.username,
    user.password_hash,
    user.must_change_password
  );

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      permissions: resolveEffectivePermissions(user.role, user.permissions_json),
      is_active: true,
      usingDefaultPassword,
    },
  });
});

app.post('/api/auth/logout', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  if (req.authToken) {
    getDb().prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
  }
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `tec_session=; Path=/; HttpOnly; Max-Age=0; ${isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'}`
  );
  res.json({ ok: true });
});

app.get('/api/auth/session', (req: AuthenticatedRequest, res) => {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.json({ authenticated: false, user: null });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`
      SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.password_hash, u.role, u.permissions_json, u.is_active, u.must_change_password
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token) as
    | {
        token: string;
        expires_at: string;
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: UserRole;
        permissions_json: string | null;
        is_active: number;
        must_change_password?: number;
      }
    | undefined;

  if (!row || !row.is_active || new Date(row.expires_at).getTime() < Date.now()) {
    if (row && new Date(row.expires_at).getTime() < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    res.json({ authenticated: false, user: null });
    return;
  }

  const usingDefaultPassword = isUserUsingDefaultPassword(
    row.username,
    row.password_hash,
    row.must_change_password
  );

  res.json({
    authenticated: true,
    token,
    user: {
      id: row.id,
      username: row.username,
      full_name: row.full_name,
      role: row.role,
      permissions: resolveEffectivePermissions(row.role, row.permissions_json),
      is_active: true,
      usingDefaultPassword,
    },
  });
});

app.post('/api/auth/change-password', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: unknown;
    newPassword?: unknown;
  };
  if (typeof currentPassword !== 'string' || !currentPassword) {
    res.status(400).json({ error: 'Informe a senha atual.' });
    return;
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' });
    return;
  }
  if (newPassword === currentPassword) {
    res.status(400).json({ error: 'A nova senha precisa ser diferente da senha atual.' });
    return;
  }
  if (isKnownFactoryPassword(newPassword)) {
    res.status(400).json({ error: 'Escolha uma senha pessoal que não seja uma senha padrão de fábrica.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
    .get(req.user!.id) as { id: number; username: string; password_hash: string } | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Senha atual incorreta.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    now,
    row.id
  );
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(row.id, req.authToken || '');

  recordAuditLog(db, {
    module: 'USUARIOS',
    action: 'SENHA_ALTERADA',
    entityId: String(row.id),
    summary: `Senha alterada pelo próprio usuário ${row.username}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  res.json({ ok: true, usingDefaultPassword: false });
});

app.get('/api/auth/me', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const row = getDb()
    .prepare('SELECT username, password_hash, must_change_password FROM users WHERE id = ?')
    .get(req.user!.id) as { username: string; password_hash: string; must_change_password?: number } | undefined;
  const usingDefaultPassword = row
    ? isUserUsingDefaultPassword(row.username, row.password_hash, row.must_change_password)
    : false;
  res.json({ token: req.authToken, user: { ...req.user, usingDefaultPassword } });
});

// User Preferences (Columns order, visibility, presets)
app.get('/api/preferences/columns', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'table_columns'")
    .get(req.user!.id) as { value_json: string } | undefined;

  if (!row) {
    res.json({
      visibleColumns: DEFAULT_USER_COLUMNS,
      columnOrder: ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
      presets: [],
    });
    return;
  }

  try {
    res.json(JSON.parse(row.value_json));
  } catch {
    res.json({
      visibleColumns: DEFAULT_USER_COLUMNS,
      columnOrder: ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
      presets: [],
    });
  }
});

app.put('/api/preferences/columns', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const { visibleColumns, columnOrder, presets } = req.body as {
    visibleColumns?: string[];
    columnOrder?: string[];
    presets?: Array<{ id: string; name: string; columns: string[] }>;
  };

  const payload = {
    visibleColumns: Array.isArray(visibleColumns) && visibleColumns.length > 0 ? visibleColumns : DEFAULT_USER_COLUMNS,
    columnOrder: Array.isArray(columnOrder) && columnOrder.length > 0 ? columnOrder : ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
    presets: Array.isArray(presets) ? presets : [],
  };

  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'table_columns', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify(payload), now);

  res.json(payload);
});

app.get('/api/preferences/theme', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const row = getDb()
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'user_theme'")
    .get(req.user!.id) as { value_json: string } | undefined;
  if (!row) {
    res.json({ theme: null });
    return;
  }
  try {
    res.json({ theme: JSON.parse(row.value_json) });
  } catch {
    res.json({ theme: null });
  }
});

app.put('/api/preferences/theme', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'user_theme', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify(payload), now);
  res.json({ ok: true, theme: payload });
});

app.get('/api/preferences/home-layout', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'home_layout'")
    .get(req.user!.id) as { value_json: string } | undefined;
  if (row) {
    try {
      const parsed = JSON.parse(row.value_json);
      const personalOrder = Array.isArray(parsed?.order) ? parsed.order : Array.isArray(parsed) ? parsed : null;
      if (personalOrder && personalOrder.length > 0) {
        res.json({ order: personalOrder, isDefault: false });
        return;
      }
    } catch {
      // fall back to global default
    }
  }
  const defaultRow = db
    .prepare("SELECT value_json FROM app_settings WHERE key = 'default_home_layout'")
    .get() as { value_json: string } | undefined;
  if (defaultRow) {
    try {
      const parsed = JSON.parse(defaultRow.value_json);
      const defaultOrder = Array.isArray(parsed?.order) ? parsed.order : Array.isArray(parsed) ? parsed : null;
      if (defaultOrder && defaultOrder.length > 0) {
        res.json({ order: defaultOrder, isDefault: true });
        return;
      }
    } catch {
      // ignore invalid default
    }
  }
  res.json({ order: null, isDefault: false });
});

app.put('/api/preferences/home-layout', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const rawOrder = Array.isArray(req.body?.order) ? req.body.order : null;
  const cleanOrder = rawOrder
    ? Array.from(
        new Set(
          rawOrder
            .map((v: unknown) => String(v ?? '').trim().slice(0, 60))
            .filter(Boolean)
        )
      ).slice(0, 50)
    : [];
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'home_layout', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify({ order: cleanOrder }), now);
  res.json({ ok: true, order: cleanOrder });
});

app.put('/api/preferences/home-layout/default', authenticateMiddleware, requireAdmin, (req: AuthenticatedRequest, res) => {
  const rawOrder = Array.isArray(req.body?.order) ? req.body.order : null;
  const cleanOrder = rawOrder
    ? Array.from(
        new Set(
          rawOrder
            .map((v: unknown) => String(v ?? '').trim().slice(0, 60))
            .filter(Boolean)
        )
      ).slice(0, 50)
    : [];
  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('default_home_layout', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify({ order: cleanOrder }), now);
  recordAuditLog(db, {
    module: 'SISTEMA',
    action: 'HOME_LAYOUT_PADRAO',
    summary: `Ordem padrão dos cartões da Tela Inicial atualizada (${cleanOrder.length} módulos).`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  broadcastSync('settings', 'home_layout_default', 'default_home_layout', req.user!.full_name);
  res.json({ ok: true, order: cleanOrder });
});

app.get('/api/preferences/notifications', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const row = getDb()
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'browser_notifications'")
    .get(req.user!.id) as { value_json: string } | undefined;
  if (!row) {
    res.json({ preferences: null });
    return;
  }
  try {
    res.json({ preferences: JSON.parse(row.value_json) });
  } catch {
    res.json({ preferences: null });
  }
});

app.put('/api/preferences/notifications', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const raw = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const rawEvents = raw.events && typeof raw.events === 'object' ? (raw.events as Record<string, unknown>) : {};
  const cleanEvents: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(rawEvents)) {
    const cleanKey = String(k || '').trim().slice(0, 64);
    if (cleanKey && typeof v === 'boolean') {
      cleanEvents[cleanKey] = v;
    }
  }
  const cleanPayload = {
    enabled: Boolean(raw.enabled),
    notifyWhenVisible: raw.notifyWhenVisible !== false,
    playSound: raw.playSound !== false,
    events: cleanEvents,
  };
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'browser_notifications', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify(cleanPayload), now);
  res.json({ ok: true, preferences: cleanPayload });
});

// Equipments listing, KPIs & search
const ALLOWED_SORT_COLUMNS = new Set([
  'cdd',
  'rg',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'data_estoque',
  'data_fabricacao',
  'patrimonio',
  'voltagem',
  'nf',
  'os',
  'hu',
  'endereco',
  'rua',
  'updated_at',
]);

app.get('/api/equipments', authenticateMiddleware, requirePermission('view_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim();
  const cdd = String(req.query.cdd || '').trim();
  const status = String(req.query.status || '').trim();
  const condicao = String(req.query.condicao || '').trim();
  const logomarca = String(req.query.logomarca || '').trim();
  const tagFilter = String(req.query.tagFilter || '').trim();
  const scrapOnly = req.query.scrapOnly === '1' || req.query.scrapOnly === 'true';
  const includeCollectedExits =
    req.query.includeCollectedExits === '1' || req.query.includeCollectedExits === 'true';
  const pendingFiscalOnly = req.query.pendingFiscalOnly === '1' || req.query.pendingFiscalOnly === 'true';
  const nfRetornoFilter = String(req.query.nfRetornoFilter || 'TODOS').trim().toUpperCase();
  const rawNfDateFrom = String(req.query.nfRetornoDateFrom || '').trim().slice(0, 10);
  const rawNfDateTo = String(req.query.nfRetornoDateTo || '').trim().slice(0, 10);
  const nfRetornoDateFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawNfDateFrom) ? rawNfDateFrom : '';
  const nfRetornoDateTo = /^\d{4}-\d{2}-\d{2}$/.test(rawNfDateTo) ? rawNfDateTo : '';
  const sortRaw = String(req.query.sort || 'rg');
  const sort = ALLOWED_SORT_COLUMNS.has(sortRaw) ? sortRaw : 'rg';
  const dir = String(req.query.dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const fetchAll = req.query.all === '1' || req.query.all === 'true';
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));

  const returnEligibleSql = `(
    NORM_PT(e.status) LIKE '%sucat%'
    OR NORM_PT(e.status) LIKE '%descart%'
    OR NORM_PT(e.status) LIKE '%retid%'
    OR NORM_PT(e.status) LIKE '%hub%'
    OR NORM_PT(e.status) LIKE '%devolu%'
    OR NORM_PT(e.status) LIKE '%inserv%'
    OR NORM_PT(e.status) LIKE '%baixa%'
    OR NORM_PT(e.condicao) LIKE '%sucat%'
    OR NORM_PT(e.condicao) LIKE '%descart%'
    OR NORM_PT(e.condicao) LIKE '%retid%'
    OR NORM_PT(e.condicao) LIKE '%hub%'
    OR NORM_PT(e.condicao) LIKE '%inserv%'
    OR NORM_PT(e.tag_type) LIKE '%sucat%'
    OR NORM_PT(e.tag_type) LIKE '%retid%'
    OR NORM_PT(e.tag_type) LIKE '%descart%'
    OR EXISTS (SELECT 1 FROM fiscal_records fr_any WHERE fr_any.equipment_rg = e.rg AND fr_any.nf_type = 'RETORNO')
  )`;

  const activeClause = includeCollectedExits
    ? "(e.is_active = 1 OR EXISTS (SELECT 1 FROM fiscal_records fr_col WHERE fr_col.equipment_rg = e.rg AND fr_col.nf_type = 'RETORNO' AND (fr_col.status = 'Recolhido' OR TRIM(COALESCE(fr_col.collected_date, '')) != '')))"
    : 'e.is_active = 1';

  const whereParts: string[] = [activeClause];
  const params: unknown[] = [];

  if (q) {
    const normQ = q
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const like = `%${normQ}%`;
    whereParts.push(
      "(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.rua) LIKE ? OR NORM_PT(e.tag_comment) LIKE ? OR EXISTS (SELECT 1 FROM fiscal_records fr_q WHERE fr_q.equipment_rg = e.rg AND fr_q.nf_type = 'RETORNO' AND (NORM_PT(fr_q.nf_number) LIKE ? OR NORM_PT(fr_q.notes) LIKE ?)))"
    );
    params.push(like, like, like, like, like, like, like, like, like, like, like, like, like);
  }
  if (cdd && cdd !== 'TODOS') {
    whereParts.push('NORM_PT(e.cdd) = NORM_PT(?)');
    params.push(cdd);
  }
  if (status && status !== 'TODOS') {
    whereParts.push('NORM_PT(e.status) = NORM_PT(?)');
    params.push(status);
  }
  if (condicao && condicao !== 'TODOS') {
    if (condicao === 'SEM_CONDICAO') {
      whereParts.push("TRIM(COALESCE(e.condicao, '')) = ''");
    } else {
      whereParts.push('NORM_PT(e.condicao) = NORM_PT(?)');
      params.push(condicao);
    }
  }
  if (logomarca && logomarca !== 'TODOS') {
    whereParts.push('NORM_PT(e.logomarca) = NORM_PT(?)');
    params.push(logomarca);
  }
  if (tagFilter && tagFilter !== 'TODOS') {
    if (tagFilter === 'MARCADOS') {
      whereParts.push("TRIM(COALESCE(e.tag_type, '')) != ''");
    } else if (tagFilter === 'SEM_MARCACAO') {
      whereParts.push("TRIM(COALESCE(e.tag_type, '')) = ''");
    } else {
      whereParts.push('e.tag_type = ?');
      params.push(tagFilter);
    }
  }
  if (scrapOnly) {
    whereParts.push(returnEligibleSql);
  }
  if (pendingFiscalOnly) {
    whereParts.push(`(
      NOT EXISTS (
        SELECT 1 FROM fiscal_records fr1
        WHERE fr1.equipment_rg = e.rg AND fr1.nf_type = 'RETORNO' AND fr1.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Enviada MTF', 'Recolhido', 'Não se aplica')
      )
      OR NOT EXISTS (
        SELECT 1 FROM fiscal_records fr2
        WHERE fr2.equipment_rg = e.rg AND fr2.nf_type = 'ARMAZENAGEM' AND fr2.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
    )`);
  }
  const nfRetornoFilterSql = (filterKey: string): string | null => {
    if (filterKey === 'ENVIADA' || filterKey === 'EMITIDA') {
      return `(
        (SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1)
        IN ('Enviada MTF', 'Enviada')
        AND TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) = ''
      )`;
    }
    if (filterKey === 'RECOLHIDO') {
      return `(
        (SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1) = 'Recolhido'
        OR TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) != ''
      )`;
    }
    if (filterKey === 'QUALQUER_NF') {
      return `(
        (SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1)
        IN ('Enviada MTF', 'Enviada', 'Emitida', 'Conferida', 'Documento anexado', 'Recolhido')
      )`;
    }
    if (filterKey === 'SEM_NF_ARMAZENAGEM') {
      return `(
        (SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1)
        IN ('Sem NF Armazenagem', 'Sem NF de Armazenagem')
        AND TRIM(COALESCE((SELECT collected_date FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), '')) = ''
      )`;
    }
    if (filterKey === 'COM_NF_ARMAZENAGEM') {
      return `(
        EXISTS (
          SELECT 1 FROM fiscal_records fr_arm
          WHERE fr_arm.equipment_rg = e.rg
            AND fr_arm.nf_type = 'ARMAZENAGEM'
            AND (
              TRIM(COALESCE(fr_arm.nf_number, '')) != ''
              OR fr_arm.pdf_attachment_id IS NOT NULL
              OR fr_arm.xml_attachment_id IS NOT NULL
              OR fr_arm.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Enviada MTF')
            )
        )
      )`;
    }
    if (filterKey === 'PENDENTE') {
      return `(
        ${returnEligibleSql}
        AND COALESCE((SELECT status FROM fiscal_records fr_ret WHERE fr_ret.equipment_rg = e.rg AND fr_ret.nf_type = 'RETORNO' ORDER BY fr_ret.id DESC LIMIT 1), 'Pendente')
        NOT IN ('Enviada MTF', 'Enviada', 'Recolhido', 'Não se aplica', 'Sem NF Armazenagem', 'Sem NF de Armazenagem')
      )`;
    }
    return null;
  };
  const nfFilterClause = nfRetornoFilterSql(nfRetornoFilter);
  if (nfFilterClause) {
    whereParts.push(nfFilterClause);
  }
  const latestRetornoDateExpr =
    "SUBSTR(COALESCE((SELECT COALESCE(NULLIF(sent_date, ''), issue_date) FROM fiscal_records fr_dt WHERE fr_dt.equipment_rg = e.rg AND fr_dt.nf_type = 'RETORNO' ORDER BY fr_dt.id DESC LIMIT 1), ''), 1, 10)";
  if (nfRetornoDateFrom) {
    whereParts.push(`(${latestRetornoDateExpr} != '' AND ${latestRetornoDateExpr} >= ?)`);
    params.push(nfRetornoDateFrom);
  }
  if (nfRetornoDateTo) {
    whereParts.push(`(${latestRetornoDateExpr} != '' AND ${latestRetornoDateExpr} <= ?)`);
    params.push(nfRetornoDateTo);
  }

  const whereSql = whereParts.join(' AND ');

  const totalRow = db.prepare(`SELECT COUNT(*) as total FROM equipments e WHERE ${whereSql}`).get(...params) as {
    total: number;
  };

  let itemsQuery = `
    SELECT e.*,
      (SELECT COUNT(*) FROM observations o WHERE o.equipment_rg = e.rg) as obs_count,
      (SELECT COUNT(*) FROM attachments a WHERE a.equipment_rg = e.rg) as attachment_count,
      (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
      (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num,
      (SELECT COALESCE(NULLIF(sent_date, ''), issue_date) FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_date,
      (SELECT collected_date FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_date,
      (SELECT collected_by FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_by,
      (SELECT collected_notes FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collected_notes,
      (SELECT collected_driver_cpf FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_driver_cpf,
      (SELECT collected_truck_plate FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_truck_plate,
      (SELECT collection_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_collection_id,
      (SELECT notes FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_notes,
      (SELECT access_key FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_access_key,
      (SELECT CASE WHEN pdf_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_has_pdf,
      (SELECT CASE WHEN xml_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_has_xml,
      (SELECT pdf_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_pdf_id,
      (SELECT xml_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_xml_id,
      (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_status,
      (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_num,
      (SELECT CASE WHEN pdf_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_has_pdf,
      (SELECT CASE WHEN xml_attachment_id IS NOT NULL THEN 1 ELSE 0 END FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_has_xml,
      (SELECT pdf_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_pdf_id,
      (SELECT xml_attachment_id FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_xml_id
    FROM equipments e
    WHERE ${whereSql}
    ORDER BY e.${sort} ${dir}, e.id ASC
  `;

  let items: unknown[];
  if (fetchAll) {
    items = db.prepare(itemsQuery).all(...params);
  } else {
    const offset = (page - 1) * pageSize;
    items = db.prepare(`${itemsQuery} LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
  }
  let workshopScanError = '';
  let workshopOrderRgs = new Set<string>();
  try {
    const state = db
      .prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'")
      .get() as { value_json: string } | undefined;
    if (state) {
      const orders: unknown = JSON.parse(state.value_json);
      if (!Array.isArray(orders)) {
        throw new Error('A lista de OS da Oficina não é válida.');
      }
      const validOrders = orders.filter(
        (order): order is ServiceOrder =>
          typeof order === 'object' && order !== null && !Array.isArray(order)
      );
      workshopOrderRgs = getWorkshopOrderRgs(validOrders);
    }
  } catch (error) {
    workshopScanError = `Não foi possível verificar as OS da Oficina: ${
      error instanceof Error ? error.message : 'erro desconhecido'
    }`;
  }
  items = (items as Array<Record<string, unknown>>).map((item) => ({
    ...item,
    in_workshop: workshopOrderRgs.has(normalizeOrderRgForLookup(String(item.rg || ''))),
  }));

  // Build non-status WHERE clause so status KPI cards match active search/CDD/condition/brand/tag/scrap/fiscal filters
  const nonStatusWhereParts: string[] = [activeClause];
  const nonStatusParams: unknown[] = [];
  if (q) {
    const normQ = q
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const like = `%${normQ}%`;
    nonStatusWhereParts.push(
      "(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.rua) LIKE ? OR NORM_PT(e.tag_comment) LIKE ? OR EXISTS (SELECT 1 FROM fiscal_records fr_q WHERE fr_q.equipment_rg = e.rg AND fr_q.nf_type = 'RETORNO' AND (NORM_PT(fr_q.nf_number) LIKE ? OR NORM_PT(fr_q.notes) LIKE ?)))"
    );
    nonStatusParams.push(like, like, like, like, like, like, like, like, like, like, like, like, like);
  }
  if (cdd && cdd !== 'TODOS') {
    nonStatusWhereParts.push('NORM_PT(e.cdd) = NORM_PT(?)');
    nonStatusParams.push(cdd);
  }
  if (condicao && condicao !== 'TODOS') {
    if (condicao === 'SEM_CONDICAO') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.condicao, '')) = ''");
    } else {
      nonStatusWhereParts.push('NORM_PT(e.condicao) = NORM_PT(?)');
      nonStatusParams.push(condicao);
    }
  }
  if (logomarca && logomarca !== 'TODOS') {
    nonStatusWhereParts.push('NORM_PT(e.logomarca) = NORM_PT(?)');
    nonStatusParams.push(logomarca);
  }
  if (tagFilter && tagFilter !== 'TODOS') {
    if (tagFilter === 'MARCADOS') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.tag_type, '')) != ''");
    } else if (tagFilter === 'SEM_MARCACAO') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.tag_type, '')) = ''");
    } else {
      nonStatusWhereParts.push('e.tag_type = ?');
      nonStatusParams.push(tagFilter);
    }
  }
  if (scrapOnly) {
    nonStatusWhereParts.push(returnEligibleSql);
  }
  if (pendingFiscalOnly) {
    nonStatusWhereParts.push(`(
      NOT EXISTS (
        SELECT 1 FROM fiscal_records fr1
        WHERE fr1.equipment_rg = e.rg AND fr1.nf_type = 'RETORNO' AND fr1.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Enviada MTF', 'Recolhido', 'Não se aplica')
      )
      OR NOT EXISTS (
        SELECT 1 FROM fiscal_records fr2
        WHERE fr2.equipment_rg = e.rg AND fr2.nf_type = 'ARMAZENAGEM' AND fr2.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
    )`);
  }
  if (nfFilterClause) {
    nonStatusWhereParts.push(nfFilterClause);
  }
  const nonStatusSql = nonStatusWhereParts.join(' AND ');

  const statusCounts = db
    .prepare(`SELECT e.status, COUNT(*) as count FROM equipments e WHERE ${nonStatusSql} GROUP BY e.status ORDER BY count DESC`)
    .all(...nonStatusParams) as Array<{ status: string; count: number }>;

  const cddCounts = db
    .prepare(`SELECT e.cdd, COUNT(*) as count FROM equipments e WHERE ${nonStatusSql} GROUP BY e.cdd ORDER BY e.cdd ASC`)
    .all(...nonStatusParams) as Array<{ cdd: string; count: number }>;

  const filteredTotal = (
    db.prepare(`SELECT COUNT(*) as c FROM equipments e WHERE ${nonStatusSql}`).get(...nonStatusParams) as { c: number }
  ).c;

  const totalActive = (db.prepare('SELECT COUNT(*) as c FROM equipments WHERE is_active = 1').get() as { c: number }).c;

  res.json({
    items,
    workshopScanError,
    total: totalRow.total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalRow.total / pageSize)),
    summary: {
      totalActive,
      filteredTotal,
      statusCounts,
      cddCounts,
    },
  });
});

// Create single equipment
app.post('/api/equipments', authenticateMiddleware, requireAnyPermission(['create_stock', 'edit_stock']), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const rg = String(body.rg || '').trim();
  if (!rg) {
    res.status(400).json({ error: 'O campo RG é obrigatório.' });
    return;
  }

  const existing = db.prepare('SELECT id, is_active FROM equipments WHERE rg = ?').get(rg) as
    | { id: number; is_active: number }
    | undefined;
  if (existing && existing.is_active === 1) {
    res.status(409).json({ error: `Já existe um equipamento ativo cadastrado com o RG ${rg}.` });
    return;
  }

  const now = new Date().toISOString();
  if (existing && existing.is_active === 0) {
    db.prepare(`
      UPDATE equipments SET
        cdd = ?, logomarca = ?, modelo = ?, etiqueta = ?, status = ?, condicao = ?,
        descricao = ?, endereco = ?, rua = ?, patrimonio = ?, voltagem = ?, nf = ?, os = ?, hu = ?,
        contrato = ?, sta = ?, data_estoque = ?, data_fabricacao = ?,
        custom_fields_json = ?, is_active = 1, updated_at = ?, updated_by = ?
      WHERE rg = ?
    `).run(
      String(body.cdd || ''),
      String(body.logomarca || ''),
      String(body.modelo || ''),
      String(body.etiqueta || ''),
      String(body.status || 'Disponível'),
      String(body.condicao || 'Em manutenção'),
      String(body.descricao || ''),
      String(body.endereco || ''),
      String(body.rua || ''),
      String(body.patrimonio || ''),
      String(body.voltagem || ''),
      String(body.nf || ''),
      String(body.os || ''),
      String(body.hu || ''),
      String(body.contrato || ''),
      String(body.sta || ''),
      String(body.data_estoque || now.slice(0, 10).split('-').reverse().join('/')),
      String(body.data_fabricacao || ''),
      JSON.stringify(body.custom_fields || {}),
      now,
      req.user!.full_name,
      rg
    );
  } else {
    db.prepare(`
      INSERT INTO equipments (
        rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
        contrato, nf, os, descricao, endereco, rua, quantidade, reservado, saldo, data_fabricacao,
        patrimonio, voltagem, legenda, cliente_nacional, canal, conectividade,
        logsmart_raw_json, tec_overrides_json, locked_fields_json, custom_fields_json,
        is_active, created_at, updated_at, updated_by
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, 1, 0, 1, ?,
        ?, ?, ?, ?, ?, ?,
        '{}', '{}', '[]', ?,
        1, ?, ?, ?
      )
    `).run(
      rg,
      String(body.cdd || ''),
      String(body.logomarca || ''),
      String(body.modelo || ''),
      String(body.etiqueta || ''),
      String(body.status || 'Disponível'),
      String(body.condicao || 'Em manutenção'),
      String(body.sta || ''),
      String(body.data_estoque || now.slice(0, 10).split('-').reverse().join('/')),
      String(body.hu || ''),
      String(body.contrato || ''),
      String(body.nf || ''),
      String(body.os || ''),
      String(body.descricao || ''),
      String(body.endereco || ''),
      String(body.rua || ''),
      String(body.data_fabricacao || ''),
      String(body.patrimonio || ''),
      String(body.voltagem || ''),
      String(body.legenda || ''),
      String(body.cliente_nacional || 'Não'),
      String(body.canal || 'Off'),
      String(body.conectividade || 'Não'),
      JSON.stringify(body.custom_fields || {}),
      now,
      now,
      req.user!.full_name
    );
  }

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'CADASTRO_MANUAL', 'Equipamento cadastrado manualmente no TEC', ?, ?, ?, ?)
  `).run(rg, JSON.stringify({ cdd: body.cdd, status: body.status }), req.user!.id, req.user!.full_name, now);

  recordAuditLog(db, {
    module: 'ESTOQUE',
    action: 'CADASTRO_EQUIPAMENTO',
    entityRg: rg,
    summary: `Equipamento RG ${rg} cadastrado manualmente (${String(body.modelo || '-')})`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('equipments', 'create', rg, req.user!.full_name);
  res.status(201).json({ rg });
});

function getUnifiedRgData(db: ReturnType<typeof getDb>, rg: string) {
  const equipment = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg);
  const observations = db
    .prepare('SELECT * FROM observations WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC')
    .all(rg);
  const movements = db
    .prepare('SELECT * FROM movement_logs WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC LIMIT 100')
    .all(rg);
  const attachments = db
    .prepare('SELECT * FROM attachments WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC')
    .all(rg);
  const fiscalRecords = db
    .prepare('SELECT * FROM fiscal_records WHERE equipment_rg = ? ORDER BY nf_type ASC, created_at DESC')
    .all(rg);
  const inventoryHistory = db
    .prepare(`
      SELECT s.*, i.code as inventory_code, i.title as inventory_title, i.inventory_type
      FROM inventory_scans s
      JOIN inventories i ON i.id = s.inventory_id
      WHERE s.rg = ?
      ORDER BY s.scanned_at DESC
    `)
    .all(rg);
  const exits = db
    .prepare('SELECT * FROM exit_history WHERE equipment_rg = ? ORDER BY created_at DESC')
    .all(rg);

  let oficinaOrders: Array<Record<string, unknown>> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const parsed = JSON.parse(ordersRow.value_json);
      if (Array.isArray(parsed)) {
        const targetNorm = rg.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        oficinaOrders = parsed.filter((o) => {
          const orderRg = String((o as Record<string, unknown>)?.rg || '').trim();
          const orderNorm = orderRg.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
          return orderRg === rg || (targetNorm && orderNorm === targetNorm);
        });
      }
    } catch {
      // ignore invalid json
    }
  }

  const orderIds = oficinaOrders.map((o) => String(o.id || '')).filter(Boolean);
  let oficinaAttachments: Array<Record<string, unknown>> = [];
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(',');
    oficinaAttachments = db
      .prepare(
        `SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id IN (${placeholders}) OR rg = ? ORDER BY uploaded_at DESC`
      )
      .all(...orderIds, rg) as Array<Record<string, unknown>>;
  } else {
    oficinaAttachments = db
      .prepare(
        'SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC'
      )
      .all(rg) as Array<Record<string, unknown>>;
  }

  return {
    equipment: equipment || null,
    observations,
    movements,
    attachments,
    fiscalRecords,
    inventoryHistory,
    exits,
    oficinaOrders,
    oficinaAttachments,
  };
}

// Unified RG Prontuario (Stock + Oficina + Attachments)
app.get('/api/equipments/:rg/unified', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg)).trim();
  const data = getUnifiedRgData(db, rg);
  if (!data.equipment && data.oficinaOrders.length === 0) {
    res.status(404).json({ error: `Nenhum registro encontrado para o RG ${rg}.` });
    return;
  }
  res.json(data);
});

// Single equipment technical sheet
app.get('/api/equipments/:rg', authenticateMiddleware, requirePermission('view_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg));
  const data = getUnifiedRgData(db, rg);
  if (!data.equipment) {
    res.status(404).json({ error: `Equipamento RG ${rg} não encontrado.` });
    return;
  }

  res.json(data);
});

// Update single equipment
const EDITABLE_EQUIP_FIELDS = [
  'cdd',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'sta',
  'data_estoque',
  'hu',
  'contrato',
  'nf',
  'os',
  'descricao',
  'endereco',
  'rua',
  'quantidade',
  'reservado',
  'saldo',
  'data_fabricacao',
  'patrimonio',
  'voltagem',
  'legenda',
  'cliente_nacional',
  'canal',
  'conectividade',
  'tag_type',
  'tag_comment',
  'tag_highlight',
];

app.put('/api/equipments/:rg', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg));
  const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: `Equipamento RG ${rg} não encontrado.` });
    return;
  }

  const body = req.body as Record<string, unknown>;
  let overrides: Record<string, unknown> = {};
  let lockedFields: string[] = [];
  let customFields: Record<string, unknown> = {};
  try {
    overrides = JSON.parse(String(existing.tec_overrides_json || '{}'));
    lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
    customFields = JSON.parse(String(existing.custom_fields_json || '{}'));
  } catch {
    // ignore parse failures
  }

  const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const field of EDITABLE_EQUIP_FIELDS) {
    if (body[field] === undefined) continue;
    const prev = existing[field];
    const nextVal = body[field];
    if (String(prev ?? '') !== String(nextVal ?? '')) {
      changes.push({ field, from: prev, to: nextVal });
      setClauses.push(`${field} = ?`);
      params.push(nextVal);
      overrides[field] = nextVal;
      if (body.lockOverrides !== false && !lockedFields.includes(field)) {
        lockedFields.push(field);
      }
    }
  }

  if (body.custom_fields && typeof body.custom_fields === 'object') {
    customFields = { ...customFields, ...(body.custom_fields as Record<string, unknown>) };
    setClauses.push('custom_fields_json = ?');
    params.push(JSON.stringify(customFields));
  }

  if (Array.isArray(body.locked_fields)) {
    lockedFields = body.locked_fields.map(String);
  }

  const now = new Date().toISOString();
  setClauses.push('tec_overrides_json = ?', 'locked_fields_json = ?', 'updated_at = ?', 'updated_by = ?');
  params.push(JSON.stringify(overrides), JSON.stringify(lockedFields), now, req.user!.full_name, rg);

  db.prepare(`UPDATE equipments SET ${setClauses.join(', ')} WHERE rg = ?`).run(...params);

  if (changes.length > 0) {
    const summaryText = changes.map((c) => `${c.field}: "${c.from}" -> "${c.to}"`).join('; ');
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'EDICAO_TEC', ?, ?, ?, ?, ?)
    `).run(rg, summaryText, JSON.stringify(changes), req.user!.id, req.user!.full_name, now);
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'EDICAO_EQUIPAMENTO',
      entityRg: rg,
      summary: summaryText,
      details: changes,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
  }

  broadcastSync('equipments', 'update', rg, req.user!.full_name);
  res.json({ ok: true, changes });
});

// Batch edit equipments
app.post('/api/equipments/batch-update', authenticateMiddleware, requirePermission('batch_edit'), (req: AuthenticatedRequest, res) => {
  const { rgs, updates, observation } = req.body as {
    rgs?: string[];
    updates?: Record<string, string>;
    observation?: string;
  };
  if (!Array.isArray(rgs) || rgs.length === 0) {
    res.status(400).json({ error: 'Selecione ao menos um equipamento.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const allowedBatch = ['status', 'condicao', 'cdd', 'endereco', 'rua', 'logomarca'];
  const fieldsToApply = Object.entries(updates || {}).filter(
    ([k, v]) => allowedBatch.includes(k) && v !== undefined && String(v).trim() !== ''
  );

  if (fieldsToApply.length === 0 && !observation?.trim()) {
    res.status(400).json({ error: 'Nenhuma alteração informada para edição em lote.' });
    return;
  }

  const tx = db.transaction(() => {
    for (const rg of rgs) {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(rg) as
        | Record<string, unknown>
        | undefined;
      if (!existing) continue;

      if (fieldsToApply.length > 0) {
        let lockedFields: string[] = [];
        let overrides: Record<string, unknown> = {};
        try {
          lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
          overrides = JSON.parse(String(existing.tec_overrides_json || '{}'));
        } catch {
          // ignore
        }
        const sets: string[] = [];
        const params: unknown[] = [];
        const desc: string[] = [];
        for (const [k, v] of fieldsToApply) {
          sets.push(`${k} = ?`);
          params.push(v);
          overrides[k] = v;
          if (!lockedFields.includes(k)) lockedFields.push(k);
          desc.push(`${k}: "${existing[k]}" -> "${v}"`);
        }
        sets.push('tec_overrides_json = ?', 'locked_fields_json = ?', 'updated_at = ?', 'updated_by = ?');
        params.push(JSON.stringify(overrides), JSON.stringify(lockedFields), now, req.user!.full_name, rg);
        db.prepare(`UPDATE equipments SET ${sets.join(', ')} WHERE rg = ?`).run(...params);

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
          VALUES (?, 'EDICAO_LOTE', ?, ?, ?, ?, ?)
        `).run(rg, desc.join('; '), JSON.stringify(updates), req.user!.id, req.user!.full_name, now);
      }

      if (observation && observation.trim()) {
        db.prepare(`
          INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(rg, observation.trim(), req.user!.id, req.user!.full_name, now);
      }
    }
  });

  tx();
  broadcastSync('equipments', 'batch_update', rgs.length, req.user!.full_name);
  res.json({ ok: true, count: rgs.length });
});

// Batch mark / comment / color highlight equipments
app.post(
  '/api/equipments/batch-mark',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const { rgs, tag_type, tag_comment, tag_highlight } = req.body as {
      rgs?: string[];
      tag_type?: string;
      tag_comment?: string;
      tag_highlight?: boolean | number;
    };
    if (!Array.isArray(rgs) || rgs.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um equipamento.' });
      return;
    }

    const cleanTag = String(tag_type || '').trim();
    const cleanComment = cleanTag ? String(tag_comment || '').trim() : '';
    const highlightVal = cleanTag && (tag_highlight === true || tag_highlight === 1) ? 1 : 0;
    const now = new Date().toISOString();
    const db = getDb();

    const upd = db.prepare(`
      UPDATE equipments
      SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ?
      WHERE rg = ?
    `);
    const insLog = db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'MARCACAO_LOTE', ?, ?, ?, ?, ?)
    `);

    const tx = db.transaction(() => {
      for (const rg of rgs) {
        upd.run(cleanTag, cleanComment, highlightVal, now, req.user!.full_name, rg);
        insLog.run(
          rg,
          cleanTag
            ? `Marcação aplicada: ${cleanTag}${cleanComment ? ` — ${cleanComment}` : ''}`
            : 'Marcação removida do equipamento',
          JSON.stringify({ tag_type: cleanTag, tag_comment: cleanComment, tag_highlight: highlightVal }),
          req.user!.id,
          req.user!.full_name,
          now
        );
      }
    });

    tx();
    broadcastSync('equipments', 'batch_mark', rgs.length, req.user!.full_name);
    res.json({ ok: true, count: rgs.length });
  }
);

// Batch delete equipments directly from stock dashboard
app.post(
  '/api/equipments/batch-delete',
  authenticateMiddleware,
  requireAnyPermission(['delete_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const { rgs } = req.body as { rgs?: string[] };
    if (!Array.isArray(rgs) || rgs.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um equipamento para excluir.' });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const delStmt = db.prepare('DELETE FROM equipments WHERE rg = ?');
    const logStmt = db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'EXCLUSAO_LOTE', 'Equipamento excluído diretamente pelo painel de estoque', '{}', ?, ?, ?)
    `);

    let deletedCount = 0;
    const tx = db.transaction(() => {
      for (const rg of rgs) {
        const info = delStmt.run(rg);
        if (info.changes > 0) {
          deletedCount++;
          logStmt.run(rg, req.user!.id, req.user!.full_name, now);
        }
      }
    });

    tx();
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'EXCLUSAO_LOTE',
      summary: `${deletedCount} equipamento(s) excluído(s) do painel de estoque`,
      details: { rgs },
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('equipments', 'batch_delete', deletedCount, req.user!.full_name);
    res.json({ ok: true, deletedCount });
  }
);

// Add unlimited observation
app.post('/api/equipments/:rg/observations', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Escreva o texto da observação.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(rg, content, req.user!.id, req.user!.full_name, now);

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO', ?, '{}', ?, ?, ?)
  `).run(rg, `Observação adicionada: ${content.slice(0, 120)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation', rg, req.user!.full_name);
  res.status(201).json({
    id: Number(info.lastInsertRowid),
    equipment_rg: rg,
    content,
    author_name: req.user!.full_name,
    created_at: now,
  });
});

app.put('/api/observations/:id', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Escreva o texto da observação.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM observations WHERE id = ?').get(id) as
    | { equipment_rg: string; content: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Observação não encontrada.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE observations SET content = ? WHERE id = ?').run(content, id);
  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO_EDITADA', ?, '{}', ?, ?, ?)
  `).run(existing.equipment_rg, `Observação editada: ${content.slice(0, 120)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation_update', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/observations/:id', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM observations WHERE id = ?').get(id) as
    | { equipment_rg: string; content: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Observação não encontrada.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('DELETE FROM observations WHERE id = ?').run(id);
  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO_EXCLUIDA', ?, '{}', ?, ?, ?)
  `).run(existing.equipment_rg, `Observação excluída: ${existing.content.slice(0, 100)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation_delete', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// Attachments (JPG, JPEG, PNG, PDF, XML)
app.post(
  '/api/equipments/:rg/attachments',
  authenticateMiddleware,
  requireAnyPermission(['manage_attachments', 'manage_fiscal']),
  uploadMemory.array('files', 20),
  (req: AuthenticatedRequest, res) => {
    const rg = decodeURIComponent(String(req.params.rg));
    const category = String(req.body?.category || 'DOCUMENTO').toUpperCase();
    const isFiscalCategory = category.startsWith('NF_');
    const hasAttachmentsPerm = req.user!.role === 'ADMINISTRADOR' || req.user!.permissions.includes('manage_attachments');
    if (!isFiscalCategory && !hasAttachmentsPerm) {
      res.status(403).json({ error: 'Sem permissão para enviar anexos gerais.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      return;
    }

    const paths = ensureTecDirectories();
    const db = getDb();
    const now = new Date().toISOString();
    const saved: Array<Record<string, unknown>> = [];
    const validatedFiles: Array<{ file: Express.Multer.File; ext: string; mimeType: string }> = [];

    for (const file of files) {
      try {
        const checked = inspectAndValidateUpload(
          file.buffer,
          file.originalname,
          file.mimetype || '',
          STOCK_UPLOAD_FORMATS
        );
        validatedFiles.push({ file, ext: checked.ext, mimeType: checked.mimeType });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : `Arquivo inválido (${file.originalname}).` });
        return;
      }
    }

    for (const { file, ext, mimeType } of validatedFiles) {
      const isPhoto = category === 'FOTO' || ['.jpg', '.png'].includes(ext);
      const baseFolder = isPhoto ? paths.fotografias : paths.documentos;
      const folderPrefix = isPhoto ? 'fotografias' : 'documentos';
      const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
      const rgFolder = path.join(baseFolder, safeRg);
      fs.mkdirSync(rgFolder, { recursive: true });

      const cleanBase = path.basename(file.originalname, path.extname(file.originalname)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'anexo';
      const storedName = `${Date.now()}_${cleanBase}${ext}`;
      const absTarget = resolveSafeSubpath(rgFolder, storedName);
      fs.writeFileSync(absTarget, file.buffer);

      const relPath = `${folderPrefix}/${safeRg}/${storedName}`;
      const info = db
        .prepare(`
          INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          rg,
          category,
          path.basename(file.originalname),
          storedName,
          relPath,
          mimeType,
          file.size,
          req.user!.full_name,
          now
        );

      saved.push({
        id: Number(info.lastInsertRowid),
        equipment_rg: rg,
        category,
        original_name: path.basename(file.originalname),
        rel_path: relPath,
        mime_type: mimeType,
        size_bytes: file.size,
        uploaded_by: req.user!.full_name,
        created_at: now,
      });
    }

    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'ANEXO', ?, '{}', ?, ?, ?)
    `).run(rg, `${files.length} arquivo(s) anexado(s) (${category})`, req.user!.id, req.user!.full_name, now);

    broadcastSync('attachments', 'upload', rg, req.user!.full_name);
    res.status(201).json({ attachments: saved });
  }
);

app.get('/api/attachments/:id/file', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina', 'manage_attachments']), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(req.params.id)) as
    | {
        id: number;
        equipment_rg?: string;
        category?: string;
        original_name: string;
        rel_path: string;
        mime_type: string;
      }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Arquivo não encontrado.' });
    return;
  }
  const paths = getTecPaths();
  const abs = resolveSafeSubpath(paths.root, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico ausente no servidor.' });
    return;
  }

  const serving = getSafeServingMeta(row.mime_type, row.original_name);
  const download = req.query.download === '1' || serving.forceAttachment;
  let finalFilename = encodeURIComponent(path.basename(row.original_name));
  if (download) {
    const fiscalLink = db
      .prepare(
        `
        SELECT fr.equipment_rg, fr.nf_type, fr.nf_number, e.logomarca
        FROM fiscal_records fr
        LEFT JOIN equipments e ON e.rg = fr.equipment_rg
        WHERE fr.pdf_attachment_id = ? OR fr.xml_attachment_id = ?
        ORDER BY fr.id DESC
        LIMIT 1
      `
      )
      .get(row.id, row.id) as
      | { equipment_rg: string; nf_type: string; nf_number: string | null; logomarca: string | null }
      | undefined;

    const catUpper = String(row.category || '').toUpperCase();
    const isXml =
      catUpper.endsWith('_XML') ||
      String(row.original_name || '').toLowerCase().endsWith('.xml') ||
      String(row.mime_type || '').toLowerCase().includes('xml');
    const isPdf =
      catUpper.endsWith('_PDF') ||
      String(row.original_name || '').toLowerCase().endsWith('.pdf') ||
      String(row.mime_type || '').toLowerCase().includes('pdf');

    if (fiscalLink && (isXml || isPdf)) {
      finalFilename = buildFiscalDownloadFilename({
        rg: fiscalLink.equipment_rg,
        logomarca: fiscalLink.logomarca,
        nfNumber: fiscalLink.nf_number,
        nfType: fiscalLink.nf_type,
        ext: isXml ? 'xml' : 'pdf',
      });
    } else if (
      row.equipment_rg &&
      (catUpper.startsWith('NF_RETORNO_') || catUpper.startsWith('NF_ARMAZENAGEM_')) &&
      (isXml || isPdf)
    ) {
      const derivedType = catUpper.startsWith('NF_ARMAZENAGEM_') ? 'ARMAZENAGEM' : 'RETORNO';
      const eqInfo = db
        .prepare(
          `
          SELECT e.logomarca,
            (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = ? ORDER BY fr.id DESC LIMIT 1) as nf_number
          FROM equipments e
          WHERE e.rg = ?
        `
        )
        .get(derivedType, row.equipment_rg) as { logomarca?: string | null; nf_number?: string | null } | undefined;
      finalFilename = buildFiscalDownloadFilename({
        rg: row.equipment_rg,
        logomarca: eqInfo?.logomarca,
        nfNumber: eqInfo?.nf_number,
        nfType: derivedType,
        ext: isXml ? 'xml' : 'pdf',
      });
    }
  }

  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', serving.contentType);
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${finalFilename}"`
  );
  fs.createReadStream(abs).pipe(res);
});

app.delete('/api/attachments/:id', authenticateMiddleware, requirePermission('manage_attachments'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as
    | { equipment_rg: string; rel_path: string; original_name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Anexo não encontrado.' });
    return;
  }
  const paths = getTecPaths();
  try {
    const abs = resolveSafeSubpath(paths.root, row.rel_path);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch {
    // ignore unlink issues
  }
  db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  broadcastSync('attachments', 'delete', row.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// ============================================================
// EQUIPAMENTOS SEGREGADOS (Isolados das contagens do estoque)
// ============================================================
const SEGREGATED_EDITABLE_FIELDS = [
  'rg',
  'cdd',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'sta',
  'data_estoque',
  'hu',
  'contrato',
  'nf',
  'os',
  'descricao',
  'endereco',
  'rua',
  'data_fabricacao',
  'patrimonio',
  'voltagem',
  'legenda',
  'cliente_nacional',
  'canal',
  'conectividade',
  'segregation_reason',
  'investigation_status',
  'tag_type',
  'tag_comment',
  'tag_highlight',
] as const;

const SEGREGATED_ALLOWED_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
  '.xml',
  '.csv',
  '.xlsx',
  '.xls',
  '.doc',
  '.docx',
  '.txt',
]);

app.get('/api/segregated', authenticateMiddleware, requirePermission('view_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim();
  const cdd = String(req.query.cdd || '').trim();
  const investigationStatus = String(req.query.investigationStatus || '').trim();
  const tagFilter = String(req.query.tagFilter || '').trim();
  const logomarca = String(req.query.logomarca || '').trim();

  const where: string[] = ['1 = 1'];
  const params: unknown[] = [];

  if (q) {
    const norm = normalizePtSql(q);
    const like = `%${norm}%`;
    where.push(`(
      NORM_PT(s.rg) LIKE ? OR
      NORM_PT(s.etiqueta) LIKE ? OR
      NORM_PT(s.cdd) LIKE ? OR
      NORM_PT(s.logomarca) LIKE ? OR
      NORM_PT(s.modelo) LIKE ? OR
      NORM_PT(s.patrimonio) LIKE ? OR
      NORM_PT(s.rua) LIKE ? OR
      NORM_PT(s.segregation_reason) LIKE ? OR
      NORM_PT(s.tag_comment) LIKE ? OR
      NORM_PT(s.nf) LIKE ? OR
      NORM_PT(s.os) LIKE ?
    )`);
    params.push(like, like, like, like, like, like, like, like, like, like, like);
  }
  if (cdd && cdd !== 'TODOS') {
    where.push('s.cdd = ?');
    params.push(cdd);
  }
  if (investigationStatus && investigationStatus !== 'TODOS') {
    where.push('s.investigation_status = ?');
    params.push(investigationStatus);
  }
  if (logomarca && logomarca !== 'TODOS') {
    where.push('s.logomarca = ?');
    params.push(logomarca);
  }
  if (tagFilter && tagFilter !== 'TODOS') {
    if (tagFilter === 'MARCADOS') {
      where.push("TRIM(COALESCE(s.tag_type, '')) != ''");
    } else if (tagFilter === 'SEM_MARCACAO') {
      where.push("TRIM(COALESCE(s.tag_type, '')) = ''");
    } else {
      where.push('s.tag_type = ?');
      params.push(tagFilter);
    }
  }

  const items = db
    .prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM segregated_attachments a WHERE a.segregated_id = s.id) AS attachments_count,
        (SELECT COUNT(*) FROM segregated_observations o WHERE o.segregated_id = s.id) AS observations_count
      FROM segregated_equipments s
      WHERE ${where.join(' AND ')}
      ORDER BY s.updated_at DESC, s.id DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const allStats = db
    .prepare('SELECT investigation_status, cdd FROM segregated_equipments')
    .all() as Array<{ investigation_status: string; cdd: string }>;

  let emAnalise = 0;
  let aguardando = 0;
  let regularizados = 0;
  let descarte = 0;
  const cddMap = new Map<string, number>();
  for (const row of allStats) {
    const st = normalizePtSql(row.investigation_status);
    if (st.includes('regulariz')) regularizados += 1;
    else if (st.includes('aguard')) aguardando += 1;
    else if (st.includes('descart') || st.includes('baixa')) descarte += 1;
    else emAnalise += 1;
    if (row.cdd) cddMap.set(row.cdd, (cddMap.get(row.cdd) || 0) + 1);
  }

  res.json({
    items,
    total: items.length,
    summary: {
      total: allStats.length,
      emAnalise,
      aguardando,
      regularizados,
      descarte,
      cddCounts: Array.from(cddMap.entries())
        .map(([name, count]) => ({ cdd: name, count }))
        .sort((a, b) => b.count - a.count),
    },
  });
});

app.post(
  '/api/segregated',
  authenticateMiddleware,
  requireAnyPermission(['create_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rg = String(body.rg || '').trim();
    if (!rg) {
      res.status(400).json({ error: 'Informe o RG (ou código identificador) do equipamento segregado.' });
      return;
    }

    const db = getDb();
    const duplicate = db
      .prepare(
        `SELECT id, investigation_status FROM segregated_equipments
         WHERE LOWER(TRIM(rg)) = LOWER(?) AND COALESCE(investigation_status, '') != 'Regularizado'
         LIMIT 1`
      )
      .get(rg) as { id: number; investigation_status: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: `O RG ${rg} já está cadastrado em Equipamentos Segregados (${duplicate.investigation_status || 'Em análise'}). Abra a ficha existente em vez de duplicar.`,
        existingId: duplicate.id,
      });
      return;
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(`
        INSERT INTO segregated_equipments (
          rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque,
          hu, contrato, nf, os, descricao, endereco, rua, data_fabricacao, patrimonio,
          voltagem, legenda, cliente_nacional, canal, conectividade,
          segregation_reason, investigation_status, tag_type, tag_comment, tag_highlight,
          created_at, updated_at, created_by, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        rg,
        String(body.cdd || ''),
        String(body.logomarca || ''),
        String(body.modelo || ''),
        String(body.etiqueta || ''),
        String(body.status || ''),
        String(body.condicao || ''),
        String(body.sta || ''),
        String(body.data_estoque || new Date().toLocaleDateString('pt-BR')),
        String(body.hu || ''),
        String(body.contrato || ''),
        String(body.nf || ''),
        String(body.os || ''),
        String(body.descricao || ''),
        String(body.endereco || ''),
        String(body.rua || ''),
        String(body.data_fabricacao || ''),
        String(body.patrimonio || ''),
        String(body.voltagem || ''),
        String(body.legenda || ''),
        String(body.cliente_nacional || 'Não'),
        String(body.canal || 'Off'),
        String(body.conectividade || 'Não'),
        String(body.segregation_reason || 'Não localizado no estoque padrão'),
        String(body.investigation_status || 'Em análise'),
        String(body.tag_type || ''),
        String(body.tag_comment || ''),
        body.tag_highlight ? 1 : 0,
        now,
        now,
        req.user!.full_name,
        req.user!.full_name
      );

    const createdId = Number(info.lastInsertRowid);
    const created = db.prepare('SELECT * FROM segregated_equipments WHERE id = ?').get(createdId);
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'SEGREGADO_CREATE',
      entityRg: rg,
      entityId: createdId,
      summary: `Equipamento RG ${rg} incluído em Segregados (${String(body.segregation_reason || 'Em apuração')})`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('segregated', 'create', String(createdId), req.user!.full_name);
    res.status(201).json({ item: created });
  }
);

app.get(
  '/api/segregated/:id',
  authenticateMiddleware,
  requirePermission('view_stock'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const item = db.prepare('SELECT * FROM segregated_equipments WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!item) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }

    const observations = db
      .prepare('SELECT * FROM segregated_observations WHERE segregated_id = ? ORDER BY created_at DESC, id DESC')
      .all(id);
    const attachments = db
      .prepare('SELECT * FROM segregated_attachments WHERE segregated_id = ? ORDER BY created_at DESC, id DESC')
      .all(id);

    // Diagnostic check against official stock & exits history
    const rgStr = String(item.rg || '').trim();
    const stockRow = rgStr
      ? (db
          .prepare('SELECT rg, is_active, cdd, status, condicao, updated_at FROM equipments WHERE rg = ? LIMIT 1')
          .get(rgStr) as Record<string, unknown> | undefined)
      : undefined;
    const lastExit = rgStr
      ? (db
          .prepare('SELECT exit_date, reason FROM exit_history WHERE equipment_rg = ? ORDER BY id DESC LIMIT 1')
          .get(rgStr) as { exit_date?: string; reason?: string } | undefined)
      : undefined;

    const stockMatch = stockRow
      ? {
          exists: true,
          is_active: Number(stockRow.is_active || 0),
          cdd: String(stockRow.cdd || ''),
          status: String(stockRow.status || ''),
          condicao: String(stockRow.condicao || ''),
          updated_at: String(stockRow.updated_at || ''),
          last_exit_date: lastExit?.exit_date || null,
          last_exit_reason: lastExit?.reason || null,
        }
      : {
          exists: false,
          last_exit_date: lastExit?.exit_date || null,
          last_exit_reason: lastExit?.reason || null,
        };

    res.json({ item, observations, attachments, stockMatch });
  }
);

app.put(
  '/api/segregated/:id',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'create_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM segregated_equipments WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    if (body.rg !== undefined) {
      const nextRg = String(body.rg ?? '').trim();
      const nextStatus =
        body.investigation_status !== undefined
          ? String(body.investigation_status ?? '').trim()
          : String(existing.investigation_status ?? '');
      if (nextRg && nextStatus !== 'Regularizado') {
        const dup = db
          .prepare(
            `SELECT id, investigation_status FROM segregated_equipments
             WHERE id != ? AND LOWER(TRIM(rg)) = LOWER(?) AND COALESCE(investigation_status, '') != 'Regularizado'
             LIMIT 1`
          )
          .get(id, nextRg) as { id: number; investigation_status: string } | undefined;
        if (dup) {
          res.status(409).json({
            error: `Já existe outro registro em Equipamentos Segregados com o RG ${nextRg} (${dup.investigation_status || 'Em análise'}).`,
          });
          return;
        }
      }
    }
    const sets: string[] = [];
    const params: unknown[] = [];

    for (const field of SEGREGATED_EDITABLE_FIELDS) {
      if (field in body) {
        sets.push(`${field} = ?`);
        if (field === 'tag_highlight') {
          params.push(body[field] ? 1 : 0);
        } else {
          params.push(String(body[field] ?? '').trim());
        }
      }
    }

    if (sets.length === 0) {
      res.json({ item: existing });
      return;
    }

    const now = new Date().toISOString();
    sets.push('updated_at = ?', 'updated_by = ?');
    params.push(now, req.user!.full_name, id);
    db.prepare(`UPDATE segregated_equipments SET ${sets.join(', ')} WHERE id = ?`).run(...params);

    const updated = db.prepare('SELECT * FROM segregated_equipments WHERE id = ?').get(id);
    broadcastSync('segregated', 'update', String(id), req.user!.full_name);
    res.json({ item: updated });
  }
);

app.post(
  '/api/segregated/batch-tag',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      ids?: number[];
      tag_type?: string;
      tag_comment?: string;
      tag_highlight?: boolean;
    };
    const ids = (body.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um equipamento segregado.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'UPDATE segregated_equipments SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ? WHERE id = ?'
    );
    const tx = db.transaction(() => {
      for (const sid of ids) {
        stmt.run(
          String(body.tag_type || ''),
          String(body.tag_comment || ''),
          body.tag_highlight ? 1 : 0,
          now,
          req.user!.full_name,
          sid
        );
      }
    });
    tx();
    broadcastSync('segregated', 'batch_tag', `${ids.length}`, req.user!.full_name);
    res.json({ ok: true, count: ids.length });
  }
);

app.delete(
  '/api/segregated/:id',
  authenticateMiddleware,
  requireAnyPermission(['delete_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT rg FROM segregated_equipments WHERE id = ?').get(id) as
      | { rg: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }

    const atts = db
      .prepare('SELECT rel_path FROM segregated_attachments WHERE segregated_id = ?')
      .all(id) as Array<{ rel_path: string }>;
    const paths = getTecPaths();
    for (const att of atts) {
      try {
        const abs = resolveSafeSubpath(paths.root, att.rel_path);
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch {
        // ignore missing physical files
      }
    }

    db.prepare('DELETE FROM segregated_equipments WHERE id = ?').run(id);
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'SEGREGADO_DELETE',
      entityRg: existing.rg,
      entityId: id,
      summary: `Equipamento segregado RG ${existing.rg} removido`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('segregated', 'delete', String(id), req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post(
  '/api/segregated/:id/observations',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'create_stock', 'view_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const content = String(req.body?.content || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !content) {
      res.status(400).json({ error: 'Informe o texto da observação.' });
      return;
    }
    const db = getDb();
    const exists = db.prepare('SELECT id FROM segregated_equipments WHERE id = ?').get(id);
    if (!exists) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }
    const now = new Date().toISOString();
    const info = db
      .prepare(
        'INSERT INTO segregated_observations (segregated_id, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(id, content, req.user!.id, req.user!.full_name, now);
    db.prepare('UPDATE segregated_equipments SET updated_at = ?, updated_by = ? WHERE id = ?').run(
      now,
      req.user!.full_name,
      id
    );
    broadcastSync('segregated', 'observation', String(id), req.user!.full_name);
    res.status(201).json({
      observation: {
        id: Number(info.lastInsertRowid),
        segregated_id: id,
        content,
        author_id: req.user!.id,
        author_name: req.user!.full_name,
        created_at: now,
      },
    });
  }
);

app.delete(
  '/api/segregated/observations/:obsId',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'delete_stock']),
  (req: AuthenticatedRequest, res) => {
    const obsId = Number(req.params.obsId);
    if (!Number.isInteger(obsId) || obsId <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    db.prepare('DELETE FROM segregated_observations WHERE id = ?').run(obsId);
    broadcastSync('segregated', 'observation_delete', String(obsId), req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post(
  '/api/segregated/:id/attachments',
  authenticateMiddleware,
  requireAnyPermission(['manage_attachments', 'edit_stock', 'create_stock']),
  uploadMemory.array('files', 20),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const eqRow = db.prepare('SELECT id, rg FROM segregated_equipments WHERE id = ?').get(id) as
      | { id: number; rg: string }
      | undefined;
    if (!eqRow) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      return;
    }

    const category = String(req.body?.category || 'DOCUMENTO').toUpperCase();
    const paths = ensureTecDirectories();
    const now = new Date().toISOString();
    const saved: Array<Record<string, unknown>> = [];
    const validatedFiles: Array<{ file: Express.Multer.File; ext: string; mimeType: string }> = [];

    for (const file of files) {
      try {
        const checked = inspectAndValidateUpload(
          file.buffer,
          file.originalname,
          file.mimetype || '',
          SEGREGATED_UPLOAD_FORMATS
        );
        validatedFiles.push({ file, ext: checked.ext, mimeType: checked.mimeType });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : `Arquivo não permitido (${file.originalname}).`,
        });
        return;
      }
    }

    for (const { file, ext, mimeType } of validatedFiles) {
      const isPhoto = category === 'FOTO' || ['.jpg', '.png', '.webp'].includes(ext);
      const baseFolder = isPhoto ? paths.fotografias : paths.documentos;
      const folderPrefix = isPhoto ? 'fotografias' : 'documentos';
      const subFolder = `segregado_${id}`;
      const targetDir = resolveSafeSubpath(baseFolder, subFolder);
      fs.mkdirSync(targetDir, { recursive: true });

      const cleanStem = path.basename(file.originalname, path.extname(file.originalname)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'anexo';
      const storedName = `${Date.now()}_${cleanStem}${ext}`;
      const absTarget = resolveSafeSubpath(targetDir, storedName);
      fs.writeFileSync(absTarget, file.buffer);

      const relPath = `${folderPrefix}/${subFolder}/${storedName}`;
      const info = db
        .prepare(`
          INSERT INTO segregated_attachments (
            segregated_id, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          category,
          path.basename(file.originalname),
          storedName,
          relPath,
          mimeType,
          file.size,
          req.user!.full_name,
          now
        );

      saved.push({
        id: Number(info.lastInsertRowid),
        segregated_id: id,
        category,
        original_name: path.basename(file.originalname),
        stored_name: storedName,
        rel_path: relPath,
        mime_type: mimeType,
        size_bytes: file.size,
        uploaded_by: req.user!.full_name,
        created_at: now,
      });
    }

    db.prepare('UPDATE segregated_equipments SET updated_at = ?, updated_by = ? WHERE id = ?').run(
      now,
      req.user!.full_name,
      id
    );
    broadcastSync('segregated', 'attachment_upload', String(id), req.user!.full_name);
    res.status(201).json({ attachments: saved });
  }
);

app.get('/api/segregated/attachments/:attId/file', authenticateMiddleware, requireAnyPermission(['view_stock', 'manage_attachments']), (req: AuthenticatedRequest, res) => {
  const attId = Number(req.params.attId);
  if (!Number.isInteger(attId) || attId <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const row = db.prepare('SELECT * FROM segregated_attachments WHERE id = ?').get(attId) as
    | { id: number; original_name: string; rel_path: string; mime_type: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Arquivo não encontrado.' });
    return;
  }
  const paths = getTecPaths();
  const abs = resolveSafeSubpath(paths.root, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico ausente no servidor.' });
    return;
  }
  const serving = getSafeServingMeta(row.mime_type, row.original_name);
  const download = req.query.download === '1' || serving.forceAttachment;
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', serving.contentType);
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(path.basename(row.original_name))}"`
  );
  fs.createReadStream(abs).pipe(res);
});

app.delete(
  '/api/segregated/attachments/:attId',
  authenticateMiddleware,
  requireAnyPermission(['manage_attachments', 'edit_stock', 'delete_stock']),
  (req: AuthenticatedRequest, res) => {
    const attId = Number(req.params.attId);
    if (!Number.isInteger(attId) || attId <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const row = db.prepare('SELECT * FROM segregated_attachments WHERE id = ?').get(attId) as
      | { segregated_id: number; rel_path: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Anexo não encontrado.' });
      return;
    }
    const paths = getTecPaths();
    try {
      const abs = resolveSafeSubpath(paths.root, row.rel_path);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
      // ignore missing file
    }
    db.prepare('DELETE FROM segregated_attachments WHERE id = ?').run(attId);
    broadcastSync('segregated', 'attachment_delete', String(row.segregated_id), req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post(
  '/api/segregated/:id/promote',
  authenticateMiddleware,
  requireAnyPermission(['create_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const removeFromSegregated = Boolean(req.body?.removeFromSegregated);
    const db = getDb();
    const seg = db.prepare('SELECT * FROM segregated_equipments WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!seg) {
      res.status(404).json({ error: 'Equipamento segregado não encontrado.' });
      return;
    }

    const rg = String(seg.rg || '').trim();
    if (!rg) {
      res.status(400).json({ error: 'Informe um RG válido antes de mover para o Estoque Padrão.' });
      return;
    }

    const now = new Date().toISOString();
    const existingEq = db.prepare('SELECT id, is_active FROM equipments WHERE rg = ?').get(rg) as
      | { id: number; is_active: number }
      | undefined;

    if (existingEq && existingEq.is_active === 1) {
      res.status(409).json({
        error: `O RG ${rg} já está ativo no Estoque Padrão. Atualize o registro no Estoque Padrão ou marque este segregado como Regularizado.`,
      });
      return;
    }

    const tx = db.transaction(() => {
      if (existingEq) {
        db.prepare(`
          UPDATE equipments SET
            cdd = ?, logomarca = ?, modelo = ?, etiqueta = ?, status = ?, condicao = ?,
            sta = ?, data_estoque = ?, hu = ?, contrato = ?, nf = ?, os = ?,
            descricao = ?, endereco = ?, rua = ?, data_fabricacao = ?, patrimonio = ?,
            voltagem = ?, legenda = ?, cliente_nacional = ?, canal = ?, conectividade = ?,
            tag_type = ?, tag_comment = ?, tag_highlight = ?,
            is_active = 1, updated_at = ?, updated_by = ?
          WHERE rg = ?
        `).run(
          seg.cdd || '',
          seg.logomarca || '',
          seg.modelo || '',
          seg.etiqueta || '',
          seg.status || 'Disponível',
          seg.condicao || '',
          seg.sta || '',
          seg.data_estoque || new Date().toLocaleDateString('pt-BR'),
          seg.hu || '',
          seg.contrato || '',
          seg.nf || '',
          seg.os || '',
          seg.descricao || '',
          seg.endereco || '',
          seg.rua || '',
          seg.data_fabricacao || '',
          seg.patrimonio || '',
          seg.voltagem || '',
          seg.legenda || '',
          seg.cliente_nacional || 'Não',
          seg.canal || 'Off',
          seg.conectividade || 'Não',
          seg.tag_type || '',
          seg.tag_comment || '',
          Number(seg.tag_highlight || 0),
          now,
          req.user!.full_name,
          rg
        );
      } else {
        db.prepare(`
          INSERT INTO equipments (
            rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque,
            hu, contrato, nf, os, descricao, endereco, rua, data_fabricacao, patrimonio,
            voltagem, legenda, cliente_nacional, canal, conectividade,
            tag_type, tag_comment, tag_highlight,
            is_active, created_at, updated_at, updated_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        `).run(
          rg,
          seg.cdd || '',
          seg.logomarca || '',
          seg.modelo || '',
          seg.etiqueta || '',
          seg.status || 'Disponível',
          seg.condicao || '',
          seg.sta || '',
          seg.data_estoque || new Date().toLocaleDateString('pt-BR'),
          seg.hu || '',
          seg.contrato || '',
          seg.nf || '',
          seg.os || '',
          seg.descricao || '',
          seg.endereco || '',
          seg.rua || '',
          seg.data_fabricacao || '',
          seg.patrimonio || '',
          seg.voltagem || '',
          seg.legenda || '',
          seg.cliente_nacional || 'Não',
          seg.canal || 'Off',
          seg.conectividade || 'Não',
          seg.tag_type || '',
          seg.tag_comment || '',
          Number(seg.tag_highlight || 0),
          now,
          now,
          req.user!.full_name
        );
      }

      // Copy observations into official equipment record
      const obsList = db
        .prepare('SELECT content, author_id, author_name, created_at FROM segregated_observations WHERE segregated_id = ?')
        .all(id) as Array<{ content: string; author_id: number | null; author_name: string; created_at: string }>;
      for (const obs of obsList) {
        db.prepare(
          'INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(rg, `[Segregado] ${obs.content}`, obs.author_id, obs.author_name, obs.created_at);
      }

      // Copy attachment files into official equipment attachments
      const attList = db
        .prepare('SELECT * FROM segregated_attachments WHERE segregated_id = ?')
        .all(id) as Array<{
          category: string;
          original_name: string;
          stored_name: string;
          rel_path: string;
          mime_type: string;
          size_bytes: number;
          uploaded_by: string;
          created_at: string;
        }>;
      const paths = ensureTecDirectories();
      const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
      for (const att of attList) {
        try {
          const srcAbs = resolveSafeSubpath(paths.root, att.rel_path);
          if (!fs.existsSync(srcAbs)) continue;
          const isPhoto = att.rel_path.startsWith('fotografias/');
          const destBase = isPhoto ? paths.fotografias : paths.documentos;
          const prefix = isPhoto ? 'fotografias' : 'documentos';
          const destDir = resolveSafeSubpath(destBase, safeRg);
          fs.mkdirSync(destDir, { recursive: true });
          const destStored = `${Date.now()}_${att.stored_name}`;
          const destAbs = resolveSafeSubpath(destDir, destStored);
          fs.copyFileSync(srcAbs, destAbs);
          db.prepare(`
            INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            rg,
            att.category,
            att.original_name,
            destStored,
            `${prefix}/${safeRg}/${destStored}`,
            att.mime_type,
            att.size_bytes,
            att.uploaded_by,
            att.created_at
          );
        } catch {
          // continue copying remaining files
        }
      }

      db.prepare(`
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
        VALUES (?, 'SEGREGADO_REGULARIZADO', ?, ?, ?, ?, ?)
      `).run(
        rg,
        `Regularizado a partir de Equipamentos Segregados (${String(seg.segregation_reason || 'Apuração concluída')})`,
        JSON.stringify({ segregated_id: id }),
        req.user!.id,
        req.user!.full_name,
        now
      );

      if (removeFromSegregated) {
        db.prepare('DELETE FROM segregated_equipments WHERE id = ?').run(id);
      } else {
        db.prepare(
          "UPDATE segregated_equipments SET investigation_status = 'Regularizado', promoted_to_stock = 1, promoted_at = ?, updated_at = ?, updated_by = ? WHERE id = ?"
        ).run(now, now, req.user!.full_name, id);
      }
    });

    tx();
    broadcastSync('segregated', 'promote', rg, req.user!.full_name);
    broadcastSync('equipments', 'create', rg, req.user!.full_name);
    res.json({ ok: true, rg });
  }
);

// Fiscal records (NF de Retorno & NF de Armazenagem)
app.post('/api/equipments/:rg/fiscal', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const { nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id } = req.body as {
    nf_type: 'RETORNO' | 'ARMAZENAGEM';
    nf_number?: string;
    access_key?: string;
    issue_date?: string;
    status?: string;
    notes?: string;
    pdf_attachment_id?: number | null;
    xml_attachment_id?: number | null;
  };

  if (nf_type !== 'RETORNO' && nf_type !== 'ARMAZENAGEM') {
    res.status(400).json({ error: 'Tipo de NF inválido. Use RETORNO ou ARMAZENAGEM.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare(`
      INSERT INTO fiscal_records (
        equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes,
        pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      rg,
      nf_type,
      String(nf_number || '').trim(),
      String(access_key || '').trim(),
      String(issue_date || '').trim(),
      String(status || 'Pendente'),
      String(notes || '').trim(),
      pdf_attachment_id ?? null,
      xml_attachment_id ?? null,
      req.user!.full_name,
      now,
      now
    );

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'FISCAL', ?, ?, ?, ?, ?)
  `).run(
    rg,
    `NF ${nf_type} #${nf_number || 'S/N'} (${status || 'Pendente'}) registrada`,
    JSON.stringify({ nf_type, nf_number, status }),
    req.user!.id,
    req.user!.full_name,
    now
  );

  broadcastSync('fiscal', 'create', rg, req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.post(
  '/api/equipments/batch-fiscal',
  authenticateMiddleware,
  requirePermission('manage_fiscal'),
  uploadMemory.fields([
    { name: 'pdf_file', maxCount: 1 },
    { name: 'xml_file', maxCount: 1 },
  ]),
  (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, string | undefined>;
    let rgs: string[] = [];
    try {
      const parsed = JSON.parse(String(body.rgs || '[]'));
      if (Array.isArray(parsed)) {
        rgs = parsed.map((r) => String(r).trim()).filter(Boolean);
      }
    } catch {
      rgs = [];
    }
    if (rgs.length === 0) {
      res.status(400).json({ error: 'Nenhum equipamento selecionado.' });
      return;
    }

    const nfType = String(body.nf_type || '').toUpperCase();
    if (nfType !== 'RETORNO' && nfType !== 'ARMAZENAGEM') {
      res.status(400).json({ error: 'Tipo de NF inválido. Use RETORNO ou ARMAZENAGEM.' });
      return;
    }

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const pdfFile = filesMap.pdf_file?.[0] || null;
    const xmlFile = filesMap.xml_file?.[0] || null;

    if (pdfFile) {
      try {
        inspectAndValidateUpload(pdfFile.buffer, pdfFile.originalname, pdfFile.mimetype || '', new Set(['pdf']));
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'PDF inválido.' });
        return;
      }
    }
    if (xmlFile) {
      try {
        inspectAndValidateUpload(xmlFile.buffer, xmlFile.originalname, xmlFile.mimetype || '', new Set(['xml']));
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'XML inválido.' });
        return;
      }
    }

    const nfNumber = String(body.nf_number || '').trim();
    const accessKey = String(body.access_key || '').trim();
    const issueDate = String(body.issue_date || '').trim();
    const status = String(body.status || 'Pendente').trim() || 'Pendente';
    const notes = String(body.notes || '').trim();

    const paths = ensureTecDirectories();
    const db = getDb();
    const now = new Date().toISOString();
    const stamp = Date.now();

    const tx = db.transaction(() => {
      const insertAtt = db.prepare(`
        INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFiscal = db.prepare(`
        INSERT INTO fiscal_records (
          equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes,
          pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertLog = db.prepare(`
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
        VALUES (?, 'FISCAL_LOTE', ?, ?, ?, ?, ?)
      `);

      for (const rg of rgs) {
        const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
        const rgFolder = path.join(paths.documentos, safeRg);
        if (pdfFile || xmlFile) {
          fs.mkdirSync(rgFolder, { recursive: true });
        }

        let pdfId: number | null = null;
        if (pdfFile) {
          const storedName = `${stamp}_${pdfFile.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const absTarget = path.join(rgFolder, storedName);
          fs.writeFileSync(absTarget, pdfFile.buffer);
          const relPath = `documentos/${safeRg}/${storedName}`;
          const cat = nfType === 'RETORNO' ? 'NF_RETORNO_PDF' : 'NF_ARMAZENAGEM_PDF';
          const info = insertAtt.run(
            rg,
            cat,
            pdfFile.originalname,
            storedName,
            relPath,
            pdfFile.mimetype || 'application/pdf',
            pdfFile.size,
            req.user!.full_name,
            now
          );
          pdfId = Number(info.lastInsertRowid);
        }

        let xmlId: number | null = null;
        if (xmlFile) {
          const storedName = `${stamp}_${xmlFile.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const absTarget = path.join(rgFolder, storedName);
          fs.writeFileSync(absTarget, xmlFile.buffer);
          const relPath = `documentos/${safeRg}/${storedName}`;
          const cat = nfType === 'RETORNO' ? 'NF_RETORNO_XML' : 'NF_ARMAZENAGEM_XML';
          const info = insertAtt.run(
            rg,
            cat,
            xmlFile.originalname,
            storedName,
            relPath,
            xmlFile.mimetype || 'application/xml',
            xmlFile.size,
            req.user!.full_name,
            now
          );
          xmlId = Number(info.lastInsertRowid);
        }

        insertFiscal.run(
          rg,
          nfType,
          nfNumber,
          accessKey,
          issueDate,
          status,
          notes,
          pdfId,
          xmlId,
          req.user!.full_name,
          now,
          now
        );

        insertLog.run(
          rg,
          `NF ${nfType} #${nfNumber || 'S/N'} (${status}) vinculada em lote`,
          JSON.stringify({ nf_type: nfType, nf_number: nfNumber, status, batchCount: rgs.length }),
          req.user!.id,
          req.user!.full_name,
          now
        );
      }

      recordAuditLog(db, {
        module: 'ESTOQUE',
        action: 'NF_LOTE',
        summary: `NF ${nfType} #${nfNumber || 'S/N'} anexada em lote para ${rgs.length} equipamento(s)`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });

    tx();
    broadcastSync('fiscal', 'batch_create', nfNumber || nfType, req.user!.full_name);
    res.status(201).json({ ok: true, count: rgs.length });
  }
);

app.post(
  '/api/equipments/quick-nf-retorno',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'manage_fiscal']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      rgs?: unknown;
      stage?: 'PENDENTE' | 'SEM_NF_ARMAZENAGEM' | 'ENVIADA_MTF' | 'RECOLHIDO';
      marked?: boolean;
      nf_number?: string;
      issue_date?: string;
      sent_date?: string;
      collected_date?: string;
      collected_by?: string;
      collected_notes?: string;
      notes?: string;
      access_key?: string;
      record_exit?: boolean;
    };
    const rgs = Array.isArray(body.rgs)
      ? body.rgs.map((r) => String(r || '').trim()).filter(Boolean)
      : [];
    if (rgs.length === 0) {
      res.status(400).json({ error: 'Nenhum equipamento informado.' });
      return;
    }

    const rawStage = String(body.stage || '').trim().toUpperCase();
    const resolvedStage: 'PENDENTE' | 'SEM_NF_ARMAZENAGEM' | 'ENVIADA_MTF' | 'RECOLHIDO' =
      rawStage === 'RECOLHIDO'
        ? 'RECOLHIDO'
        : rawStage === 'SEM_NF_ARMAZENAGEM'
        ? 'SEM_NF_ARMAZENAGEM'
        : rawStage === 'PENDENTE'
        ? 'PENDENTE'
        : rawStage === 'ENVIADA_MTF'
        ? 'ENVIADA_MTF'
        : body.marked === false
        ? 'PENDENTE'
        : 'ENVIADA_MTF';

    const sanitizeIsoDate = (val?: unknown): string => {
      const s = String(val || '').trim().slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    };
    const nfNumber = String(body.nf_number || '').trim().slice(0, 80);
    const accessKey = String(body.access_key || '').replace(/\D/g, '').slice(0, 44);
    const issueDate = sanitizeIsoDate(body.issue_date);
    const sentDate = sanitizeIsoDate(body.sent_date);
    const collectedDate = sanitizeIsoDate(body.collected_date);
    const collectedBy = String(body.collected_by || '').trim().slice(0, 160);
    const collectedNotes = String(body.collected_notes || '').trim().slice(0, 500);
    const notes = String(body.notes || '').trim().slice(0, 500);
    const recordExit = Boolean(body.record_exit);
    const db = getDb();
    const now = new Date().toISOString();
    const todayIso = now.slice(0, 10);

    const tx = db.transaction(() => {
      const findLatest = db.prepare(
        "SELECT id, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, notes FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1"
      );
      const updateFiscal = db.prepare(`
        UPDATE fiscal_records
        SET status = ?, nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = ?, collected_by = ?, collected_notes = ?, notes = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `);
      const insertFiscal = db.prepare(`
        INSERT INTO fiscal_records (
          equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes,
          pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
        ) VALUES (?, 'RETORNO', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)
      `);
      const insertLog = db.prepare(`
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
        VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)
      `);
      const getEquip = db.prepare('SELECT * FROM equipments WHERE rg = ?');
      const deactivateEquip = db.prepare(
        'UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?'
      );
      const insertExit = db.prepare(`
        INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, exit_date, responsible, reason, observations, recorded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const rg of rgs) {
        const existing = findLatest.get(rg) as
          | {
              id: number;
              nf_number?: string;
              access_key?: string;
              issue_date?: string;
              sent_date?: string;
              collected_date?: string;
              collected_by?: string;
              collected_notes?: string;
              notes?: string;
            }
          | undefined;

        if (resolvedStage === 'ENVIADA_MTF') {
          const finalNum = nfNumber || String(existing?.nf_number || '').trim();
          const finalAccessKey = accessKey || String(existing?.access_key || '').trim();
          const finalSent = sentDate || issueDate || String(existing?.sent_date || existing?.issue_date || '').trim() || todayIso;
          const finalIssue = issueDate || String(existing?.issue_date || '').trim() || finalSent;
          const finalNotes = notes || String(existing?.notes || '').trim();
          if (existing) {
            updateFiscal.run(
              'Enviada MTF',
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              finalNotes,
              req.user!.full_name,
              now,
              existing.id
            );
          } else {
            insertFiscal.run(
              rg,
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              'Enviada MTF',
              finalNotes,
              req.user!.full_name,
              now,
              now
            );
          }
          insertLog.run(
            rg,
            `NF de Retorno enviada p/ Metalfrio em ${finalSent}${finalNum ? ` (NF ${finalNum})` : ''}`,
            JSON.stringify({ stage: 'ENVIADA_MTF', nf_number: finalNum, access_key: finalAccessKey, sent_date: finalSent }),
            req.user!.id,
            req.user!.full_name,
            now
          );
        } else if (resolvedStage === 'RECOLHIDO') {
          const finalNum = nfNumber || String(existing?.nf_number || '').trim();
          const finalAccessKey = accessKey || String(existing?.access_key || '').trim();
          const finalSent = sentDate || issueDate || String(existing?.sent_date || existing?.issue_date || '').trim() || todayIso;
          const finalIssue = issueDate || String(existing?.issue_date || '').trim() || finalSent;
          const finalCollected = collectedDate || String(existing?.collected_date || '').trim() || todayIso;
          const finalCollectedBy = collectedBy || String(existing?.collected_by || '').trim() || req.user!.full_name;
          const finalCollectedNotes = collectedNotes || notes || String(existing?.collected_notes || '').trim();
          const finalNotes = String(existing?.notes || '').trim() || notes;
          if (existing) {
            updateFiscal.run(
              'Recolhido',
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              finalCollected,
              finalCollectedBy,
              finalCollectedNotes,
              finalNotes,
              req.user!.full_name,
              now,
              existing.id
            );
          } else {
            insertFiscal.run(
              rg,
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              finalCollected,
              finalCollectedBy,
              finalCollectedNotes,
              'Recolhido',
              finalNotes,
              req.user!.full_name,
              now,
              now
            );
          }
          insertLog.run(
            rg,
            `Equipamento marcado como Recolhido pela Metalfrio em ${finalCollected}${finalNum ? ` (NF ${finalNum})` : ''}`,
            JSON.stringify({
              stage: 'RECOLHIDO',
              nf_number: finalNum,
              access_key: finalAccessKey,
              collected_date: finalCollected,
              collected_by: finalCollectedBy,
              record_exit: recordExit,
            }),
            req.user!.id,
            req.user!.full_name,
            now
          );
          if (recordExit) {
            const eqRow = getEquip.get(rg) as
              | { is_active?: number; cdd?: string; logomarca?: string; modelo?: string }
              | undefined;
            if (eqRow && eqRow.is_active === 1) {
              deactivateEquip.run(now, req.user!.full_name, rg);
              insertExit.run(
                rg,
                String(eqRow.cdd || ''),
                String(eqRow.logomarca || ''),
                String(eqRow.modelo || ''),
                finalCollected,
                finalCollectedBy,
                `Recolhido Metalfrio${finalNum ? ` (NF Retorno ${finalNum})` : ''}`,
                finalCollectedNotes || finalNotes,
                req.user!.full_name,
                now
              );
            }
          }
        } else if (resolvedStage === 'SEM_NF_ARMAZENAGEM') {
          const hasExplicitSentDate = Object.prototype.hasOwnProperty.call(body, 'sent_date');
          const finalSent = hasExplicitSentDate
            ? sentDate
            : String(existing?.sent_date || '').trim();
          const finalNum = nfNumber || String(existing?.nf_number || '').trim();
          const finalAccessKey = accessKey || String(existing?.access_key || '').trim();
          const finalIssue = issueDate || String(existing?.issue_date || '').trim();
          const finalNotes = notes || String(existing?.notes || '').trim();
          if (existing) {
            updateFiscal.run(
              'Sem NF Armazenagem',
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              finalNotes,
              req.user!.full_name,
              now,
              existing.id
            );
          } else {
            insertFiscal.run(
              rg,
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              'Sem NF Armazenagem',
              finalNotes,
              req.user!.full_name,
              now,
              now
            );
          }
          insertLog.run(
            rg,
            'Equipamento marcado como Sem NF de Armazenagem',
            JSON.stringify({ stage: 'SEM_NF_ARMAZENAGEM', sent_date: finalSent, notes: finalNotes }),
            req.user!.id,
            req.user!.full_name,
            now
          );
        } else {
          const hasExplicitSentDate = Object.prototype.hasOwnProperty.call(body, 'sent_date');
          const finalSent = hasExplicitSentDate
            ? sentDate
            : String(existing?.sent_date || '').trim();
          const finalNum = nfNumber || String(existing?.nf_number || '').trim();
          const finalAccessKey = accessKey || String(existing?.access_key || '').trim();
          const finalIssue = issueDate || String(existing?.issue_date || '').trim();
          const finalNotes = notes || String(existing?.notes || '').trim();
          if (existing) {
            updateFiscal.run(
              'Pendente',
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              finalNotes,
              req.user!.full_name,
              now,
              existing.id
            );
          } else if (finalSent || finalNum || finalNotes) {
            insertFiscal.run(
              rg,
              finalNum,
              finalAccessKey,
              finalIssue,
              finalSent,
              '',
              '',
              '',
              'Pendente',
              finalNotes,
              req.user!.full_name,
              now,
              now
            );
          }
          insertLog.run(
            rg,
            'NF de Retorno retornada para Pendente',
            JSON.stringify({ stage: 'PENDENTE', sent_date: finalSent }),
            req.user!.id,
            req.user!.full_name,
            now
          );
        }
      }

      recordAuditLog(db, {
        module: 'ESTOQUE',
        action:
          resolvedStage === 'RECOLHIDO'
            ? 'NF_RETORNO_RECOLHIDO'
            : resolvedStage === 'ENVIADA_MTF'
            ? 'NF_RETORNO_ENVIADA_MTF'
            : resolvedStage === 'SEM_NF_ARMAZENAGEM'
            ? 'NF_RETORNO_SEM_ARMAZENAGEM'
            : 'NF_RETORNO_PENDENTE',
        summary:
          resolvedStage === 'RECOLHIDO'
            ? `${rgs.length} equipamento(s) marcados como Recolhidos pela Metalfrio`
            : resolvedStage === 'ENVIADA_MTF'
            ? `NF de Retorno enviada p/ Metalfrio para ${rgs.length} equipamento(s)${nfNumber ? ` (NF ${nfNumber})` : ''}`
            : resolvedStage === 'SEM_NF_ARMAZENAGEM'
            ? `${rgs.length} equipamento(s) marcados como Sem NF de Armazenagem`
            : `NF de Retorno retornada para Pendente em ${rgs.length} equipamento(s)`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });

    tx();
    broadcastSync('fiscal', 'quick_retorno', rgs[0], req.user!.full_name);
    broadcastSync('equipments', 'quick_retorno', rgs[0], req.user!.full_name);
    res.json({
      ok: true,
      count: rgs.length,
      stage: resolvedStage,
      marked: resolvedStage !== 'PENDENTE' && resolvedStage !== 'SEM_NF_ARMAZENAGEM',
    });
  }
);

app.post(
  '/api/fiscal/batch-return-dates',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'manage_fiscal', 'manage_scrap']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      rgs?: unknown[];
      update_sent_date?: boolean;
      sent_date?: string;
      update_collected_date?: boolean;
      collected_date?: string;
      sync_stage?: boolean;
    };

    const rgs = Array.isArray(body.rgs)
      ? Array.from(new Set(body.rgs.map((r) => String(r || '').trim()).filter(Boolean))).slice(0, 500)
      : [];
    if (rgs.length === 0) {
      res.status(400).json({ error: 'Nenhum equipamento selecionado.' });
      return;
    }

    const updateSentDate = Boolean(body.update_sent_date);
    const updateCollectedDate = Boolean(body.update_collected_date);
    if (!updateSentDate && !updateCollectedDate) {
      res.status(400).json({ error: 'Selecione ao menos uma data (Envio p/ MTF ou Recolha) para atualizar.' });
      return;
    }

    const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
    const sentDate = String(body.sent_date || '').trim();
    const collectedDate = String(body.collected_date || '').trim();
    if (updateSentDate && sentDate !== '' && !isoDateRe.test(sentDate)) {
      res.status(400).json({ error: 'Data de envio p/ MTF inválida. Use o formato AAAA-MM-DD.' });
      return;
    }
    if (updateCollectedDate && collectedDate !== '' && !isoDateRe.test(collectedDate)) {
      res.status(400).json({ error: 'Data de recolha inválida. Use o formato AAAA-MM-DD.' });
      return;
    }

    const syncStage = body.sync_stage !== false;
    const now = new Date().toISOString();
    const db = getDb();

    const checkEquip = db.prepare('SELECT rg FROM equipments WHERE rg = ?');
    const findExisting = db.prepare(
      `SELECT id, nf_number, issue_date, sent_date, collected_date, status
       FROM fiscal_records
       WHERE equipment_rg = ? AND nf_type = 'RETORNO'
       ORDER BY id DESC LIMIT 1`
    );
    const updateFiscalDates = db.prepare(
      `UPDATE fiscal_records
       SET sent_date = ?, issue_date = ?, collected_date = ?, status = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`
    );
    const insertFiscalDates = db.prepare(
      `INSERT INTO fiscal_records
       (equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at)
       VALUES (?, 'RETORNO', '', '', ?, ?, ?, '', '', ?, '', NULL, NULL, ?, ?, ?)`
    );
    const insertLog = db.prepare(
      `INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
       VALUES (?, 'FISCAL_RETORNO', ?, ?, ?, ?, ?)`
    );

    let updatedCount = 0;
    const missingRgs: string[] = [];

    const tx = db.transaction(() => {
      for (const rg of rgs) {
        const eq = checkEquip.get(rg) as { rg: string } | undefined;
        if (!eq) {
          missingRgs.push(rg);
          continue;
        }

        const existing = findExisting.get(rg) as
          | {
              id: number;
              nf_number: string;
              issue_date: string;
              sent_date: string;
              collected_date: string;
              status: string;
            }
          | undefined;

        const changeParts: string[] = [];
        if (updateSentDate) {
          changeParts.push(sentDate ? `Envio MTF: ${sentDate}` : 'Envio MTF: limpa');
        }
        if (updateCollectedDate) {
          changeParts.push(collectedDate ? `Recolha: ${collectedDate}` : 'Recolha: limpa');
        }

        if (existing) {
          const prevSent = String(existing.sent_date || '').trim();
          const prevIssue = String(existing.issue_date || '').trim();
          const nextSent = updateSentDate ? sentDate : prevSent;
          let nextIssue = prevIssue;
          if (updateSentDate) {
            if (sentDate && !prevIssue) {
              nextIssue = sentDate;
            } else if (!sentDate && prevIssue === prevSent) {
              nextIssue = '';
            }
          }
          const nextCollected = updateCollectedDate ? collectedDate : String(existing.collected_date || '').trim();
          let nextStatus = String(existing.status || '').trim() || 'Pendente';

          if (syncStage) {
            const stLow = nextStatus.toLowerCase();
            if (nextCollected) {
              nextStatus = 'Recolhido';
            } else if (updateCollectedDate && !nextCollected && stLow.includes('recolh')) {
              nextStatus = nextSent ? 'Enviada MTF' : 'Pendente';
            } else if (updateSentDate && nextSent && (!nextStatus || stLow.includes('pendent'))) {
              nextStatus = 'Enviada MTF';
            } else if (updateSentDate && !nextSent && !nextCollected && stLow.includes('enviad')) {
              nextStatus = 'Pendente';
            }
          }

          updateFiscalDates.run(
            nextSent,
            nextIssue,
            nextCollected,
            nextStatus,
            req.user!.full_name,
            now,
            existing.id
          );
          insertLog.run(
            rg,
            `Datas de NF de Retorno ajustadas em lote (${changeParts.join(' · ')})${
              existing.nf_number ? ` [NF ${existing.nf_number}]` : ''
            }`,
            JSON.stringify({
              action: 'BATCH_RETURN_DATES',
              update_sent_date: updateSentDate,
              sent_date: nextSent,
              update_collected_date: updateCollectedDate,
              collected_date: nextCollected,
              status: nextStatus,
            }),
            req.user!.id,
            req.user!.full_name,
            now
          );
          updatedCount += 1;
        } else if ((updateSentDate && sentDate) || (updateCollectedDate && collectedDate)) {
          const nextSent = updateSentDate ? sentDate : '';
          const nextCollected = updateCollectedDate ? collectedDate : '';
          const nextStatus = syncStage
            ? nextCollected
              ? 'Recolhido'
              : nextSent
              ? 'Enviada MTF'
              : 'Pendente'
            : nextCollected
            ? 'Recolhido'
            : 'Pendente';
          insertFiscalDates.run(
            rg,
            nextSent,
            nextSent,
            nextCollected,
            nextStatus,
            req.user!.full_name,
            now,
            now
          );
          insertLog.run(
            rg,
            `Datas de NF de Retorno definidas em lote (${changeParts.join(' · ')})`,
            JSON.stringify({
              action: 'BATCH_RETURN_DATES',
              update_sent_date: updateSentDate,
              sent_date: nextSent,
              update_collected_date: updateCollectedDate,
              collected_date: nextCollected,
              status: nextStatus,
            }),
            req.user!.id,
            req.user!.full_name,
            now
          );
          updatedCount += 1;
        }
      }

      if (updatedCount > 0) {
        const summaryParts: string[] = [];
        if (updateSentDate) summaryParts.push(sentDate ? `Envio MTF=${sentDate}` : 'Envio MTF limpa');
        if (updateCollectedDate) summaryParts.push(collectedDate ? `Recolha=${collectedDate}` : 'Recolha limpa');
        recordAuditLog(db, {
          module: 'FISCAL',
          action: 'NF_RETORNO_DATAS_LOTE',
          summary: `Datas de NF de Retorno atualizadas em lote para ${updatedCount} equipamento(s) (${summaryParts.join(', ')})`,
          userId: req.user!.id,
          userName: req.user!.full_name,
        });
      }
    });

    tx();
    if (updatedCount > 0) {
      broadcastSync('fiscal', 'batch_dates', rgs[0], req.user!.full_name);
      broadcastSync('equipments', 'batch_dates', rgs[0], req.user!.full_name);
    }
    res.json({ ok: true, updatedCount, missingRgs });
  }
);

app.post(
  '/api/fiscal/download-batch',
  authenticateMiddleware,
  requireAnyPermission(['view_stock', 'manage_fiscal', 'export_reports']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      rgs?: unknown[];
      fileTypes?: string;
      nfType?: string;
      deduplicate?: boolean;
    };
    const rgs = Array.isArray(body.rgs)
      ? Array.from(new Set(body.rgs.map((r) => String(r || '').trim()).filter(Boolean))).slice(0, 2000)
      : [];
    if (rgs.length === 0) {
      res.status(400).json({ error: 'Nenhum equipamento selecionado para baixar os arquivos.' });
      return;
    }

    const rawFileTypes = String(body.fileTypes || 'ALL').trim().toUpperCase();
    const fileTypes: 'ALL' | 'XML' | 'PDF' =
      rawFileTypes === 'XML' ? 'XML' : rawFileTypes === 'PDF' ? 'PDF' : 'ALL';
    const rawNfType = String(body.nfType || 'ALL').trim().toUpperCase();
    const nfType: 'RETORNO' | 'ARMAZENAGEM' | 'ALL' =
      rawNfType === 'ARMAZENAGEM' || rawNfType === 'REMESSA'
        ? 'ARMAZENAGEM'
        : rawNfType === 'RETORNO'
        ? 'RETORNO'
        : 'ALL';
    // Default false so each RG receives its own RG_LOGO_NF_RETORNO/REMESSA file even when batch-attached
    const deduplicate = body.deduplicate === true;

    const db = getDb();
    const paths = getTecPaths();
    const placeholders = rgs.map(() => '?').join(', ');

    const equipRows = db
      .prepare(`SELECT rg, logomarca FROM equipments WHERE rg IN (${placeholders})`)
      .all(...rgs) as Array<{ rg: string; logomarca: string | null }>;
    const logoByRg = new Map<string, string>();
    for (const eq of equipRows) {
      logoByRg.set(eq.rg, String(eq.logomarca || '').trim());
    }

    const nfFilterSql = nfType === 'ALL' ? '' : ' AND fr.nf_type = ?';
    const fiscalParams: unknown[] = nfType === 'ALL' ? [...rgs] : [...rgs, nfType];
    const fiscalRows = db
      .prepare(
        `
        SELECT
          fr.id,
          fr.equipment_rg,
          fr.nf_type,
          fr.nf_number,
          fr.access_key,
          COALESCE(NULLIF(fr.sent_date, ''), fr.issue_date) as ref_date,
          fr.status,
          e.logomarca,
          pdf.id as pdf_id,
          pdf.original_name as pdf_name,
          pdf.rel_path as pdf_rel_path,
          xml.id as xml_id,
          xml.original_name as xml_name,
          xml.rel_path as xml_rel_path
        FROM fiscal_records fr
        LEFT JOIN equipments e ON e.rg = fr.equipment_rg
        LEFT JOIN attachments pdf ON pdf.id = fr.pdf_attachment_id
        LEFT JOIN attachments xml ON xml.id = fr.xml_attachment_id
        WHERE fr.equipment_rg IN (${placeholders})${nfFilterSql}
        ORDER BY fr.id DESC
      `
      )
      .all(...fiscalParams) as Array<{
      id: number;
      equipment_rg: string;
      nf_type: string;
      nf_number: string;
      access_key: string;
      ref_date: string;
      status: string;
      logomarca: string | null;
      pdf_id: number | null;
      pdf_name: string | null;
      pdf_rel_path: string | null;
      xml_id: number | null;
      xml_name: string | null;
      xml_rel_path: string | null;
    }>;

    // Keep latest record per (equipment_rg, nf_type) while still collecting all attached docs
    const seenRgType = new Set<string>();
    const latestRecords: typeof fiscalRows = [];
    for (const row of fiscalRows) {
      const k = `${row.equipment_rg}::${row.nf_type}`;
      if (!seenRgType.has(k)) {
        seenRgType.add(k);
        latestRecords.push(row);
      }
    }

    type FileCandidate = {
      kind: 'XML' | 'PDF';
      rg: string;
      logomarca: string;
      nfType: 'RETORNO' | 'ARMAZENAGEM';
      nfNumber: string;
      accessKey: string;
      refDate: string;
      originalName: string;
      relPath: string;
      attachmentId: number;
    };

    const candidates: FileCandidate[] = [];
    const seenRgAttKey = new Set<string>();

    const pushCandidate = (c: FileCandidate) => {
      if (fileTypes === 'XML' && c.kind !== 'XML') return;
      if (fileTypes === 'PDF' && c.kind !== 'PDF') return;
      const key = `${c.rg}::${c.nfType}::${c.kind}::${c.attachmentId}`;
      if (seenRgAttKey.has(key)) return;
      seenRgAttKey.add(key);
      candidates.push(c);
    };

    for (const row of latestRecords) {
      const rowNfType: 'RETORNO' | 'ARMAZENAGEM' =
        String(row.nf_type || '').toUpperCase() === 'ARMAZENAGEM' ? 'ARMAZENAGEM' : 'RETORNO';
      const logo = String(row.logomarca || logoByRg.get(row.equipment_rg) || '').trim();
      if (row.xml_id && row.xml_rel_path) {
        pushCandidate({
          kind: 'XML',
          rg: row.equipment_rg,
          logomarca: logo,
          nfType: rowNfType,
          nfNumber: String(row.nf_number || '').trim(),
          accessKey: String(row.access_key || '').trim(),
          refDate: String(row.ref_date || '').trim(),
          originalName: String(row.xml_name || `NF_${row.nf_number || row.equipment_rg}.xml`),
          relPath: row.xml_rel_path,
          attachmentId: row.xml_id,
        });
      }
      if (row.pdf_id && row.pdf_rel_path) {
        pushCandidate({
          kind: 'PDF',
          rg: row.equipment_rg,
          logomarca: logo,
          nfType: rowNfType,
          nfNumber: String(row.nf_number || '').trim(),
          accessKey: String(row.access_key || '').trim(),
          refDate: String(row.ref_date || '').trim(),
          originalName: String(row.pdf_name || `NF_${row.nf_number || row.equipment_rg}.pdf`),
          relPath: row.pdf_rel_path,
          attachmentId: row.pdf_id,
        });
      }
    }

    // Fallback: attachments directly categorized under NF_RETORNO_* or NF_ARMAZENAGEM_*
    const allowedCategories: string[] = [];
    if (nfType === 'RETORNO' || nfType === 'ALL') {
      allowedCategories.push('NF_RETORNO_PDF', 'NF_RETORNO_XML');
    }
    if (nfType === 'ARMAZENAGEM' || nfType === 'ALL') {
      allowedCategories.push('NF_ARMAZENAGEM_PDF', 'NF_ARMAZENAGEM_XML');
    }
    if (allowedCategories.length > 0) {
      const catPlaceholders = allowedCategories.map(() => '?').join(', ');
      const extraAtts = db
        .prepare(
          `SELECT id, equipment_rg, category, original_name, rel_path
           FROM attachments
           WHERE equipment_rg IN (${placeholders}) AND category IN (${catPlaceholders})
           ORDER BY id DESC`
        )
        .all(...rgs, ...allowedCategories) as Array<{
        id: number;
        equipment_rg: string;
        category: string;
        original_name: string;
        rel_path: string;
      }>;

      const latestByRgType = new Map<string, (typeof latestRecords)[number]>();
      for (const r of latestRecords) {
        const key = `${r.equipment_rg}::${String(r.nf_type || '').toUpperCase()}`;
        if (!latestByRgType.has(key)) latestByRgType.set(key, r);
      }

      for (const att of extraAtts) {
        const attCat = String(att.category || '').toUpperCase();
        const attNfType: 'RETORNO' | 'ARMAZENAGEM' = attCat.startsWith('NF_ARMAZENAGEM_')
          ? 'ARMAZENAGEM'
          : 'RETORNO';
        const isXml = attCat.endsWith('_XML') || att.original_name.toLowerCase().endsWith('.xml');
        const info = latestByRgType.get(`${att.equipment_rg}::${attNfType}`);
        pushCandidate({
          kind: isXml ? 'XML' : 'PDF',
          rg: att.equipment_rg,
          logomarca: String(info?.logomarca || logoByRg.get(att.equipment_rg) || '').trim(),
          nfType: attNfType,
          nfNumber: String(info?.nf_number || '').trim(),
          accessKey: String(info?.access_key || '').trim(),
          refDate: String(info?.ref_date || '').trim(),
          originalName: String(att.original_name || `doc_${att.id}`),
          relPath: att.rel_path,
          attachmentId: att.id,
        });
      }
    }

    type PreparedEntry = {
      kind: 'XML' | 'PDF';
      baseFile: string;
      buf: Buffer;
      groupKey: string;
      rg: string;
      nfType: 'RETORNO' | 'ARMAZENAGEM';
      nfNumber: string;
      accessKey: string;
      refDate: string;
    };

    const preparedEntries: PreparedEntry[] = [];
    const seenHashes = new Map<string, string>();
    const seenPerRgHash = new Set<string>();
    let xmlCount = 0;
    let pdfCount = 0;

    for (const c of candidates) {
      let absPath: string;
      try {
        absPath = resolveSafeSubpath(paths.root, c.relPath);
      } catch {
        continue;
      }
      if (!fs.existsSync(absPath)) continue;
      let buf: Buffer;
      try {
        buf = fs.readFileSync(absPath);
      } catch {
        continue;
      }

      // Never include auto-generated internal DANFE mirror PDFs in batch downloads
      if (c.kind === 'PDF' && isInternalDanfeMirrorPdf(c.originalName, buf)) {
        continue;
      }

      const sha = createHash('sha256').update(buf).digest('hex');
      const perRgKey = `${c.rg}::${c.nfType}::${c.kind}::${sha}`;
      if (seenPerRgHash.has(perRgKey)) continue;
      seenPerRgHash.add(perRgKey);

      const globalHashKey = `${c.nfType}:${c.kind}:${sha}`;
      const groupKey = `${c.nfType}||${c.nfNumber || 'SEM_NF'}||${c.accessKey || ''}`;

      if (deduplicate && seenHashes.has(globalHashKey)) {
        continue;
      }

      const ext = c.kind === 'XML' ? 'xml' : 'pdf';
      const baseFile = buildFiscalDownloadFilename({
        rg: c.rg,
        logomarca: c.logomarca,
        nfNumber: c.nfNumber,
        nfType: c.nfType,
        ext,
      });

      seenHashes.set(globalHashKey, baseFile);
      preparedEntries.push({
        kind: c.kind,
        baseFile,
        buf,
        groupKey,
        rg: c.rg,
        nfType: c.nfType,
        nfNumber: c.nfNumber,
        accessKey: c.accessKey,
        refDate: c.refDate,
      });
      if (c.kind === 'XML') xmlCount += 1;
      else pdfCount += 1;
    }

    const totalFiles = xmlCount + pdfCount;
    if (totalFiles === 0) {
      const nfLabel =
        nfType === 'ARMAZENAGEM'
          ? 'de Remessa/Armazenagem'
          : nfType === 'RETORNO'
          ? 'de Retorno'
          : 'de Retorno ou Remessa/Armazenagem';
      res.status(404).json({
        error:
          fileTypes === 'XML'
            ? `Nenhum arquivo XML ${nfLabel} anexado foi encontrado para os equipamentos selecionados.`
            : fileTypes === 'PDF'
            ? `Nenhum arquivo PDF ${nfLabel} anexado foi encontrado para os equipamentos selecionados.`
            : `Nenhum arquivo XML ou PDF ${nfLabel} anexado foi encontrado para os equipamentos selecionados.`,
      });
      return;
    }

    // If exactly 1 file matched, return the renamed XML/PDF directly without needing to unzip
    if (totalFiles === 1) {
      const only = preparedEntries[0];
      recordAuditLog(db, {
        module: 'ESTOQUE',
        action: 'NF_DOWNLOAD_ARQUIVO',
        summary: `Download fiscal (${nfType}/${fileTypes}): ${only.baseFile} (RG ${only.rg})`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Type',
        only.kind === 'XML' ? 'application/xml; charset=utf-8' : 'application/pdf'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${only.baseFile}"`);
      res.setHeader('X-Files-Count', '1');
      res.setHeader('X-Xml-Count', String(xmlCount));
      res.setHeader('X-Pdf-Count', String(pdfCount));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Disposition, X-Files-Count, X-Xml-Count, X-Pdf-Count'
      );
      res.send(only.buf);
      return;
    }

    const zip = new AdmZip();
    const usedZipNames = new Set<string>();
    const filesPerGroup = new Map<string, Set<string>>();
    const useSubfolders = xmlCount > 0 && pdfCount > 0;

    for (const entry of preparedEntries) {
      const ext = entry.kind === 'XML' ? 'xml' : 'pdf';
      const folderPrefix = useSubfolders ? `${entry.kind === 'XML' ? 'XML' : 'PDF'}/` : '';
      let entryPath = `${folderPrefix}${entry.baseFile}`;
      if (usedZipNames.has(entryPath.toLowerCase())) {
        const stem = entry.baseFile.slice(0, -(ext.length + 1));
        let suffix = 2;
        while (usedZipNames.has(`${folderPrefix}${stem}_${suffix}.${ext}`.toLowerCase())) {
          suffix += 1;
        }
        entryPath = `${folderPrefix}${stem}_${suffix}.${ext}`;
      }
      usedZipNames.add(entryPath.toLowerCase());
      if (!filesPerGroup.has(entry.groupKey)) filesPerGroup.set(entry.groupKey, new Set());
      filesPerGroup.get(entry.groupKey)!.add(entryPath);
      zip.addFile(entryPath, entry.buf);
    }

    const groupMap = new Map<
      string,
      {
        nfType: string;
        nfNumber: string;
        accessKey: string;
        refDate: string;
        rgs: string[];
        files: Set<string>;
      }
    >();
    for (const entry of preparedEntries) {
      if (!groupMap.has(entry.groupKey)) {
        groupMap.set(entry.groupKey, {
          nfType: entry.nfType === 'ARMAZENAGEM' ? 'REMESSA (ARMAZENAGEM)' : 'RETORNO',
          nfNumber: entry.nfNumber,
          accessKey: entry.accessKey,
          refDate: entry.refDate,
          rgs: [],
          files: new Set(filesPerGroup.get(entry.groupKey) || []),
        });
      }
      const g = groupMap.get(entry.groupKey)!;
      if (!g.rgs.includes(entry.rg)) g.rgs.push(entry.rg);
      if (!g.refDate && entry.refDate) g.refDate = entry.refDate;
    }

    const nfScopeTitle =
      nfType === 'ARMAZENAGEM'
        ? 'REMESSA (ARMAZENAGEM)'
        : nfType === 'RETORNO'
        ? 'RETORNO'
        : 'RETORNO E REMESSA (ARMAZENAGEM)';

    const manifestLines: string[] = [
      '========================================================================',
      `PACOTE DE NOTAS FISCAIS (${nfScopeTitle}) - TEC REFRIMAXX`,
      '========================================================================',
      `Gerado em: ${new Date().toLocaleString('pt-BR')}`,
      `Equipamentos no lote: ${rgs.length}`,
      `Arquivos no pacote: ${totalFiles} (${xmlCount} XML(s) | ${pdfCount} PDF(s))`,
      `Filtro aplicado: ${fileTypes === 'ALL' ? 'XML + PDF' : fileTypes} | Tipo: ${nfScopeTitle}`,
      `Padrão de nome: {RG}_{LOGO}_{NUMERO_NF}_{RETORNO|REMESSA}.{xml|pdf}`,
      '',
    ];

    let idx = 1;
    for (const g of groupMap.values()) {
      manifestLines.push(
        `[${idx}] ${g.nfType} · NF: ${g.nfNumber || '(Sem número)'}${g.refDate ? ` | Data: ${g.refDate}` : ''}`
      );
      manifestLines.push(`    Chave de Acesso (44 díg.): ${g.accessKey || '(Não informada)'}`);
      manifestLines.push(`    RGs (${g.rgs.length}): ${g.rgs.join(', ')}`);
      if (g.files.size > 0) {
        manifestLines.push(`    Arquivos: ${Array.from(g.files).join(' | ')}`);
      }
      manifestLines.push('');
      idx += 1;
    }

    zip.addFile('RESUMO_NFS.txt', Buffer.from(`\uFEFF${manifestLines.join('\r\n')}`, 'utf8'));

    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'NF_RETORNO_DOWNLOAD_LOTE',
      summary: `Download em lote (${nfType}/${fileTypes}): ${totalFiles} arquivo(s) (${xmlCount} XML, ${pdfCount} PDF) de ${rgs.length} equipamento(s)`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    const zipBuffer = zip.toBuffer();
    const dateStamp = getTodayIsoSp();
    const suffixLabel = fileTypes === 'XML' ? 'XMLs' : fileTypes === 'PDF' ? 'PDFs' : 'XML_PDF';
    const typeSlug =
      nfType === 'ARMAZENAGEM' ? 'Remessa' : nfType === 'RETORNO' ? 'Retorno' : 'Retorno_Remessa';
    const downloadName = `NFs_${typeSlug}_${suffixLabel}_${dateStamp}.zip`;

    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-Files-Count', String(totalFiles));
    res.setHeader('X-Xml-Count', String(xmlCount));
    res.setHeader('X-Pdf-Count', String(pdfCount));
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition, X-Files-Count, X-Xml-Count, X-Pdf-Count'
    );
    res.send(zipBuffer);
  }
);

app.post(
  '/api/fiscal/extract-xml-package',
  authenticateMiddleware,
  requirePermission('manage_fiscal'),
  uploadMemory.array('files', 60),
  (req: AuthenticatedRequest, res) => {
    const uploadedFiles = (req.files as Express.Multer.File[]) || [];
    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: 'Envie ao menos um arquivo .zip ou .xml.' });
      return;
    }

    const MAX_ENTRIES = 200;
    const MAX_TOTAL_UNCOMPRESSED = 50 * 1024 * 1024; // 50 MB
    const MAX_XML_BYTES = 5 * 1024 * 1024;
    const MAX_PDF_BYTES = 15 * 1024 * 1024;

    let totalUncompressed = 0;
    let totalEntries = 0;

    interface ExtractedXml {
      id: string;
      fileName: string;
      xmlText: string;
      accessKeyHint: string;
      nfNumberHint: string;
      stem: string;
      matchedPdfName: string | null;
      matchedPdfBase64: string | null;
      autoMatchedRgs: string[];
    }
    interface ExtractedPdf {
      fileName: string;
      stem: string;
      base64: string;
      accessKeyHint: string;
      used: boolean;
    }

    const xmlEntries: ExtractedXml[] = [];
    const pdfEntries: ExtractedPdf[] = [];

    const decodeXmlBuffer = (buf: Buffer): string => {
      let text = buf.toString('utf8');
      if (/encoding=["']iso-8859-1["']/i.test(text.slice(0, 220)) || text.includes('\uFFFD')) {
        text = buf.toString('latin1');
      }
      return text;
    };

    const sanitizeEntryBaseName = (rawName: string): string => {
      const normalized = rawName.replace(/\\/g, '/');
      if (normalized.includes('..')) return '';
      const base = path.posix.basename(normalized).trim();
      if (!base || base.startsWith('._') || normalized.includes('__MACOSX/')) return '';
      return base;
    };

    const extractQuickXmlHints = (xmlText: string, fileName: string) => {
      const chProt = xmlText.match(/<chNFe>\s*(\d{44})\s*<\/chNFe>/i)?.[1] || '';
      const idAttr = xmlText.match(/<infNFe[^>]*\bId=["']NFe(\d{44})["']/i)?.[1] || '';
      const fnKey = fileName.match(/(\d{44})/)?.[1] || '';
      const accessKeyHint = chProt || idAttr || fnKey;
      const nNfMatch = xmlText.match(/<nNF>\s*(\d+)\s*<\/nNF>/i)?.[1] || '';
      const nfNumberHint = nNfMatch ? nNfMatch.replace(/^0+/, '') || '0' : (accessKeyHint.length === 44 ? accessKeyHint.slice(25, 34).replace(/^0+/, '') || '0' : '');
      return { accessKeyHint, nfNumberHint };
    };

    const registerBuffer = (rawName: string, buf: Buffer) => {
      const base = sanitizeEntryBaseName(rawName);
      if (!base) return;
      const ext = path.extname(base).toLowerCase();
      if (ext !== '.xml' && ext !== '.pdf') return;

      totalEntries += 1;
      if (totalEntries > MAX_ENTRIES) {
        throw new Error(`Limite máximo de ${MAX_ENTRIES} arquivos XML/PDF por pacote excedido.`);
      }
      totalUncompressed += buf.length;
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
        throw new Error('O tamanho total descompactado excede o limite de 50 MB.');
      }

      const stem = base.slice(0, -ext.length).toLowerCase();
      if (ext === '.xml') {
        if (buf.length > MAX_XML_BYTES) {
          throw new Error(`O XML "${base}" excede o limite de 5 MB.`);
        }
        const xmlText = decodeXmlBuffer(buf);
        const { accessKeyHint, nfNumberHint } = extractQuickXmlHints(xmlText, base);
        xmlEntries.push({
          id: `xml_${xmlEntries.length + 1}_${Date.now()}`,
          fileName: base,
          xmlText,
          accessKeyHint,
          nfNumberHint,
          stem,
          matchedPdfName: null,
          matchedPdfBase64: null,
          autoMatchedRgs: [],
        });
      } else if (ext === '.pdf') {
        if (buf.length > MAX_PDF_BYTES) {
          throw new Error(`O PDF "${base}" excede o limite de 15 MB.`);
        }
        const fnKey = base.match(/(\d{44})/)?.[1] || '';
        pdfEntries.push({
          fileName: base,
          stem,
          base64: buf.toString('base64'),
          accessKeyHint: fnKey,
          used: false,
        });
      }
    };

    try {
      for (const file of uploadedFiles) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (ext === '.zip') {
          const zip = new AdmZip(file.buffer);
          const entries = zip.getEntries();
          for (const entry of entries) {
            if (entry.isDirectory) continue;
            const entryName = entry.entryName || '';
            if (entryName.includes('..') || entryName.includes('__MACOSX/')) continue;
            const entryExt = path.extname(entryName).toLowerCase();
            if (entryExt !== '.xml' && entryExt !== '.pdf') continue;
            const data = entry.getData();
            registerBuffer(entryName, data);
          }
        } else if (ext === '.xml' || ext === '.pdf') {
          registerBuffer(file.originalname, file.buffer);
        } else {
          res.status(400).json({
            error: `Arquivo "${file.originalname}" não suportado. Envie arquivos .zip, .xml ou .pdf.`,
          });
          return;
        }
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Não foi possível ler o pacote ZIP/XML.',
      });
      return;
    }

    if (xmlEntries.length === 0 && pdfEntries.length === 0) {
      res.status(400).json({ error: 'Nenhum arquivo .xml ou .pdf válido foi encontrado nos arquivos enviados.' });
      return;
    }

    // Pair PDFs with XMLs by 44-digit access key, exact stem, or unique NF number
    for (const xml of xmlEntries) {
      let matched: ExtractedPdf | undefined;
      if (xml.accessKeyHint) {
        matched = pdfEntries.find((p) => !p.used && p.accessKeyHint === xml.accessKeyHint);
      }
      if (!matched) {
        matched = pdfEntries.find((p) => !p.used && p.stem === xml.stem);
      }
      if (!matched && xml.nfNumberHint && xml.nfNumberHint.length >= 3) {
        const nfRegex = new RegExp(`(^|[^0-9])0*${xml.nfNumberHint}([^0-9]|$)`);
        const candidates = pdfEntries.filter((p) => !p.used && nfRegex.test(p.fileName));
        if (candidates.length === 1) matched = candidates[0];
      }
      if (matched) {
        matched.used = true;
        xml.matchedPdfName = matched.fileName;
        xml.matchedPdfBase64 = matched.base64;
      }
    }

    // Query equipments for smart auto-matching & autocomplete
    const db = getDb();
    const eqRows = db
      .prepare(`
        SELECT
          e.rg, e.cdd, e.logomarca, e.modelo, e.etiqueta, e.status, e.condicao, e.is_active, e.tag_type, e.legenda,
          (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
          (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num
        FROM equipments e
        WHERE e.is_active = 1
           OR EXISTS (SELECT 1 FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO')
        ORDER BY e.is_active DESC, e.updated_at DESC
      `)
      .all() as Array<{
        rg: string;
        cdd: string;
        logomarca: string;
        modelo: string;
        etiqueta: string;
        status: string;
        condicao: string;
        is_active: number;
        tag_type: string;
        legenda: string;
        nf_retorno_status: string | null;
        nf_retorno_num: string | null;
      }>;

    // Build lookup map of RG & Etiqueta -> canonical RG (tokens >= 5 chars to avoid noise)
    const tokenToRg = new Map<string, string>();
    for (const eq of eqRows) {
      const rgClean = String(eq.rg || '').trim();
      const rgNorm = rgClean.toUpperCase();
      if (rgNorm.length >= 5) {
        tokenToRg.set(rgNorm, rgClean);
        const rgDigits = rgNorm.replace(/\D/g, '');
        if (rgDigits.length >= 6 && !tokenToRg.has(rgDigits)) {
          tokenToRg.set(rgDigits, rgClean);
        }
      }
      const etqClean = String(eq.etiqueta || '').trim().toUpperCase();
      if (etqClean.length >= 5 && !tokenToRg.has(etqClean)) {
        tokenToRg.set(etqClean, rgClean);
      }
    }

    // Extract searchable text regions from each XML (infCpl, xProd, infAdProd, cProd, filename)
    const extractSearchableText = (xmlText: string, fileName: string): string => {
      const parts: string[] = [fileName];
      const tagPatterns = [/<infCpl>([\s\S]*?)<\/infCpl>/gi, /<xProd>([\s\S]*?)<\/xProd>/gi, /<infAdProd>([\s\S]*?)<\/infAdProd>/gi, /<cProd>([\s\S]*?)<\/cProd>/gi];
      for (const re of tagPatterns) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(xmlText)) !== null) {
          parts.push(m[1]);
        }
      }
      return parts.join(' ').toUpperCase();
    };

    for (const xml of xmlEntries) {
      const haystack = extractSearchableText(xml.xmlText, xml.fileName);
      // Tokenize alphanumeric chunks of length >= 5
      const tokens = haystack.match(/[A-Z0-9]{5,24}/g) || [];
      const foundSet = new Set<string>();
      for (const tok of tokens) {
        if (tok.length === 44) continue; // ignore 44-digit NF-e key
        const direct = tokenToRg.get(tok);
        if (direct) {
          foundSet.add(direct);
          continue;
        }
        // Also try stripping leading zeros or prefix like RG123456
        const strippedPrefix = tok.replace(/^RG/, '');
        if (strippedPrefix.length >= 5 && tokenToRg.has(strippedPrefix)) {
          foundSet.add(tokenToRg.get(strippedPrefix)!);
        }
      }
      xml.autoMatchedRgs = Array.from(foundSet);
    }

    const extractStandalonePdfHints = (fileName: string, accessKeyHint: string) => {
      let nfHint = '';
      if (accessKeyHint.length === 44) {
        nfHint = accessKeyHint.slice(25, 34).replace(/^0+/, '') || '0';
      } else {
        const nfNamed = fileName.match(/(?:nf[e]?|danfe|nota)[\s._#-]*0*(\d{3,9})/i)?.[1];
        if (nfNamed) {
          nfHint = nfNamed;
        }
      }
      const haystack = fileName.toUpperCase();
      const tokens = haystack.match(/[A-Z0-9]{5,24}/g) || [];
      const foundSet = new Set<string>();
      for (const tok of tokens) {
        if (tok.length === 44) continue;
        const direct = tokenToRg.get(tok);
        if (direct) {
          foundSet.add(direct);
          continue;
        }
        const strippedPrefix = tok.replace(/^RG/, '');
        if (strippedPrefix.length >= 5 && tokenToRg.has(strippedPrefix)) {
          foundSet.add(tokenToRg.get(strippedPrefix)!);
        }
      }
      return { nfNumberHint: nfHint, autoMatchedRgs: Array.from(foundSet) };
    };

    // Query existing NF Retorno fiscal records to flag already-linked XML/PDF files
    type AlreadyLinkedHit = {
      rg: string;
      nfNumber: string;
      accessKey: string;
      sentDate: string;
      status: string;
      hasXml: boolean;
      hasPdf: boolean;
      matchReason: 'CHAVE' | 'NF' | 'ARQUIVO';
    };

    const existingRetornoRows = db
      .prepare(`
        SELECT
          fr.equipment_rg,
          fr.nf_number,
          fr.access_key,
          COALESCE(NULLIF(fr.sent_date, ''), fr.issue_date, '') as sent_date,
          fr.status,
          fr.xml_attachment_id,
          fr.pdf_attachment_id,
          ax.original_name as xml_original_name,
          ap.original_name as pdf_original_name
        FROM fiscal_records fr
        LEFT JOIN attachments ax ON ax.id = fr.xml_attachment_id
        LEFT JOIN attachments ap ON ap.id = fr.pdf_attachment_id
        WHERE fr.nf_type = 'RETORNO'
        ORDER BY fr.id DESC
      `)
      .all() as Array<{
        equipment_rg: string;
        nf_number: string;
        access_key: string;
        sent_date: string;
        status: string;
        xml_attachment_id: number | null;
        pdf_attachment_id: number | null;
        xml_original_name: string | null;
        pdf_original_name: string | null;
      }>;

    const latestRetornoByRg = new Map<string, (typeof existingRetornoRows)[number]>();
    for (const r of existingRetornoRows) {
      const rgKey = String(r.equipment_rg || '').trim().toUpperCase();
      if (rgKey && !latestRetornoByRg.has(rgKey)) {
        latestRetornoByRg.set(rgKey, r);
      }
    }

    const linkedByKey = new Map<string, AlreadyLinkedHit[]>();
    const linkedByNf = new Map<string, AlreadyLinkedHit[]>();
    const linkedByFile = new Map<string, AlreadyLinkedHit[]>();

    const pushHit = (map: Map<string, AlreadyLinkedHit[]>, k: string, hit: AlreadyLinkedHit) => {
      if (!k) return;
      const list = map.get(k) || [];
      if (!list.some((x) => x.rg.toUpperCase() === hit.rg.toUpperCase())) {
        list.push(hit);
        map.set(k, list);
      }
    };

    for (const r of latestRetornoByRg.values()) {
      const baseHit = {
        rg: String(r.equipment_rg || '').trim(),
        nfNumber: String(r.nf_number || '').trim(),
        accessKey: String(r.access_key || '').replace(/\D/g, ''),
        sentDate: String(r.sent_date || '').slice(0, 10),
        status: String(r.status || ''),
        hasXml: r.xml_attachment_id !== null && r.xml_attachment_id !== undefined,
        hasPdf: r.pdf_attachment_id !== null && r.pdf_attachment_id !== undefined,
      };
      if (baseHit.accessKey.length === 44) {
        pushHit(linkedByKey, baseHit.accessKey, { ...baseHit, matchReason: 'CHAVE' });
      }
      const nfDigits = baseHit.nfNumber.replace(/\D/g, '').replace(/^0+/, '');
      if (nfDigits.length >= 3) {
        pushHit(linkedByNf, nfDigits, { ...baseHit, matchReason: 'NF' });
      }
      for (const fn of [r.xml_original_name, r.pdf_original_name]) {
        const cleanFn = String(fn || '').trim().toLowerCase();
        if (cleanFn) {
          pushHit(linkedByFile, cleanFn, { ...baseHit, matchReason: 'ARQUIVO' });
        }
      }
    }

    const findAlreadyLinked = (
      accessKeyHint: string,
      nfNumberHint: string,
      fileNames: Array<string | null | undefined>
    ): AlreadyLinkedHit[] => {
      const result: AlreadyLinkedHit[] = [];
      const seenRg = new Set<string>();
      const addAll = (hits?: AlreadyLinkedHit[]) => {
        if (!hits) return;
        for (const h of hits) {
          const rk = h.rg.toUpperCase();
          if (!seenRg.has(rk)) {
            seenRg.add(rk);
            result.push(h);
          }
        }
      };
      const cleanKey = (accessKeyHint || '').replace(/\D/g, '');
      if (cleanKey.length === 44) {
        addAll(linkedByKey.get(cleanKey));
      }
      if (result.length === 0) {
        for (const fn of fileNames) {
          const cleanFn = String(fn || '').trim().toLowerCase();
          if (cleanFn) addAll(linkedByFile.get(cleanFn));
        }
      }
      if (result.length === 0) {
        const cleanNf = (nfNumberHint || '').replace(/\D/g, '').replace(/^0+/, '');
        if (cleanNf.length >= 3) {
          addAll(linkedByNf.get(cleanNf));
        }
      }
      return result;
    };

    const standalonePdfs = pdfEntries
      .filter((p) => !p.used)
      .map((p, idx) => {
        const hints = extractStandalonePdfHints(p.fileName, p.accessKeyHint);
        const alreadyLinked = findAlreadyLinked(p.accessKeyHint, hints.nfNumberHint, [p.fileName]);
        return {
          id: `pdf_${idx + 1}_${Date.now()}`,
          fileName: p.fileName,
          pdfBase64: p.base64,
          accessKeyHint: p.accessKeyHint,
          nfNumberHint: hints.nfNumberHint,
          autoMatchedRgs: hints.autoMatchedRgs,
          alreadyLinked,
        };
      });

    res.json({
      xmlFiles: xmlEntries.map((x) => ({
        id: x.id,
        fileName: x.fileName,
        xmlText: x.xmlText,
        matchedPdfName: x.matchedPdfName,
        matchedPdfBase64: x.matchedPdfBase64,
        autoMatchedRgs: x.autoMatchedRgs,
        alreadyLinked: findAlreadyLinked(x.accessKeyHint, x.nfNumberHint, [x.fileName, x.matchedPdfName]),
      })),
      standalonePdfFiles: standalonePdfs,
      unmatchedPdfCount: standalonePdfs.length,
      stockEquipments: eqRows,
    });
  }
);

app.post(
  '/api/fiscal/commit-xml-batch',
  authenticateMiddleware,
  requirePermission('manage_fiscal'),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      nf_type?: string;
      items?: Array<{
        rgs?: unknown;
        nf_type?: string;
        nf_number?: string;
        access_key?: string;
        issue_date?: string;
        sent_date?: string;
        status?: string;
        notes?: string;
        xml_filename?: string;
        xml_text?: string;
        pdf_filename?: string | null;
        pdf_base64?: string | null;
      }>;
    };

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Nenhum XML vinculado foi enviado.' });
      return;
    }
    if (rawItems.length > 150) {
      res.status(400).json({ error: 'Limite máximo de 150 XMLs por envio em lote.' });
      return;
    }

    const ALLOWED_STATUSES = new Set([
      'Enviada MTF',
      'Documento anexado',
      'Emitida',
      'Conferida',
      'Recolhido',
      'Pendente',
    ]);

    const paths = ensureTecDirectories();
    const docsBaseDir = path.resolve(paths.documentos);
    const db = getDb();
    const now = new Date().toISOString();
    const todayIso = now.slice(0, 10);
    const stamp = Date.now();

    let linkedCount = 0;
    let xmlProcessed = 0;
    const missingRgs = new Set<string>();

    try {
      const tx = db.transaction(() => {
        const checkEquip = db.prepare('SELECT rg FROM equipments WHERE UPPER(rg) = UPPER(?)');
        const findLatest = db.prepare(
          'SELECT id, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes, notes, pdf_attachment_id, xml_attachment_id FROM fiscal_records WHERE equipment_rg = ? AND nf_type = ? ORDER BY id DESC LIMIT 1'
        );
        const insertAtt = db.prepare(`
          INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const updateFiscal = db.prepare(`
          UPDATE fiscal_records
          SET nf_number = ?, access_key = ?, issue_date = ?, sent_date = ?, collected_date = ?, status = ?, notes = ?,
              pdf_attachment_id = ?, xml_attachment_id = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `);
        const insertFiscal = db.prepare(`
          INSERT INTO fiscal_records (
            equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date, collected_date, collected_by, collected_notes,
            status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertLog = db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
          VALUES (?, 'FISCAL_XML_LOTE', ?, ?, ?, ?, ?)
        `);

        rawItems.forEach((item, idx) => {
          const rgs = Array.isArray(item.rgs)
            ? Array.from(new Set(item.rgs.map((r) => String(r || '').trim()).filter(Boolean)))
            : [];
          if (rgs.length === 0) return;

          const rawItemType = String(item.nf_type || body.nf_type || 'RETORNO').trim().toUpperCase();
          const itemNfType: 'RETORNO' | 'ARMAZENAGEM' =
            rawItemType === 'ARMAZENAGEM' || rawItemType === 'REMESSA' ? 'ARMAZENAGEM' : 'RETORNO';
          const xmlCategory = itemNfType === 'ARMAZENAGEM' ? 'NF_ARMAZENAGEM_XML' : 'NF_RETORNO_XML';
          const pdfCategory = itemNfType === 'ARMAZENAGEM' ? 'NF_ARMAZENAGEM_PDF' : 'NF_RETORNO_PDF';

          const xmlText = String(item.xml_text || '');
          const hasXml = xmlText.trim().length > 0;
          let xmlBuffer: Buffer | null = null;
          let safeXmlOriginal = '';
          if (hasXml) {
            xmlBuffer = Buffer.from(xmlText, 'utf8');
            if (xmlBuffer.length > 5 * 1024 * 1024) {
              throw new Error(`XML #${idx + 1} excede o limite de 5 MB.`);
            }
            const rawXmlName = path.basename(String(item.xml_filename || `NF_${idx + 1}.xml`).replace(/\\/g, '/'));
            safeXmlOriginal = rawXmlName.toLowerCase().endsWith('.xml') ? rawXmlName : `${rawXmlName}.xml`;
            inspectAndValidateUpload(xmlBuffer, safeXmlOriginal, 'application/xml', new Set(['xml']));
          }

          let pdfBuffer: Buffer | null = null;
          let safePdfOriginal = '';
          if (item.pdf_base64 && typeof item.pdf_base64 === 'string' && item.pdf_base64.trim()) {
            pdfBuffer = Buffer.from(item.pdf_base64, 'base64');
            if (pdfBuffer.length > 15 * 1024 * 1024) {
              throw new Error(`PDF do item #${idx + 1} excede o limite de 15 MB.`);
            }
            const rawPdfName = path.basename(String(item.pdf_filename || `DANFE_${idx + 1}.pdf`).replace(/\\/g, '/'));
            safePdfOriginal = rawPdfName.toLowerCase().endsWith('.pdf') ? rawPdfName : `${rawPdfName}.pdf`;
            inspectAndValidateUpload(pdfBuffer, safePdfOriginal, 'application/pdf', new Set(['pdf']));
          }

          if (!xmlBuffer && (!pdfBuffer || pdfBuffer.length === 0)) return;

          const nfNumber = String(item.nf_number || '').trim();
          const accessKey = String(item.access_key || '').replace(/\D/g, '').slice(0, 44);
          const issueDate = String(item.issue_date || '').trim();
          const defaultStatus = 'Documento anexado';
          const rawStatus = String(item.status || defaultStatus).trim();
          const finalStatus = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : defaultStatus;
          const sentDate =
            String(item.sent_date || '').trim() ||
            (finalStatus === 'Enviada MTF' ? todayIso : '');
          const notes = String(item.notes || '').trim();

          let itemLinkedAny = false;

          for (const rawRg of rgs) {
            const existsRow = checkEquip.get(rawRg) as { rg: string } | undefined;
            if (!existsRow) {
              missingRgs.add(rawRg);
              continue;
            }
            const rg = existsRow.rg;

            const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
            const rgFolder = path.resolve(docsBaseDir, safeRg);
            if (!rgFolder.startsWith(docsBaseDir + path.sep)) {
              throw new Error('Caminho de pasta inválido para o RG informado.');
            }
            fs.mkdirSync(rgFolder, { recursive: true });

            // Save XML file if present
            let xmlId: number | null = null;
            if (xmlBuffer && xmlBuffer.length > 0) {
              const xmlStoredName = `${stamp}_${idx}_${safeXmlOriginal.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
              const xmlAbsTarget = path.resolve(rgFolder, xmlStoredName);
              if (!xmlAbsTarget.startsWith(rgFolder + path.sep)) {
                throw new Error('Nome de arquivo XML inválido.');
              }
              fs.writeFileSync(xmlAbsTarget, xmlBuffer);
              const xmlRelPath = `documentos/${safeRg}/${xmlStoredName}`;
              const xmlInfo = insertAtt.run(
                rg,
                xmlCategory,
                safeXmlOriginal,
                xmlStoredName,
                xmlRelPath,
                'application/xml',
                xmlBuffer.length,
                req.user!.full_name,
                now
              );
              xmlId = Number(xmlInfo.lastInsertRowid);
            }

            // Save PDF file if present
            let pdfId: number | null = null;
            if (pdfBuffer && pdfBuffer.length > 0) {
              const pdfStoredName = `${stamp}_${idx}_${safePdfOriginal.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
              const pdfAbsTarget = path.resolve(rgFolder, pdfStoredName);
              if (!pdfAbsTarget.startsWith(rgFolder + path.sep)) {
                throw new Error('Nome de arquivo PDF inválido.');
              }
              fs.writeFileSync(pdfAbsTarget, pdfBuffer);
              const pdfRelPath = `documentos/${safeRg}/${pdfStoredName}`;
              const pdfInfo = insertAtt.run(
                rg,
                pdfCategory,
                safePdfOriginal,
                pdfStoredName,
                pdfRelPath,
                'application/pdf',
                pdfBuffer.length,
                req.user!.full_name,
                now
              );
              pdfId = Number(pdfInfo.lastInsertRowid);
            }

            const existing = findLatest.get(rg, itemNfType) as
              | {
                  id: number;
                  nf_number?: string;
                  access_key?: string;
                  issue_date?: string;
                  sent_date?: string;
                  collected_date?: string;
                  notes?: string;
                  pdf_attachment_id?: number | null;
                  xml_attachment_id?: number | null;
                }
              | undefined;

            const finalIssue = issueDate || String(existing?.issue_date || '').trim() || sentDate;
            const finalSent =
              itemNfType === 'ARMAZENAGEM'
                ? ''
                : sentDate || String(existing?.sent_date || '').trim();
            const finalCollected =
              itemNfType === 'RETORNO' && finalStatus === 'Recolhido'
                ? String(existing?.collected_date || '').trim() || sentDate || todayIso
                : '';
            const finalPdfId = pdfId ?? existing?.pdf_attachment_id ?? null;
            const finalXmlId = xmlId ?? existing?.xml_attachment_id ?? null;

            if (existing) {
              updateFiscal.run(
                nfNumber || String(existing.nf_number || ''),
                accessKey || String(existing.access_key || ''),
                finalIssue,
                finalSent,
                finalCollected,
                finalStatus,
                notes || String(existing.notes || ''),
                finalPdfId,
                finalXmlId,
                req.user!.full_name,
                now,
                existing.id
              );
            } else {
              insertFiscal.run(
                rg,
                itemNfType,
                nfNumber,
                accessKey,
                finalIssue,
                finalSent,
                finalCollected,
                finalStatus,
                notes,
                finalPdfId,
                finalXmlId,
                req.user!.full_name,
                now,
                now
              );
            }

            const docKindLabel = xmlId && pdfId ? 'XML + PDF' : xmlId ? 'XML' : 'PDF';
            const nfTitle = itemNfType === 'ARMAZENAGEM' ? 'NF Remessa/Armazenagem' : 'NF Retorno';
            insertLog.run(
              rg,
              `${nfTitle} #${nfNumber || 'S/N'} (${finalStatus}) vinculada via ${docKindLabel} em lote${finalSent ? ` · Envio MTF: ${finalSent}` : ''}`,
              JSON.stringify({
                nf_type: itemNfType,
                nf_number: nfNumber,
                access_key: accessKey,
                sent_date: finalSent,
                status: finalStatus,
                xml_filename: safeXmlOriginal || null,
                pdf_filename: safePdfOriginal || null,
                has_xml: Boolean(xmlId),
                has_pdf: Boolean(pdfId),
              }),
              req.user!.id,
              req.user!.full_name,
              now
            );

            linkedCount += 1;
            itemLinkedAny = true;
          }

          if (itemLinkedAny) xmlProcessed += 1;
        });

        if (linkedCount > 0) {
          recordAuditLog(db, {
            module: 'ESTOQUE',
            action: 'NF_XML_LOTE',
            summary: `Importação XML em lote: ${xmlProcessed} nota(s) vinculada(s) em ${linkedCount} equipamento(s)`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
      });

      tx();
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao gravar vínculos dos XMLs.',
      });
      return;
    }

    if (linkedCount === 0) {
      res.status(400).json({
        error:
          missingRgs.size > 0
            ? `Nenhum equipamento encontrado no estoque para os RGs informados: ${Array.from(missingRgs).slice(0, 10).join(', ')}.`
            : 'Nenhum XML com RG vinculado foi processado.',
      });
      return;
    }

    broadcastSync('fiscal', 'xml_batch_commit', String(xmlProcessed), req.user!.full_name);
    broadcastSync('equipments', 'xml_batch_commit', String(linkedCount), req.user!.full_name);
    res.status(201).json({
      ok: true,
      xmlCount: xmlProcessed,
      linkedCount,
      missingRgs: Array.from(missingRgs),
    });
  }
);

// =========================================================================
// ROMANEIOS DE COLETA / RECOLHIMENTO DE NF DE RETORNO (MOTORISTA / PLACAS)
// =========================================================================
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatPlateNormalized(raw: unknown): string {
  const clean = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 7);
  if (clean.length === 7 && /^[A-Z]{3}\d{4}$/.test(clean)) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean;
}

function formatCpfNormalized(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  return String(raw || '').trim().slice(0, 20);
}

function generateManifestCode(db: ReturnType<typeof getDb>, collectionDate: string): string {
  const compact = collectionDate.replace(/-/g, '');
  const prefix = `COL-${compact}-`;
  const existing = db
    .prepare('SELECT manifest_code FROM nf_return_collections WHERE manifest_code LIKE ? ORDER BY id DESC')
    .all(`${prefix}%`) as Array<{ manifest_code: string }>;
  let maxSeq = 0;
  for (const row of existing) {
    const suffix = row.manifest_code.slice(prefix.length);
    const n = Number.parseInt(suffix, 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

function hydrateReturnCollections(
  db: ReturnType<typeof getDb>,
  manifests: Array<Record<string, unknown>>
) {
  if (manifests.length === 0) return [];
  const ids = manifests.map((m) => Number(m.id));
  const placeholders = ids.map(() => '?').join(',');
  const allItems = db
    .prepare(
      `SELECT * FROM nf_return_collection_items WHERE collection_id IN (${placeholders}) ORDER BY id ASC`
    )
    .all(...ids) as Array<Record<string, unknown>>;
  const byCollection = new Map<number, Array<Record<string, unknown>>>();
  for (const item of allItems) {
    const cid = Number(item.collection_id);
    const list = byCollection.get(cid) || [];
    list.push(item);
    byCollection.set(cid, list);
  }
  return manifests.map((m) => {
    const list = byCollection.get(Number(m.id)) || [];
    return {
      ...m,
      item_count: list.length,
      items: list,
    };
  });
}

app.get(
  '/api/fiscal/return-collections',
  authenticateMiddleware,
  requireAnyPermission(['view_nf_retorno', 'manage_fiscal', 'manage_scrap', 'report_nf_retorno']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const dateExact = String(req.query.date || '').trim();
    const dateFrom = String(req.query.date_from || '').trim();
    const dateTo = String(req.query.date_to || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (dateExact && ISO_DATE_RE.test(dateExact)) {
      where.push('c.collection_date = ?');
      params.push(dateExact);
    } else {
      if (dateFrom && ISO_DATE_RE.test(dateFrom)) {
        where.push('c.collection_date >= ?');
        params.push(dateFrom);
      }
      if (dateTo && ISO_DATE_RE.test(dateTo)) {
        where.push('c.collection_date <= ?');
        params.push(dateTo);
      }
    }

    if (q) {
      const like = `%${q}%`;
      where.push(`(
        LOWER(c.manifest_code) LIKE ? OR
        LOWER(c.driver_name) LIKE ? OR
        LOWER(c.driver_cpf) LIKE ? OR
        LOWER(c.truck_plate) LIKE ? OR
        LOWER(c.trailer_plate) LIKE ? OR
        LOWER(c.carrier_name) LIKE ? OR
        LOWER(c.checker_name) LIKE ? OR
        LOWER(c.notes) LIKE ? OR
        EXISTS (
          SELECT 1 FROM nf_return_collection_items i
          WHERE i.collection_id = c.id AND (
            LOWER(i.equipment_rg) LIKE ? OR
            LOWER(i.etiqueta) LIKE ? OR
            LOWER(i.modelo) LIKE ? OR
            LOWER(i.logomarca) LIKE ? OR
            LOWER(i.nf_retorno_num) LIKE ?
          )
        )
      )`);
      params.push(like, like, like, like, like, like, like, like, like, like, like, like, like);
    }

    const manifests = db
      .prepare(
        `SELECT c.* FROM nf_return_collections c
         WHERE ${where.join(' AND ')}
         ORDER BY c.collection_date DESC, c.id DESC
         LIMIT 500`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const recentDrivers = db
      .prepare(
        `SELECT
          driver_name,
          MAX(driver_cpf) as driver_cpf,
          MAX(driver_rg_doc) as driver_rg_doc,
          MAX(driver_phone) as driver_phone,
          MAX(truck_plate) as truck_plate,
          MAX(trailer_plate) as trailer_plate,
          MAX(carrier_name) as carrier_name,
          COUNT(*) as uses
         FROM nf_return_collections
         WHERE TRIM(driver_name) != ''
         GROUP BY LOWER(TRIM(driver_name))
         ORDER BY MAX(id) DESC
         LIMIT 30`
      )
      .all();

    res.json({
      items: hydrateReturnCollections(db, manifests),
      recentDrivers,
    });
  }
);

app.post(
  '/api/fiscal/return-collections',
  authenticateMiddleware,
  requireAnyPermission(['create_nf_retorno', 'manage_fiscal']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      collection_date?: string;
      driver_name?: string;
      driver_cpf?: string;
      driver_rg_doc?: string;
      driver_phone?: string;
      truck_plate?: string;
      trailer_plate?: string;
      carrier_name?: string;
      checker_name?: string;
      departure_time?: string;
      notes?: string;
      mark_equipments_collected?: boolean;
      items?: Array<{
        equipment_rg?: string;
        etiqueta?: string;
        modelo?: string;
        logomarca?: string;
        cdd?: string;
        nf_retorno_num?: string;
        nf_retorno_access_key?: string;
        item_notes?: string;
      }>;
    };

    const todayIso = getTodayIsoSp();
    const collectionDate = String(body.collection_date || todayIso).trim().slice(0, 10);
    if (!ISO_DATE_RE.test(collectionDate)) {
      res.status(400).json({ error: 'Data de recolhimento inválida (use AAAA-MM-DD).' });
      return;
    }

    const driverName = String(body.driver_name || '').trim().slice(0, 140);
    if (!driverName) {
      res.status(400).json({ error: 'Informe o nome do motorista responsável pela coleta.' });
      return;
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos 1 equipamento (RG) para gerar o romaneio de coleta.' });
      return;
    }
    if (rawItems.length > 500) {
      res.status(400).json({ error: 'Limite máximo de 500 equipamentos por romaneio.' });
      return;
    }

    const driverCpf = formatCpfNormalized(body.driver_cpf);
    const driverRgDoc = String(body.driver_rg_doc || '').trim().slice(0, 40);
    const driverPhone = String(body.driver_phone || '').trim().slice(0, 40);
    const truckPlate = formatPlateNormalized(body.truck_plate);
    const trailerPlate = formatPlateNormalized(body.trailer_plate);
    const carrierName = String(body.carrier_name || '').trim().slice(0, 120);
    const checkerName = String(body.checker_name || req.user!.full_name || '').trim().slice(0, 120);
    const departureTime = String(body.departure_time || '').trim().slice(0, 16);
    const notes = String(body.notes || '').trim().slice(0, 1200);
    const markCollected = body.mark_equipments_collected !== false;
    const platesCombined = [truckPlate, trailerPlate].filter(Boolean).join(' / ');

    const db = getDb();
    const now = new Date().toISOString();
    const actor = req.user!.full_name;

    // Deduplicate RGs preserving order
    const dedupMap = new Map<string, (typeof rawItems)[number]>();
    for (const item of rawItems) {
      const rg = String(item?.equipment_rg || '').trim().toUpperCase().slice(0, 60);
      if (!rg) continue;
      if (!dedupMap.has(rg)) {
        dedupMap.set(rg, item);
      }
    }
    if (dedupMap.size === 0) {
      res.status(400).json({ error: 'Nenhum RG válido informado para o romaneio.' });
      return;
    }

    let createdId = 0;
    let manifestCode = '';

    const tx = db.transaction(() => {
      manifestCode = generateManifestCode(db, collectionDate);
      const info = db
        .prepare(
          `INSERT INTO nf_return_collections (
            manifest_code, collection_date, driver_name, driver_cpf, driver_rg_doc, driver_phone,
            truck_plate, trailer_plate, carrier_name, checker_name, departure_time, notes,
            created_by, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          manifestCode,
          collectionDate,
          driverName,
          driverCpf,
          driverRgDoc,
          driverPhone,
          truckPlate,
          trailerPlate,
          carrierName,
          checkerName,
          departureTime,
          notes,
          actor,
          actor,
          now,
          now
        );
      createdId = Number(info.lastInsertRowid);

      const findEq = db.prepare(
        'SELECT rg, etiqueta, modelo, logomarca, cdd, status FROM equipments WHERE UPPER(rg) = ?'
      );
      const findLatestFiscal = db.prepare(
        "SELECT id, nf_number, access_key, issue_date, sent_date, notes FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1"
      );
      const insertItem = db.prepare(
        `INSERT INTO nf_return_collection_items (
          collection_id, equipment_rg, etiqueta, modelo, logomarca, cdd, status_snapshot,
          nf_retorno_num, nf_retorno_access_key, nf_retorno_sent_date, item_notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const updateFiscalCollected = db.prepare(
        `UPDATE fiscal_records
         SET status = 'Recolhido',
             nf_number = CASE WHEN ? != '' THEN ? ELSE nf_number END,
             access_key = CASE WHEN ? != '' THEN ? ELSE access_key END,
             collected_date = ?,
             collected_by = ?,
             collected_driver_cpf = ?,
             collected_truck_plate = ?,
             collection_id = ?,
             collected_notes = ?,
             updated_by = ?,
             updated_at = ?
         WHERE id = ?`
      );
      const insertFiscalCollected = db.prepare(
        `INSERT INTO fiscal_records (
          equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date,
          collected_date, collected_by, collected_notes, collected_driver_cpf, collected_truck_plate, collection_id,
          status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
        ) VALUES (?, 'RETORNO', ?, ?, '', '', ?, ?, ?, ?, ?, ?, 'Recolhido', ?, NULL, NULL, ?, ?, ?)`
      );
      const insertMoveLog = db.prepare(
        `INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
         VALUES (?, 'NF_RETORNO_COLETA', ?, ?, ?, ?, ?)`
      );

      for (const [rgUpper, raw] of dedupMap.entries()) {
        const eq = findEq.get(rgUpper) as
          | { rg: string; etiqueta: string; modelo: string; logomarca: string; cdd: string; status: string }
          | undefined;
        const canonicalRg = eq?.rg || rgUpper;
        const latestFiscal = eq
          ? (findLatestFiscal.get(canonicalRg) as
              | { id: number; nf_number: string; access_key: string; issue_date: string; sent_date: string; notes: string }
              | undefined)
          : undefined;

        const nfNum = String(raw.nf_retorno_num || latestFiscal?.nf_number || '').trim().slice(0, 60);
        const accessKey = String(raw.nf_retorno_access_key || latestFiscal?.access_key || '')
          .replace(/\D/g, '')
          .slice(0, 44);
        const sentDate = String(latestFiscal?.sent_date || latestFiscal?.issue_date || '').trim().slice(0, 10);
        const etiqueta = String(raw.etiqueta || eq?.etiqueta || '').trim().slice(0, 60);
        const modelo = String(raw.modelo || eq?.modelo || '').trim().slice(0, 120);
        const logomarca = String(raw.logomarca || eq?.logomarca || '').trim().slice(0, 100);
        const cdd = String(raw.cdd || eq?.cdd || '').trim().slice(0, 80);
        const statusSnap = String(eq?.status || '').trim().slice(0, 60);
        const itemNotes = String(raw.item_notes || '').trim().slice(0, 300);

        insertItem.run(
          createdId,
          canonicalRg,
          etiqueta,
          modelo,
          logomarca,
          cdd,
          statusSnap,
          nfNum,
          accessKey,
          sentDate,
          itemNotes,
          now
        );

        if (markCollected && eq) {
          const collectedSummaryNote = [
            `Romaneio ${manifestCode}`,
            driverCpf ? `CPF ${driverCpf}` : '',
            platesCombined ? `Placa ${platesCombined}` : '',
            notes || itemNotes,
          ]
            .filter(Boolean)
            .join(' · ');

          if (latestFiscal) {
            updateFiscalCollected.run(
              nfNum,
              nfNum,
              accessKey,
              accessKey,
              collectionDate,
              driverName,
              driverCpf,
              platesCombined,
              createdId,
              collectedSummaryNote,
              actor,
              now,
              latestFiscal.id
            );
          } else {
            insertFiscalCollected.run(
              canonicalRg,
              nfNum,
              accessKey,
              collectionDate,
              driverName,
              collectedSummaryNote,
              driverCpf,
              platesCombined,
              createdId,
              collectedSummaryNote,
              actor,
              now,
              now
            );
          }

          insertMoveLog.run(
            canonicalRg,
            `Recolhido em ${collectionDate} (${manifestCode}) · Motorista: ${driverName}${platesCombined ? ` · Placa: ${platesCombined}` : ''}`,
            JSON.stringify({
              manifest_code: manifestCode,
              collection_id: createdId,
              collection_date: collectionDate,
              driver_name: driverName,
              driver_cpf: driverCpf,
              truck_plate: truckPlate,
              trailer_plate: trailerPlate,
              nf_number: nfNum,
            }),
            req.user!.id,
            actor,
            now
          );
        }
      }
    });

    tx();

    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'NF_RETORNO_ROMANEIO',
      entityRg: manifestCode,
      summary: `Romaneio ${manifestCode} registrado em ${collectionDate} com ${dedupMap.size} equipamento(s) · Motorista ${driverName}${platesCombined ? ` (${platesCombined})` : ''}`,
      details: {
        collection_id: createdId,
        manifest_code: manifestCode,
        collection_date: collectionDate,
        driver_name: driverName,
        driver_cpf: driverCpf,
        truck_plate: truckPlate,
        trailer_plate: trailerPlate,
        item_count: dedupMap.size,
      },
      userId: req.user!.id,
      userName: actor,
    });

    broadcastSync('fiscal', 'return_collection_create', manifestCode, actor);
    broadcastSync('equipments', 'return_collection_create', manifestCode, actor);

    const createdRow = db
      .prepare('SELECT * FROM nf_return_collections WHERE id = ?')
      .get(createdId) as Record<string, unknown>;
    const hydrated = hydrateReturnCollections(db, [createdRow])[0];
    res.status(201).json(hydrated);
  }
);

app.put(
  '/api/fiscal/return-collections/:id',
  authenticateMiddleware,
  requireAnyPermission(['manage_fiscal', 'manage_scrap']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de romaneio inválido.' });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT * FROM nf_return_collections WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Romaneio de coleta não encontrado.' });
      return;
    }

    const body = (req.body || {}) as {
      collection_date?: string;
      driver_name?: string;
      driver_cpf?: string;
      driver_rg_doc?: string;
      driver_phone?: string;
      truck_plate?: string;
      trailer_plate?: string;
      carrier_name?: string;
      checker_name?: string;
      departure_time?: string;
      notes?: string;
      mark_equipments_collected?: boolean;
      items?: Array<{
        equipment_rg?: string;
        etiqueta?: string;
        modelo?: string;
        logomarca?: string;
        cdd?: string;
        nf_retorno_num?: string;
        nf_retorno_access_key?: string;
        item_notes?: string;
      }>;
    };

    const collectionDate = String(body.collection_date ?? existing.collection_date ?? '').trim().slice(0, 10);
    if (!ISO_DATE_RE.test(collectionDate)) {
      res.status(400).json({ error: 'Data de recolhimento inválida (use AAAA-MM-DD).' });
      return;
    }
    const driverName = String(body.driver_name ?? existing.driver_name ?? '').trim().slice(0, 140);
    if (!driverName) {
      res.status(400).json({ error: 'Informe o nome do motorista.' });
      return;
    }

    const driverCpf = formatCpfNormalized(body.driver_cpf ?? existing.driver_cpf);
    const driverRgDoc = String(body.driver_rg_doc ?? existing.driver_rg_doc ?? '').trim().slice(0, 40);
    const driverPhone = String(body.driver_phone ?? existing.driver_phone ?? '').trim().slice(0, 40);
    const truckPlate = formatPlateNormalized(body.truck_plate ?? existing.truck_plate);
    const trailerPlate = formatPlateNormalized(body.trailer_plate ?? existing.trailer_plate);
    const carrierName = String(body.carrier_name ?? existing.carrier_name ?? '').trim().slice(0, 120);
    const checkerName = String(body.checker_name ?? existing.checker_name ?? '').trim().slice(0, 120);
    const departureTime = String(body.departure_time ?? existing.departure_time ?? '').trim().slice(0, 16);
    const notes = String(body.notes ?? existing.notes ?? '').trim().slice(0, 1200);
    const platesCombined = [truckPlate, trailerPlate].filter(Boolean).join(' / ');
    const markCollected = body.mark_equipments_collected !== false;
    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    const manifestCode = String(existing.manifest_code);

    const hasItemsPayload = Array.isArray(body.items);
    if (hasItemsPayload && (body.items!.length === 0 || body.items!.length > 500)) {
      res.status(400).json({ error: 'Informe entre 1 e 500 equipamentos no romaneio.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE nf_return_collections
         SET collection_date = ?, driver_name = ?, driver_cpf = ?, driver_rg_doc = ?, driver_phone = ?,
             truck_plate = ?, trailer_plate = ?, carrier_name = ?, checker_name = ?, departure_time = ?,
             notes = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        collectionDate,
        driverName,
        driverCpf,
        driverRgDoc,
        driverPhone,
        truckPlate,
        trailerPlate,
        carrierName,
        checkerName,
        departureTime,
        notes,
        actor,
        now,
        id
      );

      if (hasItemsPayload) {
        const dedupMap = new Map<string, NonNullable<typeof body.items>[number]>();
        for (const item of body.items!) {
          const rg = String(item?.equipment_rg || '').trim().toUpperCase().slice(0, 60);
          if (!rg) continue;
          if (!dedupMap.has(rg)) dedupMap.set(rg, item);
        }

        db.prepare('DELETE FROM nf_return_collection_items WHERE collection_id = ?').run(id);
        db.prepare('UPDATE fiscal_records SET collection_id = NULL WHERE collection_id = ?').run(id);

        const findEq = db.prepare(
          'SELECT rg, etiqueta, modelo, logomarca, cdd, status FROM equipments WHERE UPPER(rg) = ?'
        );
        const findLatestFiscal = db.prepare(
          "SELECT id, nf_number, access_key, issue_date, sent_date FROM fiscal_records WHERE equipment_rg = ? AND nf_type = 'RETORNO' ORDER BY id DESC LIMIT 1"
        );
        const insertItem = db.prepare(
          `INSERT INTO nf_return_collection_items (
            collection_id, equipment_rg, etiqueta, modelo, logomarca, cdd, status_snapshot,
            nf_retorno_num, nf_retorno_access_key, nf_retorno_sent_date, item_notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const updateFiscalCollected = db.prepare(
          `UPDATE fiscal_records
           SET status = 'Recolhido',
               nf_number = CASE WHEN ? != '' THEN ? ELSE nf_number END,
               access_key = CASE WHEN ? != '' THEN ? ELSE access_key END,
               collected_date = ?,
               collected_by = ?,
               collected_driver_cpf = ?,
               collected_truck_plate = ?,
               collection_id = ?,
               collected_notes = ?,
               updated_by = ?,
               updated_at = ?
           WHERE id = ?`
        );
        const insertFiscalCollected = db.prepare(
          `INSERT INTO fiscal_records (
            equipment_rg, nf_type, nf_number, access_key, issue_date, sent_date,
            collected_date, collected_by, collected_notes, collected_driver_cpf, collected_truck_plate, collection_id,
            status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
          ) VALUES (?, 'RETORNO', ?, ?, '', '', ?, ?, ?, ?, ?, ?, 'Recolhido', ?, NULL, NULL, ?, ?, ?)`
        );

        for (const [rgUpper, raw] of dedupMap.entries()) {
          const eq = findEq.get(rgUpper) as
            | { rg: string; etiqueta: string; modelo: string; logomarca: string; cdd: string; status: string }
            | undefined;
          const canonicalRg = eq?.rg || rgUpper;
          const latestFiscal = eq
            ? (findLatestFiscal.get(canonicalRg) as
                | { id: number; nf_number: string; access_key: string; issue_date: string; sent_date: string }
                | undefined)
            : undefined;

          const nfNum = String(raw.nf_retorno_num || latestFiscal?.nf_number || '').trim().slice(0, 60);
          const accessKey = String(raw.nf_retorno_access_key || latestFiscal?.access_key || '')
            .replace(/\D/g, '')
            .slice(0, 44);
          const sentDate = String(latestFiscal?.sent_date || latestFiscal?.issue_date || '').trim().slice(0, 10);
          const etiqueta = String(raw.etiqueta || eq?.etiqueta || '').trim().slice(0, 60);
          const modelo = String(raw.modelo || eq?.modelo || '').trim().slice(0, 120);
          const logomarca = String(raw.logomarca || eq?.logomarca || '').trim().slice(0, 100);
          const cdd = String(raw.cdd || eq?.cdd || '').trim().slice(0, 80);
          const statusSnap = String(eq?.status || '').trim().slice(0, 60);
          const itemNotes = String(raw.item_notes || '').trim().slice(0, 300);

          insertItem.run(
            id,
            canonicalRg,
            etiqueta,
            modelo,
            logomarca,
            cdd,
            statusSnap,
            nfNum,
            accessKey,
            sentDate,
            itemNotes,
            now
          );

          if (markCollected && eq) {
            const collectedSummaryNote = [
              `Romaneio ${manifestCode}`,
              driverCpf ? `CPF ${driverCpf}` : '',
              platesCombined ? `Placa ${platesCombined}` : '',
              notes || itemNotes,
            ]
              .filter(Boolean)
              .join(' · ');

            if (latestFiscal) {
              updateFiscalCollected.run(
                nfNum,
                nfNum,
                accessKey,
                accessKey,
                collectionDate,
                driverName,
                driverCpf,
                platesCombined,
                id,
                collectedSummaryNote,
                actor,
                now,
                latestFiscal.id
              );
            } else {
              insertFiscalCollected.run(
                canonicalRg,
                nfNum,
                accessKey,
                collectionDate,
                driverName,
                collectedSummaryNote,
                driverCpf,
                platesCombined,
                id,
                collectedSummaryNote,
                actor,
                now,
                now
              );
            }
          }
        }
      } else if (markCollected) {
        db.prepare(
          `UPDATE fiscal_records
           SET collected_date = ?, collected_by = ?, collected_driver_cpf = ?, collected_truck_plate = ?, updated_by = ?, updated_at = ?
           WHERE collection_id = ?`
        ).run(collectionDate, driverName, driverCpf, platesCombined, actor, now, id);
      }
    });

    tx();

    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'NF_RETORNO_ROMANEIO_EDIT',
      entityRg: manifestCode,
      summary: `Romaneio ${manifestCode} atualizado · Motorista ${driverName} (${collectionDate})`,
      userId: req.user!.id,
      userName: actor,
    });

    broadcastSync('fiscal', 'return_collection_update', manifestCode, actor);
    broadcastSync('equipments', 'return_collection_update', manifestCode, actor);

    const updatedRow = db
      .prepare('SELECT * FROM nf_return_collections WHERE id = ?')
      .get(id) as Record<string, unknown>;
    res.json(hydrateReturnCollections(db, [updatedRow])[0]);
  }
);

app.delete(
  '/api/fiscal/return-collections/:id',
  authenticateMiddleware,
  requirePermission('delete_nf_retorno'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de romaneio inválido.' });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT id, manifest_code, driver_name, collection_date FROM nf_return_collections WHERE id = ?')
      .get(id) as { id: number; manifest_code: string; driver_name: string; collection_date: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Romaneio de coleta não encontrado.' });
      return;
    }

    const revertCollected = String(req.query.revert_collected || '') === '1';
    const now = new Date().toISOString();
    const actor = req.user!.full_name;

    const tx = db.transaction(() => {
      if (revertCollected) {
        db.prepare(
          `UPDATE fiscal_records
           SET status = CASE WHEN TRIM(COALESCE(nf_number, '')) != '' THEN 'Enviada MTF' ELSE 'Pendente' END,
               collected_date = '',
               collected_by = '',
               collected_driver_cpf = '',
               collected_truck_plate = '',
               collection_id = NULL,
               updated_by = ?,
               updated_at = ?
           WHERE collection_id = ?`
        ).run(actor, now, id);
      } else {
        db.prepare('UPDATE fiscal_records SET collection_id = NULL WHERE collection_id = ?').run(id);
      }
      db.prepare('DELETE FROM nf_return_collection_items WHERE collection_id = ?').run(id);
      db.prepare('DELETE FROM nf_return_collections WHERE id = ?').run(id);
    });
    tx();

    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'NF_RETORNO_ROMANEIO_DELETE',
      entityRg: existing.manifest_code,
      summary: `Romaneio ${existing.manifest_code} excluído (${existing.driver_name} · ${existing.collection_date})`,
      userId: req.user!.id,
      userName: actor,
    });

    broadcastSync('fiscal', 'return_collection_delete', existing.manifest_code, actor);
    broadcastSync('equipments', 'return_collection_delete', existing.manifest_code, actor);
    res.json({ ok: true });
  }
);

app.put('/api/fiscal/:id', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM fiscal_records WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Registro fiscal não encontrado.' });
    return;
  }

  const { nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id } = req.body as Record<string, unknown>;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE fiscal_records SET
      nf_number = COALESCE(?, nf_number),
      access_key = COALESCE(?, access_key),
      issue_date = COALESCE(?, issue_date),
      status = COALESCE(?, status),
      notes = COALESCE(?, notes),
      pdf_attachment_id = COALESCE(?, pdf_attachment_id),
      xml_attachment_id = COALESCE(?, xml_attachment_id),
      updated_by = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nf_number !== undefined ? String(nf_number) : null,
    access_key !== undefined ? String(access_key) : null,
    issue_date !== undefined ? String(issue_date) : null,
    status !== undefined ? String(status) : null,
    notes !== undefined ? String(notes) : null,
    pdf_attachment_id !== undefined ? pdf_attachment_id : null,
    xml_attachment_id !== undefined ? xml_attachment_id : null,
    req.user!.full_name,
    now,
    id
  );

  broadcastSync('fiscal', 'update', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/fiscal/:id', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT equipment_rg FROM fiscal_records WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Registro fiscal não encontrado.' });
    return;
  }
  db.prepare('DELETE FROM fiscal_records WHERE id = ?').run(id);
  broadcastSync('fiscal', 'delete', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// Log Smart Imports & Conference
app.get('/api/imports', authenticateMiddleware, requirePermission('view_stock'), (_req, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  // Auto-heal versions that have zero pending diffs but remained EM_CONFERENCIA or PARCIAL
  db.prepare(`
    UPDATE import_versions
    SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?)
    WHERE status != 'APROVADA'
      AND (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = import_versions.id AND d.resolution = 'PENDENTE') = 0
  `).run(now);

  const versions = db
    .prepare(`
      SELECT v.*,
        (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = v.id AND d.resolution = 'PENDENTE') as pending_count
      FROM import_versions v
      ORDER BY v.version_number DESC
    `)
    .all();
  res.json({ versions });
});

app.post(
  '/api/imports/upload',
  authenticateMiddleware,
  requirePermission('import_logsmart'),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Selecione uma planilha .xlsx, .xls ou .csv do Log Smart.' });
      return;
    }

    try {
      const db = getDb();
      const autoBackup = createSyncSnapshotBackup(
        db,
        req.user!.full_name,
        `Backup automático pré-importação (${file.originalname})`
      );
      const result = await createLogSmartImportVersion(db, file.buffer, file.originalname, req.user!.full_name);
      recordAuditLog(db, {
        module: 'IMPORTACAO',
        action: 'IMPORTACAO_PLANILHA',
        entityId: result.versionId,
        summary: `Planilha "${file.originalname}" importada (v${result.versionNumber}) com backup automático ${autoBackup.filename}`,
        details: result.summary,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
      broadcastSync('imports', 'upload', result.versionId, req.user!.full_name);
      broadcastSync('backups', 'create', autoBackup.filename, req.user!.full_name);
      res.status(201).json({ ...result, autoBackupFilename: autoBackup.filename });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao processar planilha.' });
    }
  }
);

app.get('/api/imports/:versionId/diffs', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const versionId = Number(req.params.versionId);
  const diffType = String(req.query.diffType || '').trim();
  const resolution = String(req.query.resolution || '').trim();
  const db = getDb();

  const version = db.prepare('SELECT * FROM import_versions WHERE id = ?').get(versionId);
  if (!version) {
    res.status(404).json({ error: 'Versão de importação não encontrada.' });
    return;
  }

  const where = ['version_id = ?'];
  const params: unknown[] = [versionId];
  if (diffType && diffType !== 'TODOS') {
    where.push('diff_type = ?');
    params.push(diffType);
  }
  if (resolution && resolution !== 'TODOS') {
    where.push('resolution = ?');
    params.push(resolution);
  }

  const diffs = db
    .prepare(`SELECT * FROM import_diffs WHERE ${where.join(' AND ')} ORDER BY id ASC`)
    .all(...params);

  res.json({ version, diffs });
});

app.post('/api/imports/diffs/:diffId/resolve', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const diffId = Number(req.params.diffId);
  const { resolution } = req.body as {
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR';
  };
  try {
    resolveImportDiff(getDb(), diffId, resolution, req.user!.id, req.user!.full_name);
    broadcastSync('imports', 'resolve', diffId, req.user!.full_name);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao aplicar decisão.' });
  }
});

app.post('/api/imports/:versionId/batch-resolve', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const versionId = Number(req.params.versionId);
  const { diffIds, resolution } = req.body as {
    diffIds?: number[];
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR';
  };
  const db = getDb();
  const ids =
    Array.isArray(diffIds) && diffIds.length > 0
      ? diffIds
      : (
          db
            .prepare("SELECT id FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
            .all(versionId) as Array<{ id: number }>
        ).map((r) => r.id);

  for (const id of ids) {
    resolveImportDiff(db, id, resolution, req.user!.id, req.user!.full_name);
  }

  broadcastSync('imports', 'batch_resolve', versionId, req.user!.full_name);
  res.json({ ok: true, count: ids.length });
});

app.post('/api/imports/:versionId/approve-all', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const versionId = Number(req.params.versionId);
  const { absentAction } = (req.body || {}) as { absentAction?: 'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA' };
  const resolvedCount = approveAllImportVersionDiffs(
    getDb(),
    versionId,
    absentAction === 'CONFIRMAR_SAIDA' ? 'CONFIRMAR_SAIDA' : 'MANTER_CADASTRO',
    req.user!.id,
    req.user!.full_name
  );
  broadcastSync('imports', 'approve_all', versionId, req.user!.full_name);
  broadcastSync('equipments', 'import_approve', versionId, req.user!.full_name);
  res.json({ ok: true, resolvedCount });
});

// Inventory module (Semanal / Trimestral / Especial)
app.get('/api/inventories', authenticateMiddleware, requirePermission('view_stock'), (_req, res) => {
  const db = getDb();
  const sessions = db
    .prepare(`
      SELECT i.*,
        (SELECT COUNT(DISTINCT s.rg) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'ENCONTRADO') as found_count,
        (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'NAO_CADASTRADO') as unregistered_count,
        (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id) as total_scans
      FROM inventories i
      ORDER BY i.id DESC
    `)
    .all();
  res.json({ inventories: sessions });
});

function parseMultiFilter(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((v) => String(v || '').trim())
          .filter((v) => v && v.toUpperCase() !== 'TODOS')
      )
    );
  }
  const s = String(raw || '').trim();
  if (!s || s.toUpperCase() === 'TODOS') return [];
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parseMultiFilter(parsed);
    } catch {
      // fallback to split
    }
  }
  return Array.from(
    new Set(
      s
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v && v.toUpperCase() !== 'TODOS')
    )
  );
}

function appendMultiInClause(column: string, values: string[], params: unknown[]): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    params.push(values[0]);
    return ` AND ${column} = ?`;
  }
  params.push(...values);
  return ` AND ${column} IN (${values.map(() => '?').join(', ')})`;
}

app.post('/api/inventories', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const { title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, responsible_name, participants, notes } = req.body as {
    title?: string;
    inventory_type?: string;
    cdd_filter?: string | string[];
    brand_filter?: string | string[];
    status_filter?: string | string[];
    condition_filter?: string | string[];
    responsible_name?: string;
    participants?: string[];
    notes?: string;
  };
  const db = getDb();
  const cddVals = parseMultiFilter(cdd_filter);
  const brandVals = parseMultiFilter(brand_filter);
  const statusVals = parseMultiFilter(status_filter);
  const condVals = parseMultiFilter(condition_filter);

  const cdd = cddVals.length > 0 ? cddVals.join(', ') : 'TODOS';
  const brand = brandVals.length > 0 ? brandVals.join(', ') : 'TODOS';
  const status = statusVals.length > 0 ? statusVals.join(', ') : 'TODOS';
  const condition = condVals.length > 0 ? condVals.join(', ') : 'TODOS';

  let countSql = 'SELECT COUNT(*) as c FROM equipments WHERE is_active = 1';
  const countParams: unknown[] = [];
  countSql += appendMultiInClause('cdd', cddVals, countParams);
  countSql += appendMultiInClause('logomarca', brandVals, countParams);
  countSql += appendMultiInClause('status', statusVals, countParams);
  countSql += appendMultiInClause('condicao', condVals, countParams);
  const expectedCount = db.prepare(countSql).get(...countParams) as { c: number };

  const now = new Date();
  const code = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

  const info = db
    .prepare(`
      INSERT INTO inventories (
        code, title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, status, responsible_name, participants_json,
        expected_count, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?, ?, ?, ?)
    `)
    .run(
      code,
      (title || `Inventário ${inventory_type || 'SEMANAL'}`).trim(),
      inventory_type || 'SEMANAL',
      cdd,
      brand,
      status,
      condition,
      (responsible_name || req.user!.full_name).trim(),
      JSON.stringify(Array.isArray(participants) && participants.length > 0 ? participants : [req.user!.full_name]),
      expectedCount.c,
      String(notes || '').trim(),
      req.user!.full_name,
      now.toISOString()
    );

  const id = Number(info.lastInsertRowid);
  broadcastSync('inventories', 'create', id, req.user!.full_name);
  res.status(201).json({ id, code });
});

app.get('/api/inventories/:id', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Inventário não encontrado.' });
    return;
  }

  const cddVals = parseMultiFilter(inv.cdd_filter);
  const brandVals = parseMultiFilter(inv.brand_filter);
  const statusVals = parseMultiFilter(inv.status_filter);
  const condVals = parseMultiFilter(inv.condition_filter);

  let eqSql = 'SELECT id, rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1';
  const eqParams: unknown[] = [];
  eqSql += appendMultiInClause('cdd', cddVals, eqParams);
  eqSql += appendMultiInClause('logomarca', brandVals, eqParams);
  eqSql += appendMultiInClause('status', statusVals, eqParams);
  eqSql += appendMultiInClause('condicao', condVals, eqParams);
  eqSql += ' ORDER BY cdd, rg';
  const expectedEquipments = db.prepare(eqSql).all(...eqParams) as Array<Record<string, unknown>>;

  const scans = db
    .prepare('SELECT * FROM inventory_scans WHERE inventory_id = ? ORDER BY scanned_at DESC, id DESC')
    .all(id) as Array<Record<string, unknown>>;

  const duplicateLogs = db
    .prepare('SELECT * FROM inventory_duplicate_logs WHERE inventory_id = ? ORDER BY attempted_at DESC, id DESC')
    .all(id) as Array<Record<string, unknown>>;

  const confirmedScans = scans.filter((s) => s.review_status !== 'PARA_CONFERIR' && s.review_status !== 'DESCARTADO');
  const reviewQueue = scans.filter((s) => s.review_status === 'PARA_CONFERIR');
  const scannedRgSet = new Set<string>(confirmedScans.map((s) => String(s.rg)));

  const missingEquipments = expectedEquipments.filter((eq) => !scannedRgSet.has(String(eq.rg)));
  const foundEquipments = expectedEquipments.filter((eq) => scannedRgSet.has(String(eq.rg)));
  const unregisteredScans = confirmedScans.filter((s) => s.scan_status === 'NAO_CADASTRADO');

  res.json({
    inventory: inv,
    stats: {
      expected: expectedEquipments.length,
      found: foundEquipments.length,
      missing: missingEquipments.length,
      unregistered: unregisteredScans.length,
      pendingReview: reviewQueue.length,
      duplicates: duplicateLogs.length,
    },
    scans: confirmedScans,
    reviewQueue,
    duplicateLogs,
    missingEquipments,
    foundEquipments,
    unregisteredScans,
  });
});

app.put('/api/inventories/:id/status', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { status } = req.body as { status: 'ABERTO' | 'PAUSADO' | 'EM_CONFERENCIA' | 'CONCLUIDO' };
  const db = getDb();
  const now = new Date().toISOString();

  if (status === 'PAUSADO') {
    db.prepare('UPDATE inventories SET status = ?, paused_at = ? WHERE id = ?').run(status, now, id);
  } else if (status === 'CONCLUIDO') {
    db.prepare('UPDATE inventories SET status = ?, closed_at = ? WHERE id = ?').run(status, now, id);
  } else {
    db.prepare('UPDATE inventories SET status = ? WHERE id = ?').run(status, id);
  }

  broadcastSync('inventories', 'status', id, req.user!.full_name);
  res.json({ ok: true });
});

function parseScannedCodeInput(rawCode: string): string {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) return '';
  // Support legacy Oficina QR label payloads ("OS Orçamento: ...\nRG: 0001815195-0\n...")
  const rgLineMatch = trimmed.match(/(?:^|\n|\r)\s*RG\s*[:=-]\s*([^\n\r]+)/i);
  if (rgLineMatch && rgLineMatch[1]) {
    const val = rgLineMatch[1].trim();
    if (val && val !== '-') return val;
  }
  return trimmed;
}

function findClosestEquipmentsByRg(db: ReturnType<typeof getDb>, code: string) {
  const cleanDigits = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleanDigits.length < 3) return [];
  const rows = db
    .prepare('SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1')
    .all() as Array<Record<string, unknown>>;
  const scored: Array<{ eq: Record<string, unknown>; score: number }> = [];
  for (const r of rows) {
    const rRg = String(r.rg || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const rEtiq = String(r.etiqueta || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    let score = 0;
    if (rRg === cleanDigits || rEtiq === cleanDigits) score = 100;
    else if (rRg.includes(cleanDigits) || cleanDigits.includes(rRg)) score = 80;
    else if (cleanDigits.length >= 4 && rRg.endsWith(cleanDigits.slice(-5))) score = 70;
    else if (cleanDigits.length >= 4 && rEtiq.includes(cleanDigits)) score = 65;
    else {
      // shared prefix/suffix
      let common = 0;
      const minLen = Math.min(rRg.length, cleanDigits.length);
      for (let i = 0; i < minLen; i++) {
        if (rRg[i] === cleanDigits[i]) common++;
      }
      if (common >= Math.max(4, minLen - 2)) score = 45 + common;
    }
    if (score >= 45) scored.push({ eq: r, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((s) => s.eq);
}

app.post('/api/inventories/:id/scan', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { rg, read_method, found_cdd, notes, allowUnregistered, reviewOnly, overrideDuplicate, overrideReason } = req.body as {
    rg?: string;
    read_method?: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL';
    found_cdd?: string;
    notes?: string;
    allowUnregistered?: boolean;
    reviewOnly?: boolean;
    overrideDuplicate?: boolean;
    overrideReason?: string;
  };
  const cleanCode = parseScannedCodeInput(String(rg || ''));
  if (!cleanCode) {
    res.status(400).json({ error: 'Informe o RG ou código de etiqueta lido.' });
    return;
  }

  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Sessão de inventário não encontrada.' });
    return;
  }
  if (inv.status !== 'ABERTO') {
    res.status(400).json({ error: `Inventário está em status "${inv.status}". Reabra para continuar bipando.` });
    return;
  }

  const normClean = cleanCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const eq =
    (db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)').get(cleanCode, cleanCode) as
      | Record<string, unknown>
      | undefined) ||
    (normClean.length >= 4
      ? (db
          .prepare("SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)")
          .get(normClean, normClean) as Record<string, unknown> | undefined)
      : undefined);

  if (!eq && !allowUnregistered && !reviewOnly) {
    const closestMatches = findClosestEquipmentsByRg(db, cleanCode);
    res.status(404).json({
      notFound: true,
      scannedCode: cleanCode,
      error: `RG/Etiqueta "${cleanCode}" não encontrado no cadastro do Estoque.`,
      closestMatches,
    });
    return;
  }

  const resolvedRg = eq ? String(eq.rg) : cleanCode;
  const now = new Date().toISOString();

  const existingScan = db
    .prepare("SELECT * FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND review_status NOT IN ('DESCARTADO')")
    .get(id, resolvedRg) as Record<string, unknown> | undefined;

  if (existingScan) {
    const canOverride =
      req.user!.role === 'ADMINISTRADOR' ||
      req.user!.role === 'SUPERVISOR' ||
      req.user!.permissions.includes('approve_inventory');

    if (!overrideDuplicate || !canOverride) {
      db.prepare(`
        INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason)
        VALUES (?, ?, ?, ?, ?, ?, 0, '')
      `).run(id, resolvedRg, String(existingScan.scanned_by), String(existingScan.scanned_at), req.user!.full_name, now);

      db.prepare(
        'UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ? WHERE id = ?'
      ).run(now, req.user!.full_name, existingScan.id);

      broadcastSync('inventories', 'duplicate_attempt', id, req.user!.full_name);

      res.status(409).json({
        duplicate: true,
        canOverride,
        error: `DUPLICIDADE BLOQUEADA: Equipamento RG ${resolvedRg} já foi bipado por ${existingScan.scanned_by} em ${new Date(String(existingScan.scanned_at)).toLocaleString('pt-BR')}.`,
        existingScan,
        equipment: eq || null,
      });
      return;
    }

    if (!String(overrideReason || '').trim()) {
      res.status(400).json({ error: 'Informe a justificativa para liberar a releitura autorizada.' });
      return;
    }

    db.prepare(`
      INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      id,
      resolvedRg,
      String(existingScan.scanned_by),
      String(existingScan.scanned_at),
      req.user!.full_name,
      now,
      String(overrideReason || '').trim()
    );

    db.prepare(
      'UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ?, override_reason = ?, notes = ? WHERE id = ?'
    ).run(
      now,
      req.user!.full_name,
      String(overrideReason || '').trim(),
      [String(existingScan.notes || ''), `Releitura autorizada: ${String(overrideReason || '').trim()}`]
        .filter(Boolean)
        .join(' | '),
      existingScan.id
    );

    recordAuditLog(db, {
      module: 'INVENTARIO',
      action: 'DUPLICIDADE_AUTORIZADA',
      entityRg: resolvedRg,
      entityId: id,
      summary: `Releitura autorizada no inventário ${inv.code}: ${String(overrideReason || '').trim()}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('inventories', 'scan', id, req.user!.full_name);
    res.json({
      scanId: Number(existingScan.id),
      rg: resolvedRg,
      scanStatus: String(existingScan.scan_status),
      overriddenDuplicate: true,
      equipment: eq || null,
    });
    return;
  }

  const scanStatus = eq
    ? inv.cdd_filter !== 'TODOS' && String(eq.cdd) !== String(inv.cdd_filter)
      ? 'DIVERGENTE'
      : 'ENCONTRADO'
    : 'NAO_CADASTRADO';
  const reviewStatus = reviewOnly ? 'PARA_CONFERIR' : eq ? 'CONFIRMADO' : 'NAO_CADASTRADO_CONFIRMADO';

  const info = db
    .prepare(`
      INSERT INTO inventory_scans (inventory_id, rg, scan_status, read_method, found_cdd, notes, scanned_by, scanned_at, resolved_action, review_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?)
    `)
    .run(
      id,
      resolvedRg,
      scanStatus,
      read_method || 'MANUAL',
      found_cdd || (eq ? String(eq.cdd) : ''),
      String(notes || '').trim(),
      req.user!.full_name,
      now,
      reviewStatus
    );

  if (eq && reviewStatus === 'CONFIRMADO') {
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'INVENTARIO_LEITURA', ?, ?, ?, ?, ?)
    `).run(
      resolvedRg,
      `Confirmado no inventário ${inv.code} (${read_method || 'MANUAL'})`,
      JSON.stringify({ inventory_id: id, scanStatus }),
      req.user!.id,
      req.user!.full_name,
      now
    );
  }

  recordAuditLog(db, {
    module: 'INVENTARIO',
    action: reviewStatus === 'PARA_CONFERIR' ? 'LEITURA_PARA_CONFERIR' : 'LEITURA_INVENTARIO',
    entityRg: resolvedRg,
    entityId: id,
    summary: `Leitura "${resolvedRg}" (${scanStatus} / ${reviewStatus}) via ${read_method || 'MANUAL'}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('inventories', 'scan', id, req.user!.full_name);
  res.status(201).json({
    scanId: Number(info.lastInsertRowid),
    rg: resolvedRg,
    scanStatus,
    reviewStatus,
    equipment: eq || null,
  });
});

// Resolve item in Inventory Review Queue ("Leituras para conferir")
app.put(
  '/api/inventories/:id/review/:scanId',
  authenticateMiddleware,
  requirePermission('run_inventory'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const scanId = Number(req.params.scanId);
    const { action, targetRg, notes } = req.body as {
      action: 'VINCULAR_RG' | 'CONFIRMAR_NAO_CADASTRADO' | 'DESCARTAR';
      targetRg?: string;
      notes?: string;
    };
    const db = getDb();
    const scan = db
      .prepare('SELECT * FROM inventory_scans WHERE id = ? AND inventory_id = ?')
      .get(scanId, id) as Record<string, unknown> | undefined;
    if (!scan) {
      res.status(404).json({ error: 'Leitura em revisão não encontrada.' });
      return;
    }

    const now = new Date().toISOString();
    if (action === 'DESCARTAR') {
      db.prepare("UPDATE inventory_scans SET review_status = 'DESCARTADO', resolved_action = 'DESCARTADO', notes = ? WHERE id = ?").run(
        String(notes || scan.notes || ''),
        scanId
      );
    } else if (action === 'CONFIRMAR_NAO_CADASTRADO') {
      db.prepare(
        "UPDATE inventory_scans SET review_status = 'NAO_CADASTRADO_CONFIRMADO', scan_status = 'NAO_CADASTRADO', notes = ? WHERE id = ?"
      ).run(String(notes || scan.notes || ''), scanId);
    } else if (action === 'VINCULAR_RG') {
      const cleanTarget = String(targetRg || '').trim();
      const eq = db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND rg = ?').get(cleanTarget) as
        | Record<string, unknown>
        | undefined;
      if (!eq) {
        res.status(404).json({ error: `RG ${cleanTarget} não encontrado no estoque.` });
        return;
      }
      const dup = db
        .prepare("SELECT id FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND id != ? AND review_status NOT IN ('DESCARTADO')")
        .get(id, String(eq.rg), scanId);
      if (dup) {
        res.status(409).json({ error: `O RG ${eq.rg} já foi contado neste inventário.` });
        return;
      }
      db.prepare(
        "UPDATE inventory_scans SET rg = ?, scan_status = 'ENCONTRADO', found_cdd = ?, review_status = 'CONFIRMADO', notes = ? WHERE id = ?"
      ).run(String(eq.rg), String(eq.cdd || ''), String(notes || scan.notes || ''), scanId);
    }

    broadcastSync('inventories', 'review', id, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post('/api/inventories/:id/apply-conference', authenticateMiddleware, requirePermission('approve_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { registerUnregistered, markMissingAsInvestigate } = req.body as {
    registerUnregistered?: boolean;
    markMissingAsInvestigate?: boolean;
  };
  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Inventário não encontrado.' });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    if (registerUnregistered) {
      const unreg = db
        .prepare(
          "SELECT * FROM inventory_scans WHERE inventory_id = ? AND scan_status = 'NAO_CADASTRADO' AND review_status = 'NAO_CADASTRADO_CONFIRMADO' AND resolved_action = 'PENDENTE'"
        )
        .all(id) as Array<Record<string, unknown>>;
      for (const s of unreg) {
        const rg = String(s.rg);
        const exists = db.prepare('SELECT id FROM equipments WHERE rg = ?').get(rg);
        if (!exists) {
          db.prepare(`
            INSERT INTO equipments (rg, cdd, logomarca, modelo, etiqueta, status, condicao, is_active, created_at, updated_at, updated_by)
            VALUES (?, ?, 'NÃO INFORMADO', 'CADASTRADO VIA INVENTÁRIO', '', 'Disponível', 'Em manutenção', 1, ?, ?, ?)
          `).run(rg, String(s.found_cdd || inv.cdd_filter || 'CDD GAMA'), now, now, req.user!.full_name);
        }
        db.prepare("UPDATE inventory_scans SET resolved_action = 'CADASTRAR_NOVO' WHERE id = ?").run(s.id);
      }
    }

    if (markMissingAsInvestigate) {
      const cddFilter = String(inv.cdd_filter || 'TODOS');
      const expected = (
        cddFilter === 'TODOS'
          ? db.prepare('SELECT rg FROM equipments WHERE is_active = 1').all()
          : db.prepare('SELECT rg FROM equipments WHERE is_active = 1 AND cdd = ?').all(cddFilter)
      ) as Array<{ rg: string }>;
      const scannedSet = new Set(
        (
          db
            .prepare("SELECT rg FROM inventory_scans WHERE inventory_id = ? AND review_status NOT IN ('PARA_CONFERIR', 'DESCARTADO')")
            .all(id) as Array<{ rg: string }>
        ).map((r) => r.rg)
      );
      for (const eq of expected) {
        if (!scannedSet.has(eq.rg)) {
          db.prepare(`
            INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(eq.rg, `Divergência de inventário (${inv.code}): não localizado na contagem física.`, req.user!.id, req.user!.full_name, now);
        }
      }
    }

    db.prepare("UPDATE inventories SET status = 'CONCLUIDO', closed_at = ?, applied_to_stock = 1 WHERE id = ?").run(now, id);
  });

  tx();
  broadcastSync('inventories', 'conclude', id, req.user!.full_name);
  broadcastSync('equipments', 'inventory_conference', id, req.user!.full_name);
  res.json({ ok: true });
});

// Scanner quick lookup by RG / Etiqueta / QR payload
app.get('/api/scanner/lookup', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const raw = String(req.query.code || '').trim();
  const code = parseScannedCodeInput(raw);
  if (!code) {
    res.status(400).json({ error: 'Informe um código RG ou etiqueta.' });
    return;
  }
  const db = getDb();
  const normCode = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const eq =
    db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)').get(code, code) ||
    (normCode.length >= 4
      ? db
          .prepare("SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)")
          .get(normCode, normCode)
      : undefined);
  const closestMatches = eq ? [] : findClosestEquipmentsByRg(db, code);
  res.json({ found: Boolean(eq), parsedCode: code, equipment: eq || null, closestMatches });
});

// Exit History (Histórico de Saídas)
app.get('/api/exits', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const db = getDb();
  if (q) {
    const like = `%${q}%`;
    const exits = db
      .prepare(`
        SELECT * FROM exit_history
        WHERE equipment_rg LIKE ? OR modelo LIKE ? OR logomarca LIKE ? OR responsible LIKE ? OR reason LIKE ?
        ORDER BY exit_date DESC, id DESC
      `)
      .all(like, like, like, like, like);
    res.json({ exits });
    return;
  }
  const exits = db.prepare('SELECT * FROM exit_history ORDER BY exit_date DESC, id DESC').all();
  res.json({ exits });
});

app.post('/api/equipments/:rg/exit', authenticateMiddleware, requirePermission('record_exit'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const { exit_date, responsible, reason, observations } = req.body as {
    exit_date?: string;
    responsible?: string;
    reason?: string;
    observations?: string;
  };
  if (!reason?.trim() || !responsible?.trim()) {
    res.status(400).json({ error: 'Informe responsável e motivo da saída.' });
    return;
  }

  const db = getDb();
  const eq = db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(rg) as
    | Record<string, unknown>
    | undefined;
  if (!eq) {
    res.status(404).json({ error: `Equipamento ativo RG ${rg} não encontrado.` });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      now,
      req.user!.full_name,
      rg
    );
    db.prepare(`
      INSERT INTO exit_history (
        equipment_rg, cdd, logomarca, modelo, etiqueta, status_at_exit, condicao_at_exit,
        exit_date, responsible, reason, observations, snapshot_json, recorded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rg,
      String(eq.cdd || ''),
      String(eq.logomarca || ''),
      String(eq.modelo || ''),
      String(eq.etiqueta || ''),
      String(eq.status || ''),
      String(eq.condicao || ''),
      exit_date || now.slice(0, 10),
      responsible.trim(),
      reason.trim(),
      String(observations || '').trim(),
      JSON.stringify(eq),
      req.user!.full_name,
      now
    );
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'SAIDA_ESTOQUE', ?, ?, ?, ?, ?)
    `).run(
      rg,
      `Saída registrada por ${responsible.trim()} — Motivo: ${reason.trim()}`,
      JSON.stringify({ exit_date, responsible, reason }),
      req.user!.id,
      req.user!.full_name,
      now
    );
  });

  tx();
  broadcastSync('equipments', 'exit', rg, req.user!.full_name);
  broadcastSync('exits', 'create', rg, req.user!.full_name);
  res.json({ ok: true });
});

app.post('/api/exits/:id/restore', authenticateMiddleware, requirePermission('record_exit'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const exitRow = db.prepare('SELECT * FROM exit_history WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!exitRow) {
    res.status(404).json({ error: 'Registro de saída não encontrado.' });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE equipments SET is_active = 1, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      now,
      req.user!.full_name,
      exitRow.equipment_rg
    );
    db.prepare('DELETE FROM exit_history WHERE id = ?').run(id);
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'RETORNO_ESTOQUE', 'Equipamento reativado ao estoque ativo a partir do Histórico de Saídas', '{}', ?, ?, ?)
    `).run(exitRow.equipment_rg, req.user!.id, req.user!.full_name, now);
  });

  tx();
  broadcastSync('equipments', 'restore_exit', exitRow.equipment_rg, req.user!.full_name);
  broadcastSync('exits', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

// Catalogs (Status, Condição, Marca, CDD, Modelo, Campos Personalizados)
app.get('/api/catalogs', authenticateMiddleware, (_req, res) => {
  const db = getDb();
  syncEquipmentCatalogs(db);
  const rawCatalogs = db
    .prepare('SELECT * FROM catalogs WHERE is_active = 1 ORDER BY catalog_type ASC, sort_order ASC, name ASC')
    .all() as Array<{ catalog_type: string; name: string }>;

  const seen = new Set<string>();
  const catalogs = rawCatalogs.filter((c) => {
    const key = `${c.catalog_type}:${String(c.name || '').trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  res.json({ catalogs });
});

app.post('/api/catalogs', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const { catalog_type, name, color, metadata } = req.body as {
    catalog_type: string;
    name: string;
    color?: string;
    metadata?: Record<string, unknown>;
  };
  if (!catalog_type || !name?.trim()) {
    res.status(400).json({ error: 'Informe tipo e nome do item.' });
    return;
  }
  const db = getDb();
  const info = db
    .prepare(`
      INSERT INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
      VALUES (?, ?, ?, ?, 99, 1)
      ON CONFLICT(catalog_type, name) DO UPDATE SET color = excluded.color, metadata_json = excluded.metadata_json, is_active = 1
    `)
    .run(catalog_type, name.trim(), color || '#475569', JSON.stringify(metadata || {}));

  broadcastSync('catalogs', 'upsert', catalog_type, req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/catalogs/:id', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { name, color, metadata } = req.body as {
    name?: string;
    color?: string;
    metadata?: Record<string, unknown>;
  };
  const db = getDb();
  const existing = db.prepare('SELECT * FROM catalogs WHERE id = ?').get(id) as
    | { catalog_type: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Item de catálogo não encontrado.' });
    return;
  }
  db.prepare(`
    UPDATE catalogs SET
      name = COALESCE(?, name),
      color = COALESCE(?, color),
      metadata_json = COALESCE(?, metadata_json)
    WHERE id = ?
  `).run(name?.trim() || null, color || null, metadata ? JSON.stringify(metadata) : null, id);

  broadcastSync('catalogs', 'update', id, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/catalogs/:id', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  getDb().prepare('UPDATE catalogs SET is_active = 0 WHERE id = ?').run(id);
  broadcastSync('catalogs', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

// App Settings (Filtered by user permissions; sensitive configs are never exposed)
app.get('/api/settings', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const rows = getDb().prepare('SELECT key, value_json FROM app_settings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const settings = filterAllowedSettingsForUser(rows, req.user!.role, req.user!.permissions);
  res.json({ settings });
});

app.put('/api/settings/:key', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const key = String(req.params.key || '').trim();
  if (!ALLOWED_SETTINGS_KEYS.has(key)) {
    res.status(400).json({ error: 'Chave de configuração não permitida.' });
    return;
  }
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(key, JSON.stringify(req.body), now);

  broadcastSync('settings', 'update', key, req.user!.full_name);
  res.json({ ok: true });
});

// Users & Permissions management
app.get('/api/users', authenticateMiddleware, requireAnyPermission(['manage_users', 'reset_user_passwords']), (_req, res) => {
  const users = getDb()
    .prepare('SELECT id, username, full_name, role, permissions_json, is_active, created_at, updated_at FROM users ORDER BY id ASC')
    .all() as Array<{
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    permissions_json: string | null;
    is_active: number;
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    users: users.map((u) => ({
      ...u,
      is_active: Boolean(u.is_active),
      permissions: resolveEffectivePermissions(u.role, u.permissions_json),
    })),
    allPermissions: ALL_PERMISSIONS,
    roleDefaults: ROLE_DEFAULT_PERMISSIONS,
  });
});

app.get(
  '/api/oficina/technician-users',
  authenticateMiddleware,
  requireAnyPermission(['view_oficina', 'edit_os', 'create_os']),
  (_req, res) => {
    const rows = getDb()
      .prepare(
        "SELECT id, username, full_name, role FROM users WHERE is_active = 1 AND UPPER(role) = 'TECNICO' ORDER BY full_name ASC, username ASC"
      )
      .all() as Array<{ id: number; username: string; full_name: string; role: string }>;
    res.json({ users: rows });
  }
);

app.post('/api/users', authenticateMiddleware, requirePermission('manage_users'), (req: AuthenticatedRequest, res) => {
  const { username, full_name, password, role, permissions } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    role?: UserRole;
    permissions?: string[];
  };
  if (!username?.trim() || !full_name?.trim() || !password || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Informe usuário, nome completo e senha com ao menos 6 caracteres.' });
    return;
  }
  const requestedRole = String(role || 'OPERADOR');
  if (!Object.keys(ROLE_DEFAULT_PERMISSIONS).includes(requestedRole)) {
    res.status(400).json({ error: 'Perfil de usuário inválido.' });
    return;
  }
  if (requestedRole === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Somente um Administrador pode criar outro Administrador.' });
    return;
  }

  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim());
  if (exists) {
    res.status(409).json({ error: 'Nome de usuário já cadastrado.' });
    return;
  }

  const now = new Date().toISOString();
  const safePermissions: PermissionKey[] | null = Array.isArray(permissions)
    ? Array.from(
        new Set(
          permissions.filter(
            (permission): permission is PermissionKey =>
              ALL_PERMISSIONS.includes(permission as PermissionKey)
          )
        )
      )
    : null;
  const info = db
    .prepare(`
      INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(
      username.trim(),
      full_name.trim(),
      hashPassword(password),
      requestedRole,
      safePermissions === null ? null : JSON.stringify(safePermissions),
      now,
      now
    );

  recordAuditLog(db, {
    module: 'USUARIOS',
    action: 'USUARIO_CRIADO',
    entityId: String(info.lastInsertRowid),
    summary: `Usuário ${username.trim()} (${requestedRole}) criado com ${
      (safePermissions ?? ROLE_DEFAULT_PERMISSIONS[requestedRole as UserRole]).length
    } autorizações`,
    details: { role: requestedRole, permissions: safePermissions ?? ROLE_DEFAULT_PERMISSIONS[requestedRole as UserRole] },
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('users', 'create', Number(info.lastInsertRowid), req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/users/:id/password', authenticateMiddleware, requireAnyPermission(['manage_users', 'reset_user_passwords']), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de usuário inválido.' });
    return;
  }
  const { password } = req.body as { password?: unknown };
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' });
    return;
  }

  const db = getDb();
  const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id) as
    | { id: number; username: string; role: UserRole }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }

  if (target.role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem alterar a senha de um Administrador.' });
    return;
  }

  const now = new Date().toISOString();
  const mustChange = isKnownFactoryPassword(password) ? 1 : 0;
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(password),
    mustChange,
    now,
    id
  );
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(id, req.authToken || '');

  recordAuditLog(db, {
    module: 'USUARIOS',
    action: 'SENHA_ALTERADA',
    entityId: String(id),
    summary: `Senha redefinida para o usuário ${target.username}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('users', 'update', id, req.user!.full_name);
  res.json({ ok: true });
});

app.put('/api/users/:id', authenticateMiddleware, requirePermission('manage_users'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de usuário inválido.' });
    return;
  }
  const { full_name, password, role, permissions, is_active } = req.body as {
    full_name?: string;
    password?: string;
    role?: UserRole;
    permissions?: string[] | null;
    is_active?: boolean;
  };
  const db = getDb();
  const target = db
    .prepare('SELECT id, username, full_name, role, permissions_json, is_active FROM users WHERE id = ?')
    .get(id) as
    | { id: number; username: string; full_name: string; role: UserRole; permissions_json: string | null; is_active: number }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }
  if (target.role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem alterar contas de Administradores.' });
    return;
  }
  if (role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem atribuir o perfil Administrador.' });
    return;
  }
  if (role && !Object.keys(ROLE_DEFAULT_PERMISSIONS).includes(role)) {
    res.status(400).json({ error: 'Perfil de usuário inválido.' });
    return;
  }

  const nextRole = role || target.role;
  const nextActive = is_active !== undefined ? Boolean(is_active) : Boolean(target.is_active);

  if (id === req.user!.id && !nextActive) {
    res.status(400).json({ error: 'Você não pode bloquear o próprio usuário logado.' });
    return;
  }

  // Always guarantee at least 1 active ADMINISTRADOR exists
  if (target.role === 'ADMINISTRADOR' && (nextRole !== 'ADMINISTRADOR' || !nextActive)) {
    const otherAdmins = (
      db
        .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMINISTRADOR' AND is_active = 1 AND id != ?")
        .get(id) as { c: number }
    ).c;
    if (otherAdmins < 1) {
      res.status(400).json({ error: 'Sempre deve existir pelo menos um Administrador ativo no sistema.' });
      return;
    }
  }

  const prevEffective = resolveEffectivePermissions(target.role, target.permissions_json);
  const now = new Date().toISOString();

  const sets: string[] = ['updated_at = ?'];
  const params: unknown[] = [now];
  if (full_name?.trim()) {
    sets.push('full_name = ?');
    params.push(full_name.trim());
  }
  if (role) {
    sets.push('role = ?');
    params.push(role);
  }
  let nextPermissionsJson: string | null | undefined = undefined;
  if (permissions !== undefined) {
    nextPermissionsJson = Array.isArray(permissions)
      ? JSON.stringify(
          Array.from(
            new Set(
              permissions.filter(
                (permission): permission is PermissionKey =>
                  ALL_PERMISSIONS.includes(permission as PermissionKey)
              )
            )
          )
        )
      : null;
    sets.push('permissions_json = ?');
    params.push(nextPermissionsJson);
  }
  if (is_active !== undefined) {
    sets.push('is_active = ?');
    params.push(is_active ? 1 : 0);
  }
  let passwordChanged = false;
  if (typeof password === 'string' && password.length > 0) {
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' });
      return;
    }
    sets.push('password_hash = ?', 'must_change_password = ?');
    params.push(hashPassword(password), isKnownFactoryPassword(password) ? 1 : 0);
    passwordChanged = true;
  }
  params.push(id);

  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  // If user was deactivated or had password replaced, revoke active sessions immediately
  if (!nextActive) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  } else if (passwordChanged) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(id, req.authToken || '');
  }

  const nextEffective = resolveEffectivePermissions(
    nextRole,
    nextPermissionsJson !== undefined ? nextPermissionsJson : target.permissions_json
  );
  const added = nextEffective.filter((p) => !prevEffective.includes(p));
  const removed = prevEffective.filter((p) => !nextEffective.includes(p));

  const changes: string[] = [];
  if (nextRole !== target.role) changes.push(`perfil ${target.role} → ${nextRole}`);
  if (nextActive !== Boolean(target.is_active)) changes.push(nextActive ? 'usuário ativado' : 'usuário bloqueado');
  if (added.length > 0) changes.push(`+${added.length} autorização(ões)`);
  if (removed.length > 0) changes.push(`-${removed.length} autorização(ões)`);

  recordAuditLog(db, {
    module: 'USUARIOS',
    action: 'PERMISSOES_ALTERADAS',
    entityId: String(id),
    summary: `Autorizações de ${target.full_name} (@${target.username}) atualizadas por ${req.user!.full_name}${
      changes.length ? ` (${changes.join(', ')})` : ''
    }`,
    details: {
      targetUserId: id,
      targetUsername: target.username,
      previousRole: target.role,
      nextRole,
      added,
      removed,
      isActive: nextActive,
    },
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('users', 'permissions_updated', id, req.user!.full_name, {
    summary: `Permissões atualizadas para ${target.full_name}`,
    details: { targetUserId: id },
  });
  res.json({ ok: true, permissions: nextEffective });
});

function getHttpsConfig(): { enabled: boolean; port: number } {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'https_config'").get() as
    | { value_json: string }
    | undefined;
  if (row) {
    try {
      const parsed = JSON.parse(row.value_json);
      const port = Number(parsed?.port);
      return {
        enabled: parsed?.enabled !== false,
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 3443,
      };
    } catch {
      // default
    }
  }
  return { enabled: true, port: 3443 };
}

function getCurrentSystemVersion(): string {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'current_version'").get() as
    | { value_json: string }
    | undefined;
  if (row) {
    try {
      const val = JSON.parse(row.value_json);
      if (typeof val === 'string' && val.trim()) return val.trim();
    } catch {
      // fallback
    }
  }
  return APP_VERSION;
}

// Network info & QR Code for Wi-Fi mobile access (HTTP + Local HTTPS) + Configurable paths & ports
app.get('/api/system/network-info', authenticateMiddleware, async (req: AuthenticatedRequest, res) => {
  const configuredPort = getConfiguredServerPort();
  const httpsCfg = getHttpsConfig();
  const certStatus = ensureLocalHttpsCertificate(false);
  const rawIps = getLanIpv4Addresses();

  const lanIps = rawIps.map(({ interface: iface, ip }) => ({
    interface: iface,
    ip,
    url: `http://${ip}:${PORT}`,
    configuredUrl: `http://${ip}:${configuredPort}`,
    httpsUrl: `https://${ip}:${httpsCfg.port}`,
  }));

  const hostHeader = req.get('host');
  const protocol = req.protocol || 'http';
  const primaryUrl = lanIps[0]?.url || (hostHeader ? `${protocol}://${hostHeader}` : `http://localhost:${PORT}`);
  const configuredPrimaryUrl = lanIps[0]?.configuredUrl || `http://localhost:${configuredPort}`;
  const httpsPrimaryUrl = lanIps[0]?.httpsUrl || `https://localhost:${httpsCfg.port}`;

  const qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 220, margin: 1 });
  const httpsQrDataUrl = await QRCode.toDataURL(httpsPrimaryUrl, { width: 220, margin: 1 });

  res.json({
    port: PORT,
    configuredPort,
    availablePorts: AVAILABLE_PORTS,
    primaryUrl,
    configuredPrimaryUrl,
    qrDataUrl,
    httpsEnabled: httpsCfg.enabled,
    httpsPort: httpsCfg.port,
    httpsActive: Boolean(httpsServer?.listening),
    httpsPrimaryUrl,
    httpsQrDataUrl,
    certificate: {
      exists: certStatus.exists,
      fingerprint: certStatus.fingerprint,
      expiresAt: certStatus.expiresAt,
      sans: certStatus.sans,
    },
    currentVersion: getCurrentSystemVersion(),
    lanIps,
    paths: req.user?.role === 'ADMINISTRADOR' ? getTecPaths() : undefined,
  });
});

// Authenticated endpoint so mobile devices on LAN HTTP can detect active HTTPS / Cloudflare Tunnel for 1-tap live camera
app.get('/api/system/camera-access-info', authenticateMiddleware, async (_req, res) => {
  const httpsCfg = getHttpsConfig();
  let tunnelUrl: string | null = null;
  try {
    const tunnelStatus = await getRemoteTunnelStatus();
    if (
      tunnelStatus?.running &&
      typeof tunnelStatus.publicUrl === 'string' &&
      tunnelStatus.publicUrl.startsWith('https://')
    ) {
      tunnelUrl = tunnelStatus.publicUrl;
    }
  } catch {
    // ignore tunnel lookup error
  }
  res.json({
    httpsActive: Boolean(httpsServer?.listening),
    httpsPort: httpsCfg.port,
    tunnelUrl,
  });
});

app.get('/api/system/certificate', authenticateMiddleware, (_req, res) => {
  const status = ensureLocalHttpsCertificate(false);
  if (!fs.existsSync(status.certPath)) {
    res.status(404).json({ error: 'Certificado HTTPS local ainda não foi gerado.' });
    return;
  }
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="tec_local_certificado.crt"');
  res.sendFile(status.certPath);
});

app.post('/api/system/certificate/regenerate', authenticateMiddleware, requireAdmin, (req: AuthenticatedRequest, res) => {
  const status = ensureLocalHttpsCertificate(true);
  recordAuditLog(getDb(), {
    module: 'SISTEMA',
    action: 'CERTIFICADO_HTTPS',
    summary: 'Certificado HTTPS local regenerado com IPs atualizados da rede',
    details: status.sans,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true, certificate: status });
});

app.put('/api/system/https-config', authenticateMiddleware, requireAdmin, (req: AuthenticatedRequest, res) => {
  const enabled = req.body?.enabled !== false;
  const portNum = Number(req.body?.port ?? 3443);
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535 || portNum === PORT) {
    res.status(400).json({ error: `Informe uma porta HTTPS válida entre 1024 e 65535 (diferente da porta HTTP ${PORT}).` });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('https_config', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify({ enabled, port: portNum }), now);
  recordAuditLog(db, {
    module: 'SISTEMA',
    action: 'CONFIG_HTTPS',
    summary: `Configuração HTTPS local atualizada (${enabled ? `Ativo na porta ${portNum}` : 'Desativado'})`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true, enabled, port: portNum, requiresRestart: true });
});

app.put('/api/system/port', authenticateMiddleware, requirePermission('manage_settings'), async (req, res) => {
  const portNum = Number((req.body as { port?: number | string })?.port);
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
    res.status(400).json({ error: 'Informe uma porta válida entre 1024 e 65535.' });
    return;
  }
  const paths = ensureTecDirectories();
  const cfgFile = path.join(paths.configuracoes, 'server_config.json');
  fs.writeFileSync(
    cfgFile,
    JSON.stringify({ port: portNum, availablePorts: AVAILABLE_PORTS, updatedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  writeSystemLog('INFO', `Porta padrão configurada alterada para ${portNum}`);
  res.json({ ok: true, configuredPort: portNum });
});

app.put('/api/system/paths', authenticateMiddleware, requireAdmin, async (req, res) => {
  const { root } = req.body as { root?: string };
  if (!root?.trim()) {
    res.status(400).json({ error: 'Informe um diretório raiz válido.' });
    return;
  }
  const currentRoot = getTecPaths().root;
  const resolved = path.resolve(root.trim());
  if (process.env.TEC_DATA_DIR?.trim() && resolved !== path.resolve(currentRoot)) {
    res.status(400).json({
      error: 'A pasta de dados está definida pela variável TEC_DATA_DIR e não pode ser alterada por esta tela.',
    });
    return;
  }
  try {
    const paths = await copyTecDataDirectory(currentRoot, root.trim(), async (destinationPath) => {
      await getDb().backup(destinationPath);
    });
    const markerPath = path.resolve(process.cwd(), 'tec_paths.json');
    const temporaryMarker = `${markerPath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporaryMarker, JSON.stringify({ root: paths.root }, null, 2), 'utf8');
      fs.renameSync(temporaryMarker, markerPath);
    } finally {
      if (fs.existsSync(temporaryMarker)) fs.unlinkSync(temporaryMarker);
    }
    reopenDb();
    res.json({ ok: true, paths });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha inesperada ao copiar a pasta de dados.';
    res.status(400).json({ error: `Não foi possível copiar os dados para a nova pasta: ${message}` });
  }
});

// Free External Internet Access (Cloudflare Tunnel)
app.get('/api/system/remote-tunnel', authenticateMiddleware, requirePermission('manage_settings'), async (_req, res) => {
  try {
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao consultar túnel externo.' });
  }
});

app.post('/api/system/remote-tunnel/install', authenticateMiddleware, requirePermission('manage_settings'), async (_req, res) => {
  try {
    await installCloudflaredBinary();
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao baixar cloudflared.' });
  }
});

app.post('/api/system/remote-tunnel/start', authenticateMiddleware, requirePermission('manage_settings'), async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body || {}) as { autoStart?: boolean; tunnelToken?: string; customFixedUrl?: string };
    if (body.autoStart !== undefined || body.tunnelToken !== undefined || body.customFixedUrl !== undefined) {
      saveRemoteTunnelConfig({
        ...(body.autoStart !== undefined ? { autoStart: body.autoStart } : {}),
        ...(body.tunnelToken !== undefined ? { tunnelToken: body.tunnelToken } : {}),
        ...(body.customFixedUrl !== undefined ? { customFixedUrl: body.customFixedUrl } : {}),
      });
    }
    const status = await startRemoteTunnel(PORT);
    recordAuditLog(getDb(), {
      module: 'SISTEMA',
      action: 'ACESSO_EXTERNO_INICIADO',
      summary: `Acesso externo ativado (${status.publicUrl || 'Túnel Cloudflare'})`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao iniciar acesso externo.' });
  }
});

app.post('/api/system/remote-tunnel/stop', authenticateMiddleware, requirePermission('manage_settings'), async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.disableAutoStart) {
      saveRemoteTunnelConfig({ autoStart: false });
    }
    stopRemoteTunnel();
    recordAuditLog(getDb(), {
      module: 'SISTEMA',
      action: 'ACESSO_EXTERNO_PARADO',
      summary: 'Acesso externo encerrado pelo administrador',
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao parar acesso externo.' });
  }
});

app.put('/api/system/remote-tunnel/config', authenticateMiddleware, requirePermission('manage_settings'), async (req, res) => {
  try {
    const body = (req.body || {}) as { autoStart?: boolean; tunnelToken?: string; customFixedUrl?: string };
    saveRemoteTunnelConfig({
      autoStart: body.autoStart,
      tunnelToken: body.tunnelToken,
      customFixedUrl: body.customFixedUrl,
    });
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao salvar configuração de acesso externo.' });
  }
});

// Self-Update System (Admin only)
app.get('/api/system/updates', authenticateMiddleware, requireAdmin, (_req, res) => {
  const db = getDb();
  const history = db.prepare('SELECT * FROM system_updates ORDER BY id DESC LIMIT 50').all();
  res.json({
    currentVersion: getCurrentSystemVersion(),
    dataDirectory: getTecPaths().root,
    updates: history,
  });
});

app.get('/api/system/latest-release', authenticateMiddleware, requireAdmin, async (_req, res) => {
  const GITHUB_LATEST_URL = 'https://api.github.com/repos/phelipemaciel1-prog/controle_oficina_estoque/releases/latest';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const resp = await fetch(GITHUB_LATEST_URL, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `RefrimaXX-Gerenciador/${APP_VERSION}`,
      },
    });
    clearTimeout(timer);
    if (!resp.ok) {
      res.json({
        ok: false,
        currentVersion: getCurrentSystemVersion(),
        latestVersion: null,
        exeDownloadUrl: null,
        releasePageUrl: 'https://github.com/phelipemaciel1-prog/controle_oficina_estoque/releases',
        message: 'Nenhuma release publicada encontrada no GitHub ainda.',
      });
      return;
    }
    const data = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      html_url?: string;
      published_at?: string;
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
    };
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const exeAsset =
      assets.find((a) => /setup.*\.exe$/i.test(String(a.name || ''))) ||
      assets.find((a) => /\.exe$/i.test(String(a.name || '')));
    const latestVersion = String(data.tag_name || data.name || '').replace(/^v/i, '').trim() || null;
    res.json({
      ok: true,
      currentVersion: getCurrentSystemVersion(),
      latestVersion,
      publishedAt: data.published_at || null,
      exeName: exeAsset?.name || null,
      exeSize: exeAsset?.size || 0,
      exeDownloadUrl: exeAsset?.browser_download_url || null,
      releasePageUrl: data.html_url || 'https://github.com/phelipemaciel1-prog/controle_oficina_estoque/releases',
    });
  } catch {
    res.json({
      ok: false,
      currentVersion: getCurrentSystemVersion(),
      latestVersion: null,
      exeDownloadUrl: null,
      releasePageUrl: 'https://github.com/phelipemaciel1-prog/controle_oficina_estoque/releases',
      message: 'Não foi possível consultar o GitHub agora (verifique a conexão com a internet).',
    });
  }
});

app.post(
  '/api/system/update',
  authenticateMiddleware,
  requireAdmin,
  requirePermission('system_update'),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Selecione o arquivo .zip ou .exe baixado do GitHub.' });
      return;
    }

    const db = getDb();
    const paths = ensureTecDirectories();
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.zip' && ext !== '.exe') {
      res.status(400).json({ error: 'Formato inválido. Envie o pacote .zip do artefato ou o arquivo .exe.' });
      return;
    }
    if (file.buffer.length < 1024) {
      res.status(400).json({ error: 'Arquivo corrompido ou vazio.' });
      return;
    }

    // 1. Validate magic header
    let packageVersion = `${getCurrentSystemVersion()}+upd`;
    let detectedEntries: string[] = [];
    if (ext === '.zip') {
      if (file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
        res.status(400).json({ error: 'O arquivo .zip enviado não possui assinatura ZIP válida.' });
        return;
      }
      try {
        const zip = new AdmZip(file.buffer);
        const rawEntries = zip.getEntries();
        detectedEntries = rawEntries.map((e) => e.entryName.replace(/\\/g, '/').replace(/^\/+/, ''));
        if (detectedEntries.length === 0) {
          throw new Error('Pacote ZIP vazio.');
        }
        const firstSegs = detectedEntries.map((n) => n.split('/')[0]).filter(Boolean);
        const commonPrefix = firstSegs.length > 0 && firstSegs.every((s) => s === firstSegs[0]) ? firstSegs[0] + '/' : '';
        const normalizedEntries = detectedEntries.map((n) => (commonPrefix && n.startsWith(commonPrefix) ? n.slice(commonPrefix.length) : n));

        for (const cand of ['manifest.json', 'package.json']) {
          const entry = rawEntries.find((e) => {
            const cn = e.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
            const norm = commonPrefix && cn.startsWith(commonPrefix) ? cn.slice(commonPrefix.length) : cn;
            return norm === cand;
          });
          if (entry) {
            try {
              const parsed = JSON.parse(entry.getData().toString('utf8'));
              if (parsed?.version) {
                packageVersion = String(parsed.version);
                break;
              }
            } catch {}
          }
        }

        const hasValidAppPayload = normalizedEntries.some(
          (n) =>
            n.endsWith('.exe') ||
            n.includes('dist/') ||
            n.includes('server.ts') ||
            n.includes('python_server/') ||
            n.includes('src/') ||
            n === 'package.json' ||
            n === 'manifest.json'
        );
        if (!hasValidAppPayload) {
          throw new Error('O pacote ZIP não contém arquivos válidos do sistema ESTOQUE TEC.');
        }
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Pacote ZIP inválido.' });
        return;
      }
    } else {
      // PE .exe check ('MZ')
      if (file.buffer[0] !== 0x4d || file.buffer[1] !== 0x5a) {
        res.status(400).json({ error: 'O arquivo .exe enviado não é um executável Windows válido.' });
        return;
      }
    }

    // 2. Always create automatic full backup before staging/applying update
    let backupResult: { filename: string; sizeBytes: number; createdAt: string };
    try {
      backupResult = await createFullBackup(
        db,
        'AUTOMATICO',
        req.user!.full_name,
        `Backup automático pré-atualização (${file.originalname})`
      );
    } catch (err) {
      res.status(500).json({
        error: `Falha ao criar backup de segurança antes da atualização. Nenhuma alteração foi feita: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
      return;
    }

    const now = new Date().toISOString();
    const stamp = now.replace(/[:.]/g, '-').slice(0, 19);
    const stageDir = path.join(paths.updates, `stage_${stamp}`);
    const previousVersion = getCurrentSystemVersion();

    try {
      fs.mkdirSync(stageDir, { recursive: true });
      const cleanPkgName = sanitizeUpdateFilename(file.originalname, `update${ext || '.zip'}`);
      const pkgTarget = resolveSafeSubpath(stageDir, cleanPkgName);
      fs.writeFileSync(pkgTarget, file.buffer);

      // Extract program payload ONLY to stageDir/app (never touching paths.root TEC data!)
      const stagedAppDir = path.join(stageDir, 'program_files');
      fs.mkdirSync(stagedAppDir, { recursive: true });
      let setupExeTarget: string | null = null;

      const extractBundleBuffer = (buf: Buffer) => {
        const zip = new AdmZip(buf);
        const rawEntries = zip.getEntries().filter((e) => !e.isDirectory);
        const nestedSetup = rawEntries.find((e) => /setup.*\.exe$/i.test(path.basename(e.entryName)));
        if (nestedSetup) {
          const safeSetupName = sanitizeUpdateFilename(nestedSetup.entryName, 'setup.exe');
          setupExeTarget = resolveSafeSubpath(stagedAppDir, safeSetupName);
          fs.writeFileSync(setupExeTarget, nestedSetup.getData());
          return;
        }
        const nestedBundle = rawEntries.find((e) => e.entryName.toLowerCase().endsWith('controleestoquetec-windows-x64.zip'));
        if (nestedBundle) {
          extractBundleBuffer(nestedBundle.getData());
          return;
        }
        const cleanNames = rawEntries.map((e) => e.entryName.replace(/\\/g, '/').replace(/^\/+/, ''));
        const firstSegs = cleanNames.map((n) => n.split('/')[0]).filter(Boolean);
        const commonPrefix = firstSegs.length > 0 && firstSegs.every((s) => s === firstSegs[0]) ? firstSegs[0] + '/' : '';

        for (const entry of rawEntries) {
          const cn = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
          const norm = commonPrefix && cn.startsWith(commonPrefix) ? cn.slice(commonPrefix.length) : cn;
          if (
            !norm ||
            norm.startsWith('TEC/') ||
            norm.startsWith('TEC_Dados/') ||
            norm.startsWith('node_modules/') ||
            norm === '.env' ||
            norm.endsWith('.db')
          ) {
            continue;
          }
          if (norm.toLowerCase().endsWith('controleestoquetec.exe')) {
            fs.writeFileSync(path.join(stagedAppDir, 'ControleEstoqueTEC.exe'), entry.getData());
            continue;
          }
          const dest = resolveSafeSubpath(stagedAppDir, norm);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, entry.getData());
        }
      };

      if (ext === '.zip') {
        extractBundleBuffer(file.buffer);
      } else if (/setup/i.test(cleanPkgName)) {
        setupExeTarget = resolveSafeSubpath(stagedAppDir, cleanPkgName);
        fs.copyFileSync(pkgTarget, setupExeTarget);
      } else {
        fs.copyFileSync(pkgTarget, path.join(stagedAppDir, 'ControleEstoqueTEC.exe'));
      }

      // Generate Windows atomic swap + auto-restart script with sanitized environment paths
      const appDir = process.cwd();
      const swapBat = resolveSafeSubpath(stageDir, 'aplicar_atualizacao_e_reiniciar.bat');
      const rollbackHint = path.join(getBackupDirectory(), path.basename(backupResult.filename));
      const isWin = process.platform === 'win32';
      const scriptContent = buildSafeWindowsUpdateBat({
        pid: process.pid,
        appDir,
        stagedAppDir,
        setupExeTarget,
        tecRoot: paths.root,
        rollbackHint,
      });
      fs.writeFileSync(swapBat, scriptContent, 'utf8');

      // On non-Windows hosts, apply non-data staged files immediately
      if (!isWin) {
        const copyStagedSafely = (srcDir: string, destDir: string) => {
          for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
            const name = entry.name;
            if (['TEC', 'TEC_Dados', 'node_modules', '.env'].includes(name) || name.endsWith('.db')) {
              continue;
            }
            const srcPath = path.join(srcDir, name);
            const destPath = path.join(destDir, name);
            if (entry.isDirectory()) {
              fs.mkdirSync(destPath, { recursive: true });
              copyStagedSafely(srcPath, destPath);
            } else if (entry.isFile()) {
              fs.mkdirSync(path.dirname(destPath), { recursive: true });
              fs.copyFileSync(srcPath, destPath);
            }
          }
        };
        copyStagedSafely(stagedAppDir, appDir);
      }

      // Also update version marker in settings and log update history
      db.prepare(`
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES ('current_version', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `).run(JSON.stringify(packageVersion), now);

      const ins = db
        .prepare(`
          INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          packageVersion,
          file.originalname,
          ext.replace('.', '').toUpperCase(),
          isWin ? 'APLICADA_REINICIANDO' : 'APLICADA',
          backupResult.filename,
          `Atualização aplicada automaticamente a partir de ${stageDir}. Pasta de dados preservada em ${paths.root}.`,
          req.user!.full_name,
          now
        );

      recordAuditLog(db, {
        module: 'SISTEMA',
        action: 'ATUALIZACAO_SISTEMA',
        entityId: Number(ins.lastInsertRowid),
        summary: `Atualização "${file.originalname}" aplicada automaticamente (backup: ${backupResult.filename})`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });

      writeSystemLog('INFO', 'Atualização aplicada com backup automático', {
        package: file.originalname,
        backup: backupResult.filename,
        stageDir,
        autoRestart: isWin,
      });

      broadcastSync('system', 'update', packageVersion, req.user!.full_name);
      res.status(201).json({
        ok: true,
        updateId: Number(ins.lastInsertRowid),
        previousVersion,
        version: packageVersion,
        backupFilename: backupResult.filename,
        dataDirectoryPreserved: paths.root,
        stageDir,
        swapScript: swapBat,
        autoRestarting: isWin,
        message: isWin
          ? 'Backup de segurança criado e atualização iniciada automaticamente. Aguarde ~5 segundos enquanto o servidor reinicia.'
          : 'Backup de segurança criado e atualização aplicada com sucesso sem tocar na pasta de dados.',
      });

      if (isWin) {
        setTimeout(() => {
          try {
            const child = spawn('cmd.exe', ['/c', swapBat], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            child.unref();
          } catch {
            // fallback: script remains in stageDir
          }
        }, 1200);
      }
    } catch (err) {
      // Automatic rollback in case staging failed
      try {
        const backupPath = path.join(getBackupDirectory(), backupResult.filename);
        if (fs.existsSync(backupPath)) {
          await restoreFromBackupBuffer(fs.readFileSync(backupPath), 'Rollback Automático de Atualização');
        }
      } catch {
        // ignore nested rollback error
      }
      getDb().prepare(`
        INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at)
        VALUES (?, ?, ?, 'FALHOU_REVERTIDA', ?, ?, ?, ?)
      `).run(
        previousVersion,
        file.originalname,
        ext.replace('.', '').toUpperCase(),
        backupResult.filename,
        err instanceof Error ? err.message : String(err),
        req.user!.full_name,
        now
      );
      res.status(500).json({
        error: `Falha ao aplicar atualização. O sistema reverteu automaticamente para a versão anterior e preservou o backup ${backupResult.filename}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }
  }
);

app.post('/api/system/updates/:id/rollback', authenticateMiddleware, requireAdmin, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const row = db.prepare('SELECT * FROM system_updates WHERE id = ?').get(id) as
    | { id: number; backup_filename: string; package_name: string }
    | undefined;
  if (!row || !row.backup_filename) {
    res.status(404).json({ error: 'Registro de atualização ou backup vinculado não encontrado.' });
    return;
  }
  const backupDir = getBackupDirectory();
  const backupPath = resolveSafeSubpath(backupDir, path.basename(row.backup_filename));
  if (!fs.existsSync(backupPath)) {
    res.status(404).json({ error: `Arquivo de backup ${row.backup_filename} não encontrado no disco.` });
    return;
  }
  await restoreFromBackupBuffer(fs.readFileSync(backupPath), req.user!.full_name);
  getDb().prepare("UPDATE system_updates SET status = 'REVERTIDA_MANUAL' WHERE id = ?").run(id);
  broadcastSync('backups', 'restore', row.backup_filename, req.user!.full_name);
  res.json({ ok: true, restoredBackup: row.backup_filename });
});

// Download complete Windows Python FastAPI + GitHub EXE kit (ADM only)
app.get('/api/system/download-windows-kit', authenticateMiddleware, requireAdmin, (_req, res) => {
  const zip = new AdmZip();
  const foldersToInclude = ['src', 'public', 'python_server', 'windows_scripts', 'docs', '.github', 'server'];
  for (const folder of foldersToInclude) {
    const abs = path.resolve(process.cwd(), folder);
    if (fs.existsSync(abs)) {
      zip.addLocalFolder(
        abs,
        folder,
        (filename) =>
          !filename.includes('__pycache__') &&
          !filename.endsWith('.pyc') &&
          !filename.endsWith('seed_logsmart.json')
      );
    }
  }
  const rootFiles = ['package.json', 'server.ts', 'index.html', 'vite.config.ts', 'tsconfig.json', '.gitignore', '.env.example', 'metadata.json', 'README.md'];
  for (const rf of rootFiles) {
    const abs = path.resolve(process.cwd(), rf);
    if (fs.existsSync(abs)) {
      zip.addLocalFile(abs, '');
    }
  }
  const buf = zip.toBuffer();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="ESTOQUE_TEC_MOVIMENTACAO_GitHub_EXE.zip"');
  res.send(buf);
});

// Global Audit Log (Estoque + Oficina + Inventario + Sistema)
app.get('/api/audit-logs', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const moduleFilter = String(req.query.module || '').trim().toUpperCase();
  const userFilter = String(req.query.user || '').trim().toLowerCase();
  const rgFilter = String(req.query.rg || '').trim().toLowerCase();
  const fromDate = String(req.query.from || '').trim();
  const toDate = String(req.query.to || '').trim();
  const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));

  const auditRows = db
    .prepare('SELECT id, module, action, entity_rg as rg, entity_id, summary, details_json, user_name, created_at FROM audit_logs ORDER BY id DESC LIMIT 400')
    .all() as Array<Record<string, unknown>>;

  const movementRows = db
    .prepare("SELECT id, 'ESTOQUE' as module, action_type as action, equipment_rg as rg, '' as entity_id, summary, details_json, user_name, created_at FROM movement_logs ORDER BY id DESC LIMIT 300")
    .all() as Array<Record<string, unknown>>;

  const combined = [...auditRows, ...movementRows].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );

  const filtered = combined.filter((row) => {
    if (moduleFilter && moduleFilter !== 'TODOS' && String(row.module || '').toUpperCase() !== moduleFilter) return false;
    if (userFilter && !String(row.user_name || '').toLowerCase().includes(userFilter)) return false;
    if (rgFilter && !String(row.rg || '').toLowerCase().includes(rgFilter)) return false;
    if (fromDate && String(row.created_at || '').slice(0, 10) < fromDate) return false;
    if (toDate && String(row.created_at || '').slice(0, 10) > toDate) return false;
    if (q) {
      const hay = `${row.module} ${row.action} ${row.rg} ${row.summary} ${row.user_name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  res.json({ logs: filtered.slice(0, limit), total: filtered.length });
});

// Operational Alerts (overdue OS, low stock parts, prolonged maintenance equipments)
app.get('/api/alerts', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (_req, res) => {
  const db = getDb();
  let maintenanceAlertDays = 7;
  let lowPartThreshold = 2;
  const cfgRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'alerts_config'").get() as
    | { value_json: string }
    | undefined;
  if (cfgRow) {
    try {
      const parsed = JSON.parse(cfgRow.value_json);
      if (Number(parsed?.maintenanceAlertDays) > 0) maintenanceAlertDays = Number(parsed.maintenanceAlertDays);
      if (Number(parsed?.lowPartThreshold) >= 0) lowPartThreshold = Number(parsed.lowPartThreshold);
    } catch {
      // default
    }
  }

  const nowMs = Date.now();
  const todayIso = getTodayIsoSp();

  // 1. Overdue OS in Oficina
  const overdueOs: Array<{ id: string; osOrcamento: string; rg: string; marca: string; modelo: string; situacao: string; reason: string }> = [];
  let lowParts: Array<{ name: string; quantity?: number; reason: string }> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const orders = JSON.parse(ordersRow.value_json);
      if (Array.isArray(orders)) {
        for (const raw of orders) {
          const o = raw as Record<string, unknown>;
          const concl = String(o.statusOS || '').toUpperCase().includes('CONCLU') || Boolean(o.dataConclusao);
          if (concl) continue;
          const prev = String(o.previsaoEntrega || o.dataPrevisao || '').trim();
          const dataAv = String(o.dataAvaliacao || '').trim();
          let isOverdue = false;
          let reason = '';
          if (prev && /^\d{4}-\d{2}-\d{2}$/.test(prev) && prev < todayIso) {
            isOverdue = true;
            reason = `Previsão vencida (${prev})`;
          } else if (dataAv && /^\d{4}-\d{2}-\d{2}$/.test(dataAv)) {
            const ageDays = Math.floor((nowMs - new Date(dataAv).getTime()) / (86400 * 1000));
            if (ageDays > maintenanceAlertDays) {
              isOverdue = true;
              reason = `Aberta há ${ageDays} dias`;
            }
          }
          if (isOverdue) {
            overdueOs.push({
              id: String(o.id || ''),
              osOrcamento: String(o.osOrcamento || ''),
              rg: String(o.rg || ''),
              marca: String(o.marca || ''),
              modelo: String(o.modelo || ''),
              situacao: String(o.situacao || ''),
              reason,
            });
          }
        }
      }
    } catch {
      // ignore invalid json
    }
  }

  // Check Oficina config/parts inventory for low stock parts if quantities stored in config or parts catalog
  const partsCatalogRows = db
    .prepare("SELECT name, metadata_json FROM catalogs WHERE catalog_type IN ('PECA', 'PECA_ESTOQUE') AND is_active = 1")
    .all() as Array<{ name: string; metadata_json: string }>;
  for (const p of partsCatalogRows) {
    try {
      const meta = JSON.parse(p.metadata_json || '{}');
      const qty = Number(meta.quantidade ?? meta.qty);
      const minQty = Number(meta.minimo ?? lowPartThreshold);
      if (!Number.isNaN(qty) && qty <= minQty) {
        lowParts.push({ name: p.name, quantity: qty, reason: `Saldo ${qty} (mín. ${minQty})` });
      }
    } catch {
      // ignore
    }
  }
  try {
    const wpLowRows = db
      .prepare(
        `SELECT name, code, quantity, min_stock, address_code FROM workshop_parts
         WHERE to_identify = 0 AND quantity <= min_stock
         ORDER BY quantity ASC, name ASC LIMIT 50`
      )
      .all() as Array<{ name: string; code: string; quantity: number; min_stock: number; address_code: string }>;
    for (const wp of wpLowRows) {
      const label = wp.code ? `${wp.name} (${wp.code})` : wp.name;
      const loc = wp.address_code ? ` · ${wp.address_code}` : '';
      lowParts.push({
        name: label,
        quantity: wp.quantity,
        reason: `Saldo ${wp.quantity} (mín. ${wp.min_stock})${loc}`,
      });
    }
  } catch {
    // ignore
  }

  // 2. Equipments in Maintenance > X days
  const maintRows = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, status, condicao, updated_at, data_estoque
      FROM equipments
      WHERE is_active = 1 AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
    `)
    .all() as Array<Record<string, unknown>>;

  const prolongedMaintenance: Array<{ rg: string; cdd: string; logomarca: string; modelo: string; days: number }> = [];
  for (const eq of maintRows) {
    const refDate = String(eq.updated_at || '');
    const t = refDate ? new Date(refDate).getTime() : 0;
    const days = t ? Math.floor((nowMs - t) / (86400 * 1000)) : 0;
    if (days >= maintenanceAlertDays) {
      prolongedMaintenance.push({
        rg: String(eq.rg),
        cdd: String(eq.cdd || ''),
        logomarca: String(eq.logomarca || ''),
        modelo: String(eq.modelo || ''),
        days,
      });
    }
  }

  // 3. Pending inventory review & unresolved Log Smart imports
  const pendingReviewScans = (
    db.prepare("SELECT COUNT(*) as c FROM inventory_scans WHERE review_status = 'PARA_CONFERIR'").get() as { c: number }
  ).c;
  const pendingImportDiffs = (
    db.prepare("SELECT COUNT(*) as c FROM import_diffs WHERE resolution = 'PENDENTE'").get() as { c: number }
  ).c;

  let technicianActivities: Array<Record<string, unknown>> = [];
  let unreadTechnicianCount = 0;
  try {
    technicianActivities = db
      .prepare(
        'SELECT id, user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at FROM technician_activity_logs ORDER BY id DESC LIMIT 40'
      )
      .all() as Array<Record<string, unknown>>;
    unreadTechnicianCount = (
      db.prepare('SELECT COUNT(*) as c FROM technician_activity_logs WHERE is_read = 0').get() as { c: number }
    ).c;
  } catch {
    technicianActivities = [];
    unreadTechnicianCount = 0;
  }

  const awaitingConferenceOrders: Array<{
    id: string;
    osOrcamento: string;
    rg: string;
    marca: string;
    modelo: string;
    finishedBy: string;
    finishedAt: string;
    obs: string;
    origin?: string;
  }> = [];
  try {
    const state = getOficinaStateRows(db);
    for (const rawOrd of state.orders) {
      const o = rawOrd as Record<string, unknown>;
      if (o.concluidoManual || o.conferido) continue;
      const sit = `${String(o.situacaoAtual || '')} ${String(o.statusOS || '')}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      if (sit.includes('CONFERENCIA') || Boolean(String(o.aguardandoConferenciaEm || '').trim())) {
        awaitingConferenceOrders.push({
          id: String(o.id || ''),
          osOrcamento: String(o.osOrcamento || ''),
          rg: String(o.rg || ''),
          marca: String(o.marca || ''),
          modelo: String(o.modelo || ''),
          finishedBy: String(o.aguardandoConferenciaPor || o.tecnicoResponsavel || ''),
          finishedAt: String(o.aguardandoConferenciaEm || ''),
          obs: String(o.aguardandoConferenciaObs || ''),
          origin: String(o.aguardandoConferenciaOrigem || '') === 'ESCRITORIO' ? 'ESCRITORIO' : 'TECNICO',
        });
      }
    }
  } catch {
    // ignore
  }

  res.json({
    config: { maintenanceAlertDays, lowPartThreshold },
    overdueOs,
    awaitingConferenceOrders,
    lowParts,
    prolongedMaintenance,
    pendingReviewScans,
    pendingImportDiffs,
    technicianActivities,
    unreadTechnicianCount,
    totalAlerts:
      overdueOs.length +
      awaitingConferenceOrders.length +
      lowParts.length +
      prolongedMaintenance.length +
      (pendingReviewScans > 0 ? 1 : 0) +
      unreadTechnicianCount,
  });
});

app.post('/api/alerts/technician-read', authenticateMiddleware, requireAnyPermission(['edit_os', 'create_os', 'edit_stock', 'manage_settings']), (req: AuthenticatedRequest, res) => {
  const { id, all } = (req.body || {}) as { id?: number; all?: boolean };
  const db = getDb();
  if (all) {
    db.prepare('UPDATE technician_activity_logs SET is_read = 1 WHERE is_read = 0').run();
  } else if (id) {
    db.prepare('UPDATE technician_activity_logs SET is_read = 1 WHERE id = ?').run(Number(id));
  }
  broadcastSync('technician_activity', 'read', all ? 'all' : id ?? undefined, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/alerts/technician-log/:id', authenticateMiddleware, requireAnyPermission(['edit_os', 'create_os', 'edit_stock', 'manage_settings']), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  db.prepare('DELETE FROM technician_activity_logs WHERE id = ?').run(id);
  broadcastSync('technician_activity', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/alerts/technician-log', authenticateMiddleware, requireAnyPermission(['edit_os', 'create_os', 'edit_stock', 'manage_settings']), (req: AuthenticatedRequest, res) => {
  const mode = String(req.query.mode || 'read');
  const db = getDb();
  if (mode === 'all') {
    db.prepare('DELETE FROM technician_activity_logs').run();
  } else {
    db.prepare('DELETE FROM technician_activity_logs WHERE is_read = 1').run();
  }
  broadcastSync('technician_activity', 'clear', mode, req.user!.full_name);
  res.json({ ok: true });
});

// Global unified search across Active Stock, Exits, and Oficina OS
app.get('/api/global-search', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ equipments: [], exits: [], oficinaOrders: [] });
    return;
  }
  const db = getDb();
  const normQ = q
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const like = `%${normQ}%`;

  const equipments = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, patrimonio
      FROM equipments
      WHERE is_active = 1
        AND (NORM_PT(rg) LIKE ? OR NORM_PT(etiqueta) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(logomarca) LIKE ? OR NORM_PT(patrimonio) LIKE ? OR NORM_PT(os) LIKE ?)
      ORDER BY rg ASC
      LIMIT 20
    `)
    .all(like, like, like, like, like, like);

  const exits = db
    .prepare(`
      SELECT id, equipment_rg as rg, cdd, logomarca, modelo, exit_date, responsible, reason
      FROM exit_history
      WHERE NORM_PT(equipment_rg) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(responsible) LIKE ?
      ORDER BY exit_date DESC
      LIMIT 10
    `)
    .all(like, like, like);

  let oficinaOrders: Array<Record<string, unknown>> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const parsed = JSON.parse(ordersRow.value_json);
      if (Array.isArray(parsed)) {
        oficinaOrders = parsed
          .filter((raw) => {
            const o = raw as Record<string, unknown>;
            const hay = `${o.osOrcamento || ''} ${o.osReprocesso || ''} ${o.rg || ''} ${o.marca || ''} ${o.modelo || ''} ${o.cdd || ''} ${o.situacao || ''} ${o.resumoPecas || ''}`
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
            return hay.includes(normQ);
          })
          .slice(0, 20);
      }
    } catch {
      // ignore
    }
  }

  res.json({ equipments, exits, oficinaOrders });
});

// Backup & Restore routes
app.get('/api/backups', authenticateMiddleware, requirePermission('manage_backups'), (_req, res) => {
  const rows = getDb()
    .prepare('SELECT id, filename, size_bytes, backup_type, created_by, created_at, notes FROM backup_history ORDER BY created_at DESC')
    .all();
  res.json({ backups: rows });
});

app.get('/api/backups/location', authenticateMiddleware, requirePermission('manage_backups'), (_req, res) => {
  try {
    res.json({ directory: getBackupDirectory() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Não foi possível ler a pasta de backup.' });
  }
});

app.put('/api/backups/location', authenticateMiddleware, requirePermission('manage_backups'), (req, res) => {
  try {
    const directory = setBackupDirectory(String(req.body?.directory || ''));
    res.json({ ok: true, directory });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Pasta de backup inválida.' });
  }
});

app.post('/api/backups/create', authenticateMiddleware, requirePermission('manage_backups'), async (req: AuthenticatedRequest, res) => {
  try {
    const result = await createFullBackup(getDb(), 'MANUAL', req.user!.full_name, String(req.body?.notes || 'Backup manual'));
    broadcastSync('backups', 'create', result.filename, req.user!.full_name);
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao criar backup.' });
  }
});

app.get('/api/backups/:filename/download', authenticateMiddleware, requirePermission('manage_backups'), (req, res) => {
  const filename = path.basename(String(req.params.filename));
  const row = getDb()
    .prepare('SELECT filename, rel_path FROM backup_history WHERE filename = ? ORDER BY created_at DESC LIMIT 1')
    .get(filename) as { filename: string; rel_path: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
    return;
  }
  let abs: string;
  try {
    abs = resolveBackupHistoryPath(row.filename, row.rel_path);
  } catch {
    res.status(400).json({ error: 'Caminho de backup inválido.' });
    return;
  }
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
    return;
  }
  res.download(abs, filename);
});

app.post(
  '/api/backups/inspect',
  authenticateMiddleware,
  requirePermission('manage_backups'),
  uploadMemory.single('file'),
  (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Envie um arquivo .zip de backup.' });
      return;
    }
    try {
      res.json(inspectBackupZip(req.file.buffer));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backup inválido.' });
    }
  }
);

app.post(
  '/api/backups/restore',
  authenticateMiddleware,
  requirePermission('manage_backups'),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Envie o arquivo .zip para restaurar.' });
      return;
    }
    try {
      const result = await restoreFromBackupBuffer(req.file.buffer, req.user!.full_name);
      broadcastSync('backups', 'restore', 'full', req.user!.full_name);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na restauração do backup.' });
    }
  }
);

// ==================== OFICINA (OS) & INTEGRACAO COM ESTOQUE ====================

function sanitizeOficinaPart(value: string): string {
  return String(value || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
}

function getOficinaStateRows(db: ReturnType<typeof getDb>) {
  const rows = db.prepare('SELECT key, value_json, updated_at FROM oficina_state').all() as Array<{
    key: string;
    value_json: string;
    updated_at: string;
  }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value_json;
  }
  const safeParse = <T,>(raw: string | undefined, fallback: T): T => {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  let initialized = safeParse<boolean>(map.initialized, false);
  let updatedAt = safeParse<number>(map.updatedAt, 0);
  let orders = safeParse<unknown[]>(map.orders, []);
  let parts = safeParse<string[]>(map.parts, []);
  let config = safeParse<Record<string, unknown> | null>(map.config, null);

  if (!initialized) {
    const legacyCandidates = [
      path.join(getTecPaths().root, 'oficina-db.json'),
      path.resolve(process.cwd(), 'data', 'oficina-db.json'),
    ];
    for (const candidate of legacyCandidates) {
      if (fs.existsSync(candidate)) {
        try {
          const rawLegacy = JSON.parse(fs.readFileSync(candidate, 'utf8'));
          if (rawLegacy && typeof rawLegacy === 'object') {
            initialized = Boolean(rawLegacy.initialized ?? true);
            updatedAt = Number(rawLegacy.updatedAt || Date.now());
            orders = Array.isArray(rawLegacy.orders) ? rawLegacy.orders : [];
            parts = Array.isArray(rawLegacy.parts) ? rawLegacy.parts : [];
            config = rawLegacy.config && typeof rawLegacy.config === 'object' ? rawLegacy.config : null;
            const now = new Date().toISOString();
            const upsert = db.prepare(`
              INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            `);
            upsert.run('initialized', JSON.stringify(initialized), now);
            upsert.run('updatedAt', JSON.stringify(updatedAt), now);
            upsert.run('orders', JSON.stringify(orders), now);
            upsert.run('parts', JSON.stringify(parts), now);
            upsert.run('config', JSON.stringify(config), now);
            break;
          }
        } catch {
          // ignore unreadable legacy file
        }
      }
    }
  }

  // Prefer normalized per-OS table `workshop_orders` when populated
  const orderRows = db
    .prepare('SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders ORDER BY rowid DESC')
    .all() as Array<{ id: string; version: number; data_json: string; updated_by: string; updated_at: string }>;

  if (orderRows.length > 0) {
    const parsedFromTable: unknown[] = [];
    for (const r of orderRows) {
      try {
        const obj = JSON.parse(r.data_json) as Record<string, unknown>;
        parsedFromTable.push({
          ...obj,
          id: r.id,
          version: Number(r.version || 1),
        });
      } catch {
        // skip corrupted row
      }
    }
    orders = parsedFromTable;
    initialized = true;
  }

  return { initialized, updatedAt, orders, parts, config };
}

function syncWorkshopOrdersMirror(db: ReturnType<typeof getDb>): { orders: Array<Record<string, unknown>>; updatedAt: number } {
  const rows = db
    .prepare('SELECT id, version, data_json FROM workshop_orders ORDER BY rowid DESC')
    .all() as Array<{ id: string; version: number; data_json: string }>;
  const orders: Array<Record<string, unknown>> = [];
  for (const r of rows) {
    try {
      const obj = JSON.parse(r.data_json) as Record<string, unknown>;
      orders.push({ ...obj, id: r.id, version: Number(r.version || 1) });
    } catch {
      // ignore
    }
  }
  const now = new Date().toISOString();
  const nextUpdatedAt = Date.now();
  const upsert = db.prepare(`
    INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `);
  upsert.run('initialized', JSON.stringify(true), now);
  upsert.run('updatedAt', JSON.stringify(nextUpdatedAt), now);
  upsert.run('orders', JSON.stringify(orders), now);
  return { orders, updatedAt: nextUpdatedAt };
}

function loadWorkshopOrderRow(
  db: ReturnType<typeof getDb>,
  oid: string
): { id: string; version: number; data_json: string; updated_by?: string; updated_at?: string } | undefined {
  const direct = db
    .prepare('SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders WHERE id = ?')
    .get(oid) as { id: string; version: number; data_json: string; updated_by: string; updated_at: string } | undefined;
  if (direct) return direct;
  try {
    const mirrorRow = db
      .prepare("SELECT value_json, updated_at FROM oficina_state WHERE key = 'orders'")
      .get() as { value_json: string; updated_at: string } | undefined;
    if (!mirrorRow?.value_json) return undefined;
    const parsed = JSON.parse(mirrorRow.value_json);
    if (!Array.isArray(parsed)) return undefined;
    const found = parsed.find((item) => item && typeof item === 'object' && String((item as Record<string, unknown>).id || '').trim() === oid) as
      | Record<string, unknown>
      | undefined;
    if (!found) return undefined;
    const ver = Math.max(1, Number(found.version || 1));
    const nowIso = mirrorRow.updated_at || new Date().toISOString();
    const normalized = { ...found, id: oid, version: ver };
    const dataJson = JSON.stringify(normalized);
    db.prepare(`
      INSERT OR IGNORE INTO workshop_orders (id, version, data_json, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(oid, ver, dataJson, String(found.lastTouchedBy || 'Sistema'), nowIso);
    return { id: oid, version: ver, data_json: dataJson, updated_by: String(found.lastTouchedBy || 'Sistema'), updated_at: nowIso };
  } catch {
    return undefined;
  }
}

function normalizeWorkshopRgKey(val: unknown): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/^0+/, '');
}

function isWorkshopOrderRowCompleted(order: Record<string, unknown>): boolean {
  if (typeof order.concluidoManual === 'boolean') return order.concluidoManual;
  const sit = String(order.situacaoAtual || '').trim().toUpperCase();
  const st = String(order.statusOS || '').trim().toUpperCase();
  return (
    sit === 'CONCLUIDO' ||
    sit === 'CONCLUÍDO' ||
    sit === 'CONCLUIDA' ||
    sit === 'CONCLUÍDA' ||
    sit === 'PRONTO PARA RETIRADA' ||
    st === 'ENCERRADA' ||
    st === 'OK' ||
    st === 'CONCLUIDO' ||
    st === 'CONCLUÍDO' ||
    st === 'CONCLUIDOS' ||
    st === 'CONCLUÍDOS'
  );
}

function findOpenWorkshopOrderRowByRg(
  db: ReturnType<typeof getDb>,
  rawRg: unknown
): { id: string; version: number; data_json: string; updated_by?: string; updated_at?: string } | undefined {
  const targetRg = normalizeWorkshopRgKey(rawRg);
  if (!targetRg) return undefined;
  const rows = db
    .prepare('SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders ORDER BY updated_at DESC')
    .all() as Array<{ id: string; version: number; data_json: string; updated_by: string; updated_at: string }>;
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.data_json) as Record<string, unknown>;
      if (normalizeWorkshopRgKey(parsed.rg) === targetRg && !isWorkshopOrderRowCompleted(parsed)) {
        return row;
      }
    } catch {
      // ignore malformed row
    }
  }
  try {
    const mirrorRow = db
      .prepare("SELECT value_json, updated_at FROM oficina_state WHERE key = 'orders'")
      .get() as { value_json: string; updated_at: string } | undefined;
    if (!mirrorRow?.value_json) return undefined;
    const parsedList = JSON.parse(mirrorRow.value_json);
    if (!Array.isArray(parsedList)) return undefined;
    const found = parsedList.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        normalizeWorkshopRgKey((item as Record<string, unknown>).rg) === targetRg &&
        !isWorkshopOrderRowCompleted(item as Record<string, unknown>)
    ) as Record<string, unknown> | undefined;
    if (!found || !String(found.id || '').trim()) return undefined;
    return loadWorkshopOrderRow(db, String(found.id).trim());
  } catch {
    return undefined;
  }
}

function buildInitialWorkshopOrderFromStock(
  db: ReturnType<typeof getDb>,
  rawRg: string,
  stockEquipment?: Record<string, unknown> | null,
  options?: { authorized?: boolean; defaultSituation?: string; defaultStatus?: string }
): Record<string, unknown> {
  const cleanRg = String(rawRg || stockEquipment?.rg || '').trim().slice(0, 60);
  const eq = cleanRg
    ? (db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as Record<string, unknown> | undefined)
    : undefined;
  const todayBr = getTodayBrSp();
  const nowIso = new Date().toISOString();
  const newId = `os-req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id: newId,
    version: 1,
    createdAt: nowIso,
    osOrcamento: '',
    osReprocesso: '',
    situacaoAtual: options?.defaultSituation || 'AGUARDANDO LIBERAÇÃO ADM',
    tipoManutencao: 'REPROCESSO',
    cdd: String(stockEquipment?.cdd || eq?.cdd || '').trim(),
    marca: String(stockEquipment?.logomarca || eq?.logomarca || '').trim(),
    rg: cleanRg || String(eq?.rg || '').trim(),
    modelo: String(stockEquipment?.modelo || eq?.modelo || '').trim(),
    referenciaAmbev: String(stockEquipment?.etiqueta || eq?.etiqueta || '').trim(),
    stockOrigin: true,
    dataEntradaEstoque: String(stockEquipment?.data_estoque || eq?.data_estoque || '').trim(),
    dataAvaliacao: todayBr,
    dataFinalizacao: '',
    dataPrevisao: '',
    previsaoEntrega: '',
    dataConclusao: '',
    statusOS: options?.defaultStatus || 'ABERTA / ENTRADA',
    valor: 0,
    tecnico: '',
    tecnicoResponsavel: '',
    autorizadoTecnico: Boolean(options?.authorized),
    recapOrcado: '',
    statusChecklist: 'PENDENTE',
    encerradoColdOrcamento: false,
    encerradoColdReprocesso: false,
    concluidoManual: false,
    checklistTecnico: [],
    parecerTecnico: '',
    observacoes: String(stockEquipment?.observacao || eq?.observacao || '').trim(),
    pecasSelecionadas: [],
    resumoPecas: '',
    pecasObservacao: '',
    temperaturaFinal: '',
    anexos: [],
    historico: [],
  };
}

app.get('/api/oficina/orders', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock']), (_req, res) => {
  const db = getDb();
  const state = getOficinaStateRows(db);
  res.json({ orders: state.orders, updatedAt: state.updatedAt });
});

function formatPrioritySealLabel(raw: unknown): string {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'URGENTE') return 'URGENTE';
  if (s === 'ANALISE_ANTIGOS') return 'ANÁLISE ANTIGOS';
  return 'PRIORIDADE';
}

function buildPriorityAssignedPayload(
  prevOrder: Record<string, unknown> | null | undefined,
  nextOrder: Record<string, unknown>,
  actor: { id: number; username: string; full_name: string }
): { summary: string; details: Record<string, unknown> } | null {
  const nextActive = Boolean(nextOrder.prioridadeTecnico) && !Boolean(nextOrder.concluidoManual);
  if (!nextActive) return null;
  const prevActive = Boolean(prevOrder?.prioridadeTecnico) && !Boolean(prevOrder?.concluidoManual);
  const nextSeal = String(nextOrder.prioridadeTecnicoSelo || '').trim().toUpperCase();
  const prevSeal = String(prevOrder?.prioridadeTecnicoSelo || '').trim().toUpperCase();
  const nextTargetId = nextOrder.prioridadeTecnicoUserId ?? null;
  const prevTargetId = prevOrder?.prioridadeTecnicoUserId ?? null;
  const nextTargetUser = String(nextOrder.prioridadeTecnicoUsername || '').trim();
  const prevTargetUser = String(prevOrder?.prioridadeTecnicoUsername || '').trim();
  const nextTargetName = String(nextOrder.prioridadeTecnicoNome || '').trim();
  const prevTargetName = String(prevOrder?.prioridadeTecnicoNome || '').trim();
  const nextObs = String(nextOrder.prioridadeTecnicoObs || '').trim();
  const prevObs = String(prevOrder?.prioridadeTecnicoObs || '').trim();

  const changed =
    !prevActive ||
    nextSeal !== prevSeal ||
    String(nextTargetId ?? '') !== String(prevTargetId ?? '') ||
    nextTargetUser !== prevTargetUser ||
    nextTargetName !== prevTargetName ||
    nextObs !== prevObs;
  if (!changed) return null;

  const orderId = String(nextOrder.id || '').trim();
  const rg = String(nextOrder.rg || '').trim();
  const osOrcamento = String(nextOrder.osOrcamento || '').trim();
  const sealLabel = formatPrioritySealLabel(nextSeal);
  const refParts = [rg ? `RG ${rg}` : '', osOrcamento ? `OS ${osOrcamento}` : ''].filter(Boolean).join(' · ');
  const summary = `${refParts ? `${refParts} — ` : ''}Prioridade (${sealLabel}) enviada por ${actor.full_name}${nextObs ? `: ${nextObs}` : ''}`;
  return {
    summary,
    details: {
      orderId,
      rg,
      osOrcamento,
      seal: nextSeal || 'PRIORIDADE',
      sealLabel,
      obs: nextObs,
      targetUserId: nextTargetId,
      targetUsername: nextTargetUser,
      targetName: nextTargetName,
      actorId: actor.id,
      actorUsername: actor.username,
    },
  };
}

app.post(
  '/api/oficina/orders',
  authenticateMiddleware,
  requireAnyPermission(['create_os', 'edit_os', 'import_os']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as { order?: Record<string, unknown> } & Record<string, unknown>;
    const rawOrder = (body.order && typeof body.order === 'object' ? body.order : body) as Record<string, unknown>;
    const oid = String(rawOrder.id || `os-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`).trim();
    if (!oid) {
      res.status(400).json({ error: 'ID da OS inválido.' });
      return;
    }
    const isAdmin = req.user!.role === 'ADMINISTRADOR';
    const perms = req.user!.permissions;
    const canCreateOs = isAdmin || perms.includes('create_os') || perms.includes('import_os');
    const canTechStockCreate = req.user!.role === 'TECNICO' && Boolean(rawOrder.stockOrigin);
    if (!canCreateOs && !canTechStockCreate) {
      res.status(403).json({ error: 'Sem permissão para criar novas ordens de serviço.' });
      return;
    }
    const canConcludeNow = isAdmin || perms.includes('conclude_os');
    if (isOrderConcludedState(rawOrder) && !canConcludeNow) {
      res.status(403).json({ error: 'Você não possui autorização para criar uma OS já concluída.' });
      return;
    }

    const db = getDb();
    const existing = db.prepare('SELECT id, version, data_json, updated_by, updated_at FROM workshop_orders WHERE id = ?').get(oid) as
      | { id: string; version: number; data_json: string; updated_by: string; updated_at: string }
      | undefined;
    if (existing) {
      res.status(409).json({
        error: 'Já existe uma OS cadastrada com este identificador.',
        code: 'VERSION_CONFLICT',
        serverVersion: existing.version,
        serverOrder: { ...JSON.parse(existing.data_json), id: existing.id, version: existing.version },
        updatedBy: existing.updated_by,
        updatedAt: existing.updated_at,
      });
      return;
    }

    const prevState = getOficinaStateRows(db);
    const prevOrders = Array.isArray(prevState.orders) ? (prevState.orders as Array<Record<string, unknown>>) : [];
    const prevCfg = prevState.config && typeof prevState.config === 'object' ? (prevState.config as Record<string, unknown>) : null;
    const enforceDupLock = prevCfg?.bloquearOsDuplicada !== false;
    const dupConflict = findBackendOrderDuplicateConflict(prevOrders, { ...rawOrder, id: oid }, { enforceDuplicateLock: enforceDupLock });
    if (dupConflict) {
      res.status(409).json({
        error: dupConflict.message,
        code: dupConflict.code,
        conflictOrder: dupConflict.conflictOrder,
      });
      return;
    }

    const now = new Date().toISOString();
    const savedOrder: Record<string, unknown> = { ...rawOrder, id: oid, version: 1 };
    const rg = String(savedOrder.rg || '').trim();
    const osLabel = String(savedOrder.osOrcamento || oid);
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, 1, ?, ?, ?)
      `).run(oid, JSON.stringify(savedOrder), req.user!.full_name, now);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_CRIADA',
        entityRg: rg,
        entityId: oid,
        summary: `OS ${osLabel} criada na Oficina${rg ? ` (RG ${rg})` : ''}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'create_order', oid, req.user!.full_name, {
      summary: `OS ${osLabel}${rg ? ` (RG ${rg})` : ''} cadastrada por ${req.user!.full_name}`,
      details: {
        orderId: oid,
        osOrcamento: osLabel,
        rg,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    const priorityPayload = buildPriorityAssignedPayload(null, savedOrder, req.user!);
    if (priorityPayload) {
      broadcastSync('oficina', 'priority_assigned', oid, req.user!.full_name, priorityPayload);
    }
    res.status(201).json({ ok: true, order: savedOrder, version: 1, updatedAt: nextUpdatedAt });
  }
);

function parseOficinaAttachmentTimeMs(val: unknown): number {
  const raw = String(val || '').trim();
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mergeLiveServerAttachmentsIntoAnexos(
  db: ReturnType<typeof getDb>,
  orderId: string,
  incomingAnexos: unknown
): Array<Record<string, unknown>> {
  const list = Array.isArray(incomingAnexos)
    ? incomingAnexos.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];
  const rows = db
    .prepare('SELECT slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments WHERE order_id = ?')
    .all(orderId) as Array<{
      slot: string;
      file_name: string;
      mime_type: string;
      size_bytes: number;
      uploaded_at: string;
    }>;

  if (rows.length === 0) return list;

  const bySlot = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    const slotKey = String(item.slot || '').trim().toUpperCase();
    if (!slotKey) continue;
    bySlot.set(slotKey, { ...item });
  }

  for (const row of rows) {
    const slotKey = String(row.slot || '').trim().toUpperCase();
    if (!slotKey) continue;
    const existing = bySlot.get(slotKey);
    const srvMs = parseOficinaAttachmentTimeMs(row.uploaded_at);
    const curMs = existing ? parseOficinaAttachmentTimeMs(existing.uploadedAt) : 0;
    const isPendingLocal = Boolean(existing?.pendingSync);
    if (!existing || (!isPendingLocal && srvMs >= curMs)) {
      bySlot.set(slotKey, {
        ...(existing || {}),
        slot: row.slot,
        fileName: row.file_name || String(existing?.fileName || `${orderId}_${row.slot}.jpg`),
        originalName: String(existing?.originalName || row.file_name || `${row.slot}.jpg`),
        mimeType: row.mime_type || String(existing?.mimeType || 'image/jpeg'),
        size: Number(row.size_bytes ?? existing?.size ?? 0),
        uploadedAt: row.uploaded_at || String(existing?.uploadedAt || ''),
        pendingSync: false,
        syncError: undefined,
      });
    }
  }

  return Array.from(bySlot.values());
}

function unlinkOficinaFileIfUnreferenced(
  db: ReturnType<typeof getDb>,
  relPath: string,
  excludeOrderId?: string,
  excludeSlot?: string
): void {
  const cleanRel = String(relPath || '').trim();
  if (!cleanRel) return;
  let refCount = 0;
  if (excludeOrderId && excludeSlot) {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ? AND NOT (order_id = ? AND slot = ?)')
      .get(cleanRel, excludeOrderId, excludeSlot) as { cnt: number } | undefined;
    refCount = Number(row?.cnt || 0);
  } else if (excludeOrderId) {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ? AND order_id != ?')
      .get(cleanRel, excludeOrderId) as { cnt: number } | undefined;
    refCount = Number(row?.cnt || 0);
  } else {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM oficina_attachments WHERE rel_path = ?')
      .get(cleanRel) as { cnt: number } | undefined;
    refCount = Number(row?.cnt || 0);
  }
  if (refCount > 0) return;
  try {
    const abs = resolveSafeSubpath(getOficinaImagesDirectory(), cleanRel);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch {
    // ignore missing/unreadable file
  }
}

app.put(
  '/api/oficina/orders/:id',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'reopen_os']),
  (req: AuthenticatedRequest, res) => {
    const oid = String(req.params.id || '').trim();
    if (!oid) {
      res.status(400).json({ error: 'ID da OS obrigatório.' });
      return;
    }
    const body = (req.body || {}) as {
      order?: Record<string, unknown>;
      expectedVersion?: number;
      forceOverwrite?: boolean;
    };
    const incomingOrder = (body.order && typeof body.order === 'object' ? body.order : body) as Record<string, unknown>;
    const expectedVersion =
      typeof body.expectedVersion === 'number'
        ? body.expectedVersion
        : typeof incomingOrder.version === 'number'
          ? incomingOrder.version
          : undefined;
    const forceOverwrite = Boolean(body.forceOverwrite);

    const db = getDb();
    const existing = loadWorkshopOrderRow(db, oid);

    const isAdmin = req.user!.role === 'ADMINISTRADOR';
    const perms = req.user!.permissions;
    const canCreateNow = isAdmin || perms.includes('create_os') || perms.includes('import_os');
    const canEditNow = isAdmin || perms.includes('edit_os');
    const canConcludeNow = isAdmin || perms.includes('conclude_os');
    const canReopenNow = isAdmin || perms.includes('reopen_os');

    if (!existing && !canCreateNow && !(req.user!.role === 'TECNICO' && Boolean(incomingOrder.stockOrigin))) {
      res.status(403).json({ error: 'Sem permissão para criar novas ordens de serviço.' });
      return;
    }

    if (
      existing &&
      expectedVersion !== undefined &&
      Number(existing.version) !== Number(expectedVersion) &&
      !forceOverwrite
    ) {
      let serverOrder: Record<string, unknown> = { id: existing.id, version: existing.version };
      try {
        serverOrder = { ...JSON.parse(existing.data_json), id: existing.id, version: existing.version };
      } catch {
        // fallback
      }
      res.status(409).json({
        error: `Esta OS foi alterada por ${existing.updated_by || 'outro usuário'} enquanto você editava. Nada do que você digitou foi perdido.`,
        code: 'VERSION_CONFLICT',
        serverVersion: Number(existing.version),
        serverOrder,
        updatedBy: existing.updated_by,
        updatedAt: existing.updated_at,
      });
      return;
    }

    const prevParsed = existing ? (() => { try { return JSON.parse(existing.data_json) as Record<string, unknown>; } catch { return {}; } })() : {};
    if (existing && String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && isOrderLockedForTechnicianState(prevParsed)) {
      res.status(403).json({
        error: getTechnicianLockReasonMessage(prevParsed),
      });
      return;
    }
    const wasConcl = existing ? isOrderConcludedState(prevParsed) : false;
    const isConcl = isOrderConcludedState(incomingOrder);
    if (!wasConcl && isConcl && !canConcludeNow) {
      res.status(403).json({ error: 'Você não possui autorização para concluir OS. Use o botão "Terminei" para enviar para conferência.' });
      return;
    }
    if (wasConcl && !isConcl && !canReopenNow) {
      res.status(403).json({ error: 'Você não possui autorização para reabrir OS concluída.' });
      return;
    }
    if (existing && !canEditNow && !((!wasConcl && isConcl && canConcludeNow) || (wasConcl && !isConcl && canReopenNow))) {
      res.status(403).json({ error: 'Sem permissão para editar ordens de serviço.' });
      return;
    }

    const prevState = getOficinaStateRows(db);
    const prevOrders = Array.isArray(prevState.orders) ? (prevState.orders as Array<Record<string, unknown>>) : [];
    const prevCfg = prevState.config && typeof prevState.config === 'object' ? (prevState.config as Record<string, unknown>) : null;
    const enforceDupLock = prevCfg?.bloquearOsDuplicada !== false;
    const dupConflict = findBackendOrderDuplicateConflict(prevOrders, { ...incomingOrder, id: oid }, { enforceDuplicateLock: enforceDupLock });
    if (dupConflict) {
      res.status(409).json({
        error: dupConflict.message,
        code: dupConflict.code,
        conflictOrder: dupConflict.conflictOrder,
      });
      return;
    }

    const now = new Date().toISOString();
    const stamp = getNowBrSp();
    const nextVersion = existing ? Number(existing.version) + 1 : 1;
    const isTechActor = String(req.user!.role || '').trim().toUpperCase() === 'TECNICO';
    let preparedOrder: Record<string, unknown> = isTechActor
      ? sanitizeTechnicianOrderMutation(existing ? prevParsed : null, incomingOrder, req.user!.full_name, stamp)
      : { ...incomingOrder };

    // When office/admin assigns a technician to an order that has no explicit authorization yet, auto-authorize it and record metadata
    if (
      !isTechActor &&
      preparedOrder.autorizadoTecnico === undefined &&
      String(preparedOrder.tecnicoResponsavel || '').trim() &&
      !String(prevParsed.tecnicoResponsavel || '').trim()
    ) {
      preparedOrder = {
        ...preparedOrder,
        autorizadoTecnico: true,
        autorizadoPor: req.user!.full_name,
        autorizadoEm: stamp,
      };
    }

    const becameWaitingTrocaPeca =
      isOrderWaitingTrocaPecaApprovalState(preparedOrder) &&
      !isOrderWaitingTrocaPecaApprovalState(prevParsed);
    if (becameWaitingTrocaPeca) {
      const prevHist = Array.isArray(preparedOrder.historico) ? preparedOrder.historico : [];
      preparedOrder = {
        ...preparedOrder,
        historico: [
          ...prevHist,
          {
            at: stamp,
            action: `Parecer "TROCA DE PEÇA" registrado por ${req.user!.full_name}`,
            detail: 'OS bloqueada automaticamente aguardando aprovação do ADM.',
          },
        ],
      };
    }

    const savedOrder: Record<string, unknown> = {
      ...preparedOrder,
      id: oid,
      version: nextVersion,
      anexos: mergeLiveServerAttachmentsIntoAnexos(db, oid, preparedOrder.anexos),
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(savedOrder), req.user!.full_name, now);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const rg = String(savedOrder.rg || '').trim();
      const osLabel = String(savedOrder.osOrcamento || oid);
      recordAuditLog(db, {
        module: 'OFICINA',
        action: existing ? (!wasConcl && isConcl ? 'OS_CONCLUIDA' : wasConcl && !isConcl ? 'OS_REABERTA' : 'OS_EDITADA') : 'OS_CRIADA',
        entityRg: rg,
        entityId: oid,
        summary: `OS ${osLabel} ${existing ? `atualizada (v${nextVersion})` : 'criada'}${rg ? ` (RG ${rg})` : ''}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'update_order', oid, req.user!.full_name);
    if (becameWaitingTrocaPeca) {
      const rgLabel = String(savedOrder.rg || '').trim();
      const osLabel = String(savedOrder.osOrcamento || oid);
      broadcastSync('oficina', 'troca_peca_pending', oid, req.user!.full_name, {
        summary: `OS ${osLabel}${rgLabel ? ` (RG ${rgLabel})` : ''} marcou TROCA DE PEÇA e aguarda aprovação do ADM`,
        details: { orderId: oid, rg: rgLabel, osOrcamento: osLabel, actorId: req.user!.id },
      });
    }
    const priorityPayload = buildPriorityAssignedPayload(prevParsed, savedOrder, req.user!);
    if (priorityPayload) {
      broadcastSync('oficina', 'priority_assigned', oid, req.user!.full_name, priorityPayload);
    }
    res.json({ ok: true, order: savedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  }
);

app.post(
  '/api/oficina/orders/merge',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'delete_os']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode unificar Ordens de Serviço.' });
      return;
    }
    const body = (req.body || {}) as {
      targetId?: string;
      sourceId?: string;
      mergedOrder?: Record<string, unknown>;
    };
    const targetId = String(body.targetId || '').trim();
    const sourceId = String(body.sourceId || '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Informe a OS principal (targetId) para unificação.' });
      return;
    }
    if (sourceId && sourceId === targetId) {
      res.status(400).json({ error: 'A OS principal e a OS duplicada não podem ser a mesma.' });
      return;
    }

    const db = getDb();
    const targetRow = db
      .prepare('SELECT id, version, data_json FROM workshop_orders WHERE id = ?')
      .get(targetId) as { id: string; version: number; data_json: string } | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'OS principal não encontrada no servidor.' });
      return;
    }

    let targetParsed: Record<string, unknown> = {};
    try {
      targetParsed = JSON.parse(targetRow.data_json) as Record<string, unknown>;
    } catch {
      targetParsed = {};
    }

    const sourceRow = sourceId
      ? (db.prepare('SELECT id, version, data_json FROM workshop_orders WHERE id = ?').get(sourceId) as
          | { id: string; version: number; data_json: string }
          | undefined)
      : undefined;
    let sourceParsed: Record<string, unknown> | null = null;
    if (sourceRow) {
      try {
        sourceParsed = JSON.parse(sourceRow.data_json) as Record<string, unknown>;
      } catch {
        sourceParsed = {};
      }
    }

    const incomingMerged = body.mergedOrder && typeof body.mergedOrder === 'object' ? { ...body.mergedOrder } : { ...targetParsed };
    const targetRgNorm = normalizeOrderRgKey(targetParsed.rg);
    const sourceRgNorm = normalizeOrderRgKey(sourceParsed?.rg ?? incomingMerged.rg);
    if (targetRgNorm && sourceRgNorm && targetRgNorm !== sourceRgNorm) {
      res.status(400).json({ error: 'Não é permitido unificar chamados de RGs diferentes.' });
      return;
    }

    const isAdmin = req.user!.role === 'ADMINISTRADOR';
    const perms = req.user!.permissions;
    const wasConcl = isOrderConcludedState(targetParsed);
    const isConcl = isOrderConcludedState(incomingMerged);
    if (!wasConcl && isConcl && !(isAdmin || perms.includes('conclude_os'))) {
      res.status(403).json({ error: 'Sem permissão para concluir a OS durante a unificação.' });
      return;
    }
    if (wasConcl && !isConcl && !(isAdmin || perms.includes('reopen_os'))) {
      res.status(403).json({ error: 'Sem permissão para reabrir OS concluída durante a unificação.' });
      return;
    }

    // Do not keep legacy integratedSources array that resurrects removed duplicates later
    delete incomingMerged.integratedSources;

    const now = new Date().toISOString();
    const nextVersion = Number(targetRow.version || 1) + 1;
    const finalRg = String(incomingMerged.rg || targetParsed.rg || sourceParsed?.rg || '').trim();
    let transferredAttachmentsCount = 0;
    let nextUpdatedAt = Date.now();
    let savedOrder: Record<string, unknown> = { ...incomingMerged, id: targetId, rg: finalRg, version: nextVersion };

    const tx = db.transaction(() => {
      // Transfer server-side attachments from sourceId to targetId, keeping newest per slot
      const targetAttRows = db
        .prepare('SELECT id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by, rel_path FROM oficina_attachments WHERE order_id = ?')
        .all(targetId) as Array<{
          id: number;
          slot: string;
          file_name: string;
          mime_type: string;
          size_bytes: number;
          uploaded_at: string;
          rg: string;
          uploaded_by: string;
          rel_path: string;
        }>;
      const targetBySlot = new Map(targetAttRows.map((r) => [String(r.slot || '').toUpperCase(), r]));

      if (sourceId) {
        const sourceAtts = db
          .prepare('SELECT id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by, rel_path FROM oficina_attachments WHERE order_id = ?')
          .all(sourceId) as Array<{
            id: number;
            slot: string;
            file_name: string;
            mime_type: string;
            size_bytes: number;
            uploaded_at: string;
            rg: string;
            uploaded_by: string;
            rel_path: string;
          }>;

        for (const att of sourceAtts) {
          const slotKey = String(att.slot || '').toUpperCase();
          const targetAtt = targetBySlot.get(slotKey);
          if (!targetAtt) {
            db.prepare('UPDATE oficina_attachments SET order_id = ?, rg = ? WHERE id = ?').run(
              targetId,
              finalRg || att.rg || '',
              att.id
            );
            targetBySlot.set(slotKey, att);
            transferredAttachmentsCount += 1;
          } else {
            const srcMs = parseOficinaAttachmentTimeMs(att.uploaded_at);
            const tgtMs = parseOficinaAttachmentTimeMs(targetAtt.uploaded_at);
            if (srcMs > tgtMs) {
              db.prepare('DELETE FROM oficina_attachments WHERE id = ?').run(targetAtt.id);
              if (targetAtt.rel_path && targetAtt.rel_path !== att.rel_path) {
                unlinkOficinaFileIfUnreferenced(db, targetAtt.rel_path);
              }
              db.prepare('UPDATE oficina_attachments SET order_id = ?, rg = ? WHERE id = ?').run(
                targetId,
                finalRg || att.rg || '',
                att.id
              );
              targetBySlot.set(slotKey, att);
              transferredAttachmentsCount += 1;
            } else {
              db.prepare('DELETE FROM oficina_attachments WHERE id = ?').run(att.id);
              if (att.rel_path && att.rel_path !== targetAtt.rel_path) {
                unlinkOficinaFileIfUnreferenced(db, att.rel_path);
              }
            }
          }
        }
      }

      savedOrder = {
        ...savedOrder,
        anexos: mergeLiveServerAttachmentsIntoAnexos(db, targetId, savedOrder.anexos),
      };

      db.prepare(`
        UPDATE workshop_orders
        SET version = ?, data_json = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(nextVersion, JSON.stringify(savedOrder), req.user!.full_name, now, targetId);

      if (sourceRow) {
        db.prepare('DELETE FROM workshop_orders WHERE id = ?').run(sourceId);
      }

      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const targetLabel = String(savedOrder.osOrcamento || targetId);
      const sourceLabel = String(sourceParsed?.osOrcamento || sourceId || 'rascunho');
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_UNIFICADA',
        entityRg: finalRg,
        entityId: targetId,
        summary: `Chamado duplicado (${sourceLabel}) unificado na OS ${targetLabel}${finalRg ? ` (RG ${finalRg})` : ''}${transferredAttachmentsCount > 0 ? ` · ${transferredAttachmentsCount} anexo(s) transferido(s)` : ''}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();

    broadcastSync('oficina', 'merge_order', targetId, req.user!.full_name);
    res.json({
      ok: true,
      order: savedOrder,
      removedSourceId: sourceRow ? sourceId : null,
      transferredAttachmentsCount,
      updatedAt: nextUpdatedAt,
    });
  }
);

app.delete(
  '/api/oficina/orders/:id',
  authenticateMiddleware,
  requirePermission('delete_os'),
  (req: AuthenticatedRequest, res) => {
    const oid = String(req.params.id || '').trim();
    if (!oid) {
      res.status(400).json({ error: 'ID da OS obrigatório.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT id, data_json FROM workshop_orders WHERE id = ?').get(oid) as
      | { id: string; data_json: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    let prevObj: Record<string, unknown> = {};
    try {
      prevObj = JSON.parse(existing.data_json) as Record<string, unknown>;
    } catch {
      // ignore
    }
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM workshop_orders WHERE id = ?').run(oid);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_EXCLUIDA',
        entityRg: String(prevObj.rg || ''),
        entityId: oid,
        summary: `OS ${String(prevObj.osOrcamento || oid)} excluída da Oficina`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'delete_order', oid, req.user!.full_name);
    res.json({ ok: true, updatedAt: nextUpdatedAt });
  }
);

const handleTechFinishOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    const body = (req.body || {}) as { orderId?: string; obs?: string; order?: Record<string, unknown> };
    const rawParamId = String(req.params.id || '').trim();
    const rawBodyId = String(body.orderId || body.order?.id || '').trim();
    const candidateId = rawParamId || rawBodyId;
    const obs = String(body.obs || '').trim().slice(0, 600);
    const db = getDb();

    let existing =
      candidateId && !candidateId.startsWith('stock-virtual-')
        ? loadWorkshopOrderRow(db, candidateId)
        : undefined;
    if (!existing && body.order?.rg) {
      existing = findOpenWorkshopOrderRowByRg(db, body.order.rg);
    }

    const oid = existing?.id || (candidateId && !candidateId.startsWith('stock-virtual-') ? candidateId : `os-tech-${Date.now()}`);
    let current: Record<string, unknown> | null = null;
    if (existing) {
      try {
        current = JSON.parse(existing.data_json) as Record<string, unknown>;
      } catch {
        current = { id: oid };
      }
      if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && isOrderLockedForTechnicianState(current)) {
        res.status(403).json({
          error: getTechnicianLockReasonMessage(current),
        });
        return;
      }
      if (body.order && typeof body.order === 'object') {
        const mergeFields = [
          'parecerTecnico',
          'observacoes',
          'temperaturaFinal',
          'pecasSelecionadas',
          'pecasQuantidades',
          'pecasObservacoesMapa',
          'resumoPecas',
          'pecasObservacao',
          'checklistTecnico',
          'statusChecklist',
          'checklistPdfData',
          'anexos',
        ];
        for (const f of mergeFields) {
          if (body.order[f] !== undefined) {
            if (f === 'anexos' && !Array.isArray(body.order[f])) continue;
            current[f] = body.order[f];
          }
        }
      }
    } else if (body.order && typeof body.order === 'object') {
      current = { ...body.order, id: oid };
    }
    if (!current) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    if (
      String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' &&
      requiresTrocaPecaApprovalForTechnicianState(current)
    ) {
      res.status(403).json({
        error:
          'Esta OS já teve solicitação anterior de "TROCA DE PEÇA" e precisa de aprovação do ADM antes de continuar ou finalizar. Salve o parecer para solicitar aprovação administrativa.',
      });
      return;
    }

    const parecerRaw = String(current.parecerTecnico || '').trim();
    if (!parecerRaw) {
      res.status(400).json({ error: 'Obrigatório: marque ou digite o Parecer Técnico (pode ser "EM ANÁLISE") antes de salvar ou finalizar.' });
      return;
    }

    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const nextVersion = existing ? Number(existing.version) + 1 : 1;
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const wasReturned = Boolean(String(current.devolvidoAoTecnicoMotivo || '').trim() || String(current.devolvidoAoTecnicoEm || '').trim());
    const isInitialTrocaPeca =
      isParecerTrocaDePecaState(current.parecerTecnico) &&
      !Boolean(current.trocaPecaPedidoInicialEnviado) &&
      String(current.trocaPecaAprovacaoStatus || '').trim().toUpperCase() !== 'APROVADO';
    const partsResumo = String(current.resumoPecas || '').trim();
    const finishDetail = obs
      ? `${wasReturned ? 'Tratativa concluída · ' : isInitialTrocaPeca ? 'Pedido inicial de peças enviado · ' : ''}Aguardando conferência · Obs: ${obs}`
      : wasReturned
        ? 'Tratativa da devolução concluída · Enviada para Aguardando Conferência'
        : isInitialTrocaPeca
          ? `Pedido inicial de peças enviado pelo técnico${partsResumo ? ` (${partsResumo})` : ''}`
          : 'Enviada para Aguardando Conferência';
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: false, // NEVER concludes or touches stock!
      dataConclusao: '', // Never treat as legacy completed while waiting for Admin conference
      avaliacaoAntiga: false,
      bloqueado: false,
      aguardandoConferenciaPor: req.user!.full_name,
      aguardandoConferenciaEm: stamp,
      aguardandoConferenciaObs: obs,
      aguardandoConferenciaOrigem: 'TECNICO',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      motivoParada: '',
      motivoParadaDetalhe: '',
      motivoParadaPecaNome: '',
      motivoParadaEm: '',
      motivoParadaPor: '',
      devolvidoAoAdm: false,
      devolvidoAoTecnicoPor: '',
      devolvidoAoTecnicoEm: '',
      devolvidoAoTecnicoMotivo: '',
      solicitacaoAbertura: false,
      solicitacaoAberturaPor: '',
      solicitacaoAberturaEm: '',
      solicitacaoAberturaMotivo: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      ...(isParecerTrocaDePecaState(current.parecerTecnico)
        ? {
            trocaPecaPedidoInicialEnviado: true,
            trocaPecaPedidoInicialEm: String(current.trocaPecaPedidoInicialEm || stamp),
            trocaPecaPedidoInicialPor: String(current.trocaPecaPedidoInicialPor || req.user!.full_name),
          }
        : {}),
      ultimoEnvioTecnicoEm: stamp,
      ultimoEnvioTecnicoPor: req.user!.full_name,
      ultimoEnvioTecnicoTipo: isInitialTrocaPeca ? 'PEDIDO_PECA_CONCLUIDO' : 'CONCLUIDA',
      ultimoEnvioTecnicoResumo: isInitialTrocaPeca
        ? partsResumo
          ? `Pedido de peças: ${partsResumo}`
          : 'Pedido inicial de peças (Troca de Peça)'
        : obs || parecerRaw || 'Concluída pelo técnico',
      customTabId: '',
      pinnedTabId: 'tech_bench',
      tecnicoResponsavel: String(current.tecnicoResponsavel || '').trim() || req.user!.full_name,
      avaliado: true,
      avaliadoPor: String(current.avaliadoPor || '').trim() || req.user!.full_name,
      avaliadoEm: String(current.avaliadoEm || '').trim() || stamp,
      anexos: mergeLiveServerAttachmentsIntoAnexos(db, oid, current.anexos),
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: isInitialTrocaPeca
            ? `Técnico enviou pedido de peças ("Troca de Peça") — ${req.user!.full_name}`
            : `Técnico finalizou ("Terminei") — ${req.user!.full_name}`,
          detail: finishDetail,
        },
      ],
    };

    const rg = String(updatedOrder.rg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || oid);
    let nextUpdatedAt = Date.now();
    let techLogId: number | bigint = 0;
    const summaryText = `Técnico ${req.user!.full_name} finalizou a OS ${osLabel}${rg ? ` (RG ${rg})` : ''} — Aguardando conferência${obs ? `: ${obs}` : ''}`;

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const logRes = db.prepare(`
        INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at)
        VALUES (?, ?, 'CONFERENCIA', ?, ?, ?, ?, 0, ?)
      `).run(
        req.user!.id,
        req.user!.full_name,
        oid,
        rg,
        summaryText,
        JSON.stringify({ orderId: oid, osOrcamento: osLabel, rg, obs, finishedAt: stamp }),
        nowIso
      );
      techLogId = logRes.lastInsertRowid;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'TECNICO_TERMINOU',
        entityRg: rg,
        entityId: oid,
        summary: summaryText,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'conference_ready', oid, req.user!.full_name);
    broadcastSync('technician_activity', 'conference_ready', Number(techLogId) || oid, req.user!.full_name, {
      summary: summaryText,
      details: {
        orderId: oid,
        osOrcamento: osLabel,
        rg,
        actionType: 'CONFERENCIA',
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao finalizar OS para conferência: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao enviar OS para Aguardando Conferência.' });
  }
};

app.post(
  '/api/oficina/tech-finish',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleTechFinishOrder
);

app.post(
  '/api/oficina/orders/:id/tech-finish',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleTechFinishOrder
);

app.post(
  '/api/oficina/orders/:id/tech-undo',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({
        error: 'Após marcar "Terminei", apenas o escritório pode devolver ou reabrir a OS. Use "Solicitar Reabertura".',
      });
      return;
    }
    const oid = String(req.params.id || '').trim();
    const db = getDb();
    const existing = loadWorkshopOrderRow(db, oid);
    if (!existing) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const current = JSON.parse(existing.data_json) as Record<string, unknown>;
    if (Boolean(current.concluidoManual)) {
      res.status(400).json({ error: 'Esta OS já foi concluída e não pode ser desfeita.' });
      return;
    }
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const nextVersion = Number(existing.version) + 1;
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: false,
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      customTabId: '',
      pinnedTabId: 'tech_bench',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Envio para conferência desfeito por ${req.user!.full_name}`,
          detail: 'Voltou para EM CONSERTO',
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
      `).run(nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, oid);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'TECNICO_DESFEZ_TERMINEI',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `OS ${String(updatedOrder.osOrcamento || oid)} retornada para EM CONSERTO por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    const undoRg = String(updatedOrder.rg || '').trim();
    const undoOs = String(updatedOrder.osOrcamento || oid);
    broadcastSync('oficina', 'tech_undo', oid, req.user!.full_name, {
      summary: `${req.user!.full_name} desfez o envio para conferência da OS ${undoOs}${undoRg ? ` (RG ${undoRg})` : ''}`,
      details: {
        orderId: oid,
        osOrcamento: undoOs,
        rg: undoRg,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  }
);

function resolveOrSeedWorkshopOrderForAdmin(
  db: ReturnType<typeof getDb>,
  rawId: string,
  body: Record<string, unknown> | undefined,
  actorName: string
): {
  oid: string;
  current: Record<string, unknown>;
  nextVersion: number;
} | null {
  const safeBody = body && typeof body === 'object' ? body : {};
  const snapshot =
    safeBody.orderSnapshot && typeof safeBody.orderSnapshot === 'object'
      ? (safeBody.orderSnapshot as Record<string, unknown>)
      : null;
  const candidateId = String(rawId || safeBody.orderId || snapshot?.id || '').trim().slice(0, 120);
  const cleanRg = String(safeBody.rg || snapshot?.rg || '').trim().slice(0, 60);

  let existing =
    candidateId && !candidateId.startsWith('stock-virtual-')
      ? loadWorkshopOrderRow(db, candidateId)
      : undefined;
  if (!existing && cleanRg) {
    existing = findOpenWorkshopOrderRowByRg(db, cleanRg);
  }
  if (existing) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(existing.data_json) as Record<string, unknown>;
    } catch {
      parsed = { id: existing.id };
    }
    return {
      oid: existing.id,
      current: parsed,
      nextVersion: Math.max(1, Number(existing.version || 1)) + 1,
    };
  }
  if (snapshot) {
    const newOid =
      candidateId && !candidateId.startsWith('stock-virtual-')
        ? candidateId
        : cleanRg
          ? String(
              buildInitialWorkshopOrderFromStock(db, cleanRg, snapshot, {
                authorized: Boolean(snapshot.autorizadoTecnico),
              }).id
            )
          : `os-adm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    const seeded: Record<string, unknown> = {
      ...snapshot,
      id: newOid,
      version: Math.max(1, Number(snapshot.version || 1)),
      createdAt: String(snapshot.createdAt || nowIso),
    };
    db.prepare(`
      INSERT OR IGNORE INTO workshop_orders (id, version, data_json, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(newOid, Number(seeded.version || 1), JSON.stringify(seeded), actorName, nowIso);
    const reloaded = loadWorkshopOrderRow(db, newOid);
    if (reloaded) {
      return {
        oid: reloaded.id,
        current: JSON.parse(reloaded.data_json) as Record<string, unknown>,
        nextVersion: Math.max(1, Number(reloaded.version || 1)) + 1,
      };
    }
    return {
      oid: newOid,
      current: seeded,
      nextVersion: 2,
    };
  }
  return null;
}

const handleConcludeOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode concluir a OS.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawId = String(req.params.id || '').trim();
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const todayBr = getTodayBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: true,
      concluidoPor: req.user!.full_name,
      concluidoEm: stamp,
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      devolvidoAoTecnicoPor: '',
      devolvidoAoTecnicoEm: '',
      devolvidoAoTecnicoMotivo: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      dataFinalizacao: String(current.dataFinalizacao || '').trim() || todayBr,
      customTabId: '',
      pinnedTabId: 'completed',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `OS Concluída por ${req.user!.full_name}`,
          detail: 'Conferida e movida para Concluídas',
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_CONCLUIDA',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `OS ${String(updatedOrder.osOrcamento || oid)} concluída por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    const conclRg = String(updatedOrder.rg || '').trim();
    const conclOs = String(updatedOrder.osOrcamento || oid);
    broadcastSync('oficina', 'conclude_order', oid, req.user!.full_name, {
      summary: `OS ${conclOs}${conclRg ? ` (RG ${conclRg})` : ''} aprovada e concluída por ${req.user!.full_name}`,
      details: {
        orderId: oid,
        osOrcamento: conclOs,
        rg: conclRg,
        targetUserId: updatedOrder.prioridadeTecnicoUserId ?? null,
        targetUsername: String(updatedOrder.prioridadeTecnicoUsername || '').trim(),
        targetName: String(
          updatedOrder.aguardandoConferenciaPor ||
            updatedOrder.prioridadeTecnicoNome ||
            updatedOrder.tecnicoResponsavel ||
            ''
        ).trim(),
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao concluir OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao concluir OS.' });
  }
};

app.post(
  '/api/oficina/conclude',
  authenticateMiddleware,
  requirePermission('conclude_os'),
  handleConcludeOrder
);

app.post(
  '/api/oficina/orders/:id/conclude',
  authenticateMiddleware,
  requirePermission('conclude_os'),
  handleConcludeOrder
);

const handleReturnToTechOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode devolver a OS ao técnico.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawId = String(req.params.id || '').trim();
    const motivo = String(body.motivo || '').trim().slice(0, 500);
    if (!motivo) {
      res.status(400).json({ error: 'Informe o motivo para devolver a OS ao técnico.' });
      return;
    }
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: false,
      concluidoPor: '',
      concluidoEm: '',
      dataFinalizacao: '',
      dataConclusao: '',
      autorizadoTecnico: true,
      autorizadoPor: String(current.autorizadoPor || req.user!.full_name),
      autorizadoEm: String(current.autorizadoEm || stamp),
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      devolvidoAoTecnicoPor: req.user!.full_name,
      devolvidoAoTecnicoEm: stamp,
      devolvidoAoTecnicoMotivo: motivo,
      customTabId: '',
      pinnedTabId: 'tech_bench',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Devolvida ao técnico por ${req.user!.full_name}`,
          detail: `Motivo: ${motivo}`,
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_DEVOLVIDA_TECNICO',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `OS ${String(updatedOrder.osOrcamento || oid)} devolvida ao técnico por ${req.user!.full_name}: ${motivo}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    const retRg = String(updatedOrder.rg || '').trim();
    const retOs = String(updatedOrder.osOrcamento || oid);
    broadcastSync('oficina', 'return_to_tech', oid, req.user!.full_name, {
      summary: `OS ${retOs}${retRg ? ` (RG ${retRg})` : ''} devolvida ao técnico por ${req.user!.full_name}: ${motivo}`,
      details: {
        orderId: oid,
        osOrcamento: retOs,
        rg: retRg,
        motivo,
        targetUserId: updatedOrder.prioridadeTecnicoUserId ?? null,
        targetUsername: String(updatedOrder.prioridadeTecnicoUsername || '').trim(),
        targetName: String(
          current.aguardandoConferenciaPor ||
            updatedOrder.prioridadeTecnicoNome ||
            updatedOrder.tecnicoResponsavel ||
            ''
        ).trim(),
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao devolver OS ${String(req.params.id || '')} ao técnico: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao devolver OS ao técnico.' });
  }
};

app.post(
  '/api/oficina/return-to-tech',
  authenticateMiddleware,
  requirePermission('return_os_to_tech'),
  handleReturnToTechOrder
);

app.post(
  '/api/oficina/orders/:id/return-to-tech',
  authenticateMiddleware,
  requirePermission('return_os_to_tech'),
  handleReturnToTechOrder
);

app.post(
  '/api/oficina/orders/:id/request-reopen',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'reopen_os']),
  (req: AuthenticatedRequest, res) => {
    const oid = String(req.params.id || '').trim();
    const motivo = String(((req.body || {}) as { motivo?: string }).motivo || '').trim().slice(0, 500);
    if (!motivo) {
      res.status(400).json({ error: 'Informe o motivo para solicitar a reabertura da OS.' });
      return;
    }
    const db = getDb();
    const existing = loadWorkshopOrderRow(db, oid);
    if (!existing) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const current = JSON.parse(existing.data_json) as Record<string, unknown>;
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && Boolean(current.bloqueado)) {
      res.status(403).json({ error: getTechnicianLockReasonMessage(current) });
      return;
    }
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const nextVersion = Number(existing.version) + 1;
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      solicitacaoReabertura: true,
      solicitacaoReaberturaPor: req.user!.full_name,
      solicitacaoReaberturaEm: stamp,
      solicitacaoReaberturaMotivo: motivo,
      ultimoEnvioTecnicoEm: stamp,
      ultimoEnvioTecnicoPor: req.user!.full_name,
      ultimoEnvioTecnicoTipo: 'SOLICITACAO_REABERTURA',
      ultimoEnvioTecnicoResumo: motivo,
      ...(!isOrderConcludedState(current) ? { customTabId: '', pinnedTabId: 'tech_bench' } : {}),
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Solicitação de reabertura por ${req.user!.full_name}`,
          detail: `Motivo: ${motivo}`,
        },
      ],
    };
    const rg = String(updatedOrder.rg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || oid);
    const summaryText = `${req.user!.full_name} solicitou reabertura da OS ${osLabel}${rg ? ` (RG ${rg})` : ''}: ${motivo}`;
    let nextUpdatedAt = Date.now();
    let techLogId: number | bigint = 0;
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
      `).run(nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, oid);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const logRes = db.prepare(`
        INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at)
        VALUES (?, ?, 'REABERTURA', ?, ?, ?, ?, 0, ?)
      `).run(
        req.user!.id,
        req.user!.full_name,
        oid,
        rg,
        summaryText,
        JSON.stringify({ orderId: oid, osOrcamento: osLabel, rg, motivo, requestedAt: stamp }),
        nowIso
      );
      techLogId = logRes.lastInsertRowid;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'SOLICITACAO_REABERTURA',
        entityRg: rg,
        entityId: oid,
        summary: summaryText,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'reopen_requested', oid, req.user!.full_name, {
      summary: summaryText,
      details: {
        orderId: oid,
        osOrcamento: osLabel,
        rg,
        motivo,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    broadcastSync('technician_activity', 'reopen_requested', Number(techLogId) || oid, req.user!.full_name, {
      summary: summaryText,
      details: {
        orderId: oid,
        osOrcamento: osLabel,
        rg,
        motivo,
        actionType: 'REABERTURA',
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  }
);

const handleDismissReopenOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode dispensar solicitação de reabertura.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawId = String(req.params.id || '').trim();
    const motivo = String(body.motivo || '').trim().slice(0, 300);
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Solicitação de reabertura dispensada por ${req.user!.full_name}`,
          detail: motivo || 'OS mantida no status atual',
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'REABERTURA_DISPENSADA',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `Solicitação de reabertura da OS ${String(updatedOrder.osOrcamento || oid)} dispensada por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'reopen_dismissed', oid, req.user!.full_name);
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao dispensar reabertura da OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao dispensar solicitação de reabertura.' });
  }
};

app.post(
  '/api/oficina/dismiss-reopen',
  authenticateMiddleware,
  requireAnyPermission(['return_os_to_tech', 'reopen_os', 'edit_os', 'conclude_os', 'create_os']),
  handleDismissReopenOrder
);

app.post(
  '/api/oficina/orders/:id/dismiss-reopen',
  authenticateMiddleware,
  requireAnyPermission(['return_os_to_tech', 'reopen_os', 'edit_os', 'conclude_os', 'create_os']),
  handleDismissReopenOrder
);

app.post(
  '/api/oficina/orders/:id/notes',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  (req: AuthenticatedRequest, res) => {
    try {
      const oid = String(req.params.id || '').trim();
      const text = String(((req.body || {}) as { text?: string }).text || '').trim().slice(0, 600);
      if (!oid) {
        res.status(400).json({ error: 'ID da OS obrigatório para enviar recado.' });
        return;
      }
      if (!text) {
        res.status(400).json({ error: 'Digite uma mensagem antes de enviar o recado.' });
        return;
      }
      const db = getDb();
      const existing = loadWorkshopOrderRow(db, oid);
      if (!existing) {
        res.status(404).json({ error: 'OS não encontrada no servidor. Salve a OS antes de enviar um recado.' });
        return;
      }
      let current: Record<string, unknown>;
      try {
        current = JSON.parse(existing.data_json) as Record<string, unknown>;
      } catch {
        current = { id: oid };
      }
      const stamp = getNowBrSp();
      const nowIso = new Date().toISOString();
      const nextVersion = Math.max(1, Number(existing.version || 1)) + 1;
      const isTech = String(req.user!.role || '').toUpperCase() === 'TECNICO';
      if (isTech && Boolean(current.bloqueado)) {
        res.status(403).json({ error: getTechnicianLockReasonMessage(current) });
        return;
      }
      const side: 'TECH' | 'OFFICE' = isTech ? 'TECH' : 'OFFICE';
      const prevNotes = Array.isArray(current.recados) ? current.recados : [];
      const prevHist = Array.isArray(current.historico) ? current.historico : [];
      const newNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        at: stamp,
        createdAtIso: nowIso,
        authorName: req.user!.full_name,
        authorRole: req.user!.role,
        side,
        text,
      };
      const updatedOrder: Record<string, unknown> = {
        ...current,
        id: oid,
        version: nextVersion,
        recados: [...prevNotes, newNote],
        ...(side === 'OFFICE'
          ? { recadosLidosEscritorioEm: nowIso }
          : { recadosLidosTecnicoEm: nowIso }),
        historico: [
          ...prevHist,
          {
            at: stamp,
            action: `Recado (${side === 'TECH' ? 'Técnico' : 'Escritório'}) por ${req.user!.full_name}`,
            detail: text,
          },
        ],
      };
      let nextUpdatedAt = Date.now();
      const tx = db.transaction(() => {
        db.prepare(`
          UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
        `).run(nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, oid);
        nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
        recordAuditLog(db, {
          module: 'OFICINA',
          action: 'OS_RECADO',
          entityRg: String(updatedOrder.rg || ''),
          entityId: oid,
          summary: `Recado na OS ${String(updatedOrder.osOrcamento || updatedOrder.rg || oid)}: ${text.slice(0, 120)}`,
          userId: req.user!.id,
          userName: req.user!.full_name,
        });
      });
      tx();
      const noteRg = String(updatedOrder.rg || '').trim();
      const noteOs = String(updatedOrder.osOrcamento || oid);
      broadcastSync('oficina', 'note_added', oid, req.user!.full_name, {
        summary: `Recado de ${req.user!.full_name} na OS ${noteOs}${noteRg ? ` (RG ${noteRg})` : ''}: ${text.slice(0, 100)}`,
        details: {
          orderId: oid,
          osOrcamento: noteOs,
          rg: noteRg,
          side,
          text,
          actorId: req.user!.id,
          actorUsername: req.user!.username,
        },
      });
      res.json({ ok: true, order: updatedOrder, note: newNote, version: nextVersion, updatedAt: nextUpdatedAt });
    } catch (err) {
      writeSystemLog('ERROR', `Erro ao salvar recado na OS ${String(req.params.id || '')}: ${String(err)}`);
      res.status(500).json({ error: 'Não foi possível salvar o recado na OS. Tente novamente em instantes.' });
    }
  }
);

app.post(
  '/api/oficina/orders/:id/notes/read',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  (req: AuthenticatedRequest, res) => {
    try {
      const oid = String(req.params.id || '').trim();
      const db = getDb();
      const existing = loadWorkshopOrderRow(db, oid);
      if (!existing) {
        res.status(404).json({ error: 'OS não encontrada.' });
        return;
      }
      let current: Record<string, unknown>;
      try {
        current = JSON.parse(existing.data_json) as Record<string, unknown>;
      } catch {
        current = { id: oid };
      }
      const nowIso = new Date().toISOString();
      const isTech = String(req.user!.role || '').toUpperCase() === 'TECNICO';
      const updatedOrder: Record<string, unknown> = {
        ...current,
        id: oid,
        ...(isTech ? { recadosLidosTecnicoEm: nowIso } : { recadosLidosEscritorioEm: nowIso }),
      };
      let nextUpdatedAt = Date.now();
      const tx = db.transaction(() => {
        db.prepare(`
          UPDATE workshop_orders SET data_json = ?, updated_at = ? WHERE id = ?
        `).run(JSON.stringify(updatedOrder), nowIso, oid);
        nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      });
      tx();
      res.json({ ok: true, order: updatedOrder, updatedAt: nextUpdatedAt });
    } catch (err) {
      writeSystemLog('WARN', `Erro ao marcar recados como lidos na OS ${String(req.params.id || '')}: ${String(err)}`);
      res.status(500).json({ error: 'Falha ao atualizar status de leitura dos recados.' });
    }
  }
);

const handleAuthorizeOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode autorizar ou revogar a execução de uma OS.' });
      return;
    }
    const rawId = String(req.params.id || '').trim();
    const body = (req.body || {}) as {
      orderId?: string;
      rg?: string;
      orderSnapshot?: Record<string, unknown>;
      authorized?: boolean;
      tecnicoResponsavel?: string;
      prioridadeDiaData?: string;
    };
    const authorized = body.authorized !== false;
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body as Record<string, unknown>, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const nextTech =
      typeof body.tecnicoResponsavel === 'string'
        ? body.tecnicoResponsavel.trim()
        : String(current.tecnicoResponsavel || '');
    const nextPriorityDay =
      typeof body.prioridadeDiaData === 'string'
        ? body.prioridadeDiaData.trim().slice(0, 10)
        : String(current.prioridadeDiaData || '');
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      autorizadoTecnico: authorized,
      autorizadoPor: authorized ? req.user!.full_name : '',
      autorizadoEm: authorized ? stamp : '',
      tecnicoResponsavel: nextTech,
      ...(body.prioridadeDiaData !== undefined ? { prioridadeDiaData: nextPriorityDay } : {}),
      ...(authorized
        ? {
            solicitacaoAbertura: false,
            solicitacaoAberturaPor: '',
            solicitacaoAberturaEm: '',
            solicitacaoAberturaMotivo: '',
          }
        : {}),
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: authorized
            ? `OS autorizada para execução técnica por ${req.user!.full_name}`
            : `Autorização técnica revogada por ${req.user!.full_name}`,
          detail: nextTech ? `Responsável: ${nextTech}` : 'Fila geral autorizada',
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: authorized ? 'OS_AUTORIZADA_TECNICO' : 'OS_AUTORIZACAO_REVOGADA',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `${authorized ? 'OS autorizada' : 'Autorização revogada'} na OS ${String(updatedOrder.osOrcamento || updatedOrder.rg || oid)} por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', authorized ? 'order_authorized' : 'order_unauthorized', oid, req.user!.full_name, {
      summary: `${authorized ? 'OS liberada para execução' : 'Liberação removida'} por ${req.user!.full_name}: ${updatedOrder.osOrcamento ? `OS ${String(updatedOrder.osOrcamento)} · ` : ''}RG ${String(updatedOrder.rg || '-')}`,
      details: {
        orderId: oid,
        rg: String(updatedOrder.rg || ''),
        osOrcamento: String(updatedOrder.osOrcamento || ''),
        authorized,
        targetName: String(updatedOrder.tecnicoResponsavel || '').trim(),
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao autorizar OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao atualizar autorização da OS.' });
  }
};

app.post(
  '/api/oficina/authorize',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleAuthorizeOrder
);

app.post(
  '/api/oficina/orders/:id/authorize',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleAuthorizeOrder
);

const handleRequestOpenOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    const body = (req.body || {}) as {
      orderId?: string;
      rg?: string;
      motivo?: string;
      stockEquipment?: Record<string, unknown> | null;
    };
    const rawParamId = String(req.params.id || '').trim().slice(0, 120);
    const rawBodyId = String(body.orderId || '').trim().slice(0, 120);
    const candidateId = rawParamId || rawBodyId;
    const cleanRg = String(body.rg || body.stockEquipment?.rg || '').trim().slice(0, 60);
    const motivo = String(body.motivo || '').trim().slice(0, 400);
    const db = getDb();

    let existing =
      candidateId && !candidateId.startsWith('stock-virtual-')
        ? loadWorkshopOrderRow(db, candidateId)
        : undefined;
    if (!existing && cleanRg) {
      existing = findOpenWorkshopOrderRowByRg(db, cleanRg);
    }

    let oid = '';
    let current: Record<string, unknown> | null = null;
    let nextVersion = 1;

    if (existing) {
      oid = existing.id;
      current = JSON.parse(existing.data_json) as Record<string, unknown>;
      nextVersion = Math.max(1, Number(existing.version || 1)) + 1;
      if (
        isOrderAuthorizedForTechnicianState(current) &&
        !Boolean(current.bloqueado) &&
        !Boolean(current.solicitacaoAbertura)
      ) {
        res.status(400).json({ error: 'Esta OS já está liberada para execução técnica.' });
        return;
      }
    } else if (cleanRg || body.stockEquipment) {
      current = buildInitialWorkshopOrderFromStock(db, cleanRg, body.stockEquipment || null, {
        authorized: false,
        defaultSituation: 'AGUARDANDO LIBERAÇÃO ADM',
        defaultStatus: 'ABERTA / ENTRADA',
      });
      oid = String(current.id);
      nextVersion = 1;
    } else {
      res.status(404).json({ error: 'OS não encontrada para solicitar liberação.' });
      return;
    }

    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      autorizadoTecnico: Boolean(current.bloqueado) ? false : Boolean(current.autorizadoTecnico ?? false),
      solicitacaoAbertura: true,
      solicitacaoAberturaPor: req.user!.full_name,
      solicitacaoAberturaEm: stamp,
      solicitacaoAberturaMotivo: motivo || 'Solicitação de liberação pelo técnico',
      solicitacaoAberturaRecusadaEm: '',
      solicitacaoAberturaRecusadaPor: '',
      solicitacaoAberturaRecusadaMotivo: '',
      ultimoEnvioTecnicoEm: stamp,
      ultimoEnvioTecnicoPor: req.user!.full_name,
      ultimoEnvioTecnicoTipo: 'SOLICITACAO_ABERTURA',
      ultimoEnvioTecnicoResumo: motivo || 'Solicitação de liberação pelo técnico',
      customTabId: '',
      pinnedTabId: 'tech_bench',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Pedido de liberação enviado por ${req.user!.full_name}`,
          detail: motivo || 'Técnico pediu liberação da OS para iniciar atendimento',
        },
      ],
    };
    const rgLabel = String(updatedOrder.rg || cleanRg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || '').trim();
    const openSummary = `${req.user!.full_name} pediu liberação ${osLabel ? `da OS ${osLabel}` : 'da OS'}${rgLabel ? ` (RG ${rgLabel})` : ''}${motivo ? `: ${motivo.slice(0, 120)}` : ''}`;
    let nextUpdatedAt = Date.now();
    let techLogId: number | bigint = 0;
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const logRes = db.prepare(`
        INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at)
        VALUES (?, ?, 'SOLICITACAO_LIBERACAO', ?, ?, ?, ?, 0, ?)
      `).run(
        req.user!.id,
        req.user!.full_name,
        oid,
        rgLabel,
        openSummary,
        JSON.stringify({ orderId: oid, osOrcamento: osLabel, rg: rgLabel, motivo }),
        nowIso
      );
      techLogId = logRes.lastInsertRowid;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_SOLICITACAO_ABERTURA',
        entityRg: rgLabel,
        entityId: oid,
        summary: openSummary,
        details: { motivo },
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'open_requested', oid, req.user!.full_name, {
      summary: openSummary,
      details: {
        orderId: oid,
        rg: rgLabel,
        osOrcamento: osLabel,
        motivo,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    broadcastSync('technician_activity', 'open_requested', Number(techLogId) || oid, req.user!.full_name, {
      summary: openSummary,
      details: { orderId: oid, rg: rgLabel, osOrcamento: osLabel, actorId: req.user!.id, actorUsername: req.user!.username },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao solicitar abertura da OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao enviar solicitação de liberação.' });
  }
};

app.post(
  '/api/oficina/request-open',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleRequestOpenOrder
);

app.post(
  '/api/oficina/orders/:id/request-open',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleRequestOpenOrder
);

const handleRespondOpenRequest = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode aprovar ou recusar pedidos de liberação.' });
      return;
    }
    const rawId = String(req.params.id || '').trim();
    const body = (req.body || {}) as {
      orderId?: string;
      rg?: string;
      orderSnapshot?: Record<string, unknown>;
      approve?: boolean;
      motivo?: string;
      assignRequester?: boolean;
    };
    const approve = Boolean(body.approve);
    const motivo = String(body.motivo || '').trim().slice(0, 400);
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body as Record<string, unknown>, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const prevNotes = Array.isArray(current.recados) ? current.recados : [];
    const requester = String(current.solicitacaoAberturaPor || '').trim();
    const finalReason = motivo || (approve ? 'OS liberada pelo administrativo' : 'Pedido recusado pelo administrativo');
    const officeNote = {
      id: `note-open-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      at: stamp,
      createdAtIso: nowIso,
      authorName: req.user!.full_name,
      authorRole: req.user!.role,
      side: 'OFFICE' as const,
      text: approve ? `[LIBERAÇÃO APROVADA] ${finalReason}` : `[LIBERAÇÃO RECUSADA] ${finalReason}`,
    };
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      solicitacaoAbertura: false,
      solicitacaoAberturaPor: '',
      solicitacaoAberturaEm: '',
      solicitacaoAberturaMotivo: '',
      recados: [...prevNotes, officeNote],
      recadosLidosEscritorioEm: nowIso,
      ...(approve
        ? {
            autorizadoTecnico: true,
            autorizadoPor: req.user!.full_name,
            autorizadoEm: stamp,
            bloqueado: false,
            bloqueadoMotivo: '',
            solicitacaoAberturaRecusadaEm: '',
            solicitacaoAberturaRecusadaPor: '',
            solicitacaoAberturaRecusadaMotivo: '',
            ...(body.assignRequester && requester ? { tecnicoResponsavel: requester } : {}),
          }
        : {
            solicitacaoAberturaRecusadaEm: stamp,
            solicitacaoAberturaRecusadaPor: req.user!.full_name,
            solicitacaoAberturaRecusadaMotivo: finalReason,
          }),
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: approve
            ? `Pedido de liberação aprovado por ${req.user!.full_name}`
            : `Pedido de liberação recusado por ${req.user!.full_name}`,
          detail: approve
            ? `OS liberada para execução técnica${requester ? ` (solicitante: ${requester})` : ''}${motivo ? ` — ${motivo}` : ''}`
            : finalReason,
        },
      ],
    };
    const rgLabel = String(updatedOrder.rg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || '').trim();
    const targetName = requester || String(updatedOrder.tecnicoResponsavel || '').trim();
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: approve ? 'OS_ABERTURA_APROVADA' : 'OS_ABERTURA_RECUSADA',
        entityRg: rgLabel,
        entityId: oid,
        summary: `Pedido de liberação ${approve ? 'aprovado' : 'recusado'} na OS ${osLabel || rgLabel || oid} por ${req.user!.full_name}`,
        details: { motivo: finalReason, requester },
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', approve ? 'open_approved' : 'open_refused', oid, req.user!.full_name, {
      summary: approve
        ? `${req.user!.full_name} aprovou e liberou ${osLabel ? `a OS ${osLabel}` : 'a OS'}${rgLabel ? ` (RG ${rgLabel})` : ''} para execução`
        : `${req.user!.full_name} recusou a liberação ${osLabel ? `da OS ${osLabel}` : 'da OS'}${rgLabel ? ` (RG ${rgLabel})` : ''}: ${finalReason}`,
      details: {
        orderId: oid,
        rg: rgLabel,
        osOrcamento: osLabel,
        approve,
        motivo: finalReason,
        targetName,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao responder solicitação de abertura da OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao responder pedido de liberação.' });
  }
};

app.post(
  '/api/oficina/respond-open-request',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleRespondOpenRequest
);

app.post(
  '/api/oficina/orders/:id/respond-open-request',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleRespondOpenRequest
);

const handleReturnToAdmOrder = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    const body = (req.body || {}) as {
      orderId?: string;
      rg?: string;
      motivo?: string;
      stockEquipment?: Record<string, unknown> | null;
    };
    const rawParamId = String(req.params.id || '').trim().slice(0, 120);
    const rawBodyId = String(body.orderId || '').trim().slice(0, 120);
    const candidateId = rawParamId || rawBodyId;
    const cleanRg = String(body.rg || body.stockEquipment?.rg || '').trim().slice(0, 60);
    const motivo = String(body.motivo || '').trim().slice(0, 600);
    if (!motivo) {
      res.status(400).json({ error: 'Informe o motivo, dúvida ou problema para devolver a OS ao ADM.' });
      return;
    }
    const db = getDb();
    let existing =
      candidateId && !candidateId.startsWith('stock-virtual-')
        ? loadWorkshopOrderRow(db, candidateId)
        : undefined;
    if (!existing && cleanRg) {
      existing = findOpenWorkshopOrderRowByRg(db, cleanRg);
    }

    let oid = '';
    let current: Record<string, unknown> | null = null;
    let nextVersion = 1;
    if (existing) {
      oid = existing.id;
      current = JSON.parse(existing.data_json) as Record<string, unknown>;
      nextVersion = Math.max(1, Number(existing.version || 1)) + 1;
    } else if (cleanRg || body.stockEquipment) {
      current = buildInitialWorkshopOrderFromStock(db, cleanRg, body.stockEquipment || null, {
        authorized: false,
        defaultSituation: 'PENDENTE',
        defaultStatus: 'ABERTA / ENTRADA',
      });
      oid = String(current.id);
      nextVersion = 1;
    } else {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }

    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const prevNotes = Array.isArray(current.recados) ? current.recados : [];
    const returnNote = {
      id: `note-ret-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      at: stamp,
      createdAtIso: nowIso,
      authorName: req.user!.full_name,
      authorRole: req.user!.role,
      side: 'TECH' as const,
      text: `[DEVOLVIDA AO ADM] ${motivo}`,
    };
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      devolvidoAoAdm: true,
      devolvidoAoAdmMotivo: motivo,
      devolvidoAoAdmPor: req.user!.full_name,
      devolvidoAoAdmEm: stamp,
      devolvidoAoAdmResolvidoEm: '',
      devolvidoAoAdmResolvidoPor: '',
      devolvidoAoAdmResposta: '',
      ultimoEnvioTecnicoEm: stamp,
      ultimoEnvioTecnicoPor: req.user!.full_name,
      ultimoEnvioTecnicoTipo: 'DEVOLVIDA_ADM',
      ultimoEnvioTecnicoResumo: motivo,
      customTabId: '',
      pinnedTabId: 'tech_bench',
      recados: [...prevNotes, returnNote],
      recadosLidosTecnicoEm: nowIso,
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `OS devolvida ao ADM por ${req.user!.full_name}`,
          detail: motivo,
        },
      ],
    };
    const rgLabel = String(updatedOrder.rg || cleanRg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || '').trim();
    const returnSummary = `${req.user!.full_name} devolveu ${osLabel ? `a OS ${osLabel}` : 'a OS'}${rgLabel ? ` (RG ${rgLabel})` : ''} ao ADM: ${motivo.slice(0, 120)}`;
    let nextUpdatedAt = Date.now();
    let techLogId: number | bigint = 0;
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      const logRes = db.prepare(`
        INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at)
        VALUES (?, ?, 'DEVOLVIDA_ADM', ?, ?, ?, ?, 0, ?)
      `).run(
        req.user!.id,
        req.user!.full_name,
        oid,
        rgLabel,
        returnSummary,
        JSON.stringify({ orderId: oid, osOrcamento: osLabel, rg: rgLabel, motivo }),
        nowIso
      );
      techLogId = logRes.lastInsertRowid;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_DEVOLVIDA_ADM',
        entityRg: rgLabel,
        entityId: oid,
        summary: returnSummary,
        details: { motivo },
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'returned_to_adm', oid, req.user!.full_name, {
      summary: returnSummary,
      details: {
        orderId: oid,
        rg: rgLabel,
        osOrcamento: osLabel,
        motivo,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    broadcastSync('technician_activity', 'returned_to_adm', Number(techLogId) || oid, req.user!.full_name, {
      summary: returnSummary,
      details: { orderId: oid, rg: rgLabel, osOrcamento: osLabel, actorId: req.user!.id, actorUsername: req.user!.username },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao devolver OS ${String(req.params.id || '')} ao ADM: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao devolver OS ao administrativo.' });
  }
};

app.post(
  '/api/oficina/return-to-adm',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleReturnToAdmOrder
);

app.post(
  '/api/oficina/orders/:id/return-to-adm',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  handleReturnToAdmOrder
);

const handleResolveReturnToAdm = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode responder e encerrar a devolução.' });
      return;
    }
    const rawId = String(req.params.id || '').trim();
    const body = (req.body || {}) as Record<string, unknown>;
    const resposta = String(body.resposta || '').trim().slice(0, 500);
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const prevNotes = Array.isArray(current.recados) ? current.recados : [];
    const prevDevolvidoPor = String(current.devolvidoAoAdmPor || '').trim();
    const finalResposta = resposta || 'Pendência analisada e liberada pelo administrativo.';
    const nextNotes = [
      ...prevNotes,
      {
        id: `note-adm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: stamp,
        createdAtIso: nowIso,
        authorName: req.user!.full_name,
        authorRole: req.user!.role,
        side: 'OFFICE' as const,
        text: `[RETORNO ADM] ${finalResposta}`,
      },
    ];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      devolvidoAoAdm: false,
      devolvidoAoAdmResolvidoEm: stamp,
      devolvidoAoAdmResolvidoPor: req.user!.full_name,
      devolvidoAoAdmResposta: finalResposta,
      recados: nextNotes,
      recadosLidosEscritorioEm: nowIso,
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Devolução respondida pelo ADM (${req.user!.full_name})`,
          detail: finalResposta,
        },
      ],
    };
    const rgLabel = String(updatedOrder.rg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || '').trim();
    const targetName = prevDevolvidoPor || String(updatedOrder.tecnicoResponsavel || '').trim();
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_DEVOLUCAO_RESOLVIDA',
        entityRg: rgLabel,
        entityId: oid,
        summary: `Devolução da OS ${osLabel || rgLabel || oid} respondida por ${req.user!.full_name}`,
        details: { resposta: finalResposta },
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'return_resolved', oid, req.user!.full_name, {
      summary: `${req.user!.full_name} respondeu sua devolução ${osLabel ? `na OS ${osLabel}` : ''}${rgLabel ? ` (RG ${rgLabel})` : ''}: ${finalResposta.slice(0, 120)}`,
      details: {
        orderId: oid,
        rg: rgLabel,
        osOrcamento: osLabel,
        resposta: finalResposta,
        targetName,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao tratar devolução da OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao responder e encerrar devolução.' });
  }
};

app.post(
  '/api/oficina/resolve-return',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleResolveReturnToAdm
);

app.post(
  '/api/oficina/orders/:id/resolve-return',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handleResolveReturnToAdm
);

const handlePartSwapDecision = (req: AuthenticatedRequest, res: express.Response) => {
  try {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode aprovar ou recusar Troca de Peça.' });
      return;
    }
    const rawId = String(req.params.id || '').trim();
    const body = (req.body || {}) as {
      orderId?: string;
      rg?: string;
      orderSnapshot?: Record<string, unknown>;
      approve?: boolean;
      note?: string;
      motivo?: string;
    };
    const approve = body.approve !== false;
    const rawNote = String(body.note || body.motivo || '').trim().slice(0, 400);
    const db = getDb();
    const resolved = resolveOrSeedWorkshopOrderForAdmin(db, rawId, body as Record<string, unknown>, req.user!.full_name);
    if (!resolved) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const { oid, current, nextVersion } = resolved;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const prevNotes = Array.isArray(current.recados) ? current.recados : [];
    const finalNote = approve
      ? rawNote || 'Troca de peça aprovada pelo ADM — serviço liberado para continuidade.'
      : rawNote || 'Troca de peça recusada pelo ADM — revisar parecer técnico ou peças.';
    const nextNotes = [
      ...prevNotes,
      {
        id: `note-troca-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: stamp,
        createdAtIso: nowIso,
        authorName: req.user!.full_name,
        authorRole: req.user!.role,
        side: 'OFFICE' as const,
        text: approve ? `[TROCA DE PEÇA APROVADA] ${finalNote}` : `[TROCA DE PEÇA RECUSADA] ${finalNote}`,
      },
    ];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      trocaPecaAprovacaoStatus: approve ? 'APROVADO' : 'RECUSADO',
      ...(approve
        ? {
            trocaPecaAprovadoPor: req.user!.full_name,
            trocaPecaAprovadoEm: stamp,
            trocaPecaRecusadoPor: '',
            trocaPecaRecusadoEm: '',
            trocaPecaRecusadoMotivo: '',
            autorizadoTecnico: true,
            autorizadoPor: String(current.autorizadoPor || req.user!.full_name),
            autorizadoEm: String(current.autorizadoEm || stamp),
          }
        : {
            trocaPecaAprovadoPor: '',
            trocaPecaAprovadoEm: '',
            trocaPecaRecusadoPor: req.user!.full_name,
            trocaPecaRecusadoEm: stamp,
            trocaPecaRecusadoMotivo: finalNote,
          }),
      recados: nextNotes,
      recadosLidosEscritorioEm: nowIso,
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: approve
            ? `Troca de Peça aprovada pelo ADM (${req.user!.full_name})`
            : `Troca de Peça recusada pelo ADM (${req.user!.full_name})`,
          detail: finalNote,
        },
      ],
    };
    const rgLabel = String(updatedOrder.rg || '').trim();
    const osLabel = String(updatedOrder.osOrcamento || '').trim();
    const targetName =
      String(current.trocaPecaAprovacaoSolicitadaPor || '').trim() ||
      String(updatedOrder.tecnicoResponsavel || '').trim();
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          version = excluded.version,
          data_json = excluded.data_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(oid, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: approve ? 'OS_TROCA_PECA_APROVADA' : 'OS_TROCA_PECA_RECUSADA',
        entityRg: rgLabel,
        entityId: oid,
        summary: `Troca de Peça ${approve ? 'aprovada' : 'recusada'} na OS ${osLabel || rgLabel || oid} por ${req.user!.full_name}`,
        details: { approve, note: finalNote },
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', approve ? 'troca_peca_approved' : 'troca_peca_refused', oid, req.user!.full_name, {
      summary: approve
        ? `Troca de Peça aprovada por ${req.user!.full_name} ${osLabel ? `na OS ${osLabel}` : ''}${rgLabel ? ` (RG ${rgLabel})` : ''}`
        : `Troca de Peça recusada por ${req.user!.full_name} ${osLabel ? `na OS ${osLabel}` : ''}${rgLabel ? ` (RG ${rgLabel})` : ''}: ${finalNote}`,
      details: {
        orderId: oid,
        rg: rgLabel,
        osOrcamento: osLabel,
        approve,
        note: finalNote,
        motivo: finalNote,
        targetName,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  } catch (err) {
    writeSystemLog('ERROR', `Erro ao decidir Troca de Peça da OS ${String(req.params.id || '')}: ${String(err)}`);
    res.status(500).json({ error: 'Falha ao processar decisão de Troca de Peça.' });
  }
};

app.post(
  '/api/oficina/approve-part-swap',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handlePartSwapDecision
);

app.post(
  '/api/oficina/orders/:id/approve-part-swap',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os', 'return_os_to_tech']),
  handlePartSwapDecision
);

app.post(
  '/api/oficina/orders/batch-stage',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'conclude_os']),
  (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body || {}) as { orderIds?: string[]; stage?: string };
      const orderIds = Array.isArray(body.orderIds)
        ? body.orderIds.map((id) => String(id || '').trim()).filter(Boolean)
        : [];
      const stageRaw = String(body.stage || '').trim().toUpperCase();
      const allowedStages = new Set(['AVALIACAO', 'REPARO', 'HIGIENIZACAO', 'TESTE', 'EMBALAGEM']);
      if (orderIds.length === 0) {
        res.status(400).json({ error: 'Selecione ao menos uma OS para atualizar a etapa.' });
        return;
      }
      if (!allowedStages.has(stageRaw)) {
        res.status(400).json({ error: 'Etapa operacional inválida.' });
        return;
      }
      const stageLabels: Record<string, string> = {
        AVALIACAO: 'Avaliação',
        REPARO: 'Reparo',
        HIGIENIZACAO: 'Higienização',
        TESTE: 'Teste',
        EMBALAGEM: 'Embalagem',
      };
      const isTech = String(req.user!.role || '').trim().toUpperCase() === 'TECNICO';
      const db = getDb();
      const stamp = getNowBrSp();
      const nowIso = new Date().toISOString();
      const updatedOrders: Array<Record<string, unknown>> = [];
      const skipped: Array<{ id: string; reason: string }> = [];
      let nextUpdatedAt = Date.now();

      const tx = db.transaction(() => {
        for (const oid of orderIds) {
          const existing = loadWorkshopOrderRow(db, oid);
          if (!existing) {
            skipped.push({ id: oid, reason: 'OS não encontrada' });
            continue;
          }
          const current = JSON.parse(existing.data_json) as Record<string, unknown>;
          if (isTech && isOrderLockedForTechnicianState(current)) {
            skipped.push({ id: oid, reason: getTechnicianLockReasonMessage(current) });
            continue;
          }
          const nextVersion = Math.max(1, Number(existing.version || 1)) + 1;
          const prevHist = Array.isArray(current.historico) ? current.historico : [];
          const nextOrder: Record<string, unknown> = {
            ...current,
            id: oid,
            version: nextVersion,
            etapaOperacional: stageRaw,
            ...(isTech && !String(current.tecnicoResponsavel || '').trim()
              ? { tecnicoResponsavel: req.user!.full_name }
              : {}),
            historico: [
              ...prevHist,
              {
                at: stamp,
                action: `Etapa alterada para ${stageLabels[stageRaw]} por ${req.user!.full_name}`,
                detail: orderIds.length > 1 ? `Atualização em lote (${orderIds.length} OS)` : 'Atualização individual',
              },
            ],
          };
          db.prepare(`
            UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
          `).run(nextVersion, JSON.stringify(nextOrder), req.user!.full_name, nowIso, oid);
          updatedOrders.push(nextOrder);
          recordAuditLog(db, {
            module: 'OFICINA',
            action: 'OS_ETAPA_ATUALIZADA',
            entityRg: String(nextOrder.rg || ''),
            entityId: oid,
            summary: `Etapa da OS ${String(nextOrder.osOrcamento || nextOrder.rg || oid)} alterada para ${stageLabels[stageRaw]} por ${req.user!.full_name}`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
        if (updatedOrders.length > 0) {
          nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
        }
      });
      tx();
      if (updatedOrders.length > 0) {
        broadcastSync('oficina', 'batch_stage_updated', updatedOrders.map((o) => String(o.id)).join(','), req.user!.full_name);
      }
      res.json({ ok: true, orders: updatedOrders, skipped, updatedAt: nextUpdatedAt });
    } catch (err) {
      writeSystemLog('ERROR', `Erro ao atualizar etapa operacional em lote: ${String(err)}`);
      res.status(500).json({ error: 'Falha ao atualizar etapas operacionais.' });
    }
  }
);

app.post(
  '/api/oficina/orders/:id/start-bench',
  authenticateMiddleware,
  requirePermission('edit_os'),
  (req: AuthenticatedRequest, res) => {
    const oid = String(req.params.id || '').trim();
    const db = getDb();
    const existing = loadWorkshopOrderRow(db, oid);
    if (!existing) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const current = JSON.parse(existing.data_json) as Record<string, unknown>;
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && isOrderLockedForTechnicianState(current)) {
      res.status(403).json({
        error: getTechnicianLockReasonMessage(current),
      });
      return;
    }
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const nextVersion = Number(existing.version) + 1;
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: false,
      motivoParada: '',
      motivoParadaDetalhe: '',
      motivoParadaPecaNome: '',
      customTabId: '',
      pinnedTabId: 'tech_bench',
      bancadaIniciadaEm: stamp,
      bancadaIniciadaPor: req.user!.full_name,
      tecnicoResponsavel: req.user!.full_name,
      ultimoEnvioTecnicoEm: stamp,
      ultimoEnvioTecnicoPor: req.user!.full_name,
      ultimoEnvioTecnicoTipo: 'INICIO_BANCADA',
      ultimoEnvioTecnicoResumo: 'Equipamento em atendimento na bancada',
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Bancada iniciada por ${req.user!.full_name}`,
          detail: 'Equipamento em atendimento na bancada',
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
      `).run(nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, oid);
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_BANCADA_INICIADA',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `Bancada iniciada na OS ${String(updatedOrder.osOrcamento || updatedOrder.rg || oid)} por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    broadcastSync('oficina', 'start_bench', oid, req.user!.full_name, {
      summary: `${req.user!.full_name} iniciou bancada na OS ${String(updatedOrder.osOrcamento || updatedOrder.rg || oid)}`,
      details: { orderId: oid, rg: String(updatedOrder.rg || ''), actorId: req.user!.id },
    });
    res.json({ ok: true, order: updatedOrder, version: nextVersion, updatedAt: nextUpdatedAt });
  }
);

app.post(
  '/api/oficina/orders/:id/release-part',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'edit_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode liberar peças separadas para o reparo.' });
      return;
    }
    const oid = String(req.params.id || '').trim();
    const body = (req.body || {}) as { partName?: string; resolvePartRequests?: boolean; note?: string };
    const db = getDb();
    const existing = loadWorkshopOrderRow(db, oid);
    if (!existing) {
      res.status(404).json({ error: 'OS não encontrada.' });
      return;
    }
    const current = JSON.parse(existing.data_json) as Record<string, unknown>;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    const nextVersion = Number(existing.version) + 1;
    const partName =
      String(body.partName || '').trim() ||
      String(current.motivoParadaPecaNome || '').trim() ||
      'Peça separada';
    const noteText =
      String(body.note || '').trim() ||
      `Peça chegou e está separada p/ reparo: ${partName}`;
    const prevNotes = Array.isArray(current.recados) ? current.recados : [];
    const prevHist = Array.isArray(current.historico) ? current.historico : [];
    const newNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: stamp,
      createdAtIso: nowIso,
      authorName: req.user!.full_name,
      authorRole: req.user!.role,
      side: 'OFFICE',
      text: noteText,
    };
    const updatedOrder: Record<string, unknown> = {
      ...current,
      id: oid,
      version: nextVersion,
      concluidoManual: false,
      customTabId: '',
      pinnedTabId: 'tech_bench',
      motivoParada: '',
      motivoParadaDetalhe: '',
      motivoParadaPecaNome: '',
      pecaLiberadaEm: stamp,
      pecaLiberadaPor: req.user!.full_name,
      pecaLiberadaNome: partName,
      recados: [...prevNotes, newNote],
      recadosLidosEscritorioEm: nowIso,
      historico: [
        ...prevHist,
        {
          at: stamp,
          action: `Peça liberada por ${req.user!.full_name}`,
          detail: `${partName} · OS destravada para reparo`,
        },
      ],
    };
    let nextUpdatedAt = Date.now();
    let resolvedRequestsCount = 0;
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
      `).run(nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, oid);
      if (body.resolvePartRequests !== false) {
        const rgNorm = normalizeOrderRgForLookup(String(updatedOrder.rg || ''));
        const updReq = db.prepare(`
          UPDATE workshop_part_requests
          SET status = 'ATENDIDO', resolved_by = ?, resolved_at = ?
          WHERE status = 'PENDENTE' AND (
            os_id = ? OR (
              ? <> '' AND REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(rg)), '-', ''), '.', ''), ' ', ''), '/', '') = ?
            )
          )
        `).run(req.user!.full_name, stamp, oid, rgNorm, rgNorm);
        resolvedRequestsCount = Number(updReq.changes || 0);
      }
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'OS_PECA_LIBERADA',
        entityRg: String(updatedOrder.rg || ''),
        entityId: oid,
        summary: `Peça "${partName}" liberada na OS ${String(updatedOrder.osOrcamento || updatedOrder.rg || oid)} por ${req.user!.full_name}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();
    const relRg = String(updatedOrder.rg || '').trim();
    const relOs = String(updatedOrder.osOrcamento || oid);
    broadcastSync('oficina', 'part_released', oid, req.user!.full_name, {
      summary: `Peça "${partName}" separada p/ OS ${relOs}${relRg ? ` (RG ${relRg})` : ''}`,
      details: {
        orderId: oid,
        osOrcamento: relOs,
        rg: relRg,
        partName,
        targetName: String(updatedOrder.tecnicoResponsavel || updatedOrder.prioridadeTecnicoNome || '').trim(),
        actorId: req.user!.id,
      },
    });
    res.json({
      ok: true,
      order: updatedOrder,
      version: nextVersion,
      updatedAt: nextUpdatedAt,
      resolvedRequestsCount,
    });
  }
);

// === ETAPA 7: PEÇAS DA OFICINA (CRUD, FOTO, ENDEREÇO E01-P02-C03, MOVIMENTAÇÕES, CONTAGEM POR ESTANTE, PEDIDOS) ===
function normalizeAddressSegment(val: unknown, prefix: string): string {
  const raw = String(val || '').trim().toUpperCase();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    return `${prefix}${raw.padStart(2, '0')}`;
  }
  return raw;
}

function buildPartAddress(shelfRaw: unknown, rackRaw: unknown, boxRaw: unknown, addressCodeRaw: unknown) {
  let shelf = normalizeAddressSegment(shelfRaw, 'E');
  let rack = normalizeAddressSegment(rackRaw, 'P');
  let box = normalizeAddressSegment(boxRaw, 'C');
  const rawAddr = String(addressCodeRaw || '').trim().toUpperCase();
  if (!shelf && !rack && !box && rawAddr) {
    const segs = rawAddr.split('-').map((s) => s.trim()).filter(Boolean);
    shelf = segs[0] ? normalizeAddressSegment(segs[0], 'E') : '';
    rack = segs[1] ? normalizeAddressSegment(segs[1], 'P') : '';
    box = segs[2] ? normalizeAddressSegment(segs[2], 'C') : '';
  }
  const addressCode = [shelf, rack, box].filter(Boolean).join('-') || rawAddr;
  return { shelf, rack_level: rack, box, address_code: addressCode };
}

function normalizePartReferenceType(val: unknown): string {
  const clean = String(val || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase()
    .slice(0, 60);
  if (!clean) return '';
  if (clean === 'AMBEV') return 'AMB';
  return clean;
}

function getPartReferenceGroup(val: unknown): 'AMB' | 'OAMB' | '' {
  const clean = normalizePartReferenceType(val);
  if (!clean) return '';
  if (clean.startsWith('OAMB') || /\bOAMB/.test(clean)) return 'OAMB';
  if (clean.startsWith('AMB') || /\bAMB/.test(clean)) return 'AMB';
  return '';
}

function mapWorkshopPartRow(r: Record<string, unknown>) {
  const photoPath = String(r.photo_path || '');
  return {
    id: Number(r.id),
    code: String(r.code || ''),
    name: String(r.name || ''),
    compatible_models: String(r.compatible_models || ''),
    quantity: Number(r.quantity ?? 0),
    min_stock: Number(r.min_stock ?? 1),
    shelf: String(r.shelf || ''),
    rack_level: String(r.rack_level || ''),
    box: String(r.box || ''),
    address_code: String(r.address_code || ''),
    origin_type: String(r.origin_type || 'NOVA'),
    origin_rg: String(r.origin_rg || ''),
    reference_type: normalizePartReferenceType(r.reference_type),
    invoice_number: String(r.invoice_number || ''),
    entry_date: String(r.entry_date || ''),
    supplier: String(r.supplier || ''),
    unit: String(r.unit || 'UN') || 'UN',
    to_identify: Boolean(r.to_identify),
    has_photo: Boolean(photoPath),
    photo_url: photoPath ? `/api/oficina/parts/${Number(r.id)}/photo?v=${encodeURIComponent(String(r.updated_at || '1'))}` : '',
    notes: String(r.notes || ''),
    created_by: String(r.created_by || ''),
    updated_by: String(r.updated_by || ''),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  };
}

app.get(
  '/api/oficina/parts',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const search = String(req.query.search || '').trim();
    const shelfFilter = String(req.query.shelf || '').trim().toUpperCase();
    const originFilter = String(req.query.origin_type || '').trim().toUpperCase();
    const referenceFilter = String(req.query.reference_type || '').trim().toUpperCase();
    const toIdentifyParam = String(req.query.to_identify || '').trim();
    const lowStockOnly = String(req.query.low_stock || '').trim() === '1' || String(req.query.low_stock || '').trim() === 'true';

    const where: string[] = [];
    const params: unknown[] = [];

    if (search) {
      const q = `%${search}%`;
      where.push(`(
        NORM_PT(name) LIKE NORM_PT(?)
        OR NORM_PT(code) LIKE NORM_PT(?)
        OR NORM_PT(compatible_models) LIKE NORM_PT(?)
        OR NORM_PT(origin_rg) LIKE NORM_PT(?)
        OR NORM_PT(address_code) LIKE NORM_PT(?)
        OR NORM_PT(invoice_number) LIKE NORM_PT(?)
        OR NORM_PT(supplier) LIKE NORM_PT(?)
        OR NORM_PT(reference_type) LIKE NORM_PT(?)
      )`);
      params.push(q, q, q, q, q, q, q, q);
    }
    if (shelfFilter && shelfFilter !== 'TODAS') {
      where.push('UPPER(shelf) = ?');
      params.push(shelfFilter);
    }
    if (originFilter && originFilter !== 'TODAS') {
      where.push('UPPER(origin_type) = ?');
      params.push(originFilter);
    }
    if (referenceFilter === 'OAMB') {
      where.push("UPPER(TRIM(COALESCE(reference_type, ''))) LIKE 'OAMB%'");
    } else if (referenceFilter === 'AMB') {
      where.push("UPPER(TRIM(COALESCE(reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(reference_type, ''))) NOT LIKE 'OAMB%'");
    } else if (referenceFilter === 'SEM_REF') {
      where.push("TRIM(COALESCE(reference_type, '')) = ''");
    }
    if (toIdentifyParam === '1' || toIdentifyParam === 'true') {
      where.push('to_identify = 1');
    } else if (toIdentifyParam === '0' || toIdentifyParam === 'false') {
      where.push('to_identify = 0');
    }
    if (lowStockOnly) {
      where.push('to_identify = 0 AND quantity <= min_stock');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM workshop_parts ${whereSql} ORDER BY to_identify DESC, address_code ASC, name ASC`)
      .all(...params) as Array<Record<string, unknown>>;

    const allRows = db
      .prepare('SELECT shelf, quantity, min_stock, to_identify, reference_type FROM workshop_parts')
      .all() as Array<{ shelf: string; quantity: number; min_stock: number; to_identify: number; reference_type?: string }>;

    const shelvesSet = new Set<string>();
    let totalUnits = 0;
    let lowStockCount = 0;
    let zeroStockCount = 0;
    let toIdentifyCount = 0;
    let ambCount = 0;
    let oambCount = 0;
    for (const r of allRows) {
      if (r.shelf) shelvesSet.add(r.shelf.toUpperCase());
      totalUnits += Number(r.quantity || 0);
      const refGroup = getPartReferenceGroup(r.reference_type);
      if (refGroup === 'AMB') ambCount += 1;
      else if (refGroup === 'OAMB') oambCount += 1;
      if (r.to_identify) {
        toIdentifyCount += 1;
      } else {
        if (Number(r.quantity || 0) <= 0) zeroStockCount += 1;
        if (Number(r.quantity || 0) <= Number(r.min_stock ?? 1)) lowStockCount += 1;
      }
    }

    const pendingRequests = (
      db.prepare("SELECT COUNT(*) as c FROM workshop_part_requests WHERE status = 'PENDENTE'").get() as { c: number }
    ).c;

    res.json({
      parts: rows.map(mapWorkshopPartRow),
      shelves: Array.from(shelvesSet).sort(),
      summary: {
        totalItems: allRows.length,
        totalUnits,
        lowStockCount,
        zeroStockCount,
        toIdentifyCount,
        pendingRequests,
        ambCount,
        oambCount,
      },
    });
  }
);

app.post(
  '/api/oficina/parts',
  authenticateMiddleware,
  requireAnyPermission(['create_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const b = (req.body || {}) as Record<string, unknown>;
    const toIdentify = Boolean(b.to_identify);
    const name = String(b.name || '').trim() || (toIdentify ? 'PEÇA A IDENTIFICAR' : '');
    if (!name) {
      res.status(400).json({ error: 'Informe o nome da peça.' });
      return;
    }
    const quantity = Math.floor(Number(b.quantity ?? 0));
    const minStock = Math.max(0, Math.floor(Number(b.min_stock ?? 1)));
    if (!Number.isFinite(quantity) || quantity < 0) {
      res.status(400).json({ error: 'A quantidade não pode ser negativa.' });
      return;
    }
    const originType = String(b.origin_type || 'NOVA').trim().toUpperCase() === 'RETIRADA' ? 'RETIRADA' : 'NOVA';
    const originRg = originType === 'RETIRADA' ? String(b.origin_rg || '').trim().toUpperCase() : '';
    const referenceType = normalizePartReferenceType(b.reference_type);
    const invoiceNumber = String(b.invoice_number || '').trim().slice(0, 60);
    const entryDate = String(b.entry_date || '').trim().slice(0, 20);
    const supplier = String(b.supplier || '').trim().slice(0, 140);
    const unit = String(b.unit || 'UN').trim().toUpperCase().slice(0, 12) || 'UN';
    const addr = buildPartAddress(b.shelf, b.rack_level, b.box, b.address_code);
    const code = String(b.code || '').trim().toUpperCase();
    const compatibleModels = String(b.compatible_models || '').trim();
    const notes = String(b.notes || '').trim();
    const nowIso = new Date().toISOString();
    const stamp = getNowBrSp();

    const info = db
      .prepare(`
        INSERT INTO workshop_parts (
          code, name, compatible_models, quantity, min_stock,
          shelf, rack_level, box, address_code,
          origin_type, origin_rg, reference_type, invoice_number, entry_date, supplier, unit,
          to_identify, photo_path, notes,
          created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)
      `)
      .run(
        code,
        name,
        compatibleModels,
        quantity,
        minStock,
        addr.shelf,
        addr.rack_level,
        addr.box,
        addr.address_code,
        originType,
        originRg,
        referenceType,
        invoiceNumber,
        entryDate,
        supplier,
        unit,
        toIdentify ? 1 : 0,
        notes,
        req.user!.full_name,
        req.user!.full_name,
        nowIso,
        nowIso
      );

    const newId = Number(info.lastInsertRowid);
    if (quantity > 0) {
      db.prepare(`
        INSERT INTO workshop_part_movements (
          part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
          invoice_number, entry_date, reference_type,
          reason, actor_name, user_id, created_at
        ) VALUES (?, 'ENTRADA', ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        newId,
        quantity,
        quantity,
        originRg,
        invoiceNumber,
        entryDate,
        referenceType,
        invoiceNumber ? `Saldo inicial · NF ${invoiceNumber}` : 'Saldo inicial no cadastro',
        req.user!.full_name,
        req.user!.id,
        stamp
      );
    }

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'PECA_CRIADA',
      entityRg: originRg,
      entityId: String(newId),
      summary: `Peça cadastrada: ${code ? `[${code}] ` : ''}${name}${referenceType ? ` · ${referenceType}` : ''}${invoiceNumber ? ` · NF ${invoiceNumber}` : ''} · Qtd ${quantity}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    const created = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(newId) as Record<string, unknown>;
    broadcastSync('oficina_parts', 'create', newId, req.user!.full_name);
    res.status(201).json({ ok: true, part: mapWorkshopPartRow(created) });
  }
);

app.get(
  '/api/oficina/parts/requests',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const rows =
      statusFilter && statusFilter !== 'TODOS'
        ? db
            .prepare('SELECT * FROM workshop_part_requests WHERE status = ? ORDER BY id DESC LIMIT 200')
            .all(statusFilter)
        : db.prepare('SELECT * FROM workshop_part_requests ORDER BY CASE WHEN status = \'PENDENTE\' THEN 0 ELSE 1 END, id DESC LIMIT 200').all();
    res.json({ requests: rows });
  }
);

app.post(
  '/api/oficina/parts/requests',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'create_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const b = (req.body || {}) as Record<string, unknown>;
    const partId = b.part_id ? Number(b.part_id) : null;
    let partName = String(b.part_name || '').trim();
    if (!partName && partId) {
      const pRow = db.prepare('SELECT name FROM workshop_parts WHERE id = ?').get(partId) as { name: string } | undefined;
      if (pRow) partName = pRow.name;
    }
    if (!partName) {
      res.status(400).json({ error: 'Informe a peça solicitada.' });
      return;
    }
    const qty = Math.max(1, Math.floor(Number(b.quantity ?? 1) || 1));
    const osId = String(b.os_id || '').trim();
    const osCode = String(b.os_code || '').trim();
    const rg = String(b.rg || '').trim().toUpperCase();
    const notes = String(b.notes || '').trim();
    const stamp = getNowBrSp();

    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && osId) {
      const orderRow = db.prepare('SELECT data_json FROM workshop_orders WHERE id = ?').get(osId) as
        | { data_json: string }
        | undefined;
      if (orderRow?.data_json) {
        try {
          const ordObj = JSON.parse(orderRow.data_json) as Record<string, unknown>;
          if (isOrderLockedForTechnicianState(ordObj)) {
            res.status(403).json({ error: getTechnicianLockReasonMessage(ordObj) });
            return;
          }
        } catch {
          // ignore malformed JSON
        }
      }
    }

    const info = db
      .prepare(`
        INSERT INTO workshop_part_requests (
          part_id, part_name, quantity, os_id, os_code, rg, status, notes, requested_by, requested_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)
      `)
      .run(partId, partName, qty, osId, osCode, rg, notes, req.user!.full_name, stamp);

    const newId = Number(info.lastInsertRowid);
    db.prepare(`
      INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at)
      VALUES (?, ?, 'PEDIDO_PECA', ?, ?, ?, ?, 0, ?)
    `).run(
      req.user!.id,
      req.user!.full_name,
      osId,
      rg,
      `${req.user!.full_name} pediu ${qty}x ${partName}${osCode ? ` (OS ${osCode})` : ''}`,
      JSON.stringify({ requestId: newId, partId, partName, quantity: qty, osId, osCode, rg, notes }),
      new Date().toISOString()
    );

    const created = db.prepare('SELECT * FROM workshop_part_requests WHERE id = ?').get(newId);
    const reqSummary = `${req.user!.full_name} pediu ${qty}x ${partName}${osCode ? ` (OS ${osCode})` : ''}${rg ? ` · RG ${rg}` : ''}`;
    broadcastSync('oficina_parts', 'request_created', newId, req.user!.full_name, {
      summary: reqSummary,
      details: {
        requestId: newId,
        partId,
        partName,
        quantity: qty,
        osId,
        osCode,
        rg,
        notes,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    res.status(201).json({ ok: true, request: created });
  }
);

app.put(
  '/api/oficina/parts/requests/:reqId',
  authenticateMiddleware,
  requireAnyPermission(['edit_parts', 'manage_parts', 'edit_os']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode atender ou cancelar pedidos de peça.' });
      return;
    }
    const db = getDb();
    const reqId = Number(req.params.reqId);
    const existing = db.prepare('SELECT * FROM workshop_part_requests WHERE id = ?').get(reqId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pedido de peça não encontrado.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const status = String(b.status || 'ATENDIDO').trim().toUpperCase();
    if (!['PENDENTE', 'ATENDIDO', 'CANCELADO'].includes(status)) {
      res.status(400).json({ error: 'Status de pedido inválido.' });
      return;
    }
    const deductStock = Boolean(b.deduct_stock);
    const wasAlreadyAttended = String(existing.status || '').trim().toUpperCase() === 'ATENDIDO';
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();

    const reqPartName = String(existing.part_name || 'peça');
    const reqQtyNum = Math.max(1, Number(existing.quantity || 1));
    const reqRg = String(existing.rg || '').trim();
    const reqOsId = String(existing.os_id || '').trim();
    const reqOsCode = String(existing.os_code || '').trim();
    const reqBy = String(existing.requested_by || '').trim();

    const tx = db.transaction((): {
      releasedOrder: Record<string, unknown> | null;
      insufficientStockError: string | null;
    } => {
      let releasedOrder: Record<string, unknown> | null = null;
      if (status === 'ATENDIDO' && deductStock && !wasAlreadyAttended && existing.part_id) {
        const part = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(Number(existing.part_id)) as Record<string, unknown> | undefined;
        if (part) {
          const currentQty = Number(part.quantity || 0);
          const reqQty = Math.max(1, Number(existing.quantity || 1));
          if (currentQty - reqQty < 0) {
            return {
              releasedOrder: null,
              insufficientStockError: `Saldo insuficiente em estoque (${currentQty} un. disponível para pedido de ${reqQty} un.).`,
            };
          }
          const nextQty = currentQty - reqQty;
          db.prepare('UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
            nextQty,
            req.user!.full_name,
            nowIso,
            Number(part.id)
          );
          db.prepare(`
            INSERT INTO workshop_part_movements (
              part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, reason, actor_name, user_id, created_at
            ) VALUES (?, 'SAIDA', ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            Number(part.id),
            -reqQty,
            nextQty,
            String(existing.os_id || ''),
            String(existing.os_code || ''),
            String(existing.rg || ''),
            `Atendimento pedido #${reqId} (${String(existing.requested_by || '')})`,
            req.user!.full_name,
            req.user!.id,
            stamp
          );
        }
      }

      db.prepare(`
        UPDATE workshop_part_requests
        SET status = ?, resolved_by = ?, resolved_at = ?, notes = COALESCE(?, notes)
        WHERE id = ?
      `).run(status, req.user!.full_name, stamp, b.notes !== undefined ? String(b.notes) : null, reqId);

      if (status === 'ATENDIDO' && !wasAlreadyAttended && b.release_order !== false && (reqOsId || reqRg)) {
        let targetRow = reqOsId
          ? (db.prepare('SELECT id, version, data_json FROM workshop_orders WHERE id = ?').get(reqOsId) as
              | { id: string; version: number; data_json: string }
              | undefined)
          : undefined;
        if (!targetRow && reqRg) {
          const cleanRgNorm = reqRg.replace(/[^a-z0-9]/gi, '').toUpperCase();
          const allRows = db.prepare('SELECT id, version, data_json FROM workshop_orders').all() as Array<{
            id: string;
            version: number;
            data_json: string;
          }>;
          targetRow = allRows.find((r) => {
            try {
              const parsed = JSON.parse(r.data_json) as Record<string, unknown>;
              const rRg = String(parsed.rg || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
              return rRg === cleanRgNorm && !isOrderConcludedState(parsed);
            } catch {
              return false;
            }
          });
        }
        if (targetRow) {
          const cur = JSON.parse(targetRow.data_json) as Record<string, unknown>;
          if (!isOrderConcludedState(cur)) {
            const isAdminBlocked = Boolean(cur.bloqueado);
            const nextVer = Number(targetRow.version) + 1;
            const prevNotes = Array.isArray(cur.recados) ? cur.recados : [];
            const prevHist = Array.isArray(cur.historico) ? cur.historico : [];
            const noteObj = {
              id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              at: stamp,
              createdAtIso: nowIso,
              authorName: req.user!.full_name,
              authorRole: req.user!.role,
              side: 'OFFICE',
              text: isAdminBlocked
                ? `Peça atendida e separada: ${reqQtyNum}x ${reqPartName}. (OS mantida bloqueada administrativamente.)`
                : `Peça atendida e separada: ${reqQtyNum}x ${reqPartName}. Liberada para reparo!`,
            };
            releasedOrder = isAdminBlocked
              ? {
                  ...cur,
                  id: targetRow.id,
                  version: nextVer,
                  pecaLiberadaEm: stamp,
                  pecaLiberadaPor: req.user!.full_name,
                  pecaLiberadaNome: reqPartName,
                  recados: [...prevNotes, noteObj],
                  recadosLidosEscritorioEm: nowIso,
                  historico: [
                    ...prevHist,
                    {
                      at: stamp,
                      action: `Peça atendida (${req.user!.full_name})`,
                      detail: `${reqQtyNum}x ${reqPartName} · OS mantida bloqueada`,
                    },
                  ],
                }
              : {
                  ...cur,
                  id: targetRow.id,
                  version: nextVer,
                  concluidoManual: false,
                  customTabId: '',
                  motivoParada: '',
                  motivoParadaDetalhe: '',
                  motivoParadaPecaNome: '',
                  pecaLiberadaEm: stamp,
                  pecaLiberadaPor: req.user!.full_name,
                  pecaLiberadaNome: reqPartName,
                  recados: [...prevNotes, noteObj],
                  recadosLidosEscritorioEm: nowIso,
                  historico: [
                    ...prevHist,
                    {
                      at: stamp,
                      action: `Peça atendida (${req.user!.full_name})`,
                      detail: `${reqQtyNum}x ${reqPartName} · OS destravada automaticamente`,
                    },
                  ],
                };
            db.prepare(`
              UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
            `).run(nextVer, JSON.stringify(releasedOrder), req.user!.full_name, nowIso, targetRow.id);
            syncWorkshopOrdersMirror(db);
          }
        }
      }
      return { releasedOrder, insufficientStockError: null };
    });
    const { releasedOrder, insufficientStockError } = tx();

    if (insufficientStockError) {
      res.status(400).json({ error: insufficientStockError });
      return;
    }

    const updated = db.prepare('SELECT * FROM workshop_part_requests WHERE id = ?').get(reqId);

    broadcastSync('oficina_parts', 'request_updated', reqId, req.user!.full_name, {
      summary: `Pedido de ${reqQtyNum}x ${reqPartName}${reqRg ? ` (RG ${reqRg})` : ''} marcado como ${status} por ${req.user!.full_name}`,
      details: {
        requestId: reqId,
        partName: reqPartName,
        quantity: reqQtyNum,
        status,
        rg: reqRg,
        osCode: reqOsCode,
        requestedBy: reqBy,
        releasedOrderId: releasedOrder ? String(releasedOrder.id || '') : null,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    if (releasedOrder) {
      broadcastSync('oficina', 'part_released', String(releasedOrder.id || ''), req.user!.full_name, {
        summary: `Peça "${reqPartName}" separada p/ RG ${reqRg || String(releasedOrder.rg || '')}`,
        details: { orderId: String(releasedOrder.id || ''), rg: reqRg, partName: reqPartName },
      });
    }
    res.json({ ok: true, request: updated, releasedOrder });
  }
);

app.get(
  '/api/oficina/parts/movements/recent',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 80)));
    const rows = db
      .prepare(`
        SELECT m.*, p.name as part_name, p.code as part_code, p.address_code, p.reference_type as part_reference_type
        FROM workshop_part_movements m
        LEFT JOIN workshop_parts p ON p.id = m.part_id
        ORDER BY m.id DESC
        LIMIT ?
      `)
      .all(limit);
    res.json({ movements: rows });
  }
);

app.get(
  '/api/oficina/parts/entries',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const search = String(req.query.search || '').trim();
    const refFilter = String(req.query.reference_type || '').trim().toUpperCase();
    const typeFilter = String(req.query.entry_type || '').trim().toUpperCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 80)));

    const where: string[] = [];
    const params: unknown[] = [];
    if (search) {
      const q = `%${search}%`;
      where.push(`(
        NORM_PT(e.invoice_number) LIKE NORM_PT(?)
        OR NORM_PT(e.supplier) LIKE NORM_PT(?)
        OR NORM_PT(e.notes) LIKE NORM_PT(?)
        OR NORM_PT(e.nfe_key) LIKE NORM_PT(?)
        OR EXISTS (
          SELECT 1 FROM workshop_part_entry_items i
          WHERE i.entry_id = e.id AND (NORM_PT(i.code) LIKE NORM_PT(?) OR NORM_PT(i.name) LIKE NORM_PT(?))
        )
      )`);
      params.push(q, q, q, q, q, q);
    }
    if (refFilter === 'OAMB') {
      where.push(`(
        UPPER(TRIM(COALESCE(e.reference_type, ''))) LIKE 'OAMB%'
        OR EXISTS (SELECT 1 FROM workshop_part_entry_items i WHERE i.entry_id = e.id AND UPPER(TRIM(COALESCE(i.reference_type, ''))) LIKE 'OAMB%')
      )`);
    } else if (refFilter === 'AMB') {
      where.push(`(
        (UPPER(TRIM(COALESCE(e.reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(e.reference_type, ''))) NOT LIKE 'OAMB%')
        OR EXISTS (SELECT 1 FROM workshop_part_entry_items i WHERE i.entry_id = e.id AND UPPER(TRIM(COALESCE(i.reference_type, ''))) LIKE 'AMB%' AND UPPER(TRIM(COALESCE(i.reference_type, ''))) NOT LIKE 'OAMB%')
      )`);
    }
    if (typeFilter === 'XML' || typeFilter === 'MANUAL') {
      where.push('UPPER(e.entry_type) = ?');
      params.push(typeFilter);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const entries = db
      .prepare(`SELECT * FROM workshop_part_entries e ${whereSql} ORDER BY e.entry_date DESC, e.id DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;

    const entryIds = entries.map((e) => Number(e.id));
    const itemsByEntry = new Map<number, Array<Record<string, unknown>>>();
    if (entryIds.length > 0) {
      const placeholders = entryIds.map(() => '?').join(',');
      const allItems = db
        .prepare(`SELECT * FROM workshop_part_entry_items WHERE entry_id IN (${placeholders}) ORDER BY id ASC`)
        .all(...entryIds) as Array<Record<string, unknown>>;
      for (const item of allItems) {
        const eid = Number(item.entry_id);
        const list = itemsByEntry.get(eid) || [];
        list.push(item);
        itemsByEntry.set(eid, list);
      }
    }

    res.json({
      entries: entries.map((e) => ({
        ...e,
        id: Number(e.id),
        total_items: Number(e.total_items || 0),
        total_qty: Number(e.total_qty || 0),
        items: itemsByEntry.get(Number(e.id)) || [],
      })),
    });
  }
);

app.post(
  '/api/oficina/parts/entries',
  authenticateMiddleware,
  requireAnyPermission(['create_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode lançar entradas de estoque físico.' });
      return;
    }
    const db = getDb();
    const b = (req.body || {}) as Record<string, unknown>;
    const entryType = String(b.entry_type || 'MANUAL').trim().toUpperCase() === 'XML' ? 'XML' : 'MANUAL';
    const invoiceNumber = String(b.invoice_number || '').trim().slice(0, 60);
    const invoiceSeries = String(b.invoice_series || '').trim().slice(0, 20);
    const nfeKey = String(b.nfe_key || '').replace(/\D/g, '').slice(0, 44);
    const entryDate = String(b.entry_date || '').trim().slice(0, 20) || new Date().toISOString().slice(0, 10);
    const supplier = String(b.supplier || '').trim().slice(0, 140);
    const supplierDoc = String(b.supplier_doc || '').trim().slice(0, 32);
    const headerRef = normalizePartReferenceType(b.reference_type);
    const notes = String(b.notes || '').trim().slice(0, 500);
    const rawItems = Array.isArray(b.items) ? (b.items as Array<Record<string, unknown>>) : [];

    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Adicione ao menos uma peça para registrar a entrada.' });
      return;
    }
    if (rawItems.length > 300) {
      res.status(400).json({ error: 'Limite de 300 itens por entrada.' });
      return;
    }

    const sanitizedItems: Array<{
      partId: number | null;
      code: string;
      name: string;
      unit: string;
      quantity: number;
      unitPrice: number;
      referenceType: string;
      shelf: string;
      rackLevel: string;
      box: string;
      addressCode: string;
      minStock: number;
    }> = [];

    for (let idx = 0; idx < rawItems.length; idx++) {
      const it = rawItems[idx] || {};
      const code = String(it.code || '').trim().toUpperCase().slice(0, 80);
      const name = String(it.name || '').trim().slice(0, 200);
      const quantity = Math.floor(Number(it.quantity ?? 0));
      if (!name) {
        res.status(400).json({ error: `Item #${idx + 1}: informe a descrição/nome da peça.` });
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        res.status(400).json({ error: `Item "${name}": informe uma quantidade maior que zero.` });
        return;
      }
      const unit = String(it.unit || 'UN').trim().toUpperCase().slice(0, 12) || 'UN';
      const unitPrice = Number.isFinite(Number(it.unit_price)) ? Math.max(0, Number(it.unit_price)) : 0;
      const itemRef = normalizePartReferenceType(it.reference_type) || headerRef;
      const partIdNum = Number(it.part_id || 0);
      const addr = buildPartAddress(it.shelf, it.rack_level, it.box, it.address_code);
      const minStock = Math.max(0, Math.floor(Number(it.min_stock ?? 1)));
      sanitizedItems.push({
        partId: Number.isFinite(partIdNum) && partIdNum > 0 ? partIdNum : null,
        code,
        name,
        unit,
        quantity,
        unitPrice,
        referenceType: itemRef,
        shelf: addr.shelf,
        rackLevel: addr.rack_level,
        box: addr.box,
        addressCode: addr.address_code,
        minStock,
      });
    }

    const nowIso = new Date().toISOString();
    const stamp = getNowBrSp();

    const tx = db.transaction((): {
      duplicateError?: string;
      entryId?: number;
      createdCount: number;
      updatedCount: number;
      totalQty: number;
    } => {
      if (nfeKey && nfeKey.length >= 20) {
        const dup = db
          .prepare('SELECT id, invoice_number, entry_date FROM workshop_part_entries WHERE nfe_key = ? LIMIT 1')
          .get(nfeKey) as { id: number; invoice_number: string; entry_date: string } | undefined;
        if (dup) {
          return {
            duplicateError: `Este XML (NF ${dup.invoice_number || 'S/N'} · entrada #${dup.id} em ${dup.entry_date}) já foi importado anteriormente. Para evitar duplicidade no estoque físico, a importação foi bloqueada.`,
            createdCount: 0,
            updatedCount: 0,
            totalQty: 0,
          };
        }
      }

      const totalQty = sanitizedItems.reduce((acc, i) => acc + i.quantity, 0);
      const headerInfo = db
        .prepare(`
          INSERT INTO workshop_part_entries (
            entry_type, invoice_number, invoice_series, nfe_key, entry_date,
            supplier, supplier_doc, reference_type, notes, total_items, total_qty,
            created_by, user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          entryType,
          invoiceNumber,
          invoiceSeries,
          nfeKey,
          entryDate,
          supplier,
          supplierDoc,
          headerRef,
          notes,
          sanitizedItems.length,
          totalQty,
          req.user!.full_name,
          req.user!.id,
          stamp
        );
      const entryId = Number(headerInfo.lastInsertRowid);
      let createdCount = 0;
      let updatedCount = 0;

      for (const item of sanitizedItems) {
        let existingPart: Record<string, unknown> | undefined;
        if (item.partId) {
          existingPart = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(item.partId) as
            | Record<string, unknown>
            | undefined;
        }
        if (!existingPart && item.code) {
          existingPart = db
            .prepare('SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1')
            .get(item.code) as Record<string, unknown> | undefined;
        }
        if (!existingPart) {
          existingPart = db
            .prepare('SELECT * FROM workshop_parts WHERE UPPER(TRIM(name)) = UPPER(TRIM(?)) LIMIT 1')
            .get(item.name) as Record<string, unknown> | undefined;
        }

        let targetPartId: number;
        let nextQty: number;
        let matchedExisting = 0;

        if (existingPart) {
          matchedExisting = 1;
          targetPartId = Number(existingPart.id);
          nextQty = Number(existingPart.quantity || 0) + item.quantity;
          const nextCode = String(existingPart.code || '').trim() || item.code;
          const nextRef = item.referenceType || normalizePartReferenceType(existingPart.reference_type);
          const nextNf = invoiceNumber || String(existingPart.invoice_number || '');
          const nextDate = entryDate || String(existingPart.entry_date || '');
          const nextSupplier = supplier || String(existingPart.supplier || '');
          const nextShelf = String(existingPart.shelf || '') || item.shelf;
          const nextRack = String(existingPart.rack_level || '') || item.rackLevel;
          const nextBox = String(existingPart.box || '') || item.box;
          const nextAddr = String(existingPart.address_code || '') || item.addressCode;
          db.prepare(`
            UPDATE workshop_parts
            SET code = ?, quantity = ?, reference_type = ?, invoice_number = ?, entry_date = ?,
                supplier = ?, unit = ?, shelf = ?, rack_level = ?, box = ?, address_code = ?,
                updated_by = ?, updated_at = ?
            WHERE id = ?
          `).run(
            nextCode,
            nextQty,
            nextRef,
            nextNf,
            nextDate,
            nextSupplier,
            item.unit || String(existingPart.unit || 'UN'),
            nextShelf,
            nextRack,
            nextBox,
            nextAddr,
            req.user!.full_name,
            nowIso,
            targetPartId
          );
          updatedCount += 1;
        } else {
          nextQty = item.quantity;
          const partIns = db
            .prepare(`
              INSERT INTO workshop_parts (
                code, name, compatible_models, quantity, min_stock,
                shelf, rack_level, box, address_code,
                origin_type, origin_rg, reference_type, invoice_number, entry_date, supplier, unit,
                to_identify, photo_path, notes,
                created_by, updated_by, created_at, updated_at
              ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, 'NOVA', '', ?, ?, ?, ?, ?, 0, '', ?, ?, ?, ?, ?)
            `)
            .run(
              item.code,
              item.name,
              nextQty,
              item.minStock,
              item.shelf,
              item.rackLevel,
              item.box,
              item.addressCode,
              item.referenceType,
              invoiceNumber,
              entryDate,
              supplier,
              item.unit,
              notes,
              req.user!.full_name,
              req.user!.full_name,
              nowIso,
              nowIso
            );
          targetPartId = Number(partIns.lastInsertRowid);
          createdCount += 1;
        }

        db.prepare(`
          INSERT INTO workshop_part_entry_items (
            entry_id, part_id, code, name, unit, quantity, unit_price,
            reference_type, shelf, rack_level, box, address_code, matched_existing
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          entryId,
          targetPartId,
          item.code,
          item.name,
          item.unit,
          item.quantity,
          item.unitPrice,
          item.referenceType,
          item.shelf,
          item.rackLevel,
          item.box,
          item.addressCode,
          matchedExisting
        );

        const moveReason = [
          entryType === 'XML' ? 'Entrada XML NF-e' : 'Entrada Manual',
          invoiceNumber ? `NF ${invoiceNumber}` : '',
          item.referenceType ? `Ref. ${item.referenceType}` : '',
          supplier ? supplier : '',
        ]
          .filter(Boolean)
          .join(' · ');

        db.prepare(`
          INSERT INTO workshop_part_movements (
            part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
            invoice_number, entry_date, reference_type, entry_id,
            reason, actor_name, user_id, created_at
          ) VALUES (?, 'ENTRADA', ?, ?, '', '', '', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          targetPartId,
          item.quantity,
          nextQty,
          invoiceNumber,
          entryDate,
          item.referenceType,
          entryId,
          moveReason,
          req.user!.full_name,
          req.user!.id,
          stamp
        );
      }

      recordAuditLog(db, {
        module: 'OFICINA',
        action: entryType === 'XML' ? 'PECA_ENTRADA_XML' : 'PECA_ENTRADA_MANUAL',
        entityId: String(entryId),
        summary: `Entrada ${entryType}${invoiceNumber ? ` NF ${invoiceNumber}` : ''}${headerRef ? ` (${headerRef})` : ''} · ${sanitizedItems.length} item(ns), +${totalQty} un.`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });

      return { entryId, createdCount, updatedCount, totalQty };
    });

    const result = tx();
    if (result.duplicateError) {
      res.status(409).json({ error: result.duplicateError });
      return;
    }

    const entryRow = db.prepare('SELECT * FROM workshop_part_entries WHERE id = ?').get(result.entryId);
    const entryItems = db
      .prepare('SELECT * FROM workshop_part_entry_items WHERE entry_id = ? ORDER BY id ASC')
      .all(result.entryId);

    broadcastSync('oficina_parts', 'entry_created', result.entryId, req.user!.full_name);
    res.status(201).json({
      ok: true,
      entry: { ...(entryRow as Record<string, unknown>), items: entryItems },
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
      totalQty: result.totalQty,
    });
  }
);

app.post(
  '/api/oficina/orders/:id/apply-parts',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'edit_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode baixar ou estornar peças do estoque físico na OS.' });
      return;
    }
    const db = getDb();
    const orderId = String(req.params.id || '').trim();
    const b = (req.body || {}) as {
      action?: 'deduct' | 'reverse';
      targetItemId?: string;
      removeItem?: boolean;
      items?: Array<{
        id?: string;
        partId?: number | null;
        code?: string;
        name?: string;
        quantity?: number;
        referenceType?: string;
        invoiceNumber?: string;
        stockDeducted?: boolean;
        stockDeductedAt?: string;
        stockDeductedBy?: string;
      }>;
    };
    const action = b.action === 'reverse' ? 'reverse' : 'deduct';
    const targetItemId = String(b.targetItemId || '').trim();
    const removeItem = Boolean(b.removeItem);
    const nowIso = new Date().toISOString();
    const stamp = getNowBrSp();

    const row = db
      .prepare('SELECT id, version, data_json FROM workshop_orders WHERE id = ?')
      .get(orderId) as { id: string; version: number; data_json: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Salve a OS primeiro antes de baixar peças do estoque físico.' });
      return;
    }

    const tx = db.transaction((): {
      errorStatus?: number;
      error?: string;
      updatedOrder?: Record<string, unknown>;
      deductedCount: number;
      reversedCount: number;
    } => {
      const curOrder = JSON.parse(row.data_json) as Record<string, unknown>;
      const existingApplied = Array.isArray(curOrder.pecasEstoqueAplicadas)
        ? (curOrder.pecasEstoqueAplicadas as Array<Record<string, unknown>>)
        : [];
      const incomingList = Array.isArray(b.items) ? b.items : existingApplied;

      const normalizedList = incomingList
        .map((it, idx) => ({
          id: String(it.id || `ap-${Date.now()}-${idx}`),
          partId: Number(it.partId || 0) > 0 ? Number(it.partId) : null,
          code: String(it.code || '').trim().toUpperCase(),
          name: String(it.name || '').trim(),
          quantity: Math.max(1, Math.floor(Number(it.quantity || 1))),
          referenceType: normalizePartReferenceType(it.referenceType),
          invoiceNumber: String(it.invoiceNumber || '').trim(),
          stockDeducted: Boolean(it.stockDeducted),
          stockDeductedAt: String(it.stockDeductedAt || ''),
          stockDeductedBy: String(it.stockDeductedBy || ''),
        }))
        .filter((it) => it.name || it.code);

      // Preserve server truth for stockDeducted on items already recorded on the OS
      const existingById = new Map<string, Record<string, unknown>>();
      for (const ex of existingApplied) {
        if (ex && typeof ex.id === 'string') existingById.set(ex.id, ex);
      }
      for (const it of normalizedList) {
        const srvEx = existingById.get(it.id);
        if (srvEx) {
          it.stockDeducted = Boolean(srvEx.stockDeducted);
          it.stockDeductedAt = String(srvEx.stockDeductedAt || '');
          it.stockDeductedBy = String(srvEx.stockDeductedBy || '');
          if (!it.partId && Number(srvEx.partId || 0) > 0) {
            it.partId = Number(srvEx.partId);
          }
        }
      }

      const osCode = String(curOrder.osOrcamento || curOrder.osReprocesso || '');
      const rg = String(curOrder.rg || '').trim().toUpperCase();
      let deductedCount = 0;
      let reversedCount = 0;
      const historyDetails: string[] = [];

      if (action === 'deduct') {
        const candidates = normalizedList.filter((it) => {
          if (it.stockDeducted) return false;
          if (targetItemId && it.id !== targetItemId) return false;
          return Boolean(it.partId || it.code);
        });

        // Resolve matching warehouse parts & validate stock upfront
        const resolvedPlan: Array<{
          item: (typeof normalizedList)[number];
          partRow: Record<string, unknown>;
        }> = [];
        const plannedDeductionByPartId = new Map<number, number>();

        for (const item of candidates) {
          let partRow: Record<string, unknown> | undefined;
          if (item.partId) {
            partRow = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(item.partId) as
              | Record<string, unknown>
              | undefined;
          }
          if (!partRow && item.code) {
            partRow = db
              .prepare('SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1')
              .get(item.code) as Record<string, unknown> | undefined;
          }
          if (!partRow) {
            if (targetItemId) {
              return {
                errorStatus: 404,
                error: `Peça "${item.code || item.name}" não encontrada no estoque físico.`,
                deductedCount: 0,
                reversedCount: 0,
              };
            }
            continue;
          }
          const pid = Number(partRow.id);
          const alreadyPlanned = plannedDeductionByPartId.get(pid) || 0;
          const avail = Number(partRow.quantity || 0);
          if (avail - (alreadyPlanned + item.quantity) < 0) {
            return {
              errorStatus: 400,
              error: `Saldo insuficiente para ${item.code ? `[${item.code}] ` : ''}${String(partRow.name)} (disponível: ${avail} un., necessário: ${alreadyPlanned + item.quantity} un.).`,
              deductedCount: 0,
              reversedCount: 0,
            };
          }
          plannedDeductionByPartId.set(pid, alreadyPlanned + item.quantity);
          resolvedPlan.push({ item, partRow });
        }

        if (resolvedPlan.length === 0) {
          return {
            errorStatus: 400,
            error: 'Nenhuma peça vinculada ao estoque físico pendente de baixa nesta OS.',
            deductedCount: 0,
            reversedCount: 0,
          };
        }

        for (const { item, partRow } of resolvedPlan) {
          const pid = Number(partRow.id);
          const freshPart = db.prepare('SELECT quantity, invoice_number, reference_type, code, name FROM workshop_parts WHERE id = ?').get(pid) as {
            quantity: number;
            invoice_number: string;
            reference_type: string;
            code: string;
            name: string;
          };
          const nextQty = Math.max(0, Number(freshPart.quantity || 0) - item.quantity);
          db.prepare('UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
            nextQty,
            req.user!.full_name,
            nowIso,
            pid
          );
          const refType = item.referenceType || normalizePartReferenceType(freshPart.reference_type);
          const invNum = item.invoiceNumber || String(freshPart.invoice_number || '');
          db.prepare(`
            INSERT INTO workshop_part_movements (
              part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
              invoice_number, entry_date, reference_type,
              reason, actor_name, user_id, created_at
            ) VALUES (?, 'SAIDA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            pid,
            -item.quantity,
            nextQty,
            orderId,
            osCode,
            rg,
            invNum,
            nowIso.slice(0, 10),
            refType,
            `Aplicação na OS ${osCode || rg}${refType ? ` (${refType})` : ''}`,
            req.user!.full_name,
            req.user!.id,
            stamp
          );
          item.partId = pid;
          if (!item.code && freshPart.code) item.code = freshPart.code;
          if (!item.referenceType && refType) item.referenceType = refType;
          if (!item.invoiceNumber && invNum) item.invoiceNumber = invNum;
          item.stockDeducted = true;
          item.stockDeductedAt = stamp;
          item.stockDeductedBy = req.user!.full_name;
          deductedCount += 1;
          historyDetails.push(`-${item.quantity}x ${item.code ? `[${item.code}] ` : ''}${item.name}`);
        }
      } else {
        // action === 'reverse'
        const target = normalizedList.find((it) => it.id === targetItemId);
        if (!target || !target.stockDeducted) {
          return {
            errorStatus: 400,
            error: 'Esta peça não possui baixa ativa para estornar.',
            deductedCount: 0,
            reversedCount: 0,
          };
        }
        let partRow: Record<string, unknown> | undefined;
        if (target.partId) {
          partRow = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(target.partId) as
            | Record<string, unknown>
            | undefined;
        }
        if (!partRow && target.code) {
          partRow = db
            .prepare('SELECT * FROM workshop_parts WHERE UPPER(TRIM(code)) = ? LIMIT 1')
            .get(target.code) as Record<string, unknown> | undefined;
        }
        if (partRow) {
          const pid = Number(partRow.id);
          const nextQty = Number(partRow.quantity || 0) + target.quantity;
          db.prepare('UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
            nextQty,
            req.user!.full_name,
            nowIso,
            pid
          );
          db.prepare(`
            INSERT INTO workshop_part_movements (
              part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
              invoice_number, entry_date, reference_type,
              reason, actor_name, user_id, created_at
            ) VALUES (?, 'ENTRADA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            pid,
            target.quantity,
            nextQty,
            orderId,
            osCode,
            rg,
            target.invoiceNumber || String(partRow.invoice_number || ''),
            nowIso.slice(0, 10),
            target.referenceType || normalizePartReferenceType(partRow.reference_type),
            `Estorno de baixa da OS ${osCode || rg}`,
            req.user!.full_name,
            req.user!.id,
            stamp
          );
        }
        target.stockDeducted = false;
        target.stockDeductedAt = '';
        target.stockDeductedBy = '';
        reversedCount = 1;
        historyDetails.push(`+${target.quantity}x ${target.code ? `[${target.code}] ` : ''}${target.name} (estorno)`);
      }

      const finalApplied =
        action === 'reverse' && removeItem
          ? normalizedList.filter((it) => it.id !== targetItemId)
          : normalizedList;

      // Keep resumoPecas synchronized cleanly while preserving technician checklist selections
      const prevHist = Array.isArray(curOrder.historico) ? curOrder.historico : [];
      const nextVer = Number(row.version || 1) + 1;
      const updatedOrder: Record<string, unknown> = {
        ...curOrder,
        version: nextVer,
        pecasEstoqueAplicadas: finalApplied,
        historico: [
          ...prevHist,
          {
            at: stamp,
            action:
              action === 'deduct'
                ? `Baixa de peças do estoque (${req.user!.full_name})`
                : `Estorno de peça ao estoque (${req.user!.full_name})`,
            detail: historyDetails.join(' · '),
          },
        ],
      };

      db.prepare(`
        UPDATE workshop_orders SET version = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?
      `).run(nextVer, JSON.stringify(updatedOrder), req.user!.full_name, nowIso, orderId);
      syncWorkshopOrdersMirror(db);

      recordAuditLog(db, {
        module: 'OFICINA',
        action: action === 'deduct' ? 'PECA_BAIXA_OS' : 'PECA_ESTORNO_OS',
        entityRg: rg,
        entityId: orderId,
        summary: `${action === 'deduct' ? 'Baixa' : 'Estorno'} na OS ${osCode || rg}: ${historyDetails.join(', ')}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });

      return { updatedOrder, deductedCount, reversedCount };
    });

    const result = tx();
    if (result.error) {
      res.status(result.errorStatus || 400).json({ error: result.error });
      return;
    }

    broadcastSync('oficina_parts', 'order_parts_applied', orderId, req.user!.full_name);
    broadcastSync('oficina', 'order_updated', orderId, req.user!.full_name);
    res.json({
      ok: true,
      order: result.updatedOrder,
      deductedCount: result.deductedCount,
      reversedCount: result.reversedCount,
      updatedAt: Date.now(),
    });
  }
);

app.post(
  '/api/oficina/parts/shelf-count',
  authenticateMiddleware,
  requireAnyPermission(['edit_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const body = (req.body || {}) as {
      shelf?: string;
      items?: Array<{ part_id: number; counted_qty: number; notes?: string }>;
    };
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'Informe os itens da contagem.' });
      return;
    }
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();
    let adjustedCount = 0;

    const tx = db.transaction(() => {
      for (const item of items) {
        const partId = Number(item.part_id);
        const counted = Math.floor(Number(item.counted_qty));
        if (!Number.isFinite(counted) || counted < 0) {
          throw new Error('Quantidade contada não pode ser negativa.');
        }
        const row = db.prepare('SELECT id, name, quantity, shelf FROM workshop_parts WHERE id = ?').get(partId) as
          | { id: number; name: string; quantity: number; shelf: string }
          | undefined;
        if (!row) continue;
        const delta = counted - Number(row.quantity || 0);
        if (delta !== 0) {
          db.prepare('UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
            counted,
            req.user!.full_name,
            nowIso,
            partId
          );
          db.prepare(`
            INSERT INTO workshop_part_movements (
              part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg, reason, actor_name, user_id, created_at
            ) VALUES (?, 'AJUSTE', ?, ?, '', '', '', ?, ?, ?, ?)
          `).run(
            partId,
            delta,
            counted,
            `Contagem estante ${String(body.shelf || row.shelf || '-').toUpperCase()}${item.notes ? `: ${item.notes}` : ''}`,
            req.user!.full_name,
            req.user!.id,
            stamp
          );
          adjustedCount += 1;
        }
      }
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'CONTAGEM_ESTANTE',
        entityId: String(body.shelf || 'TODAS'),
        summary: `Contagem na estante ${String(body.shelf || 'TODAS').toUpperCase()}: ${items.length} conferida(s), ${adjustedCount} ajustada(s)`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });

    try {
      tx();
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro na contagem.' });
      return;
    }

    broadcastSync('oficina_parts', 'shelf_count', body.shelf || 'all', req.user!.full_name);
    res.json({ ok: true, checked: items.length, adjusted: adjustedCount });
  }
);

app.put(
  '/api/oficina/parts/:id',
  authenticateMiddleware,
  requireAnyPermission(['edit_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Peça não encontrada.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const toIdentify = b.to_identify !== undefined ? Boolean(b.to_identify) : Boolean(existing.to_identify);
    const name = b.name !== undefined ? String(b.name).trim() : String(existing.name);
    if (!name) {
      res.status(400).json({ error: 'Nome da peça é obrigatório.' });
      return;
    }
    const nextQty = b.quantity !== undefined ? Math.floor(Number(b.quantity)) : Number(existing.quantity);
    if (!Number.isFinite(nextQty) || nextQty < 0) {
      res.status(400).json({ error: 'A quantidade não pode ser negativa.' });
      return;
    }
    const nextMin = b.min_stock !== undefined ? Math.max(0, Math.floor(Number(b.min_stock))) : Number(existing.min_stock);
    const originType =
      b.origin_type !== undefined
        ? String(b.origin_type).trim().toUpperCase() === 'RETIRADA'
          ? 'RETIRADA'
          : 'NOVA'
        : String(existing.origin_type || 'NOVA');
    const originRg =
      originType === 'RETIRADA'
        ? String(b.origin_rg !== undefined ? b.origin_rg : existing.origin_rg || '')
            .trim()
            .toUpperCase()
        : '';
    const referenceType =
      b.reference_type !== undefined
        ? normalizePartReferenceType(b.reference_type)
        : normalizePartReferenceType(existing.reference_type);
    const invoiceNumber =
      b.invoice_number !== undefined
        ? String(b.invoice_number).trim().slice(0, 60)
        : String(existing.invoice_number || '');
    const entryDate =
      b.entry_date !== undefined
        ? String(b.entry_date).trim().slice(0, 20)
        : String(existing.entry_date || '');
    const supplier =
      b.supplier !== undefined
        ? String(b.supplier).trim().slice(0, 140)
        : String(existing.supplier || '');
    const unit =
      b.unit !== undefined
        ? String(b.unit).trim().toUpperCase().slice(0, 12) || 'UN'
        : String(existing.unit || 'UN') || 'UN';
    const addr = buildPartAddress(
      b.shelf !== undefined ? b.shelf : existing.shelf,
      b.rack_level !== undefined ? b.rack_level : existing.rack_level,
      b.box !== undefined ? b.box : existing.box,
      b.address_code !== undefined ? b.address_code : existing.address_code
    );
    const nowIso = new Date().toISOString();
    const stamp = getNowBrSp();
    const prevQty = Number(existing.quantity || 0);

    db.prepare(`
      UPDATE workshop_parts
      SET code = ?, name = ?, compatible_models = ?, quantity = ?, min_stock = ?,
          shelf = ?, rack_level = ?, box = ?, address_code = ?,
          origin_type = ?, origin_rg = ?, reference_type = ?, invoice_number = ?, entry_date = ?, supplier = ?, unit = ?,
          to_identify = ?, notes = ?,
          updated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(
      b.code !== undefined ? String(b.code).trim().toUpperCase() : String(existing.code || ''),
      name,
      b.compatible_models !== undefined ? String(b.compatible_models).trim() : String(existing.compatible_models || ''),
      nextQty,
      nextMin,
      addr.shelf,
      addr.rack_level,
      addr.box,
      addr.address_code,
      originType,
      originRg,
      referenceType,
      invoiceNumber,
      entryDate,
      supplier,
      unit,
      toIdentify ? 1 : 0,
      b.notes !== undefined ? String(b.notes).trim() : String(existing.notes || ''),
      req.user!.full_name,
      nowIso,
      partId
    );

    if (nextQty !== prevQty) {
      db.prepare(`
        INSERT INTO workshop_part_movements (
          part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
          invoice_number, entry_date, reference_type,
          reason, actor_name, user_id, created_at
        ) VALUES (?, 'AJUSTE', ?, ?, '', '', ?, ?, ?, ?, 'Ajuste manual na ficha da peça', ?, ?, ?)
      `).run(
        partId,
        nextQty - prevQty,
        nextQty,
        originRg,
        invoiceNumber,
        entryDate,
        referenceType,
        req.user!.full_name,
        req.user!.id,
        stamp
      );
    }

    const updated = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown>;
    broadcastSync('oficina_parts', 'update', partId, req.user!.full_name);
    res.json({ ok: true, part: mapWorkshopPartRow(updated) });
  }
);

app.delete(
  '/api/oficina/parts/:id',
  authenticateMiddleware,
  requireAnyPermission(['delete_parts', 'manage_parts']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Peça não encontrada.' });
      return;
    }
    db.prepare('DELETE FROM workshop_parts WHERE id = ?').run(partId);
    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'PECA_EXCLUIDA',
      entityId: String(partId),
      summary: `Peça removida: ${String(existing.name || partId)}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('oficina_parts', 'delete', partId, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post(
  '/api/oficina/parts/:id/photo',
  authenticateMiddleware,
  requireAnyPermission(['create_parts', 'edit_parts', 'manage_parts']),
  uploadMemory.single('file'),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Peça não encontrada.' });
      return;
    }
    let buffer: Buffer | null = null;
    let rawName = 'foto.jpg';
    let rawMime = '';
    if (req.file && req.file.buffer) {
      buffer = req.file.buffer;
      rawName = req.file.originalname || 'foto.jpg';
      rawMime = String(req.file.mimetype || '').toLowerCase();
    } else if (req.body && typeof req.body.dataUrl === 'string') {
      const match = String(req.body.dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        rawMime = match[1].toLowerCase();
        const mimeExt = rawMime.includes('png') ? '.png' : rawMime.includes('webp') ? '.webp' : '.jpg';
        rawName = `foto${mimeExt}`;
        buffer = Buffer.from(match[2], 'base64');
      }
    }
    if (!buffer || buffer.length === 0) {
      res.status(400).json({ error: 'Envie uma imagem válida.' });
      return;
    }
    let validatedExt = '.jpg';
    try {
      const validated = inspectAndValidateUpload(buffer, rawName, rawMime, new Set(['jpg', 'png', 'webp']));
      validatedExt = validated.ext;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imagem inválida para peça.' });
      return;
    }
    const partsImgDir = path.join(getOficinaImagesDirectory(), 'parts');
    fs.mkdirSync(partsImgDir, { recursive: true });
    const fileName = `part_${partId}_${Date.now()}${validatedExt}`;
    const relPath = path.posix.join('parts', fileName);
    fs.writeFileSync(path.join(partsImgDir, fileName), buffer);

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE workshop_parts SET photo_path = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
      relPath,
      req.user!.full_name,
      nowIso,
      partId
    );
    const updated = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown>;
    broadcastSync('oficina_parts', 'photo', partId, req.user!.full_name);
    res.json({ ok: true, part: mapWorkshopPartRow(updated) });
  }
);

app.get(
  '/api/oficina/parts/:id/photo',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const row = db.prepare('SELECT photo_path FROM workshop_parts WHERE id = ?').get(partId) as { photo_path: string } | undefined;
    if (!row || !row.photo_path) {
      res.status(404).json({ error: 'Foto não encontrada.' });
      return;
    }
    const abs = resolveSafeSubpath(getOficinaImagesDirectory(), row.photo_path);
    if (!abs || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Arquivo de foto não encontrado.' });
      return;
    }
    res.sendFile(abs);
  }
);

app.post(
  '/api/oficina/parts/:id/move',
  authenticateMiddleware,
  requireAnyPermission(['edit_parts', 'manage_parts', 'edit_os']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const b = (req.body || {}) as Record<string, unknown>;
    const moveType = String(b.movement_type || '').trim().toUpperCase();
    if (!['ENTRADA', 'SAIDA', 'AJUSTE'].includes(moveType)) {
      res.status(400).json({ error: 'Tipo de movimentação inválido (use ENTRADA, SAIDA ou AJUSTE).' });
      return;
    }
    const rawQty = Math.floor(Number(b.quantity ?? 0));
    if (!Number.isFinite(rawQty) || (moveType !== 'AJUSTE' && rawQty <= 0) || (moveType === 'AJUSTE' && rawQty < 0)) {
      res.status(400).json({ error: 'Quantidade inválida.' });
      return;
    }
    const osId = String(b.os_id || '').trim();
    const osCode = String(b.os_code || '').trim();
    const rg = String(b.rg || '').trim().toUpperCase();
    const invoiceNumber = String(b.invoice_number || '').trim().slice(0, 60);
    const entryDate = String(b.entry_date || '').trim().slice(0, 20);
    const referenceType = normalizePartReferenceType(b.reference_type);
    const reason = String(b.reason || '').trim();
    const actorName = String(b.actor_name || '').trim() || req.user!.full_name;
    const stamp = getNowBrSp();
    const nowIso = new Date().toISOString();

    const existing = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Peça não encontrada.' });
      return;
    }
    const currentQty = Number(existing.quantity || 0);
    let nextQty = currentQty;
    let delta = 0;
    if (moveType === 'ENTRADA') {
      delta = rawQty;
      nextQty = currentQty + rawQty;
    } else if (moveType === 'SAIDA') {
      delta = -rawQty;
      nextQty = currentQty - rawQty;
    } else {
      nextQty = rawQty;
      delta = rawQty - currentQty;
    }

    if (nextQty < 0) {
      res.status(400).json({
        error: `Estoque não pode ficar negativo (saldo atual: ${currentQty}, saída solicitada: ${rawQty}).`,
      });
      return;
    }

    const effectiveNf = invoiceNumber || String(existing.invoice_number || '');
    const effectiveDate = entryDate || (moveType === 'ENTRADA' ? nowIso.slice(0, 10) : String(existing.entry_date || ''));
    const effectiveRef = referenceType || normalizePartReferenceType(existing.reference_type);

    const tx = db.transaction(() => {
      if (moveType === 'ENTRADA') {
        db.prepare(`
          UPDATE workshop_parts
          SET quantity = ?, invoice_number = ?, entry_date = ?, reference_type = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(nextQty, effectiveNf, effectiveDate, effectiveRef, req.user!.full_name, nowIso, partId);
      } else {
        db.prepare('UPDATE workshop_parts SET quantity = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(
          nextQty,
          req.user!.full_name,
          nowIso,
          partId
        );
      }
      db.prepare(`
        INSERT INTO workshop_part_movements (
          part_id, movement_type, qty_delta, qty_after, os_id, os_code, rg,
          invoice_number, entry_date, reference_type,
          reason, actor_name, user_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        partId,
        moveType,
        delta,
        nextQty,
        osId,
        osCode,
        rg,
        invoiceNumber || (moveType === 'ENTRADA' ? effectiveNf : ''),
        entryDate || nowIso.slice(0, 10),
        effectiveRef,
        reason,
        actorName,
        req.user!.id,
        stamp
      );

      recordAuditLog(db, {
        module: 'OFICINA',
        action: `PECA_${moveType}`,
        entityRg: rg,
        entityId: String(partId),
        summary: `${moveType} de ${Math.abs(delta)}x ${String(existing.name)} (saldo ${nextQty})${invoiceNumber ? ` · NF ${invoiceNumber}` : ''}${effectiveRef ? ` · ${effectiveRef}` : ''}${osCode ? ` · OS ${osCode}` : ''} · ${actorName}`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();

    const updated = db.prepare('SELECT * FROM workshop_parts WHERE id = ?').get(partId) as Record<string, unknown>;
    broadcastSync('oficina_parts', 'move', partId, req.user!.full_name);
    res.json({ ok: true, part: mapWorkshopPartRow(updated) });
  }
);

app.get(
  '/api/oficina/parts/:id/movements',
  authenticateMiddleware,
  requireAnyPermission(['view_parts', 'view_oficina', 'manage_parts']),
  (req, res) => {
    const db = getDb();
    const partId = Number(req.params.id);
    const rows = db
      .prepare('SELECT * FROM workshop_part_movements WHERE part_id = ? ORDER BY id DESC LIMIT 100')
      .all(partId);
    res.json({ movements: rows });
  }
);

app.get('/api/oficina/state', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock']), (_req, res) => {
  const db = getDb();
  const state = getOficinaStateRows(db);
  const stockMaintenanceEquipments = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, os, data_estoque, tag_comment, rua, patrimonio, voltagem, sta, updated_at
      FROM equipments
      WHERE is_active = 1
        AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
      ORDER BY updated_at DESC, rg ASC
    `)
    .all();

  const stockCatalogHints = {
    cdds: (db.prepare("SELECT DISTINCT TRIM(cdd) as v FROM equipments WHERE is_active = 1 AND TRIM(cdd) != ''").all() as Array<{ v: string }>).map((r) => r.v),
    marcas: (db.prepare("SELECT DISTINCT TRIM(logomarca) as v FROM equipments WHERE is_active = 1 AND TRIM(logomarca) != ''").all() as Array<{ v: string }>).map((r) => r.v),
    modelos: (db.prepare("SELECT DISTINCT TRIM(modelo) as v FROM equipments WHERE is_active = 1 AND TRIM(modelo) != ''").all() as Array<{ v: string }>).map((r) => r.v),
  };

  const serverAttachmentList = db
    .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC')
    .all();

  const stockAttachmentList = db
    .prepare('SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments ORDER BY created_at DESC LIMIT 1000')
    .all();

  res.json({
    ...state,
    stockMaintenanceEquipments,
    stockCatalogHints,
    serverAttachmentList,
    stockAttachmentList,
  });
});

app.put(
  '/api/oficina/state',
  authenticateMiddleware,
  requireAnyPermission([
    'create_os',
    'edit_os',
    'conclude_os',
    'reopen_os',
    'delete_os',
    'import_os',
    'manage_parts',
    'create_parts',
    'edit_parts',
    'delete_parts',
    'manage_settings',
  ]),
  (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      orders?: Array<Record<string, unknown>>;
      parts?: string[];
      config?: Record<string, unknown> | null;
      allowEmptyOverwrite?: boolean;
      allowReplaceAll?: boolean;
    };
    if (!body || !Array.isArray(body.orders) || !Array.isArray(body.parts)) {
      res.status(400).json({ error: 'Payload inválido para estado da Oficina.' });
      return;
    }

    const db = getDb();
    const prevState = getOficinaStateRows(db);
    const prevOrders = Array.isArray(prevState.orders) ? (prevState.orders as Array<Record<string, unknown>>) : [];
    const prevParts = Array.isArray(prevState.parts) ? (prevState.parts as string[]) : [];
    const prevConfig =
      prevState.config && typeof prevState.config === 'object' ? (prevState.config as Record<string, unknown>) : null;

    let authorized: ReturnType<typeof authorizeAndPrepareOficinaState>;
    try {
      authorized = authorizeAndPrepareOficinaState({
        role: req.user!.role,
        permissions: req.user!.permissions,
        prevOrders,
        nextOrders: body.orders,
        prevParts,
        nextParts: body.parts,
        prevConfig,
        nextConfig: body.config ?? null,
        allowEmptyOverwrite: body.allowEmptyOverwrite,
        allowReplaceAll: body.allowReplaceAll,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Permissão insuficiente na Oficina.';
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.slice('FORBIDDEN:'.length) });
        return;
      }
      res.status(400).json({ error: msg });
      return;
    }

    // Create automatic safety backup BEFORE any explicit replace-all / bulk-clear operation
    if ((body.allowReplaceAll || body.allowEmptyOverwrite) && prevOrders.length > 0 && authorized.removedOrderIds.length > 0) {
      try {
        createSyncSnapshotBackup(db, req.user!.full_name, 'Backup automático pré-substituição de OS da Oficina');
      } catch (err) {
        writeSystemLog('WARN', 'Aviso ao criar backup pré-substituição da Oficina', { error: String(err) });
      }
    }

    const effectiveOrders = authorized.effectiveOrders;

    const prevMap = new Map(prevOrders.map((o) => [String(o.id || ''), o]));
    const nextMap = new Map(effectiveOrders.map((o) => [String(o.id || ''), o]));
    const removedSet = new Set(authorized.removedOrderIds);

    const now = new Date().toISOString();
    const nextUpdatedAt = Date.now();
    const upsert = db.prepare(`
      INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `);
    const upsertOrderRow = db.prepare(`
      INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        version = excluded.version,
        data_json = excluded.data_json,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);

    const tx = db.transaction(() => {
      const normalizedOut: Array<Record<string, unknown>> = [];
      for (const [oid, nextO] of nextMap.entries()) {
        if (!oid) continue;
        const prevO = prevMap.get(oid);
        const existingRow = db.prepare('SELECT version, data_json FROM workshop_orders WHERE id = ?').get(oid) as
          | { version: number; data_json: string }
          | undefined;
        const changed = !prevO || JSON.stringify({ ...prevO, version: undefined }) !== JSON.stringify({ ...nextO, version: undefined });
        const nextVer = existingRow
          ? changed
            ? Number(existingRow.version) + 1
            : Number(existingRow.version)
          : Math.max(1, Number(nextO.version || 1));
        const withVer = { ...nextO, id: oid, version: nextVer };
        normalizedOut.push(withVer);
        if (!existingRow || changed) {
          upsertOrderRow.run(oid, nextVer, JSON.stringify(withVer), req.user!.full_name, now);
        }

        const rg = String(nextO.rg || '').trim();
        const osLabel = String(nextO.osOrcamento || oid);
        if (!prevO) {
          recordAuditLog(db, {
            module: 'OFICINA',
            action: 'OS_CRIADA',
            entityRg: rg,
            entityId: oid,
            summary: `OS ${osLabel} criada na Oficina${rg ? ` (RG ${rg})` : ''}`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        } else if (changed) {
          const wasConcl = isOrderConcludedState(prevO);
          const isConcl = isOrderConcludedState(nextO);
          const action = !wasConcl && isConcl ? 'OS_CONCLUIDA' : wasConcl && !isConcl ? 'OS_REABERTA' : 'OS_EDITADA';
          recordAuditLog(db, {
            module: 'OFICINA',
            action,
            entityRg: rg,
            entityId: oid,
            summary: `${action === 'OS_CONCLUIDA' ? 'OS concluída' : action === 'OS_REABERTA' ? 'OS reaberta' : 'OS atualizada'}: ${osLabel}${rg ? ` (RG ${rg})` : ''}`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
      }

      for (const [oid, prevO] of prevMap.entries()) {
        if (!nextMap.has(oid) && removedSet.has(oid)) {
          db.prepare('DELETE FROM workshop_orders WHERE id = ?').run(oid);
          recordAuditLog(db, {
            module: 'OFICINA',
            action: 'OS_EXCLUIDA',
            entityRg: String(prevO.rg || ''),
            entityId: oid,
            summary: `OS ${String(prevO.osOrcamento || oid)} excluída da Oficina (substituição em lote)`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
      }

      upsert.run('initialized', JSON.stringify(true), now);
      upsert.run('updatedAt', JSON.stringify(nextUpdatedAt), now);
      upsert.run('orders', JSON.stringify(normalizedOut), now);
      upsert.run('parts', JSON.stringify(authorized.effectiveParts), now);
      upsert.run('config', JSON.stringify(authorized.effectiveConfig), now);
    });
    tx();

    broadcastSync('oficina', 'update', 'state', req.user!.full_name);
    for (const [oid, nextO] of nextMap.entries()) {
      if (!oid) continue;
      const priorityPayload = buildPriorityAssignedPayload(prevMap.get(oid), { ...nextO, id: oid }, req.user!);
      if (priorityPayload) {
        broadcastSync('oficina', 'priority_assigned', oid, req.user!.full_name, priorityPayload);
      }
    }
    res.json({ ok: true, updatedAt: nextUpdatedAt });
  }
);

app.post(
  '/api/oficina/sync-stock-condition',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'conclude_os', 'manage_scrap']),
  (req: AuthenticatedRequest, res) => {
    const { rg, condicao, status, obs } = req.body as {
      rg?: string;
      condicao?: string;
      status?: string;
      obs?: string;
    };
    const cleanRg = String(rg || '').trim();
    if (!cleanRg || !condicao?.trim()) {
      res.status(400).json({ error: 'Informe RG e nova condição para atualizar o Estoque.' });
      return;
    }

    const db = getDb();
    let eq = db.prepare('SELECT rg, condicao, status FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
      | { rg: string; condicao: string; status: string }
      | undefined;
    if (!eq) {
      const normRg = normalizeOrderRgForLookup(cleanRg);
      if (normRg) {
        eq = db
          .prepare(
            "SELECT rg, condicao, status FROM equipments WHERE is_active = 1 AND REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(rg)), '-', ''), '.', ''), ' ', ''), '/', '') = ? LIMIT 1"
          )
          .get(normRg) as { rg: string; condicao: string; status: string } | undefined;
      }
    }
    if (!eq) {
      res.status(404).json({ error: `Equipamento RG ${cleanRg} não encontrado no estoque ativo.` });
      return;
    }

    const canonicalRg = eq.rg;
    const now = new Date().toISOString();
    const nextStatus = status?.trim() || eq.status;
    db.prepare('UPDATE equipments SET condicao = ?, status = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      condicao.trim(),
      nextStatus,
      now,
      req.user!.full_name,
      canonicalRg
    );
    syncEquipmentCatalogs(db);

    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
      VALUES (?, 'OFICINA_RETORNO', ?, ?, ?, ?)
    `).run(
      canonicalRg,
      `Oficina atualizou condição para "${condicao.trim()}"${obs ? ` · ${obs}` : ''}`,
      JSON.stringify({ previousCondicao: eq.condicao, condicao: condicao.trim(), previousStatus: eq.status, status: nextStatus }),
      req.user!.full_name,
      now
    );

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'SINCRONIZAR_ESTOQUE',
      entityRg: canonicalRg,
      summary: `Condição atualizada no Estoque para "${condicao.trim()}" via Oficina`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    broadcastSync('equipments', 'update', canonicalRg, req.user!.full_name);
    res.json({ ok: true, rg: canonicalRg, condicao: condicao.trim(), status: nextStatus });
  }
);

app.post(
  '/api/oficina/order/update-os-number',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      res.status(403).json({ error: 'Apenas o administrativo pode alterar o número de OS.' });
      return;
    }
    const { orderId, oldOs, newOs, rg } = req.body as {
      orderId?: string;
      oldOs?: string;
      newOs?: string;
      rg?: string;
    };
    const cleanOrderId = String(orderId || '').trim();
    const cleanOldOs = String(oldOs || '').trim();
    const cleanNewOs = String(newOs || '').trim();
    const cleanRg = String(rg || '').trim();

    if (!cleanOrderId || !cleanNewOs) {
      res.status(400).json({ error: 'Informe orderId e o novo número de OS.' });
      return;
    }

    const db = getDb();
    const paths = ensureTecDirectories();
    const now = new Date().toISOString();

    const attRows = db
      .prepare('SELECT id, slot, file_name, rel_path, mime_type FROM oficina_attachments WHERE order_id = ?')
      .all(cleanOrderId) as Array<{ id: number; slot: string; file_name: string; rel_path: string; mime_type: string }>;

    let renamedCount = 0;
    const renameErrors: string[] = [];
    for (const att of attRows) {
      let movedFile = false;
      let oldAbs = '';
      let newAbs = '';
      try {
        const ext = path.extname(att.file_name) || '.jpg';
        const safeOs = cleanNewOs.replace(/[^a-zA-Z0-9_-]/g, '') || 'OS';
        const newFileName = `${safeOs}_${att.slot}${ext}`;
        const newRelPath = `${sanitizeOficinaPart(cleanOrderId)}_${sanitizeOficinaPart(att.slot)}_${newFileName}`;

        const oficinaImagesDir = getOficinaImagesDirectory();
        oldAbs = resolveSafeSubpath(oficinaImagesDir, att.rel_path);
        newAbs = resolveSafeSubpath(oficinaImagesDir, newRelPath);

        movedFile = renameFileWithoutOverwrite(oldAbs, newAbs);

        db.prepare('UPDATE oficina_attachments SET file_name = ?, rel_path = ? WHERE id = ?').run(
          newFileName,
          newRelPath,
          att.id
        );
        renamedCount++;
      } catch (err) {
        if (movedFile && oldAbs && newAbs) {
          try {
            renameFileWithoutOverwrite(newAbs, oldAbs);
          } catch (rollbackError) {
            renameErrors.push(
              `${att.file_name}: ${String(err)}; também não foi possível restaurar o nome anterior: ${String(rollbackError)}`
            );
            continue;
          }
        }
        renameErrors.push(`${att.file_name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (cleanRg) {
      const eq = db.prepare('SELECT id, rg, os FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
        | { id: number; rg: string; os: string }
        | undefined;
      if (eq) {
        db.prepare('UPDATE equipments SET os = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
          cleanNewOs,
          now,
          req.user!.full_name,
          cleanRg
        );

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
          VALUES (?, 'OFICINA_NUMERO_OS', ?, ?, ?, ?)
        `).run(
          cleanRg,
          `OS alterada de "${cleanOldOs || '-'}" para "${cleanNewOs}" na Oficina`,
          JSON.stringify({ previousOs: cleanOldOs, newOs: cleanNewOs, orderId: cleanOrderId }),
          req.user!.full_name,
          now
        );
      }
    }

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'ALTERACAO_NUMERO_OS',
      entityRg: cleanRg || undefined,
      entityId: cleanOrderId,
      summary:       `Número da OS alterado de "${cleanOldOs || '-'}" para "${cleanNewOs}" (${renamedCount} anexo(s) renomeados; ${renameErrors.length} falha(s))`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    broadcastSync('oficina', 'update', cleanOrderId, req.user!.full_name);
    res.json({ ok: renameErrors.length === 0, orderId: cleanOrderId, newOs: cleanNewOs, renamedCount, errors: renameErrors });
  }
);

app.post(
  '/api/oficina/sync-technician-parecer',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    const { orderId, rg, parecerTecnico, situacao, observacoes, temperaturaFinal } = req.body as {
      orderId?: string;
      rg?: string;
      parecerTecnico?: string;
      situacao?: string;
      observacoes?: string;
      temperaturaFinal?: string;
    };
    const cleanRg = String(rg || '').trim();
    const cleanOrderId = String(orderId || '').trim();
    const cleanParecer = String(parecerTecnico || '').trim();
    const cleanSituacao = String(situacao || '').trim();
    const cleanObs = String(observacoes || '').trim();

    const db = getDb();
    const now = new Date().toISOString();

    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && cleanOrderId) {
      const orderRow = db.prepare('SELECT data_json FROM workshop_orders WHERE id = ?').get(cleanOrderId) as
        | { data_json: string }
        | undefined;
      if (orderRow?.data_json) {
        try {
          const ordObj = JSON.parse(orderRow.data_json) as Record<string, unknown>;
          if (Boolean(ordObj.bloqueado)) {
            res.status(403).json({ error: getTechnicianLockReasonMessage(ordObj) });
            return;
          }
        } catch {
          // ignore malformed JSON
        }
      }
    }

    if (cleanRg) {
      const eq = db.prepare('SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
        | { id: number; rg: string; tag_comment: string }
        | undefined;
      if (eq) {
        const prevTag = String(eq.tag_comment || '').trim();
        const oficinaPart = `[Oficina: ${cleanParecer || cleanSituacao}]${cleanObs ? ` ${cleanObs}` : ''}`;
        const cleanedPrev = prevTag.replace(/\[Oficina:[^\]]*\].*$/, '').replace(/[\s|·-]+$/, '').trim();
        const comment = cleanedPrev ? `${cleanedPrev} | ${oficinaPart}` : oficinaPart;
        db.prepare('UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
          comment,
          now,
          req.user!.full_name,
          cleanRg
        );

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
          VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)
        `).run(
          cleanRg,
          `Parecer Técnico da Oficina: ${cleanParecer || '-'} (${cleanSituacao || '-'})${cleanObs ? ` · Obs: ${cleanObs}` : ''}`,
          JSON.stringify({ parecerTecnico: cleanParecer, situacao: cleanSituacao, observacoes: cleanObs, temperaturaFinal, orderId: cleanOrderId }),
          req.user!.full_name,
          now
        );
      }
    }

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'PARECER_TECNICO',
      entityRg: cleanRg || undefined,
      entityId: cleanOrderId,
      summary: `Parecer registrado por ${req.user!.full_name}: "${cleanParecer || '-'}" (${cleanSituacao || '-'})${cleanRg ? ` no RG ${cleanRg}` : ''}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    if (cleanRg) {
      broadcastSync('equipments', 'update', cleanRg, req.user!.full_name);
    }
    broadcastSync('oficina', 'update', cleanOrderId, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post(
  '/api/oficina/technician-presence',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const now = new Date().toISOString();
    const userName = req.user!.full_name || req.user!.username;
    const summary = `${userName} acessou a Área do Técnico`;
    const recent = db
      .prepare("SELECT id, created_at FROM technician_activity_logs WHERE user_id = ? AND action_type = 'ENTRADA' ORDER BY id DESC LIMIT 1")
      .get(req.user!.id) as { id: number; created_at: string } | undefined;

    let loggedId = recent?.id || 0;
    const isDuplicateWindow = recent && Date.now() - new Date(recent.created_at).getTime() < 30_000;
    if (!isDuplicateWindow) {
      const info = db
        .prepare(
          'INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
        )
        .run(
          req.user!.id,
          userName,
          'ENTRADA',
          '',
          '',
          summary,
          JSON.stringify({ role: req.user!.role, userAgent: String(req.headers['user-agent'] || '').slice(0, 120) }),
          now
        );
      loggedId = Number(info.lastInsertRowid);
      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'ACESSO_TECNICO',
        summary,
        userId: req.user!.id,
        userName,
      });
      broadcastSync('technician_activity', 'entry', loggedId, userName, {
        summary,
        details: { actionType: 'ENTRADA', userName, actorId: req.user!.id, actorUsername: req.user!.username },
      });
    }
    res.json({ ok: true, id: loggedId });
  }
);

app.post(
  '/api/oficina/technician-update',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const cleanOrderId = String(body.orderId || '').trim();
    const cleanRg = String(body.rg || '').trim();
    const patch = (body.patch && typeof body.patch === 'object' ? body.patch : {}) as Record<string, unknown>;
    const summaryText = String(body.summary || '').trim();

    if (!cleanOrderId && !cleanRg) {
      res.status(400).json({ error: 'Informe orderId ou rg da OS.' });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const state = getOficinaStateRows(db);
    const orders = Array.isArray(state.orders) ? [...(state.orders as Array<Record<string, unknown>>)] : [];
    const targetNormRg = normalizeOrderRgForLookup(cleanRg);

    let idx = orders.findIndex((o) => cleanOrderId && String(o.id || '') === cleanOrderId);
    if (idx < 0 && targetNormRg) {
      idx = orders.findIndex((o) => {
        if (normalizeOrderRgForLookup(String(o.rg || '')) !== targetNormRg) return false;
        if (typeof o.concluidoManual === 'boolean') return !o.concluidoManual;
        return !String(o.statusOS || '').toUpperCase().includes('CONCLU') && !o.dataConclusao;
      });
    }

    let updatedOrder: Record<string, unknown>;
    const prevOrderSnapshot: Record<string, unknown> | null = idx >= 0 ? { ...orders[idx] } : null;
    const allowedTechFields = [
      'parecerTecnico',
      'pecasSelecionadas',
      'pecasQuantidades',
      'pecasObservacoesMapa',
      'resumoPecas',
      'pecasObservacao',
      'observacoes',
      'temperaturaFinal',
      'checklistTecnico',
      'statusChecklist',
      'checklistPdfData',
      'anexos',
      'tecnicoResponsavel',
      'etapaOperacional',
      'motivoParada',
      'motivoParadaDetalhe',
      'motivoParadaPecaNome',
      'motivoParadaEm',
      'motivoParadaPor',
      'situacaoAtual',
      'statusOS',
      'avaliado',
      'avaliadoPor',
      'avaliadoEm',
      'avaliadoPorPerfil',
      'avaliadoResumo',
      'auditadoPor',
      'auditadoEm',
      'auditadoPorPerfil',
      'auditadoResumo',
      'enviadoMetalfrio',
      'enviadoMetalfrioEm',
      'enviadoMetalfrioPor',
      'lastTouchedBy',
      'lastTouchedAt',
      'lastTouchedSummary',
    ];
    const validStages = new Set(['', 'AVALIACAO', 'REPARO', 'HIGIENIZACAO', 'TESTE', 'EMBALAGEM']);
    const validPauseReasons = new Set(['', 'PECA', 'TECNICO', 'METALFRIO', 'OUTRO']);
    const allowedTechSituations = new Set([
      'AGUARDANDO AVALIACAO',
      'AGUARDANDO PECA',
      'PARADA',
      'EM CONSERTO',
      'EM ANALISE',
      'PENDENTE',
      'EM ABERTO',
    ]);

    if (idx >= 0) {
      if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO' && isOrderLockedForTechnicianState(orders[idx])) {
        res.status(403).json({
          error: getTechnicianLockReasonMessage(orders[idx]),
        });
        return;
      }
      updatedOrder = { ...orders[idx] };
    } else {
      const eq = cleanRg
        ? (db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as Record<string, unknown> | undefined)
        : undefined;
      const todayBr = new Date().toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      updatedOrder = {
        id: cleanOrderId || `os-tech-${Date.now()}`,
        createdAt: now,
        osOrcamento: String(patch.osOrcamento || ''),
        osReprocesso: '',
        situacaoAtual: 'PENDENTE',
        tipoManutencao: 'REPROCESSO',
        cdd: String(patch.cdd || eq?.cdd || ''),
        marca: String(patch.marca || eq?.logomarca || ''),
        rg: cleanRg || String(eq?.rg || ''),
        modelo: String(patch.modelo || eq?.modelo || ''),
        referenciaAmbev: String(patch.referenciaAmbev || eq?.etiqueta || ''),
        stockOrigin: Boolean(patch.stockOrigin),
        dataEntradaEstoque: String(eq?.data_estoque || ''),
        dataAvaliacao: todayBr,
        dataFinalizacao: '',
        dataPrevisao: '',
        previsaoEntrega: '',
        dataConclusao: '',
        statusOS: 'PENDENTE',
        valor: 0,
        tecnico: req.user!.full_name,
        tecnicoResponsavel: req.user!.full_name,
        recapOrcado: '',
        statusChecklist: 'PENDENTE',
        encerradoColdOrcamento: false,
        encerradoColdReprocesso: false,
        concluidoManual: false,
        checklistTecnico: [],
        parecerTecnico: '',
        observacoes: '',
        pecasSelecionadas: [],
        resumoPecas: '',
        pecasObservacao: '',
        temperaturaFinal: '',
        anexos: [],
        historico: [],
      };
    }

    const canEvaluate = String(req.user!.role || '').trim().toUpperCase() === 'TECNICO';

    for (const k of allowedTechFields) {
      if (patch[k] !== undefined) {
        if (k === 'anexos' && !Array.isArray(patch[k])) continue;
        if (k === 'etapaOperacional') {
          const stNorm = String(patch[k] || '').trim().toUpperCase();
          if (!validStages.has(stNorm)) continue;
          updatedOrder[k] = stNorm;
          continue;
        }
        if (k === 'motivoParada') {
          const pauseNorm = String(patch[k] || '').trim().toUpperCase();
          if (!validPauseReasons.has(pauseNorm)) continue;
          updatedOrder[k] = pauseNorm;
          continue;
        }
        if ((k === 'situacaoAtual' || k === 'statusOS') && canEvaluate) {
          const sitNorm = String(patch[k] || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim()
            .toUpperCase();
          if (!allowedTechSituations.has(sitNorm)) continue;
        }
        updatedOrder[k] = patch[k];
      }
    }
    if (!Array.isArray(updatedOrder.anexos)) {
      updatedOrder.anexos = [];
    }

    const isPauseUpdate = Boolean(String(patch.motivoParada || '').trim());
    const isPartRequestUpdate = Boolean(body.partRequestUpdate);
    if (canEvaluate && !isPauseUpdate && !isPartRequestUpdate && !String(updatedOrder.parecerTecnico || '').trim()) {
      res.status(400).json({
        error: 'Obrigatório: marque ou digite o Parecer Técnico (pode ser "EM ANÁLISE") antes de salvar.',
      });
      return;
    }
    const prevReturnMotivo = String(updatedOrder.devolvidoAoTecnicoMotivo || '').trim();
    const wasReturned = Boolean(
      prevReturnMotivo ||
        String(updatedOrder.devolvidoAoTecnicoEm || '').trim() ||
        String(updatedOrder.devolvidoAoTecnicoPor || '').trim()
    );
    const stampBr = getNowBrSp();
    if (canEvaluate && patch.avaliado !== false && (!isPartRequestUpdate || Boolean(String(updatedOrder.parecerTecnico || '').trim()))) {
      updatedOrder.avaliado = true;
      updatedOrder.avaliadoPor = String(patch.avaliadoPor || req.user!.full_name);
      updatedOrder.avaliadoEm = String(patch.avaliadoEm || now);
      updatedOrder.avaliadoPorPerfil = 'TECNICO';
      updatedOrder.avaliadoResumo = String(
        patch.avaliadoResumo || summaryText || updatedOrder.lastTouchedSummary || ''
      );
      updatedOrder.tecnicoResponsavel = String(
        patch.tecnicoResponsavel || updatedOrder.tecnicoResponsavel || req.user!.full_name
      );
      updatedOrder.tecnico = String(
        updatedOrder.tecnico || updatedOrder.tecnicoResponsavel || req.user!.full_name
      );
      updatedOrder.lastTouchedBy = String(patch.lastTouchedBy || req.user!.full_name);
      updatedOrder.lastTouchedAt = String(patch.lastTouchedAt || now);
      if (summaryText) {
        updatedOrder.lastTouchedSummary = summaryText;
      }
      if (wasReturned && !isPauseUpdate && !isPartRequestUpdate) {
        updatedOrder.devolvidoAoTecnicoPor = '';
        updatedOrder.devolvidoAoTecnicoEm = '';
        updatedOrder.devolvidoAoTecnicoMotivo = '';
        updatedOrder.aguardandoConferenciaOrigem = 'TECNICO';
        updatedOrder.aguardandoConferenciaPor = req.user!.full_name;
        updatedOrder.aguardandoConferenciaEm = stampBr;
        updatedOrder.aguardandoConferenciaObs = prevReturnMotivo
          ? `Tratativa enviada pelo técnico (Devolução: ${prevReturnMotivo})`
          : 'Tratativa de devolução enviada pelo técnico';
        updatedOrder.conferido = false;
        updatedOrder.conferidoEm = '';
        updatedOrder.conferidoPor = '';
        updatedOrder.customTabId = '';
        updatedOrder.pinnedTabId = 'tech_bench';
      }
      updatedOrder.solicitacaoReabertura = false;
      updatedOrder.solicitacaoReaberturaPor = '';
      updatedOrder.solicitacaoReaberturaEm = '';
      updatedOrder.solicitacaoReaberturaMotivo = '';
    } else if (canEvaluate && isPartRequestUpdate) {
      updatedOrder.lastTouchedBy = String(patch.lastTouchedBy || req.user!.full_name);
      updatedOrder.lastTouchedAt = String(patch.lastTouchedAt || now);
      if (summaryText) {
        updatedOrder.lastTouchedSummary = summaryText;
      }
    } else if (!canEvaluate) {
      const existing = idx >= 0 ? orders[idx] : undefined;
      updatedOrder.avaliado = Boolean(existing?.avaliado);
      updatedOrder.avaliadoPor = existing?.avaliadoPor ?? '';
      updatedOrder.avaliadoEm = existing?.avaliadoEm ?? '';
      updatedOrder.avaliadoPorPerfil = existing?.avaliadoPorPerfil ?? '';
      updatedOrder.avaliadoResumo = existing?.avaliadoResumo ?? '';
      updatedOrder.auditadoPor = String(patch.auditadoPor || req.user!.full_name);
      updatedOrder.auditadoEm = String(patch.auditadoEm || now);
      updatedOrder.auditadoPorPerfil = String(req.user!.role || '');
      updatedOrder.auditadoResumo = String(patch.auditadoResumo || summaryText || 'Auditoria / Revisão');
      if (patch.concluidoManual !== undefined) updatedOrder.concluidoManual = Boolean(patch.concluidoManual);
      if (patch.concluidoEm !== undefined) updatedOrder.concluidoEm = String(patch.concluidoEm || '');
      if (patch.concluidoPor !== undefined) updatedOrder.concluidoPor = String(patch.concluidoPor || '');
      if (patch.dataFinalizacao !== undefined) updatedOrder.dataFinalizacao = String(patch.dataFinalizacao || '');
      if (patch.pinnedTabId !== undefined) updatedOrder.pinnedTabId = String(patch.pinnedTabId || '');
      if (patch.customTabId !== undefined) updatedOrder.customTabId = String(patch.customTabId || '');
    }

    if (canEvaluate) {
      updatedOrder = sanitizeTechnicianOrderMutation(prevOrderSnapshot, updatedOrder, req.user!.full_name, stampBr);
    }
    const becameWaitingTrocaPeca =
      isOrderWaitingTrocaPecaApprovalState(updatedOrder) &&
      !isOrderWaitingTrocaPecaApprovalState(prevOrderSnapshot || {});
    if (canEvaluate) {
      const isInitialPartOrderSave =
        isParecerTrocaDePecaState(updatedOrder.parecerTecnico) &&
        !isOrderWaitingTrocaPecaApprovalState(updatedOrder) &&
        String(updatedOrder.trocaPecaAprovacaoStatus || '').trim().toUpperCase() !== 'APROVADO';
      const partsResumo = String(updatedOrder.resumoPecas || '').trim();
      const pauseLabel = String(updatedOrder.motivoParadaPecaNome || updatedOrder.motivoParadaDetalhe || updatedOrder.motivoParada || '').trim();
      let sendType = 'ATUALIZACAO';
      let sendSummary = String(updatedOrder.avaliadoResumo || summaryText || updatedOrder.parecerTecnico || 'Atualização técnica').trim();
      if (becameWaitingTrocaPeca) {
        sendType = 'APROVACAO_TROCA_PECA';
        sendSummary = partsResumo ? `2ª troca de peça: ${partsResumo}` : 'Solicitação de aprovação para 2ª troca de peça';
      } else if (wasReturned && !isPauseUpdate && !isPartRequestUpdate) {
        sendType = 'TRATATIVA';
        sendSummary = prevReturnMotivo ? `Tratativa: ${prevReturnMotivo}` : 'Tratativa enviada pelo técnico';
      } else if (isPauseUpdate) {
        sendType = 'PAUSADA';
        sendSummary = pauseLabel ? `Pausada: ${pauseLabel}` : 'OS pausada pelo técnico';
      } else if (isInitialPartOrderSave || isPartRequestUpdate) {
        sendType = 'PEDIDO_PECA';
        sendSummary = partsResumo ? `Pedido de peças: ${partsResumo}` : 'Pedido inicial de peças (Troca de Peça)';
      }
      updatedOrder.customTabId = '';
      updatedOrder.pinnedTabId = 'tech_bench';
      updatedOrder.ultimoEnvioTecnicoEm = stampBr;
      updatedOrder.ultimoEnvioTecnicoPor = req.user!.full_name;
      updatedOrder.ultimoEnvioTecnicoTipo = sendType;
      updatedOrder.ultimoEnvioTecnicoResumo = sendSummary;
    }

    const histEntry = body.historyEntry;
    if (histEntry && typeof histEntry === 'object') {
      const prevHist = Array.isArray(updatedOrder.historico) ? updatedOrder.historico : [];
      updatedOrder.historico = [histEntry, ...prevHist].slice(0, 80);
    } else if (canEvaluate && wasReturned) {
      const prevHist = Array.isArray(updatedOrder.historico) ? updatedOrder.historico : [];
      updatedOrder.historico = [
        {
          at: stampBr,
          action: `Tratativa de devolução salva por ${req.user!.full_name}`,
          detail: prevReturnMotivo ? `Motivo tratado: ${prevReturnMotivo}` : 'Devolução tratada pelo técnico',
        },
        ...prevHist,
      ].slice(0, 80);
    }
    if (becameWaitingTrocaPeca) {
      const prevHist = Array.isArray(updatedOrder.historico) ? updatedOrder.historico : [];
      updatedOrder.historico = [
        {
          at: stampBr,
          action: `2ª solicitação de "TROCA DE PEÇA" registrada por ${req.user!.full_name}`,
          detail: 'OS bloqueada automaticamente aguardando aprovação do ADM.',
        },
        ...prevHist,
      ].slice(0, 80);
    }

    const finalOrderId = String(updatedOrder.id || cleanOrderId);
    const existingOrderRow = db
      .prepare('SELECT version FROM workshop_orders WHERE id = ?')
      .get(finalOrderId) as { version: number } | undefined;
    const nextVersion = existingOrderRow
      ? Number(existingOrderRow.version) + 1
      : Math.max(1, Number(updatedOrder.version || 1));
    updatedOrder.id = finalOrderId;
    updatedOrder.version = nextVersion;
    updatedOrder.anexos = mergeLiveServerAttachmentsIntoAnexos(db, finalOrderId, updatedOrder.anexos);

    if (idx >= 0) {
      orders[idx] = updatedOrder;
    } else {
      orders.unshift(updatedOrder);
    }

    const upsertOrderRow = db.prepare(`
      INSERT INTO workshop_orders (id, version, data_json, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        version = excluded.version,
        data_json = excluded.data_json,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);

    const finalRg = String(updatedOrder.rg || cleanRg).trim();
    const cleanParecer = String(updatedOrder.parecerTecnico || '').trim();
    const cleanObs = String(updatedOrder.observacoes || '').trim();
    const cleanSituacao = String(updatedOrder.situacao || '').trim();
    const cleanPartsSummary = String(updatedOrder.resumoPecas || '').trim();
    const checklistDone = String(updatedOrder.statusChecklist || '').toUpperCase() === 'CHECKLIST FEITO' || String(updatedOrder.statusChecklist || '').toUpperCase() === 'OK';
    const actSummary =
      summaryText ||
      `${req.user!.full_name} atualizou RG ${finalRg || '-'}${cleanParecer ? ` · ${cleanParecer}` : ''}${cleanPartsSummary ? ` · Peças: ${cleanPartsSummary}` : ''}${checklistDone ? ' · CHECKLIST FEITO' : ''}`;

    let nextUpdatedAt = Date.now();
    const tx = db.transaction(() => {
      const existingCountRow = db.prepare('SELECT COUNT(*) as c FROM workshop_orders').get() as { c: number };
      if (Number(existingCountRow?.c || 0) === 0 && orders.length > 0) {
        for (const ord of orders) {
          const oid = String(ord.id || '').trim();
          if (!oid) continue;
          const ver = Math.max(1, Number(ord.version || 1));
          upsertOrderRow.run(oid, ver, JSON.stringify({ ...ord, id: oid, version: ver }), req.user!.full_name, now);
        }
      } else {
        upsertOrderRow.run(finalOrderId, nextVersion, JSON.stringify(updatedOrder), req.user!.full_name, now);
      }
      nextUpdatedAt = syncWorkshopOrdersMirror(db).updatedAt;

      if (finalRg) {
        const eq = db.prepare('SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1').get(finalRg) as
          | { id: number; rg: string; tag_comment: string }
          | undefined;
        if (eq) {
          const prevTag = String(eq.tag_comment || '').trim();
          const oficinaPart = `[Oficina: ${cleanParecer || cleanSituacao}]${cleanPartsSummary ? ` Peças: ${cleanPartsSummary}.` : ''}${cleanObs ? ` ${cleanObs}` : ''}`;
          const cleanedPrev = prevTag.replace(/\[Oficina:[^\]]*\].*$/, '').replace(/[\s|·-]+$/, '').trim();
          const comment = cleanedPrev ? `${cleanedPrev} | ${oficinaPart}` : oficinaPart;
          db.prepare('UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
            comment,
            now,
            req.user!.full_name,
            finalRg
          );
          db.prepare(
            "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)"
          ).run(
            finalRg,
            actSummary,
            JSON.stringify({ parecerTecnico: cleanParecer, resumoPecas: cleanPartsSummary, statusChecklist: updatedOrder.statusChecklist, orderId: finalOrderId }),
            req.user!.full_name,
            now
          );
        }
      }

      db.prepare(
        'INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
      ).run(
        req.user!.id,
        req.user!.full_name,
        'ATUALIZACAO',
        finalOrderId,
        finalRg,
        actSummary,
        JSON.stringify({
          parecerTecnico: cleanParecer,
          pecasSelecionadas: updatedOrder.pecasSelecionadas || [],
          resumoPecas: cleanPartsSummary,
          statusChecklist: updatedOrder.statusChecklist || 'PENDENTE',
          temperaturaFinal: updatedOrder.temperaturaFinal || '',
        }),
        now
      );

      recordAuditLog(db, {
        module: 'OFICINA',
        action: 'ATUALIZACAO_TECNICO',
        entityRg: finalRg || undefined,
        entityId: finalOrderId,
        summary: actSummary,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });
    tx();

    if (finalRg) {
      broadcastSync('equipments', 'update', finalRg, req.user!.full_name);
    }
    broadcastSync('oficina', 'update', finalOrderId, req.user!.full_name);
    broadcastSync('technician_activity', 'update', finalOrderId, req.user!.full_name, {
      summary: actSummary,
      details: {
        orderId: finalOrderId,
        rg: finalRg,
        osOrcamento: String(updatedOrder.osOrcamento || '').trim(),
        actionType: 'ATUALIZACAO',
        checklistDone,
        actorId: req.user!.id,
        actorUsername: req.user!.username,
      },
    });
    if (becameWaitingTrocaPeca) {
      const osLabel = String(updatedOrder.osOrcamento || finalOrderId);
      const trocaSummary = `OS ${osLabel}${finalRg ? ` (RG ${finalRg})` : ''} marcou TROCA DE PEÇA e aguarda aprovação do ADM`;
      broadcastSync('oficina', 'troca_peca_pending', finalOrderId, req.user!.full_name, {
        summary: trocaSummary,
        details: {
          orderId: finalOrderId,
          rg: finalRg,
          osOrcamento: osLabel,
          actorId: req.user!.id,
          actorUsername: req.user!.username,
        },
      });
    }
    res.json({ ok: true, updatedAt: nextUpdatedAt, order: updatedOrder });
  }
);

const normalizeRgCompact = (val: unknown): string =>
  String(val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const SQL_NORM_RG_COL = "REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(rg)), '-', ''), '.', ''), ' ', ''), '/', '')";
const SQL_NORM_EQUIP_RG_COL = "REPLACE(REPLACE(REPLACE(REPLACE(UPPER(TRIM(equipment_rg)), '-', ''), '.', ''), ' ', ''), '/', '')";

app.get('/api/oficina/attachments/list', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock', 'edit_os']), (req, res) => {
  const orderId = String(req.query.orderId || '').trim();
  const rg = String(req.query.rg || '').trim();
  const rgNorm = normalizeRgCompact(rg);
  const db = getDb();
  let rows: Array<Record<string, unknown>> = [];
  if (orderId && rgNorm) {
    rows = db
      .prepare(`SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? OR (TRIM(rg) != '' AND ${SQL_NORM_RG_COL} = ?) ORDER BY uploaded_at DESC`)
      .all(orderId, rgNorm) as Array<Record<string, unknown>>;
  } else if (orderId) {
    rows = db
      .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC')
      .all(orderId) as Array<Record<string, unknown>>;
  } else if (rgNorm) {
    rows = db
      .prepare(`SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE TRIM(rg) != '' AND ${SQL_NORM_RG_COL} = ? ORDER BY uploaded_at DESC`)
      .all(rgNorm) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 5000')
      .all() as Array<Record<string, unknown>>;
  }

  let stockAttachments: Array<Record<string, unknown>> = [];
  if (rgNorm) {
    stockAttachments = db
      .prepare(`SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments WHERE ${SQL_NORM_EQUIP_RG_COL} = ? ORDER BY created_at DESC`)
      .all(rgNorm) as Array<Record<string, unknown>>;
  } else {
    stockAttachments = db
      .prepare('SELECT id, equipment_rg, category, original_name, mime_type, size_bytes, uploaded_by, created_at FROM attachments ORDER BY created_at DESC LIMIT 5000')
      .all() as Array<Record<string, unknown>>;
  }

  res.json({ attachments: rows, stockAttachments });
});

// Configurable Oficina Images Folder (safe migration / use existing + reindex)
app.get(
  '/api/oficina/images-folder',
  authenticateMiddleware,
  requireAnyPermission(['view_oficina', 'manage_settings', 'manage_backups', 'manage_attachments']),
  (_req, res) => {
    try {
      res.json(inspectOficinaImagesDirectory());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao consultar pasta de imagens da oficina.' });
    }
  }
);

app.put(
  '/api/oficina/images-folder',
  authenticateMiddleware,
  requireAnyPermission(['manage_settings', 'manage_backups', 'manage_attachments']),
  (req: AuthenticatedRequest, res) => {
    const { directory, mode } = req.body as { directory?: string; mode?: 'migrate' | 'use_existing' };
    const safeMode: 'migrate' | 'use_existing' = mode === 'use_existing' ? 'use_existing' : 'migrate';
    try {
      const result = setOficinaImagesDirectory(String(directory || ''), safeMode);
      recordAuditLog(getDb(), {
        module: 'OFICINA',
        action: 'PASTA_IMAGENS_OFICINA',
        summary: `Pasta de imagens da oficina alterada (${safeMode}): ${result.directory} (${result.copiedFiles} copiadas, ${result.skippedFiles} mantidas)`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
      broadcastSync('settings', 'oficina-images-folder', result.directory, req.user!.full_name);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Não foi possível alterar a pasta de imagens da oficina.' });
    }
  }
);

app.post(
  '/api/oficina/images-folder/reindex',
  authenticateMiddleware,
  requireAnyPermission(['manage_settings', 'manage_backups', 'manage_attachments', 'edit_os']),
  (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const imagesDir = getOficinaImagesDirectory();
    const rows = db
      .prepare('SELECT id, order_id, slot, file_name, rel_path FROM oficina_attachments')
      .all() as Array<{ id: number; order_id: string; slot: string; file_name: string; rel_path: string }>;

    const diskFiles = new Map<string, string>();
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) {
          const rel = path.relative(imagesDir, full).replace(/\\/g, '/');
          diskFiles.set(entry.name.toLowerCase(), rel);
        }
      }
    };
    walk(imagesDir);

    let found = 0;
    let recovered = 0;
    let missing = 0;
    for (const row of rows) {
      let exists = false;
      try {
        const abs = resolveSafeSubpath(imagesDir, row.rel_path);
        exists = fs.existsSync(abs);
      } catch {
        exists = false;
      }
      if (exists) {
        found += 1;
        continue;
      }
      const prefix = `${sanitizeOficinaPart(row.order_id)}_${sanitizeOficinaPart(row.slot)}_`.toLowerCase();
      let matchRel = diskFiles.get(path.basename(row.rel_path).toLowerCase()) || diskFiles.get(row.file_name.toLowerCase());
      if (!matchRel) {
        for (const [fnameLower, rel] of diskFiles.entries()) {
          if (fnameLower.startsWith(prefix)) {
            matchRel = rel;
            break;
          }
        }
      }
      if (matchRel) {
        db.prepare('UPDATE oficina_attachments SET rel_path = ? WHERE id = ?').run(matchRel, row.id);
        recovered += 1;
      } else {
        missing += 1;
      }
    }

    writeSystemLog('INFO', `Reindexação da pasta de imagens da oficina por ${req.user!.full_name}`, {
      total: rows.length,
      found,
      recovered,
      missing,
    });
    res.json({ ok: true, directory: imagesDir, total: rows.length, found, recovered, missing });
  }
);

app.get(
  '/api/oficina/attachments/:orderId/:slot/raw',
  authenticateMiddleware,
  requireAnyPermission(['view_oficina', 'view_stock', 'edit_os']),
  (req, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    if (!VALID_OFICINA_SLOTS.has(slot)) {
      res.status(400).json({ error: 'Slot de anexo da oficina inválido.' });
      return;
    }
    const rg = String(req.query.rg || '').trim();
    const rgNorm = normalizeRgCompact(rg);
    const db = getDb();
    let row = db
      .prepare('SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at FROM oficina_attachments WHERE order_id = ? AND slot = ?')
      .get(orderId, slot) as
      | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string }
      | undefined;
    if (!row && rgNorm) {
      row = db
        .prepare(`SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at FROM oficina_attachments WHERE TRIM(rg) != '' AND ${SQL_NORM_RG_COL} = ? AND slot = ? ORDER BY uploaded_at DESC LIMIT 1`)
        .get(rgNorm, slot) as
        | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string }
        | undefined;
    }
    if (!row) {
      res.status(404).json({ error: 'Anexo da oficina não encontrado.' });
      return;
    }
    const oficinaImagesDir = getOficinaImagesDirectory();
    const abs = resolveSafeSubpath(oficinaImagesDir, row.rel_path);
    if (!fs.existsSync(abs)) {
      res.status(404).json({ error: 'Arquivo físico do anexo não encontrado.' });
      return;
    }
    const serving = getSafeServingMeta(row.mime_type, row.file_name);
    const download = req.query.download === '1' || serving.forceAttachment;
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', serving.contentType);
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(path.basename(row.file_name))}"`
    );
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    if (row.uploaded_at) {
      res.setHeader('X-Attachment-Uploaded-At', String(row.uploaded_at));
    }
    fs.createReadStream(abs).pipe(res);
  }
);

app.post(
  '/api/oficina/attachments/:orderId/open-in-explorer',
  authenticateMiddleware,
  requireAnyPermission(['view_oficina', 'view_stock', 'edit_os']),
  (req, res) => {
    const remoteIp = String(req.socket?.remoteAddress || req.ip || '').trim();
    const forwardedFor = String(req.headers['x-forwarded-for'] || '').trim();
    const isLoopback =
      !forwardedFor &&
      (remoteIp === '127.0.0.1' ||
        remoteIp === '::1' ||
        remoteIp === '::ffff:127.0.0.1' ||
        remoteIp === 'localhost');

    if (process.platform !== 'win32' || !isLoopback) {
      res.json({
        ok: false,
        supported: false,
        message: 'Abrir pasta no Windows está disponível no programa instalado localmente no PC.',
      });
      return;
    }

    const orderId = String(req.params.orderId || '').trim();
    const body = (req.body || {}) as {
      slot?: string;
      rg?: string;
      osLabel?: string;
      alternateOrderIds?: string[];
    };
    const requestedSlot = String(body.slot || '').trim();
    const rg = String(body.rg || '').trim();
    const rgNorm = normalizeRgCompact(rg);
    const osLabelRaw = String(body.osLabel || rg || orderId || 'OS').trim();
    const safeFolderLabel = osLabelRaw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'OS';
    const altIds = Array.isArray(body.alternateOrderIds)
      ? body.alternateOrderIds.map((v) => String(v || '').trim()).filter(Boolean)
      : [];

    const db = getDb();
    const allOrderIds = Array.from(new Set([orderId, ...altIds].filter(Boolean)));
    type AttRow = {
      order_id: string;
      slot: string;
      file_name: string;
      rel_path: string;
      uploaded_at: string;
    };
    const collected: AttRow[] = [];
    for (const oid of allOrderIds) {
      const rows = db
        .prepare(
          'SELECT order_id, slot, file_name, rel_path, uploaded_at FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC'
        )
        .all(oid) as AttRow[];
      collected.push(...rows);
    }
    if (rgNorm) {
      const rgRows = db
        .prepare(
          `SELECT order_id, slot, file_name, rel_path, uploaded_at FROM oficina_attachments WHERE TRIM(rg) != '' AND ${SQL_NORM_RG_COL} = ? ORDER BY uploaded_at DESC`
        )
        .all(rgNorm) as AttRow[];
      collected.push(...rgRows);
    }

    const bySlot = new Map<string, AttRow>();
    for (const r of collected) {
      if (!bySlot.has(r.slot)) {
        bySlot.set(r.slot, r);
      }
    }

    const oficinaImagesDir = getOficinaImagesDirectory();
    const exportRoot = path.join(os.tmpdir(), 'TEC_Anexos_OS');
    const exportDir = path.join(exportRoot, `OS_${safeFolderLabel}`);
    fs.mkdirSync(exportDir, { recursive: true });

    try {
      for (const existing of fs.readdirSync(exportDir)) {
        const p = path.join(exportDir, existing);
        if (fs.statSync(p).isFile()) {
          fs.unlinkSync(p);
        }
      }
    } catch {
      // ignora erro ao limpar arquivos temporários anteriores
    }

    const copiedBySlot = new Map<string, string>();
    for (const [slotKey, row] of bySlot.entries()) {
      try {
        const srcAbs = resolveSafeSubpath(oficinaImagesDir, row.rel_path);
        if (!fs.existsSync(srcAbs)) continue;
        const cleanName = path.basename(row.file_name || `${safeFolderLabel}_${slotKey}.jpg`).replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );
        const destAbs = path.join(exportDir, cleanName || `${slotKey}.jpg`);
        fs.copyFileSync(srcAbs, destAbs);
        copiedBySlot.set(slotKey, destAbs);
      } catch {
        // ignora arquivo inválido
      }
    }

    if (copiedBySlot.size === 0) {
      res.status(404).json({ ok: false, supported: true, error: 'Nenhum arquivo físico encontrado para esta OS.' });
      return;
    }

    const selectedTarget = requestedSlot ? copiedBySlot.get(requestedSlot) : undefined;
    try {
      const args = selectedTarget ? [`/select,${selectedTarget}`] : [exportDir];
      const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore', shell: false });
      child.unref();
      res.json({ ok: true, supported: true, count: copiedBySlot.size, folderPath: exportDir });
    } catch (err) {
      res.status(500).json({
        ok: false,
        supported: true,
        error: err instanceof Error ? err.message : 'Falha ao abrir pasta no Windows Explorer.',
      });
    }
  }
);

app.get('/api/oficina/attachments/:orderId/:slot', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock', 'edit_os']), (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  const slot = String(req.params.slot || '').trim();
  if (!VALID_OFICINA_SLOTS.has(slot)) {
    res.status(400).json({ error: 'Slot de anexo da oficina inválido.' });
    return;
  }
  const rg = String(req.query.rg || '').trim();
  const rgNorm = normalizeRgCompact(rg);
  const db = getDb();
  let row = db
    .prepare('SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? AND slot = ?')
    .get(orderId, slot) as
    | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string; rg?: string; uploaded_by?: string }
    | undefined;
  if (!row && rgNorm) {
    row = db
      .prepare(`SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE TRIM(rg) != '' AND ${SQL_NORM_RG_COL} = ? AND slot = ? ORDER BY uploaded_at DESC LIMIT 1`)
      .get(rgNorm, slot) as
      | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string; rg?: string; uploaded_by?: string }
      | undefined;
  }
  if (!row) {
    res.status(404).json({ error: 'Anexo da oficina não encontrado.' });
    return;
  }
  const oficinaImagesDir = getOficinaImagesDirectory();
  const abs = resolveSafeSubpath(oficinaImagesDir, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico do anexo não encontrado.' });
    return;
  }
  const buf = fs.readFileSync(abs);
  const serving = getSafeServingMeta(row.mime_type, row.file_name);
  const dataUrl = `data:${serving.contentType};base64,${buf.toString('base64')}`;
  res.json({
    ok: true,
    orderId: row.order_id,
    slot: row.slot,
    fileName: row.file_name,
    mimeType: serving.contentType,
    uploadedAt: row.uploaded_at,
    rg: row.rg || '',
    uploadedBy: row.uploaded_by || 'Sistema',
    dataUrl,
  });
});

function saveOficinaAttachmentToDisk(
  orderId: string,
  slot: string,
  buf: Buffer,
  fileName: string,
  mimeType: string,
  rg: string,
  actorName: string,
  actorMeta?: { userId?: number; role?: string }
) {
  if (!VALID_OFICINA_SLOTS.has(slot)) {
    throw new Error(`Slot de anexo inválido (${slot}).`);
  }
  if (buf.length > 25 * 1024 * 1024) {
    throw new Error('Anexo excede o limite máximo de 25 MB.');
  }
  const validated = inspectAndValidateUpload(buf, fileName, mimeType, OFICINA_UPLOAD_FORMATS);
  const baseStem = sanitizeOficinaPart(path.basename(fileName, path.extname(fileName))) || `${orderId}_${slot}`;
  const safeFileName = `${baseStem}${validated.ext}`;
  const storedRel = `${sanitizeOficinaPart(orderId)}_${sanitizeOficinaPart(slot)}_${safeFileName}`;
  const oficinaImagesDir = getOficinaImagesDirectory();
  const db = getDb();
  if (String(actorMeta?.role || '').trim().toUpperCase() === 'TECNICO') {
    const orderRow = db.prepare('SELECT data_json FROM workshop_orders WHERE id = ?').get(orderId) as
      | { data_json: string }
      | undefined;
    if (orderRow?.data_json) {
      try {
        const orderObj = JSON.parse(orderRow.data_json) as Record<string, unknown>;
        if (isOrderLockedForTechnicianState(orderObj)) {
          throw new Error(`FORBIDDEN:${getTechnicianLockReasonMessage(orderObj)}`);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('FORBIDDEN:')) {
          throw err;
        }
      }
    }
  }
  const prevRow = db
    .prepare('SELECT rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?')
    .get(orderId, slot) as { rel_path?: string } | undefined;

  const abs = resolveSafeSubpath(oficinaImagesDir, storedRel);
  fs.writeFileSync(abs, buf);

  if (prevRow?.rel_path && prevRow.rel_path !== storedRel) {
    unlinkOficinaFileIfUnreferenced(db, prevRow.rel_path, orderId, slot);
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO oficina_attachments (order_id, slot, file_name, mime_type, size_bytes, rel_path, uploaded_at, rg, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(order_id, slot) DO UPDATE SET
      file_name = excluded.file_name,
      mime_type = excluded.mime_type,
      size_bytes = excluded.size_bytes,
      rel_path = excluded.rel_path,
      uploaded_at = excluded.uploaded_at,
      rg = excluded.rg,
      uploaded_by = excluded.uploaded_by
  `).run(orderId, slot, safeFileName, validated.mimeType, buf.length, storedRel, now, rg, actorName, now);

  recordAuditLog(db, {
    module: 'OFICINA',
    action: 'ANEXO_OFICINA',
    entityRg: rg,
    entityId: orderId,
    summary: `Anexo salvo na Oficina (${slot}): ${safeFileName}`,
    userId: actorMeta?.userId,
    userName: actorName,
  });

  if (actorMeta?.role === 'TECNICO') {
    const actSummary = `${actorName} enviou anexo (${slot})${rg ? ` no RG ${rg}` : ''}: ${safeFileName}`;
    db.prepare(
      'INSERT INTO technician_activity_logs (user_id, user_name, action_type, order_id, rg, summary, details_json, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(actorMeta.userId ?? null, actorName, 'ANEXO', orderId, rg, actSummary, JSON.stringify({ slot, fileName: safeFileName }), now);
    broadcastSync('technician_activity', 'attachment', orderId, actorName, {
      summary: actSummary,
      details: { orderId, rg, slot, actionType: 'ANEXO', actorId: actorMeta.userId },
    });
  }

  broadcastSync('oficina', 'attachment', orderId, actorName);
  return {
    ok: true,
    orderId,
    slot,
    fileName: safeFileName,
    mimeType: validated.mimeType,
    size: buf.length,
    uploadedAt: now,
    rg,
    uploadedBy: actorName,
  };
}

// Multipart upload (ideal for mobile camera photos without base64 JSON inflation)
app.post(
  '/api/oficina/attachments/:orderId/:slot/upload',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'manage_attachments', 'edit_stock']),
  uploadMemory.single('file'),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const rg = String(req.body?.rg || '').trim();
    const file = req.file;
    if (!orderId || !slot || !file) {
      res.status(400).json({ error: 'Envie o arquivo e informe orderId/slot.' });
      return;
    }
    try {
      const saved = saveOficinaAttachmentToDisk(
        orderId,
        slot,
        file.buffer,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        rg,
        req.user!.full_name,
        { userId: req.user!.id, role: req.user!.role }
      );
      res.json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar anexo.';
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.slice('FORBIDDEN:'.length) });
        return;
      }
      res.status(400).json({ error: msg });
    }
  }
);

app.put(
  '/api/oficina/attachments/:orderId/:slot',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const { fileName, mimeType, dataUrl, rg } = req.body as {
      fileName?: string;
      mimeType?: string;
      dataUrl?: string;
      rg?: string;
    };
    if (!orderId || !slot || !dataUrl) {
      res.status(400).json({ error: 'Dados do anexo da oficina incompletos.' });
      return;
    }
    const commaIdx = dataUrl.indexOf(',');
    const base64Part = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const buf = Buffer.from(base64Part, 'base64');
    try {
      const saved = saveOficinaAttachmentToDisk(
        orderId,
        slot,
        buf,
        fileName || '',
        mimeType || 'application/octet-stream',
        String(rg || '').trim(),
        req.user!.full_name,
        { userId: req.user!.id, role: req.user!.role }
      );
      res.json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar anexo.';
      if (msg.startsWith('FORBIDDEN:')) {
        res.status(403).json({ error: msg.slice('FORBIDDEN:'.length) });
        return;
      }
      res.status(400).json({ error: msg });
    }
  }
);

app.delete(
  '/api/oficina/attachments/order/:orderId',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'delete_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const db = getDb();
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      const orderRow = db.prepare('SELECT data_json FROM workshop_orders WHERE id = ?').get(orderId) as
        | { data_json: string }
        | undefined;
      if (orderRow?.data_json) {
        try {
          const parsedOrder = JSON.parse(orderRow.data_json) as Record<string, unknown>;
          if (isOrderLockedForTechnicianState(parsedOrder)) {
            res.status(403).json({
              error: getTechnicianLockReasonMessage(parsedOrder),
            });
            return;
          }
        } catch {
          // ignore malformed JSON
        }
      }
    }
    const rows = db.prepare('SELECT rel_path FROM oficina_attachments WHERE order_id = ?').all(orderId) as Array<{ rel_path: string }>;
    db.prepare('DELETE FROM oficina_attachments WHERE order_id = ?').run(orderId);
    for (const r of rows) {
      unlinkOficinaFileIfUnreferenced(db, r.rel_path);
    }
    broadcastSync('oficina', 'attachment-delete', orderId, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.delete(
  '/api/oficina/attachments/:orderId/:slot',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'delete_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const db = getDb();
    // Never fall back to matching by RG on DELETE — otherwise deleting a slot on one OS destroys historical photos on other OSes of the same equipment!
    const row = db.prepare('SELECT order_id, rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?').get(orderId, slot) as
      | { order_id: string; rel_path: string }
      | undefined;
    if (String(req.user!.role || '').trim().toUpperCase() === 'TECNICO') {
      const targetOrderId = String(row?.order_id || orderId).trim();
      const orderRow = targetOrderId
        ? (db.prepare('SELECT data_json FROM workshop_orders WHERE id = ?').get(targetOrderId) as
            | { data_json: string }
            | undefined)
        : undefined;
      if (orderRow?.data_json) {
        try {
          const parsedOrder = JSON.parse(orderRow.data_json) as Record<string, unknown>;
          if (isOrderLockedForTechnicianState(parsedOrder)) {
            res.status(403).json({
              error: getTechnicianLockReasonMessage(parsedOrder),
            });
            return;
          }
        } catch {
          // ignore malformed JSON
        }
      }
    }
    if (row) {
      db.prepare('DELETE FROM oficina_attachments WHERE order_id = ? AND slot = ?').run(row.order_id, slot);
      unlinkOficinaFileIfUnreferenced(db, row.rel_path);
      broadcastSync('oficina', 'attachment-delete', row.order_id, req.user!.full_name);
    }
    res.json({ ok: true });
  }
);

// ============================================================
// ROTAS & LOGÍSTICA (Programação Diária Ambev + Cadastro PDV)
// ============================================================

const ROUTE_READ_PERMS = ['view_rotas'] as const;
const ROUTE_WRITE_PERMS = ['edit_rotas', 'create_rotas'] as const;
const ROUTE_CREATE_PERMS = ['create_rotas'] as const;
const ROUTE_EDIT_PERMS = ['edit_rotas'] as const;
const ROUTE_DELETE_PERMS = ['delete_rotas'] as const;
const ROUTE_IMPORT_PERMS = ['import_rotas'] as const;

const cleanRouteText = (val: unknown, maxLen = 250): string =>
  String(val ?? '').trim().slice(0, maxLen);

const normalizeRouteDateIso = (val: unknown): string => {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const br = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (br) {
    const d = br[1].padStart(2, '0');
    const m = br[2].padStart(2, '0');
    const y = br[3].length === 2 ? `20${br[3]}` : br[3];
    return `${y}-${m}-${d}`;
  }
  return raw.slice(0, 20);
};

const normalizePdvCode = (val: unknown): string =>
  String(val ?? '').trim().toUpperCase().slice(0, 60);

const normalizeRouteContract = (val: unknown): 'AMBEV' | 'LABASQUE' => {
  const s = String(val ?? '').trim().toUpperCase();
  if (s.includes('LABASQ')) return 'LABASQUE';
  return 'AMBEV';
};

const upsertPdvFromRoute = (
  db: ReturnType<typeof getDb>,
  data: {
    cod_pdv: string;
    cliente?: string;
    cidade_bairro?: string;
    setor?: string;
    canal?: string;
    solicitante?: string;
    endereco?: string;
    observacoes?: string;
    lat?: number | null;
    lng?: number | null;
    place_id?: string;
    formatted_address?: string;
  },
  actorName: string,
  overwriteEmpty = false
) => {
  const cod = normalizePdvCode(data.cod_pdv);
  if (!cod || cod === 'N/A' || cod === '-' || cod === '0') return;
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM logistics_pdvs WHERE cod_pdv = ?').get(cod) as
    | Record<string, string | number | null>
    | undefined;
  const pick = (nextVal: string | undefined, prevVal: string | number | null | undefined, maxLen = 250) => {
    const clean = cleanRouteText(nextVal ?? '', maxLen);
    if (overwriteEmpty) return clean;
    return clean || String(prevVal || '');
  };
  const pickOptText = (nextVal: string | undefined, prevVal: string | number | null | undefined, maxLen = 300) => {
    if (nextVal === undefined) return String(prevVal || '');
    const clean = cleanRouteText(nextVal, maxLen);
    if (overwriteEmpty) return clean;
    return clean || String(prevVal || '');
  };
  const pickCoord = (nextVal: number | null | undefined, prevVal: unknown): number | null => {
    if (nextVal === undefined) {
      const prevNum = typeof prevVal === 'number' ? prevVal : Number(prevVal);
      return Number.isFinite(prevNum) && prevVal !== null && prevVal !== '' ? prevNum : null;
    }
    if (nextVal === null) return null;
    const num = Number(nextVal);
    return Number.isFinite(num) ? num : null;
  };
  db.prepare(`
    INSERT INTO logistics_pdvs (
      cod_pdv, cliente, cidade_bairro, setor, canal, solicitante, endereco, observacoes,
      lat, lng, place_id, formatted_address, updated_by, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cod_pdv) DO UPDATE SET
      cliente = excluded.cliente,
      cidade_bairro = excluded.cidade_bairro,
      setor = excluded.setor,
      canal = excluded.canal,
      solicitante = excluded.solicitante,
      endereco = excluded.endereco,
      observacoes = excluded.observacoes,
      lat = excluded.lat,
      lng = excluded.lng,
      place_id = excluded.place_id,
      formatted_address = excluded.formatted_address,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(
    cod,
    pick(data.cliente, existing?.cliente),
    pick(data.cidade_bairro, existing?.cidade_bairro),
    pick(data.setor, existing?.setor),
    pick(data.canal, existing?.canal),
    pick(data.solicitante, existing?.solicitante),
    pick(data.endereco, existing?.endereco),
    pick(data.observacoes, existing?.observacoes),
    pickCoord(data.lat, existing?.lat),
    pickCoord(data.lng, existing?.lng),
    pickOptText(data.place_id, existing?.place_id, 180),
    pickOptText(data.formatted_address, existing?.formatted_address, 300),
    actorName,
    now
  );
};

app.get(
  '/api/routes/pdvs',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS]),
  (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const db = getDb();
    let rows: Array<Record<string, unknown>>;
    if (q) {
      const like = `%${q}%`;
      rows = db
        .prepare(`
          SELECT * FROM logistics_pdvs
          WHERE LOWER(cod_pdv) LIKE ? OR LOWER(cliente) LIKE ? OR LOWER(cidade_bairro) LIKE ? OR LOWER(setor) LIKE ? OR LOWER(solicitante) LIKE ?
          ORDER BY updated_at DESC, cod_pdv ASC
          LIMIT 2000
        `)
        .all(like, like, like, like, like) as Array<Record<string, unknown>>;
    } else {
      rows = db
        .prepare('SELECT * FROM logistics_pdvs ORDER BY updated_at DESC, cod_pdv ASC LIMIT 2000')
        .all() as Array<Record<string, unknown>>;
    }
    res.json({ pdvs: rows });
  }
);

app.get(
  '/api/routes/pdvs/:codPdv',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS]),
  (req, res) => {
    const cod = normalizePdvCode(req.params.codPdv);
    if (!cod) {
      res.status(400).json({ error: 'Código do PDV inválido.' });
      return;
    }
    const db = getDb();
    const row = db.prepare('SELECT * FROM logistics_pdvs WHERE cod_pdv = ?').get(cod);
    if (!row) {
      res.status(404).json({ error: 'PDV não encontrado.' });
      return;
    }
    res.json({ pdv: row });
  }
);

app.put(
  '/api/routes/pdvs/:codPdv',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_WRITE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const cod = normalizePdvCode(req.params.codPdv || req.body?.cod_pdv);
    if (!cod) {
      res.status(400).json({ error: 'Informe o código do PDV.' });
      return;
    }
    const db = getDb();
    const body = req.body || {};
    upsertPdvFromRoute(
      db,
      {
        cod_pdv: cod,
        cliente: body.cliente,
        cidade_bairro: body.cidade_bairro,
        setor: body.setor,
        canal: body.canal,
        solicitante: body.solicitante,
        endereco: body.endereco,
        observacoes: body.observacoes,
        ...(body.lat !== undefined ? { lat: body.lat === null ? null : Number(body.lat) } : {}),
        ...(body.lng !== undefined ? { lng: body.lng === null ? null : Number(body.lng) } : {}),
        ...(body.place_id !== undefined ? { place_id: String(body.place_id ?? '') } : {}),
        ...(body.formatted_address !== undefined ? { formatted_address: String(body.formatted_address ?? '') } : {}),
      },
      req.user!.full_name,
      true
    );
    const saved = db.prepare('SELECT * FROM logistics_pdvs WHERE cod_pdv = ?').get(cod);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'SALVAR_PDV',
      entityId: cod,
      summary: `PDV ${cod} (${cleanRouteText(body.cliente, 120)}) atualizado no cadastro de rotas.`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('routes', 'pdv-save', cod, req.user!.full_name);
    res.json({ ok: true, pdv: saved });
  }
);

app.delete(
  '/api/routes/pdvs/:codPdv',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_DELETE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const cod = normalizePdvCode(req.params.codPdv);
    if (!cod) {
      res.status(400).json({ error: 'Código do PDV inválido.' });
      return;
    }
    const db = getDb();
    db.prepare('DELETE FROM logistics_pdvs WHERE cod_pdv = ?').run(cod);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'EXCLUIR_PDV',
      entityId: cod,
      summary: `PDV ${cod} removido do cadastro de rotas.`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('routes', 'pdv-delete', cod, req.user!.full_name);
    res.json({ ok: true });
  }
);

const FIXED_ROUTE_PRODUCT_DESCRIPTIONS: Record<string, string> = {
  '128807': 'CHOPEIRA F. BALCÃO',
};

function learnLogisticsProduct(
  db: ReturnType<typeof getDb>,
  rawProd: string,
  rawDesc: string,
  actor: string,
  now: string
) {
  const prod = rawProd.trim();
  const descInput = rawDesc.trim();
  if (!prod || prod === '*' || prod === '-') return;
  const fixedDesc = FIXED_ROUTE_PRODUCT_DESCRIPTIONS[prod];
  const finalDesc = fixedDesc ?? descInput;
  if (!finalDesc || finalDesc === '*') return;
  if (fixedDesc) {
    db.prepare('DELETE FROM logistics_products WHERE prod_code = ? AND descricao != ?').run(prod, fixedDesc);
  }
  db.prepare(`
    INSERT INTO logistics_products (prod_code, descricao, usage_count, updated_by, updated_at)
    VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(prod_code, descricao) DO UPDATE SET
      usage_count = logistics_products.usage_count + 1,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(prod, finalDesc, actor, now);
}

app.get(
  '/api/routes/products',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS]),
  (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        'SELECT prod_code, descricao, usage_count, updated_by, updated_at FROM logistics_products ORDER BY prod_code ASC, usage_count DESC, descricao ASC LIMIT 5000'
      )
      .all();
    res.json({ products: rows });
  }
);

app.put(
  '/api/routes/products/:prodCode',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_WRITE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const prodCode = cleanRouteText(req.params.prodCode, 120);
    const rawDesc = cleanRouteText(req.body?.descricao, 250);
    if (!prodCode || prodCode === '*' || prodCode === '-') {
      res.status(400).json({ error: 'Código do produto inválido.' });
      return;
    }
    const descricao = FIXED_ROUTE_PRODUCT_DESCRIPTIONS[prodCode] ?? rawDesc;
    if (!descricao) {
      res.status(400).json({ error: 'Descrição do produto obrigatória.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    if (FIXED_ROUTE_PRODUCT_DESCRIPTIONS[prodCode]) {
      db.prepare('DELETE FROM logistics_products WHERE prod_code = ? AND descricao != ?').run(prodCode, descricao);
    }
    db.prepare(`
      INSERT INTO logistics_products (prod_code, descricao, usage_count, updated_by, updated_at)
      VALUES (?, ?, 1, ?, ?)
      ON CONFLICT(prod_code, descricao) DO UPDATE SET
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(prodCode, descricao, req.user!.full_name, now);
    const saved = db
      .prepare('SELECT * FROM logistics_products WHERE prod_code = ? AND descricao = ?')
      .get(prodCode, descricao);
    broadcastSync('routes', 'product-save', prodCode, req.user!.full_name);
    res.json({ ok: true, product: saved });
  }
);

app.get(
  '/api/routes',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS]),
  (req, res) => {
    const date = normalizeRouteDateIso(req.query.date);
    const month = String(req.query.month || '').trim();
    const year = String(req.query.year || '').trim();
    const status = String(req.query.status || '').trim();
    const mov = String(req.query.mov || '').trim().toUpperCase();
    const solicitante = String(req.query.solicitante || '').trim();
    const contratoRaw = String(req.query.contrato || '').trim().toUpperCase();
    const q = String(req.query.q || '').trim().toLowerCase();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (date) {
      clauses.push('previsao = ?');
      params.push(date);
    } else if (year && month) {
      const ym = `${year.padStart(4, '0')}-${month.padStart(2, '0')}`;
      clauses.push('previsao LIKE ?');
      params.push(`${ym}-%`);
    } else if (year) {
      clauses.push('previsao LIKE ?');
      params.push(`${year.padStart(4, '0')}-%`);
    }

    if (status) {
      clauses.push('UPPER(TRIM(status)) = UPPER(TRIM(?))');
      params.push(status);
    }
    if (mov) {
      clauses.push('UPPER(TRIM(mov)) = ?');
      params.push(mov);
    }
    if (solicitante) {
      clauses.push('UPPER(TRIM(solicitante)) = UPPER(TRIM(?))');
      params.push(solicitante);
    }
    if (contratoRaw) {
      const targetContrato = normalizeRouteContract(contratoRaw);
      if (targetContrato === 'LABASQUE') {
        clauses.push("UPPER(TRIM(COALESCE(contrato, 'AMBEV'))) = 'LABASQUE'");
      } else {
        clauses.push("UPPER(TRIM(COALESCE(contrato, 'AMBEV'))) != 'LABASQUE'");
      }
    }
    if (q) {
      const like = `%${q}%`;
      clauses.push(
        '(LOWER(num_chamado) LIKE ? OR LOWER(cliente) LIKE ? OR LOWER(cod_pdv) LIKE ? OR LOWER(cidade_bairro) LIKE ? OR LOWER(prod) LIKE ? OR LOWER(descricao) LIKE ? OR LOWER(rg) LIKE ? OR LOWER(solicitante) LIKE ? OR LOWER(setor) LIKE ? OR LOWER(obs_plus) LIKE ? OR LOWER(nf) LIKE ? OR LOWER(contrato) LIKE ?)'
      );
      params.push(like, like, like, like, like, like, like, like, like, like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM logistics_routes ${whereSql} ORDER BY sort_order ASC, id ASC LIMIT 10000`)
      .all(...params) as Array<Record<string, unknown>>;
    res.json({
      routes: rows.map((r) => ({
        ...r,
        contrato: normalizeRouteContract(r.contrato),
      })),
    });
  }
);

app.post(
  '/api/routes/import',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_IMPORT_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const items = Array.isArray(req.body?.routes) ? req.body.routes : [];
    const mode = req.body?.mode === 'replace' ? 'replace' : 'append';
    if (items.length === 0) {
      res.status(400).json({ error: 'Nenhum chamado encontrado para importar.' });
      return;
    }
    if (items.length > 15000) {
      res.status(400).json({ error: 'Limite de 15.000 registros por importação excedido.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    let inserted = 0;
    let skipped = 0;

    const existingKeys = new Set<string>();
    if (mode === 'append') {
      const existingRows = db
        .prepare('SELECT previsao, num_chamado, cod_pdv, prod, rg FROM logistics_routes')
        .all() as Array<{ previsao: string; num_chamado: string; cod_pdv: string; prod: string; rg: string }>;
      for (const r of existingRows) {
        existingKeys.add(`${r.previsao}|${r.num_chamado.trim().toUpperCase()}|${r.cod_pdv.trim().toUpperCase()}|${r.prod.trim().toUpperCase()}|${r.rg.trim().toUpperCase()}`);
      }
    }

    const insertStmt = db.prepare(`
      INSERT INTO logistics_routes (
        previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
        cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
        contrato, is_nok, sort_order, created_by, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (mode === 'replace') {
      const existingCount = Number(
        (db.prepare('SELECT COUNT(*) AS c FROM logistics_routes').get() as { c: number } | undefined)?.c || 0
      );
      if (existingCount > 0) {
        try {
          createSyncSnapshotBackup(db, actor, 'Backup automático pré-substituição de Rotas');
        } catch (err) {
          writeSystemLog('WARN', 'Aviso ao criar backup pré-substituição de Rotas', { error: String(err) });
        }
      }
    }

    const tx = db.transaction(() => {
      if (mode === 'replace') {
        db.prepare('DELETE FROM logistics_routes').run();
      }
      let nextSort =
        Number(
          (db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM logistics_routes').get() as { m: number })?.m || 0
        ) + 1;
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const previsao = normalizeRouteDateIso(r.previsao);
        const num_chamado = cleanRouteText(r.num_chamado, 80);
        const canal = cleanRouteText(r.canal, 60);
        const mov = cleanRouteText(r.mov || '', 20).toUpperCase();
        const cliente = cleanRouteText(r.cliente, 180);
        const cod_pdv = normalizePdvCode(r.cod_pdv);
        const setor = cleanRouteText(r.setor, 60);
        const prod = cleanRouteText(r.prod, 120);
        const descricao = cleanRouteText(r.descricao, 250);
        const cidade_bairro = cleanRouteText(r.cidade_bairro, 180);
        const rg = cleanRouteText(r.rg, 80);
        const obs_plus = cleanRouteText(r.obs_plus, 400);
        const nf = cleanRouteText(r.nf, 80);
        const abertura = normalizeRouteDateIso(r.abertura);
        const solicitante = cleanRouteText(r.solicitante, 120);
        const data_venc = normalizeRouteDateIso(r.data_venc);
        const status = cleanRouteText(r.status || 'AGENDADO', 60).toUpperCase();
        const contrato = normalizeRouteContract(r.contrato);
        const is_nok = r.is_nok === 1 || r.is_nok === true || String(r.is_nok || '').trim().toUpperCase() === 'NOK' ? 1 : 0;

        if (!cliente && !num_chamado && !cod_pdv && !previsao) {
          skipped++;
          continue;
        }
        const key = `${previsao}|${num_chamado.toUpperCase()}|${cod_pdv}|${prod.toUpperCase()}|${rg.toUpperCase()}`;
        if (mode === 'append' && existingKeys.has(key)) {
          skipped++;
          continue;
        }
        existingKeys.add(key);

        insertStmt.run(
          previsao,
          num_chamado,
          canal,
          mov,
          cliente,
          cod_pdv,
          setor,
          prod,
          descricao,
          cidade_bairro,
          rg,
          obs_plus,
          nf,
          abertura,
          solicitante,
          data_venc,
          status,
          contrato,
          is_nok,
          nextSort++,
          actor,
          actor,
          now,
          now
        );
        inserted++;

        if (cod_pdv) {
          upsertPdvFromRoute(
            db,
            { cod_pdv, cliente, cidade_bairro, setor, canal, solicitante },
            actor,
            false
          );
        }
        if (prod && descricao && prod !== '*' && prod !== '-' && descricao !== '*') {
          learnLogisticsProduct(db, prod, descricao, actor, now);
        }
      }
    });

    tx();
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'IMPORTAR_ROTAS',
      summary: `Importação de rotas (${mode}): ${inserted} inseridos, ${skipped} ignorados.`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('routes', 'import', undefined, actor);
    res.json({ ok: true, inserted, skipped });
  }
);

app.post(
  '/api/routes',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_CREATE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    const previsao = normalizeRouteDateIso(b.previsao);
    const num_chamado = cleanRouteText(b.num_chamado, 80);
    const canal = cleanRouteText(b.canal, 60);
    const mov = cleanRouteText(b.mov || '', 20).toUpperCase();
    const cliente = cleanRouteText(b.cliente, 180);
    const cod_pdv = normalizePdvCode(b.cod_pdv);
    const setor = cleanRouteText(b.setor, 60);
    const prod = cleanRouteText(b.prod, 120);
    const descricao = cleanRouteText(b.descricao, 250);
    const cidade_bairro = cleanRouteText(b.cidade_bairro, 180);
    const rg = cleanRouteText(b.rg, 80);
    const obs_plus = cleanRouteText(b.obs_plus, 400);
    const nf = cleanRouteText(b.nf, 80);
    const abertura = normalizeRouteDateIso(b.abertura);
    const solicitante = cleanRouteText(b.solicitante, 120);
    const data_venc = normalizeRouteDateIso(b.data_venc);
    const status = cleanRouteText(b.status || 'AGENDADO', 60).toUpperCase();
    const contrato = normalizeRouteContract(b.contrato);
    const is_nok = b.is_nok ? 1 : 0;

    if (!previsao && !cliente && !num_chamado && !cod_pdv) {
      res.status(400).json({ error: 'Informe ao menos a previsão, cliente, cód. PDV ou nº do chamado.' });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    const nextSort =
      Number(
        (db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM logistics_routes').get() as { m: number })?.m || 0
      ) + 1;
    const info = db
      .prepare(`
        INSERT INTO logistics_routes (
          previsao, num_chamado, canal, mov, cliente, cod_pdv, setor, prod, descricao,
          cidade_bairro, rg, obs_plus, nf, abertura, solicitante, data_venc, status,
          contrato, is_nok, sort_order, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        previsao,
        num_chamado,
        canal,
        mov,
        cliente,
        cod_pdv,
        setor,
        prod,
        descricao,
        cidade_bairro,
        rg,
        obs_plus,
        nf,
        abertura,
        solicitante,
        data_venc,
        status,
        contrato,
        is_nok,
        nextSort,
        actor,
        actor,
        now,
        now
      );

    if (cod_pdv && b.savePdv !== false) {
      upsertPdvFromRoute(db, { cod_pdv, cliente, cidade_bairro, setor, canal, solicitante }, actor, false);
    }
    if (prod && descricao && prod !== '*' && prod !== '-' && descricao !== '*') {
      learnLogisticsProduct(db, prod, descricao, actor, now);
    }

    const created = db.prepare('SELECT * FROM logistics_routes WHERE id = ?').get(info.lastInsertRowid);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'CRIAR_ROTA',
      entityRg: rg,
      entityId: String(info.lastInsertRowid),
      summary: `Chamado ${num_chamado || 'S/N'} (${cliente || cod_pdv}) agendado para ${previsao || '-'}.`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('routes', 'create', Number(info.lastInsertRowid), actor);
    res.status(201).json({ ok: true, route: created });
  }
);

app.put(
  '/api/routes/reorder',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_WRITE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const rawIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    if (rawIds.length === 0 || rawIds.length > 10000) {
      res.status(400).json({ error: 'Lista de ordenação inválida.' });
      return;
    }
    const cleanIds: number[] = [];
    const seen = new Set<number>();
    for (const v of rawIds) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n);
        cleanIds.push(n);
      }
    }
    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Nenhum ID válido para reordenar.' });
      return;
    }
    const db = getDb();
    const updStmt = db.prepare('UPDATE logistics_routes SET sort_order = ? WHERE id = ?');
    const tx = db.transaction(() => {
      cleanIds.forEach((id, idx) => {
        updStmt.run(idx + 1, id);
      });
    });
    tx();
    broadcastSync('routes', 'reorder', undefined, req.user!.full_name);
    res.json({ ok: true, count: cleanIds.length });
  }
);

app.put(
  '/api/routes/bulk',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_WRITE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (rawIds.length === 0 || rawIds.length > 5000) {
      res.status(400).json({ error: 'Selecione ao menos um chamado válido para atualização em massa.' });
      return;
    }
    const cleanIds: number[] = [];
    const seen = new Set<number>();
    for (const v of rawIds) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n);
        cleanIds.push(n);
      }
    }
    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Nenhum ID válido selecionado.' });
      return;
    }

    const hasPrevisao = req.body?.previsao !== undefined && req.body?.previsao !== null && String(req.body.previsao).trim() !== '';
    const hasStatus = req.body?.status !== undefined && req.body?.status !== null && String(req.body.status).trim() !== '';
    const hasContrato = req.body?.contrato !== undefined && req.body?.contrato !== null && String(req.body.contrato).trim() !== '';
    const hasNok = req.body?.is_nok !== undefined && req.body?.is_nok !== null;

    if (!hasPrevisao && !hasStatus && !hasContrato && !hasNok) {
      res.status(400).json({ error: 'Informe a nova data, status, contrato ou marcação NOK para aplicar em massa.' });
      return;
    }

    const nextPrevisao = hasPrevisao ? normalizeRouteDateIso(req.body.previsao) : '';
    if (hasPrevisao && !nextPrevisao) {
      res.status(400).json({ error: 'Data de previsão inválida.' });
      return;
    }
    const nextStatus = hasStatus ? cleanRouteText(req.body.status, 60).toUpperCase() : '';
    const nextContrato = hasContrato ? normalizeRouteContract(req.body.contrato) : '';
    const nextNok = hasNok
      ? req.body.is_nok === true || req.body.is_nok === 1 || req.body.is_nok === '1'
        ? 1
        : 0
      : null;

    const setClauses: string[] = [];
    const baseParams: Array<string | number> = [];
    const summaryParts: string[] = [];

    if (hasPrevisao) {
      setClauses.push('previsao = ?');
      baseParams.push(nextPrevisao);
      summaryParts.push(`Previsão → ${nextPrevisao}`);
    }
    if (hasStatus) {
      setClauses.push('status = ?');
      baseParams.push(nextStatus);
      summaryParts.push(`Status → ${nextStatus}`);
    }
    if (hasContrato) {
      setClauses.push('contrato = ?');
      baseParams.push(nextContrato);
      summaryParts.push(`Contrato → ${nextContrato}`);
    }
    if (hasNok && nextNok !== null) {
      setClauses.push('is_nok = ?');
      baseParams.push(nextNok);
      summaryParts.push(nextNok ? 'NOK marcado' : 'NOK removido');
    }

    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    setClauses.push('updated_by = ?', 'updated_at = ?');
    baseParams.push(actor, now);

    const db = getDb();
    const stmt = db.prepare(`UPDATE logistics_routes SET ${setClauses.join(', ')} WHERE id = ?`);
    let updatedCount = 0;
    const tx = db.transaction(() => {
      for (const id of cleanIds) {
        const info = stmt.run(...baseParams, id);
        updatedCount += info.changes;
      }
    });
    tx();

    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'ATUALIZACAO_EM_MASSA',
      summary: `${updatedCount} chamado(s) atualizado(s) em massa (${summaryParts.join(' · ')}).`,
      userId: req.user!.id,
      userName: actor,
    });

    broadcastSync('routes', 'bulk_update', undefined, actor);
    res.json({ ok: true, updated: updatedCount });
  }
);

app.get(
  '/api/routes/daily-notes',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS, 'report_rotas', 'export_reports']),
  (_req: AuthenticatedRequest, res) => {
    const db = getDb();
    const notes = db
      .prepare('SELECT route_date, motorista, ajudante, veiculo, hora_saida, observacao_geral FROM logistics_daily_notes ORDER BY route_date DESC')
      .all();
    res.json({ notes });
  }
);

app.get(
  '/api/routes/daily-note',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_READ_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const routeDate = normalizeRouteDateIso(req.query.date);
    if (!routeDate) {
      res.status(400).json({ error: 'Informe uma data válida (YYYY-MM-DD).' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM logistics_daily_notes WHERE route_date = ?')
      .get(routeDate) as Record<string, string> | undefined;

    res.json({
      note: row || {
        route_date: routeDate,
        motorista: '',
        ajudante: '',
        veiculo: '',
        hora_saida: '',
        observacao_geral: '',
        updated_by: '',
        updated_at: '',
      },
    });
  }
);

app.put(
  '/api/routes/daily-note',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_EDIT_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const routeDate = normalizeRouteDateIso(req.body?.route_date);
    if (!routeDate) {
      res.status(400).json({ error: 'Informe uma data válida para salvar as observações do dia.' });
      return;
    }
    const motorista = cleanRouteText(req.body?.motorista, 140);
    const ajudante = cleanRouteText(req.body?.ajudante, 140);
    const veiculo = cleanRouteText(req.body?.veiculo, 80);
    const horaSaida = cleanRouteText(req.body?.hora_saida, 30);
    const observacaoGeral = String(req.body?.observacao_geral ?? '').trim().slice(0, 4000);
    const now = new Date().toISOString();
    const actor = req.user!.full_name;

    const db = getDb();
    db.prepare(`
      INSERT INTO logistics_daily_notes (
        route_date, motorista, ajudante, veiculo, hora_saida, observacao_geral, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(route_date) DO UPDATE SET
        motorista = excluded.motorista,
        ajudante = excluded.ajudante,
        veiculo = excluded.veiculo,
        hora_saida = excluded.hora_saida,
        observacao_geral = excluded.observacao_geral,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(routeDate, motorista, ajudante, veiculo, horaSaida, observacaoGeral, actor, now);

    const saved = db.prepare('SELECT * FROM logistics_daily_notes WHERE route_date = ?').get(routeDate);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'OBSERVACAO_DIA',
      entityId: routeDate,
      summary: `Observação geral / despacho da rota do dia ${routeDate} atualizado.`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('routes', 'daily_note', routeDate, actor);
    res.json({ ok: true, note: saved });
  }
);

app.put(
  '/api/routes/:id',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_WRITE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de rota inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM logistics_routes WHERE id = ?').get(id) as
      | Record<string, string | number>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Chamado de rota não encontrado.' });
      return;
    }

    const b = req.body || {};
    const previsao = b.previsao !== undefined ? normalizeRouteDateIso(b.previsao) : String(existing.previsao || '');
    const num_chamado = b.num_chamado !== undefined ? cleanRouteText(b.num_chamado, 80) : String(existing.num_chamado || '');
    const canal = b.canal !== undefined ? cleanRouteText(b.canal, 60) : String(existing.canal || '');
    const mov = b.mov !== undefined ? cleanRouteText(b.mov || '', 20).toUpperCase() : String(existing.mov || '');
    const cliente = b.cliente !== undefined ? cleanRouteText(b.cliente, 180) : String(existing.cliente || '');
    const cod_pdv = b.cod_pdv !== undefined ? normalizePdvCode(b.cod_pdv) : String(existing.cod_pdv || '');
    const setor = b.setor !== undefined ? cleanRouteText(b.setor, 60) : String(existing.setor || '');
    const prod = b.prod !== undefined ? cleanRouteText(b.prod, 120) : String(existing.prod || '');
    const descricao = b.descricao !== undefined ? cleanRouteText(b.descricao, 250) : String(existing.descricao || '');
    const cidade_bairro = b.cidade_bairro !== undefined ? cleanRouteText(b.cidade_bairro, 180) : String(existing.cidade_bairro || '');
    const rg = b.rg !== undefined ? cleanRouteText(b.rg, 80) : String(existing.rg || '');
    const obs_plus = b.obs_plus !== undefined ? cleanRouteText(b.obs_plus, 400) : String(existing.obs_plus || '');
    const nf = b.nf !== undefined ? cleanRouteText(b.nf, 80) : String(existing.nf || '');
    const abertura = b.abertura !== undefined ? normalizeRouteDateIso(b.abertura) : String(existing.abertura || '');
    const solicitante = b.solicitante !== undefined ? cleanRouteText(b.solicitante, 120) : String(existing.solicitante || '');
    const data_venc = b.data_venc !== undefined ? normalizeRouteDateIso(b.data_venc) : String(existing.data_venc || '');
    const status = b.status !== undefined ? cleanRouteText(b.status || 'AGENDADO', 60).toUpperCase() : String(existing.status || 'AGENDADO');
    const contrato = b.contrato !== undefined ? normalizeRouteContract(b.contrato) : normalizeRouteContract(existing.contrato);
    const is_nok = b.is_nok !== undefined ? (b.is_nok ? 1 : 0) : Number(existing.is_nok || 0);

    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    db.prepare(`
      UPDATE logistics_routes SET
        previsao = ?, num_chamado = ?, canal = ?, mov = ?, cliente = ?, cod_pdv = ?,
        setor = ?, prod = ?, descricao = ?, cidade_bairro = ?, rg = ?, obs_plus = ?,
        nf = ?, abertura = ?, solicitante = ?, data_venc = ?, status = ?, contrato = ?, is_nok = ?,
        updated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(
      previsao,
      num_chamado,
      canal,
      mov,
      cliente,
      cod_pdv,
      setor,
      prod,
      descricao,
      cidade_bairro,
      rg,
      obs_plus,
      nf,
      abertura,
      solicitante,
      data_venc,
      status,
      contrato,
      is_nok,
      actor,
      now,
      id
    );

    if (cod_pdv && b.savePdv !== false) {
      upsertPdvFromRoute(db, { cod_pdv, cliente, cidade_bairro, setor, canal, solicitante }, actor, false);
    }
    if (prod && descricao && prod !== '*' && prod !== '-' && descricao !== '*') {
      learnLogisticsProduct(db, prod, descricao, actor, now);
    }

    const updated = db.prepare('SELECT * FROM logistics_routes WHERE id = ?').get(id);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'EDITAR_ROTA',
      entityRg: rg,
      entityId: String(id),
      summary: `Chamado ${num_chamado || id} (${cliente}) atualizado — status: ${status}${is_nok ? ' [NOK]' : ''}.`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('routes', 'update', id, actor);
    res.json({ ok: true, route: updated });
  }
);

app.delete(
  '/api/routes/:id',
  authenticateMiddleware,
  requireAnyPermission([...ROUTE_DELETE_PERMS]),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de rota inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT num_chamado, cliente, rg FROM logistics_routes WHERE id = ?').get(id) as
      | { num_chamado: string; cliente: string; rg: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Chamado de rota não encontrado.' });
      return;
    }
    db.prepare('DELETE FROM logistics_routes WHERE id = ?').run(id);
    recordAuditLog(db, {
      module: 'ROTAS',
      action: 'EXCLUIR_ROTA',
      entityRg: existing.rg,
      entityId: String(id),
      summary: `Chamado ${existing.num_chamado || id} (${existing.cliente}) excluído da rota.`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('routes', 'delete', id, req.user!.full_name);
    res.json({ ok: true });
  }
);

// =========================
// MURAL DA EQUIPE (TAREFAS, MENSAGENS & LEMBRETES)
// =========================
const MURAL_KINDS = new Set(['TAREFA', 'MENSAGEM', 'LEMBRETE']);
const MURAL_PRIORITIES = new Set(['NORMAL', 'ATENCAO', 'URGENTE']);

function normalizeMuralKind(val: unknown): 'TAREFA' | 'MENSAGEM' | 'LEMBRETE' {
  const s = String(val ?? 'TAREFA').trim().toUpperCase();
  return (MURAL_KINDS.has(s) ? s : 'TAREFA') as 'TAREFA' | 'MENSAGEM' | 'LEMBRETE';
}

function normalizeMuralPriority(val: unknown): 'NORMAL' | 'ATENCAO' | 'URGENTE' {
  const s = String(val ?? 'NORMAL').trim().toUpperCase();
  return (MURAL_PRIORITIES.has(s) ? s : 'NORMAL') as 'NORMAL' | 'ATENCAO' | 'URGENTE';
}

function normalizeMuralDate(val: unknown): string {
  const s = String(val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeMuralRecipientScope(val: unknown): 'ALL' | 'USER' {
  const s = String(val ?? 'ALL').trim().toUpperCase();
  return s === 'USER' || s === 'DIRECT' ? 'USER' : 'ALL';
}

function parseIntArrayJson(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function parseStringArrayJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }
  return [];
}

function serializeMuralPost(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  const scope = normalizeMuralRecipientScope(row.recipient_scope);
  const recipientIds = scope === 'USER' ? parseIntArrayJson(row.recipient_ids_json) : [];
  const recipientNames = scope === 'USER' ? parseStringArrayJson(row.recipient_names_json) : [];
  return {
    ...row,
    recipient_scope: scope,
    recipient_ids: recipientIds,
    recipient_names: recipientNames,
  };
}

function canUserAccessMuralPost(row: Record<string, unknown>, userId: number): boolean {
  const scope = normalizeMuralRecipientScope(row.recipient_scope);
  if (scope === 'ALL') return true;
  if (Number(row.author_id) === userId) return true;
  const recipientIds = parseIntArrayJson(row.recipient_ids_json);
  return recipientIds.includes(userId);
}

function resolveMuralRecipients(
  db: ReturnType<typeof getDb>,
  rawIds: unknown
): { ids: number[]; names: string[] } {
  const candidateIds = parseIntArrayJson(rawIds);
  if (candidateIds.length === 0) return { ids: [], names: [] };
  const placeholders = candidateIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT id, full_name FROM users WHERE is_active = 1 AND id IN (${placeholders}) ORDER BY full_name ASC`)
    .all(...candidateIds) as Array<{ id: number; full_name: string }>;
  return {
    ids: rows.map((r) => Number(r.id)),
    names: rows.map((r) => String(r.full_name || '')),
  };
}

function normalizeRouteStatusKey(status: unknown): string {
  const s = String(status ?? '').trim().toUpperCase();
  if (s === 'CONCLUIDO' || s === 'CONCLUÍDO' || s === 'FINALIZADO') return 'CONCLUÍDO';
  if (s === 'CANCELADO' || s === 'CANCELADA') return 'CANCELADO';
  if (s.includes('AUTORIZ') || s === 'N AUTORIZ.' || s === 'Ñ AUTORIZ.' || s === 'NAO AUTORIZADO') return 'Ñ AUTORIZ.';
  if (s.includes('FECHADO')) return 'PDV FECHADO';
  if (s.includes('REAGEND')) return 'REAGENDADO';
  if (s.includes('ANDAMENTO')) return 'EM ANDAMENTO';
  if (s.includes('ROTA')) return 'EM ROTA';
  if (s.includes('AGEND')) return 'AGENDADO';
  return s || 'AGENDADO';
}

function localTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

app.get('/api/mural/recipients', authenticateMiddleware, (_req: AuthenticatedRequest, res) => {
  const db = getDb();
  const users = db
    .prepare('SELECT id, full_name, role FROM users WHERE is_active = 1 ORDER BY full_name ASC')
    .all();
  res.json({ users });
});

app.get('/api/mural/route-summary', authenticateMiddleware, requirePermission('view_rotas'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const requestedDate = normalizeMuralDate(req.query.date);
  const date = requestedDate || localTodayIso();

  const rows = db
    .prepare(`
      SELECT id, cod_pdv, cliente, cidade_bairro, mov, rg, status, contrato, is_nok, canal, solicitante, num_chamado
      FROM logistics_routes
      WHERE previsao = ?
      ORDER BY sort_order ASC, id ASC
      LIMIT 250
    `)
    .all(date) as Array<Record<string, unknown>>;

  const dailyNote =
    (db.prepare('SELECT * FROM logistics_daily_notes WHERE route_date = ?').get(date) as
      | Record<string, unknown>
      | undefined) ?? null;

  let concluidos = 0;
  let emRota = 0;
  let agendados = 0;
  let ocorrencias = 0;
  let nokCount = 0;
  let labasqueCount = 0;
  let posicoes = 0;
  let retiradas = 0;
  const pdvSet = new Set<string>();

  for (const r of rows) {
    const st = normalizeRouteStatusKey(r.status);
    const isNok = Number(r.is_nok || 0) === 1;
    if (isNok) nokCount++;
    if (normalizeRouteContract(r.contrato) === 'LABASQUE') labasqueCount++;
    if (st === 'CONCLUÍDO') {
      concluidos++;
    } else if (isNok || st === 'PDV FECHADO' || st === 'Ñ AUTORIZ.' || st === 'REAGENDADO' || st === 'CANCELADO') {
      ocorrencias++;
    } else if (st === 'EM ROTA' || st === 'EM ANDAMENTO') {
      emRota++;
    } else {
      agendados++;
    }

    const mov = String(r.mov ?? '').trim().toUpperCase();
    if (mov.startsWith('P')) posicoes++;
    else if (mov.startsWith('R')) retiradas++;

    const pdvKey = String(r.cod_pdv ?? '').trim().toUpperCase() || String(r.cliente ?? '').trim().toUpperCase();
    if (pdvKey) pdvSet.add(pdvKey);
  }

  const nextRow = db
    .prepare(`
      SELECT previsao AS date, COUNT(*) AS count
      FROM logistics_routes
      WHERE previsao > ? AND previsao != ''
      GROUP BY previsao
      ORDER BY previsao ASC
      LIMIT 1
    `)
    .get(date) as { date: string; count: number } | undefined;

  const prevRow = db
    .prepare(`
      SELECT previsao AS date, COUNT(*) AS count
      FROM logistics_routes
      WHERE previsao < ? AND previsao != ''
      GROUP BY previsao
      ORDER BY previsao DESC
      LIMIT 1
    `)
    .get(date) as { date: string; count: number } | undefined;

  res.json({
    date,
    dailyNote,
    stats: {
      total: rows.length,
      pdvCount: pdvSet.size,
      concluidos,
      emRota,
      agendados,
      ocorrencias,
      nokCount,
      labasqueCount,
      posicoes,
      retiradas,
    },
    stops: rows.slice(0, 80).map((r) => ({
      id: Number(r.id),
      cod_pdv: String(r.cod_pdv ?? ''),
      cliente: String(r.cliente ?? ''),
      cidade_bairro: String(r.cidade_bairro ?? ''),
      mov: String(r.mov ?? ''),
      rg: String(r.rg ?? ''),
      status: String(r.status ?? 'Agendado'),
      contrato: normalizeRouteContract(r.contrato),
      is_nok: Number(r.is_nok || 0),
      canal: String(r.canal ?? ''),
      solicitante: String(r.solicitante ?? ''),
      num_chamado: String(r.num_chamado ?? ''),
    })),
    nextScheduled: nextRow ? { date: String(nextRow.date), count: Number(nextRow.count) } : null,
    prevScheduled: prevRow ? { date: String(prevRow.date), count: Number(prevRow.count) } : null,
  });
});

// ==================== ESTOQUE LABASQUE (ISOLADO DO ESTOQUE PRINCIPAL) ====================
app.get(
  '/api/labasque-stock',
  authenticateMiddleware,
  requirePermission('view_stock'),
  (req: AuthenticatedRequest, res) => {
    const search = String(req.query.search ?? '').trim();
    const dataInicio = normalizeRouteDateIso(req.query.data_inicio);
    const dataFim = normalizeRouteDateIso(req.query.data_fim);

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (dataInicio) {
      clauses.push('data_recolha >= ?');
      params.push(dataInicio);
    }
    if (dataFim) {
      clauses.push('data_recolha <= ?');
      params.push(dataFim);
    }
    if (search) {
      const like = `%${search}%`;
      clauses.push(
        '(rg LIKE ? OR patrimonio LIKE ? OR local_recolha LIKE ? OR observacoes LIKE ?)'
      );
      params.push(like, like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const db = getDb();
    const items = db
      .prepare(`SELECT * FROM labasque_stock_items ${whereSql} ORDER BY data_recolha DESC, id DESC LIMIT 3000`)
      .all(...params);
    res.json({ items });
  }
);

app.post(
  '/api/labasque-stock',
  authenticateMiddleware,
  requireAnyPermission(['create_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const rg = cleanRouteText(b.rg, 80).toUpperCase();
    const patrimonio = cleanRouteText(b.patrimonio, 80).toUpperCase();
    const data_recolha = normalizeRouteDateIso(b.data_recolha);
    const local_recolha = cleanRouteText(b.local_recolha, 180);
    const observacoes = cleanRouteText(b.observacoes, 1000);

    if (!rg && !patrimonio) {
      res.status(400).json({ error: 'Informe ao menos o RG ou o Patrimônio do equipamento Labasque.' });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    const info = db
      .prepare(`
        INSERT INTO labasque_stock_items (
          rg, patrimonio, data_recolha, local_recolha, observacoes,
          created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(rg, patrimonio, data_recolha, local_recolha, observacoes, actor, actor, now, now);

    const createdId = Number(info.lastInsertRowid);
    const item = db.prepare('SELECT * FROM labasque_stock_items WHERE id = ?').get(createdId);
    recordAuditLog(db, {
      module: 'LABASQUE_ESTOQUE',
      action: 'CRIAR',
      entityRg: rg,
      entityId: String(createdId),
      summary: `Equipamento Labasque adicionado: RG ${rg || '—'} · Pat. ${patrimonio || '—'}`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('labasque_stock', 'create', String(createdId), actor);
    res.json({ ok: true, item });
  }
);

app.put(
  '/api/labasque-stock/:id',
  authenticateMiddleware,
  requireAnyPermission(['create_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM labasque_stock_items WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Registro Labasque não encontrado.' });
      return;
    }

    const b = (req.body || {}) as Record<string, unknown>;
    const rg = cleanRouteText(b.rg !== undefined ? b.rg : existing.rg, 80).toUpperCase();
    const patrimonio = cleanRouteText(b.patrimonio !== undefined ? b.patrimonio : existing.patrimonio, 80).toUpperCase();
    const data_recolha =
      b.data_recolha !== undefined ? normalizeRouteDateIso(b.data_recolha) : String(existing.data_recolha || '');
    const local_recolha = cleanRouteText(
      b.local_recolha !== undefined ? b.local_recolha : existing.local_recolha,
      180
    );
    const observacoes = cleanRouteText(
      b.observacoes !== undefined ? b.observacoes : existing.observacoes,
      1000
    );

    if (!rg && !patrimonio) {
      res.status(400).json({ error: 'Informe ao menos o RG ou o Patrimônio.' });
      return;
    }

    const now = new Date().toISOString();
    const actor = req.user!.full_name;
    db.prepare(`
      UPDATE labasque_stock_items
      SET rg = ?, patrimonio = ?, data_recolha = ?, local_recolha = ?, observacoes = ?,
          updated_by = ?, updated_at = ?
      WHERE id = ?
    `).run(rg, patrimonio, data_recolha, local_recolha, observacoes, actor, now, id);

    const item = db.prepare('SELECT * FROM labasque_stock_items WHERE id = ?').get(id);
    recordAuditLog(db, {
      module: 'LABASQUE_ESTOQUE',
      action: 'EDITAR',
      entityRg: rg,
      entityId: String(id),
      summary: `Equipamento Labasque atualizado: RG ${rg || '—'} · Pat. ${patrimonio || '—'}`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('labasque_stock', 'update', String(id), actor);
    res.json({ ok: true, item });
  }
);

app.delete(
  '/api/labasque-stock/:id',
  authenticateMiddleware,
  requireAnyPermission(['delete_stock', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT * FROM labasque_stock_items WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Registro Labasque não encontrado.' });
      return;
    }

    const actor = req.user!.full_name;
    db.prepare('DELETE FROM labasque_stock_items WHERE id = ?').run(id);
    recordAuditLog(db, {
      module: 'LABASQUE_ESTOQUE',
      action: 'EXCLUIR',
      entityRg: String(existing.rg || ''),
      entityId: String(id),
      summary: `Registro Labasque excluído: RG ${existing.rg || '—'} · Pat. ${existing.patrimonio || '—'}`,
      userId: req.user!.id,
      userName: actor,
    });
    broadcastSync('labasque_stock', 'delete', String(id), actor);
    res.json({ ok: true });
  }
);

app.get('/api/mural', authenticateMiddleware, requireAnyPermission(['view_mural', 'create_mural', 'edit_mural', 'view_oficina']), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const rows = db
    .prepare(`
      SELECT * FROM mural_posts
      ORDER BY
        is_done ASC,
        needs_attention DESC,
        CASE priority WHEN 'URGENTE' THEN 0 WHEN 'ATENCAO' THEN 1 ELSE 2 END ASC,
        id DESC
      LIMIT 300
    `)
    .all() as Array<Record<string, unknown>>;

  const posts = rows
    .filter((row) => canUserAccessMuralPost(row, userId))
    .slice(0, 200)
    .map((row) => serializeMuralPost(row));

  res.json({ posts });
});

app.post('/api/mural', authenticateMiddleware, requirePermission('create_mural'), (req: AuthenticatedRequest, res) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const kind = normalizeMuralKind(b.kind);
  const priority = normalizeMuralPriority(b.priority);
  const title = String(b.title ?? '').trim().slice(0, 140);
  const content = String(b.content ?? '').trim().slice(0, 1000);
  const emoji = (String(b.emoji ?? '📌').trim() || '📌').slice(0, 16);
  const dueDate = normalizeMuralDate(b.due_date);
  const needsAttention = b.needs_attention === true || b.needs_attention === 1 ? 1 : 0;
  const recipientScope = normalizeMuralRecipientScope(b.recipient_scope);

  if (!title && !content) {
    res.status(400).json({ error: 'Escreva um título ou uma mensagem para publicar no mural.' });
    return;
  }

  const db = getDb();
  let recipientIds: number[] = [];
  let recipientNames: string[] = [];
  if (recipientScope === 'USER') {
    const resolved = resolveMuralRecipients(db, b.recipient_ids);
    if (resolved.ids.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um usuário destinatário ou escolha "Todos".' });
      return;
    }
    recipientIds = resolved.ids;
    recipientNames = resolved.names;
  }

  const now = new Date().toISOString();
  const actor = req.user!.full_name;
  const info = db
    .prepare(`
      INSERT INTO mural_posts (
        kind, title, content, emoji, priority, needs_attention, is_done, due_date,
        recipient_scope, recipient_ids_json, recipient_names_json,
        author_id, author_name, author_role, completed_by, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, ?)
    `)
    .run(
      kind,
      title,
      content,
      emoji,
      priority,
      needsAttention,
      dueDate,
      recipientScope,
      JSON.stringify(recipientIds),
      JSON.stringify(recipientNames),
      req.user!.id,
      actor,
      req.user!.role,
      now,
      now
    );

  const createdRow = db.prepare('SELECT * FROM mural_posts WHERE id = ?').get(info.lastInsertRowid) as
    | Record<string, unknown>
    | undefined;
  const destSummary = recipientScope === 'USER' ? ` → ${recipientNames.join(', ')}` : ' (Todos)';
  recordAuditLog(db, {
    module: 'MURAL',
    action: 'CRIAR_POST',
    entityId: String(info.lastInsertRowid),
    summary: `[${kind}${destSummary}] ${title || content.slice(0, 60)}`,
    userId: req.user!.id,
    userName: actor,
  });
  broadcastSync('mural', 'create', Number(info.lastInsertRowid), actor);
  res.status(201).json({ ok: true, post: serializeMuralPost(createdRow) });
});

app.put('/api/mural/:id', authenticateMiddleware, requireAnyPermission(['edit_mural', 'create_mural']), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM mural_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Publicação não encontrada no mural.' });
    return;
  }

  if (!canUserAccessMuralPost(existing, req.user!.id)) {
    res.status(403).json({ error: 'Você não tem permissão para acessar esta mensagem privada.' });
    return;
  }

  const b = (req.body || {}) as Record<string, unknown>;
  const isPrivileged = req.user!.role === 'ADMINISTRADOR' || req.user!.permissions.includes('edit_mural');
  const isOwner = Number(existing.author_id) === req.user!.id;
  const editingContentFields =
    b.title !== undefined ||
    b.content !== undefined ||
    b.kind !== undefined ||
    b.emoji !== undefined ||
    b.priority !== undefined ||
    b.needs_attention !== undefined ||
    b.due_date !== undefined ||
    b.recipient_scope !== undefined ||
    b.recipient_ids !== undefined;

  if (editingContentFields && !isOwner && !isPrivileged) {
    res.status(403).json({ error: 'Somente o autor ou quem possui permissão de editar mural pode alterar esta publicação.' });
    return;
  }

  const kind = b.kind !== undefined ? normalizeMuralKind(b.kind) : String(existing.kind || 'TAREFA');
  const priority = b.priority !== undefined ? normalizeMuralPriority(b.priority) : String(existing.priority || 'NORMAL');
  const title = b.title !== undefined ? String(b.title ?? '').trim().slice(0, 140) : String(existing.title || '');
  const content = b.content !== undefined ? String(b.content ?? '').trim().slice(0, 1000) : String(existing.content || '');
  const emoji = b.emoji !== undefined ? (String(b.emoji ?? '📌').trim() || '📌').slice(0, 16) : String(existing.emoji || '📌');
  const dueDate = b.due_date !== undefined ? normalizeMuralDate(b.due_date) : String(existing.due_date || '');
  const needsAttention =
    b.needs_attention !== undefined
      ? b.needs_attention === true || b.needs_attention === 1
        ? 1
        : 0
      : Number(existing.needs_attention || 0);

  const recipientScope =
    b.recipient_scope !== undefined
      ? normalizeMuralRecipientScope(b.recipient_scope)
      : normalizeMuralRecipientScope(existing.recipient_scope);
  let recipientIdsJson = String(existing.recipient_ids_json || '[]');
  let recipientNamesJson = String(existing.recipient_names_json || '[]');
  if (recipientScope === 'ALL') {
    recipientIdsJson = '[]';
    recipientNamesJson = '[]';
  } else if (b.recipient_ids !== undefined || b.recipient_scope !== undefined) {
    const resolved = resolveMuralRecipients(
      db,
      b.recipient_ids !== undefined ? b.recipient_ids : existing.recipient_ids_json
    );
    if (resolved.ids.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um usuário destinatário ou escolha "Todos".' });
      return;
    }
    recipientIdsJson = JSON.stringify(resolved.ids);
    recipientNamesJson = JSON.stringify(resolved.names);
  }

  if (!title && !content) {
    res.status(400).json({ error: 'A publicação precisa ter título ou conteúdo.' });
    return;
  }

  const now = new Date().toISOString();
  const actor = req.user!.full_name;
  let isDone = Number(existing.is_done || 0);
  let completedBy = String(existing.completed_by || '');
  let completedAt = (existing.completed_at as string | null) ?? null;

  if (b.is_done !== undefined) {
    const nextDone = b.is_done === true || b.is_done === 1 ? 1 : 0;
    isDone = nextDone;
    if (nextDone === 1) {
      completedBy = actor;
      completedAt = now;
    } else {
      completedBy = '';
      completedAt = null;
    }
  }

  db.prepare(`
    UPDATE mural_posts SET
      kind = ?, title = ?, content = ?, emoji = ?, priority = ?, needs_attention = ?,
      is_done = ?, due_date = ?, recipient_scope = ?, recipient_ids_json = ?, recipient_names_json = ?,
      completed_by = ?, completed_at = ?, updated_at = ?
    WHERE id = ?
  `).run(
    kind,
    title,
    content,
    emoji,
    priority,
    needsAttention,
    isDone,
    dueDate,
    recipientScope,
    recipientIdsJson,
    recipientNamesJson,
    completedBy,
    completedAt,
    now,
    id
  );

  const updatedRow = db.prepare('SELECT * FROM mural_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  broadcastSync('mural', 'update', id, actor);
  res.json({ ok: true, post: serializeMuralPost(updatedRow) });
});

app.delete('/api/mural/:id', authenticateMiddleware, requireAnyPermission(['delete_mural', 'create_mural']), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM mural_posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Publicação não encontrada no mural.' });
    return;
  }
  if (!canUserAccessMuralPost(existing, req.user!.id)) {
    res.status(403).json({ error: 'Você não tem permissão para excluir esta mensagem.' });
    return;
  }
  const isPrivileged = req.user!.role === 'ADMINISTRADOR' || req.user!.permissions.includes('delete_mural');
  const isOwner = Number(existing.author_id) === req.user!.id;
  if (!isOwner && !isPrivileged) {
    res.status(403).json({ error: 'Somente o autor ou quem possui permissão de excluir mural pode remover esta publicação.' });
    return;
  }

  db.prepare('DELETE FROM mural_posts WHERE id = ?').run(id);
  recordAuditLog(db, {
    module: 'MURAL',
    action: 'EXCLUIR_POST',
    entityId: String(id),
    summary: `Publicação removida do mural: ${String(existing.title || existing.content || id).slice(0, 60)}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  broadcastSync('mural', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

// ============================================================================
// ADMIN-ONLY MODULE: DIÁRIAS, CARGA/DESCARGA, ADIANTAMENTOS & ANOTAÇÕES
// Strictly gated to ADMINISTRADOR role via requireAdmin on every route
// ============================================================================
const ALLOWED_DIARIA_TYPES = new Set(['DIARIA', 'CARGA_DESCARGA', 'ADIANTAMENTO']);

function normalizeDiariaAmount(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 10000000) return null;
    return Math.round(raw * 100) / 100;
  }
  const s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!s) return null;
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000000) return null;
  return Math.round(parsed * 100) / 100;
}

function getAdminDiariasConfig(db: ReturnType<typeof getDb>): { defaultDailyRate: number; defaultCargoRate: number } {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'admin_diarias_config'").get() as
    | { value_json: string }
    | undefined;
  if (!row) return { defaultDailyRate: 0, defaultCargoRate: 0 };
  try {
    const parsed = JSON.parse(row.value_json) as Record<string, unknown>;
    return {
      defaultDailyRate: normalizeDiariaAmount(parsed.defaultDailyRate) ?? 0,
      defaultCargoRate: normalizeDiariaAmount(parsed.defaultCargoRate) ?? 0,
    };
  } catch {
    return { defaultDailyRate: 0, defaultCargoRate: 0 };
  }
}

app.get('/api/admin/diarias', authenticateMiddleware, requirePermission('view_diarias'), (_req: AuthenticatedRequest, res) => {
  const db = getDb();
  const config = getAdminDiariasConfig(db);
  const entries = db
    .prepare('SELECT * FROM admin_diarias_entries ORDER BY entry_date DESC, id DESC LIMIT 2000')
    .all();
  const notes = db
    .prepare('SELECT * FROM admin_diarias_notes ORDER BY is_pinned DESC, updated_at DESC, id DESC LIMIT 300')
    .all();
  const people = db
    .prepare('SELECT * FROM admin_diarias_people ORDER BY is_active DESC, full_name COLLATE NOCASE ASC')
    .all() as Array<{
      id: number;
      full_name: string;
      role_label: string;
      phone: string;
      pix_key: string;
      notes: string;
      is_active: number;
      created_at: string;
      updated_at: string;
    }>;

  const nameSet = new Set<string>();
  for (const p of people) {
    if (p.full_name?.trim()) nameSet.add(p.full_name.trim());
  }
  const entryNames = db
    .prepare("SELECT DISTINCT person_name FROM admin_diarias_entries WHERE TRIM(person_name) != '' ORDER BY person_name ASC")
    .all() as Array<{ person_name: string }>;
  for (const r of entryNames) nameSet.add(r.person_name.trim());

  const routeNames = db
    .prepare("SELECT motorista, ajudante FROM logistics_daily_notes WHERE TRIM(motorista) != '' OR TRIM(ajudante) != ''")
    .all() as Array<{ motorista: string; ajudante: string }>;
  for (const r of routeNames) {
    for (const raw of [r.motorista, r.ajudante]) {
      const cleaned = String(raw || '').trim();
      if (cleaned) {
        for (const part of cleaned.split(/[,/;&]+/)) {
          const p = part.trim();
          if (p.length >= 2) nameSet.add(p);
        }
      }
    }
  }

  const suggestedNames = Array.from(nameSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  res.json({ config, entries, notes, people, suggestedNames });
});

app.post('/api/admin/diarias/people', authenticateMiddleware, requirePermission('create_diarias'), (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const fullName = String(body.full_name || '').trim().slice(0, 120);
  const roleLabel = String(body.role_label || 'Motorista / Ajudante').trim().slice(0, 60) || 'Motorista / Ajudante';
  const phone = String(body.phone || '').trim().slice(0, 40);
  const pixKey = String(body.pix_key || '').trim().slice(0, 120);
  const notes = String(body.notes || '').trim().slice(0, 400);

  if (!fullName) {
    res.status(400).json({ error: 'Informe o nome da pessoa.' });
    return;
  }

  const db = getDb();
  const dup = db
    .prepare('SELECT id FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?)')
    .get(fullName);
  if (dup) {
    res.status(409).json({ error: `Já existe um cadastro com o nome "${fullName}".` });
    return;
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO admin_diarias_people (full_name, role_label, phone, pix_key, notes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(fullName, roleLabel, phone, pixKey, notes, now, now);

  const id = Number(result.lastInsertRowid);
  const person = db.prepare('SELECT * FROM admin_diarias_people WHERE id = ?').get(id);
  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'CRIAR_PESSOA',
    entityId: String(id),
    summary: `Pessoa cadastrada: ${fullName} (${roleLabel})`,
    userId: req.user!.id,
    userName: req.user!.full_name || req.user!.username,
  });
  res.status(201).json({ ok: true, person });
});

app.put('/api/admin/diarias/people/:id', authenticateMiddleware, requirePermission('edit_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM admin_diarias_people WHERE id = ?').get(id) as
    | {
        id: number;
        full_name: string;
        role_label: string;
        phone: string;
        pix_key: string;
        notes: string;
        is_active: number;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Cadastro de pessoa não encontrado.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const fullName =
    body.full_name !== undefined ? String(body.full_name || '').trim().slice(0, 120) : existing.full_name;
  const roleLabel =
    body.role_label !== undefined
      ? String(body.role_label || '').trim().slice(0, 60) || 'Motorista / Ajudante'
      : existing.role_label;
  const phone = body.phone !== undefined ? String(body.phone || '').trim().slice(0, 40) : existing.phone;
  const pixKey = body.pix_key !== undefined ? String(body.pix_key || '').trim().slice(0, 120) : existing.pix_key;
  const notes = body.notes !== undefined ? String(body.notes || '').trim().slice(0, 400) : existing.notes;
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

  if (!fullName) {
    res.status(400).json({ error: 'Informe o nome da pessoa.' });
    return;
  }

  const dup = db
    .prepare('SELECT id FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?) AND id != ?')
    .get(fullName, id);
  if (dup) {
    res.status(409).json({ error: `Já existe outro cadastro com o nome "${fullName}".` });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE admin_diarias_people
       SET full_name = ?, role_label = ?, phone = ?, pix_key = ?, notes = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    ).run(fullName, roleLabel, phone, pixKey, notes, isActive, now, id);

    if (fullName !== existing.full_name) {
      db.prepare('UPDATE admin_diarias_entries SET person_name = ? WHERE LOWER(TRIM(person_name)) = LOWER(?)').run(
        fullName,
        existing.full_name
      );
      db.prepare('UPDATE admin_diarias_notes SET person_name = ? WHERE LOWER(TRIM(person_name)) = LOWER(?)').run(
        fullName,
        existing.full_name
      );
    }
  });
  tx();

  const person = db.prepare('SELECT * FROM admin_diarias_people WHERE id = ?').get(id);
  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'ATUALIZAR_PESSOA',
    entityId: String(id),
    summary: `Cadastro atualizado: ${fullName} (${roleLabel})`,
    userId: req.user!.id,
    userName: req.user!.full_name || req.user!.username,
  });
  res.json({ ok: true, person });
});

app.delete('/api/admin/diarias/people/:id', authenticateMiddleware, requirePermission('delete_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id, full_name FROM admin_diarias_people WHERE id = ?').get(id) as
    | { id: number; full_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Cadastro de pessoa não encontrado.' });
    return;
  }
  db.prepare('DELETE FROM admin_diarias_people WHERE id = ?').run(id);
  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'EXCLUIR_PESSOA',
    entityId: String(id),
    summary: `Removido do cadastro de pessoal: ${existing.full_name} (lançamentos mantidos)`,
    userId: req.user!.id,
    userName: req.user!.full_name || req.user!.username,
  });
  res.json({ ok: true });
});

app.put('/api/admin/diarias/config', authenticateMiddleware, requirePermission('edit_diarias'), (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const defaultDailyRate = normalizeDiariaAmount(body.defaultDailyRate);
  const defaultCargoRate =
    body.defaultCargoRate === undefined || body.defaultCargoRate === ''
      ? 0
      : normalizeDiariaAmount(body.defaultCargoRate);
  if (defaultDailyRate === null || defaultCargoRate === null) {
    res.status(400).json({ error: 'Informe valores numéricos válidos para as tarifas padrão.' });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  const config = { defaultDailyRate, defaultCargoRate };
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ('admin_diarias_config', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(JSON.stringify(config), now);

  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'ATUALIZAR_CONFIG',
    summary: `Valor padrão da diária atualizado para R$ ${defaultDailyRate.toFixed(2)}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true, config });
});

app.post('/api/admin/diarias/entries', authenticateMiddleware, requirePermission('create_diarias'), (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const rawNamesList: string[] = [];
  if (Array.isArray(body.person_names)) {
    for (const n of body.person_names) {
      const cleaned = String(n || '').trim().slice(0, 120);
      if (cleaned) rawNamesList.push(cleaned);
    }
  }
  const singleName = String(body.person_name || '').trim().slice(0, 120);
  if (singleName) rawNamesList.push(singleName);

  const uniqueNames: string[] = [];
  const seenLower = new Set<string>();
  for (const n of rawNamesList) {
    const low = n.toLowerCase();
    if (!seenLower.has(low)) {
      seenLower.add(low);
      uniqueNames.push(n);
    }
  }

  const entryDate = String(body.entry_date || '').trim().slice(0, 10);
  const entryType = String(body.entry_type || 'DIARIA').trim().toUpperCase();
  const amount = normalizeDiariaAmount(body.amount);
  const notes = String(body.notes || '').trim().slice(0, 500);
  const isSettled = body.is_settled ? 1 : 0;

  if (uniqueNames.length === 0) {
    res.status(400).json({ error: 'Informe ao menos um motorista ou ajudante.' });
    return;
  }
  if (uniqueNames.length > 30) {
    res.status(400).json({ error: 'Limite de 30 pessoas por lançamento em lote.' });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
    res.status(400).json({ error: 'Informe uma data válida (AAAA-MM-DD).' });
    return;
  }
  if (!ALLOWED_DIARIA_TYPES.has(entryType)) {
    res.status(400).json({ error: 'Tipo de lançamento inválido.' });
    return;
  }
  if (amount === null || amount <= 0) {
    res.status(400).json({ error: 'Informe um valor maior que zero.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const actor = req.user!.full_name || req.user!.username;
  const insertStmt = db.prepare(
    `INSERT INTO admin_diarias_entries (
      person_name, entry_date, entry_type, amount, notes, is_settled, settled_at, created_by, updated_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const ensurePersonStmt = db.prepare(
    `INSERT OR IGNORE INTO admin_diarias_people (full_name, role_label, phone, pix_key, notes, is_active, created_at, updated_at)
     VALUES (?, 'Motorista / Ajudante', '', '', '', 1, ?, ?)`
  );
  const findCanonicalPerson = db.prepare(
    'SELECT full_name FROM admin_diarias_people WHERE LOWER(TRIM(full_name)) = LOWER(?)'
  );

  const createdList: unknown[] = [];
  const tx = db.transaction(() => {
    for (const name of uniqueNames) {
      const existingPerson = findCanonicalPerson.get(name) as { full_name: string } | undefined;
      const canonicalName = existingPerson ? existingPerson.full_name : name;
      if (!existingPerson) {
        ensurePersonStmt.run(canonicalName, now, now);
      }
      const result = insertStmt.run(
        canonicalName,
        entryDate,
        entryType,
        amount,
        notes,
        isSettled,
        isSettled ? now : null,
        actor,
        actor,
        now,
        now
      );
      const id = Number(result.lastInsertRowid);
      const created = db.prepare('SELECT * FROM admin_diarias_entries WHERE id = ?').get(id);
      createdList.push(created);
      recordAuditLog(db, {
        module: 'ADMIN_DIARIAS',
        action: 'CRIAR_LANCAMENTO',
        entityId: String(id),
        summary: `${entryType} · ${canonicalName} · ${entryDate} · R$ ${amount.toFixed(2)}`,
        userId: req.user!.id,
        userName: actor,
      });
    }
  });
  tx();

  res.status(201).json({ ok: true, entry: createdList[0], entries: createdList, count: createdList.length });
});

app.put('/api/admin/diarias/entries/:id', authenticateMiddleware, requirePermission('edit_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM admin_diarias_entries WHERE id = ?').get(id) as
    | {
        id: number;
        person_name: string;
        entry_date: string;
        entry_type: string;
        amount: number;
        notes: string;
        is_settled: number;
        settled_at: string | null;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Lançamento não encontrado.' });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const personName =
    body.person_name !== undefined ? String(body.person_name || '').trim().slice(0, 120) : existing.person_name;
  const entryDate =
    body.entry_date !== undefined ? String(body.entry_date || '').trim().slice(0, 10) : existing.entry_date;
  const entryType =
    body.entry_type !== undefined ? String(body.entry_type || '').trim().toUpperCase() : existing.entry_type;
  const amount =
    body.amount !== undefined ? normalizeDiariaAmount(body.amount) : existing.amount;
  const notes =
    body.notes !== undefined ? String(body.notes || '').trim().slice(0, 500) : existing.notes;
  const isSettled =
    body.is_settled !== undefined ? (body.is_settled ? 1 : 0) : existing.is_settled;

  if (!personName) {
    res.status(400).json({ error: 'Informe o nome.' });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
    res.status(400).json({ error: 'Informe uma data válida.' });
    return;
  }
  if (!ALLOWED_DIARIA_TYPES.has(entryType)) {
    res.status(400).json({ error: 'Tipo de lançamento inválido.' });
    return;
  }
  if (amount === null || amount <= 0) {
    res.status(400).json({ error: 'Informe um valor maior que zero.' });
    return;
  }

  const now = new Date().toISOString();
  const actor = req.user!.full_name || req.user!.username;
  const settledAt =
    isSettled === 1 ? existing.settled_at || now : null;

  db.prepare(
    `UPDATE admin_diarias_entries
     SET person_name = ?, entry_date = ?, entry_type = ?, amount = ?, notes = ?, is_settled = ?, settled_at = ?, updated_by = ?, updated_at = ?
     WHERE id = ?`
  ).run(personName, entryDate, entryType, amount, notes, isSettled, settledAt, actor, now, id);

  const updated = db.prepare('SELECT * FROM admin_diarias_entries WHERE id = ?').get(id);
  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'ATUALIZAR_LANCAMENTO',
    entityId: String(id),
    summary: `Atualizado ${entryType} · ${personName} · R$ ${amount.toFixed(2)} (${isSettled ? 'Acertado' : 'Aberto'})`,
    userId: req.user!.id,
    userName: actor,
  });
  res.json({ ok: true, entry: updated });
});

app.post('/api/admin/diarias/entries/settle', authenticateMiddleware, requirePermission('edit_diarias'), (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as { ids?: unknown[]; is_settled?: boolean };
  const ids = Array.isArray(body.ids)
    ? Array.from(new Set(body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)))
    : [];
  if (ids.length === 0) {
    res.status(400).json({ error: 'Nenhum lançamento informado para acerto.' });
    return;
  }
  const settled = body.is_settled !== false ? 1 : 0;
  const db = getDb();
  const now = new Date().toISOString();
  const actor = req.user!.full_name || req.user!.username;
  const placeholders = ids.map(() => '?').join(', ');

  db.prepare(
    `UPDATE admin_diarias_entries
     SET is_settled = ?, settled_at = ?, updated_by = ?, updated_at = ?
     WHERE id IN (${placeholders})`
  ).run(settled, settled ? now : null, actor, now, ...ids);

  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: settled ? 'ACERTAR_LOTE' : 'REABRIR_LOTE',
    summary: `${ids.length} lançamento(s) marcado(s) como ${settled ? 'Acertado/Pago' : 'Em Aberto'}`,
    userId: req.user!.id,
    userName: actor,
  });
  res.json({ ok: true, count: ids.length, is_settled: settled });
});

app.delete('/api/admin/diarias/entries/:id', authenticateMiddleware, requirePermission('delete_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT person_name, entry_type, amount FROM admin_diarias_entries WHERE id = ?').get(id) as
    | { person_name: string; entry_type: string; amount: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Lançamento não encontrado.' });
    return;
  }
  db.prepare('DELETE FROM admin_diarias_entries WHERE id = ?').run(id);
  recordAuditLog(db, {
    module: 'ADMIN_DIARIAS',
    action: 'EXCLUIR_LANCAMENTO',
    entityId: String(id),
    summary: `Removido ${existing.entry_type} de ${existing.person_name} (R$ ${Number(existing.amount).toFixed(2)})`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true });
});

app.post('/api/admin/diarias/notes', authenticateMiddleware, requirePermission('create_diarias'), (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const personName = String(body.person_name || '').trim().slice(0, 120);
  const title = String(body.title || '').trim().slice(0, 140);
  const content = String(body.content || '').trim().slice(0, 4000);
  const isPinned = body.is_pinned ? 1 : 0;
  if (!title && !content) {
    res.status(400).json({ error: 'Escreva um título ou texto para a anotação.' });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  const actor = req.user!.full_name || req.user!.username;
  const result = db
    .prepare(
      `INSERT INTO admin_diarias_notes (person_name, title, content, is_pinned, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(personName, title, content, isPinned, actor, now, now);
  const id = Number(result.lastInsertRowid);
  const note = db.prepare('SELECT * FROM admin_diarias_notes WHERE id = ?').get(id);
  res.status(201).json({ ok: true, note });
});

app.put('/api/admin/diarias/notes/:id', authenticateMiddleware, requirePermission('edit_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM admin_diarias_notes WHERE id = ?').get(id) as
    | { id: number; person_name: string; title: string; content: string; is_pinned: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Anotação não encontrada.' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const personName =
    body.person_name !== undefined ? String(body.person_name || '').trim().slice(0, 120) : existing.person_name || '';
  const title = body.title !== undefined ? String(body.title || '').trim().slice(0, 140) : existing.title;
  const content = body.content !== undefined ? String(body.content || '').trim().slice(0, 4000) : existing.content;
  const isPinned = body.is_pinned !== undefined ? (body.is_pinned ? 1 : 0) : existing.is_pinned;
  if (!title && !content) {
    res.status(400).json({ error: 'A anotação não pode ficar vazia.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE admin_diarias_notes SET person_name = ?, title = ?, content = ?, is_pinned = ?, updated_at = ? WHERE id = ?'
  ).run(personName, title, content, isPinned, now, id);
  const note = db.prepare('SELECT * FROM admin_diarias_notes WHERE id = ?').get(id);
  res.json({ ok: true, note });
});

app.delete('/api/admin/diarias/notes/:id', authenticateMiddleware, requirePermission('delete_diarias'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID inválido.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id FROM admin_diarias_notes WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Anotação não encontrada.' });
    return;
  }
  db.prepare('DELETE FROM admin_diarias_notes WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Central de Manuais Oficiais (PDFs individuais, Manual Completo e pacote ZIP)
// ---------------------------------------------------------------------------
interface ManualCatalogEntry {
  code: string;
  fileName: string;
  title: string;
  shortName: string;
  category: 'Fundamentos' | 'Estoque & Controle' | 'Oficina & Peças' | 'Logística & Campo' | 'Fiscal & Gestão';
  audience: string;
  pages: number;
  summary: string;
  keywords: string;
  kind: 'module' | 'master' | 'zip';
}

const OFFICIAL_MANUALS_CATALOG: ManualCatalogEntry[] = [
  {
    code: '00',
    fileName: '00_Manual_Completo_Sistema_Refrimaxx.pdf',
    title: 'Manual Oficial Completo do Sistema Refrimaxx',
    shortName: 'Manual Completo (10 Módulos)',
    category: 'Fundamentos',
    audience: 'Toda a equipe (Escritório, Oficina, Logística, Campo e Gestão)',
    pages: 36,
    summary:
      'Livro mestre unificado reunindo todos os 10 módulos operacionais, técnicos e administrativos em um único PDF A4 paginado.',
    keywords: 'completo livro geral todos modulos guia mestre refrimaxx',
    kind: 'master',
  },
  {
    code: 'ZIP',
    fileName: 'Manuais_Completos_Refrimaxx.zip',
    title: 'Pacote Completo de Manuais (11 PDFs em ZIP)',
    shortName: 'Pacote ZIP (Todos os PDFs)',
    category: 'Fundamentos',
    audience: 'Administradores, Supervisores e Distribuição Interna',
    pages: 86,
    summary:
      'Arquivo compactado contendo o Manual Completo unificado + todos os 10 manuais individuais separados por setor.',
    keywords: 'zip pacote baixar todos arquivo completo offline',
    kind: 'zip',
  },
  {
    code: '01',
    fileName: '01_Manual_Visao_Geral_Inicio_e_Perfis.pdf',
    title: 'Visão Geral do Sistema, Tela Inicial e Perfis de Acesso',
    shortName: 'Visão Geral, Início e Perfis',
    category: 'Fundamentos',
    audience: 'Todos os colaboradores',
    pages: 6,
    summary:
      'Arquitetura integrada pelo RG, Home Hub, Mural de Recados, Busca Global, Notificações, Matriz de Perfis e Regras de Segurança.',
    keywords: 'inicio home hub mural recados busca global notificacoes perfis permissoes login senha tema',
    kind: 'module',
  },
  {
    code: '02',
    fileName: '02_Manual_Painel_de_Estoque_e_Labasque.pdf',
    title: 'Painel de Estoque Principal e Estoque Labasque',
    shortName: 'Painel de Estoque e Labasque',
    category: 'Estoque & Controle',
    audience: 'Administradores, Supervisores e Operadores de Estoque',
    pages: 5,
    summary:
      'Cadastro por RG, filtros combinados, marcações visuais (Observação, Retrabalho, Contingência), edição em lote, etiquetas e segregação Labasque.',
    keywords: 'estoque labasque rg cadastro filtros observacao retrabalho contingencia lote etiquetas fotos',
    kind: 'module',
  },
  {
    code: '03',
    fileName: '03_Manual_Oficina_Escritorio_e_OS.pdf',
    title: 'Oficina Mecânica: Painel do Escritório e Gestão de OS',
    shortName: 'Oficina — Escritório e OS',
    category: 'Oficina & Peças',
    audience: 'Administradores, Supervisores e Operadores da Oficina',
    pages: 6,
    summary:
      'Esteira 1 a 4, Quadro Kanban, Barra "Depende do escritório agora", Conferência Rápida, Recados, Anti-Duplicidade/Fusão de RG, Metalfrio, Cold e KPIs.',
    keywords: 'oficina os kanban tabela conferencia rapida recados duplicidade fusao metalfrio cold checklist kpi sla bola comigo',
    kind: 'module',
  },
  {
    code: '04',
    fileName: '04_Manual_Painel_do_Tecnico_Celular.pdf',
    title: 'Guia Prático do Técnico de Oficina (Uso no Celular)',
    shortName: 'Painel do Técnico (Celular)',
    category: 'Oficina & Peças',
    audience: 'Técnicos de Oficina e Encarregados de Bancada',
    pages: 6,
    summary:
      'As 3 filas no celular, Aviso Verde de Peça Separada, Leitor QR/RG, botão Iniciar Bancada, Barra de Prontidão, 7 fotos padronizadas, pedido de peças e paradas.',
    keywords: 'tecnico celular mobile bancada filas prontidao 7 fotos parecer qr pecas parada terminei desfazer',
    kind: 'module',
  },
  {
    code: '05',
    fileName: '05_Manual_Estoque_de_Pecas_Oficina.pdf',
    title: 'Almoxarifado e Estoque de Peças da Oficina',
    shortName: 'Estoque de Peças da Oficina',
    category: 'Oficina & Peças',
    audience: 'Almoxarifes, Operadores de Oficina e Supervisores',
    pages: 5,
    summary:
      'Endereçamento físico Estante-Prateleira-Caixa, estoque mínimo, peças novas vs retiradas (RG origem), aba A Identificar, pedidos com destravamento automático e inventário.',
    keywords: 'pecas almoxarifado prateleira estante caixa minimo retiradas rg origem identificar pedidos inventario contagem',
    kind: 'module',
  },
  {
    code: '06',
    fileName: '06_Manual_Rotas_Logistica_e_PDVs.pdf',
    title: 'Gestão de Rotas, Logística e Cadastro de PDVs',
    shortName: 'Rotas, Logística e PDVs',
    category: 'Logística & Campo',
    audience: 'Equipe de Logística, Roteirizadores e Supervisores',
    pages: 5,
    summary:
      'Rotas AMBEV e LABASQUE nos CDDs Brasília e Gama, Positivação (P) e Recolha (R), canais ON/OFF, 8 status oficiais, cadastro de PDVs e impressão separada PNG/PDF.',
    keywords: 'rotas logistica pdv ambev labasque cdd brasilia gama positivacao recolha canal on off impressao png pdf',
    kind: 'module',
  },
  {
    code: '07',
    fileName: '07_Manual_Importacao_LogSmart_Inventario_Scanner_e_Saidas.pdf',
    title: 'Importação Log Smart, Scanner/OCR, Inventário Físico e Saídas',
    shortName: 'Log Smart, Scanner, Inventário e Saídas',
    category: 'Estoque & Controle',
    audience: 'Administradores, Supervisores e Operadores de Estoque',
    pages: 4,
    summary:
      'Conciliação Log Smart com campos protegidos, leitura de código de barras/QR/OCR pela câmera, contagem cíclica de inventário e Histórico de Saídas.',
    keywords: 'log smart importar conciliacao scanner camera ocr qr codigo barras inventario fisico divergencias saidas',
    kind: 'module',
  },
  {
    code: '08',
    fileName: '08_Manual_NF_Retorno_Sucatas_e_Coleta_Metalfrio.pdf',
    title: 'Gestão Fiscal: NF de Retorno, Sucatas e Coleta Metalfrio',
    shortName: 'NF Retorno, Sucatas e Metalfrio',
    category: 'Fiscal & Gestão',
    audience: 'Equipe Fiscal, Logística Reversa e Supervisores',
    pages: 4,
    summary:
      'Importação em lote de XML/ZIP de NF-e, vínculo fiscal em massa, classificação de sucatas/retidos, etapas Metalfrio e Manifesto PDF com assinatura do motorista.',
    keywords: 'nf retorno fiscal xml zip armazenagem vinculo sucatas retidos coleta metalfrio manifesto romaneio motorista',
    kind: 'module',
  },
  {
    code: '09',
    fileName: '09_Manual_Auditoria_Campo_e_Diarias.pdf',
    title: 'Auditoria de Campo e Controle de Diárias & Adiantamentos',
    shortName: 'Auditoria de Campo e Diárias',
    category: 'Logística & Campo',
    audience: 'Auditores de Campo, Administrativo/Financeiro e Supervisores',
    pages: 4,
    summary:
      'Formulário configurável de vistorias em PDVs com fotos e PDF/Excel + gestão de diárias (+), carga/descarga (+), adiantamentos (-), acertos e recibos.',
    keywords: 'auditoria campo pdv vistoria formulario fotos diarias adiantamentos vales carga descarga acerto financeiro',
    kind: 'module',
  },
  {
    code: '10',
    fileName: '10_Manual_Relatorios_Configuracoes_Backup_e_Acesso_Remoto.pdf',
    title: 'Relatórios, Configurações, Backups, Acesso Remoto e FAQ',
    shortName: 'Relatórios, Config., Backup e Remoto',
    category: 'Fiscal & Gestão',
    audience: 'Administradores do Sistema e Gestores',
    pages: 5,
    summary:
      'Central de Relatórios PDF/Excel, usuários e senhas, 9 catálogos personalizáveis, backups automáticos/manuais anti-perda, Túnel Remoto seguro e FAQ geral.',
    keywords: 'relatorios configuracoes usuarios senhas catalogos backup restauracao acesso remoto tunel cloudflare qr faq',
    kind: 'module',
  },
];

const ALLOWED_MANUAL_FILES = new Map(OFFICIAL_MANUALS_CATALOG.map((m) => [m.fileName, m]));

function resolveManualFilePath(fileName: string): string | null {
  if (!ALLOWED_MANUAL_FILES.has(fileName)) return null;
  const candidates = [
    path.resolve(process.cwd(), 'public', 'manuais', fileName),
    path.resolve(process.cwd(), 'dist', 'manuais', fileName),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

app.get('/api/manuals', authenticateMiddleware, (_req: AuthenticatedRequest, res) => {
  const enriched = OFFICIAL_MANUALS_CATALOG.map((entry) => {
    const absPath = resolveManualFilePath(entry.fileName);
    let sizeBytes = 0;
    let updatedAt: string | null = null;
    if (absPath) {
      try {
        const st = fs.statSync(absPath);
        sizeBytes = st.size;
        updatedAt = st.mtime.toISOString();
      } catch {
        // ignore stat errors
      }
    }
    return {
      ...entry,
      available: Boolean(absPath && sizeBytes > 0),
      sizeBytes,
      updatedAt,
    };
  });

  res.json({
    ok: true,
    master: enriched.find((e) => e.kind === 'master') || null,
    zip: enriched.find((e) => e.kind === 'zip') || null,
    modules: enriched.filter((e) => e.kind === 'module'),
  });
});

app.get('/api/manuals/file/:fileName', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const fileName = path.basename(String(req.params.fileName || ''));
  const entry = ALLOWED_MANUAL_FILES.get(fileName);
  if (!entry) {
    res.status(404).json({ error: 'Manual não encontrado.' });
    return;
  }
  const absPath = resolveManualFilePath(fileName);
  if (!absPath) {
    res.status(404).json({ error: 'Arquivo do manual não disponível no servidor.' });
    return;
  }
  const isZip = fileName.toLowerCase().endsWith('.zip');
  const forceDownload = req.query.download === '1' || req.query.download === 'true' || isZip;
  res.setHeader('Content-Type', isZip ? 'application/zip' : 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `${forceDownload ? 'attachment' : 'inline'}; filename="${fileName}"`
  );
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(absPath);
});

// Ensure unknown /api/* routes and unhandled API errors always return clean JSON instead of HTML 500
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Rota da API não encontrada.' });
});

app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  writeSystemLog('ERROR', `Erro não tratado em ${req.method} ${req.originalUrl}: ${String(err)}`);
  if (req.originalUrl.startsWith('/api/')) {
    res.status(500).json({ error: 'Erro interno ao processar a solicitação. Tente novamente.' });
    return;
  }
  next(err);
});

// Start daily automatic backup scheduler
startBackupScheduler();

// Vite middleware in dev / Static serving in production
async function bootstrapServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: process.env.DISABLE_HMR === 'true' ? false : { server },
        ...(process.env.DISABLE_HMR !== 'true' ? { hmr: { server } } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[TEC] Porta ${PORT} já está em uso.`);
      process.exit(1);
    }
    throw err;
  });

  const shutdown = () => {
    stopRemoteTunnel();
    wss.close();
    wssHttps?.close();
    httpsServer?.close();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  server.listen(PORT, '0.0.0.0', () => {
    writeSystemLog('INFO', `Servidor ESTOQUE TEC. MOVIMENTAÇÃO iniciado na porta ${PORT}`);
    console.log(`[TEC] ESTOQUE TEC. MOVIMENTAÇÃO ativo em http://localhost:${PORT}`);
    const tunnelCfg = getRemoteTunnelConfig();
    if (tunnelCfg.autoStart) {
      startRemoteTunnel(PORT).catch((err) => {
        writeSystemLog('WARN', 'Falha ao auto-iniciar túnel externo', { error: String(err) });
      });
    }
  });

  // Start optional parallel Local LAN HTTPS listener (preserves plain HTTP on port 3000 for healthchecks)
  const httpsCfg = getHttpsConfig();
  if (httpsCfg.enabled && httpsCfg.port !== PORT) {
    try {
      const certStatus = ensureLocalHttpsCertificate(false);
      if (certStatus.exists) {
        const key = fs.readFileSync(certStatus.keyPath, 'utf8');
        const cert = fs.readFileSync(certStatus.certPath, 'utf8');
        httpsServer = https.createServer({ key, cert }, app);
        httpsServer.on('error', (err) => {
          writeSystemLog('WARN', 'Aviso ao iniciar listener HTTPS local paralelo', { error: err.message });
        });
        httpsServer.listen(httpsCfg.port, '0.0.0.0', () => {
          wssHttps = new WebSocketServer({ server: httpsServer!, path: '/ws' });
          wssHttps.on('error', (err) => {
            writeSystemLog('WARN', 'Erro no WebSocket HTTPS local', { error: err.message });
          });
          wssHttps.on('connection', authorizeSyncSocket);
          writeSystemLog('INFO', `Servidor HTTPS LAN ativo na porta ${httpsCfg.port}`);
          console.log(`[TEC] HTTPS local disponível em https://localhost:${httpsCfg.port}`);
        });
      }
    } catch (err) {
      writeSystemLog('WARN', 'Não foi possível iniciar HTTPS local paralelo', { error: String(err) });
    }
  }
}

bootstrapServer();
