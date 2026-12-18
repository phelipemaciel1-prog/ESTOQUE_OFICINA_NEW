import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  ExternalLink,
  FileClock,
  FileSpreadsheet,
  FileText,
  History,
  Home,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  Recycle,
  ScanBarcode,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  Truck,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { AlertsDrawer } from './components/AlertsDrawer';
import { AuditLogModal } from './components/AuditLogModal';
import { BrowserNotificationsModal } from './components/BrowserNotificationsModal';
import { EquipmentDetailModal } from './components/EquipmentDetailModal';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { HomeHubView, type HubNavItem } from './components/HomeHubView';
import { LoginView } from './components/LoginView';
import { ModuleErrorBoundary } from './components/ModuleErrorBoundary';
import { apiFetch, getAuthToken, setAuthToken, useLiveSync } from './lib/api';
import {
  isDesktopAppMode,
  openDesktopAppInBrowser,
  subscribeDesktopBridgeReady,
} from './oficina/utils/attachmentShare';
import {
  buildDefaultNotificationPreferences,
  dispatchNativeBrowserNotification,
  getBrowserNotificationPermission,
  getBrowserNotificationSupport,
  loadLocalNotificationPreferences,
  mergeNotificationPreferences,
  resolveBrowserNotificationForSync,
  saveLocalNotificationPreferences,
  type BrowserNotificationPreferences,
} from './lib/browserNotifications';
import { playTechnicianNotificationTone } from './lib/scannerAudio';

// Carregamento sob demanda por módulo com retentativa automática em falha transitória
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 350));
      try {
        return await factory();
      } catch {
        throw firstErr;
      }
    }
  });
}

