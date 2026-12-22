import path from 'node:path';
import type { PermissionKey, UserRole } from './auth.ts';

export type SafeUploadFormat =
  | 'jpg'
  | 'png'
  | 'webp'
  | 'gif'
  | 'pdf'
  | 'xml'
  | 'xlsx'
  | 'docx'
  | 'csv'
  | 'txt';

export interface ValidatedUploadResult {
  format: SafeUploadFormat;
  ext: string;
  mimeType: string;
}

export const VALID_OFICINA_SLOTS = new Set([
  'CHECKLIST',
  'EQUIP',
  'RG',
  'EQUIP_PRONTO',
  'OUTROS_1',
  'OUTROS_2',
  'OUTROS_3',
]);

export const OFICINA_UPLOAD_FORMATS = new Set<SafeUploadFormat>([
  'jpg',
  'png',
  'webp',
  'gif',
  'pdf',
]);

export const STOCK_UPLOAD_FORMATS = new Set<SafeUploadFormat>([
  'jpg',
  'png',
  'pdf',
  'xml',
]);

export const SEGREGATED_UPLOAD_FORMATS = new Set<SafeUploadFormat>([
  'jpg',
  'png',
  'webp',
  'pdf',
  'xml',
  'xlsx',
  'csv',
  'docx',
  'txt',
]);

const EXT_TO_FORMAT: Record<string, SafeUploadFormat> = {
  '.jpg': 'jpg',
  '.jpeg': 'jpg',
  '.png': 'png',
  '.webp': 'webp',
  '.gif': 'gif',
  '.pdf': 'pdf',
  '.xml': 'xml',
  '.xlsx': 'xlsx',
  '.docx': 'docx',
  '.csv': 'csv',
  '.txt': 'txt',
};

const FORMAT_METADATA: Record<SafeUploadFormat, { ext: string; mimeType: string; acceptedMimes: Set<string> }> = {
  jpg: {
    ext: '.jpg',
    mimeType: 'image/jpeg',
    acceptedMimes: new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']),
  },
  png: {
    ext: '.png',
    mimeType: 'image/png',
    acceptedMimes: new Set(['image/png', 'image/x-png']),
  },
  webp: {
    ext: '.webp',
    mimeType: 'image/webp',
    acceptedMimes: new Set(['image/webp']),
  },
  gif: {
    ext: '.gif',
    mimeType: 'image/gif',
    acceptedMimes: new Set(['image/gif']),
  },
  pdf: {
    ext: '.pdf',
    mimeType: 'application/pdf',
    acceptedMimes: new Set(['application/pdf', 'application/x-pdf']),
  },
  xml: {
    ext: '.xml',
    mimeType: 'application/xml',
    acceptedMimes: new Set(['application/xml', 'text/xml']),
  },
  xlsx: {
    ext: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    acceptedMimes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/zip',
      'application/x-zip-compressed',
    ]),
  },
  docx: {
    ext: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    acceptedMimes: new Set([
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/x-zip-compressed',
    ]),
  },
  csv: {
    ext: '.csv',
    mimeType: 'text/csv',
    acceptedMimes: new Set(['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel']),
  },
  txt: {
    ext: '.txt',
    mimeType: 'text/plain',
    acceptedMimes: new Set(['text/plain']),
  },
};

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.vbe',
  '.wsf',
  '.sh',
  '.bash',
  '.msi',
  '.com',
  '.scr',
  '.pif',
  '.jar',
  '.php',
  '.phtml',
  '.asp',
  '.aspx',
  '.jsp',
  '.py',
  '.rb',
  '.pl',
  '.cgi',
  '.hta',
]);

const BLOCKED_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/ecmascript',
  'text/ecmascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-sh',
  'application/x-csh',
  'application/x-bat',
  'application/x-httpd-php',
  'text/x-php',
]);

function hasDangerousExecutableMagic(buf: Buffer): boolean {
  if (buf.length < 2) return false;
  // PE/MZ (.exe, .dll, .scr)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  // Mach-O
  if (
    buf.length >= 4 &&
    ((buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && (buf[3] === 0xce || buf[3] === 0xcf)) ||
      (buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) ||
      (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe))
  ) {
    return true;
  }
  // Unix shebang (#!)
  if (buf[0] === 0x23 && buf[1] === 0x21) return true;
  return false;
}

