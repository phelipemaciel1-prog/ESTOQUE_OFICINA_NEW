import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderCog,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Wifi,
  X,
} from 'lucide-react';
import { apiFetch, buildAuthenticatedFileUrl } from '../lib/api';
import type {
  AuthUser,
  BackupEntry,
  CatalogItem,
  CatalogType,
  CompanySettings,
  NetworkInfo,
  PermissionKey,
  SystemUpdateEntry,
  ThemeSettings,
  UserRole,
} from '../types';

interface SettingsBackupViewProps {
  user: AuthUser;
  company: CompanySettings;
  theme: ThemeSettings;
  catalogs: CatalogItem[];
  onRefreshAll: () => void;
  onApplyLocalTheme?: (theme: ThemeSettings) => void;
}

interface ManagedUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  permissions: PermissionKey[];
  is_active: boolean;
}

interface RemoteTunnelStatus {
  running: boolean;
  starting: boolean;
  installing: boolean;
  installed: boolean;
  binaryPath: string | null;
  publicUrl: string | null;
  qrDataUrl: string | null;
  mode: 'quick' | 'token';
  autoStart: boolean;
  hasToken: boolean;
  customFixedUrl: string;
  lastError: string | null;
  startedAt: string | null;
}

const CATALOG_TABS: Array<{ id: CatalogType; label: string }> = [
  { id: 'STATUS', label: 'Status' },
  { id: 'CONDICAO', label: 'Condição' },
  { id: 'MARCA', label: 'Marca / Logomarca' },
  { id: 'CDD', label: 'CDD' },
  { id: 'MODELO', label: 'Modelo' },
  { id: 'MARCACAO_ESTOQUE', label: 'Marcação Estoque' },
  { id: 'OFICINA_SITUACAO', label: 'Oficina: Situação' },
  { id: 'OFICINA_PARECER', label: 'Oficina: Parecer' },
  { id: 'CAMPO_PERSONALIZADO', label: 'Campo Personalizado' },
];

const PERMISSION_META: Array<{ key: PermissionKey; label: string; group: string }> = [
  // Estoque
  { key: 'view_stock', label: 'Ver painel de estoque', group: 'Estoque' },
  { key: 'create_stock', label: 'Cadastrar equipamento no estoque', group: 'Estoque' },
  { key: 'edit_stock', label: 'Editar equipamentos e marcações', group: 'Estoque' },
  { key: 'batch_edit', label: 'Edição e marcação em lote', group: 'Estoque' },
  { key: 'delete_stock', label: 'Excluir equipamentos do estoque', group: 'Estoque' },
  { key: 'import_logsmart', label: 'Importar planilhas Log Smart', group: 'Estoque' },
  { key: 'approve_import', label: 'Aprovar conferência e baixas de importação', group: 'Estoque' },
  { key: 'manage_attachments', label: 'Enviar e gerenciar anexos e fotos', group: 'Estoque' },

  // Oficina (OS)
  { key: 'view_oficina', label: 'Ver módulo Oficina (OS)', group: 'Oficina (OS)' },
  { key: 'create_os', label: 'Criar novas Ordens de Serviço (OS)', group: 'Oficina (OS)' },
  { key: 'edit_os', label: 'Editar OS, anexos e parecer técnico', group: 'Oficina (OS)' },
  { key: 'import_os', label: 'Importar OS em lote', group: 'Oficina (OS)' },
  { key: 'conclude_os', label: 'Concluir OS (Aprovar conferência)', group: 'Oficina (OS)' },
  { key: 'return_os_to_tech', label: 'Devolver OS ao técnico com motivo', group: 'Oficina (OS)' },
  { key: 'reopen_os', label: 'Reabrir OS concluída', group: 'Oficina (OS)' },
  { key: 'delete_os', label: 'Excluir Ordens de Serviço', group: 'Oficina (OS)' },

  // Peças (Oficina)
  { key: 'view_parts', label: 'Ver catálogo e saldo de peças', group: 'Peças (Oficina)' },
  { key: 'create_parts', label: 'Cadastrar peças e registrar entradas', group: 'Peças (Oficina)' },
  { key: 'edit_parts', label: 'Editar peças, endereço e dar baixa/saída', group: 'Peças (Oficina)' },
  { key: 'delete_parts', label: 'Excluir peças do catálogo', group: 'Peças (Oficina)' },
  { key: 'manage_parts', label: 'Administrar estoque e contagem de peças', group: 'Peças (Oficina)' },

  // Rotas & Logística
  { key: 'view_rotas', label: 'Ver Rotas & Logística e Rota do Dia', group: 'Rotas & Logística' },
  { key: 'create_rotas', label: 'Criar novos chamados e PDVs na rota', group: 'Rotas & Logística' },
  { key: 'edit_rotas', label: 'Editar paradas, observações e ordem da rota', group: 'Rotas & Logística' },
  { key: 'delete_rotas', label: 'Excluir chamados ou PDVs da rota', group: 'Rotas & Logística' },
  { key: 'import_rotas', label: 'Importar programação de rotas', group: 'Rotas & Logística' },

  // NF de Retorno & Fiscal
  { key: 'view_nf_retorno', label: 'Ver módulo NF de Retorno · MTF', group: 'NF de Retorno' },
  { key: 'create_nf_retorno', label: 'Criar romaneios e registros de NF de retorno', group: 'NF de Retorno' },
  { key: 'edit_nf_retorno', label: 'Editar datas MTF, recolha e romaneios', group: 'NF de Retorno' },
  { key: 'delete_nf_retorno', label: 'Excluir romaneios e vínculos de NF', group: 'NF de Retorno' },
  { key: 'import_nf_retorno', label: 'Importar XML/PDF/ZIP de NF de retorno', group: 'NF de Retorno' },
  { key: 'manage_fiscal', label: 'Gerenciar dados fiscais (Retorno/Armazenagem)', group: 'NF de Retorno' },
  { key: 'manage_scrap', label: 'Gerenciar sucata / descarte', group: 'NF de Retorno' },

  // Inventário & Saídas
  { key: 'run_inventory', label: 'Executar inventários e Scanner/OCR', group: 'Inventário & Saídas' },
  { key: 'approve_inventory', label: 'Aprovar e concluir conferências de inventário', group: 'Inventário & Saídas' },
  { key: 'record_exit', label: 'Registrar e ver saídas definitivas', group: 'Inventário & Saídas' },

  // Relatórios (por módulo)
  { key: 'report_stock', label: 'Relatórios do módulo Estoque', group: 'Relatórios (por módulo)' },
  { key: 'report_oficina', label: 'Relatórios do módulo Oficina', group: 'Relatórios (por módulo)' },
  { key: 'report_rotas', label: 'Relatórios do módulo Rotas', group: 'Relatórios (por módulo)' },
  { key: 'report_nf_retorno', label: 'Relatórios de NF de Retorno', group: 'Relatórios (por módulo)' },
  { key: 'report_exits', label: 'Relatórios de Saídas e Inventário', group: 'Relatórios (por módulo)' },
  { key: 'report_audit', label: 'Relatórios de Auditoria Campo', group: 'Relatórios (por módulo)' },
  { key: 'export_reports', label: 'Exportar relatórios para Excel (.xlsx)', group: 'Relatórios (por módulo)' },
  { key: 'print_reports', label: 'Gerar PDFs e imprimir etiquetas', group: 'Relatórios (por módulo)' },

  // Mural
  { key: 'view_mural', label: 'Ver recados e tarefas do Mural', group: 'Mural' },
  { key: 'create_mural', label: 'Criar recados e tarefas no Mural', group: 'Mural' },
  { key: 'edit_mural', label: 'Editar e concluir qualquer recado do Mural', group: 'Mural' },
  { key: 'delete_mural', label: 'Excluir recados do Mural', group: 'Mural' },

  // Diárias
  { key: 'view_diarias', label: 'Ver módulo Diárias & Adiantamentos', group: 'Diárias' },
  { key: 'create_diarias', label: 'Lançar diárias, cargas, vales e pessoal', group: 'Diárias' },
  { key: 'edit_diarias', label: 'Editar lançamentos, tarifas e acertos', group: 'Diárias' },
  { key: 'delete_diarias', label: 'Excluir lançamentos e cadastros de diárias', group: 'Diárias' },

  // Auditoria Campo
  { key: 'view_audit', label: 'Ver módulo Auditoria Campo', group: 'Auditoria Campo' },
  { key: 'create_audit', label: 'Criar registros de Auditoria Campo', group: 'Auditoria Campo' },
  { key: 'edit_audit', label: 'Editar registros de Auditoria Campo', group: 'Auditoria Campo' },
  { key: 'delete_audit', label: 'Excluir registros de Auditoria Campo', group: 'Auditoria Campo' },

  // Administração & Sistema
  { key: 'manage_backups', label: 'Gerar e restaurar backups (.zip)', group: 'Administração & Sistema' },
  { key: 'manage_settings', label: 'Alterar empresa, tema, catálogos e rede', group: 'Administração & Sistema' },
  { key: 'manage_users', label: 'Criar usuários e editar autorizações', group: 'Administração & Sistema' },
  { key: 'reset_user_passwords', label: 'Redefinir senhas de outros usuários', group: 'Administração & Sistema' },
  { key: 'system_update', label: 'Atualizar sistema e reverter versões', group: 'Administração & Sistema' },
];

const PERMISSION_GROUPS: string[] = Array.from(new Set(PERMISSION_META.map((p) => p.group)));

const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  ADMINISTRADOR: PERMISSION_META.map((p) => p.key),
  SUPERVISOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'batch_edit',
    'delete_stock',
    'import_logsmart',
    'approve_import',
    'manage_attachments',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'approve_inventory',
    'record_exit',
    'export_reports',
    'print_reports',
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
    'view_nf_retorno',
    'create_nf_retorno',
    'edit_nf_retorno',
    'delete_nf_retorno',
    'import_nf_retorno',
    'view_mural',
    'create_mural',
    'edit_mural',
    'delete_mural',
    'view_audit',
    'create_audit',
    'edit_audit',
    'report_stock',
    'report_oficina',
    'report_rotas',
    'report_nf_retorno',
    'report_exits',
    'report_audit',
  ],
  OPERADOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'batch_edit',
    'import_logsmart',
    'manage_attachments',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'record_exit',
    'view_rotas',
    'create_rotas',
    'edit_rotas',
    'import_rotas',
    'view_nf_retorno',
    'create_nf_retorno',
    'edit_nf_retorno',
    'import_nf_retorno',
    'view_mural',
    'create_mural',
    'export_reports',
    'print_reports',
    'report_stock',
    'report_rotas',
    'report_nf_retorno',
    'report_exits',
  ],
  TECNICO: [
    'view_oficina',
    'edit_os',
    'manage_attachments',
    'view_parts',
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
    'report_exits',
  ],
  AUDITOR: [
    'view_audit',
    'create_audit',
    'edit_audit',
    'report_audit',
  ],
};

interface PermissionSwitchMatrixProps {
  selected: PermissionKey[];
  onToggle: (key: PermissionKey) => void;
  onSetGroup: (group: string, enable: boolean) => void;
  search: string;
  onSearchChange: (val: string) => void;
  maxHeightClass?: string;
}