const AdminDiariasView = lazyWithRetry(() =>
  import('./components/AdminDiariasView').then((m) => ({ default: m.AdminDiariasView }))
);
const FieldAuditView = lazyWithRetry(() =>
  import('./components/FieldAuditView').then((m) => ({ default: m.FieldAuditView }))
);
const ExitsView = lazyWithRetry(() =>
  import('./components/ExitsView').then((m) => ({ default: m.ExitsView }))
);
const ImportView = lazyWithRetry(() =>
  import('./components/ImportView').then((m) => ({ default: m.ImportView }))
);
const InventoryView = lazyWithRetry(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const OficinaView = lazyWithRetry(() =>
  import('./oficina/OficinaView').then((m) => ({ default: m.OficinaView }))
);
const ReportsView = lazyWithRetry(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const RotasView = lazyWithRetry(() =>
  import('./components/RotasView').then((m) => ({ default: m.RotasView }))
);
const ScannerOcrView = lazyWithRetry(() =>
  import('./components/ScannerOcrView').then((m) => ({ default: m.ScannerOcrView }))
);
const ScrapFiscalView = lazyWithRetry(() =>
  import('./components/ScrapFiscalView').then((m) => ({ default: m.ScrapFiscalView }))
);
const SettingsBackupView = lazyWithRetry(() =>
  import('./components/SettingsBackupView').then((m) => ({ default: m.SettingsBackupView }))
);
const StockDashboard = lazyWithRetry(() =>
  import('./components/StockDashboard').then((m) => ({ default: m.StockDashboard }))
);
const LabasqueStockView = lazyWithRetry(() =>
  import('./components/LabasqueStockView').then((m) => ({ default: m.LabasqueStockView }))
);
const ManualsCenterView = lazyWithRetry(() =>
  import('./components/ManualsCenterView').then((m) => ({ default: m.ManualsCenterView }))
);

const ModuleLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex flex-col items-center justify-center gap-2.5 text-slate-500 dark:text-slate-400">
    <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
    <span className="text-sm font-medium">Carregando módulo...</span>
  </div>
);
import type {
  AuthUser,
  CatalogItem,
  CompanySettings,
  OperationalAlerts,
  StockColumnsAdminConfig,
  ThemeSettings,
} from './types';

type NavTab =
  | 'estoque'
  | 'oficina'
  | 'rotas'
  | 'auditoria'
  | 'importar'
  | 'scanner'
  | 'inventario'
  | 'sucatas'
  | 'saidas'
  | 'relatorios'
  | 'diarias_admin'
  | 'manuais'
  | 'configuracoes';

const DEFAULT_COMPANY: CompanySettings = {
  name: 'REFRIMAXX GERENCIADOR',
  cnpj: '',
  address: '',
  phone: '',
  logoDataUrl: '/assets/refrimaxx-logo.png',
  loginBgColor: '#140F5E',
};

const DEFAULT_THEME: ThemeSettings = {
  mode: 'light',
  primary: '#140F5E',
  secondary: '#D97706',
  background: '#F4F6FA',
  surface: '#FFFFFF',
  menuBg: '#FFFFFF',
  buttonBg: '#140F5E',
};

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('estoque');
  const [stockSubTab, setStockSubTab] = useState<'principal' | 'labasque'>('principal');
  const [showHomeHub, setShowHomeHub] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [hoveredSidebarTooltip, setHoveredSidebarTooltip] = useState<{ label: string; top: number } | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [desktopAppMode, setDesktopAppMode] = useState(() => isDesktopAppMode());

  useEffect(() => {
    setDesktopAppMode(isDesktopAppMode());
    return subscribeDesktopBridgeReady(() => setDesktopAppMode(isDesktopAppMode()));
  }, []);

  const [company, setCompany] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [theme, setTheme] = useState<ThemeSettings>(DEFAULT_THEME);
  const [stockColumnsConfig, setStockColumnsConfig] = useState<StockColumnsAdminConfig>({});
  const [catalogs, setCatalogs] = useState<CatalogItem[]>([]);
  const [syncTrigger, setSyncTrigger] = useState(0);

  // Modal equipment sheet & topbar drawers
  const [openRg, setOpenRg] = useState<string | null>(null);
  const [openRgTab, setOpenRgTab] = useState<
    'dados' | 'observacoes' | 'anexos' | 'fiscal' | 'oficina' | 'historico'
  >('dados');
  const [focusedOficinaRg, setFocusedOficinaRg] = useState<string | null>(null);
  const [preselectedExportRgs, setPreselectedExportRgs] = useState<string[]>([]);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [alerts, setAlerts] = useState<OperationalAlerts | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [techToast, setTechToast] = useState<{
    title: string;
    summary: string;
    rg?: string;
  } | null>(null);
  const [dismissedDefaultPwBanner, setDismissedDefaultPwBanner] = useState(false);
  const [browserNotifModalOpen, setBrowserNotifModalOpen] = useState(false);
  const [browserNotifPrefs, setBrowserNotifPrefs] = useState<BrowserNotificationPreferences>(() =>
    buildDefaultNotificationPreferences('OPERADOR')
  );

  // Load user's browser notification preferences from local cache + server
  useEffect(() => {
    if (!user) return;
    const localPrefs = loadLocalNotificationPreferences(user.id, user.role);
    setBrowserNotifPrefs(localPrefs);
    let cancelled = false;
    apiFetch<{ preferences: Partial<BrowserNotificationPreferences> | null }>(
      '/api/preferences/notifications'
    )
      .then((res) => {
        if (cancelled) return;
        if (res?.preferences && typeof res.preferences === 'object') {
          const merged = mergeNotificationPreferences(user.role, res.preferences);
          setBrowserNotifPrefs(merged);
          saveLocalNotificationPreferences(user.id, merged);
        }
      })
      .catch(() => {
        // keep local cache if offline
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  const handleChangeBrowserNotifPrefs = useCallback(
    (next: BrowserNotificationPreferences) => {
      setBrowserNotifPrefs(next);
      if (!user) return;
      saveLocalNotificationPreferences(user.id, next);
      apiFetch('/api/preferences/notifications', {
        method: 'PUT',
        body: JSON.stringify(next),
      }).catch(() => {
        // ignore transient offline failure
      });
    },
    [user]
  );

  // Apply theme CSS variables and dark mode class
  useEffect(() => {
    const root = document.documentElement;
    if (theme.mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--tec-primary', theme.primary || '#140F5E');
    root.style.setProperty('--tec-secondary', theme.secondary || '#D97706');
    root.style.setProperty('--tec-button-bg', theme.buttonBg || theme.primary || '#140F5E');
    if (theme.mode === 'light') {
      root.style.setProperty('--tec-bg', theme.background || '#F4F6FA');
      root.style.setProperty('--tec-surface', theme.surface || '#FFFFFF');
      root.style.setProperty('--tec-menu-bg', theme.menuBg || '#FFFFFF');
    } else {
      root.style.setProperty('--tec-bg', '#0B1020');
      root.style.setProperty('--tec-surface', '#111827');
      root.style.setProperty('--tec-menu-bg', '#0F172A');
    }
  }, [theme]);

  const loadBootstrap = useCallback(async () => {
    try {
      const boot = await apiFetch<{ company?: CompanySettings; theme?: ThemeSettings }>('/api/settings/bootstrap');
      if (boot.company) setCompany({ ...DEFAULT_COMPANY, ...boot.company });
      if (boot.theme) setTheme({ ...DEFAULT_THEME, ...boot.theme });
    } catch {
      // ignore
    }
  }, []);

  const loadAuthenticatedContext = useCallback(async (overrideUserId?: number, overrideRole?: string) => {
    try {
      const [catRes, setRes, userThemeRes] = await Promise.all([
        apiFetch<{ catalogs: CatalogItem[] }>('/api/catalogs'),
        apiFetch<{
          settings: {
            company?: CompanySettings;
            theme?: ThemeSettings;
            stock_columns_config?: StockColumnsAdminConfig;
          };
        }>('/api/settings'),
        apiFetch<{ theme: Partial<ThemeSettings> | null }>('/api/preferences/theme').catch(() => ({
          theme: null,
        })),
      ]);
      setCatalogs(catRes.catalogs);
      if (setRes.settings.company) setCompany({ ...DEFAULT_COMPANY, ...setRes.settings.company });
      setStockColumnsConfig(setRes.settings.stock_columns_config || {});

      const baseTheme: ThemeSettings = setRes.settings.theme
        ? { ...DEFAULT_THEME, ...setRes.settings.theme }
        : DEFAULT_THEME;

      const uid = overrideUserId ?? user?.id;
      const role = overrideRole ?? user?.role;
      let localOverride: Partial<ThemeSettings> | null = null;
      if (uid) {
        try {
          const saved =
            localStorage.getItem(`tec_user_theme_v1_${uid}`) ||
            (role === 'TECNICO' ? localStorage.getItem('tec_tecnico_theme_v1') : null);
          if (saved) localOverride = JSON.parse(saved);
        } catch {
          // ignore
        }
      }

      if (userThemeRes?.theme && Object.keys(userThemeRes.theme).length > 0) {
        const merged = { ...baseTheme, ...userThemeRes.theme };
        setTheme(merged);
        if (uid) {
          try {
            localStorage.setItem(`tec_user_theme_v1_${uid}`, JSON.stringify(merged));
          } catch {
            // ignore
          }
        }
      } else if (localOverride) {
        setTheme({ ...baseTheme, ...localOverride });
      } else {
        setTheme(baseTheme);
      }
    } catch {
      // ignore
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    loadBootstrap();
    apiFetch<{ authenticated: boolean; token?: string; user: AuthUser | null }>('/api/auth/session')
      .then((res) => {
        if (!res.authenticated || !res.user) {
          setAuthToken(null);
          setUser(null);
          return;
        }
        if (res.token) {
          setAuthToken(res.token);
        }
        setUser(res.user);
        const nonAuditPerms = res.user.permissions.filter(
          (p) => !['view_audit', 'create_audit', 'edit_audit', 'delete_audit', 'report_audit'].includes(p)
        );
        if (res.user.role === 'AUDITOR' && nonAuditPerms.length === 0) {
          setActiveTab('auditoria');
          setShowHomeHub(false);
          return;
        }
        if (res.user.role === 'TECNICO') {
          setActiveTab('oficina');
          setShowHomeHub(false);
          setSidebarCollapsed(true);
          return loadAuthenticatedContext(res.user.id, res.user.role);
        }
        setShowHomeHub(true);
        setSidebarCollapsed(true);
        return loadAuthenticatedContext(res.user.id, res.user.role);
      })
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, [loadBootstrap, loadAuthenticatedContext]);

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true);
    try {
      const res = await apiFetch<OperationalAlerts>('/api/alerts');
      setAlerts(res);
    } catch {
      // ignore alert polling failure
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user || user.role === 'AUDITOR') return;
    loadAlerts();
    const interval = window.setInterval(loadAlerts, 60000);
    return () => window.clearInterval(interval);
  }, [user, syncTrigger, loadAlerts]);

  useEffect(() => {
    if (!user || user.role === 'AUDITOR') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  useEffect(() => {
    if (!techToast) return;
    const t = window.setTimeout(() => setTechToast(null), 10000);
    return () => window.clearTimeout(t);
  }, [techToast]);

  const { connected: wsConnected } = useLiveSync(Boolean(user), (msg) => {
    const domain = msg?.domain;
    if (domain !== 'technician_activity') {
      setSyncTrigger((n) => n + 1);
    }
    if (domain === 'users') {
      apiFetch<{ token?: string; user: AuthUser }>('/api/auth/me')
        .then((res) => {
          if (res.token) setAuthToken(res.token);
          setUser(res.user);
        })
        .catch(() => {
          setAuthToken(null);
          setUser(null);
        });
    }
    if (user && user.role !== 'AUDITOR' && (domain === 'settings' || domain === 'catalogs' || domain === 'users')) {
      loadAuthenticatedContext();
    }

    let playedTone = false;
    if (user && user.role !== 'AUDITOR') {
      const resolved = resolveBrowserNotificationForSync(msg, user, browserNotifPrefs);
      if (resolved) {
        if (browserNotifPrefs.playSound) {
          playTechnicianNotificationTone();
          playedTone = true;
        }
        void dispatchNativeBrowserNotification({
          title: resolved.title,
          body: resolved.body,
          tag: resolved.tag,
          icon: company.logoDataUrl || '/assets/refrimaxx-logo.png',
          requireInteraction: resolved.requireInteraction,
          notifyWhenVisible: browserNotifPrefs.notifyWhenVisible,
          onClick: () => {
            setShowHomeHub(false);
            if (resolved.rg) {
              setFocusedOficinaRg(resolved.rg);
            }
            setActiveTab('oficina');
          },
        });
      }
    }

    const isNewAdminOficinaAlert =
      msg?.domain === 'oficina' &&
      (msg.action === 'returned_to_adm' ||
        msg.action === 'open_requested' ||
        msg.action === 'troca_peca_pending');

    if (
      user &&
      user.role !== 'TECNICO' &&
      ((msg?.domain === 'technician_activity' &&
        msg.action !== 'read' &&
        msg.action !== 'delete' &&
        msg.action !== 'clear' &&
        msg.action !== 'returned_to_adm' &&
        msg.action !== 'open_requested') ||
        isNewAdminOficinaAlert)
    ) {
      const details = (msg.details || {}) as Record<string, unknown>;
      const actorId = details.actorId !== undefined && details.actorId !== null ? Number(details.actorId) : null;
      if (actorId === null || actorId !== user.id) {
        if (!playedTone) {
          playTechnicianNotificationTone();
        }
        setTechToast({
          title:
            msg.action === 'returned_to_adm'
              ? 'OS Devolvida ao ADM pelo Técnico'
              : msg.action === 'open_requested'
              ? 'Técnico Pediu Liberação de OS'
              : msg.action === 'troca_peca_pending'
              ? 'TROCA DE PEÇA Aguardando Aprovação ADM'
              : msg.action === 'presence' || msg.action === 'entry'
              ? 'Técnico entrou na Oficina'
              : msg.action === 'reopen_requested'
              ? 'Pedido de Reabertura de OS'
              : 'Atualização do Técnico',
          summary: msg.summary || 'Atividade registrada na área do técnico.',
          rg: typeof details.rg === 'string' && details.rg.trim() ? details.rg.trim() : undefined,
        });
        loadAlerts();
      }
    }

    const isAdminReturnToTechAlert =
      msg?.domain === 'oficina' &&
      (msg.action === 'order_authorized' ||
        msg.action === 'open_approved' ||
        msg.action === 'open_refused' ||
        msg.action === 'return_resolved' ||
        msg.action === 'troca_peca_approved' ||
        msg.action === 'troca_peca_refused' ||
        msg.action === 'return_to_tech' ||
        msg.action === 'priority_assigned');

    if (user && user.role === 'TECNICO' && isAdminReturnToTechAlert) {
      const details = (msg.details || {}) as Record<string, unknown>;
      const actorId = details.actorId !== undefined && details.actorId !== null ? Number(details.actorId) : null;
      const normalizeName = (v: unknown) =>
        String(v ?? '')
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
      const targetName = normalizeName(details.targetName || details.tecnicoResponsavel);
      const userFull = normalizeName(user.full_name);
      const userLogin = normalizeName(user.username);
      const isTargetedToMe =
        !targetName ||
        targetName === userFull ||
        targetName === userLogin ||
        userFull.includes(targetName) ||
        targetName.includes(userFull);

      if ((actorId === null || actorId !== user.id) && isTargetedToMe) {
        if (!playedTone) {
          playTechnicianNotificationTone();
        }
        setTechToast({
          title:
            msg.action === 'open_approved'
              ? 'Liberação de OS Aprovada pelo ADM'
              : msg.action === 'open_refused'
              ? 'Pedido de Liberação Recusado pelo ADM'
              : msg.action === 'return_resolved'
              ? 'Retorno do ADM na sua Devolução'
              : msg.action === 'troca_peca_approved'
              ? 'Troca de Peça Aprovada pelo ADM'
              : msg.action === 'troca_peca_refused'
              ? 'Troca de Peça Recusada pelo ADM'
              : msg.action === 'order_authorized'
              ? 'OS Liberada para Execução'
              : msg.action === 'return_to_tech'
              ? 'OS Devolvida p/ Ajuste pelo ADM'
              : 'Nova Prioridade Enviada pelo ADM',
          summary: msg.summary || 'O administrativo atualizou uma OS para você.',
          rg: typeof details.rg === 'string' && details.rg.trim() ? details.rg.trim() : undefined,
        });
      }
    }
  });

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setShowHomeHub(true);
    setSidebarCollapsed(true);
    setHoveredSidebarTooltip(null);
    loadBootstrap();
  };

  const persistPersonalTheme = useCallback(
    async (next: ThemeSettings, targetUserId?: number) => {
      setTheme(next);
      const uid = targetUserId ?? user?.id;
      if (uid) {
        try {
          localStorage.setItem(`tec_user_theme_v1_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      if (user || targetUserId) {
        try {
          await apiFetch('/api/preferences/theme', { method: 'PUT', body: JSON.stringify(next) });
        } catch {
          // ignore offline
        }
      }
    },
    [user]
  );

  const toggleQuickDarkMode = async () => {
    const next: ThemeSettings = { ...theme, mode: theme.mode === 'dark' ? 'light' : 'dark' };
    if (user?.role === 'AUDITOR') setTheme(next);
    else await persistPersonalTheme(next);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Conectando ao servidor {company.name || 'REFRIMAXX GERENCIADOR'}...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        company={company}
        onSuccess={(u) => {
          setUser(u);
          setSidebarCollapsed(true);
          const nonAuditPerms = u.permissions.filter(
            (p) => !['view_audit', 'create_audit', 'edit_audit', 'delete_audit', 'report_audit'].includes(p)
          );
          if (u.role === 'AUDITOR' && nonAuditPerms.length === 0) {
            setActiveTab('auditoria');
            setShowHomeHub(false);
          } else if (u.role === 'TECNICO') {
            setActiveTab('oficina');
            setShowHomeHub(false);
            loadAuthenticatedContext(u.id, u.role);
          } else {
            setShowHomeHub(true);
            loadAuthenticatedContext(u.id, u.role);
          }
        }}
      />
    );
  }

  if (user.usingDefaultPassword) {
    return (
      <ForcePasswordChangeModal
        user={user}
        onSuccess={() => {
          setUser((prev) => (prev ? { ...prev, usingDefaultPassword: false } : prev));
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const isAdmin = user.role === 'ADMINISTRADOR';
  const isTecnico = user.role === 'TECNICO';
  const isAuditor =
    user.role === 'AUDITOR' &&
    user.permissions.every((p) =>
      ['view_audit', 'create_audit', 'edit_audit', 'delete_audit', 'report_audit'].includes(p)
    );
  const hasPerm = (p: AuthUser['permissions'][number]) =>
    isAdmin || user.permissions.includes(p);

  const hasAnyReportPerm =
    hasPerm('export_reports') ||
    hasPerm('print_reports') ||
    hasPerm('report_stock') ||
    hasPerm('report_oficina') ||
    hasPerm('report_rotas') ||
    hasPerm('report_nf_retorno') ||
    hasPerm('report_exits') ||
    hasPerm('report_audit');

  const hasAnyAdminSettingsPerm =
    isAdmin ||
    hasPerm('manage_settings') ||
    hasPerm('manage_users') ||
    hasPerm('reset_user_passwords') ||
    hasPerm('manage_backups') ||
    hasPerm('system_update');

  const allNavItems: Array<{
    id: NavTab;
    label: string;
    shortDesc: string;
    group: 'Operação' | 'Movimentação & Controle' | 'Relatórios & Sistema';
    icon: React.ComponentType<{ className?: string }>;
    accentClass: string;
    visible: boolean;
  }> = [
    {
      id: 'estoque',
      label: 'Painel de Estoque',
      shortDesc: 'Equipamentos, consulta e status',
      group: 'Operação',
      icon: LayoutDashboard,
      accentClass: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400',
      visible: hasPerm('view_stock'),
    },
    {
      id: 'oficina',
      label: isTecnico ? 'Painel do Técnico' : 'Oficina (OS)',
      shortDesc: isTecnico ? 'Minhas OS, fotos e peças' : 'Ordens de serviço e avaliação',
      group: 'Operação',
      icon: Wrench,
      accentClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
      visible: hasPerm('view_oficina'),
    },
    {
      id: 'rotas',
      label: 'Rotas & Logística',
      shortDesc: 'Rota do dia, programação e PDVs',
      group: 'Operação',
      icon: Truck,
      accentClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
      visible: hasPerm('view_rotas'),
    },
    {
      id: 'auditoria',
      label: 'Auditoria Campo',
      shortDesc: 'Conferência de campo e registros',
      group: 'Operação',
      icon: ClipboardList,
      accentClass: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-400',
      visible: hasPerm('view_audit') || hasPerm('create_audit') || hasPerm('edit_audit'),
    },
    {
      id: 'importar',
      label: 'Importar Log Smart',
      shortDesc: 'Planilhas e conciliação',
      group: 'Movimentação & Controle',
      icon: FileSpreadsheet,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasPerm('import_logsmart') || hasPerm('approve_import'),
    },
    {
      id: 'scanner',
      label: 'Scanner / OCR',
      shortDesc: 'Leitura de etiquetas e RG',
      group: 'Movimentação & Controle',
      icon: ScanBarcode,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasPerm('run_inventory'),
    },
    {
      id: 'inventario',
      label: 'Inventário',
      shortDesc: 'Contagem física e divergências',
      group: 'Movimentação & Controle',
      icon: ClipboardCheck,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasPerm('run_inventory'),
    },
    {
      id: 'sucatas',
      label: 'NF Retorno · MTF',
      shortDesc: 'Sucatas, retidos e coleta Metalfrio',
      group: 'Movimentação & Controle',
      icon: Recycle,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasPerm('view_nf_retorno') || hasPerm('manage_scrap') || hasPerm('manage_fiscal'),
    },
    {
      id: 'saidas',
      label: 'Histórico de Saídas',
      shortDesc: 'Movimentações registradas',
      group: 'Movimentação & Controle',
      icon: History,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasPerm('record_exit'),
    },
    {
      id: 'relatorios',
      label: 'Relatórios & PDF',
      shortDesc: 'Exportação e impressão',
      group: 'Relatórios & Sistema',
      icon: FileText,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: hasAnyReportPerm,
    },
    {
      id: 'diarias_admin',
      label: 'Diárias & Adiantamentos',
      shortDesc: 'Diárias, carga/descarga e vales',
      group: 'Relatórios & Sistema',
      icon: Wallet,
      accentClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
      visible: hasPerm('view_diarias'),
    },
    {
      id: 'manuais',
      label: 'Central de Manuais',
      shortDesc: 'Guias PDF por módulo e manual completo',
      group: 'Relatórios & Sistema',
      icon: BookOpen,
      accentClass: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400',
      visible: true,
    },
    {
      id: 'configuracoes',
      label: 'Configurações & Backup',
      shortDesc: 'Usuários, autorizações e backup',
      group: 'Relatórios & Sistema',
      icon: Settings,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && hasAnyAdminSettingsPerm,
    },
  ];

  const navItems = allNavItems.filter((n) => n.visible);
  const navGroups: Array<'Operação' | 'Movimentação & Controle' | 'Relatórios & Sistema'> = [
    'Operação',
    'Movimentação & Controle',
    'Relatórios & Sistema',
  ];
  const safeActiveTab = navItems.some((n) => n.id === activeTab) ? activeTab : navItems[0]?.id || 'oficina';
  const activeNavObj = navItems.find((n) => n.id === safeActiveTab) || navItems[0];

  const showSidebarTooltip = (label: string, target: HTMLElement) => {
    if (!sidebarCollapsed) return;
    const rect = target.getBoundingClientRect();
    setHoveredSidebarTooltip({ label, top: rect.top + rect.height / 2 });
  };
  const hideSidebarTooltip = () => setHoveredSidebarTooltip(null);

  const showDefaultAdminPasswordBanner = Boolean(
    user.role === 'ADMINISTRADOR' && user.usingDefaultPassword && !dismissedDefaultPwBanner
  );

  const renderDefaultPasswordBanner = () =>
    showDefaultAdminPasswordBanner ? (
      <div className="no-print bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800 px-4 py-2.5 text-xs text-amber-950 dark:text-amber-100">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-semibold">
              Aviso de segurança: sua conta de Administrador ainda usa a senha padrão inicial. Recomendamos trocá-la em Configurações → Usuários.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('configuracoes');
                setShowHomeHub(false);
                setSidebarCollapsed(true);
              }}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors"
            >
              Alterar senha
            </button>
            <button
              type="button"
              onClick={() => setDismissedDefaultPwBanner(true)}
              className="p-1 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-200/60 dark:hover:bg-amber-900/50"
              aria-label="Dispensar aviso"
              title="Lembrar depois"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    ) : null;

  const browserNotifActive =
    browserNotifPrefs.enabled &&
    getBrowserNotificationSupport() === 'supported' &&
    getBrowserNotificationPermission() === 'granted';

  if (showHomeHub && navItems.length > 1) {
    const hubItems: HubNavItem[] = navItems.map((n) => ({
      id: n.id,
      label: n.label,
      shortDesc: n.shortDesc,
      group: n.group,
      icon: n.icon,
      accentClass: n.accentClass,
    }));
    return (
      <ModuleErrorBoundary moduleName="Tela Inicial">
        {renderDefaultPasswordBanner()}
        <HomeHubView
          user={user}
          company={company}
          theme={theme}
          items={hubItems}
          syncTrigger={syncTrigger}
          onSelectModule={(id) => {
            setActiveTab(id as NavTab);
            setShowHomeHub(false);
            setSidebarCollapsed(true);
          }}
          onToggleTheme={() => void toggleQuickDarkMode()}
          onLogout={() => void handleLogout()}
          browserNotifActive={browserNotifActive}
          onOpenBrowserNotifications={() => setBrowserNotifModalOpen(true)}
        />
        <BrowserNotificationsModal
          isOpen={browserNotifModalOpen}
          onClose={() => setBrowserNotifModalOpen(false)}
          user={user}
          company={company}
          prefs={browserNotifPrefs}
          onChangePrefs={handleChangeBrowserNotifPrefs}
        />
      </ModuleErrorBoundary>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar — hidden/collapsed to icon rail by default with instant hover labels */}
      <aside
        onMouseLeave={hideSidebarTooltip}
        className={`no-print hidden md:flex ${sidebarCollapsed ? 'md:w-16' : 'md:w-64'} md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 z-30 transition-all duration-200`}
        style={{ backgroundColor: 'var(--tec-menu-bg)' }}
      >
        <div className={`${sidebarCollapsed ? 'p-2.5 flex-col gap-2' : 'p-4 justify-between gap-2'} border-b border-slate-200 dark:border-slate-800 flex items-center`}>
          <div className="flex items-center gap-2.5 min-w-0">
            {company.logoDataUrl ? (
              <img
                src={company.logoDataUrl}
                alt={company.name || 'REFRIMAXX GERENCIADOR'}
                className={
                  sidebarCollapsed
                    ? 'w-10 h-9 rounded-lg object-contain bg-[#140F5E] p-1 shrink-0'
                    : 'h-9 w-auto max-w-[168px] rounded-lg object-contain bg-[#140F5E] px-2 py-1 shrink-0'
                }
              />
            ) : (
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center text-white font-display font-bold text-xs shrink-0"
                style={{ backgroundColor: 'var(--tec-primary)' }}
              >
                RFX
              </div>
            )}

            {!sidebarCollapsed && !company.logoDataUrl && (
              <div className="min-w-0">
                <div
                  className="font-display font-bold text-xs leading-tight truncate"
                  title={company.name || 'REFRIMAXX GERENCIADOR'}
                >
                  {company.name || 'REFRIMAXX GERENCIADOR'}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              hideSidebarTooltip();
              setSidebarCollapsed((v) => !v);
            }}
            onMouseEnter={(e) => showSidebarTooltip(sidebarCollapsed ? 'Expandir Menu' : 'Recolher Menu', e.currentTarget)}
            onMouseLeave={hideSidebarTooltip}
            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 hidden md:flex items-center justify-center shrink-0"
            aria-label={sidebarCollapsed ? 'Expandir Menu' : 'Recolher Menu'}
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-2 overflow-y-auto">
          {navItems.length > 1 && (
            <div className="pb-1.5 mb-1 border-b border-slate-200/80 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  hideSidebarTooltip();
                  setShowHomeHub(true);
                }}
                onMouseEnter={(e) => showSidebarTooltip('Tela Inicial (Módulos)', e.currentTarget)}
                onMouseLeave={hideSidebarTooltip}
                className={`w-full flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2 rounded-lg text-xs font-medium transition-colors text-left text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`}
              >
                <Home className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">Início (Módulos)</span>}
              </button>
            </div>
          )}

          {navGroups.map((groupName, gIdx) => {
            const groupItems = navItems.filter((n) => n.group === groupName);
            if (groupItems.length === 0) return null;
            return (
              <div key={groupName} className="space-y-0.5">
                {!sidebarCollapsed ? (
                  <div className="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {groupName}
                  </div>
                ) : (
                  gIdx > 0 && <div className="mx-2 my-1.5 border-t border-slate-200 dark:border-slate-800" />
                )}
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const active = safeActiveTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        hideSidebarTooltip();
                        setActiveTab(item.id);
                      }}
                      onMouseEnter={(e) => showSidebarTooltip(item.label, e.currentTarget)}
                      onMouseLeave={hideSidebarTooltip}
                      aria-label={item.label}
                      className={`w-full flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                        active
                          ? 'text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      style={active ? { backgroundColor: 'var(--tec-primary)' } : undefined}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className={`flex items-center ${sidebarCollapsed ? 'flex-col gap-1.5 py-1.5' : 'justify-between px-2 py-1'} rounded bg-slate-100 dark:bg-slate-800/60`}>
            <span
              className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
              onMouseEnter={(e) =>
                showSidebarTooltip(isAuditor ? 'Auditoria' : wsConnected ? 'Sincronizado' : 'Reconectando', e.currentTarget)
              }
              onMouseLeave={hideSidebarTooltip}
            >
              {isAuditor ? <ClipboardList className="w-3.5 h-3.5 text-blue-600" /> : wsConnected ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              )}
              {!sidebarCollapsed && (isAuditor ? 'Auditoria' : wsConnected ? 'Sincronizado' : 'Reconectando')}
            </span>
            <div className="flex items-center gap-0.5">
              {desktopAppMode && (
                <button
                  type="button"
                  onClick={() => void openDesktopAppInBrowser()}
                  onMouseEnter={(e) => showSidebarTooltip('Abrir também no Navegador', e.currentTarget)}
                  onMouseLeave={hideSidebarTooltip}
                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                  aria-label="Abrir também no Navegador"
                  title="Abrir também no Navegador"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={toggleQuickDarkMode}
                onMouseEnter={(e) => showSidebarTooltip(theme.mode === 'dark' ? 'Tema Claro' : 'Tema Escuro', e.currentTarget)}
                onMouseLeave={hideSidebarTooltip}
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                aria-label="Alternar Claro / Escuro"
              >
                {theme.mode === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          {!sidebarCollapsed ? (
            <div className="flex items-center justify-between px-2">
              <div className="min-w-0">
                <div className="font-medium truncate">{user.full_name}</div>
                <div className="text-[10px] text-slate-500 font-mono">{user.role}</div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Sair"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleLogout}
                onMouseEnter={(e) => showSidebarTooltip(`Sair (${user.full_name})`, e.currentTarget)}
                onMouseLeave={hideSidebarTooltip}
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Sair"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Instant floating hover label for collapsed sidebar icons (never clipped by scroll) */}
      {sidebarCollapsed && hoveredSidebarTooltip && (
        <div
          className="no-print hidden md:flex items-center fixed left-[72px] z-[70] pointer-events-none -translate-y-1/2"
          style={{ top: `${hoveredSidebarTooltip.top}px` }}
        >
          <div className="w-2 h-2 bg-slate-900 dark:bg-slate-100 rotate-45 -mr-1" />
          <div className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shadow-lg">
            {hoveredSidebarTooltip.label}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className={`print-main flex-1 min-w-0 ${sidebarCollapsed ? 'md:pl-16' : 'md:pl-64'} flex flex-col min-h-screen pb-20 md:pb-0 transition-all duration-200`}>
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="md:hidden text-xs font-bold uppercase tracking-wider text-[#140F5E] dark:text-[#F5D400] truncate">
              {company.name || 'REFRIMAXX GERENCIADOR'}
            </div>
            <h1 className="font-display font-bold text-base sm:text-lg truncate">
              {activeNavObj?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isTecnico && !isAuditor && (
              <>
                <button
                  type="button"
                  onClick={() => setGlobalSearchOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                  title="Busca Global (Ctrl+K)"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Busca Global</span>
                  <kbd className="hidden lg:inline px-1.5 py-0.5 text-[10px] rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
                    Ctrl+K
                  </kbd>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    loadAlerts();
                    setAlertsDrawerOpen(true);
                  }}
                  className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  title="Alertas Operacionais"
                >
                  <Bell className="w-4 h-4" />
                  {(alerts?.totalAlerts ?? 0) > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {alerts!.totalAlerts > 99 ? '99+' : alerts!.totalAlerts}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setBrowserNotifModalOpen(true)}
                  className={`relative p-2 rounded-lg border transition-colors ${
                    browserNotifActive
                      ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                  title={
                    browserNotifActive
                      ? 'Notificações no navegador: ATIVAS (clique para configurar)'
                      : 'Configurar notificações no navegador'
                  }
                >
                  <BellRing className="w-4 h-4" />
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-slate-900 ${
                      browserNotifActive ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setAuditModalOpen(true)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  title="Histórico de Alterações & Auditoria"
                >
                  <FileClock className="w-4 h-4" />
                </button>
              </>
            )}

            <div className="flex items-center gap-2 md:hidden">
              <span className="text-[11px] font-mono text-slate-500 hidden sm:inline">{user.username}</span>
              {!isAuditor && <button
                type="button"
                onClick={toggleQuickDarkMode}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                {theme.mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>}
            </div>
          </div>
        </header>

        {renderDefaultPasswordBanner()}

        <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto">
          <ModuleErrorBoundary
            key={safeActiveTab}
            moduleName={navItems.find((n) => n.id === safeActiveTab)?.label || safeActiveTab}
            onGoHome={!isAuditor && !isTecnico ? () => setShowHomeHub(true) : undefined}
          >
          <Suspense fallback={<ModuleLoadingFallback />}>
          {safeActiveTab === 'estoque' && hasPerm('view_stock') && !isAuditor && (
            <div className="space-y-4">
              <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setStockSubTab('principal')}
                  className={`inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    stockSubTab === 'principal'
                      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Estoque Geral (AMBEV / Log Smart)
                </button>
                <button
                  type="button"
                  onClick={() => setStockSubTab('labasque')}
                  className={`inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    stockSubTab === 'labasque'
                      ? 'border-amber-600 text-amber-700 dark:text-amber-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>Estoque Labasque</span>
                </button>
              </div>

              {stockSubTab === 'principal' ? (
                <StockDashboard
                  user={user}
                  company={company}
                  catalogs={catalogs}
                  syncTrigger={syncTrigger}
                  stockColumnsConfig={stockColumnsConfig}
                  onRefreshSettings={() => loadAuthenticatedContext(user.id, user.role)}
                  onOpenEquipment={(rg) => {
                    setOpenRgTab('dados');
                    setOpenRg(rg);
                  }}
                  onQuickExportSelected={(rgs) => {
                    setPreselectedExportRgs(rgs);
                    setActiveTab('relatorios');
                  }}
                />
              ) : (
                <LabasqueStockView user={user} syncTrigger={syncTrigger} />
              )}
            </div>
          )}

          {safeActiveTab === 'auditoria' && (isAuditor || hasPerm('view_audit') || hasPerm('create_audit') || hasPerm('edit_audit')) && <FieldAuditView user={user} />}

          {safeActiveTab === 'oficina' && hasPerm('view_oficina') && (
            <OficinaView
              user={user}
              company={company}
              catalogs={catalogs}
              syncTrigger={syncTrigger}
              focusedRg={focusedOficinaRg}
              onClearFocusedRg={() => setFocusedOficinaRg(null)}
              onOpenEquipmentInStock={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onStockUpdated={() => setSyncTrigger((n) => n + 1)}
              browserNotifActive={browserNotifActive}
              browserNotifPrefs={browserNotifPrefs}
              onOpenBrowserNotifications={() => setBrowserNotifModalOpen(true)}
            />
          )}

          {safeActiveTab === 'rotas' && !isTecnico && !isAuditor && hasPerm('view_rotas') && (
            <RotasView user={user} company={company} syncTrigger={syncTrigger} />
          )}

          {safeActiveTab === 'importar' && !isAuditor && (hasPerm('import_logsmart') || hasPerm('approve_import')) && <ImportView user={user} syncTrigger={syncTrigger} />}

          {safeActiveTab === 'scanner' && !isAuditor && hasPerm('run_inventory') && (
            <ScannerOcrView
              company={company}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onOpenOficina={(rg) => {
                setFocusedOficinaRg(rg);
                setActiveTab('oficina');
              }}
            />
          )}

          {safeActiveTab === 'inventario' && !isAuditor && hasPerm('run_inventory') && (
            <InventoryView
              user={user}
              catalogs={catalogs}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
            />
          )}

          {safeActiveTab === 'sucatas' && !isAuditor && (hasPerm('view_nf_retorno') || hasPerm('manage_scrap') || hasPerm('manage_fiscal')) && (
            <ScrapFiscalView
              company={company}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onOpenFiscalSheet={(rg) => {
                setOpenRgTab('fiscal');
                setOpenRg(rg);
              }}
            />
          )}

          {safeActiveTab === 'saidas' && !isAuditor && hasPerm('record_exit') && (
            <ExitsView
              user={user}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('historico');
                setOpenRg(rg);
              }}
            />
          )}

          {safeActiveTab === 'relatorios' && !isAuditor && hasAnyReportPerm && (
            <ReportsView
              user={user}
              company={company}
              catalogs={catalogs}
              preselectedRgs={preselectedExportRgs}
              stockColumnsConfig={stockColumnsConfig}
            />
          )}

          {safeActiveTab === 'diarias_admin' && hasPerm('view_diarias') && (
            <AdminDiariasView company={company} syncTrigger={syncTrigger} />
          )}

          {safeActiveTab === 'manuais' && <ManualsCenterView />}

          {safeActiveTab === 'configuracoes' && !isTecnico && hasAnyAdminSettingsPerm && (
            <SettingsBackupView
              user={user}
              company={company}
              theme={theme}
              catalogs={catalogs}
              onApplyLocalTheme={(nextTheme) => {
                void persistPersonalTheme(nextTheme);
              }}
              onRefreshAll={() => {
                loadAuthenticatedContext(user.id, user.role);
                setSyncTrigger((n) => n + 1);
              }}
            />
          )}
          </Suspense>
          </ModuleErrorBoundary>
        </main>
      </div>

      {/* Mobile Bottom Navigation — menu para uma mão com fonte mínima 12px */}
      <nav
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] flex items-stretch justify-around min-h-[62px] pb-[env(safe-area-inset-bottom)]"
        aria-label="Navegação rápida"
      >
        {isAuditor ? (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('auditoria')}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              <ClipboardList className="w-5 h-5" />
              <span>Auditoria</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-rose-600"
            >
              <LogOut className="w-5 h-5" />
              <span>Sair</span>
            </button>
          </>
        ) : isTecnico ? (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('oficina')}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              <Wrench className="w-5 h-5" />
              <span>Oficina</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-rose-600"
            >
              <LogOut className="w-5 h-5" />
              <span>Sair</span>
            </button>
          </>
        ) : (
          <>
            {navItems.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setShowHomeHub(true);
                }}
                className="flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 active:bg-slate-100 dark:active:bg-slate-800"
              >
                <Home className="w-5 h-5" />
                <span>Início</span>
              </button>
            )}
            {[
              { id: 'oficina' as NavTab, label: 'Oficina', icon: Wrench, visible: hasPerm('view_oficina') },
              { id: 'rotas' as NavTab, label: 'Rotas', icon: Truck, visible: hasPerm('view_rotas') },
              { id: 'estoque' as NavTab, label: 'Estoque', icon: LayoutDashboard, visible: hasPerm('view_stock') },
            ]
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                const active = safeActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'text-blue-600 dark:text-blue-400 bg-blue-50/60 dark:bg-blue-950/30'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold ${
                mobileMoreOpen ? 'text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Menu className="w-5 h-5" />
              <span>Mais</span>
            </button>
          </>
        )}
      </nav>

      {/* Mobile More Drawer (menu para uma mão, agrupado pelas permissões reais do usuário) */}
      {mobileMoreOpen && !isTecnico && !isAuditor && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-slate-950/50 flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full max-h-[82vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-t-2xl p-4 pb-6 space-y-2 border-t border-slate-200 dark:border-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="font-display font-bold text-base">Todos os Módulos</div>
                <div className="text-xs text-slate-500">
                  {user.full_name} · {user.role}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700"
                aria-label="Fechar menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {navItems.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setShowHomeHub(true);
                  setMobileMoreOpen(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 min-h-[48px] rounded-xl text-sm font-semibold bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Home className="w-5 h-5 text-blue-600 shrink-0" />
                Tela Inicial (Módulos &amp; Rota do Dia)
              </button>
            )}

            <div className="grid grid-cols-1 gap-1.5 pt-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = safeActiveTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 min-h-[48px] rounded-xl text-sm font-semibold text-left transition-colors ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <Icon className={`w-5 h-5 shrink-0 ${active ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`} />
                    <div className="min-w-0">
                      <div className="truncate">{item.label}</div>
                      <div className={`text-xs truncate ${active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>
                        {item.shortDesc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3.5 min-h-[48px] rounded-xl text-sm font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/50"
              >
                <LogOut className="w-4 h-4" />
                Sair ({user.full_name})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Technical Sheet Modal */}
      <EquipmentDetailModal
        rg={openRg}
        initialTab={openRgTab}
        user={user}
        company={company}
        catalogs={catalogs}
        syncTrigger={syncTrigger}
        onClose={() => setOpenRg(null)}
        onUpdated={() => setSyncTrigger((n) => n + 1)}
        onOpenInOficina={(targetRg) => {
          setOpenRg(null);
          setFocusedOficinaRg(targetRg);
          setActiveTab('oficina');
        }}
      />

      <GlobalSearchModal
        isOpen={globalSearchOpen}
        onClose={() => setGlobalSearchOpen(false)}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
        onOpenOficina={(rg) => {
          setFocusedOficinaRg(rg);
          setActiveTab('oficina');
        }}
      />

      <AlertsDrawer
        isOpen={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        alerts={alerts}
        loading={alertsLoading}
        onRefresh={loadAlerts}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
        onOpenOficina={(rg) => {
          setFocusedOficinaRg(rg);
          setActiveTab('oficina');
        }}
        onNavigate={(tab) => setActiveTab(tab)}
        browserNotifActive={browserNotifActive}
        onOpenBrowserNotifications={() => setBrowserNotifModalOpen(true)}
      />

      <BrowserNotificationsModal
        isOpen={browserNotifModalOpen}
        onClose={() => setBrowserNotifModalOpen(false)}
        user={user}
        company={company}
        prefs={browserNotifPrefs}
        onChangePrefs={handleChangeBrowserNotifPrefs}
      />

      <AuditLogModal
        isOpen={auditModalOpen}
        onClose={() => setAuditModalOpen(false)}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
      />
      {techToast && !isTecnico && !isAuditor && (
        <div className="no-print fixed bottom-20 md:bottom-5 right-4 z-[80] max-w-sm w-[calc(100%-2rem)] bg-slate-900 dark:bg-slate-800 text-white rounded-2xl shadow-2xl border border-indigo-400/50 p-3.5 space-y-2 animate-in fade-in slide-in-from-bottom-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-amber-300 truncate">{techToast.title}</div>
                <div className="text-[11px] text-slate-200 leading-snug">{techToast.summary}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTechToast(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
              title="Fechar"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center justify-end gap-2 pt-0.5">
            {techToast.rg && (
              <button
                type="button"
                onClick={() => {
                  setFocusedOficinaRg(techToast.rg!);
                  setActiveTab('oficina');
                  setTechToast(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px]"
              >
                Ver OS ({techToast.rg})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                loadAlerts();
                setAlertsDrawerOpen(true);
                setTechToast(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold text-[11px]"
            >
              Abrir Alertas
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