function hasActiveWebMarkup(buf: Buffer, allowXmlRoot: boolean): boolean {
  const sample = buf
    .subarray(0, Math.min(buf.length, 8192))
    .toString('utf8')
    .replace(/\u0000/g, '')
    .toLowerCase();
  const compact = sample.replace(/\s+/g, ' ').trimStart();
  if (
    compact.includes('<!doctype html') ||
    compact.includes('<html') ||
    compact.includes('<script') ||
    compact.includes('<svg') ||
    compact.includes('<iframe') ||
    compact.includes('<object') ||
    compact.includes('<embed') ||
    compact.includes('<?php') ||
    compact.includes('xmlns="http://www.w3.org/1999/xhtml"') ||
    compact.includes("xmlns='http://www.w3.org/1999/xhtml'") ||
    compact.includes('xmlns="http://www.w3.org/2000/svg"') ||
    compact.includes("xmlns='http://www.w3.org/2000/svg'")
  ) {
    return true;
  }
  if (allowXmlRoot && compact.includes('<?xml-stylesheet')) {
    return true;
  }
  return false;
}

export function detectBinaryMagicFormat(buf: Buffer): SafeUploadFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  if (buf.length >= 6) {
    const hdr6 = buf.subarray(0, 6).toString('ascii');
    if (hdr6 === 'GIF87a' || hdr6 === 'GIF89a') return 'gif';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (buf.length >= 5) {
    const pdfProbe = buf.subarray(0, Math.min(buf.length, 32)).toString('latin1');
    if (pdfProbe.trimStart().startsWith('%PDF-')) {
      return 'pdf';
    }
  }
  return null;
}

function looksLikeSafeXml(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  if (hasDangerousExecutableMagic(buf) || buf.includes(0x00)) return false;
  if (hasActiveWebMarkup(buf, true)) return false;
  const text = buf
    .subarray(0, Math.min(buf.length, 2048))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (!text.startsWith('<')) return false;
  return text.startsWith('<?xml') || /^<[a-zA-Z_][\w:.-]*/.test(text);
}

function isZipContainer(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05) &&
    (buf[3] === 0x04 || buf[3] === 0x06)
  );
}

export function inspectAndValidateUpload(
  buf: Buffer,
  originalName: string,
  declaredMime: string,
  allowedFormats: Set<SafeUploadFormat>
): ValidatedUploadResult {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new Error('Arquivo vazio ou inválido.');
  }

  const baseName = path.basename(String(originalName || '').trim());
  const ext = path.extname(baseName).toLowerCase();
  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    throw new Error(`Extensão de arquivo não permitida (${baseName || 'sem extensão'}).`);
  }

  const expectedFormat = EXT_TO_FORMAT[ext];
  if (!expectedFormat || !allowedFormats.has(expectedFormat)) {
    throw new Error(`Formato não autorizado (${ext}).`);
  }

  const cleanMime = String(declaredMime || '').split(';')[0].trim().toLowerCase();
  if (BLOCKED_MIMES.has(cleanMime)) {
    throw new Error(`Tipo MIME bloqueado por segurança (${cleanMime}).`);
  }
  const meta = FORMAT_METADATA[expectedFormat];
  if (cleanMime && cleanMime !== 'application/octet-stream' && !meta.acceptedMimes.has(cleanMime)) {
    throw new Error(`MIME inválido (${cleanMime}) para arquivo ${ext}.`);
  }

  if (hasDangerousExecutableMagic(buf)) {
    throw new Error('Conteúdo executável ou script bloqueado por segurança.');
  }

  if (
    expectedFormat === 'jpg' ||
    expectedFormat === 'png' ||
    expectedFormat === 'webp' ||
    expectedFormat === 'gif' ||
    expectedFormat === 'pdf'
  ) {
    const detected = detectBinaryMagicFormat(buf);
    if (!detected || detected !== expectedFormat) {
      throw new Error(`Conteúdo real do arquivo não corresponde ao formato declarado (${ext}).`);
    }
    return { format: detected, ext: meta.ext, mimeType: meta.mimeType };
  }

  if (expectedFormat === 'xml') {
    if (!looksLikeSafeXml(buf)) {
      throw new Error('Arquivo XML inválido ou com tags HTML/SVG/script bloqueadas.');
    }
    return { format: 'xml', ext: '.xml', mimeType: 'application/xml' };
  }

  if (expectedFormat === 'xlsx' || expectedFormat === 'docx') {
    if (!isZipContainer(buf)) {
      throw new Error(`Conteúdo inválido para documento ${ext}.`);
    }
    return { format: expectedFormat, ext: meta.ext, mimeType: meta.mimeType };
  }

  // csv / txt
  if (buf.includes(0x00) || hasActiveWebMarkup(buf, false)) {
    throw new Error(`Conteúdo textual bloqueado por segurança (${ext}).`);
  }
  return { format: expectedFormat, ext: meta.ext, mimeType: meta.mimeType };
}

const SAFE_SERVE_MIME_MAP = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