const PermissionSwitchMatrix: React.FC<PermissionSwitchMatrixProps> = ({
  selected,
  onToggle,
  onSetGroup,
  search,
  onSearchChange,
  maxHeightClass = 'max-h-[420px]',
}) => {
  const q = search.trim().toLowerCase();
  const visibleGroups = PERMISSION_GROUPS.map((group) => {
    const items = PERMISSION_META.filter(
      (p) =>
        p.group === group &&
        (!q || p.label.toLowerCase().includes(q) || p.group.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
    );
    return { group, items };
  }).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-3">
      <input
        type="text"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Filtrar autorização por módulo ou ação (ex: concluir, excluir, rotas, peças)..."
        className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
      />
      <div className={`${maxHeightClass} overflow-y-auto space-y-3 pr-1`}>
        {visibleGroups.map(({ group, items }) => {
          const groupAll = PERMISSION_META.filter((p) => p.group === group);
          const activeCount = groupAll.filter((p) => selected.includes(p.key)).length;
          const allOn = activeCount === groupAll.length;
          return (
            <div
              key={group}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs sm:text-sm text-slate-800 dark:text-slate-100">{group}</span>
                  <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                    {activeCount}/{groupAll.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onSetGroup(group, !allOn)}
                  className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  {allOn ? 'Desligar grupo' : 'Ligar grupo'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-2 p-2">
                {items.map((perm) => {
                  const checked = selected.includes(perm.key);
                  return (
                    <button
                      key={perm.key}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      onClick={() => onToggle(perm.key)}
                      className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3 py-2 rounded-lg border text-left transition-colors ${
                        checked
                          ? 'border-blue-400 bg-blue-50/80 dark:bg-blue-950/40 dark:border-blue-700'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="text-xs sm:text-[13px] font-medium text-slate-800 dark:text-slate-100 leading-snug">
                        {perm.label}
                      </span>
                      <span
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          checked ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            checked ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {visibleGroups.length === 0 && (
          <div className="text-center py-6 text-xs text-slate-500">
            Nenhuma autorização encontrada para &ldquo;{search}&rdquo;.
          </div>
        )}
      </div>
    </div>
  );
};

export const SettingsBackupView: React.FC<SettingsBackupViewProps> = ({
  user,
  company,
  theme,
  catalogs,
  onRefreshAll,
  onApplyLocalTheme,
}) => {
  const isAdmin = user.role === 'ADMINISTRADOR';
  const canSettings = isAdmin || user.permissions.includes('manage_settings');
  const canUsers = isAdmin || user.permissions.includes('manage_users');
  const canResetPasswords = canUsers || user.permissions.includes('reset_user_passwords');
  const canBackups = isAdmin || user.permissions.includes('manage_backups');
  const canSystemUpdate = isAdmin || user.permissions.includes('system_update');

  const [subTab, setSubTab] = useState<'empresa' | 'catalogos' | 'usuarios' | 'backups' | 'rede' | 'atualizacao'>('empresa');

  // Company, Theme & Alerts Config
  const [companyForm, setCompanyForm] = useState<CompanySettings>(company);
  const [themeForm, setThemeForm] = useState<ThemeSettings>(theme);
  const [alertsConfig, setAlertsConfig] = useState({ maintenanceAlertDays: 7, lowPartThreshold: 2 });
  const [saveFeedback, setSaveFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Catalogs (Create + Edit + Delete)
  const [catType, setCatType] = useState<CatalogType>('STATUS');
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#1E40AF');
  const [editingCatalogId, setEditingCatalogId] = useState<number | null>(null);
  const [editingCatalogName, setEditingCatalogName] = useState('');
  const [editingCatalogColor, setEditingCatalogColor] = useState('#1E40AF');

  // Users & Password reset
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roleDefaultsMap, setRoleDefaultsMap] = useState<Record<UserRole, PermissionKey[]>>(DEFAULT_ROLE_PERMISSIONS);
  const [newUser, setNewUser] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'OPERADOR' as UserRole,
  });
  const [newUserPermissions, setNewUserPermissions] = useState<PermissionKey[]>(DEFAULT_ROLE_PERMISSIONS.OPERADOR);
  const [newPermsCustomized, setNewPermsCustomized] = useState(false);
  const [newPermsExpanded, setNewPermsExpanded] = useState(false);
  const [newPermSearch, setNewPermSearch] = useState('');
  const [editUserTarget, setEditUserTarget] = useState<ManagedUser | null>(null);
  const [editUserForm, setEditUserForm] = useState<{
    full_name: string;
    role: UserRole;
    permissions: PermissionKey[];
  }>({ full_name: '', role: 'OPERADOR', permissions: [] });
  const [editPermSearch, setEditPermSearch] = useState('');
  const [editUserLoading, setEditUserLoading] = useState(false);
  const [editUserError, setEditUserError] = useState('');
  const [passwordTarget, setPasswordTarget] = useState<ManagedUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState('');

  // Backups
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupCfg, setBackupCfg] = useState({ autoDailyEnabled: true, autoHour: '23:00', retentionCount: 14 });
  const [backupDirectory, setBackupDirectory] = useState('');
  const [backupLocationSaving, setBackupLocationSaving] = useState(false);
  const [backupLocationError, setBackupLocationError] = useState('');
  const [oficinaImgInfo, setOficinaImgInfo] = useState<{
    directory: string;
    defaultDirectory: string;
    isDefault: boolean;
    fileCount: number;
    totalBytes: number;
  } | null>(null);
  const [oficinaImgDraft, setOficinaImgDraft] = useState('');
  const [oficinaImgMode, setOficinaImgMode] = useState<'migrate' | 'use_existing'>('migrate');
  const [oficinaImgSaving, setOficinaImgSaving] = useState(false);
  const [oficinaImgReindexing, setOficinaImgReindexing] = useState(false);
  const [oficinaImgMsg, setOficinaImgMsg] = useState('');
  const [oficinaImgError, setOficinaImgError] = useState('');
  const [inspectResult, setInspectResult] = useState<{
    file: File;
    manifest: Record<string, unknown>;
    totalEntries: number;
  } | null>(null);

  // Network, HTTPS & Paths
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [customRootPath, setCustomRootPath] = useState('');
  const [selectedPort, setSelectedPort] = useState<number>(3000);
  const [httpsEnabled, setHttpsEnabled] = useState<boolean>(true);
  const [httpsPort, setHttpsPort] = useState<number>(3443);
  const [httpsSaving, setHttpsSaving] = useState(false);
  const [certRegenerating, setCertRegenerating] = useState(false);

  // Remote Internet Tunnel (100% Free External Access)
  const [remoteTunnel, setRemoteTunnel] = useState<RemoteTunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelCopied, setTunnelCopied] = useState(false);
  const [tunnelFixedConfigOpen, setTunnelFixedConfigOpen] = useState(false);
  const [tunnelTokenInput, setTunnelTokenInput] = useState('');
  const [tunnelFixedUrlInput, setTunnelFixedUrlInput] = useState('');

  // System Updates (Admin only)
  const [currentVersion, setCurrentVersion] = useState('3.1.0');
  const [dataDirectory, setDataDirectory] = useState('C:\\TEC_Dados');
  const [updatesHistory, setUpdatesHistory] = useState<SystemUpdateEntry[]>([]);
  const [releaseLoading, setReleaseLoading] = useState(false);
  const [releaseInfo, setReleaseInfo] = useState<{
    ok: boolean;
    currentVersion: string;
    latestVersion: string | null;
    publishedAt?: string | null;
    exeName?: string | null;
    exeSize?: number;
    exeDownloadUrl: string | null;
    releasePageUrl: string;
    message?: string;
  } | null>(null);
  const [updateFile, setUpdateFile] = useState<File | null>(null);
  const [updatingSystem, setUpdatingSystem] = useState(false);
  const [updateResultInfo, setUpdateResultInfo] = useState<{
    version: string;
    backupFilename: string;
    dataDirectoryPreserved: string;
    swapScript?: string;
    autoRestarting?: boolean;
    message: string;
  } | null>(null);
  const [reconnectingAfterUpdate, setReconnectingAfterUpdate] = useState(false);
  const [updateVerificationFailed, setUpdateVerificationFailed] = useState(false);
  const [confirmRollbackId, setConfirmRollbackId] = useState<number | null>(null);
  const [rollingBackId, setRollingBackId] = useState<number | null>(null);

  useEffect(() => setCompanyForm(company), [company]);
  useEffect(() => setThemeForm(theme), [theme]);

  const loadAuxData = useCallback(async () => {
    try {
      const [bRes, nRes, sRes] = await Promise.all([
        apiFetch<{ backups: BackupEntry[] }>('/api/backups'),
        apiFetch<NetworkInfo>('/api/system/network-info'),
        apiFetch<{
          settings: {
            backup_config?: { autoDailyEnabled: boolean; autoHour: string; retentionCount: number };
            alerts_config?: { maintenanceAlertDays?: number; lowPartThreshold?: number };
          };
        }>('/api/settings'),
      ]);
      setBackups(bRes.backups);
      setNetworkInfo(nRes);
      setCustomRootPath(nRes.paths?.root || '');
      setSelectedPort(nRes.configuredPort || nRes.port || 3000);
      setHttpsEnabled(nRes.httpsEnabled !== false);
      setHttpsPort(nRes.httpsPort || 3443);
      if (nRes.currentVersion) setCurrentVersion(nRes.currentVersion);
      if (nRes.paths?.root) setDataDirectory(nRes.paths.root);
      if (sRes.settings.backup_config) {
        setBackupCfg(sRes.settings.backup_config);
      }
      if (canBackups) {
        try {
          const location = await apiFetch<{ directory: string }>('/api/backups/location');
          setBackupDirectory(location.directory);
          setBackupLocationError('');
        } catch (err) {
          setBackupLocationError(err instanceof Error ? err.message : 'Não foi possível carregar a pasta de backup.');
        }
      }
      if (canBackups || canSettings) {
        try {
          const imgInfo = await apiFetch<{
            directory: string;
            defaultDirectory: string;
            isDefault: boolean;
            fileCount: number;
            totalBytes: number;
          }>('/api/oficina/images-folder');
          setOficinaImgInfo(imgInfo);
          setOficinaImgDraft(imgInfo.directory);
          setOficinaImgError('');
        } catch {
          // ignore if unavailable
        }
      }
      if (sRes.settings.alerts_config) {
        setAlertsConfig({
          maintenanceAlertDays: Number(sRes.settings.alerts_config.maintenanceAlertDays) || 7,
          lowPartThreshold: Number(sRes.settings.alerts_config.lowPartThreshold) ?? 2,
        });
      }
    } catch {
      // ignore non-privileged errors
    }

    if (canResetPasswords) {
      try {
        const uRes = await apiFetch<{
          users: ManagedUser[];
          roleDefaults?: Record<UserRole, PermissionKey[]>;
        }>('/api/users');
        setUsers(uRes.users);
        if (uRes.roleDefaults) {
          setRoleDefaultsMap(uRes.roleDefaults);
        }
      } catch {
        // ignore
      }
    }

    if (canSettings) {
      try {
        const tRes = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel');
        setRemoteTunnel(tRes);
        if (tRes.customFixedUrl) {
          setTunnelFixedUrlInput((prev) => prev || tRes.customFixedUrl);
        }
      } catch {
        // ignore
      }
    }

    if (isAdmin) {
      try {
        const updRes = await apiFetch<{
          currentVersion: string;
          dataDirectory: string;
          updates: SystemUpdateEntry[];
        }>('/api/system/updates');
        setCurrentVersion(updRes.currentVersion || '3.1.0');
        setDataDirectory(updRes.dataDirectory || 'C:\\TEC_Dados');
        setUpdatesHistory(updRes.updates || []);
      } catch {
        // ignore
      }
    }
  }, [canBackups, canResetPasswords, canSettings, isAdmin]);

  useEffect(() => {
    loadAuxData();
  }, [loadAuxData]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      await apiFetch('/api/settings/company', { method: 'PUT', body: JSON.stringify(companyForm) });
      setSaveFeedback('Dados da empresa salvos e aplicados aos PDFs e etiquetas.');
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar dados da empresa.');
    }
  };

  const handleSaveTheme = async () => {
    setErrorMsg('');
    try {
      await apiFetch('/api/settings/theme', { method: 'PUT', body: JSON.stringify(themeForm) });
      setSaveFeedback('Tema visual atualizado no servidor.');
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar tema visual.');
    }
  };

  const handleSaveAlertsConfig = async () => {
    setErrorMsg('');
    try {
      await apiFetch('/api/settings/alerts_config', {
        method: 'PUT',
        body: JSON.stringify({
          maintenanceAlertDays: Math.max(1, Number(alertsConfig.maintenanceAlertDays) || 7),
          lowPartThreshold: Math.max(0, Number(alertsConfig.lowPartThreshold) || 0),
        }),
      });
      setSaveFeedback('Regras de alertas operacionais atualizadas.');
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar regras de alertas.');
    }
  };

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCompanyForm((p) => ({ ...p, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    setErrorMsg('');
    try {
      await apiFetch('/api/catalogs', {
        method: 'POST',
        body: JSON.stringify({ catalog_type: catType, name: catName.trim(), color: catColor }),
      });
      setCatName('');
      setSaveFeedback(`Item adicionado em ${catType}.`);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao adicionar item ao catálogo.');
    }
  };

  const startEditCatalog = (c: CatalogItem) => {
    setEditingCatalogId(c.id);
    setEditingCatalogName(c.name);
    setEditingCatalogColor(c.color || '#1E40AF');
  };

  const handleSaveCatalogEdit = async (id: number) => {
    if (!editingCatalogName.trim()) return;
    setErrorMsg('');
    try {
      await apiFetch(`/api/catalogs/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: editingCatalogName.trim(), color: editingCatalogColor }),
      });
      setEditingCatalogId(null);
      setSaveFeedback('Item de catálogo atualizado.');
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao editar catálogo.');
    }
  };

  const handleDeleteCatalog = async (id: number) => {
    setErrorMsg('');
    try {
      await apiFetch(`/api/catalogs/${id}`, { method: 'DELETE' });
      setSaveFeedback('Item removido do catálogo ativo.');
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao remover item.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          ...newUser,
          permissions: newUserPermissions,
        }),
      });
      setNewUser({ username: '', full_name: '', password: '', role: 'OPERADOR' });
      setNewUserPermissions([...(roleDefaultsMap.OPERADOR || DEFAULT_ROLE_PERMISSIONS.OPERADOR)]);
      setNewPermsCustomized(false);
      setSaveFeedback('Usuário criado com as autorizações selecionadas.');
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao criar usuário.');
    }
  };

  const handleNewUserRoleChange = (nextRole: UserRole) => {
    setNewUser((p) => ({ ...p, role: nextRole }));
    if (!newPermsCustomized) {
      setNewUserPermissions([...(roleDefaultsMap[nextRole] || DEFAULT_ROLE_PERMISSIONS[nextRole])]);
    }
  };

  const toggleNewUserPerm = (perm: PermissionKey) => {
    setNewPermsCustomized(true);
    setNewUserPermissions((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const setNewUserGroupPerms = (group: string, enable: boolean) => {
    const keys = PERMISSION_META.filter((p) => p.group === group).map((p) => p.key);
    setNewPermsCustomized(true);
    setNewUserPermissions((prev) => {
      const set = new Set(prev);
      for (const k of keys) {
        if (enable) set.add(k);
        else set.delete(k);
      }
      return Array.from(set);
    });
  };

  const openEditUserModal = (u: ManagedUser) => {
    setEditUserTarget(u);
    setEditUserForm({
      full_name: u.full_name,
      role: u.role,
      permissions: [...u.permissions],
    });
    setEditPermSearch('');
    setEditUserError('');
  };

  const toggleEditUserPerm = (perm: PermissionKey) => {
    setEditUserForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(perm)
        ? prev.permissions.filter((p) => p !== perm)
        : [...prev.permissions, perm],
    }));
  };

  const setEditUserGroupPerms = (group: string, enable: boolean) => {
    const keys = PERMISSION_META.filter((p) => p.group === group).map((p) => p.key);
    setEditUserForm((prev) => {
      const set = new Set(prev.permissions);
      for (const k of keys) {
        if (enable) set.add(k);
        else set.delete(k);
      }
      return { ...prev, permissions: Array.from(set) };
    });
  };

  const handleEditUserRoleChange = (nextRole: UserRole) => {
    setEditUserForm((prev) => ({
      ...prev,
      role: nextRole,
    }));
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserTarget) return;
    setEditUserError('');
    if (!editUserForm.full_name.trim()) {
      setEditUserError('Informe o nome completo do usuário.');
      return;
    }
    setEditUserLoading(true);
    try {
      await apiFetch(`/api/users/${editUserTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          full_name: editUserForm.full_name.trim(),
          role: editUserForm.role,
          permissions: editUserForm.permissions,
        }),
      });
      setSaveFeedback(
        `Autorizações e perfil de ${editUserForm.full_name.trim()} (@${editUserTarget.username}) atualizados (${editUserForm.permissions.length} permissões). Efeito imediato.`
      );
      const editedSelf = editUserTarget.id === user.id;
      setEditUserTarget(null);
      await loadAuxData();
      if (editedSelf) {
        onRefreshAll();
      }
    } catch (err) {
      setEditUserError(err instanceof Error ? err.message : 'Erro ao atualizar usuário.');
    } finally {
      setEditUserLoading(false);
    }
  };

  const handleToggleUser = async (u: ManagedUser) => {
    await apiFetch(`/api/users/${u.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: !u.is_active }),
    });
    await loadAuxData();
  };

  const openPasswordModal = (u: ManagedUser) => {
    setPasswordTarget(u);
    setNewPassword('');
    setConfirmPassword('');
    setPwError('');
  };

  const handleChangeUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    setPwError('');
    if (newPassword.length < 6) {
      setPwError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('A confirmação da senha não confere.');
      return;
    }
    setPwLoading(true);
    try {
      await apiFetch(`/api/users/${passwordTarget.id}/password`, {
        method: 'PUT',
        body: JSON.stringify({ password: newPassword }),
      });
      setSaveFeedback(`Senha de ${passwordTarget.full_name} (@${passwordTarget.username}) alterada com sucesso.`);
      setPasswordTarget(null);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Erro ao alterar senha.');
    } finally {
      setPwLoading(false);
    }
  };

  const handleCreateBackup = async () => {
    setErrorMsg('');
    try {
      await apiFetch('/api/backups/create', {
        method: 'POST',
        body: JSON.stringify({ notes: 'Backup único completo manual pelo painel' }),
      });
      setSaveFeedback('Backup único completo gerado com sucesso (Estoque, Oficina + Fotos, Rotas, Mural e Auditoria).');
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar backup.');
    }
  };

  const handleSaveOficinaImagesFolder = async () => {
    if (!oficinaImgDraft.trim()) return;
    setOficinaImgSaving(true);
    setOficinaImgError('');
    setOficinaImgMsg('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        directory: string;
        previousDirectory: string;
        mode: 'migrate' | 'use_existing';
        copiedFiles: number;
        skippedFiles: number;
        fileCount: number;
        totalBytes: number;
      }>('/api/oficina/images-folder', {
        method: 'PUT',
        body: JSON.stringify({ directory: oficinaImgDraft.trim(), mode: oficinaImgMode }),
      });
      setOficinaImgDraft(res.directory);
      setOficinaImgInfo((prev) => ({
        directory: res.directory,
        defaultDirectory: prev?.defaultDirectory || res.directory,
        isDefault: prev ? res.directory === prev.defaultDirectory : false,
        fileCount: res.fileCount,
        totalBytes: res.totalBytes,
      }));
      const summary =
        res.mode === 'migrate'
          ? `Pasta atualizada para ${res.directory}. ${res.copiedFiles} arquivo(s) copiado(s) com verificação (${res.skippedFiles} já existentes mantidos). A pasta antiga foi preservada intacta.`
          : `Pasta apontada para ${res.directory} (${res.fileCount} arquivo(s) detectados). Clique em "Verificar / Reindexar Fotos" se precisar revincular fotos antigas.`;
      setOficinaImgMsg(summary);
      setSaveFeedback('Pasta de imagens da Oficina atualizada com segurança.');
      await loadAuxData();
    } catch (err) {
      setOficinaImgError(err instanceof Error ? err.message : 'Não foi possível alterar a pasta de imagens.');
    } finally {
      setOficinaImgSaving(false);
    }
  };

  const handleReindexOficinaImages = async () => {
    setOficinaImgReindexing(true);
    setOficinaImgError('');
    setOficinaImgMsg('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        directory: string;
        total: number;
        found: number;
        recovered: number;
        missing: number;
      }>('/api/oficina/images-folder/reindex', { method: 'POST' });
      setOficinaImgMsg(
        `Verificação concluída em ${res.directory}: ${res.total} registro(s) analisado(s) — ${res.found} ok, ${res.recovered} vínculo(s) recuperado(s), ${res.missing} ausente(s).`
      );
      await loadAuxData();
    } catch (err) {
      setOficinaImgError(err instanceof Error ? err.message : 'Erro ao verificar/reindexar imagens.');
    } finally {
      setOficinaImgReindexing(false);
    }
  };

  const handleCheckLatestRelease = async () => {
    setReleaseLoading(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        currentVersion: string;
        latestVersion: string | null;
        publishedAt?: string | null;
        exeName?: string | null;
        exeSize?: number;
        exeDownloadUrl: string | null;
        releasePageUrl: string;
        message?: string;
      }>('/api/system/latest-release');
      setReleaseInfo(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível consultar a última versão.');
    } finally {
      setReleaseLoading(false);
    }
  };

  const handleInspectBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ valid: boolean; totalEntries: number; manifest: Record<string, unknown> }>(
        '/api/backups/inspect',
        { method: 'POST', body: fd }
      );
      setInspectResult({ file, manifest: res.manifest, totalEntries: res.totalEntries });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup inválido.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRestoreConfirmed = async () => {
    if (!inspectResult) return;
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', inspectResult.file);
      await apiFetch('/api/backups/restore', { method: 'POST', body: fd });
      setInspectResult(null);
      setSaveFeedback('Backup restaurado com segurança! Snapshot anterior foi salvo automaticamente.');
      onRefreshAll();
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao restaurar backup.');
    }
  };

  const handleSaveRootPath = async () => {
    setErrorMsg('');
    try {
      await apiFetch('/api/system/paths', { method: 'PUT', body: JSON.stringify({ root: customRootPath }) });
      setSaveFeedback('Dados copiados para a nova pasta com sucesso. A pasta anterior foi preservada.');
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar diretório.');
    }
  };

  const handleSavePort = async () => {
    setErrorMsg('');
    try {
      await apiFetch('/api/system/port', { method: 'PUT', body: JSON.stringify({ port: selectedPort }) });
      setSaveFeedback(
        `Porta HTTP ${selectedPort} salva! Reinicie o servidor local (ou execute iniciar_servidor.bat ${selectedPort}) para aplicar.`
      );
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Porta inválida.');
    }
  };

  const handleSaveHttpsConfig = async () => {
    setErrorMsg('');
    setHttpsSaving(true);
    try {
      await apiFetch('/api/system/https-config', {
        method: 'PUT',
        body: JSON.stringify({ enabled: httpsEnabled, port: httpsPort }),
      });
      setSaveFeedback(
        `HTTPS local ${httpsEnabled ? `ativado na porta ${httpsPort}` : 'desativado'}. Reinicie o servidor se alterou a porta.`
      );
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar configuração HTTPS.');
    } finally {
      setHttpsSaving(false);
    }
  };

  const handleRegenerateCert = async () => {
    setErrorMsg('');
    setCertRegenerating(true);
    try {
      await apiFetch('/api/system/certificate/regenerate', { method: 'POST' });
      setSaveFeedback('Certificado HTTPS local regenerado com os IPs atuais da rede Wi-Fi.');
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao regenerar certificado.');
    } finally {
      setCertRegenerating(false);
    }
  };

  const handleStartRemoteTunnel = async () => {
    setErrorMsg('');
    setSaveFeedback('');
    setTunnelBusy(true);
    try {
      const res = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel/start', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setRemoteTunnel(res);
      setSaveFeedback(
        res.publicUrl
          ? `Acesso externo ativo! Abra o link ${res.publicUrl} de qualquer lugar.`
          : 'Túnel de acesso externo iniciado.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao ativar acesso externo.');
      try {
        const st = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel');
        setRemoteTunnel(st);
      } catch {
        // ignore
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopRemoteTunnel = async () => {
    setErrorMsg('');
    setSaveFeedback('');
    setTunnelBusy(true);
    try {
      const res = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel/stop', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setRemoteTunnel(res);
      setSaveFeedback('Acesso externo desligado. Apenas a rede local continua ativa.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao desligar túnel externo.');
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleToggleTunnelAutoStart = async (checked: boolean) => {
    setErrorMsg('');
    try {
      const res = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel/config', {
        method: 'PUT',
        body: JSON.stringify({ autoStart: checked }),
      });
      setRemoteTunnel(res);
      setSaveFeedback(
        checked
          ? 'O acesso externo será ligado automaticamente quando o servidor iniciar.'
          : 'Inicialização automática do acesso externo desativada.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar inicialização automática.');
    }
  };

  const handleSaveTunnelTokenConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setTunnelBusy(true);
    try {
      const payload: { tunnelToken?: string; customFixedUrl: string } = {
        customFixedUrl: tunnelFixedUrlInput.trim(),
      };
      if (tunnelTokenInput.trim()) {
        payload.tunnelToken = tunnelTokenInput.trim();
      } else if (!remoteTunnel?.hasToken) {
        payload.tunnelToken = '';
      }
      const res = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setRemoteTunnel(res);
      setSaveFeedback('Configuração de túnel fixo Cloudflare salva.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar token do Cloudflare Tunnel.');
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleClearTunnelTokenConfig = async () => {
    setErrorMsg('');
    setTunnelBusy(true);
    try {
      const res = await apiFetch<RemoteTunnelStatus>('/api/system/remote-tunnel/config', {
        method: 'PUT',
        body: JSON.stringify({
          tunnelToken: '',
          customFixedUrl: '',
        }),
      });
      setRemoteTunnel(res);
      setTunnelTokenInput('');
      setTunnelFixedUrlInput('');
      setSaveFeedback('Token fixo removido. O túnel voltou para o modo rápido.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao limpar token do Cloudflare Tunnel.');
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleCopyTunnelUrl = async () => {
    if (!remoteTunnel?.publicUrl) return;
    try {
      await navigator.clipboard.writeText(remoteTunnel.publicUrl);
      setTunnelCopied(true);
      setTimeout(() => setTunnelCopied(false), 2500);
    } catch {
      setSaveFeedback(`Copie este link: ${remoteTunnel.publicUrl}`);
    }
  };

  const handleApplySystemUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updateFile) {
      setErrorMsg('Selecione o instalador .exe (ex.: RefrimaXX_Gerenciador_Setup_v3.1.0.exe) ou pacote .zip.');
      return;
    }
    setErrorMsg('');
    setSaveFeedback('');
    setUpdateResultInfo(null);
    setUpdateVerificationFailed(false);
    setUpdatingSystem(true);
    try {
      const fd = new FormData();
      fd.append('file', updateFile);
      const res = await apiFetch<{
        ok: boolean;
        version: string;
        backupFilename: string;
        dataDirectoryPreserved: string;
        swapScript?: string;
        autoRestarting?: boolean;
        message: string;
      }>('/api/system/update', {
        method: 'POST',
        body: fd,
      });
      setUpdateResultInfo(res);
      setSaveFeedback(res.message);
      setUpdateFile(null);

      if (res.autoRestarting) {
        setReconnectingAfterUpdate(true);
        const startAt = Date.now();
        const verifyUpdate = async () => {
          if (Date.now() - startAt > 60000) {
            setReconnectingAfterUpdate(false);
            setUpdateVerificationFailed(true);
            setSaveFeedback('');
            return;
          }
          try {
            const status = await apiFetch<{ currentVersion: string }>('/api/system/updates');
            if (status.currentVersion?.trim() === res.version.trim()) {
              setUpdateVerificationFailed(false);
              window.location.reload();
              return;
            }
          } catch {
            // The server can be unavailable while the updater is replacing files.
          }
          setTimeout(verifyUpdate, 1500);
        };
        setTimeout(verifyUpdate, 3500);
      } else {
        await loadAuxData();
        onRefreshAll();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha na atualização do sistema.');
      await loadAuxData();
    } finally {
      setUpdatingSystem(false);
    }
  };

  const handleRollbackUpdate = async (id: number) => {
    setErrorMsg('');
    setRollingBackId(id);
    try {
      const res = await apiFetch<{ ok: boolean; restoredBackup: string }>(`/api/system/updates/${id}/rollback`, {
        method: 'POST',
      });
      setConfirmRollbackId(null);
      setSaveFeedback(`Versão revertida e backup "${res.restoredBackup}" restaurado com segurança.`);
      onRefreshAll();
      await loadAuxData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reverter atualização.');
    } finally {
      setRollingBackId(null);
    }
  };

  const isTecnico = user.role === 'TECNICO';

  if (isTecnico) {
    return (
      <div className="max-w-xl mx-auto space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-sm">
          <h3 className="font-display font-semibold text-base flex items-center gap-2">
            <Palette className="w-4 h-4 text-blue-600" />
            Cores do Painel do Técnico
          </h3>
          <p className="text-xs text-slate-500">
            Personalize apenas as cores e o modo claro/escuro da sua visualização neste dispositivo.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                const next: ThemeSettings = { ...themeForm, mode: 'light' };
                setThemeForm(next);
                onApplyLocalTheme?.(next);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-lg border ${
                themeForm.mode === 'light'
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            >
              Modo Claro
            </button>
            <button
              type="button"
              onClick={() => {
                const next: ThemeSettings = { ...themeForm, mode: 'dark' };
                setThemeForm(next);
                onApplyLocalTheme?.(next);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-lg border ${
                themeForm.mode === 'dark'
                  ? 'border-blue-600 bg-blue-950/60 text-blue-300'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            >
              Modo Escuro
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {[
              { k: 'primary', label: 'Cor Principal' },
              { k: 'secondary', label: 'Cor Secundária' },
              { k: 'buttonBg', label: 'Botões' },
              { k: 'background', label: 'Fundo da Tela' },
              { k: 'surface', label: 'Cartões' },
              { k: 'menuBg', label: 'Menu' },
            ].map((c) => (
              <label
                key={c.k}
                className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
              >
                <span>{c.label}</span>
                <input
                  type="color"
                  value={(themeForm as unknown as Record<string, string>)[c.k] || '#1E40AF'}
                  onChange={(e) => {
                    const next = { ...themeForm, [c.k]: e.target.value };
                    setThemeForm(next);
                    onApplyLocalTheme?.(next);
                  }}
                  className="w-7 h-7 rounded cursor-pointer"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onApplyLocalTheme?.(themeForm);
              setSaveFeedback('Cores aplicadas ao seu painel!');
              setTimeout(() => setSaveFeedback(''), 3000);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            <Save className="w-4 h-4" />
            Salvar Minhas Cores
          </button>
          {saveFeedback && (
            <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-medium">
              {saveFeedback}
            </div>
          )}
        </div>
      </div>
    );
  }

  const subTabs: Array<{
    id: 'empresa' | 'catalogos' | 'usuarios' | 'backups' | 'rede' | 'atualizacao';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }> = [
    { id: 'empresa', label: 'Empresa, Tema & Alertas', icon: Building2, visible: true },
    { id: 'catalogos', label: 'Status, Condições & Catálogos', icon: Palette, visible: true },
    { id: 'usuarios', label: 'Usuários & Permissões', icon: Shield, visible: true },
    { id: 'backups', label: 'Backup & Restauração', icon: Archive, visible: true },
    { id: 'rede', label: isAdmin ? 'Rede Wi-Fi, HTTPS & EXE' : 'Rede Wi-Fi & HTTPS', icon: Wifi, visible: true },
    { id: 'atualizacao', label: 'Atualização do Sistema', icon: RefreshCw, visible: canSystemUpdate },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex flex-wrap gap-1">
        {subTabs
          .filter((t) => t.visible)
          .map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                  subTab === t.id
                    ? 'text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                style={subTab === t.id ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
      </div>

      {saveFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{saveFeedback}</span>
          <button type="button" onClick={() => setSaveFeedback('')} className="text-emerald-600 hover:text-emerald-800">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="text-red-600 hover:text-red-800">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subTab === 'empresa' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form
              onSubmit={handleSaveCompany}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-sm"
            >
              <h3 className="font-display font-semibold text-base">Dados da Empresa (Cabeçalho de PDFs e Etiquetas)</h3>
              <div>
                <label className="block text-xs font-medium mb-1">Nome / Razão Social</label>
                <input
                  disabled={!canSettings}
                  value={companyForm.name}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">CNPJ</label>
                  <input
                    disabled={!canSettings}
                    value={companyForm.cnpj}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, cnpj: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Telefone</label>
                  <input
                    disabled={!canSettings}
                    value={companyForm.phone}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Endereço Completo</label>
                <input
                  disabled={!canSettings}
                  value={companyForm.address}
                  onChange={(e) => setCompanyForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Logotipo do Programa / Empresa</label>
                <div className="flex flex-wrap items-center gap-3">
                  {companyForm.logoDataUrl && (
                    <img
                      src={companyForm.logoDataUrl}
                      alt="Logo"
                      referrerPolicy="no-referrer"
                      style={{ backgroundColor: companyForm.loginBgColor || '#140F5E' }}
                      className="h-12 w-auto max-w-[180px] object-contain border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5"
                    />
                  )}
                  <div className="flex flex-col gap-1.5">
                    <input type="file" accept="image/*" disabled={!canSettings} onChange={handleLogoFile} className="text-xs" />
                    {canSettings && (
                      <div className="flex items-center gap-2">
                        {companyForm.logoDataUrl !== '/assets/refrimaxx-logo.png' && (
                          <button
                            type="button"
                            onClick={() => setCompanyForm((p) => ({ ...p, logoDataUrl: '/assets/refrimaxx-logo.png' }))}
                            className="text-[11px] font-medium text-[#140F5E] dark:text-[#F5D400] hover:underline"
                          >
                            Usar logo RefrimaXX padrão
                          </button>
                        )}
                        {companyForm.logoDataUrl && (
                          <button
                            type="button"
                            onClick={() => setCompanyForm((p) => ({ ...p, logoDataUrl: '' }))}
                            className="text-[11px] font-medium text-slate-500 hover:text-red-600"
                          >
                            Remover logo
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <label className="block text-xs font-medium">Cor de Fundo da Tela de Login</label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="color"
                    disabled={!canSettings}
                    value={companyForm.loginBgColor || '#140F5E'}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, loginBgColor: e.target.value }))}
                    className="h-9 w-12 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent p-0.5"
                    aria-label="Selecionar cor de fundo da tela de login"
                  />
                  <input
                    type="text"
                    disabled={!canSettings}
                    value={companyForm.loginBgColor || '#140F5E'}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, loginBgColor: e.target.value }))}
                    className="w-28 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    placeholder="#140F5E"
                  />
                  <div className="flex items-center gap-1.5">
                    {[
                      { label: 'Azul RefrimaXX', hex: '#140F5E' },
                      { label: 'Azul Noite', hex: '#0F172A' },
                      { label: 'Azul Royal', hex: '#1E3A8A' },
                      { label: 'Verde Escuro', hex: '#064E3B' },
                      { label: 'Grafite', hex: '#18181B' },
                      { label: 'Claro', hex: '#F1F5F9' },
                    ].map((preset) => (
                      <button
                        key={preset.hex}
                        type="button"
                        disabled={!canSettings}
                        title={preset.label}
                        onClick={() => setCompanyForm((p) => ({ ...p, loginBgColor: preset.hex }))}
                        style={{ backgroundColor: preset.hex }}
                        className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 cursor-pointer ${
                          (companyForm.loginBgColor || '#140F5E').toUpperCase() === preset.hex
                            ? 'ring-2 ring-offset-1 ring-amber-400 border-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      />
                    ))}
                  </div>
                  {canSettings && (companyForm.loginBgColor || '#140F5E').toUpperCase() !== '#140F5E' && (
                    <button
                      type="button"
                      onClick={() => setCompanyForm((p) => ({ ...p, loginBgColor: '#140F5E' }))}
                      className="text-[11px] font-medium text-[#140F5E] dark:text-[#F5D400] hover:underline"
                    >
                      Restaurar azul padrão
                    </button>
                  )}
                </div>
                <div
                  className="rounded-xl p-4 flex items-center justify-center border border-slate-200 dark:border-slate-700 transition-colors"
                  style={{ backgroundColor: companyForm.loginBgColor || '#140F5E' }}
                >
                  {companyForm.logoDataUrl ? (
                    <img
                      src={companyForm.logoDataUrl}
                      alt="Prévia do login"
                      referrerPolicy="no-referrer"
                      className="h-12 w-auto max-w-[200px] object-contain"
                    />
                  ) : (
                    <span className="font-display font-bold text-sm text-white">
                      {companyForm.name || 'REFRIMAXX GERENCIADOR'}
                    </span>
                  )}
                </div>
              </div>
              {canSettings && (
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Save className="w-4 h-4" />
                  Salvar Dados da Empresa
                </button>
              )}
            </form>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-sm">
              <div>
                <h3 className="font-display font-semibold text-base">Meu Tema Visual & Paleta de Cores</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Personaliza o modo claro/escuro e as cores apenas para o seu usuário ({user.full_name}), sem afetar outros dispositivos.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next: ThemeSettings = { ...themeForm, mode: 'light' };
                    setThemeForm(next);
                    onApplyLocalTheme?.(next);
                  }}
                  className={`px-4 py-2 text-xs font-medium rounded-lg border ${
                    themeForm.mode === 'light'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Modo Claro
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: ThemeSettings = { ...themeForm, mode: 'dark' };
                    setThemeForm(next);
                    onApplyLocalTheme?.(next);
                  }}
                  className={`px-4 py-2 text-xs font-medium rounded-lg border ${
                    themeForm.mode === 'dark'
                      ? 'border-blue-600 bg-blue-950/60 text-blue-300'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Modo Escuro
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                {[
                  { k: 'primary', label: 'Cor Principal' },
                  { k: 'secondary', label: 'Cor Secundária' },
                  { k: 'buttonBg', label: 'Botões Principais' },
                  { k: 'background', label: 'Fundo da Tela' },
                  { k: 'surface', label: 'Cartões / Painéis' },
                  { k: 'menuBg', label: 'Fundo do Menu' },
                ].map((c) => (
                  <label
                    key={c.k}
                    className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                  >
                    <span>{c.label}</span>
                    <input
                      type="color"
                      value={(themeForm as unknown as Record<string, string>)[c.k] || '#1E40AF'}
                      onChange={(e) => {
                        const next = { ...themeForm, [c.k]: e.target.value };
                        setThemeForm(next);
                      }}
                      className="w-7 h-7 rounded cursor-pointer"
                    />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onApplyLocalTheme?.(themeForm);
                    setSaveFeedback('Tema e cores salvos apenas para o seu usuário!');
                    setTimeout(() => setSaveFeedback(''), 3500);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Save className="w-4 h-4" />
                  Salvar Meu Tema e Cores
                </button>
                {canSettings && (
                  <button
                    type="button"
                    onClick={handleSaveTheme}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Define estas cores como padrão inicial para usuários sem personalização própria"
                  >
                    Definir Padrão Global
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="font-display font-semibold text-base flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600" />
              Limites dos Alertas Operacionais
            </h3>
            <p className="text-slate-500">
              Define quando o sino de Alertas no topo sinaliza OS atrasadas, equipamentos há muitos dias em manutenção e peças com estoque baixo.
            </p>
            <div className="flex flex-wrap items-end gap-4">
              <label className="space-y-1">
                <span className="block font-medium">Dias em manutenção / OS aberta sem conclusão:</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!canSettings}
                  value={alertsConfig.maintenanceAlertDays}
                  onChange={(e) =>
                    setAlertsConfig((p) => ({ ...p, maintenanceAlertDays: Number(e.target.value) || 7 }))
                  }
                  className="w-32 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium">Quantidade mínima padrão para peças em estoque baixo:</span>
                <input
                  type="number"
                  min={0}
                  max={999}
                  disabled={!canSettings}
                  value={alertsConfig.lowPartThreshold}
                  onChange={(e) =>
                    setAlertsConfig((p) => ({ ...p, lowPartThreshold: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-32 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </label>
              {canSettings && (
                <button
                  type="button"
                  onClick={handleSaveAlertsConfig}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white rounded-lg"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Save className="w-4 h-4" />
                  Salvar Regras de Alertas
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'catalogos' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            {CATALOG_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setCatType(t.id);
                  setEditingCatalogId(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                  catType === t.id
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {canSettings && (
            <form onSubmit={handleAddCatalog} className="flex flex-wrap gap-2">
              <input
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder={`Novo item para ${CATALOG_TABS.find((t) => t.id === catType)?.label || catType}...`}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <input
                type="color"
                value={catColor}
                onChange={(e) => setCatColor(e.target.value)}
                className="w-10 h-10 rounded border border-slate-300 cursor-pointer"
                title="Cor do indicador"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <Plus className="w-4 h-4" />
                Adicionar
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {catalogs
              .filter((c) => c.catalog_type === catType)
              .map((c) => {
                const isEditing = editingCatalogId === c.id;
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <input
                          type="color"
                          value={editingCatalogColor}
                          onChange={(e) => setEditingCatalogColor(e.target.value)}
                          className="w-6 h-6 rounded border border-slate-300 shrink-0 cursor-pointer"
                        />
                        <input
                          value={editingCatalogName}
                          onChange={(e) => setEditingCatalogName(e.target.value)}
                          className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveCatalogEdit(c.id)}
                          className="p-1 rounded bg-emerald-600 text-white"
                          title="Salvar alteração"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatalogId(null)}
                          className="p-1 rounded border border-slate-300 dark:border-slate-700"
                          title="Cancelar"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 truncate">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                          <span className="font-medium truncate">{c.name}</span>
                        </div>
                        {canSettings && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditCatalog(c)}
                              className="text-slate-400 hover:text-blue-600 p-1"
                              title="Editar nome/cor"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCatalog(c.id)}
                              className="text-slate-400 hover:text-red-600 p-1"
                              title="Desativar item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {subTab === 'usuarios' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          {!canResetPasswords ? (
            <div className="text-sm text-slate-500">
              Apenas Administradores e Supervisores têm acesso ao gerenciamento de usuários e senhas.
            </div>
          ) : (
            <>
              {canUsers ? (
                <form
                  onSubmit={handleCreateUser}
                  className="space-y-3 text-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/70 dark:bg-slate-800/30"
                >
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">
                    Cadastrar Novo Usuário
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    <input
                      required
                      value={newUser.username}
                      onChange={(e) => setNewUser((p) => ({ ...p, username: e.target.value }))}
                      placeholder="Usuário (login)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <input
                      required
                      value={newUser.full_name}
                      onChange={(e) => setNewUser((p) => ({ ...p, full_name: e.target.value }))}
                      placeholder="Nome completo"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <input
                      required
                      minLength={6}
                      type="password"
                      value={newUser.password}
                      onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))}
                      placeholder="Senha (mín. 6)"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <select
                      value={newUser.role}
                      onChange={(e) => handleNewUserRoleChange(e.target.value as UserRole)}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="OPERADOR">OPERADOR</option>
                      <option value="TECNICO">TÉCNICO (Oficina / Celular)</option>
                      <option value="SUPERVISOR">SUPERVISOR</option>
                      <option value="CONSULTA">CONSULTA</option>
                      <option value="AUDITOR">AUDITOR (somente Auditoria Campo)</option>
                      {isAdmin && <option value="ADMINISTRADOR">ADMINISTRADOR</option>}
                    </select>
                    <button
                      type="submit"
                      className="px-3 py-2 font-medium text-white rounded-lg"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      Criar Usuário
                    </button>
                  </div>

                  {/* Seleção individual de autorizações na criação */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2.5">
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
                      O perfil define apenas o ponto de partida. Você pode ligar ou desligar qualquer autorização livremente para qualquer usuário.
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setNewPermsExpanded((v) => !v)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] font-semibold text-blue-700 dark:text-blue-300 hover:underline"
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                        Autorizações individuais ({newUserPermissions.length} de {PERMISSION_META.length} ligadas) — {newPermsExpanded ? 'Recolher' : 'Configurar'}
                      </button>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setNewPermsCustomized(false);
                            setNewUserPermissions([
                              ...(roleDefaultsMap[newUser.role] || DEFAULT_ROLE_PERMISSIONS[newUser.role]),
                            ]);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100"
                        >
                          Padrão ({newUser.role})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewPermsCustomized(true);
                            setNewUserPermissions(PERMISSION_META.map((p) => p.key));
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100"
                        >
                          Ligar todas
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewPermsCustomized(true);
                            setNewUserPermissions([]);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100"
                        >
                          Desligar todas
                        </button>
                      </div>
                    </div>

                    {newPermsExpanded && (
                      <PermissionSwitchMatrix
                        selected={newUserPermissions}
                        onToggle={toggleNewUserPerm}
                        onSetGroup={setNewUserGroupPerms}
                        search={newPermSearch}
                        onSearchChange={setNewPermSearch}
                        maxHeightClass="max-h-96"
                      />
                    )}
                  </div>
                </form>
              ) : (
                <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
                  Perfil <strong>{user.role}</strong>: você pode redefinir a senha dos usuários da operação (Operadores, Consulta e Supervisores). Contas de Administradores são alteradas apenas por Administradores.
                </div>
              )}

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {users.map((u) => {
                  const canEditThisPassword =
                    user.role === 'ADMINISTRADOR' || (canResetPasswords && u.role !== 'ADMINISTRADOR');
                  const canEditThisUserPerms =
                    canUsers && (user.role === 'ADMINISTRADOR' || u.role !== 'ADMINISTRADOR');
                  return (
                    <div key={u.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-sm">{u.full_name}</span>{' '}
                        <span className="font-mono text-slate-500">(@{u.username})</span>
                        <div className="text-slate-500 mt-0.5">
                          Perfil: <strong>{u.role}</strong> · {u.permissions.length} permissões ativas
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditThisUserPerms && (
                          <button
                            type="button"
                            onClick={() => openEditUserModal(u)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-medium"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Editar / Autorizações
                          </button>
                        )}
                        {canEditThisPassword && (
                          <button
                            type="button"
                            onClick={() => openPasswordModal(u)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 font-medium"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            Alterar Senha
                          </button>
                        )}
                        {canUsers && (
                          <button
                            type="button"
                            disabled={u.id === user.id}
                            onClick={() => handleToggleUser(u)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border font-medium disabled:opacity-50 ${
                              u.is_active
                                ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300'
                                : 'border-red-300 text-red-700 dark:text-red-300'
                            }`}
                          >
                            {u.is_active ? <UserCheck className="w-3.5 h-3.5" /> : <UserX className="w-3.5 h-3.5" />}
                            {u.is_active ? 'Ativo (Clique p/ Bloquear)' : 'Bloqueado (Reativar)'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {subTab === 'backups' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-base">Backup Único Completo e Restauração (.zip)</h3>
              <p className="text-xs text-slate-500">
                Centralizado em um só pacote <code>.zip</code>: banco SQLite completo, <strong>Estoque</strong>, <strong>Oficina + todas as fotos e anexos</strong> (inclusive de pasta personalizada), <strong>Rotas &amp; Logística</strong>, <strong>Mural</strong> e <strong>Auditoria de Campo</strong>. Antes de restaurar, o sistema valida a integridade do banco e cria um snapshot de segurança automático.
              </p>
            </div>
            {canBackups && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCreateBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Archive className="w-4 h-4" />
                  Gerar Backup Agora
                </button>
                <label className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Upload className="w-4 h-4" />
                  Restaurar de Arquivo .zip
                  <input type="file" accept=".zip" onChange={handleInspectBackup} className="hidden" />
                </label>
              </div>
            )}
          </div>

          {canBackups && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2">
              <label className="block text-xs font-medium" htmlFor="backup-directory">
                Pasta dos backups no computador servidor
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="backup-directory"
                  type="text"
                  value={backupDirectory}
                  onChange={(e) => setBackupDirectory(e.target.value)}
                  placeholder="Ex.: D:\\Backups da Oficina"
                  className="min-w-[18rem] flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  disabled={backupLocationSaving}
                />
                <button
                  type="button"
                  disabled={backupLocationSaving || !backupDirectory.trim()}
                  onClick={async () => {
                    setBackupLocationSaving(true);
                    setBackupLocationError('');
                    try {
                      const saved = await apiFetch<{ directory: string }>('/api/backups/location', {
                        method: 'PUT',
                        body: JSON.stringify({ directory: backupDirectory }),
                      });
                      setBackupDirectory(saved.directory);
                      setSaveFeedback('Pasta de backup salva e validada.');
                    } catch (err) {
                      setBackupLocationError(err instanceof Error ? err.message : 'Não foi possível salvar a pasta.');
                    } finally {
                      setBackupLocationSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900 text-xs font-medium disabled:opacity-50"
                >
                  <FolderCog className="w-4 h-4" />
                  {backupLocationSaving ? 'Validando...' : 'Salvar pasta'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Informe um caminho acessível pelo servidor. O instalador oferece seleção de pasta; o navegador não consegue navegar pelas pastas do computador servidor. Backups antigos não são movidos e continuam disponíveis.
              </p>
              {backupLocationError && <p className="text-xs text-red-600 dark:text-red-400">{backupLocationError}</p>}
            </div>
          )}

          {(canBackups || canSettings) && (
            <div className="p-4 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-blue-600" />
                    Pasta de Imagens da Oficina (Troca Segura sem Perder Fotos)
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Escolha onde ficam salvas as fotos das Ordens de Serviço da Oficina. O backup único inclui automaticamente a pasta configurada aqui.
                  </p>
                </div>
                {oficinaImgInfo && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 font-semibold text-blue-800 dark:text-blue-200">
                      {oficinaImgInfo.isDefault ? 'Pasta Padrão' : 'Pasta Personalizada'}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300 font-mono">
                      {oficinaImgInfo.fileCount} arquivo(s) · {(oficinaImgInfo.totalBytes / 1024 / 1024).toFixed(2)} MB
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  id="oficina-images-directory"
                  type="text"
                  value={oficinaImgDraft}
                  onChange={(e) => setOficinaImgDraft(e.target.value)}
                  placeholder="Ex.: D:\Fotos_Oficina_RefrimaXX"
                  className="min-w-[18rem] flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                  disabled={oficinaImgSaving}
                />
                {oficinaImgInfo && !oficinaImgInfo.isDefault && (
                  <button
                    type="button"
                    disabled={oficinaImgSaving}
                    onClick={() => setOficinaImgDraft(oficinaImgInfo.defaultDirectory)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    Voltar p/ Padrão
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                <label
                  className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${
                    oficinaImgMode === 'migrate'
                      ? 'border-blue-500 bg-white dark:bg-slate-900'
                      : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="oficina-img-mode"
                    checked={oficinaImgMode === 'migrate'}
                    onChange={() => setOficinaImgMode('migrate')}
                    className="mt-0.5 accent-blue-600"
                  />
                  <span>
                    <span className="block font-semibold text-slate-800 dark:text-slate-100">
                      Migrar fotos atuais para a nova pasta
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Copia todas as fotos com verificação de integridade. A pasta antiga nunca é apagada.
                    </span>
                  </span>
                </label>

                <label
                  className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${
                    oficinaImgMode === 'use_existing'
                      ? 'border-blue-500 bg-white dark:bg-slate-900'
                      : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="oficina-img-mode"
                    checked={oficinaImgMode === 'use_existing'}
                    onChange={() => setOficinaImgMode('use_existing')}
                    className="mt-0.5 accent-blue-600"
                  />
                  <span>
                    <span className="block font-semibold text-slate-800 dark:text-slate-100">
                      Usar pasta já existente
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Apenas aponta o sistema para uma pasta no PC onde suas fotos da Oficina já estão salvas.
                    </span>
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={oficinaImgSaving || !oficinaImgDraft.trim()}
                  onClick={handleSaveOficinaImagesFolder}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-white text-xs font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <FolderCog className="w-4 h-4" />
                  {oficinaImgSaving
                    ? oficinaImgMode === 'migrate'
                      ? 'Copiando e verificando fotos...'
                      : 'Aplicando pasta...'
                    : 'Aplicar Pasta de Imagens'}
                </button>
                <button
                  type="button"
                  disabled={oficinaImgReindexing}
                  onClick={handleReindexOficinaImages}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${oficinaImgReindexing ? 'animate-spin' : ''}`} />
                  {oficinaImgReindexing ? 'Verificando fotos...' : 'Verificar / Reindexar Fotos'}
                </button>
              </div>

              {oficinaImgMsg && (
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
                  {oficinaImgMsg}
                </div>
              )}
              {oficinaImgError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {oficinaImgError}
                </div>
              )}
            </div>
          )}

          {canSettings && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={backupCfg.autoDailyEnabled}
                  onChange={(e) => setBackupCfg((p) => ({ ...p, autoDailyEnabled: e.target.checked }))}
                />
                Backup Automático Diário
              </label>
              <label className="inline-flex items-center gap-1.5">
                Horário:
                <input
                  type="time"
                  value={backupCfg.autoHour}
                  onChange={(e) => setBackupCfg((p) => ({ ...p, autoHour: e.target.value }))}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                Manter últimos:
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={backupCfg.retentionCount}
                  onChange={(e) => setBackupCfg((p) => ({ ...p, retentionCount: Number(e.target.value) }))}
                  className="w-16 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </label>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/settings/backup_config', { method: 'PUT', body: JSON.stringify(backupCfg) });
                  setSaveFeedback('Regra de backup automático salva.');
                }}
                className="px-3 py-1.5 rounded bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900 font-medium"
              >
                Salvar Regra
              </button>
            </div>
          )}

          {inspectResult && (
            <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 space-y-2 text-xs">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                Pacote validado: {inspectResult.file.name} ({inspectResult.totalEntries} arquivos)
              </div>
              <div>
                Equipamentos ativos: {String(inspectResult.manifest.activeEquipments ?? 'N/D')}
                {inspectResult.manifest.oficinaAttachments !== undefined && (
                  <> · Anexos Oficina: {String(inspectResult.manifest.oficinaAttachments)}</>
                )}
                {inspectResult.manifest.logisticsRoutes !== undefined && (
                  <>
                    {' '}· Rotas: {String(inspectResult.manifest.logisticsRoutes)}
                    {' '}· PDVs: {String(inspectResult.manifest.logisticsPdvs ?? 0)}
                    {inspectResult.manifest.logisticsDailyNotes !== undefined && (
                      <> · Notas do Dia: {String(inspectResult.manifest.logisticsDailyNotes)}</>
                    )}
                  </>
                )}
                {inspectResult.manifest.auditRecords !== undefined && (
                  <> · Auditorias Campo: {String(inspectResult.manifest.auditRecords)}</>
                )}
                {' '}· Criado em: {String(inspectResult.manifest.createdAt ?? '')}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleRestoreConfirmed}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-amber-600 text-white font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Confirmar Restauração Completa
                </button>
                <button
                  type="button"
                  onClick={() => setInspectResult(null)}
                  className="px-3 py-1.5 rounded border border-slate-300"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
            {backups.map((b) => (
              <div key={b.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold">{b.filename}</span> ·{' '}
                  <span className="text-slate-500">
                    {(b.size_bytes / 1024 / 1024).toFixed(2)} MB · {b.backup_type} · {b.created_by}
                  </span>
                </div>
                {canBackups && (
                  <a
                    href={buildAuthenticatedFileUrl(`/api/backups/${encodeURIComponent(b.filename)}/download`)}
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Baixar .zip
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'rede' && (
        <div className="space-y-4">
          {/* Acesso Externo pela Internet */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <Globe className="w-5 h-5 text-blue-600" />
                  Acesso Externo pela Internet (Fora da Rede Local)
                </h3>
                <p className="text-slate-500 mt-0.5">
                  Acesse o sistema pelo 4G/5G ou de qualquer outro local sem precisar abrir portas no roteador. Já funciona com <strong>HTTPS + câmera do celular</strong>.
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  remoteTunnel?.running
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {remoteTunnel?.running ? 'Online na Internet' : 'Desligado'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!remoteTunnel?.running ? (
                <button
                  type="button"
                  disabled={!canSettings || tunnelBusy}
                  onClick={handleStartRemoteTunnel}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  {tunnelBusy ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  {tunnelBusy
                    ? 'Conectando túnel externo...'
                    : 'Ativar Acesso Externo'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSettings || tunnelBusy}
                  onClick={handleStopRemoteTunnel}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
                >
                  <Square className="w-4 h-4" />
                  Desligar Túnel
                </button>
              )}

              {canSettings && (
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(remoteTunnel?.autoStart)}
                    onChange={(e) => handleToggleTunnelAutoStart(e.target.checked)}
                  />
                  Iniciar acesso externo automaticamente ao ligar o servidor
                </label>
              )}
            </div>

            {!remoteTunnel?.installed && !remoteTunnel?.running && (
              <div className="text-[11px] text-slate-500">
                Na primeira ativação, o sistema baixa automaticamente o conector oficial da Cloudflare (<code>cloudflared</code>) para a pasta segura de ferramentas.
              </div>
            )}

            {remoteTunnel?.lastError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200">
                <strong>Aviso do túnel:</strong> {remoteTunnel.lastError}
              </div>
            )}

            {remoteTunnel?.running && remoteTunnel?.publicUrl && (
              <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900 flex flex-col sm:flex-row items-center gap-4">
                {remoteTunnel.qrDataUrl && (
                  <img
                    src={remoteTunnel.qrDataUrl}
                    alt="QR Code Acesso Externo Internet"
                    className="w-36 h-36 border border-emerald-200 rounded-lg bg-white p-1 shrink-0"
                  />
                )}
                <div className="space-y-2 flex-1 min-w-0 w-full">
                  <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                    Link público ativo (abra no celular ou PC fora da empresa):
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={remoteTunnel.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-mono font-semibold text-blue-700 dark:text-blue-300 underline break-all"
                    >
                      {remoteTunnel.publicUrl}
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleCopyTunnelUrl}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 font-medium hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                    >
                      {tunnelCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {tunnelCopied ? 'Link Copiado!' : 'Copiar Link'}
                    </button>
                  </div>
                  {remoteTunnel.mode === 'quick' && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      No modo rápido, o endereço muda quando o servidor é desligado/reiniciado. Se quiser um endereço fixo que nunca muda, veja a opção abaixo.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setTunnelFixedConfigOpen((prev) => !prev)}
                className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                {tunnelFixedConfigOpen
                  ? '▾ Ocultar opções para endereço fixo'
                  : '▸ Opções para Endereço Fixo (Tailscale ou Cloudflare Token)'}
              </button>

              {tunnelFixedConfigOpen && (
                <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      Alternativa 1: Tailscale (Endereço Fixo Sempre Igual)
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      Ideal se você não quer que o link mude nunca e quer privacidade total só nos seus aparelhos:
                    </p>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <li>Instale o app <strong>Tailscale</strong> no PC servidor e no seu celular/notebook.</li>
                      <li>Entre com a mesma conta Google ou Microsoft nos dois aparelhos.</li>
                      <li>
                        Pronto: acesse de qualquer 4G/Wi-Fi externo usando o IP fixo do servidor no Tailscale (ex.: <code>http://100.x.x.x:{networkInfo?.port || 3000}</code>).
                      </li>
                    </ol>
                  </div>

                  {canSettings && (
                    <form
                      onSubmit={handleSaveTunnelTokenConfig}
                      className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        Alternativa 2: Cloudflare Tunnel Fixo (Opcional — Token)
                      </div>
                      <input
                        type="password"
                        value={tunnelTokenInput}
                        onChange={(e) => setTunnelTokenInput(e.target.value)}
                        placeholder={
                          remoteTunnel?.hasToken
                            ? 'Token já configurado (cole outro apenas se quiser trocar)'
                            : 'Cole o Token do Cloudflare Zero Trust (opcional)'
                        }
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                      <input
                        type="url"
                        value={tunnelFixedUrlInput}
                        onChange={(e) => setTunnelFixedUrlInput(e.target.value)}
                        placeholder="URL fixa configurada (ex.: https://estoque.seudominio.com)"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={tunnelBusy}
                          className="px-3 py-1.5 rounded-lg font-medium text-white disabled:opacity-50"
                          style={{ backgroundColor: 'var(--tec-button-bg)' }}
                        >
                          Salvar Túnel Fixo
                        </button>
                        {remoteTunnel?.hasToken && (
                          <button
                            type="button"
                            disabled={tunnelBusy}
                            onClick={handleClearTunnelTokenConfig}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            Voltar ao Modo Rápido
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <Wifi className="w-5 h-5 text-blue-600" />
                Acesso pelo Celular na Rede Wi-Fi Local (HTTP)
              </h3>
              <p className="text-xs text-slate-500">
                Para consultas rápidas pelo celular no mesmo Wi-Fi sem precisar instalar nada. Para usar a{' '}
                <strong>câmera no celular</strong> (Código de Barras, QR Code e OCR), utilize o endereço{' '}
                <strong>HTTPS Local</strong> ao lado.
              </p>
              {networkInfo && (
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={networkInfo.qrDataUrl}
                    alt="QR Code Acesso Wi-Fi"
                    className="w-36 h-36 border border-slate-200 rounded-lg bg-white p-1"
                  />
                  <div className="space-y-2 text-xs flex-1 min-w-0">
                    <div className="font-semibold">
                      Porta HTTP ativa: <span className="font-mono">{networkInfo.port}</span> · Configurada:{' '}
                      <span className="font-mono">{networkInfo.configuredPort || networkInfo.port}</span>
                    </div>
                    {networkInfo.lanIps.length === 0 ? (
                      <div className="font-mono text-slate-600 break-all">{networkInfo.primaryUrl}</div>
                    ) : (
                      networkInfo.lanIps.map((ip) => (
                        <div key={ip.ip} className="p-2 rounded border border-slate-200 dark:border-slate-800 font-mono space-y-0.5 break-all">
                          <div>
                            {ip.url} <span className="text-slate-400">({ip.interface})</span>
                          </div>
                          {ip.configuredUrl && ip.configuredUrl !== ip.url && (
                            <div className="text-[11px] text-blue-600 dark:text-blue-400">
                              Próxima inicialização: {ip.configuredUrl}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                <div className="font-semibold">Opções de Porta HTTP do Servidor Local:</div>
                <div className="flex flex-wrap gap-1.5">
                  {(networkInfo?.availablePorts || [3000, 5000, 8000, 8080, 8888]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={!canSettings}
                      onClick={() => setSelectedPort(p)}
                      className={`px-3 py-1.5 rounded-lg font-mono border transition-colors ${
                        selectedPort === p
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                          : 'border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      :{p}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    disabled={!canSettings}
                    value={selectedPort}
                    onChange={(e) => setSelectedPort(Number(e.target.value))}
                    placeholder="Outra porta (1024-65535)"
                    className="w-44 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                  {canSettings && (
                    <button
                      type="button"
                      onClick={handleSavePort}
                      className="px-3.5 py-2 rounded-lg font-medium text-white"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      Salvar Porta HTTP
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* HTTPS Local (Câmera no Celular) */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <Lock className="w-5 h-5 text-emerald-600" />
                  HTTPS Local (Câmera no Celular via Wi-Fi)
                </h3>
                {networkInfo && (
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      networkInfo.httpsActive
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    }`}
                  >
                    {networkInfo.httpsActive ? `Ativo :${networkInfo.httpsPort || 3443}` : 'Configurado (Offline neste preview)'}
                  </span>
                )}
              </div>

              <p className="text-slate-500">
                Navegadores móveis (Chrome Android / Safari iOS) exigem <strong>HTTPS</strong> para liberar a câmera na rede local. Acesse pelo QR Code HTTPS abaixo:
              </p>

              {networkInfo?.httpsQrDataUrl && (
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={networkInfo.httpsQrDataUrl}
                    alt="QR Code HTTPS Câmera Celular"
                    className="w-36 h-36 border border-emerald-200 rounded-lg bg-white p-1"
                  />
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300 break-all">
                      {networkInfo.httpsPrimaryUrl}
                    </div>
                    {networkInfo.certificate?.fingerprint && (
                      <div className="text-[11px] text-slate-500 break-all">
                        Fingerprint SHA-256: <span className="font-mono">{networkInfo.certificate.fingerprint}</span>
                      </div>
                    )}
                    {networkInfo.certificate?.expiresAt && (
                      <div className="text-[11px] text-slate-500">
                        Validade: {new Date(networkInfo.certificate.expiresAt).toLocaleDateString('pt-BR')}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <a
                        href="/api/system/certificate"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-medium hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar Certificado (.crt)
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={certRegenerating}
                          onClick={handleRegenerateCert}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${certRegenerating ? 'animate-spin' : ''}`} />
                          Regenerar Certificado
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {isAdmin && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={httpsEnabled}
                      onChange={(e) => setHttpsEnabled(e.target.checked)}
                    />
                    Habilitar HTTPS Local
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    Porta HTTPS:
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={httpsPort}
                      onChange={(e) => setHttpsPort(Number(e.target.value) || 3443)}
                      className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={httpsSaving}
                    onClick={handleSaveHttpsConfig}
                    className="px-3 py-1.5 rounded-lg font-medium text-white disabled:opacity-50"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    {httpsSaving ? 'Salvando...' : 'Salvar HTTPS'}
                  </button>
                </div>
              )}

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                <div className="font-semibold">Como confiar no certificado no celular (1x por aparelho):</div>
                <div>• <strong>Android (Chrome):</strong> Baixe o <code>.crt</code>, abra Configurações → Segurança → Instalar certificado → Certificado CA, ou toque em “Avançado → Ir para site” ao abrir o endereço HTTPS.</div>
                <div>• <strong>iPhone / iPad (Safari):</strong> Baixe o <code>.crt</code>, instale em Ajustes → Perfil Baixado e habilite confiança em Ajustes → Geral → Sobre → Ajustes de Confiança de Certificado.</div>
              </div>
            </div>
          </div>

          {isAdmin && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <FolderCog className="w-5 h-5 text-blue-600" />
                Separação de Dados (`TEC_Dados`) & Kit Windows / GitHub EXE
              </h3>
              <div className="space-y-2">
                <label className="block font-medium">
                  Pasta fixa de dados fora dos arquivos do programa (padrão no Windows: <code>C:\TEC_Dados</code>):
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={customRootPath}
                    onChange={(e) => setCustomRootPath(e.target.value)}
                    className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleSaveRootPath}
                    className="px-3 py-2 rounded-lg font-medium text-white"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    Salvar Caminho
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Banco de dados, anexos, fotografias, notas fiscais, inventários e OS da Oficina ficam nesta pasta isolada — atualizações do programa nunca encostam nesses arquivos.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-semibold">Pacote Python FastAPI + Inno Setup (`Setup.exe`) + GitHub Actions</div>
                <p className="text-slate-500">
                  Baixe os códigos completos do sistema, workflow `.github/workflows/build-exe.yml`, script Inno Setup (`tec_setup.iss`), scripts `.bat` do Windows e manuais atualizados.
                </p>
                <a
                  href={buildAuthenticatedFileUrl('/api/system/download-windows-kit')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-medium text-white"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Download className="w-4 h-4" />
                  Baixar Kit Windows + GitHub EXE (.zip)
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'atualizacao' && canSystemUpdate && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <RefreshCw className="w-5 h-5 text-blue-600" />
                  Atualização Segura do Sistema (Sem Perda de Dados)
                </h3>
                <p className="text-slate-500 mt-0.5">
                  Baixe e execute o instalador direto <code>.exe</code> (sem ZIP ou RAR) ou envie o <code>.exe</code> abaixo. Todos os seus dados em <code>C:\TEC_Dados</code> são preservados integralmente.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 font-mono font-semibold text-blue-700 dark:text-blue-300">
                  Versão atual: v{currentVersion}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Proteção Absoluta de Dados Ativa
              </div>
              <div>
                Pasta de dados isolada: <code className="font-mono font-semibold">{dataDirectory}</code>
              </div>
              <div className="text-[11px]">
                O instalador <code>.exe</code> atualiza sobre a versão atual preservando automaticamente a pasta <code>C:\TEC_Dados</code> (banco de dados, fotos da Oficina, rotas, mural e auditorias). Antes de aplicar atualizações por este painel, um backup único completo é gerado automaticamente.
              </div>
            </div>

            {/* Download Direto do Instalador .EXE */}
            <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">
                    Baixar Instalador Direto (.exe) — Sem ZIP ou RAR
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Consulte a versão mais recente publicada e baixe o instalador <code>.exe</code> pronto para executar no Windows.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={releaseLoading}
                  onClick={handleCheckLatestRelease}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-white font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <RefreshCw className={`w-4 h-4 ${releaseLoading ? 'animate-spin' : ''}`} />
                  {releaseLoading ? 'Consultando...' : 'Verificar Última Versão (.exe)'}
                </button>
              </div>

              {releaseInfo && (
                <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {releaseInfo.latestVersion
                          ? `Última versão disponível: v${releaseInfo.latestVersion}`
                          : 'Consulta de versões'}
                        {releaseInfo.latestVersion && releaseInfo.latestVersion === currentVersion && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px]">
                            Você já está atualizado
                          </span>
                        )}
                      </div>
                      {releaseInfo.exeName && (
                        <div className="text-[11px] text-slate-500 font-mono">
                          Arquivo: {releaseInfo.exeName}
                          {releaseInfo.exeSize ? ` (${(releaseInfo.exeSize / 1024 / 1024).toFixed(1)} MB)` : ''}
                        </div>
                      )}
                      {releaseInfo.message && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300">{releaseInfo.message}</div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {releaseInfo.exeDownloadUrl && (
                        <a
                          href={releaseInfo.exeDownloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          <Download className="w-4 h-4" />
                          Baixar Instalador .exe
                        </a>
                      )}
                      <a
                        href={releaseInfo.releasePageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Abrir Releases
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleApplySystemUpdate} className="space-y-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30">
              <div className="font-semibold text-sm">Ou enviar instalador local (.exe) por este painel</div>
              <p className="text-[11px] text-slate-500">
                Envie o instalador <code>RefrimaXX_Gerenciador_Setup_v3.1.0.exe</code> (ou <code>ControleEstoqueTEC.exe</code> / pacote <code>.zip</code>). Não envie “Source code (zip)”.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".exe,.zip"
                  onChange={(e) => setUpdateFile(e.target.files?.[0] || null)}
                  className="text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 dark:file:border-slate-700 file:bg-white dark:file:bg-slate-800 file:text-xs file:font-medium"
                />
                <button
                  type="submit"
                  disabled={!updateFile || updatingSystem}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Upload className="w-4 h-4" />
                  {updatingSystem ? 'Validando, gerando backup e preparando...' : 'Atualizar Sistema'}
                </button>
              </div>
              {updateFile && (
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Arquivo selecionado: <span className="font-mono font-semibold">{updateFile.name}</span> (
                  {(updateFile.size / 1024 / 1024).toFixed(2)} MB)
                </div>
              )}
            </form>

            {updateResultInfo && (
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-blue-900 dark:text-blue-200">
                    {reconnectingAfterUpdate
                      ? `Aplicando atualização v${updateResultInfo.version} e reiniciando o sistema automaticamente...`
                      : updateVerificationFailed
                        ? `Não foi possível confirmar a atualização v${updateResultInfo.version}`
                        : `Atualização aplicada para v${updateResultInfo.version}`}
                  </div>
                  {!updateVerificationFailed && (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${reconnectingAfterUpdate ? 'animate-spin' : ''}`} />
                      {reconnectingAfterUpdate ? 'Aguardando reinício...' : 'Recarregar Sistema'}
                    </button>
                  )}
                </div>
                {updateVerificationFailed && (
                  <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
                    O servidor não confirmou a versão nova. A versão atual informada é v{currentVersion}. Seus dados foram preservados. Baixe o pacote Windows em Releases (não o ZIP de código-fonte do GitHub) e, se necessário, execute o instalador como administrador. Consulte o log de atualização antes de tentar novamente.
                  </div>
                )}
                <div>
                  Backup preventivo criado: <code className="font-mono">{updateResultInfo.backupFilename}</code>
                </div>
                <div>
                  Pasta de dados preservada: <code className="font-mono">{updateResultInfo.dataDirectoryPreserved}</code>
                </div>
                {updateResultInfo.swapScript && (
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    Fallback manual (apenas se não reiniciar em 10s):{' '}
                    <code className="font-mono break-all">{updateResultInfo.swapScript}</code>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="font-semibold text-sm">Histórico de Atualizações Aplicadas</div>
              {updatesHistory.length === 0 ? (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 text-center">
                  Nenhuma atualização enviada por este painel ainda. Versão inicial em execução: v{currentVersion}.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {updatesHistory.map((upd) => (
                    <div key={upd.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold">v{upd.version}</span>
                          <span className="text-slate-600 dark:text-slate-300 truncate">{upd.package_name}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              upd.status.includes('FALHOU')
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                : upd.status.includes('REVERTIDA')
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                            }`}
                          >
                            {upd.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Por {upd.applied_by} em {new Date(upd.applied_at).toLocaleString('pt-BR')} · Backup:{' '}
                          <span className="font-mono">{upd.backup_filename || 'N/D'}</span>
                        </div>
                        {upd.notes && <div className="text-[11px] text-slate-500 break-all">{upd.notes}</div>}
                      </div>

                      {upd.backup_filename && (
                        <div className="shrink-0">
                          {confirmRollbackId === upd.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={rollingBackId === upd.id}
                                onClick={() => handleRollbackUpdate(upd.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-amber-600 text-white font-semibold disabled:opacity-50"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {rollingBackId === upd.id ? 'Revertendo...' : 'Confirmar Reversão'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRollbackId(null)}
                                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRollbackId(upd.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-medium"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Reverter para Backup
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleChangeUserPassword}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600" />
                  Alterar Senha de Usuário
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {passwordTarget.full_name} (@{passwordTarget.username}) · {passwordTarget.role}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Nova Senha (mín. 6 caracteres)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  autoFocus
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Digite a nova senha"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Confirmar Nova Senha</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              {pwError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                  {pwError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={pwLoading}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-60"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                {pwLoading ? 'Salvando...' : 'Salvar Nova Senha'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editUserTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEditUser}
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl my-8"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                  Editar Usuário e Autorizações Individuais
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  @{editUserTarget.username} · {editUserForm.permissions.length} de {PERMISSION_META.length} autorizações selecionadas
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={editUserForm.full_name}
                  onChange={(e) => setEditUserForm((p) => ({ ...p, full_name: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Perfil Base</label>
                <select
                  value={editUserForm.role}
                  onChange={(e) => handleEditUserRoleChange(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="OPERADOR">OPERADOR</option>
                  <option value="TECNICO">TÉCNICO (Oficina / Celular)</option>
                  <option value="SUPERVISOR">SUPERVISOR</option>
                  <option value="CONSULTA">CONSULTA</option>
                  <option value="AUDITOR">AUDITOR (somente Auditoria Campo)</option>
                  {isAdmin && <option value="ADMINISTRADOR">ADMINISTRADOR</option>}
                </select>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Ligue ou desligue cada autorização (efeito imediato e registrado na auditoria):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setEditUserForm((p) => ({
                        ...p,
                        permissions: [...(roleDefaultsMap[p.role] || DEFAULT_ROLE_PERMISSIONS[p.role])],
                      }))
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Aplicar padrão ({editUserForm.role})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditUserForm((p) => ({ ...p, permissions: PERMISSION_META.map((m) => m.key) }))
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Ligar todas
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditUserForm((p) => ({ ...p, permissions: [] }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Desligar todas
                  </button>
                </div>
              </div>

              <PermissionSwitchMatrix
                selected={editUserForm.permissions}
                onToggle={toggleEditUserPerm}
                onSetGroup={setEditUserGroupPerms}
                search={editPermSearch}
                onSearchChange={setEditPermSearch}
                maxHeightClass="max-h-[45vh]"
              />

              {editUserForm.role === 'ADMINISTRADOR' && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                  Nota: o perfil <strong>ADMINISTRADOR</strong> mantém acesso total garantido. Para personalizar e restringir módulos específicos, escolha outro perfil (Supervisor, Operador, Técnico, Consulta ou Auditor) e ligue exatamente as chaves desejadas.
                </div>
              )}

              {editUserError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                  {editUserError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={editUserLoading}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-60"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                {editUserLoading ? 'Salvando...' : 'Salvar Autorizações'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
