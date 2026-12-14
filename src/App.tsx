import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileSpreadsheet,
  FileText,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Recycle,
  ScanBarcode,
  Search,
  Settings,
  Sun,
  Truck,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { AdminDiariasView } from './components/AdminDiariasView';
import { AlertsDrawer } from './components/AlertsDrawer';
import { AuditLogModal } from './components/AuditLogModal';
import { EquipmentDetailModal } from './components/EquipmentDetailModal';
import { FieldAuditView } from './components/FieldAuditView';
import { ExitsView } from './components/ExitsView';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { HomeHubView, type HubNavItem } from './components/HomeHubView';
import { ImportView } from './components/ImportView';
import { InventoryView } from './components/InventoryView';
import { LoginView } from './components/LoginView';
import { OficinaView } from './oficina/OficinaView';
import { ReportsView } from './components/ReportsView';
import { RotasView } from './components/RotasView';
import { ScannerOcrView } from './components/ScannerOcrView';
import { ScrapFiscalView } from './components/ScrapFiscalView';
import { SettingsBackupView } from './components/SettingsBackupView';
import { StockDashboard } from './components/StockDashboard';
import { apiFetch, getAuthToken, setAuthToken, useLiveSync } from './lib/api';
import { playTechnicianNotificationTone } from './lib/scannerAudio';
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
  const [showHomeHub, setShowHomeHub] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [hoveredSidebarTooltip, setHoveredSidebarTooltip] = useState<{ label: string; top: number } | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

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
    const token = getAuthToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        if (res.user.role === 'AUDITOR') {
          setActiveTab('auditoria');
          setShowHomeHub(false);
          return;
        }
        if (res.user.role === 'TECNICO') {
          setActiveTab('oficina');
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

  const { connected: wsConnected } = useLiveSync(Boolean(user && user.role !== 'AUDITOR'), (msg) => {
    setSyncTrigger((n) => n + 1);
    loadAuthenticatedContext();
    if (
      msg?.domain === 'technician_activity' &&
      msg.action !== 'read' &&
      user &&
      user.role !== 'TECNICO'
    ) {
      playTechnicianNotificationTone();
      const details = (msg.details || {}) as Record<string, unknown>;
      setTechToast({
        title: msg.action === 'presence' ? 'Técnico entrou na Oficina' : 'Atualização do Técnico',
        summary: msg.summary || 'Atividade registrada na área do técnico.',
        rg: typeof details.rg === 'string' && details.rg.trim() ? details.rg.trim() : undefined,
      });
      loadAlerts();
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
          if (u.role === 'AUDITOR') {
            setActiveTab('auditoria');
            setShowHomeHub(false);
          } else {
            if (u.role === 'TECNICO') {
              setActiveTab('oficina');
            }
            setShowHomeHub(true);
          }
          if (u.role !== 'AUDITOR') loadAuthenticatedContext(u.id, u.role);
        }}
      />
    );
  }

  const isAdmin = user.role === 'ADMINISTRADOR';
  const isAuditor = user.role === 'AUDITOR';
  const isTecnico = user.role === 'TECNICO';
  const isFullAccess = isAdmin || user.role === 'SUPERVISOR';
  const hasPerm = (p: AuthUser['permissions'][number]) =>
    isFullAccess || user.permissions.includes(p);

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
      visible: !isTecnico && !isAuditor && hasPerm('view_stock'),
    },
    {
      id: 'oficina',
      label: 'Oficina (OS)',
      shortDesc: 'Ordens de serviço e avaliação',
      group: 'Operação',
      icon: Wrench,
      accentClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
      visible: !isAuditor && hasPerm('view_oficina'),
    },
    {
      id: 'rotas',
      label: 'Rotas & Logística',
      shortDesc: 'Rota do dia, programação e PDVs',
      group: 'Operação',
      icon: Truck,
      accentClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
      visible: !isTecnico && !isAuditor && (hasPerm('view_stock') || hasPerm('view_oficina') || hasPerm('record_exit')),
    },
    {
      id: 'auditoria',
      label: 'Auditoria Campo',
      shortDesc: 'Conferência de campo e registros',
      group: 'Operação',
      icon: ClipboardList,
      accentClass: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-400',
      visible: isAuditor || hasPerm('view_audit'),
    },
    {
      id: 'importar',
      label: 'Importar Log Smart',
      shortDesc: 'Planilhas e conciliação',
      group: 'Movimentação & Controle',
      icon: FileSpreadsheet,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isAuditor && !isTecnico && (hasPerm('import_logsmart') || hasPerm('approve_import')),
    },
    {
      id: 'scanner',
      label: 'Scanner / OCR',
      shortDesc: 'Leitura de etiquetas e RG',
      group: 'Movimentação & Controle',
      icon: ScanBarcode,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && !isAuditor && hasPerm('run_inventory'),
    },
    {
      id: 'inventario',
      label: 'Inventário',
      shortDesc: 'Contagem física e divergências',
      group: 'Movimentação & Controle',
      icon: ClipboardCheck,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && !isAuditor && hasPerm('run_inventory'),
    },
    {
      id: 'sucatas',
      label: 'NF Retorno · MTF',
      shortDesc: 'Sucatas, retidos e coleta Metalfrio',
      group: 'Movimentação & Controle',
      icon: Recycle,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && !isAuditor && (hasPerm('manage_scrap') || hasPerm('manage_fiscal')),
    },
    {
      id: 'saidas',
      label: 'Histórico de Saídas',
      shortDesc: 'Movimentações registradas',
      group: 'Movimentação & Controle',
      icon: History,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && !isAuditor && hasPerm('record_exit'),
    },
    {
      id: 'relatorios',
      label: 'Relatórios & PDF',
      shortDesc: 'Exportação e impressão',
      group: 'Relatórios & Sistema',
      icon: FileText,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isTecnico && !isAuditor && (hasPerm('export_reports') || hasPerm('print_reports')),
    },
    {
      id: 'diarias_admin',
      label: 'Diárias & Adiantamentos',
      shortDesc: 'Exclusivo Admin · diárias, carga e vales',
      group: 'Relatórios & Sistema',
      icon: Wallet,
      accentClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
      visible: isAdmin,
    },
    {
      id: 'configuracoes',
      label: isTecnico ? 'Cores do Painel' : 'Configurações & Backup',
      shortDesc: isTecnico ? 'Preferências visuais' : 'Usuários, aparência e backup',
      group: 'Relatórios & Sistema',
      icon: Settings,
      accentClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      visible: !isAuditor,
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
      />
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
      <div className={`print-main flex-1 min-w-0 ${sidebarCollapsed ? 'md:pl-16' : 'md:pl-64'} flex flex-col min-h-screen pb-16 md:pb-0 transition-all duration-200`}>
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="md:hidden text-[10px] font-bold uppercase tracking-wider text-[#140F5E] dark:text-[#F5D400] truncate">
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

        <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto">
          {activeTab === 'estoque' && hasPerm('view_stock') && !isAuditor && (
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
          )}

          {activeTab === 'auditoria' && (isAuditor || hasPerm('view_audit')) && <FieldAuditView user={user} />}

          {activeTab === 'oficina' && hasPerm('view_oficina') && (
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
            />
          )}

          {activeTab === 'rotas' && !isTecnico && !isAuditor && (hasPerm('view_stock') || hasPerm('view_oficina') || hasPerm('record_exit')) && (
            <RotasView user={user} company={company} syncTrigger={syncTrigger} />
          )}

          {activeTab === 'importar' && !isAuditor && (hasPerm('import_logsmart') || hasPerm('approve_import')) && <ImportView user={user} syncTrigger={syncTrigger} />}

          {activeTab === 'scanner' && !isAuditor && hasPerm('run_inventory') && (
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

          {activeTab === 'inventario' && !isAuditor && hasPerm('run_inventory') && (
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

          {activeTab === 'sucatas' && !isAuditor && (hasPerm('manage_scrap') || hasPerm('manage_fiscal')) && (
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

          {activeTab === 'saidas' && !isAuditor && hasPerm('record_exit') && (
            <ExitsView
              user={user}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('historico');
                setOpenRg(rg);
              }}
            />
          )}

          {activeTab === 'relatorios' && !isAuditor && (hasPerm('export_reports') || hasPerm('print_reports')) && (
            <ReportsView
              user={user}
              company={company}
              catalogs={catalogs}
              preselectedRgs={preselectedExportRgs}
              stockColumnsConfig={stockColumnsConfig}
            />
          )}

          {activeTab === 'diarias_admin' && isAdmin && (
            <AdminDiariasView company={company} syncTrigger={syncTrigger} />
          )}

          {safeActiveTab === 'configuracoes' && (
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
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className={`no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid ${isAuditor ? 'grid-cols-2' : isTecnico ? 'grid-cols-3' : 'grid-cols-5'} h-16`}>
        {(isAuditor
          ? [{ id: 'auditoria' as NavTab, label: 'Auditoria', icon: ClipboardList, visible: true }]
          : isTecnico
          ? [
              { id: 'oficina' as NavTab, label: 'Oficina', icon: Wrench, visible: hasPerm('view_oficina') },
              { id: 'configuracoes' as NavTab, label: 'Cores', icon: Settings, visible: true },
            ]
          : [
              { id: 'estoque' as NavTab, label: 'Estoque', icon: LayoutDashboard, visible: hasPerm('view_stock') },
              { id: 'scanner' as NavTab, label: 'Scanner', icon: ScanBarcode, visible: hasPerm('run_inventory') },
              { id: 'inventario' as NavTab, label: 'Inventário', icon: ClipboardCheck, visible: hasPerm('run_inventory') },
              { id: 'importar' as NavTab, label: 'Planilha', icon: FileSpreadsheet, visible: hasPerm('import_logsmart') || hasPerm('approve_import') },
            ]
        ).filter((item) => item.visible).map((item) => {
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
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
        {isTecnico || isAuditor ? (
          <button
            type="button"
            onClick={handleLogout}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-rose-600"
          >
            <LogOut className="w-5 h-5" />
            <span>Sair</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500"
          >
            <Menu className="w-5 h-5" />
            <span>Mais</span>
          </button>
        )}
      </nav>

      {/* Mobile More Drawer */}
      {mobileMoreOpen && !isTecnico && !isAuditor && (
        <div className="md:hidden fixed inset-0 z-40 bg-slate-950/50 flex items-end">
          <div className="w-full bg-white dark:bg-slate-900 rounded-t-2xl p-4 space-y-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-semibold text-sm">Módulos & Sistema</span>
              <button type="button" onClick={() => setMobileMoreOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowHomeHub(true);
                setMobileMoreOpen(false);
              }}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Home className="w-4 h-4 text-blue-600" />
              Tela Inicial (Módulos)
            </button>
            {[
              {
                id: 'rotas' as NavTab,
                label: 'Rotas & Logística (Ambev)',
                icon: Truck,
                visible: hasPerm('view_stock') || hasPerm('view_oficina') || hasPerm('record_exit'),
              },
              {
                id: 'auditoria' as NavTab,
                label: 'Auditoria Campo',
                icon: ClipboardList,
                visible: hasPerm('view_audit'),
              },
              {
                id: 'oficina' as NavTab,
                label: 'Oficina (Controle de OS)',
                icon: Wrench,
                visible: hasPerm('view_oficina'),
              },
              { id: 'sucatas' as NavTab, label: 'NF Retorno · Metalfrio', icon: Recycle, visible: hasPerm('manage_scrap') || hasPerm('manage_fiscal') },
              { id: 'saidas' as NavTab, label: 'Histórico de Saídas', icon: History, visible: hasPerm('record_exit') },
              {
                id: 'relatorios' as NavTab,
                label: 'Relatórios & PDF',
                icon: FileText,
                visible: hasPerm('export_reports') || hasPerm('print_reports'),
              },
              {
                id: 'diarias_admin' as NavTab,
                label: 'Diárias & Adiantamentos (Admin)',
                icon: Wallet,
                visible: isAdmin,
              },
              { id: 'configuracoes' as NavTab, label: 'Configurações, Wi-Fi & Backup', icon: Settings, visible: true },
            ]
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Icon className="w-4 h-4 text-blue-600" />
                    {item.label}
                  </button>
                );
              })}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <LogOut className="w-4 h-4" />
              Sair ({user.full_name})
            </button>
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