export function getSafeServingMeta(
  mimeType: string | null | undefined,
  fileName: string | null | undefined
): { contentType: string; forceAttachment: boolean } {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (ext === '.xml' || cleanMime === 'application/xml' || cleanMime === 'text/xml') {
    return { contentType: 'application/xml', forceAttachment: true };
  }
  if (SAFE_SERVE_MIME_MAP.has(cleanMime) && !BLOCKED_EXTENSIONS.has(ext)) {
    return { contentType: cleanMime, forceAttachment: false };
  }
  const byExt = EXT_TO_FORMAT[ext];
  if (byExt && SAFE_SERVE_MIME_MAP.has(FORMAT_METADATA[byExt].mimeType)) {
    return { contentType: FORMAT_METADATA[byExt].mimeType, forceAttachment: false };
  }
  return { contentType: 'application/octet-stream', forceAttachment: true };
}

const GENERAL_SETTINGS_KEYS = new Set([
  'company',
  'theme',
  'inventory_rules',
  'alerts_config',
  'stock_columns_config',
  'current_version',
]);

export function filterAllowedSettingsForUser(
  rows: Array<{ key: string; value_json: string }>,
  role: UserRole,
  permissions: PermissionKey[]
): Record<string, unknown> {
  const hasPerm = (p: PermissionKey) => role === 'ADMINISTRADOR' || permissions.includes(p);
  const canBackup = hasPerm('manage_backups') || hasPerm('manage_settings');
  const canDiarias = hasPerm('view_diarias') || hasPerm('manage_settings');
  const settings: Record<string, unknown> = {};

  for (const r of rows) {
    const k = String(r.key || '').trim();
    const allowed =
      GENERAL_SETTINGS_KEYS.has(k) ||
      (k === 'backup_config' && canBackup) ||
      (k === 'admin_diarias_config' && canDiarias);
    if (!allowed) continue;
    try {
      settings[k] = JSON.parse(r.value_json);
    } catch {
      settings[k] = {};
    }
  }
  return settings;
}

const UNSAFE_WIN_BATCH_RE = /[\r\n\0"&|<>^%!`;$]/;

export function assertSafeWindowsBatchPath(rawPath: string, label: string): string {
  const normalized = String(rawPath || '').trim();
  if (!normalized || UNSAFE_WIN_BATCH_RE.test(normalized)) {
    throw new Error(`Caminho inválido para geração do script (${label}).`);
  }
  return normalized;
}

export function sanitizeUpdateFilename(rawName: string, fallback = 'update.zip'): string {
  const segment = String(rawName || '').split(/[\\/]/).pop() || '';
  const base = segment.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  if (!base || base === '.' || base === '..') return fallback;
  return base;
}

export function buildSafeWindowsUpdateBat(params: {
  pid: number;
  appDir: string;
  stagedAppDir: string;
  setupExeTarget: string | null;
  tecRoot: string;
  rollbackHint: string;
}): string {
  const appDir = assertSafeWindowsBatchPath(params.appDir, 'appDir');
  const stagedAppDir = assertSafeWindowsBatchPath(params.stagedAppDir, 'stagedAppDir');
  const tecRoot = assertSafeWindowsBatchPath(params.tecRoot, 'tecRoot');
  const rollbackHint = assertSafeWindowsBatchPath(params.rollbackHint, 'rollbackHint');
  const setupExe = params.setupExeTarget
    ? assertSafeWindowsBatchPath(params.setupExeTarget, 'setupExeTarget')
    : null;
  const pid = Math.max(0, Math.trunc(Number(params.pid) || 0));

  const envHeader = [
    '@echo off',
    'setlocal EnableExtensions DisableDelayedExpansion',
    `set "TEC_APP_DIR=${appDir}"`,
    `set "TEC_STAGED_DIR=${stagedAppDir}"`,
    `set "TEC_DATA_ROOT=${tecRoot}"`,
    `set "TEC_ROLLBACK=${rollbackHint}"`,
    ...(setupExe ? [`set "TEC_SETUP_EXE=${setupExe}"`] : []),
  ];

  const shortcutCommandWin = [
    'if exist "%TEC_APP_DIR%\\iniciar_servidor.bat" (',
    '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $s.TargetPath = Join-Path $env:TEC_APP_DIR \'iniciar_servidor.bat\'; $s.WorkingDirectory = $env:TEC_APP_DIR; $exe = Join-Path $env:TEC_APP_DIR \'ControleEstoqueTEC.exe\'; if (Test-Path -LiteralPath $exe) { $s.IconLocation = ($exe + \',0\') }; $s.Save()" >nul 2>&1',
    ') else if exist "%TEC_APP_DIR%\\ControleEstoqueTEC.exe" (',
    '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $exe = Join-Path $env:TEC_APP_DIR \'ControleEstoqueTEC.exe\'; $s.TargetPath = $exe; $s.WorkingDirectory = $env:TEC_APP_DIR; $s.IconLocation = ($exe + \',0\'); $s.Save()" >nul 2>&1',
    ') else if exist "%TEC_APP_DIR%\\windows_scripts\\iniciar_servidor.bat" (',
    '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $s.TargetPath = Join-Path $env:TEC_APP_DIR \'windows_scripts\\iniciar_servidor.bat\'; $s.WorkingDirectory = $env:TEC_APP_DIR; $s.Save()" >nul 2>&1',
    ') else (',
    '  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\REFRIMAXX GERENCIADOR.lnk\'); $s.TargetPath = \'cmd.exe\'; $s.Arguments = \'/c npm run start\'; $s.WorkingDirectory = $env:TEC_APP_DIR; $s.Save()" >nul 2>&1',
    ')',
  ].join('\r\n');

  const restartCommandWin = [
    'if exist "%TEC_APP_DIR%\\iniciar_servidor.bat" (',
    '  start "" "%TEC_APP_DIR%\\iniciar_servidor.bat"',
    ') else if exist "%TEC_APP_DIR%\\ControleEstoqueTEC.exe" (',
    '  start "" "%TEC_APP_DIR%\\ControleEstoqueTEC.exe"',
    ') else (',
    '  start "" /D "%TEC_APP_DIR%" cmd /c "npm run start"',
    ')',
  ].join('\r\n');

  if (setupExe) {
    return [
      ...envHeader,
      'title REFRIMAXX GERENCIADOR - Atualizando Sistema',
      'timeout /t 2 /nobreak >nul',
      `taskkill /F /PID ${pid} >nul 2>&1`,
      'taskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1',
      'timeout /t 2 /nobreak >nul',
      'start /wait "" "%TEC_SETUP_EXE%" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART',
      shortcutCommandWin,
      restartCommandWin,
      '',
    ].join('\r\n');
  }

  return [
    ...envHeader,
    'title REFRIMAXX GERENCIADOR - Aplicando Atualizacao Segura',
    'timeout /t 2 /nobreak >nul',
    `taskkill /F /PID ${pid} >nul 2>&1`,
    'taskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1',
    'timeout /t 2 /nobreak >nul',
    'echo TEST > "%TEC_APP_DIR%\\.__write_test.tmp" 2>nul',
    'if exist "%TEC_APP_DIR%\\.__write_test.tmp" (',
    '  del "%TEC_APP_DIR%\\.__write_test.tmp" >nul 2>&1',
    '  xcopy /E /I /Y "%TEC_STAGED_DIR%\\*" "%TEC_APP_DIR%\\" >nul 2>&1',
    ') else (',
    '  powershell -NoProfile -Command "$src = $env:TEC_STAGED_DIR + \'\\*\'; $dst = $env:TEC_APP_DIR + \'\\\'; Start-Process cmd -Verb RunAs -Wait -ArgumentList (\'/c xcopy /E /I /Y "\' + $src + \'" "\' + $dst + \'"\')" >nul 2>&1',
    ')',
    'if errorlevel 1 (',
    '  echo Falha ao copiar novos arquivos. Dados preservados em "%TEC_DATA_ROOT%". Backup: "%TEC_ROLLBACK%".',
    '  exit /b 1',
    ')',
    shortcutCommandWin,
    restartCommandWin,
    '',
  ].join('\r\n');
}

function normalizeOrderForCompare(order: Record<string, unknown>): string {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(order).sort()) {
    if (key === 'version') continue;
    copy[key] = order[key];
  }
  return JSON.stringify(copy);
}

export function normalizeOrderRgKey(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();
}

export function normalizeOsNumberKey(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function isOrderConcludedState(order: Record<string, unknown>): boolean {
  if (typeof order.concluidoManual === 'boolean') {
    return order.concluidoManual;
  }
  const statusOs = String(order.statusOS || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const situacaoAtual = String(order.situacaoAtual || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const situacaoLegacy = String(order.situacao || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (
    statusOs.includes('CONCLU') ||
    situacaoAtual.includes('CONCLU') ||
    situacaoLegacy.includes('CONCLU')
  ) {
    return true;
  }
  return (
    Boolean(String(order.dataFinalizacao || '').trim()) ||
    Boolean(String(order.dataConclusao || '').trim())
  );
}

function normalizeWorkshopText(val: unknown): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

export function isParecerTrocaDePecaState(parecer: unknown): boolean {
  const norm = normalizeWorkshopText(parecer);
  return norm === 'TROCA DE PECA' || norm.includes('TROCA DE PECA');
}

export function isOrderWaitingTrocaPecaApprovalState(order: Record<string, unknown>): boolean {
  const status = normalizeWorkshopText(order.trocaPecaAprovacaoStatus);
  return status === 'AGUARDANDO_ADM';
}

export function requiresTrocaPecaApprovalForTechnicianState(order: Record<string, unknown>): boolean {
  if (!isParecerTrocaDePecaState(order.parecerTecnico)) return false;
  const status = normalizeWorkshopText(order.trocaPecaAprovacaoStatus);
  if (status === 'APROVADO') return false;
  if (status === 'AGUARDANDO_ADM' || status === 'RECUSADO') return true;
  if (Boolean(order.trocaPecaPedidoInicialEnviado)) return true;
  if (Boolean(String(order.osReprocesso || '').trim())) return true;
  return false;
}

export function isOrderAuthorizedForTechnicianState(order: Record<string, unknown>): boolean {
  if (order.autorizadoTecnico === true) return true;
  if (order.autorizadoTecnico === false) return false;
  return Boolean(
    String(order.tecnicoResponsavel || '').trim() ||
      String(order.bancadaIniciadaPor || '').trim() ||
      (order.prioridadeTecnicoUserId !== null && order.prioridadeTecnicoUserId !== undefined) ||
      String(order.prioridadeTecnicoUsername || '').trim() ||
      String(order.prioridadeTecnicoNome || '').trim()
  );
}

export function isOrderLockedForTechnicianState(order: Record<string, unknown>): boolean {
  if (isOrderConcludedState(order)) return true;
  if (Boolean(order.bloqueado)) return true;
  if (Boolean(order.conferido)) return true;
  if (isOrderWaitingTrocaPecaApprovalState(order)) return true;
  if (!isOrderAuthorizedForTechnicianState(order)) return true;
  const returnedToTechActive =
    Boolean(String(order.devolvidoAoTecnicoEm || '').trim()) &&
    !Boolean(String(order.aguardandoConferenciaEm || '').trim());
  if (returnedToTechActive) return false;
  const statusOs = normalizeWorkshopText(order.statusOS);
  const situacaoAtual = normalizeWorkshopText(order.situacaoAtual);
  const situacaoLegacy = normalizeWorkshopText(order.situacao);
  return (
    statusOs.includes('CONFERENCIA') ||
    situacaoAtual.includes('CONFERENCIA') ||
    situacaoLegacy.includes('CONFERENCIA') ||
    Boolean(String(order.aguardandoConferenciaEm || '').trim())
  );
}

export function getTechnicianLockReasonMessage(order: Record<string, unknown>): string {
  if (Boolean(order.bloqueado)) {
    const reason = String(order.bloqueadoMotivo || '').trim();
    return reason
      ? `OS bloqueada pela Oficina (${reason}). Alterações pelo técnico estão desabilitadas.`
      : 'OS bloqueada pela Oficina. Alterações pelo técnico estão desabilitadas.';
  }
  if (isOrderWaitingTrocaPecaApprovalState(order)) {
    return 'OS bloqueada aguardando aprovação do ADM para a 2ª solicitação de "TROCA DE PEÇA". Aguarde a liberação administrativa para continuar o serviço.';
  }
  const returnedToTechActive =
    Boolean(String(order.devolvidoAoTecnicoEm || '').trim()) &&
    !Boolean(String(order.aguardandoConferenciaEm || '').trim());
  const statusOs = normalizeWorkshopText(order.statusOS);
  const situacaoAtual = normalizeWorkshopText(order.situacaoAtual);
  const situacaoLegacy = normalizeWorkshopText(order.situacao);
  const isConcludedOrConference =
    isOrderConcludedState(order) ||
    Boolean(order.conferido) ||
    Boolean(String(order.aguardandoConferenciaEm || '').trim()) ||
    (!returnedToTechActive &&
      (statusOs.includes('CONFERENCIA') ||
        situacaoAtual.includes('CONFERENCIA') ||
        situacaoLegacy.includes('CONFERENCIA')));
  if (isConcludedOrConference) {
    return 'OS bloqueada para edição pelo técnico após "Terminei", "Conferido" ou "Concluída". Use "Solicitar Reabertura" para pedir devolução ao escritório.';
  }
  if (!isOrderAuthorizedForTechnicianState(order)) {
    return 'OS disponível apenas para consulta. Ela ainda não foi autorizada pelo administrativo — clique em "Solicitar abertura" para pedir liberação.';
  }
  return 'OS bloqueada para edição pelo técnico.';
}

export function sanitizeTechnicianOrderMutation(
  prevOrder: Record<string, unknown> | null,
  nextOrder: Record<string, unknown>,
  actorName: string,
  stamp: string
): Record<string, unknown> {
  const prev = prevOrder || {};
  const result: Record<string, unknown> = {
    ...nextOrder,
    // Technicians can never self-authorize or override admin approval/block fields
    autorizadoTecnico: prev.autorizadoTecnico,
    autorizadoPor: prev.autorizadoPor,
    autorizadoEm: prev.autorizadoEm,
    bloqueado: prev.bloqueado,
    bloqueadoMotivo: prev.bloqueadoMotivo,
    bloqueadoPor: prev.bloqueadoPor,
    bloqueadoEm: prev.bloqueadoEm,
    trocaPecaAprovadoPor: prev.trocaPecaAprovadoPor,
    trocaPecaAprovadoEm: prev.trocaPecaAprovadoEm,
    trocaPecaRecusadoPor: prev.trocaPecaRecusadoPor,
    trocaPecaRecusadoEm: prev.trocaPecaRecusadoEm,
    trocaPecaRecusadoMotivo: prev.trocaPecaRecusadoMotivo,
    trocaPecaPedidoInicialEnviado: Boolean(prev.trocaPecaPedidoInicialEnviado),
    trocaPecaPedidoInicialEm: String(prev.trocaPecaPedidoInicialEm || ''),
    trocaPecaPedidoInicialPor: String(prev.trocaPecaPedidoInicialPor || ''),
  };

  const prevApproval = normalizeWorkshopText(prev.trocaPecaAprovacaoStatus);
  const nextIsTroca = isParecerTrocaDePecaState(result.parecerTecnico);
  const alreadyCompletedInitialPartOrder =
    prevApproval === 'AGUARDANDO_ADM' ||
    prevApproval === 'RECUSADO' ||
    Boolean(prev.trocaPecaPedidoInicialEnviado) ||
    Boolean(String(prev.osReprocesso || result.osReprocesso || '').trim());

  if (nextIsTroca) {
    if (prevApproval === 'APROVADO') {
      result.trocaPecaAprovacaoStatus = 'APROVADO';
    } else if (alreadyCompletedInitialPartOrder) {
      result.trocaPecaAprovacaoStatus = 'AGUARDANDO_ADM';
      result.trocaPecaAprovacaoSolicitadaEm =
        prevApproval === 'RECUSADO' ? stamp : String(prev.trocaPecaAprovacaoSolicitadaEm || stamp);
      result.trocaPecaAprovacaoSolicitadaPor =
        prevApproval === 'RECUSADO' ? actorName : String(prev.trocaPecaAprovacaoSolicitadaPor || actorName);
      if (prevApproval === 'RECUSADO') {
        result.trocaPecaRecusadoPor = '';
        result.trocaPecaRecusadoEm = '';
        result.trocaPecaRecusadoMotivo = '';
      }
    } else {
      // 1ª vez marcando TROCA DE PEÇA = pedido inicial de peças (não exige aprovação ADM nem trava)
      result.trocaPecaAprovacaoStatus = '';
      result.trocaPecaPedidoInicialEm = String(prev.trocaPecaPedidoInicialEm || stamp);
      result.trocaPecaPedidoInicialPor = String(prev.trocaPecaPedidoInicialPor || actorName);
    }
  } else if (prevApproval === 'APROVADO' || prevApproval === 'AGUARDANDO_ADM' || prevApproval === 'RECUSADO') {
    result.trocaPecaAprovacaoStatus = prev.trocaPecaAprovacaoStatus;
  }

  return result;
}

export interface BackendOrderDuplicateConflict {
  code: 'DUPLICATE_OS_ORCAMENTO' | 'DUPLICATE_OS_REPROCESSO' | 'DUPLICATE_OPEN_RG';
  message: string;
  conflictOrder: Record<string, unknown>;
}

export function findBackendOrderDuplicateConflict(
  existingOrders: Array<Record<string, unknown>>,
  incomingOrder: Record<string, unknown>,
  options?: { enforceDuplicateLock?: boolean }
): BackendOrderDuplicateConflict | null {
  if (options?.enforceDuplicateLock === false) return null;

  const incomingId = String(incomingOrder.id || '').trim();
  const incomingOrc = normalizeOsNumberKey(incomingOrder.osOrcamento);
  const incomingRep = normalizeOsNumberKey(incomingOrder.osReprocesso);
  const incomingRg = normalizeOrderRgKey(incomingOrder.rg);
  const incomingIsOpen = !isOrderConcludedState(incomingOrder);

  for (const existing of existingOrders) {
    if (!existing || typeof existing !== 'object') continue;
    const existingId = String(existing.id || '').trim();
    if (incomingId && existingId === incomingId) continue;

    if (incomingOrc && normalizeOsNumberKey(existing.osOrcamento) === incomingOrc) {
      return {
        code: 'DUPLICATE_OS_ORCAMENTO',
        message: `Já existe uma OS Orçamento "${String(incomingOrder.osOrcamento || '').trim()}" cadastrada (RG: ${String(existing.rg || '-')}). Unifique ou abra o chamado existente.`,
        conflictOrder: existing,
      };
    }

    if (incomingRep && normalizeOsNumberKey(existing.osReprocesso) === incomingRep) {
      return {
        code: 'DUPLICATE_OS_REPROCESSO',
        message: `Já existe uma OS Reprocesso "${String(incomingOrder.osReprocesso || '').trim()}" cadastrada (RG: ${String(existing.rg || '-')}).`,
        conflictOrder: existing,
      };
    }

    if (incomingIsOpen && incomingRg && !isOrderConcludedState(existing) && normalizeOrderRgKey(existing.rg) === incomingRg) {
      return {
        code: 'DUPLICATE_OPEN_RG',
        message: `O RG "${String(incomingOrder.rg || '').trim()}" já possui um chamado em aberto (OS Orç: ${String(existing.osOrcamento || '-')}, Situação: ${String(existing.situacaoAtual || existing.statusOS || 'EM ABERTO')}). Abra ou unifique o chamado existente.`,
        conflictOrder: existing,
      };
    }
  }

  return null;
}

export function authorizeAndPrepareOficinaState(params: {
  role: UserRole;
  permissions: PermissionKey[];
  prevOrders: Array<Record<string, unknown>>;
  nextOrders: Array<Record<string, unknown>>;
  prevParts: string[];
  nextParts: string[];
  prevConfig: Record<string, unknown> | null;
  nextConfig: Record<string, unknown> | null;
  allowEmptyOverwrite?: boolean;
  allowReplaceAll?: boolean;
}): {
  effectiveOrders: Array<Record<string, unknown>>;
  effectiveParts: string[];
  effectiveConfig: Record<string, unknown> | null;
  removedOrderIds: string[];
} {
  const hasPerm = (p: PermissionKey) => params.role === 'ADMINISTRADOR' || params.permissions.includes(p);
  const canCreateOs = hasPerm('create_os') || hasPerm('import_os');
  const canEditOs = hasPerm('edit_os');
  const canConcludeOs = hasPerm('conclude_os');
  const canReopenOs = hasPerm('reopen_os');
  const canDeleteOs = hasPerm('delete_os');
  const canCreateParts = hasPerm('manage_parts') || hasPerm('create_parts');
  const canEditParts = hasPerm('manage_parts') || hasPerm('edit_parts');
  const canDeleteParts = hasPerm('manage_parts') || hasPerm('delete_parts');
  const canManageSettings = hasPerm('manage_settings');
  const canUpdatePartsStock =
    canCreateParts || canEditParts || canDeleteParts || canCreateOs || canEditOs || canConcludeOs || canManageSettings;

  const isExplicitReplace = Boolean(params.allowReplaceAll || params.allowEmptyOverwrite);

  if (params.nextOrders.length === 0 && params.prevOrders.length > 0 && isExplicitReplace && !canDeleteOs) {
    throw new Error('FORBIDDEN:Sem permissão para excluir ordens de serviço em lote.');
  }

  if (params.allowReplaceAll && !canDeleteOs) {
    throw new Error('FORBIDDEN:Sem permissão para substituir a base de ordens de serviço.');
  }

  const baseIncomingOrders =
    params.nextOrders.length === 0 && params.prevOrders.length > 0 && !isExplicitReplace
      ? params.prevOrders
      : params.nextOrders;

  const prevMap = new Map(params.prevOrders.map((o) => [String(o.id || ''), o]));
  const nextMap = new Map(baseIncomingOrders.map((o) => [String(o.id || ''), o]));

  let ordersChanged = false;
  for (const [oid, nextO] of nextMap.entries()) {
    if (!oid) continue;
    const prevO = prevMap.get(oid);
    if (!prevO) {
      if (!canCreateOs) {
        throw new Error('FORBIDDEN:Sem permissão para criar novas ordens de serviço.');
      }
      if (isOrderConcludedState(nextO) && !canConcludeOs) {
        throw new Error('FORBIDDEN:Sem permissão para concluir ordem de serviço.');
      }
      ordersChanged = true;
      continue;
    }
    if (normalizeOrderForCompare(prevO) !== normalizeOrderForCompare(nextO)) {
      if (params.role === 'TECNICO' && isOrderLockedForTechnicianState(prevO)) {
        throw new Error(`FORBIDDEN:${getTechnicianLockReasonMessage(prevO)}`);
      }
      const wasConcl = isOrderConcludedState(prevO);
      const isConcl = isOrderConcludedState(nextO);
      if (!wasConcl && isConcl && !canConcludeOs) {
        throw new Error('FORBIDDEN:Sem permissão para concluir ordem de serviço.');
      }
      if (wasConcl && !isConcl && !canReopenOs) {
        throw new Error('FORBIDDEN:Sem permissão para reabrir ordem de serviço concluída.');
      }
      if (!canEditOs && !((!wasConcl && isConcl && canConcludeOs) || (wasConcl && !isConcl && canReopenOs))) {
        throw new Error('FORBIDDEN:Sem permissão para editar ordens de serviço.');
      }
      ordersChanged = true;
    }
  }

  // Merge-safe snapshot sync: never silently delete server orders that were simply absent from a stale client list.
  // Only remove absent orders when caller explicitly requested replace-all/empty-overwrite AND has delete_os.
  const effectiveOrders: Array<Record<string, unknown>> = [...baseIncomingOrders];
  const removedOrderIds: string[] = [];
  for (const [oid, prevO] of prevMap.entries()) {
    if (!oid || nextMap.has(oid)) continue;
    if (isExplicitReplace) {
      if (!canDeleteOs) {
        throw new Error('FORBIDDEN:Sem permissão para excluir ordens de serviço.');
      }
      removedOrderIds.push(oid);
      ordersChanged = true;
    } else {
      effectiveOrders.push(prevO);
    }
  }

  // Validate parts catalog edits against parts permissions
  const prevPartSet = new Set(params.prevParts);
  const nextPartSet = new Set(params.nextParts);
  const addedParts = params.nextParts.filter((p) => !prevPartSet.has(p));
  const removedParts = params.prevParts.filter((p) => !nextPartSet.has(p));
  const partsOrderChanged = JSON.stringify(params.prevParts) !== JSON.stringify(params.nextParts);
  let partsModified = false;

  if (addedParts.length > 0 && !canCreateParts) {
    throw new Error('FORBIDDEN:Sem permissão para adicionar peças ao catálogo global.');
  }
  if (removedParts.length > 0 && !canDeleteParts) {
    throw new Error('FORBIDDEN:Sem permissão para remover peças do catálogo global.');
  }
  if (partsOrderChanged && addedParts.length === 0 && removedParts.length === 0 && !canEditParts) {
    throw new Error('FORBIDDEN:Sem permissão para alterar o catálogo global de peças.');
  }
  if (partsOrderChanged) partsModified = true;

  // Validate config rules & partsStock
  const prevCfg = params.prevConfig && typeof params.prevConfig === 'object' ? { ...params.prevConfig } : null;
  const nextCfg = params.nextConfig && typeof params.nextConfig === 'object' ? { ...params.nextConfig } : null;
  let effectiveConfig: Record<string, unknown> | null = prevCfg;

  if (canManageSettings) {
    effectiveConfig = nextCfg;
  } else if (nextCfg) {
    const mergedCfg: Record<string, unknown> = prevCfg ? { ...prevCfg } : { ...nextCfg };
    const prevPartsStock = prevCfg?.partsStock ?? null;
    const nextPartsStock = nextCfg.partsStock ?? null;
    const partsStockChanged = JSON.stringify(prevPartsStock) !== JSON.stringify(nextPartsStock);

    if (partsStockChanged) {
      if (!canUpdatePartsStock) {
        throw new Error('FORBIDDEN:Sem permissão para alterar o estoque de peças.');
      }
      mergedCfg.partsStock = nextCfg.partsStock;
    }

    // Check if non-partsStock settings changed explicitly
    const prevWithoutStock = { ...(prevCfg || {}) };
    const nextWithoutStock = { ...nextCfg };
    delete prevWithoutStock.partsStock;
    delete nextWithoutStock.partsStock;

    if (prevCfg) {
      const changedProtectedKeys = Object.keys(nextWithoutStock).filter(
        (k) => k in prevWithoutStock && JSON.stringify(prevWithoutStock[k]) !== JSON.stringify(nextWithoutStock[k])
      );
      if (changedProtectedKeys.length > 0 && !ordersChanged && !partsModified && !partsStockChanged) {
        throw new Error('FORBIDDEN:Sem permissão para alterar regras e configurações da Oficina.');
      }
      // Preserve prevCfg protected rules/settings regardless of what client sent
      effectiveConfig = mergedCfg;
    } else {
      effectiveConfig = nextCfg.partsStock !== undefined ? { partsStock: nextCfg.partsStock } : null;
    }
  }

  return {
    effectiveOrders,
    effectiveParts: params.nextParts,
    effectiveConfig,
    removedOrderIds,
  };
}
