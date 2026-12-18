import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportJsonSheetsToXlsx, exportJsonToXlsx, readSpreadsheetSheets } from '../lib/excelSafe';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Building2,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  FileSpreadsheet,
  Filter,
  GripVertical,
  LayoutGrid,
  LayoutList,
  Loader2,
  MapPin,
  PackageSearch,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  ROUTE_PRINT_COLUMNS as PRINT_COLUMNS,
  computeRouteRowBandFlags as computeRowBandFlags,
  filterAmbevOnlyRoutes,
  isLabasqueRoute,
  normalizeRouteContrato,
  renderAmbevPrintPngBlob,
} from '../lib/routePrintPng';
import type {
  AuthUser,
  CompanySettings,
  Equipment,
  LogisticsDailyNote,
  LogisticsPdv,
  LogisticsProduct,
  LogisticsRoute,
} from '../types';
import { RotaDiaPanel } from './RotaDiaPanel';
import { RotaKanbanBoard } from './RotaKanbanBoard';

interface RotasViewProps {
  user: AuthUser;
  company: CompanySettings;
  syncTrigger: number;
}

type SubTab = 'rotas' | 'dia' | 'print' | 'pdvs' | 'relatorios';
type PeriodMode = 'day' | 'month' | 'year' | 'all';
type TableMode = 'planilha' | 'resumo';
type RowColorMode = 'status' | 'pdv';

const ROUTE_STATUS_OPTIONS = [
  'AGENDADO',
  'EM ROTA',
  'EM ANDAMENTO',
  'CONCLUÍDO',
  'REAGENDADO',
  'PDV FECHADO',
  'Ñ AUTORIZ.',
  'CANCELADO',
] as const;

const MOV_OPTIONS = [
  { value: 'P', label: 'P — Instalação / Positivação' },
  { value: 'R', label: 'R — Recolha' },
] as const;

const CANAL_OPTIONS = ['ON', 'OFF'] as const;

const CONTRATO_OPTIONS = ['AMBEV', 'LABASQUE'] as const;

const CDD_OPTIONS = ['CDD BRASILIA', 'CDD GAMA'] as const;

const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysIso(iso: string, delta: number): string {
  const parts = iso.split('-').map(Number);
  const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateBr(iso: string): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function normalizeMovValue(raw: string): '' | 'P' | 'R' {
  const v = (raw || '').trim().toUpperCase();
  if (!v) return '';
  if (v.startsWith('R')) return 'R';
  if (v.startsWith('P')) return 'P';
  return '';
}

function canalToCdd(canal: string): string {
  const c = (canal || '').trim().toUpperCase();
  if (c === 'ON') return 'CDD BRASILIA';
  if (c === 'OFF') return 'CDD GAMA';
  return '';
}

function cddToCanal(cdd: string): string {
  const s = (cdd || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (s.includes('BRASILIA') || s.includes('BSB')) return 'ON';
  if (s.includes('GAMA')) return 'OFF';
  return '';
}

function normalizeCanalAndCdd(rawCanal: string, rawSolicitante: string): { canal: string; solicitante: string } {
  const cRaw = (rawCanal || '').trim().toUpperCase();
  const sRaw = (rawSolicitante || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();

  let canal = '';
  if (cRaw === 'ON' || cRaw.startsWith('ON ') || cRaw.includes('ON TRADE')) canal = 'ON';
  else if (cRaw === 'OFF' || cRaw.startsWith('OFF ') || cRaw.includes('OFF TRADE')) canal = 'OFF';

  let solicitante = '';
  if (sRaw.includes('BRASILIA') || sRaw.includes('BSB')) solicitante = 'CDD BRASILIA';
  else if (sRaw.includes('GAMA')) solicitante = 'CDD GAMA';

  if (canal && !solicitante) solicitante = canalToCdd(canal);
  else if (solicitante && !canal) canal = cddToCanal(solicitante);

  return { canal, solicitante };
}

function normalizeStatusKey(status: string): string {
  const s = (status || '').trim().toUpperCase();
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

function statusBadgeStyle(status: string): string {
  const norm = normalizeStatusKey(status);
  switch (norm) {
    case 'CONCLUÍDO':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700';
    case 'EM ROTA':
      return 'bg-sky-50 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-700';
    case 'EM ANDAMENTO':
      return 'bg-blue-50 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-700';
    case 'AGENDADO':
      return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
    case 'REAGENDADO':
      return 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700';
    case 'PDV FECHADO':
      return 'bg-orange-50 text-orange-900 border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-700';
    case 'Ñ AUTORIZ.':
      return 'bg-purple-50 text-purple-900 border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700';
    case 'CANCELADO':
      return 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-700';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function getRowSurfaceClass(status: string, isNok: boolean, isBlue: boolean, colorMode: RowColorMode): string {
  if (isNok) {
    return 'bg-red-200/95 dark:bg-red-950/80 text-red-950 dark:text-red-100';
  }
  if (colorMode === 'pdv') {
    return isBlue ? 'bg-[#DBEAFE] dark:bg-sky-950/45' : 'bg-white dark:bg-slate-900';
  }
  const norm = normalizeStatusKey(status);
  switch (norm) {
    case 'CONCLUÍDO':
      return 'bg-emerald-100/75 dark:bg-emerald-950/40';
    case 'CANCELADO':
      return 'bg-rose-100/80 dark:bg-rose-950/45';
    case 'Ñ AUTORIZ.':
      return 'bg-purple-100/75 dark:bg-purple-950/40';
    case 'PDV FECHADO':
      return 'bg-orange-100/75 dark:bg-orange-950/40';
    case 'REAGENDADO':
      return 'bg-amber-100/75 dark:bg-amber-950/40';
    case 'EM ROTA':
      return 'bg-sky-100/80 dark:bg-sky-950/45';
    case 'EM ANDAMENTO':
      return 'bg-blue-100/70 dark:bg-blue-950/40';
    case 'AGENDADO':
    default:
      return 'bg-white dark:bg-slate-900';
  }
}

function excelCellToIsoDate(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    const utcMs = Math.round((val - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const br = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (br) {
    const d = br[1].padStart(2, '0');
    const m = br[2].padStart(2, '0');
    const y = br[3].length === 2 ? `20${br[3]}` : br[3];
    return `${y}-${m}-${d}`;
  }
  return '';
}

function normHeader(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

type RouteDraft = Omit<LogisticsRoute, 'id' | 'sort_order' | 'created_by' | 'updated_by' | 'created_at' | 'updated_at'> & {
  id?: number;
  is_nok: number;
  savePdv: boolean;
};

const BLANK_ROUTE_DRAFT = (): RouteDraft => ({
  previsao: todayIso(),
  num_chamado: '',
  canal: '',
  mov: '',
  cliente: '',
  cod_pdv: '',
  setor: '',
  prod: '',
  descricao: '',
  cidade_bairro: '',
  rg: '',
  obs_plus: '',
  nf: '',
  abertura: '',
  solicitante: '',
  data_venc: '',
  status: 'AGENDADO',
  contrato: 'AMBEV',
  is_nok: 0,
  savePdv: true,
});

const EMPTY_PDV: LogisticsPdv = {
  cod_pdv: '',
  cliente: '',
  cidade_bairro: '',
  setor: '',
  canal: 'ON',
  solicitante: 'CDD BRASILIA',
  endereco: '',
  observacoes: '',
  updated_by: '',
  updated_at: '',
};

export const RotasView: React.FC<RotasViewProps> = ({ user, syncTrigger }) => {
  const [subTab, setSubTab] = useState<SubTab>('dia');
  const [tableMode, setTableMode] = useState<TableMode>('planilha');
  const [rotasViewLayout, setRotasViewLayout] = useState<'default' | 'kanban'>(() => {
    try {
      return localStorage.getItem('tec_rotas_view_layout_v1') === 'kanban' ? 'kanban' : 'default';
    } catch {
      return 'default';
    }
  });
  const handleSelectRotasViewLayout = (layout: 'default' | 'kanban') => {
    setRotasViewLayout(layout);
    try {
      localStorage.setItem('tec_rotas_view_layout_v1', layout);
    } catch {
      // ignore
    }
  };
  const [rowColorMode, setRowColorMode] = useState<RowColorMode>('status');
  const [routes, setRoutes] = useState<LogisticsRoute[]>([]);
  const [pdvs, setPdvs] = useState<LogisticsPdv[]>([]);
  const [products, setProducts] = useState<LogisticsProduct[]>([]);
  const [dailyNotes, setDailyNotes] = useState<LogisticsDailyNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const hasLoadedRef = useRef(false);

  // Filters & collapsible Map state (collapsed by default)
  const now = new Date();
  const [periodMode, setPeriodMode] = useState<PeriodMode>('day');
  const [selectedDay, setSelectedDay] = useState<string>(todayIso());
  const [diaDate, setDiaDate] = useState<string>(todayIso());
  const [selectedMonth, setSelectedMonth] = useState<string>(String(now.getMonth() + 1).padStart(2, '0'));
  const [selectedYear, setSelectedYear] = useState<string>(String(now.getFullYear()));
  const [searchText, setSearchText] = useState('');
  const [searchScope, setSearchScope] = useState<'auto' | 'period'>('auto');
  const [statusFilter, setStatusFilter] = useState('');
  const [movFilter, setMovFilter] = useState('');
  const [solicitanteFilter, setSolicitanteFilter] = useState('');
  const [contratoFilter, setContratoFilter] = useState<'' | 'AMBEV' | 'LABASQUE'>('');
  const [nokOnlyFilter, setNokOnlyFilter] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState<number>(150);

  // Print Ambev specific controls
  const [printDateMode, setPrintDateMode] = useState<'day' | 'period'>('day');
  const [printDate, setPrintDate] = useState<string>(todayIso());
  const [printHideCancelled, setPrintHideCancelled] = useState<boolean>(true);
  const [printExcludedIds, setPrintExcludedIds] = useState<Set<number>>(new Set());
  const [exportingPng, setExportingPng] = useState(false);

  // Drag & Reorder state
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);

  // Bulk selection & mass date/status/NOK editing state
  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<number>>(new Set());
  const [bulkTargetDate, setBulkTargetDate] = useState<string>(() => addDaysIso(todayIso(), 1));
  const [bulkTargetStatus, setBulkTargetStatus] = useState<string>('');
  const [bulkTargetContrato, setBulkTargetContrato] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Spreadsheet inline editing state (newRowDraft starts 100% blank — never copies above row)
  const [inlineEdits, setInlineEdits] = useState<Record<number, Partial<LogisticsRoute>>>({});
  const [savingRowIds, setSavingRowIds] = useState<Set<number>>(new Set());
  const [newRowDraft, setNewRowDraft] = useState<RouteDraft>(() => BLANK_ROUTE_DRAFT());
  const [savingNewRow, setSavingNewRow] = useState(false);
  const [inlineRgBusyId, setInlineRgBusyId] = useState<number | 'new' | null>(null);
  const [copiedClientKey, setCopiedClientKey] = useState<string | null>(null);

  const handleCopyClientPdv = async (key: string, cliente?: string, codPdv?: string) => {
    const text = [(cliente || '').trim(), (codPdv || '').trim()].filter(Boolean).join(' ');
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedClientKey(key);
      window.setTimeout(() => {
        setCopiedClientKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      showBanner('error', 'Não foi possível copiar para a área de transferência.');
    }
  };

  // Route Modal state
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [isDuplicatingRoute, setIsDuplicatingRoute] = useState(false);
  const [draft, setDraft] = useState<RouteDraft>(() => BLANK_ROUTE_DRAFT());
  const [savingRoute, setSavingRoute] = useState(false);
  const [useRgLookup, setUseRgLookup] = useState(false);
  const [rgSearching, setRgSearching] = useState(false);
  const [rgMatchInfo, setRgMatchInfo] = useState<string | null>(null);
  const [pdvMatchInfo, setPdvMatchInfo] = useState<string | null>(null);

  // PDV Modal state
  const [pdvSearch, setPdvSearch] = useState('');
  const [pdvModalOpen, setPdvModalOpen] = useState(false);
  const [pdvDraft, setPdvDraft] = useState<LogisticsPdv>(EMPTY_PDV);
  const [savingPdv, setSavingPdv] = useState(false);

  // Confirm delete modal
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { kind: 'route'; item: LogisticsRoute }
    | { kind: 'pdv'; item: LogisticsPdv }
    | null
  >(null);

  // Import Excel modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [importPreview, setImportPreview] = useState<{
    fileName: string;
    sheets: string[];
    rows: Array<Record<string, string | number>>;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canWrite =
    user.role === 'ADMINISTRADOR' ||
    user.role === 'SUPERVISOR' ||
    user.permissions.some((p) => ['edit_stock', 'create_stock', 'edit_os', 'create_os', 'record_exit'].includes(p));

  const showBanner = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
  }, []);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(t);
  }, [banner]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setVisibleLimit(150);
  }, [periodMode, selectedDay, selectedMonth, selectedYear, searchText, searchScope, statusFilter, movFilter, solicitanteFilter, contratoFilter, nokOnlyFilter]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [routesRes, pdvsRes, prodsRes, notesRes] = await Promise.all([
        apiFetch<{ routes: LogisticsRoute[] }>('/api/routes'),
        apiFetch<{ pdvs: LogisticsPdv[] }>('/api/routes/pdvs'),
        apiFetch<{ products: LogisticsProduct[] }>('/api/routes/products'),
        apiFetch<{ notes: LogisticsDailyNote[] }>('/api/routes/daily-notes').catch(() => ({ notes: [] })),
      ]);
      hasLoadedRef.current = true;
      setRoutes(routesRes.routes || []);
      setPdvs(pdvsRes.pdvs || []);
      setProducts(prodsRes.products || []);
      setDailyNotes(notesRes.notes || []);
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao carregar dados de rotas.');
    } finally {
      setLoading(false);
    }
  }, [showBanner]);

  useEffect(() => {
    void loadData(hasLoadedRef.current);
  }, [loadData, syncTrigger]);

  // Fast map of PDVs by normalized cod_pdv
  const pdvMap = useMemo(() => {
    const m = new Map<string, LogisticsPdv>();
    for (const p of pdvs) {
      m.set(p.cod_pdv.trim().toUpperCase(), p);
    }
    return m;
  }, [pdvs]);

  // Multi-description map: PROD. code -> ordered list of descriptions (most frequent first).
  // Exception: Chopeira (128807) is standardized exclusively to "CHOPEIRA F. BALCÃO".
  const prodDescriptionsMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of products) {
      const key = (p.prod_code || '').trim().toUpperCase();
      const rawDesc = (p.descricao || '').trim();
      if (!key || key === '*' || key === '-') continue;
      if (key === '128807') {
        m.set('128807', ['CHOPEIRA F. BALCÃO']);
        continue;
      }
      if (!rawDesc || rawDesc === '*') continue;
      const list = m.get(key) || [];
      if (!list.some((d) => d.toUpperCase() === rawDesc.toUpperCase())) {
        list.push(rawDesc);
        m.set(key, list);
      }
    }
    if (!m.has('128807')) {
      m.set('128807', ['CHOPEIRA F. BALCÃO']);
    }
    return m;
  }, [products]);

  // Primary (most common) PROD. code -> DESCRIÇÃO fallback map
  const prodMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const [code, descs] of prodDescriptionsMap.entries()) {
      if (descs.length > 0) m.set(code, descs[0]);
    }
    return m;
  }, [prodDescriptionsMap]);

  // Unique product code catalog with all linked descriptions for datalists & pickers
  const uniqueProdCatalog = useMemo(() => {
    const entries: Array<{ prod_code: string; primaryDesc: string; descriptions: string[] }> = [];
    for (const [prod_code, descriptions] of prodDescriptionsMap.entries()) {
      if (descriptions.length === 0) continue;
      entries.push({ prod_code, primaryDesc: descriptions[0], descriptions });
    }
    entries.sort((a, b) => a.prod_code.localeCompare(b.prod_code));
    return entries;
  }, [prodDescriptionsMap]);

  // All distinct known descriptions for free-typing autocomplete when PROD. is blank
  const allKnownDescriptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const descs of prodDescriptionsMap.values()) {
      for (const d of descs) {
        const k = d.toUpperCase();
        if (!seen.has(k)) {
          seen.add(k);
          list.push(d);
        }
      }
    }
    return list.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [prodDescriptionsMap]);

  const resolveLinkedDescription = (rawProd: string, currentDesc: string): string | undefined => {
    const code = rawProd.trim().toUpperCase();
    if (!code) return undefined;
    if (code === '128807') return 'CHOPEIRA F. BALCÃO';
    const descs = prodDescriptionsMap.get(code);
    if (!descs || descs.length === 0) return undefined;
    const curNorm = currentDesc.trim().toUpperCase();
    if (curNorm && descs.some((d) => d.toUpperCase() === curNorm)) {
      return currentDesc;
    }
    return descs[0];
  };

  // Dynamic years for filter
  const availableYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    for (const r of routes) {
      if (r.previsao && /^\d{4}/.test(r.previsao)) {
        years.add(r.previsao.slice(0, 4));
      }
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [routes]);

  const dailyNoteByDate = useMemo(() => {
    const m = new Map<string, LogisticsDailyNote>();
    for (const n of dailyNotes) {
      if (n.route_date) m.set(n.route_date, n);
    }
    return m;
  }, [dailyNotes]);

  const isHistoricalSearchActive = Boolean(searchText.trim()) && searchScope === 'auto' && subTab === 'rotas';

  // Filtered routes for main view & reports (supports historical search across dates & daily notes)
  const filteredRoutes = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const matched = routes.filter((r) => {
      if (!isHistoricalSearchActive) {
        if (periodMode === 'day' && selectedDay) {
          if (r.previsao !== selectedDay) return false;
        } else if (periodMode === 'month' && selectedYear && selectedMonth) {
          if (!r.previsao.startsWith(`${selectedYear}-${selectedMonth}`)) return false;
        } else if (periodMode === 'year' && selectedYear) {
          if (!r.previsao.startsWith(`${selectedYear}-`)) return false;
        }
      }

      if (statusFilter && normalizeStatusKey(r.status) !== normalizeStatusKey(statusFilter)) return false;
      if (movFilter && normalizeMovValue(r.mov) !== movFilter) return false;
      if (contratoFilter && normalizeRouteContrato(r.contrato) !== contratoFilter) return false;
      if (nokOnlyFilter && !r.is_nok) return false;
      if (solicitanteFilter) {
        const norm = normalizeCanalAndCdd(r.canal, r.solicitante);
        if (norm.solicitante !== solicitanteFilter) return false;
      }

      if (q) {
        const dayNote = r.previsao ? dailyNoteByDate.get(r.previsao) : undefined;
        const hay = [
          r.previsao,
          formatDateBr(r.previsao),
          r.num_chamado,
          r.canal,
          normalizeRouteContrato(r.contrato),
          r.mov,
          r.cliente,
          r.cod_pdv,
          r.setor,
          r.prod,
          r.descricao,
          r.cidade_bairro,
          r.rg,
          r.solicitante,
          r.obs_plus,
          r.nf,
          r.status,
          r.is_nok ? 'nok' : '',
          dayNote?.motorista || '',
          dayNote?.ajudante || '',
          dayNote?.veiculo || '',
          dayNote?.observacao_geral || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (isHistoricalSearchActive) {
      return [...matched].sort((a, b) => {
        const cmp = (b.previsao || '').localeCompare(a.previsao || '');
        if (cmp !== 0) return cmp;
        return (a.sort_order ?? a.id) - (b.sort_order ?? b.id);
      });
    }
    return matched;
  }, [
    routes,
    isHistoricalSearchActive,
    periodMode,
    selectedDay,
    selectedMonth,
    selectedYear,
    statusFilter,
    movFilter,
    solicitanteFilter,
    contratoFilter,
    nokOnlyFilter,
    searchText,
    dailyNoteByDate,
  ]);

  const diaRoutes = useMemo(
    () => routes.filter((r) => r.previsao === diaDate),
    [routes, diaDate]
  );

  const visibleRoutes = useMemo(() => filteredRoutes.slice(0, visibleLimit), [filteredRoutes, visibleLimit]);

  // Band flags for Tab 1 (Programação de Rota)
  const filteredBandFlags = useMemo(() => computeRowBandFlags(visibleRoutes), [visibleRoutes]);

  // Rows eligible for Print / Impressão — PRESERVES EXACT USER MANUAL ORDER!
  // Note: LABASQUE rows are shown in DOM / window.print(), but NEVER included in automated PNG prints!
  const printCandidateRows = useMemo(() => {
    const base =
      printDateMode === 'day'
        ? routes.filter((r) => {
            if (printDate && r.previsao !== printDate) return false;
            if (solicitanteFilter) {
              const norm = normalizeCanalAndCdd(r.canal, r.solicitante);
              if (norm.solicitante !== solicitanteFilter) return false;
            }
            if (movFilter && normalizeMovValue(r.mov) !== movFilter) return false;
            return true;
          })
        : filteredRoutes;

    return base.filter((r) => {
      if (!printHideCancelled) return true;
      return normalizeStatusKey(r.status) !== 'CANCELADO';
    });
  }, [routes, filteredRoutes, printDateMode, printDate, solicitanteFilter, movFilter, printHideCancelled]);

  const printActiveRows = useMemo(
    () => printCandidateRows.filter((r) => !printExcludedIds.has(r.id)),
    [printCandidateRows, printExcludedIds]
  );

  // Automated PNG / 10-col Ambev Excel ONLY ever sees AMBEV rows (never LABASQUE)
  const printActiveAmbevRows = useMemo(() => filterAmbevOnlyRoutes(printActiveRows), [printActiveRows]);
  const printLabasqueCount = useMemo(
    () => printActiveRows.filter((r) => isLabasqueRoute(r)).length,
    [printActiveRows]
  );

  // Band flags for Tab 2 (Print Preview) — computed on active rows so excluded rows don't shift colors!
  const printRowBandById = useMemo(() => {
    const flags = computeRowBandFlags(printActiveRows);
    const map = new Map<number, boolean>();
    printActiveRows.forEach((r, idx) => map.set(r.id, flags[idx]));
    return map;
  }, [printActiveRows]);

  // Reorder helper (works for drag-and-drop AND Up/Down buttons in both Tab 1 & Tab 2)
  const persistReorderedSubset = useCallback(
    async (visibleList: LogisticsRoute[], fromIdx: number, toIdx: number) => {
      if (!canWrite) return;
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= visibleList.length || toIdx >= visibleList.length) {
        return;
      }

      const reorderedVisible = [...visibleList];
      const [moved] = reorderedVisible.splice(fromIdx, 1);
      reorderedVisible.splice(toIdx, 0, moved);

      // Re-insert the reordered visible items into the exact slots they occupied in `routes`
      const visibleIdSet = new Set(visibleList.map((r) => r.id));
      let ptr = 0;
      const nextRoutes = routes.map((r) => (visibleIdSet.has(r.id) ? reorderedVisible[ptr++] : r));

      setRoutes(nextRoutes);
      setReordering(true);
      try {
        await apiFetch('/api/routes/reorder', {
          method: 'PUT',
          body: JSON.stringify({ orderedIds: nextRoutes.map((r) => r.id) }),
        });
      } catch (err) {
        showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar ordem das linhas.');
        await loadData();
      } finally {
        setReordering(false);
      }
    },
    [canWrite, routes, showBanner, loadData]
  );

  const handleMoveRowStep = (visibleList: LogisticsRoute[], index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= visibleList.length) return;
    void persistReorderedSubset(visibleList, index, targetIdx);
  };

  const handleRowDrop = (visibleList: LogisticsRoute[], targetId: number) => {
    if (draggingId === null || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = visibleList.findIndex((r) => r.id === draggingId);
    const toIdx = visibleList.findIndex((r) => r.id === targetId);
    setDraggingId(null);
    setDragOverId(null);
    if (fromIdx >= 0 && toIdx >= 0) {
      void persistReorderedSubset(visibleList, fromIdx, toIdx);
    }
  };

  // Spreadsheet Inline Edit Helpers
  const getInlineRow = (item: LogisticsRoute): LogisticsRoute => {
    const patch = inlineEdits[item.id];
    return patch ? { ...item, ...patch } : item;
  };

  const setInlinePatch = (id: number, patch: Partial<LogisticsRoute>) => {
    setInlineEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }));
  };

  const commitInlineRow = async (item: LogisticsRoute, extraPatch?: Partial<LogisticsRoute>) => {
    if (!canWrite) return;
    const pending = { ...(inlineEdits[item.id] || {}), ...(extraPatch || {}) };
    if (Object.keys(pending).length === 0) return;

    const merged: LogisticsRoute = { ...item, ...pending };
    // Optimistically update routes
    setRoutes((prev) => prev.map((r) => (r.id === item.id ? merged : r)));
    setInlineEdits((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });

    setSavingRowIds((prev) => new Set(prev).add(item.id));
    try {
      const res = await apiFetch<{ ok: boolean; route?: LogisticsRoute }>(`/api/routes/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          previsao: merged.previsao,
          num_chamado: merged.num_chamado,
          canal: merged.canal,
          mov: normalizeMovValue(merged.mov),
          cliente: merged.cliente,
          cod_pdv: merged.cod_pdv,
          setor: merged.setor,
          prod: merged.prod,
          descricao: merged.descricao,
          cidade_bairro: merged.cidade_bairro,
          rg: merged.rg,
          solicitante: merged.solicitante,
          status: normalizeStatusKey(merged.status),
          contrato: normalizeRouteContrato(merged.contrato),
          is_nok: merged.is_nok ? 1 : 0,
          savePdv: true,
        }),
      });
      if (res.route) {
        setRoutes((prev) => prev.map((r) => (r.id === item.id ? res.route! : r)));
      }
      // Refresh PDV map quietly if cod_pdv was edited
      if (pending.cod_pdv || pending.cliente || pending.cidade_bairro) {
        const pdvsRes = await apiFetch<{ pdvs: LogisticsPdv[] }>('/api/routes/pdvs');
        setPdvs(pdvsRes.pdvs || []);
      }
      if (pending.prod || pending.descricao) {
        const prodsRes = await apiFetch<{ products: LogisticsProduct[] }>('/api/routes/products');
        setProducts(prodsRes.products || []);
      }
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar linha.');
      await loadData();
    } finally {
      setSavingRowIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const handleToggleNok = async (item: LogisticsRoute, checked: boolean) => {
    if (!canWrite) return;
    const nextVal = checked ? 1 : 0;
    setRoutes((prev) => prev.map((r) => (r.id === item.id ? { ...r, is_nok: nextVal } : r)));
    try {
      await apiFetch(`/api/routes/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_nok: nextVal, savePdv: false }),
      });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao atualizar marcação NOK.');
      await loadData();
    }
  };

  const handleInlinePdvChange = (item: LogisticsRoute, rawCod: string) => {
    const clean = rawCod.toUpperCase();
    const matched = pdvMap.get(clean.trim());
    if (matched) {
      const norm = normalizeCanalAndCdd(matched.canal, matched.solicitante);
      setInlinePatch(item.id, {
        cod_pdv: clean,
        cliente: matched.cliente || getInlineRow(item).cliente,
        cidade_bairro: matched.cidade_bairro || getInlineRow(item).cidade_bairro,
        setor: matched.setor || getInlineRow(item).setor,
        canal: norm.canal || getInlineRow(item).canal,
        solicitante: norm.solicitante || getInlineRow(item).solicitante,
      });
    } else {
      setInlinePatch(item.id, { cod_pdv: clean });
    }
  };

  const handleInlineProdChange = (item: LogisticsRoute, rawProd: string) => {
    const currentDesc = getInlineRow(item).descricao || '';
    const linkedDesc = resolveLinkedDescription(rawProd, currentDesc);
    if (linkedDesc !== undefined) {
      setInlinePatch(item.id, { prod: rawProd, descricao: linkedDesc });
    } else {
      setInlinePatch(item.id, { prod: rawProd });
    }
  };

  const handleInlineRgLookup = async (target: 'new' | LogisticsRoute) => {
    const code = (target === 'new' ? newRowDraft.rg : getInlineRow(target).rg).trim();
    if (!code) {
      showBanner('info', 'Digite o RG na célula antes de clicar na lupa para buscar no estoque.');
      return;
    }
    setInlineRgBusyId(target === 'new' ? 'new' : target.id);
    try {
      const res = await apiFetch<{ found: boolean; equipment?: Equipment }>(
        `/api/scanner/lookup?code=${encodeURIComponent(code)}`
      );
      if (res.found && res.equipment) {
        const eq = res.equipment;
        const descParts = [eq.logomarca, eq.modelo, eq.voltagem].filter((x) => Boolean(x && x.trim()));
        const generatedDesc = descParts.join(' ') || eq.descricao || '';
        if (target === 'new') {
          setNewRowDraft((prev) => ({
            ...prev,
            rg: eq.rg || prev.rg,
            prod: eq.etiqueta || prev.prod,
            descricao: generatedDesc || prev.descricao,
          }));
        } else {
          const patch: Partial<LogisticsRoute> = {
            rg: eq.rg || getInlineRow(target).rg,
            prod: eq.etiqueta || getInlineRow(target).prod,
            descricao: generatedDesc || getInlineRow(target).descricao,
          };
          setInlinePatch(target.id, patch);
          await commitInlineRow(target, patch);
        }
        showBanner('success', `RG ${eq.rg} localizado no estoque — produto preenchido.`);
      } else {
        showBanner('info', `RG "${code}" não encontrado no estoque — você pode digitar o produto livremente.`);
      }
    } catch {
      showBanner('error', 'Não foi possível consultar o estoque agora.');
    } finally {
      setInlineRgBusyId(null);
    }
  };

  const handleNewRowPdvChange = (rawCod: string) => {
    const clean = rawCod.toUpperCase();
    const matched = pdvMap.get(clean.trim());
    if (matched) {
      const norm = normalizeCanalAndCdd(matched.canal, matched.solicitante);
      setNewRowDraft((prev) => ({
        ...prev,
        cod_pdv: clean,
        cliente: matched.cliente || prev.cliente,
        cidade_bairro: matched.cidade_bairro || prev.cidade_bairro,
        setor: matched.setor || prev.setor,
        canal: norm.canal || prev.canal,
        solicitante: norm.solicitante || prev.solicitante,
      }));
    } else {
      setNewRowDraft((prev) => ({ ...prev, cod_pdv: clean }));
    }
  };

  const handleNewRowProdChange = (rawProd: string) => {
    setNewRowDraft((prev) => {
      const linkedDesc = resolveLinkedDescription(rawProd, prev.descricao || '');
      return {
        ...prev,
        prod: rawProd,
        descricao: linkedDesc !== undefined ? linkedDesc : prev.descricao,
      };
    });
  };

  const handleCreateInlineRow = async () => {
    if (!canWrite || savingNewRow) return;
    if (
      !newRowDraft.cliente.trim() &&
      !newRowDraft.num_chamado.trim() &&
      !newRowDraft.cod_pdv.trim() &&
      !newRowDraft.rg.trim() &&
      !newRowDraft.descricao.trim()
    ) {
      showBanner('error', 'Preencha ao menos o Cód. PDV, Cliente, Nº do Chamado, RG ou Descrição na nova linha.');
      return;
    }
    setSavingNewRow(true);
    try {
      const norm = normalizeCanalAndCdd(newRowDraft.canal, newRowDraft.solicitante);
      await apiFetch('/api/routes', {
        method: 'POST',
        body: JSON.stringify({
          ...newRowDraft,
          canal: norm.canal,
          solicitante: norm.solicitante,
          mov: normalizeMovValue(newRowDraft.mov),
          contrato: normalizeRouteContrato(newRowDraft.contrato),
          is_nok: newRowDraft.is_nok ? 1 : 0,
          savePdv: true,
        }),
      });
      // Reset 100% blank — NEVER copy any field from the row just saved
      setNewRowDraft(BLANK_ROUTE_DRAFT());
      showBanner('success', 'Nova linha adicionada à rota.');
      await loadData();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao adicionar linha.');
    } finally {
      setSavingNewRow(false);
    }
  };

  // KPI metrics for current filtered set
  const kpis = useMemo(() => {
    const total = filteredRoutes.length;
    let concluded = 0;
    let inProgress = 0;
    let pCount = 0;
    let rCount = 0;
    let incidents = 0;
    let nokCount = 0;
    for (const r of filteredRoutes) {
      const st = normalizeStatusKey(r.status);
      if (st === 'CONCLUÍDO') concluded++;
      else if (st === 'EM ROTA' || st === 'EM ANDAMENTO' || st === 'AGENDADO') inProgress++;
      else if (st === 'CANCELADO' || st === 'Ñ AUTORIZ.' || st === 'PDV FECHADO' || st === 'REAGENDADO') incidents++;

      if (r.is_nok) nokCount++;
      const mv = normalizeMovValue(r.mov);
      if (mv === 'P') pCount++;
      else if (mv === 'R') rCount++;
    }
    const rate = total > 0 ? Math.round((concluded / total) * 100) : 0;
    return { total, concluded, inProgress, pCount, rCount, incidents, nokCount, rate };
  }, [filteredRoutes]);

  // Monthly breakdown for Reports tab
  const monthlyReport = useMemo(() => {
    const rows = Array.from({ length: 12 }, (_, idx) => ({
      monthIdx: idx,
      label: MONTH_NAMES[idx],
      concluido: 0,
      cancelado: 0,
      nAutoriz: 0,
      pdvFechado: 0,
      reagendado: 0,
      emAndamento: 0,
      agendado: 0,
      emRota: 0,
      outros: 0,
      total: 0,
      pCount: 0,
      rCount: 0,
    }));

    const baseForMonthly =
      periodMode === 'year' || periodMode === 'all'
        ? filteredRoutes
        : routes.filter((r) => r.previsao.startsWith(`${selectedYear}-`));

    for (const r of baseForMonthly) {
      const mStr = r.previsao?.slice(5, 7);
      const mIdx = Number(mStr) - 1;
      if (Number.isNaN(mIdx) || mIdx < 0 || mIdx > 11) continue;
      const bucket = rows[mIdx];
      bucket.total++;
      const st = normalizeStatusKey(r.status);
      if (st === 'CONCLUÍDO') bucket.concluido++;
      else if (st === 'CANCELADO') bucket.cancelado++;
      else if (st === 'Ñ AUTORIZ.') bucket.nAutoriz++;
      else if (st === 'PDV FECHADO') bucket.pdvFechado++;
      else if (st === 'REAGENDADO') bucket.reagendado++;
      else if (st === 'EM ANDAMENTO') bucket.emAndamento++;
      else if (st === 'AGENDADO') bucket.agendado++;
      else if (st === 'EM ROTA') bucket.emRota++;
      else bucket.outros++;

      const mv = normalizeMovValue(r.mov);
      if (mv === 'P') bucket.pCount++;
      else if (mv === 'R') bucket.rCount++;
    }

    const totals = rows.reduce(
      (acc, m) => ({
        concluido: acc.concluido + m.concluido,
        cancelado: acc.cancelado + m.cancelado,
        nAutoriz: acc.nAutoriz + m.nAutoriz,
        pdvFechado: acc.pdvFechado + m.pdvFechado,
        reagendado: acc.reagendado + m.reagendado,
        emAndamento: acc.emAndamento + m.emAndamento,
        agendado: acc.agendado + m.agendado,
        emRota: acc.emRota + m.emRota,
        outros: acc.outros + m.outros,
        total: acc.total + m.total,
        pCount: acc.pCount + m.pCount,
        rCount: acc.rCount + m.rCount,
      }),
      {
        concluido: 0,
        cancelado: 0,
        nAutoriz: 0,
        pdvFechado: 0,
        reagendado: 0,
        emAndamento: 0,
        agendado: 0,
        emRota: 0,
        outros: 0,
        total: 0,
        pCount: 0,
        rCount: 0,
      }
    );

    return { rows, totals };
  }, [filteredRoutes, routes, periodMode, selectedYear]);

  const bySolicitanteReport = useMemo(() => {
    const map = new Map<string, { name: string; total: number; concluded: number; pCount: number; rCount: number }>();
    for (const r of filteredRoutes) {
      const norm = normalizeCanalAndCdd(r.canal, r.solicitante);
      const key = norm.solicitante || (r.solicitante || 'Não informado').trim() || 'Não informado';
      const entry = map.get(key) || { name: key, total: 0, concluded: 0, pCount: 0, rCount: 0 };
      entry.total++;
      if (normalizeStatusKey(r.status) === 'CONCLUÍDO') entry.concluded++;
      const mv = normalizeMovValue(r.mov);
      if (mv === 'P') entry.pCount++;
      if (mv === 'R') entry.rCount++;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredRoutes]);

  const topCidadesReport = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of filteredRoutes) {
      const key = (r.cidade_bairro || 'Não informado').trim().toUpperCase() || 'NÃO INFORMADO';
      map.set(key, (map.get(key) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [filteredRoutes]);

  // Filtered PDVs for PDV registry tab
  const filteredPdvs = useMemo(() => {
    const q = pdvSearch.trim().toLowerCase();
    if (!q) return pdvs;
    return pdvs.filter((p) =>
      [p.cod_pdv, p.cliente, p.cidade_bairro, p.setor, p.canal, p.solicitante, p.endereco]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [pdvs, pdvSearch]);

  const todayRoutesCount = useMemo(() => {
    const t = todayIso();
    return routes.filter((r) => r.previsao === t).length;
  }, [routes]);

  const handleBulkUpdateRoutes = useCallback(
    async (
      ids: number[],
      payload: { previsao?: string; status?: string; contrato?: 'AMBEV' | 'LABASQUE'; is_nok?: number }
    ): Promise<boolean> => {
      if (!canWrite || ids.length === 0) return false;
      try {
        const res = await apiFetch<{ ok: boolean; updated: number }>('/api/routes/bulk', {
          method: 'PUT',
          body: JSON.stringify({ ids, ...payload }),
        });
        const details: string[] = [];
        if (payload.previsao) details.push(`nova data ${formatDateBr(payload.previsao)}`);
        if (payload.status) details.push(`status ${payload.status}`);
        if (payload.contrato) details.push(`contrato ${payload.contrato}`);
        if (payload.is_nok !== undefined) details.push(payload.is_nok ? 'NOK marcado' : 'NOK removido');
        showBanner('success', `${res.updated} chamado(s) atualizado(s) em massa (${details.join(' · ')}).`);
        await loadData();
        return true;
      } catch (err) {
        showBanner('error', err instanceof Error ? err.message : 'Erro ao atualizar chamados em massa.');
        return false;
      }
    },
    [canWrite, showBanner, loadData]
  );

  const handleUpdateObsPlus = useCallback(
    async (item: LogisticsRoute, nextObs: string) => {
      if (!canWrite) return;
      setRoutes((prev) => prev.map((r) => (r.id === item.id ? { ...r, obs_plus: nextObs } : r)));
      try {
        await apiFetch(`/api/routes/${item.id}`, {
          method: 'PUT',
          body: JSON.stringify({ obs_plus: nextObs, savePdv: false }),
        });
      } catch (err) {
        showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar observação da parada.');
        await loadData();
      }
    },
    [canWrite, showBanner, loadData]
  );

  const toggleSelectRouteId = (id: number) => {
    setSelectedRouteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisibleRoutes = () => {
    if (visibleRoutes.length > 0 && visibleRoutes.every((r) => selectedRouteIds.has(r.id))) {
      setSelectedRouteIds(new Set());
    } else {
      setSelectedRouteIds(new Set(visibleRoutes.map((r) => r.id)));
    }
  };

  const applyMainBulkDate = async (dateOverride?: string) => {
    const target = (dateOverride || bulkTargetDate).trim();
    if (!target) {
      showBanner('error', 'Escolha a nova data antes de aplicar em massa.');
      return;
    }
    setBulkBusy(true);
    const ok = await handleBulkUpdateRoutes(Array.from(selectedRouteIds), { previsao: target });
    setBulkBusy(false);
    if (ok) setSelectedRouteIds(new Set());
  };

  const applyMainBulkStatus = async () => {
    if (!bulkTargetStatus) {
      showBanner('error', 'Selecione um status para aplicar em massa.');
      return;
    }
    setBulkBusy(true);
    const ok = await handleBulkUpdateRoutes(Array.from(selectedRouteIds), { status: bulkTargetStatus });
    setBulkBusy(false);
    if (ok) {
      setSelectedRouteIds(new Set());
      setBulkTargetStatus('');
    }
  };

  const applyMainBulkNok = async (nokFlag: 0 | 1) => {
    setBulkBusy(true);
    const ok = await handleBulkUpdateRoutes(Array.from(selectedRouteIds), { is_nok: nokFlag });
    setBulkBusy(false);
    if (ok) setSelectedRouteIds(new Set());
  };

  const applyMainBulkContrato = async () => {
    if (!bulkTargetContrato) {
      showBanner('error', 'Selecione um contrato para aplicar em massa.');
      return;
    }
    setBulkBusy(true);
    const ok = await handleBulkUpdateRoutes(Array.from(selectedRouteIds), {
      contrato: normalizeRouteContrato(bulkTargetContrato),
    });
    setBulkBusy(false);
    if (ok) {
      setSelectedRouteIds(new Set());
      setBulkTargetContrato('');
    }
  };

  // Handlers: Route Modal
  const openNewRouteModal = () => {
    setDraft(BLANK_ROUTE_DRAFT());
    setIsDuplicatingRoute(false);
    setUseRgLookup(false);
    setRgMatchInfo(null);
    setPdvMatchInfo(null);
    setRouteModalOpen(true);
  };

  const openNewRouteModalForDate = (dateIso: string) => {
    setDraft({ ...BLANK_ROUTE_DRAFT(), previsao: dateIso || todayIso() });
    setIsDuplicatingRoute(false);
    setUseRgLookup(false);
    setRgMatchInfo(null);
    setPdvMatchInfo(null);
    setRouteModalOpen(true);
  };

  const openEditRouteModal = (item: LogisticsRoute) => {
    const merged = getInlineRow(item);
    const norm = normalizeCanalAndCdd(merged.canal, merged.solicitante);
    setDraft({
      id: merged.id,
      previsao: merged.previsao || '',
      num_chamado: merged.num_chamado || '',
      canal: norm.canal || '',
      mov: normalizeMovValue(merged.mov),
      cliente: merged.cliente || '',
      cod_pdv: merged.cod_pdv || '',
      setor: merged.setor || '',
      prod: merged.prod || '',
      descricao: merged.descricao || '',
      cidade_bairro: merged.cidade_bairro || '',
      rg: merged.rg || '',
      obs_plus: merged.obs_plus || '',
      nf: merged.nf || '',
      abertura: merged.abertura || '',
      solicitante: norm.solicitante || '',
      data_venc: merged.data_venc || '',
      status: normalizeStatusKey(merged.status),
      contrato: normalizeRouteContrato(merged.contrato),
      is_nok: merged.is_nok ? 1 : 0,
      savePdv: true,
    });
    setIsDuplicatingRoute(false);
    setUseRgLookup(Boolean(merged.rg?.trim()));
    setRgMatchInfo(null);
    setPdvMatchInfo(null);
    setRouteModalOpen(true);
  };

  const openDuplicateRouteModal = (item: LogisticsRoute) => {
    const merged = getInlineRow(item);
    const norm = normalizeCanalAndCdd(merged.canal, merged.solicitante);
    setDraft({
      previsao: todayIso(),
      num_chamado: '',
      canal: norm.canal || '',
      mov: normalizeMovValue(merged.mov),
      cliente: merged.cliente || '',
      cod_pdv: merged.cod_pdv || '',
      setor: merged.setor || '',
      prod: merged.prod || '',
      descricao: merged.descricao || '',
      cidade_bairro: merged.cidade_bairro || '',
      rg: '',
      obs_plus: merged.obs_plus || '',
      nf: '',
      abertura: todayIso(),
      solicitante: norm.solicitante || '',
      data_venc: '',
      status: 'AGENDADO',
      contrato: normalizeRouteContrato(merged.contrato),
      is_nok: 0,
      savePdv: true,
    });
    setIsDuplicatingRoute(true);
    setUseRgLookup(false);
    setRgMatchInfo(null);
    setPdvMatchInfo(null);
    setRouteModalOpen(true);
  };

  const handlePdvCodeChange = (rawValue: string) => {
    const clean = rawValue.toUpperCase();
    const matched = pdvMap.get(clean.trim());
    if (matched) {
      const norm = normalizeCanalAndCdd(matched.canal, matched.solicitante);
      setDraft((prev) => ({
        ...prev,
        cod_pdv: clean,
        cliente: matched.cliente || prev.cliente,
        cidade_bairro: matched.cidade_bairro || prev.cidade_bairro,
        setor: matched.setor || prev.setor,
        canal: norm.canal || prev.canal,
        solicitante: norm.solicitante || prev.solicitante,
      }));
      setPdvMatchInfo(`PDV ${matched.cod_pdv} encontrado — dados preenchidos automaticamente.`);
    } else {
      setDraft((prev) => ({ ...prev, cod_pdv: clean }));
      setPdvMatchInfo(null);
    }
  };

  const handleModalProdChange = (rawProd: string) => {
    setDraft((prev) => {
      const linkedDesc = resolveLinkedDescription(rawProd, prev.descricao || '');
      return {
        ...prev,
        prod: rawProd,
        descricao: linkedDesc !== undefined ? linkedDesc : prev.descricao,
      };
    });
  };

  const handleRgStockLookup = async () => {
    const code = draft.rg.trim();
    if (!code) {
      setRgMatchInfo('Digite o número do RG para buscar no estoque.');
      return;
    }
    setRgSearching(true);
    setRgMatchInfo(null);
    try {
      const res = await apiFetch<{ found: boolean; equipment?: Equipment }>(
        `/api/scanner/lookup?code=${encodeURIComponent(code)}`
      );
      if (res.found && res.equipment) {
        const eq = res.equipment;
        const descParts = [eq.logomarca, eq.modelo, eq.voltagem].filter((x) => Boolean(x && x.trim()));
        const generatedDesc = descParts.join(' ') || eq.descricao || '';
        const eqNorm = normalizeCanalAndCdd(eq.canal || '', eq.cdd || '');
        setDraft((prev) => ({
          ...prev,
          rg: eq.rg || prev.rg,
          prod: eq.etiqueta || prev.prod,
          descricao: generatedDesc || prev.descricao,
          canal: eqNorm.canal || prev.canal,
          solicitante: eqNorm.solicitante || prev.solicitante,
        }));
        setRgMatchInfo(`Equipamento ${eq.rg} encontrado no estoque (${eq.cdd || 'CDD N/I'} · ${eq.status || 'Ativo'}).`);
      } else {
        setRgMatchInfo(`RG "${code}" não localizado no estoque — você pode preencher o produto manualmente.`);
      }
    } catch {
      setRgMatchInfo('Não foi possível consultar o estoque agora. Preencha os campos manualmente.');
    } finally {
      setRgSearching(false);
    }
  };

  const saveRouteInternal = async (keepOpenForAnotherCopy = false) => {
    if (
      !draft.cliente.trim() &&
      !draft.num_chamado.trim() &&
      !draft.cod_pdv.trim() &&
      !draft.rg.trim() &&
      !draft.descricao.trim()
    ) {
      showBanner('error', 'Informe ao menos o Cód. PDV, Cliente, Nº do Chamado, RG ou Descrição.');
      return;
    }
    const norm = normalizeCanalAndCdd(draft.canal, draft.solicitante);
    const payload = {
      ...draft,
      previsao: draft.previsao || todayIso(),
      canal: norm.canal,
      solicitante: norm.solicitante,
      mov: normalizeMovValue(draft.mov),
      contrato: normalizeRouteContrato(draft.contrato),
      is_nok: draft.is_nok ? 1 : 0,
    };
    setSavingRoute(true);
    try {
      if (draft.id) {
        await apiFetch(`/api/routes/${draft.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showBanner('success', `Chamado ${draft.num_chamado || draft.cliente} atualizado com sucesso.`);
      } else {
        await apiFetch('/api/routes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showBanner('success', `Linha ${draft.num_chamado || draft.cliente || 'de rota'} adicionada à rota.`);
      }
      if (keepOpenForAnotherCopy && !draft.id) {
        setDraft((prev) => ({
          ...prev,
          id: undefined,
          previsao: prev.previsao || todayIso(),
          num_chamado: '',
          rg: '',
          nf: '',
          status: 'AGENDADO',
          is_nok: 0,
        }));
        setIsDuplicatingRoute(true);
        setRgMatchInfo(null);
      } else {
        setRouteModalOpen(false);
        setIsDuplicatingRoute(false);
      }
      await loadData();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar chamado de rota.');
    } finally {
      setSavingRoute(false);
    }
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveRouteInternal(false);
  };

  const handleQuickStatusChange = async (
    item: LogisticsRoute,
    nextStatus: string,
    opts?: { clearNok?: boolean }
  ) => {
    try {
      const clearNok = Boolean(opts?.clearNok);
      setRoutes((prev) =>
        prev.map((r) =>
          r.id === item.id
            ? { ...r, status: nextStatus, ...(clearNok ? { is_nok: 0 } : {}) }
            : r
        )
      );
      await apiFetch(`/api/routes/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: nextStatus,
          ...(clearNok ? { is_nok: 0 } : {}),
          savePdv: false,
        }),
      });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao atualizar status.');
      await loadData();
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm) return;
    try {
      if (deleteConfirm.kind === 'route') {
        await apiFetch(`/api/routes/${deleteConfirm.item.id}`, { method: 'DELETE' });
        showBanner('success', 'Chamado excluído da rota.');
      } else {
        await apiFetch(`/api/routes/pdvs/${encodeURIComponent(deleteConfirm.item.cod_pdv)}`, {
          method: 'DELETE',
        });
        showBanner('success', `PDV ${deleteConfirm.item.cod_pdv} removido do cadastro.`);
      }
      setDeleteConfirm(null);
      await loadData();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao excluir registro.');
    }
  };

  // Handlers: PDV Modal
  const openNewPdvModal = () => {
    setPdvDraft({ ...EMPTY_PDV });
    setPdvModalOpen(true);
  };

  const openEditPdvModal = (item: LogisticsPdv) => {
    const norm = normalizeCanalAndCdd(item.canal, item.solicitante);
    setPdvDraft({
      ...item,
      canal: norm.canal || 'ON',
      solicitante: norm.solicitante || 'CDD BRASILIA',
    });
    setPdvModalOpen(true);
  };

  const handleSavePdv = async (e: React.FormEvent) => {
    e.preventDefault();
    const cod = pdvDraft.cod_pdv.trim().toUpperCase();
    if (!cod) {
      showBanner('error', 'Informe o Código do PDV.');
      return;
    }
    const norm = normalizeCanalAndCdd(pdvDraft.canal, pdvDraft.solicitante);
    setSavingPdv(true);
    try {
      await apiFetch(`/api/routes/pdvs/${encodeURIComponent(cod)}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...pdvDraft,
          cod_pdv: cod,
          canal: norm.canal,
          solicitante: norm.solicitante,
        }),
      });
      setPdvModalOpen(false);
      showBanner('success', `PDV ${cod} salvo no cadastro permanente.`);
      await loadData(true);
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar PDV.');
    } finally {
      setSavingPdv(false);
    }
  };

  // Handlers: Clean Print Ambev PNG / Copy / Excel (NO header banner, NO footer)
  const getFileSuffix = () => (printDateMode === 'day' ? printDate : `${selectedYear}-${selectedMonth}`);

  const handleDownloadPrintPng = async () => {
    if (printActiveAmbevRows.length === 0) {
      showBanner('info', 'Nenhum chamado AMBEV disponível para gerar o Print PNG (itens LABASQUE não entram no print).');
      return;
    }
    setExportingPng(true);
    try {
      const blob = await renderAmbevPrintPngBlob(printActiveAmbevRows);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Rota_Ambev_${getFileSuffix()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showBanner(
        'success',
        printLabasqueCount > 0
          ? `Print PNG limpo (${printActiveAmbevRows.length} AMBEV) baixado. ${printLabasqueCount} item(ns) LABASQUE ficaram fora do print.`
          : `Print PNG limpo (${printActiveAmbevRows.length} chamados) baixado em alta resolução.`
      );
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao gerar imagem da rota.');
    } finally {
      setExportingPng(false);
    }
  };

  const handleCopyPrintPng = async () => {
    if (printActiveAmbevRows.length === 0) {
      showBanner('info', 'Nenhum chamado AMBEV disponível para copiar no Print PNG (itens LABASQUE não entram no print).');
      return;
    }
    setExportingPng(true);
    try {
      const blob = await renderAmbevPrintPngBlob(printActiveAmbevRows);
      if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showBanner(
          'success',
          printLabasqueCount > 0
            ? `Print limpo (${printActiveAmbevRows.length} AMBEV) copiado! ${printLabasqueCount} item(ns) LABASQUE foram excluídos do print.`
            : 'Print limpo copiado! Cole diretamente no WhatsApp ou E-mail (Ctrl+V).'
        );
      } else {
        throw new Error('Navegador não permitiu cópia direta de imagem.');
      }
    } catch {
      showBanner('info', 'Seu navegador bloqueou a cópia direta de imagem — use o botão "Baixar Print PNG".');
    } finally {
      setExportingPng(false);
    }
  };

  const handleExportAmbevExcel = () => {
    if (printActiveAmbevRows.length === 0) {
      showBanner('info', 'Nenhum chamado AMBEV disponível para a planilha de 10 colunas.');
      return;
    }
    const data = printActiveAmbevRows.map((r) => ({
      PREVISÃO: formatDateBr(r.previsao),
      'Nº CHAMADO': r.num_chamado,
      CANAL: r.canal,
      'MOV.': normalizeMovValue(r.mov),
      CLIENTE: r.cliente,
      'COD. PDV': r.cod_pdv,
      SETOR: r.setor,
      'PROD.': r.prod,
      DESCRIÇÃO: r.descricao,
      'CIDADE/BAIRRO': r.cidade_bairro,
    }));
    void exportJsonToXlsx(data, 'Rota Ambev', `Rota_Ambev_${getFileSuffix()}.xlsx`);
    showBanner('success', 'Planilha de 10 colunas AMBEV exportada com sucesso.');
  };

  const handleExportPlanilhaExcel = () => {
    if (filteredRoutes.length === 0) {
      showBanner('info', 'Nenhum chamado filtrado para exportar.');
      return;
    }
    const data = filteredRoutes.map((r) => ({
      PREVISÃO: formatDateBr(r.previsao),
      'Nº CHAMADO': r.num_chamado,
      CONTRATO: normalizeRouteContrato(r.contrato),
      CANAL: r.canal,
      'MOV.': normalizeMovValue(r.mov),
      CLIENTE: r.cliente,
      'COD. PDV': r.cod_pdv,
      SETOR: r.setor,
      'PROD.': r.prod,
      DESCRIÇÃO: r.descricao,
      'CIDADE/BAIRRO': r.cidade_bairro,
      RG: r.rg,
      'OBS +': r.obs_plus,
      NF: r.nf,
      ABERTURA: formatDateBr(r.abertura),
      SOLICITANTE: r.solicitante,
      'DATA VENC.': formatDateBr(r.data_venc),
      STATUS: normalizeStatusKey(r.status),
      NOK: r.is_nok ? 'NOK' : '',
    }));
    const periodLabel =
      periodMode === 'day'
        ? selectedDay
        : periodMode === 'month'
        ? `${selectedYear}-${selectedMonth}`
        : periodMode === 'year'
        ? selectedYear
        : 'COMPLETO';
    void exportJsonToXlsx(data, 'Rotas', `Planilha_Rotas_${periodLabel}.xlsx`);
    showBanner('success', `Planilha Excel exportada com ${filteredRoutes.length} chamados.`);
  };

  const handleExportFullReportExcel = () => {
    const monthlySheet = monthlyReport.rows.map((m) => ({
      MÊS: `${m.label} ${selectedYear}`,
      CONCLUÍDO: m.concluido,
      CANCELADO: m.cancelado,
      'Ñ AUTORIZ.': m.nAutoriz,
      'PDV FECHADO': m.pdvFechado,
      REAGENDADO: m.reagendado,
      'EM ANDAMENTO': m.emAndamento,
      AGENDADO: m.agendado,
      'EM ROTA': m.emRota,
      TOTAL: m.total,
      '% CONCL.': m.total > 0 ? `${Math.round((m.concluido / m.total) * 100)}%` : '0%',
      'INSTALAÇÃO (P)': m.pCount,
      'RECOLHA (R)': m.rCount,
    }));
    const detailSheet = filteredRoutes.map((r) => ({
      PREVISÃO: formatDateBr(r.previsao),
      'Nº CHAMADO': r.num_chamado,
      CONTRATO: normalizeRouteContrato(r.contrato),
      CANAL: r.canal,
      'MOV.': normalizeMovValue(r.mov),
      CLIENTE: r.cliente,
      'COD. PDV': r.cod_pdv,
      SETOR: r.setor,
      'PROD.': r.prod,
      DESCRIÇÃO: r.descricao,
      'CIDADE/BAIRRO': r.cidade_bairro,
      RG: r.rg,
      'OBS +': r.obs_plus,
      NF: r.nf,
      ABERTURA: formatDateBr(r.abertura),
      SOLICITANTE: r.solicitante,
      'DATA VENC.': formatDateBr(r.data_venc),
      STATUS: normalizeStatusKey(r.status),
      NOK: r.is_nok ? 'NOK' : '',
    }));
    void exportJsonSheetsToXlsx(
      [
        { name: 'Resumo Mensal', rows: monthlySheet },
        { name: 'Chamados Filtrados', rows: detailSheet },
      ],
      `Relatorio_Rotas_${selectedYear}.xlsx`
    );
    showBanner('success', 'Relatório gerencial Excel baixado.');
  };

  // Handlers: Excel Import
  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const sheets = await readSpreadsheetSheets(buf, file.name);
      const parsedRows: Array<Record<string, string | number>> = [];
      const usedSheets: string[] = [];

      for (const sheet of sheets) {
        const sheetName = sheet.name;
        const upName = sheetName.toUpperCase().trim();
        if (upName.includes('DASHBOARD') || upName.includes('RESUMO') || upName.includes('INDICE')) continue;

        const matrix = sheet.rows;
        if (!matrix || matrix.length < 2) continue;

        let headerRowIdx = -1;
        for (let i = 0; i < Math.min(matrix.length, 10); i++) {
          const rowNorm = (matrix[i] || []).map(normHeader);
          if (
            rowNorm.some((c) => c.includes('PREVIS') || c.includes('CHAMADO')) &&
            rowNorm.some((c) => c.includes('CLIENTE') || c.includes('PDV'))
          ) {
            headerRowIdx = i;
            break;
          }
        }
        if (headerRowIdx < 0) continue;

        const headerNorms = (matrix[headerRowIdx] || []).map(normHeader);
        const colIdx = (matchers: string[]): number =>
          headerNorms.findIndex((h) => matchers.some((m) => h === m || h.includes(m)));

        const iPrev = colIdx(['PREVISAO', 'PREVIS']);
        const iCham = colIdx(['NCHAMADO', 'NUMCHAMADO', 'CHAMADO', 'OS']);
        const iCanal = colIdx(['CANAL']);
        const iMov = colIdx(['MOV', 'MOVIMENTACAO']);
        const iCli = colIdx(['CLIENTE', 'RAZAO', 'PDVNAME']);
        const iPdv = colIdx(['CODPDV', 'CODIGOPDV', 'PDV']);
        const iSetor = colIdx(['SETOR']);
        const iProd = colIdx(['PROD', 'PRODUTO', 'ETIQUETA']);
        const iDesc = colIdx(['DESCRICAO', 'DESC', 'MODELO']);
        const iCid = colIdx(['CIDADEBAIRRO', 'BAIRRO', 'CIDADE']);
        const iRg = colIdx(['RG', 'SERIE']);
        const iObs = colIdx(['OBSPLUS', 'OBS', 'OBSERVACAO']);
        const iNf = colIdx(['NF', 'NOTAFISCAL']);
        const iAbert = colIdx(['ABERTURA']);
        const iSolic = colIdx(['SOLICITANTE', 'CDD', 'UNIDADE']);
        const iVenc = colIdx(['DATAVENC', 'VENCIMENTO', 'VENC']);
        const iStat = colIdx(['STATUS', 'SITUACAO']);
        const iContr = colIdx(['CONTRATO', 'CONTRAT']);
        const iNok = colIdx(['NOK', 'ISNOK']);

        let sheetAdded = 0;
        for (let r = headerRowIdx + 1; r < matrix.length; r++) {
          const row = matrix[r] || [];
          const val = (idx: number) => (idx >= 0 && idx < row.length ? row[idx] : '');
          const strVal = (idx: number) => {
            const s = String(val(idx) ?? '').trim();
            return s === '#REF!' || s === '#N/A' || s === '#VALUE!' ? '' : s;
          };

          const cliente = strVal(iCli);
          const numChamado = strVal(iCham);
          const codPdv = strVal(iPdv);
          const previsao = excelCellToIsoDate(val(iPrev));
          if (!cliente && !numChamado && !codPdv && !previsao) continue;

          const normCC = normalizeCanalAndCdd(strVal(iCanal), strVal(iSolic));
          const prodCode = strVal(iProd);
          const rawDesc = strVal(iDesc);
          const resolvedDesc = rawDesc || prodMap.get(prodCode.toUpperCase()) || '';
          const nokRaw = strVal(iNok).toUpperCase();
          const isNok = nokRaw === 'NOK' || nokRaw === 'SIM' || nokRaw === '1' || nokRaw === 'X' || nokRaw === 'TRUE' ? 1 : 0;

          parsedRows.push({
            previsao,
            num_chamado: numChamado,
            canal: normCC.canal || strVal(iCanal),
            mov: normalizeMovValue(strVal(iMov)),
            cliente,
            cod_pdv: codPdv.toUpperCase(),
            setor: strVal(iSetor),
            prod: prodCode,
            descricao: resolvedDesc,
            cidade_bairro: strVal(iCid),
            rg: strVal(iRg),
            obs_plus: strVal(iObs),
            nf: strVal(iNf),
            abertura: excelCellToIsoDate(val(iAbert)),
            solicitante: normCC.solicitante || strVal(iSolic),
            data_venc: excelCellToIsoDate(val(iVenc)),
            status: normalizeStatusKey(strVal(iStat) || 'AGENDADO'),
            contrato: normalizeRouteContrato(strVal(iContr)),
            is_nok: isNok,
          });
          sheetAdded++;
        }

        if (sheetAdded > 0) usedSheets.push(`${sheetName} (${sheetAdded})`);
      }

      if (parsedRows.length === 0) {
        showBanner('error', 'Não encontramos linhas de rota com cabeçalhos reconhecíveis (PREVISÃO, CHAMADO, CLIENTE, COD. PDV).');
        return;
      }

      setImportPreview({ fileName: file.name, sheets: usedSheets, rows: parsedRows });
      setImportModalOpen(true);
    } catch {
      showBanner('error', 'Erro ao ler o arquivo Excel/CSV. Verifique se o arquivo está íntegro.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const res = await apiFetch<{ ok: boolean; inserted: number; skipped: number }>('/api/routes/import', {
        method: 'POST',
        body: JSON.stringify({ routes: importPreview.rows, mode: importMode }),
      });
      setImportModalOpen(false);
      setImportPreview(null);
      showBanner(
        'success',
        `Importação concluída: ${res.inserted} chamados importados (${res.skipped} duplicados/vazios ignorados) e PDVs atualizados.`
      );
      await loadData();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao importar planilha de rotas.');
    } finally {
      setImporting(false);
    }
  };

  const togglePrintRow = (id: number) => {
    setPrintExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Shared PDV & PROD datalists for instant spreadsheet & modal autocomplete */}
      <datalist id="logistics-pdv-codes">
        {pdvs.slice(0, 600).map((p) => (
          <option key={p.cod_pdv} value={p.cod_pdv}>
            {p.cliente} — {p.cidade_bairro}
          </option>
        ))}
      </datalist>
      <datalist id="logistics-prod-codes">
        {uniqueProdCatalog.map((p) => (
          <option key={p.prod_code} value={p.prod_code}>
            {p.descriptions.length > 1
              ? `${p.primaryDesc} (+${p.descriptions.length - 1}: ${p.descriptions.slice(1, 4).join(' / ')}${p.descriptions.length > 4 ? '…' : ''})`
              : p.primaryDesc}
          </option>
        ))}
      </datalist>
      {uniqueProdCatalog.map((p) => (
        <datalist key={`dl-${p.prod_code}`} id={`logistics-prod-descs-${p.prod_code}`}>
          {p.descriptions.map((d) => (
            <option key={`${p.prod_code}-${d}`} value={d} />
          ))}
        </datalist>
      ))}
      <datalist id="logistics-all-descs">
        {allKnownDescriptions.map((d) => (
          <option key={`all-desc-${d}`} value={d} />
        ))}
      </datalist>

      {/* Inline Notification Banner */}
      {banner && (
        <div
          className={`no-print flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
              : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5 rounded hover:bg-black/5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header & Navigation Bar */}
      <div className="no-print bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="flex items-center">
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
              Rotas & Logística
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleSelectImportFile}
          />
          {canWrite && (
            <>
              <button
                type="button"
                onClick={openNewRouteModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Novo Chamado
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Importar Planilha
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleExportPlanilhaExcel}
            disabled={filteredRoutes.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Exportar Planilha
          </button>
          <button
            type="button"
            onClick={() => {
              if (periodMode === 'day' && selectedDay) {
                setPrintDateMode('day');
                setPrintDate(selectedDay);
              }
              setSubTab('print');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 whitespace-nowrap shrink-0"
          >
            <Camera className="w-3.5 h-3.5" />
            Print Ambev (10 col.)
          </button>
          {(subTab === 'dia' || subTab === 'rotas') && (
            <div
              role="tablist"
              aria-label="Modo de visualização das Rotas"
              className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800 shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={rotasViewLayout === 'default'}
                onClick={() => handleSelectRotasViewLayout('default')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  rotasViewLayout === 'default'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Visualização Atual
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rotasViewLayout === 'kanban'}
                onClick={() => handleSelectRotasViewLayout('kanban')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  rotasViewLayout === 'kanban'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Modo Kanban
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            title="Atualizar dados"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Clean Underline Sub-Tabs */}
      <div className="no-print border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
        {(
          [
            { id: 'dia', label: 'Rota do Dia', icon: CalendarCheck2, count: todayRoutesCount },
            { id: 'rotas', label: 'Programação de Rota', icon: Truck, count: filteredRoutes.length },
            { id: 'print', label: 'Print Diário / Impressão', icon: Camera, count: printActiveAmbevRows.length },
            { id: 'pdvs', label: 'Cadastro de PDVs', icon: Building2, count: pdvs.length },
            { id: 'relatorios', label: 'Relatórios & Indicadores', icon: BarChart3 },
          ] as Array<{ id: SubTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }>
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
              {typeof t.count === 'number' && (
                <span className="text-[11px] font-mono tabular-nums opacity-75">({t.count})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Shared Period & Search Filter Bar (visible on Rotas and Relatórios) */}
      {(subTab === 'rotas' || subTab === 'relatorios') && (
        <div className="no-print bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800/70">
              {(
                [
                  { id: 'day', label: 'Por Dia' },
                  { id: 'month', label: 'Mês / Ano' },
                  { id: 'year', label: 'Ano' },
                  { id: 'all', label: 'Tudo' },
                ] as Array<{ id: PeriodMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPeriodMode(m.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    periodMode === m.id
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {periodMode === 'day' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setSelectedDay(todayIso())}
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Hoje
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDay(addDaysIso(todayIso(), 1))}
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Amanhã
                </button>
              </div>
            )}

            {periodMode === 'month' && (
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={name} value={String(idx + 1).padStart(2, '0')}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {periodMode === 'year' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            )}

            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Pesquisar histórico: cliente, PDV, chamado, RG, bairro, motorista..."
                className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs"
            >
              <option value="">Todos os Status</option>
              {ROUTE_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={movFilter}
              onChange={(e) => setMovFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs"
            >
              <option value="">Mov. (P / R)</option>
              <option value="P">P — Instalação</option>
              <option value="R">R — Recolha</option>
            </select>

            <select
              value={solicitanteFilter}
              onChange={(e) => setSolicitanteFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs"
            >
              <option value="">CDD (Todos)</option>
              <option value="CDD BRASILIA">ON — CDD BRASILIA</option>
              <option value="CDD GAMA">OFF — CDD GAMA</option>
            </select>

            <select
              value={contratoFilter}
              onChange={(e) => setContratoFilter(e.target.value as '' | 'AMBEV' | 'LABASQUE')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium shadow-xs"
            >
              <option value="">Contrato (Todos)</option>
              <option value="AMBEV">AMBEV (Padrão)</option>
              <option value="LABASQUE">LABASQUE</option>
            </select>

            <select
              value={nokOnlyFilter ? '1' : ''}
              onChange={(e) => setNokOnlyFilter(e.target.value === '1')}
              className={`px-2.5 py-1.5 text-xs rounded-lg border font-semibold shadow-xs ${
                nokOnlyFilter
                  ? 'border-red-400 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <option value="">NOK (Todos)</option>
              <option value="1">Apenas NOK</option>
            </select>

            {(searchText || statusFilter || movFilter || solicitanteFilter || contratoFilter || nokOnlyFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearchText('');
                  setSearchScope('auto');
                  setStatusFilter('');
                  setMovFilter('');
                  setSolicitanteFilter('');
                  setContratoFilter('');
                  setNokOnlyFilter(false);
                }}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-medium px-1"
              >
                Limpar filtros
              </button>
            )}
          </div>

          {searchText.trim() && subTab === 'rotas' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
              <span className="font-medium text-blue-700 dark:text-blue-300">
                {searchScope === 'auto'
                  ? `Buscando em todo o histórico (${filteredRoutes.length} encontrado(s))`
                  : `Buscando apenas no período selecionado (${filteredRoutes.length} encontrado(s))`}
              </span>
              <select
                value={searchScope}
                onChange={(e) => setSearchScope(e.target.value as 'auto' | 'period')}
                className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px] font-semibold shadow-xs"
              >
                <option value="auto">Todo o histórico</option>
                <option value="period">Somente período selecionado</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 1: PROGRAMAÇÃO DE ROTA (PLANILHA INLINE + ARRASTAR LINHAS)   */}
      {/* ================================================================ */}
      {subTab === 'rotas' && (
        <div className="space-y-4">
          {/* 4-KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Chamados no Período</div>
              <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
                {kpis.total}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {kpis.pCount} Instalações (P) · {kpis.rCount} Recolhas (R)
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Concluídos</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {kpis.concluded}
                </span>
                <span className="text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {kpis.rate}%
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Taxa de conclusão efetiva</div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Em Aberto / Em Rota</div>
              <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
                {kpis.inProgress}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Agendados, em rota ou andamento</div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Ocorrências / NOK</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
                  {kpis.incidents}
                </span>
                {kpis.nokCount > 0 && (
                  <span className="text-xs font-bold tabular-nums text-red-600 dark:text-red-400">
                    · {kpis.nokCount} NOK
                  </span>
                )}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">PDV fechado, reagend., ñ autoriz. e NOK</div>
            </div>
          </div>

          {/* Mode Toggle, Color Mode & Status Legend */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100/80 dark:bg-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectRotasViewLayout('default');
                      setTableMode('planilha');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      rotasViewLayout === 'default' && tableMode === 'planilha'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    Modo Planilha (por linha)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectRotasViewLayout('default');
                      setTableMode('resumo');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      rotasViewLayout === 'default' && tableMode === 'resumo'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    Modo Visualização
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectRotasViewLayout('kanban')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      rotasViewLayout === 'kanban'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    Modo Kanban
                  </button>
                </div>

                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100/80 dark:bg-slate-800/80">
                  <button
                    type="button"
                    onClick={() => setRowColorMode('status')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      rowColorMode === 'status'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Cor por Status
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowColorMode('pdv')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      rowColorMode === 'pdv'
                        ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Azul por PDV
                  </button>
                </div>
              </div>

              {reordering && (
                <div className="flex items-center gap-1.5 text-[11px] text-blue-600 dark:text-blue-400 font-medium">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Salvando ordem...
                </div>
              )}
            </div>

            {rowColorMode === 'status' && (
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 px-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-emerald-400 bg-emerald-100" />
                  Concluído
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-sky-400 bg-sky-100" />
                  Em Rota
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-blue-400 bg-blue-100" />
                  Em Andamento
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-amber-400 bg-amber-100" />
                  Reagendado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-orange-400 bg-orange-100" />
                  PDV Fechado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-purple-400 bg-purple-100" />
                  Ñ Autoriz.
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs border border-rose-400 bg-rose-100" />
                  Cancelado
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
                  <span className="w-3 h-3 rounded-xs border border-red-600 bg-red-300" />
                  NOK (Vermelho)
                </span>
              </div>
            )}
          </div>

          {/* Bulk Action Bar when rows are selected */}
          {canWrite && selectedRouteIds.size > 0 && (
            <div className="bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-blue-900 dark:text-blue-200">
                <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>{selectedRouteIds.size} chamado(s) selecionado(s)</span>
                <button
                  type="button"
                  onClick={() => setSelectedRouteIds(new Set())}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline ml-1"
                >
                  Desmarcar todos
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap items-center gap-1.5 bg-white dark:bg-slate-900 p-1 rounded-lg border border-blue-200 dark:border-blue-800">
                  <CalendarClock className="w-3.5 h-3.5 text-blue-600 ml-1" />
                  <input
                    type="date"
                    value={bulkTargetDate}
                    onChange={(e) => setBulkTargetDate(e.target.value)}
                    className="px-1.5 py-1 text-xs font-mono bg-transparent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void applyMainBulkDate(todayIso())}
                    className="px-2 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void applyMainBulkDate(addDaysIso(todayIso(), 1))}
                    className="px-2 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    Amanhã
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void applyMainBulkDate()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
                  >
                    {bulkBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Alterar Data em Massa
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
                  <select
                    value={bulkTargetStatus}
                    onChange={(e) => setBulkTargetStatus(e.target.value)}
                    className="px-1.5 py-1 text-xs bg-transparent focus:outline-none"
                  >
                    <option value="">Status em massa...</option>
                    {ROUTE_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st} className="bg-white dark:bg-slate-900">
                        {st}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkTargetStatus}
                    onClick={() => void applyMainBulkStatus()}
                    className="px-2 py-1 rounded text-xs font-semibold bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-40"
                  >
                    Aplicar
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-amber-200 dark:border-amber-800">
                  <select
                    value={bulkTargetContrato}
                    onChange={(e) => setBulkTargetContrato(e.target.value)}
                    className="px-1.5 py-1 text-xs bg-transparent focus:outline-none"
                  >
                    <option value="">Contrato em massa...</option>
                    {CONTRATO_OPTIONS.map((c) => (
                      <option key={c} value={c} className="bg-white dark:bg-slate-900">
                        {c}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkTargetContrato}
                    onClick={() => void applyMainBulkContrato()}
                    className="px-2 py-1 rounded text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-40"
                  >
                    Aplicar
                  </button>
                </div>

                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void applyMainBulkNok(1)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-800 dark:text-red-200 bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 hover:bg-red-200"
                >
                  Marcar NOK
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void applyMainBulkNok(0)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100"
                >
                  Tirar NOK
                </button>
              </div>
            </div>
          )}

          {/* Modo Kanban de Programação de Rotas OU Tabela/Resumo */}
          {rotasViewLayout === 'kanban' ? (
            <RotaKanbanBoard
              routes={filteredRoutes}
              canWrite={canWrite}
              routeStatusOptions={ROUTE_STATUS_OPTIONS}
              scopeLabel="Programação de Rota"
              onQuickStatusChange={handleQuickStatusChange}
              onToggleNok={(item) => void handleToggleNok(item, Number(item.is_nok || 0) !== 1)}
              onUpdateObsPlus={handleUpdateObsPlus}
              onOpenEditModal={openEditRouteModal}
              onDuplicateRoute={openDuplicateRouteModal}
            />
          ) : (
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              {tableMode === 'planilha' ? (
                <table className="min-w-max w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-blue-950 text-white text-[10px] uppercase tracking-wider">
                      <th className="py-2.5 px-2 text-center w-9 border-r border-blue-900" title="Copiar Cliente + Cód. PDV">
                        <Copy className="w-3 h-3 mx-auto opacity-80" />
                      </th>
                      {canWrite && (
                        <th className="py-2.5 px-2 text-center w-10 border-r border-blue-900">
                          <input
                            type="checkbox"
                            checked={visibleRoutes.length > 0 && visibleRoutes.every((r) => selectedRouteIds.has(r.id))}
                            onChange={toggleSelectAllVisibleRoutes}
                            title="Selecionar todas as linhas exibidas"
                          />
                        </th>
                      )}
                      {canWrite && <th className="py-2.5 px-2 font-semibold text-center w-20 border-r border-blue-900">Ordem</th>}
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Previsão</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Nº Chamado</th>
                      <th className="py-2.5 px-2 font-semibold text-center whitespace-nowrap border-r border-blue-900">Contrato</th>
                      <th className="py-2.5 px-2 font-semibold text-center whitespace-nowrap border-r border-blue-900">Canal</th>
                      <th className="py-2.5 px-2 font-semibold text-center whitespace-nowrap border-r border-blue-900">Mov. (P / R)</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Cód. PDV</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Cliente</th>
                      <th className="py-2.5 px-2 font-semibold text-center whitespace-nowrap border-r border-blue-900">Setor</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Prod.</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Descrição</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Cidade/Bairro</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">RG</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">CDD</th>
                      <th className="py-2.5 px-2 font-semibold whitespace-nowrap border-r border-blue-900">Status</th>
                      {canWrite && <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap border-r border-blue-900">Ações</th>}
                      <th className="py-2.5 px-2 font-semibold text-center whitespace-nowrap bg-red-900/90 text-red-100">NOK</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {loading ? (
                      <tr>
                        <td colSpan={19} className="py-12 text-center text-slate-500">
                          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                          Carregando planilha de rotas...
                        </td>
                      </tr>
                    ) : (
                      <>
                        {visibleRoutes.map((item, idx) => {
                          const row = getInlineRow(item);
                          const isBlue = filteredBandFlags[idx];
                          const isNok = Boolean(row.is_nok);
                          const isSelected = selectedRouteIds.has(item.id);
                          const isSaving = savingRowIds.has(item.id);
                          const isDragTarget = dragOverId === item.id && draggingId !== item.id;
                          const normCC = normalizeCanalAndCdd(row.canal, row.solicitante);
                          const rowBgCls = getRowSurfaceClass(row.status, isNok, isBlue, rowColorMode);
                          const cellInputCls =
                            'bg-transparent px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 dark:hover:border-slate-600 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-500 focus:outline-none text-slate-900 dark:text-slate-100';

                          return (
                            <tr
                              key={item.id}
                              draggable={canWrite}
                              onDragStart={() => setDraggingId(item.id)}
                              onDragOver={(e) => {
                                if (!canWrite) return;
                                e.preventDefault();
                                if (dragOverId !== item.id) setDragOverId(item.id);
                              }}
                              onDragLeave={() => {
                                if (dragOverId === item.id) setDragOverId(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                handleRowDrop(visibleRoutes, item.id);
                              }}
                              onDragEnd={() => {
                                setDraggingId(null);
                                setDragOverId(null);
                              }}
                              className={`transition-colors ${rowBgCls} ${
                                isSelected ? 'ring-2 ring-inset ring-blue-600/75' : ''
                              } ${isDragTarget ? 'ring-2 ring-inset ring-blue-600' : ''} ${
                                draggingId === item.id ? 'opacity-50' : ''
                              }`}
                            >
                              <td className="py-1.5 px-1.5 text-center border-r border-slate-200/80 dark:border-slate-800">
                                {(() => {
                                  const copyKey = `sheet-${item.id}`;
                                  const isCopied = copiedClientKey === copyKey;
                                  const previewText = [(row.cliente || '').trim(), (row.cod_pdv || '').trim()]
                                    .filter(Boolean)
                                    .join(' ');
                                  return (
                                    <button
                                      type="button"
                                      disabled={!previewText}
                                      onClick={() => void handleCopyClientPdv(copyKey, row.cliente, row.cod_pdv)}
                                      title={previewText ? `Copiar: ${previewText}` : 'Sem Cliente/PDV'}
                                      className={`p-1 rounded transition-colors disabled:opacity-25 ${
                                        isCopied
                                          ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60'
                                          : 'text-slate-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                                      }`}
                                    >
                                      {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                    </button>
                                  );
                                })()}
                              </td>
                              {canWrite && (
                                <td className="py-1.5 px-2 text-center border-r border-slate-200/80 dark:border-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectRouteId(item.id)}
                                    className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
                                    title="Selecionar linha"
                                  />
                                </td>
                              )}
                              {canWrite && (
                                <td className="py-1.5 px-1.5 border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-0.5 w-[66px] min-w-[66px]">
                                    <span
                                      className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
                                      title="Arraste para mover a linha"
                                    >
                                      <GripVertical className="w-3.5 h-3.5" />
                                    </span>
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => handleMoveRowStep(visibleRoutes, idx, -1)}
                                      className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                      title="Mover linha para cima"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === visibleRoutes.length - 1}
                                      onClick={() => handleMoveRowStep(visibleRoutes, idx, 1)}
                                      className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                      title="Mover linha para baixo"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                  </div>
                                </td>
                              )}

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="date"
                                  disabled={!canWrite}
                                  value={row.previsao || ''}
                                  onChange={(e) => setInlinePatch(item.id, { previsao: e.target.value })}
                                  onBlur={() => void commitInlineRow(item)}
                                  className={`${cellInputCls} w-[132px] min-w-[132px] font-mono tabular-nums`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  disabled={!canWrite}
                                  value={row.num_chamado || ''}
                                  onChange={(e) => setInlinePatch(item.id, { num_chamado: e.target.value })}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Nº"
                                  className={`${cellInputCls} w-[108px] min-w-[108px] font-mono font-semibold`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800 text-center">
                                {(() => {
                                  const rowContrato = normalizeRouteContrato(row.contrato);
                                  return (
                                    <select
                                      disabled={!canWrite}
                                      aria-label="Contrato"
                                      value={rowContrato}
                                      onChange={(e) => {
                                        const c = normalizeRouteContrato(e.target.value);
                                        const patch = { contrato: c };
                                        setInlinePatch(item.id, patch);
                                        void commitInlineRow(item, patch);
                                      }}
                                      className={`w-[120px] min-w-[120px] h-7 px-2 rounded-md border text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none disabled:opacity-50 ${
                                        rowContrato === 'LABASQUE'
                                          ? 'bg-amber-600 text-white border-amber-700'
                                          : 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-200 border-slate-300 dark:border-slate-600'
                                      }`}
                                    >
                                      {CONTRATO_OPTIONS.map((c) => (
                                        <option key={c} value={c} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                          {c}
                                        </option>
                                      ))}
                                    </select>
                                  );
                                })()}
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800 text-center">
                                <select
                                  disabled={!canWrite}
                                  aria-label="Canal"
                                  value={normCC.canal}
                                  onChange={(e) => {
                                    const nextCanal = e.target.value;
                                    const patch = { canal: nextCanal, solicitante: canalToCdd(nextCanal) };
                                    setInlinePatch(item.id, patch);
                                    void commitInlineRow(item, patch);
                                  }}
                                  className="w-[78px] min-w-[78px] h-7 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none disabled:opacity-50"
                                >
                                  <option value="">—</option>
                                  {CANAL_OPTIONS.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800 text-center">
                                <select
                                  disabled={!canWrite}
                                  aria-label="Movimentação"
                                  value={normalizeMovValue(row.mov)}
                                  onChange={(e) => {
                                    const patch = { mov: normalizeMovValue(e.target.value) };
                                    setInlinePatch(item.id, patch);
                                    void commitInlineRow(item, patch);
                                  }}
                                  className="w-[74px] min-w-[74px] h-7 px-2 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-[11px] font-extrabold shadow-xs cursor-pointer focus:outline-none disabled:opacity-50"
                                >
                                  <option value="">—</option>
                                  <option value="P">P</option>
                                  <option value="R">R</option>
                                </select>
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  list="logistics-pdv-codes"
                                  disabled={!canWrite}
                                  value={row.cod_pdv || ''}
                                  onChange={(e) => handleInlinePdvChange(item, e.target.value)}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Cód. PDV"
                                  className={`${cellInputCls} w-[104px] min-w-[104px] font-mono font-bold uppercase`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  disabled={!canWrite}
                                  value={row.cliente || ''}
                                  onChange={(e) => setInlinePatch(item.id, { cliente: e.target.value })}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Nome do cliente"
                                  className={`${cellInputCls} w-[220px] min-w-[220px] font-medium`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  disabled={!canWrite}
                                  value={row.setor || ''}
                                  onChange={(e) => setInlinePatch(item.id, { setor: e.target.value })}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Setor"
                                  className={`${cellInputCls} w-[78px] min-w-[78px] font-mono text-center`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  list="logistics-prod-codes"
                                  disabled={!canWrite}
                                  value={row.prod || ''}
                                  onChange={(e) => handleInlineProdChange(item, e.target.value)}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Cód. Prod."
                                  className={`${cellInputCls} w-[106px] min-w-[106px] font-mono`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                {(() => {
                                  const normCode = (row.prod || '').trim().toUpperCase();
                                  const codeDescs = prodDescriptionsMap.get(normCode) || [];
                                  const descListId =
                                    codeDescs.length > 0
                                      ? `logistics-prod-descs-${normCode}`
                                      : 'logistics-all-descs';
                                  return (
                                    <div className="flex items-center gap-0.5 w-[220px] min-w-[220px]">
                                      <input
                                        type="text"
                                        list={descListId}
                                        disabled={!canWrite}
                                        value={row.descricao || ''}
                                        onChange={(e) => setInlinePatch(item.id, { descricao: e.target.value })}
                                        onBlur={() => void commitInlineRow(item)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                        }}
                                        placeholder="Descrição do produto"
                                        className={`${cellInputCls} flex-1 min-w-0`}
                                      />
                                      {canWrite && codeDescs.length > 1 && (
                                        <select
                                          aria-label={`Escolher descrição cadastrada para o código ${normCode}`}
                                          title={`${codeDescs.length} descrições para o código ${normCode} — escolha uma ou digite livremente`}
                                          value=""
                                          onChange={(e) => {
                                            const picked = e.target.value;
                                            if (!picked) return;
                                            setInlinePatch(item.id, { descricao: picked });
                                            void commitInlineRow(item, { descricao: picked });
                                          }}
                                          className="w-5 h-6 shrink-0 rounded border border-slate-300/80 dark:border-slate-600 bg-white/80 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer hover:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                        >
                                          <option value="">▾ ({codeDescs.length} opções p/ {normCode})</option>
                                          {codeDescs.map((d) => (
                                            <option key={d} value={d}>
                                              {d}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <input
                                  type="text"
                                  disabled={!canWrite}
                                  value={row.cidade_bairro || ''}
                                  onChange={(e) => setInlinePatch(item.id, { cidade_bairro: e.target.value })}
                                  onBlur={() => void commitInlineRow(item)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                  }}
                                  placeholder="Cidade / Bairro"
                                  className={`${cellInputCls} w-[175px] min-w-[175px]`}
                                />
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <div className="flex items-center gap-0.5 w-[132px] min-w-[132px]">
                                  <input
                                    type="text"
                                    disabled={!canWrite}
                                    value={row.rg || ''}
                                    onChange={(e) => setInlinePatch(item.id, { rg: e.target.value })}
                                    onBlur={() => void commitInlineRow(item)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                    }}
                                    placeholder="RG"
                                    className={`${cellInputCls} flex-1 min-w-0 font-mono`}
                                  />
                                  {canWrite && (
                                    <button
                                      type="button"
                                      disabled={inlineRgBusyId === item.id}
                                      onClick={() => void handleInlineRgLookup(item)}
                                      className="p-1 rounded text-blue-600 dark:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-950/60 shrink-0"
                                      title="Buscar produto no Estoque por este RG"
                                    >
                                      {inlineRgBusyId === item.id ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Search className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800">
                                <select
                                  disabled={!canWrite}
                                  value={normCC.solicitante}
                                  onChange={(e) => {
                                    const nextCdd = e.target.value;
                                    const nextCanal = cddToCanal(nextCdd);
                                    const patch = { solicitante: nextCdd, canal: nextCanal };
                                    setInlinePatch(item.id, patch);
                                    void commitInlineRow(item, patch);
                                  }}
                                  className={`${cellInputCls} w-[138px] min-w-[138px] text-[11px] font-medium cursor-pointer`}
                                >
                                  <option value="">—</option>
                                  {CDD_OPTIONS.map((cdd) => (
                                    <option key={cdd} value={cdd} className="bg-white dark:bg-slate-900">
                                      {cdd}
                                    </option>
                                  ))}
                                </select>
                              </td>

                              <td className="py-1.5 px-1.5 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                <select
                                  disabled={!canWrite}
                                  value={normalizeStatusKey(row.status)}
                                  onChange={(e) => {
                                    const patch = { status: e.target.value };
                                    setInlinePatch(item.id, patch);
                                    void commitInlineRow(item, patch);
                                  }}
                                  className={`w-[132px] min-w-[132px] px-2 py-1.5 rounded border text-[11px] font-semibold focus:outline-none cursor-pointer ${statusBadgeStyle(
                                    row.status
                                  )}`}
                                >
                                  {ROUTE_STATUS_OPTIONS.map((st) => (
                                    <option key={st} value={st} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </td>

                              {canWrite && (
                                <td className="py-1.5 px-1.5 whitespace-nowrap text-right border-r border-slate-200 dark:border-slate-800">
                                  <div className="inline-flex items-center gap-0.5">
                                    {isSaving && <Loader2 className="w-3 h-3 animate-spin text-blue-600 mr-0.5" />}
                                    <button
                                      type="button"
                                      onClick={() => openEditRouteModal(item)}
                                      className="p-1 rounded text-slate-500 hover:text-blue-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                      title="Abrir ficha completa (NF, Obs. Plus, Vencimento)"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openDuplicateRouteModal(item)}
                                      className="p-1 rounded text-slate-500 hover:text-emerald-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                      title="Duplicar linha (sem nº de chamado, com data de hoje)"
                                    >
                                      <CopyPlus className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeleteConfirm({ kind: 'route', item })}
                                      className="p-1 rounded text-slate-500 hover:text-rose-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                      title="Excluir linha"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              )}

                              <td className="py-1.5 px-2 text-center whitespace-nowrap">
                                <select
                                  disabled={!canWrite}
                                  aria-label="Situação NOK"
                                  value={isNok ? '1' : '0'}
                                  onChange={(e) => void handleToggleNok(item, e.target.value === '1')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none disabled:opacity-50 ${
                                    isNok
                                      ? 'bg-red-600 text-white border-red-700'
                                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                                  }`}
                                >
                                  <option value="0" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                    OK
                                  </option>
                                  <option value="1" className="bg-white dark:bg-slate-900 text-red-700 dark:text-red-300">
                                    NOK
                                  </option>
                                </select>
                              </td>
                            </tr>
                          );
                        })}

                        {/* Quick-Add Spreadsheet Row (always starts 100% blank after saving!) */}
                        {canWrite && (
                          <tr
                            className={`border-t-2 ${
                              newRowDraft.is_nok
                                ? 'bg-red-200/90 dark:bg-red-950/70 border-red-400 dark:border-red-700'
                                : 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800'
                            }`}
                          >
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900 text-center" />
                            <td className="py-2 px-2 border-r border-emerald-200 dark:border-emerald-900 text-center text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                              +
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900 text-center">
                              <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase">Nova</span>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="date"
                                value={newRowDraft.previsao}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, previsao: e.target.value })}
                                className="w-[132px] min-w-[132px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                value={newRowDraft.num_chamado}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, num_chamado: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Nº Chamado"
                                className="w-[108px] min-w-[108px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900 text-center">
                              <select
                                aria-label="Novo contrato"
                                value={normalizeRouteContrato(newRowDraft.contrato)}
                                onChange={(e) =>
                                  setNewRowDraft({ ...newRowDraft, contrato: normalizeRouteContrato(e.target.value) })
                                }
                                className="w-[120px] min-w-[120px] h-7 px-2 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-bold shadow-xs cursor-pointer"
                              >
                                {CONTRATO_OPTIONS.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900 text-center">
                              <select
                                aria-label="Novo canal"
                                value={(newRowDraft.canal || '').trim().toUpperCase()}
                                onChange={(e) => {
                                  const nextCanal = e.target.value;
                                  setNewRowDraft({
                                    ...newRowDraft,
                                    canal: nextCanal,
                                    solicitante: canalToCdd(nextCanal),
                                  });
                                }}
                                className="w-[78px] min-w-[78px] h-7 px-2 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-bold shadow-xs cursor-pointer"
                              >
                                <option value="">—</option>
                                {CANAL_OPTIONS.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900 text-center">
                              <select
                                aria-label="Nova movimentação"
                                value={normalizeMovValue(newRowDraft.mov)}
                                onChange={(e) =>
                                  setNewRowDraft({ ...newRowDraft, mov: normalizeMovValue(e.target.value) })
                                }
                                className="w-[74px] min-w-[74px] h-7 px-2 rounded-md border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-extrabold shadow-xs cursor-pointer"
                              >
                                <option value="">—</option>
                                <option value="P">P</option>
                                <option value="R">R</option>
                              </select>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                list="logistics-pdv-codes"
                                value={newRowDraft.cod_pdv}
                                onChange={(e) => handleNewRowPdvChange(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Cód. PDV"
                                className="w-[104px] min-w-[104px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono uppercase"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                value={newRowDraft.cliente}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, cliente: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Cliente"
                                className="w-[220px] min-w-[220px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                value={newRowDraft.setor}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, setor: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Setor"
                                className="w-[78px] min-w-[78px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono text-center"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                list="logistics-prod-codes"
                                value={newRowDraft.prod}
                                onChange={(e) => handleNewRowProdChange(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Cód. Prod."
                                className="w-[106px] min-w-[106px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              {(() => {
                                const normCode = (newRowDraft.prod || '').trim().toUpperCase();
                                const codeDescs = prodDescriptionsMap.get(normCode) || [];
                                const descListId =
                                  codeDescs.length > 0
                                    ? `logistics-prod-descs-${normCode}`
                                    : 'logistics-all-descs';
                                return (
                                  <div className="flex items-center gap-0.5 w-[220px] min-w-[220px]">
                                    <input
                                      type="text"
                                      list={descListId}
                                      value={newRowDraft.descricao}
                                      onChange={(e) => setNewRowDraft({ ...newRowDraft, descricao: e.target.value })}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') void handleCreateInlineRow();
                                      }}
                                      placeholder="Descrição"
                                      className="flex-1 min-w-0 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700"
                                    />
                                    {codeDescs.length > 1 && (
                                      <select
                                        aria-label={`Escolher descrição cadastrada para o código ${normCode}`}
                                        title={`${codeDescs.length} descrições para o código ${normCode}`}
                                        value=""
                                        onChange={(e) => {
                                          if (!e.target.value) return;
                                          setNewRowDraft((prev) => ({ ...prev, descricao: e.target.value }));
                                        }}
                                        className="w-5 h-6 shrink-0 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[10px] text-emerald-700 dark:text-emerald-300 cursor-pointer"
                                      >
                                        <option value="">▾ ({codeDescs.length} opções p/ {normCode})</option>
                                        {codeDescs.map((d) => (
                                          <option key={d} value={d}>
                                            {d}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <input
                                type="text"
                                value={newRowDraft.cidade_bairro}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, cidade_bairro: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCreateInlineRow();
                                }}
                                placeholder="Cidade / Bairro"
                                className="w-[175px] min-w-[175px] bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700"
                              />
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <div className="flex items-center gap-0.5 w-[132px] min-w-[132px]">
                                <input
                                  type="text"
                                  value={newRowDraft.rg}
                                  onChange={(e) => setNewRowDraft({ ...newRowDraft, rg: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') void handleInlineRgLookup('new');
                                  }}
                                  placeholder="RG"
                                  className="flex-1 min-w-0 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs rounded border border-emerald-300 dark:border-emerald-700 font-mono"
                                />
                                <button
                                  type="button"
                                  disabled={inlineRgBusyId === 'new'}
                                  onClick={() => void handleInlineRgLookup('new')}
                                  className="p-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                                  title="Buscar RG no Estoque (opcional)"
                                >
                                  {inlineRgBusyId === 'new' ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Search className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <select
                                value={newRowDraft.solicitante}
                                onChange={(e) => {
                                  const nextCdd = e.target.value;
                                  setNewRowDraft({
                                    ...newRowDraft,
                                    solicitante: nextCdd,
                                    canal: cddToCanal(nextCdd),
                                  });
                                }}
                                className="w-[138px] min-w-[138px] bg-white dark:bg-slate-900 px-2 py-1.5 text-[11px] rounded border border-emerald-300 dark:border-emerald-700 font-medium"
                              >
                                <option value="">—</option>
                                <option value="CDD BRASILIA">CDD BRASILIA</option>
                                <option value="CDD GAMA">CDD GAMA</option>
                              </select>
                            </td>
                            <td className="py-2 px-1.5 border-r border-emerald-200 dark:border-emerald-900">
                              <select
                                value={newRowDraft.status}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, status: e.target.value })}
                                className="w-[132px] min-w-[132px] bg-white dark:bg-slate-900 px-2 py-1.5 text-[11px] rounded border border-emerald-300 dark:border-emerald-700 font-semibold"
                              >
                                {ROUTE_STATUS_OPTIONS.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-1.5 text-right whitespace-nowrap border-r border-emerald-200 dark:border-emerald-900">
                              <button
                                type="button"
                                disabled={savingNewRow}
                                onClick={() => void handleCreateInlineRow()}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
                                title="Salvar nova linha"
                              >
                                {savingNewRow ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                                Salvar
                              </button>
                            </td>
                            <td className="py-2 px-2 text-center whitespace-nowrap">
                              <select
                                aria-label="Situação NOK nova linha"
                                value={newRowDraft.is_nok ? '1' : '0'}
                                onChange={(e) => setNewRowDraft({ ...newRowDraft, is_nok: e.target.value === '1' ? 1 : 0 })}
                                className={`px-2 py-1 rounded-md border text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none ${
                                  newRowDraft.is_nok
                                    ? 'bg-red-600 text-white border-red-700'
                                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-emerald-300 dark:border-emerald-700'
                                }`}
                              >
                                <option value="0" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                  OK
                                </option>
                                <option value="1" className="bg-white dark:bg-slate-900 text-red-700 dark:text-red-300">
                                  NOK
                                </option>
                              </select>
                            </td>
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              ) : (
                /* Summary Read Mode (supports Cor por Status, Azul por PDV, NOK red checkbox & drag/move) */
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-blue-950 text-white text-[11px] uppercase tracking-wider">
                      <th className="py-2.5 px-1.5 text-center w-8" title="Copiar Cliente + Cód. PDV">
                        <Copy className="w-3 h-3 mx-auto opacity-80" />
                      </th>
                      {canWrite && (
                        <th className="py-2.5 px-2 text-center w-9">
                          <input
                            type="checkbox"
                            checked={visibleRoutes.length > 0 && visibleRoutes.every((r) => selectedRouteIds.has(r.id))}
                            onChange={toggleSelectAllVisibleRoutes}
                            title="Selecionar todas as linhas exibidas"
                          />
                        </th>
                      )}
                      {canWrite && <th className="py-2.5 px-2 font-semibold text-center w-16">Ordem</th>}
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Previsão</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nº Chamado</th>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Canal</th>
                      <th className="py-2.5 px-2 font-semibold text-center">Mov.</th>
                      <th className="py-2.5 px-3 font-semibold">Cliente / PDV</th>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Setor</th>
                      <th className="py-2.5 px-3 font-semibold">Produto / Descrição</th>
                      <th className="py-2.5 px-3 font-semibold">Cidade / Bairro</th>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">RG / CDD</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                      {canWrite && <th className="py-2.5 px-3 font-semibold text-right">Ações</th>}
                      <th className="py-2.5 px-2.5 font-semibold text-center bg-red-900/90 text-red-100">NOK</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {loading ? (
                      <tr>
                        <td colSpan={15} className="py-12 text-center text-slate-500">
                          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                          Carregando programação de rotas...
                        </td>
                      </tr>
                    ) : visibleRoutes.length === 0 ? (
                      <tr>
                        <td colSpan={15} className="py-12 text-center text-slate-500 dark:text-slate-400">
                          <Truck className="w-8 h-8 mx-auto mb-2 opacity-30" />
                          <div className="font-medium text-slate-700 dark:text-slate-300">
                            Nenhum chamado encontrado para o filtro selecionado.
                          </div>
                          <div className="text-[11px] mt-1">
                            Mude para <strong>Modo Planilha</strong> ou clique em <strong>Novo Chamado</strong> para adicionar linhas.
                          </div>
                        </td>
                      </tr>
                    ) : (
                      visibleRoutes.map((item, idx) => {
                        const isBlue = filteredBandFlags[idx];
                        const isNok = Boolean(item.is_nok);
                        const isSelected = selectedRouteIds.has(item.id);
                        const isDragTarget = dragOverId === item.id && draggingId !== item.id;
                        const normCC = normalizeCanalAndCdd(item.canal, item.solicitante);
                        const mv = normalizeMovValue(item.mov);
                        const rowBgCls = getRowSurfaceClass(item.status, isNok, isBlue, rowColorMode);
                        return (
                          <tr
                            key={item.id}
                            draggable={canWrite}
                            onDragStart={() => setDraggingId(item.id)}
                            onDragOver={(e) => {
                              if (!canWrite) return;
                              e.preventDefault();
                              if (dragOverId !== item.id) setDragOverId(item.id);
                            }}
                            onDragLeave={() => {
                              if (dragOverId === item.id) setDragOverId(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              handleRowDrop(visibleRoutes, item.id);
                            }}
                            onDragEnd={() => {
                              setDraggingId(null);
                              setDragOverId(null);
                            }}
                            className={`transition-colors align-top ${rowBgCls} ${
                              isSelected ? 'ring-2 ring-inset ring-blue-600/75' : ''
                            } ${isDragTarget ? 'ring-2 ring-inset ring-blue-600' : ''} ${
                              draggingId === item.id ? 'opacity-50' : ''
                            }`}
                          >
                            <td className="py-2.5 px-1.5 text-center">
                              {(() => {
                                const copyKey = `sum-${item.id}`;
                                const isCopied = copiedClientKey === copyKey;
                                const previewText = [(item.cliente || '').trim(), (item.cod_pdv || '').trim()]
                                  .filter(Boolean)
                                  .join(' ');
                                return (
                                  <button
                                    type="button"
                                    disabled={!previewText}
                                    onClick={() => void handleCopyClientPdv(copyKey, item.cliente, item.cod_pdv)}
                                    title={previewText ? `Copiar: ${previewText}` : 'Sem Cliente/PDV'}
                                    className={`p-1 rounded transition-colors disabled:opacity-25 ${
                                      isCopied
                                        ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60'
                                        : 'text-slate-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                                    }`}
                                  >
                                    {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                );
                              })()}
                            </td>
                            {canWrite && (
                              <td className="py-2.5 px-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectRouteId(item.id)}
                                  className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
                                  title="Selecionar linha"
                                />
                              </td>
                            )}
                            {canWrite && (
                              <td className="py-2.5 px-1.5 whitespace-nowrap">
                                <div className="flex items-center justify-center gap-0.5">
                                  <span className="cursor-grab text-slate-400 hover:text-slate-700 p-0.5">
                                    <GripVertical className="w-3.5 h-3.5" />
                                  </span>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveRowStep(visibleRoutes, idx, -1)}
                                    className="p-0.5 rounded hover:bg-black/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                    title="Subir linha"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === visibleRoutes.length - 1}
                                    onClick={() => handleMoveRowStep(visibleRoutes, idx, 1)}
                                    className="p-0.5 rounded hover:bg-black/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                    title="Descer linha"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                            )}
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                              {formatDateBr(item.previsao)}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap text-slate-900 dark:text-white">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{item.num_chamado || '—'}</span>
                                {isLabasqueRoute(item) && (
                                  <span className="px-1.5 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700 text-[10px] font-extrabold uppercase tracking-wide">
                                    LABASQUE
                                  </span>
                                )}
                                {isNok && (
                                  <span className="px-1.5 py-0.5 rounded border border-red-500 bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                                    NOK
                                  </span>
                                )}
                              </div>
                              {item.nf && (
                                <div className="text-[10px] font-normal text-slate-500 mt-0.5">NF {item.nf}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-bold text-slate-700 dark:text-slate-200">
                              {normCC.canal || item.canal || '—'}
                            </td>
                            <td className="py-2.5 px-2 text-center">
                              {mv ? (
                                <span
                                  className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-bold ${
                                    mv === 'R'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  }`}
                                  title={mv === 'R' ? 'Recolha' : 'Instalação / Positivação'}
                                >
                                  {mv}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 min-w-[190px]">
                              <div className="font-semibold text-slate-900 dark:text-white leading-snug">
                                {item.cliente || '—'}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono mt-0.5">
                                PDV: {item.cod_pdv || '—'}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-mono text-slate-600 dark:text-slate-300">
                              {item.setor || '—'}
                            </td>
                            <td className="py-2.5 px-3 min-w-[190px]">
                              <div className="font-medium text-slate-800 dark:text-slate-200 leading-snug">
                                {item.descricao || '—'}
                              </div>
                              {item.prod && (
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                  Prod: {item.prod}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 min-w-[150px] text-slate-700 dark:text-slate-300">
                              <div className="leading-snug">{item.cidade_bairro || '—'}</div>
                              {item.obs_plus && (
                                <div
                                  className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1"
                                  title={item.obs_plus}
                                >
                                  Obs: {item.obs_plus}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                {item.rg || 'Sem RG'}
                              </div>
                              <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                                {normCC.solicitante || item.solicitante || '—'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {canWrite ? (
                                <select
                                  value={normalizeStatusKey(item.status)}
                                  onChange={(e) => void handleQuickStatusChange(item, e.target.value)}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold focus:outline-none cursor-pointer ${statusBadgeStyle(
                                    item.status
                                  )}`}
                                >
                                  {ROUTE_STATUS_OPTIONS.map((st) => (
                                    <option key={st} value={st} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className={`inline-block px-2 py-1 rounded-md border text-[11px] font-semibold ${statusBadgeStyle(item.status)}`}>
                                  {normalizeStatusKey(item.status)}
                                </span>
                              )}
                            </td>
                            {canWrite && (
                              <td className="py-2.5 px-3 whitespace-nowrap text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditRouteModal(item)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                    title="Editar chamado"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openDuplicateRouteModal(item)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                    title="Duplicar linha (sem nº de chamado, com data de hoje)"
                                  >
                                    <CopyPlus className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteConfirm({ kind: 'route', item })}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                    title="Excluir chamado"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <select
                                disabled={!canWrite}
                                aria-label="Situação NOK"
                                value={isNok ? '1' : '0'}
                                onChange={(e) => void handleToggleNok(item, e.target.value === '1')}
                                className={`px-2 py-1 rounded-md border text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none disabled:opacity-50 ${
                                  isNok
                                    ? 'bg-red-600 text-white border-red-700'
                                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                <option value="0" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                  OK
                                </option>
                                <option value="1" className="bg-white dark:bg-slate-900 text-red-700 dark:text-red-300">
                                  NOK
                                </option>
                              </select>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {filteredRoutes.length > visibleLimit && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                  Exibindo <strong>{visibleRoutes.length}</strong> de <strong>{filteredRoutes.length}</strong> chamados
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((prev) => prev + 150)}
                    className="px-3 py-1.5 rounded-lg font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Mostrar +150 linhas
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleLimit(filteredRoutes.length)}
                    className="px-3 py-1.5 rounded-lg font-semibold text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/40 hover:bg-blue-100/70"
                  >
                    Mostrar todos ({filteredRoutes.length})
                  </button>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 1.5: PAINEL DEDICADO — ROTA DO DIA & OBSERVAÇÕES GERAIS      */}
      {/* ================================================================ */}
      {subTab === 'dia' && rotasViewLayout === 'kanban' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Data da Rota do Dia:</span>
              <input
                type="date"
                value={diaDate}
                onChange={(e) => setDiaDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
              />
              <button
                type="button"
                onClick={() => setDiaDate(todayIso())}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={() => setDiaDate(addDaysIso(todayIso(), 1))}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                Amanhã
              </button>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => openNewRouteModalForDate(diaDate)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo Chamado no Dia
              </button>
            )}
          </div>
          <RotaKanbanBoard
            routes={routes.filter((r) => String(r.previsao || '').slice(0, 10) === diaDate)}
            canWrite={canWrite}
            routeStatusOptions={ROUTE_STATUS_OPTIONS}
            scopeLabel={`Rota do Dia (${diaDate.split('-').reverse().join('/')})`}
            onQuickStatusChange={handleQuickStatusChange}
            onToggleNok={(item) => void handleToggleNok(item, Number(item.is_nok || 0) !== 1)}
            onUpdateObsPlus={handleUpdateObsPlus}
            onOpenEditModal={openEditRouteModal}
            onDuplicateRoute={openDuplicateRouteModal}
          />
        </div>
      )}

      {subTab === 'dia' && rotasViewLayout === 'default' && (
        <RotaDiaPanel
          routes={routes}
          canWrite={canWrite}
          rowColorMode={rowColorMode}
          setRowColorMode={setRowColorMode}
          routeStatusOptions={ROUTE_STATUS_OPTIONS}
          reordering={reordering}
          onBulkUpdate={handleBulkUpdateRoutes}
          onMoveRowStep={handleMoveRowStep}
          onRowDrop={handleRowDrop}
          draggingId={draggingId}
          dragOverId={dragOverId}
          setDraggingId={setDraggingId}
          setDragOverId={setDragOverId}
          onQuickStatusChange={handleQuickStatusChange}
          onToggleNok={handleToggleNok}
          onUpdateObsPlus={handleUpdateObsPlus}
          onOpenEditModal={openEditRouteModal}
          onDuplicateRoute={openDuplicateRouteModal}
          onOpenNewModalForDate={openNewRouteModalForDate}
          onOpenPrintForDate={(dateIso) => {
            setPrintDateMode('day');
            setPrintDate(dateIso);
            setPrintExcludedIds(new Set());
            setSubTab('print');
          }}
          onDayDateChange={setDiaDate}
          onShowBanner={showBanner}
          syncTrigger={syncTrigger}
        />
      )}

      {/* ================================================================ */}
      {/* TAB 2: PRINT DIÁRIO AMBEV — PURO (SEM CABEÇALHO E SEM RODAPÉ)    */}
      {/* ================================================================ */}
      {subTab === 'print' && (
        <div className="space-y-3">
          {/* Controls bar (hidden in print) */}
          <div className="no-print bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setPrintDateMode('day')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                    printDateMode === 'day'
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Dia Específico
                </button>
                <button
                  type="button"
                  onClick={() => setPrintDateMode('period')}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                    printDateMode === 'period'
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Usar Filtro da Tela Principal
                </button>
              </div>

              {printDateMode === 'day' && (
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-slate-400" />
                  <input
                    type="date"
                    value={printDate}
                    onChange={(e) => {
                      setPrintDate(e.target.value);
                      setPrintExcludedIds(new Set());
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setPrintDate(todayIso())}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintDate(addDaysIso(todayIso(), 1))}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Amanhã
                  </button>
                </div>
              )}

              <select
                value={solicitanteFilter}
                onChange={(e) => setSolicitanteFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">CDD (Todos)</option>
                <option value="CDD BRASILIA">ON — CDD BRASILIA</option>
                <option value="CDD GAMA">OFF — CDD GAMA</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={printHideCancelled}
                  onChange={(e) => setPrintHideCancelled(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Ocultar cancelados
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingPng || printActiveAmbevRows.length === 0}
                onClick={() => void handleDownloadPrintPng()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {exportingPng ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Baixar Print PNG (HD)
              </button>
              <button
                type="button"
                disabled={exportingPng || printActiveAmbevRows.length === 0}
                onClick={() => void handleCopyPrintPng()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                Copiar Print (WhatsApp)
              </button>
              <button
                type="button"
                disabled={printActiveAmbevRows.length === 0}
                onClick={handleExportAmbevExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel (10 col.)
              </button>
              <button
                type="button"
                disabled={printActiveRows.length === 0}
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir
              </button>
            </div>
          </div>

          <div className="no-print flex items-center justify-end text-[11px] text-slate-500 dark:text-slate-400 px-1">
            <span className="font-mono tabular-nums">
              {printActiveAmbevRows.length} AMBEV · {printActiveRows.length} Impressão
            </span>
          </div>

          {/* Print Sheet — AMBEV + LABASQUE in window.print(); PNG Print excludes LABASQUE automatically */}
          <div className="bg-white text-slate-900 border border-blue-900 overflow-hidden">
            {printLabasqueCount > 0 && (
              <div className="hidden print:flex items-center justify-between px-3 py-1.5 bg-amber-50 border-b border-amber-400 text-[11px] font-bold text-amber-950">
                <span>ROTA COM MOVIMENTAÇÃO LABASQUE ({printLabasqueCount} item(ns) identificados abaixo)</span>
                <span>DATA: {printDateMode === 'day' ? formatDateBr(printDate) : 'PERÍODO FILTRADO'}</span>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="bg-blue-900 text-white text-[11px] font-bold uppercase tracking-wider">
                    <th className="no-print py-2.5 px-2 text-center w-20 border-r border-blue-800">
                      <div className="flex items-center justify-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={printCandidateRows.length > 0 && printExcludedIds.size === 0}
                          onChange={(e) => {
                            if (e.target.checked) setPrintExcludedIds(new Set());
                            else setPrintExcludedIds(new Set(printCandidateRows.map((r) => r.id)));
                          }}
                          title="Selecionar/desmarcar todos"
                        />
                        <span>Ordem</span>
                      </div>
                    </th>
                    {PRINT_COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        className={`py-2.5 px-2.5 border-r border-blue-800 last:border-r-0 whitespace-nowrap ${
                          col.align === 'center' ? 'text-center' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {printCandidateRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500">
                        Nenhum chamado encontrado para esta data. Selecione outra data acima ou mude para &ldquo;Usar Filtro da Tela Principal&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    printCandidateRows.map((r, idx) => {
                      const excluded = printExcludedIds.has(r.id);
                      const isBlue = printRowBandById.get(r.id) ?? false;
                      const isDragTarget = dragOverId === r.id && draggingId !== r.id;
                      const mv = normalizeMovValue(r.mov);
                      const isLabasque = isLabasqueRoute(r);
                      const isNok = Boolean(r.is_nok);

                      return (
                        <tr
                          key={r.id}
                          draggable={canWrite}
                          onDragStart={() => setDraggingId(r.id)}
                          onDragOver={(e) => {
                            if (!canWrite) return;
                            e.preventDefault();
                            if (dragOverId !== r.id) setDragOverId(r.id);
                          }}
                          onDragLeave={() => {
                            if (dragOverId === r.id) setDragOverId(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleRowDrop(printCandidateRows, r.id);
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverId(null);
                          }}
                          className={`${
                            excluded
                              ? 'no-print opacity-40 bg-slate-100 line-through'
                              : isLabasque
                              ? 'bg-amber-50'
                              : isBlue
                              ? 'bg-[#DBEAFE]'
                              : 'bg-white'
                          } ${isDragTarget ? 'ring-2 ring-inset ring-blue-600' : ''}`}
                        >
                          <td className="no-print py-2 px-1.5 text-center border-r border-slate-300 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-0.5">
                              <input
                                type="checkbox"
                                checked={!excluded}
                                onChange={() => togglePrintRow(r.id)}
                                className="mr-0.5"
                              />
                              {canWrite && (
                                <>
                                  <span className="cursor-grab text-slate-400 hover:text-slate-700">
                                    <GripVertical className="w-3.5 h-3.5" />
                                  </span>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveRowStep(printCandidateRows, idx, -1)}
                                    className="p-0.5 rounded hover:bg-black/10 text-slate-600 disabled:opacity-25"
                                    title="Subir linha"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === printCandidateRows.length - 1}
                                    onClick={() => handleMoveRowStep(printCandidateRows, idx, 1)}
                                    className="p-0.5 rounded hover:bg-black/10 text-slate-600 disabled:opacity-25"
                                    title="Descer linha"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono tabular-nums whitespace-nowrap border-r border-slate-300">
                            {formatDateBr(r.previsao)}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono font-bold whitespace-nowrap border-r border-slate-300">
                            <div>{r.num_chamado || '—'}</div>
                            {isNok && (
                              <span className="inline-block mt-0.5 px-1 py-0.5 rounded border border-red-600 bg-red-600 text-white text-[9px] font-extrabold uppercase">
                                NOK
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-center font-bold whitespace-nowrap border-r border-slate-300">
                            {normalizeCanalAndCdd(r.canal, r.solicitante).canal || r.canal || '—'}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-center font-bold border-r border-slate-300 ${
                              mv === 'R' ? 'text-amber-700' : mv === 'P' ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {mv || '—'}
                          </td>
                          <td className="py-2 px-2.5 font-medium border-r border-slate-300">
                            <span>{r.cliente || '—'}</span>
                            {isLabasque && (
                              <span className="inline-block ml-1.5 px-1.5 py-0.5 rounded border border-amber-500 bg-amber-100 text-amber-950 text-[10px] font-extrabold uppercase tracking-wide">
                                LABASQUE
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono font-bold whitespace-nowrap border-r border-slate-300">
                            {r.cod_pdv || '—'}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap border-r border-slate-300">
                            {r.setor || '—'}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono whitespace-nowrap border-r border-slate-300">
                            {r.prod || '—'}
                          </td>
                          <td className="py-2 px-2.5 border-r border-slate-300">{r.descricao || '—'}</td>
                          <td className="py-2 px-2.5">{r.cidade_bairro || '—'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: CADASTRO DE PDVs                                          */}
      {/* ================================================================ */}
      {subTab === 'pdvs' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pdvSearch}
                onChange={(e) => setPdvSearch(e.target.value)}
                placeholder="Pesquisar PDV por código, cliente, cidade/bairro, setor..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredPdvs.length} PDV(s) salvo(s)
              </span>
              {canWrite && (
                <button
                  type="button"
                  onClick={openNewPdvModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Novo PDV
                </button>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-2 text-center w-9" title="Copiar Cliente + Cód. PDV">
                      <Copy className="w-3 h-3 mx-auto opacity-75" />
                    </th>
                    <th className="py-2.5 px-3 font-semibold">Cód. PDV</th>
                    <th className="py-2.5 px-3 font-semibold">Cliente</th>
                    <th className="py-2.5 px-3 font-semibold">Cidade / Bairro</th>
                    <th className="py-2.5 px-3 font-semibold">Setor</th>
                    <th className="py-2.5 px-3 font-semibold">Canal</th>
                    <th className="py-2.5 px-3 font-semibold">CDD</th>
                    <th className="py-2.5 px-3 font-semibold">Endereço / Obs.</th>
                    {canWrite && <th className="py-2.5 px-3 font-semibold text-right">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredPdvs.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        <Building2 className="w-7 h-7 mx-auto mb-2 opacity-30" />
                        Nenhum PDV cadastrado.
                      </td>
                    </tr>
                  ) : (
                    filteredPdvs.map((p) => {
                      const norm = normalizeCanalAndCdd(p.canal, p.solicitante);
                      const copyKey = `pdv-${p.cod_pdv}`;
                      const isCopied = copiedClientKey === copyKey;
                      const previewText = [(p.cliente || '').trim(), (p.cod_pdv || '').trim()].filter(Boolean).join(' ');
                      return (
                        <tr key={p.cod_pdv} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              disabled={!previewText}
                              onClick={() => void handleCopyClientPdv(copyKey, p.cliente, p.cod_pdv)}
                              title={previewText ? `Copiar: ${previewText}` : 'Sem Cliente/PDV'}
                              className={`p-1 rounded transition-colors disabled:opacity-25 ${
                                isCopied
                                  ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60'
                                  : 'text-slate-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                              }`}
                            >
                              {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            {p.cod_pdv}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200">{p.cliente || '—'}</td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                              {p.cidade_bairro || '—'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">{p.setor || '—'}</td>
                          <td className="py-2.5 px-3 font-bold text-slate-700 dark:text-slate-300">{norm.canal || p.canal || '—'}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{norm.solicitante || p.solicitante || '—'}</td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
                            {[p.endereco, p.observacoes].filter(Boolean).join(' · ') || '—'}
                          </td>
                          {canWrite && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openEditPdvModal(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                title="Editar PDV"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteConfirm({ kind: 'pdv', item: p })}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Excluir PDV"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 4: RELATÓRIOS & INDICADORES                                  */}
      {/* ================================================================ */}
      {subTab === 'relatorios' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Painel consolidado de performance logística — ano base <strong className="font-mono text-slate-800 dark:text-slate-200">{selectedYear}</strong>
            </div>
            <button
              type="button"
              onClick={handleExportFullReportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              Exportar Relatório Excel (.xlsx)
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                Resumo Mensal por Status ({selectedYear})
              </h3>
              <span className="text-[11px] text-slate-500 tabular-nums">
                Total anual: {monthlyReport.totals.total} chamados
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3 text-left font-semibold">Mês</th>
                    <th className="py-2.5 px-2 font-semibold text-emerald-700 dark:text-emerald-400">Concluído</th>
                    <th className="py-2.5 px-2 font-semibold text-rose-700 dark:text-rose-400">Cancelado</th>
                    <th className="py-2.5 px-2 font-semibold">Ñ Autoriz.</th>
                    <th className="py-2.5 px-2 font-semibold">PDV Fech.</th>
                    <th className="py-2.5 px-2 font-semibold">Reagend.</th>
                    <th className="py-2.5 px-2 font-semibold">Andam.</th>
                    <th className="py-2.5 px-2 font-semibold">Agend.</th>
                    <th className="py-2.5 px-2 font-semibold">Em Rota</th>
                    <th className="py-2.5 px-2 font-semibold text-slate-900 dark:text-white">Total</th>
                    <th className="py-2.5 px-2 font-semibold">% Concl.</th>
                    <th className="py-2.5 px-2 font-semibold">Inst. (P)</th>
                    <th className="py-2.5 px-3 font-semibold">Rec. (R)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {monthlyReport.rows.map((m) => {
                    const pct = m.total > 0 ? Math.round((m.concluido / m.total) * 100) : 0;
                    return (
                      <tr key={m.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 text-left font-medium text-slate-800 dark:text-slate-200">{m.label}</td>
                        <td className="py-2 px-2 text-emerald-700 dark:text-emerald-400 font-semibold">{m.concluido || '—'}</td>
                        <td className="py-2 px-2 text-rose-600 dark:text-rose-400">{m.cancelado || '—'}</td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{m.nAutoriz || '—'}</td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{m.pdvFechado || '—'}</td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{m.reagendado || '—'}</td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{m.emAndamento || '—'}</td>
                        <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{m.agendado || '—'}</td>
                        <td className="py-2 px-2 text-blue-600 dark:text-blue-400">{m.emRota || '—'}</td>
                        <td className="py-2 px-2 font-bold text-slate-900 dark:text-white">{m.total}</td>
                        <td className="py-2 px-2 font-semibold">{m.total > 0 ? `${pct}%` : '—'}</td>
                        <td className="py-2 px-2 text-emerald-700 dark:text-emerald-400">{m.pCount || '—'}</td>
                        <td className="py-2 px-3 text-amber-700 dark:text-amber-400">{m.rCount || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100/80 dark:bg-slate-800 font-bold border-t border-slate-300 dark:border-slate-700">
                    <td className="py-2.5 px-3 text-left">TOTAL GERAL</td>
                    <td className="py-2.5 px-2 text-emerald-700 dark:text-emerald-400">{monthlyReport.totals.concluido}</td>
                    <td className="py-2.5 px-2 text-rose-600 dark:text-rose-400">{monthlyReport.totals.cancelado}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.nAutoriz}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.pdvFechado}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.reagendado}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.emAndamento}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.agendado}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.emRota}</td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.total}</td>
                    <td className="py-2.5 px-2">
                      {monthlyReport.totals.total > 0
                        ? `${Math.round((monthlyReport.totals.concluido / monthlyReport.totals.total) * 100)}%`
                        : '0%'}
                    </td>
                    <td className="py-2.5 px-2">{monthlyReport.totals.pCount}</td>
                    <td className="py-2.5 px-3">{monthlyReport.totals.rCount}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Volume por CDD (BRASILIA / GAMA)
                </h3>
                <span className="text-[11px] text-slate-500 tabular-nums">{bySolicitanteReport.length} unidades</span>
              </div>
              {bySolicitanteReport.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">Sem dados no período selecionado.</div>
              ) : (
                <div className="space-y-2.5">
                  {bySolicitanteReport.map((item) => {
                    const pct = item.total > 0 ? Math.round((item.concluded / item.total) * 100) : 0;
                    const barW = kpis.total > 0 ? Math.max(4, Math.round((item.total / kpis.total) * 100)) : 0;
                    return (
                      <div key={item.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{item.name}</span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0 ml-2">
                            {item.total} total · P:{item.pCount} / R:{item.rCount} · {pct}% concl.
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-blue-600 rounded-full" style={{ width: `${barW}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Principais Cidades / Bairros Atendidos
                </h3>
                <span className="text-[11px] text-slate-500">Top {topCidadesReport.length}</span>
              </div>
              {topCidadesReport.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">Sem dados no período selecionado.</div>
              ) : (
                <div className="space-y-2">
                  {topCidadesReport.map((c) => {
                    const share = kpis.total > 0 ? Math.round((c.count / kpis.total) * 100) : 0;
                    return (
                      <div key={c.name} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                        <span className="text-slate-700 dark:text-slate-300 truncate">{c.name}</span>
                        <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold shrink-0 ml-2">
                          {c.count} <span className="text-slate-400 font-normal">({share}%)</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL: CRIAR / EDITAR CHAMADO DE ROTA                            */}
      {/* ================================================================ */}
      {routeModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                  {draft.id
                    ? 'Editar Chamado de Rota'
                    : isDuplicatingRoute
                      ? 'Duplicar Linha da Rota'
                      : 'Novo Chamado de Rota'}
                </h3>
                {isDuplicatingRoute && !draft.id && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                    Dados do PDV/entrega copiados sem o nº do chamado e com a data de hoje preenchida (pode alterar a data livremente).
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRouteModalOpen(false);
                  setIsDuplicatingRoute(false);
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRoute} className="overflow-y-auto p-5 space-y-5">
              {/* Optional RG Stock Lookup Strip */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useRgLookup}
                      onChange={(e) => {
                        setUseRgLookup(e.target.checked);
                        setRgMatchInfo(null);
                      }}
                      className="rounded border-slate-300"
                    />
                    <PackageSearch className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    Buscar produto no Estoque pelo RG (opcional)
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {useRgLookup ? 'Puxa etiqueta, marca e modelo do estoque' : 'Digitação livre sem vincular RG'}
                  </span>
                </div>

                {useRgLookup && (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={draft.rg}
                      onChange={(e) => setDraft({ ...draft, rg: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleRgStockLookup();
                        }
                      }}
                      placeholder="Digite ou bipe o RG do equipamento (ex: 123456)"
                      className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono"
                    />
                    <button
                      type="button"
                      disabled={rgSearching}
                      onClick={() => void handleRgStockLookup()}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60"
                    >
                      {rgSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                      Buscar no Estoque
                    </button>
                  </div>
                )}

                {rgMatchInfo && (
                  <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">{rgMatchInfo}</div>
                )}
              </div>

              {/* Contrato Selector (AMBEV default vs LABASQUE) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Contrato
                  </label>
                  <select
                    value={normalizeRouteContrato(draft.contrato)}
                    onChange={(e) => setDraft({ ...draft, contrato: normalizeRouteContrato(e.target.value) })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold shadow-xs"
                  >
                    {CONTRATO_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Situação NOK
                  </label>
                  <select
                    value={draft.is_nok ? '1' : '0'}
                    onChange={(e) => setDraft({ ...draft, is_nok: e.target.value === '1' ? 1 : 0 })}
                    className={`w-full px-2.5 py-2 text-xs rounded-lg border font-bold shadow-xs ${
                      draft.is_nok
                        ? 'border-red-500 bg-red-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'
                    }`}
                  >
                    <option value="0" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                      OK
                    </option>
                    <option value="1" className="bg-white dark:bg-slate-900 text-red-700 dark:text-red-300">
                      NOK
                    </option>
                  </select>
                </div>
              </div>

              {/* Section 1: 10 Ambev Print Fields */}
              <div className="space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5" />
                  Campos do Print Ambev (10 colunas)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Previsão (Data) *
                    </label>
                    <input
                      type="date"
                      value={draft.previsao}
                      onChange={(e) => setDraft({ ...draft, previsao: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Nº Chamado
                    </label>
                    <input
                      type="text"
                      value={draft.num_chamado}
                      onChange={(e) => setDraft({ ...draft, num_chamado: e.target.value })}
                      placeholder="Ex: 5234109"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Canal (ON / OFF)
                    </label>
                    <select
                      value={draft.canal}
                      onChange={(e) => {
                        const nextCanal = e.target.value;
                        setDraft({ ...draft, canal: nextCanal, solicitante: canalToCdd(nextCanal) });
                      }}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="">Selecione...</option>
                      <option value="ON">ON (CDD BRASILIA)</option>
                      <option value="OFF">OFF (CDD GAMA)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Mov. (P / R)
                    </label>
                    <select
                      value={normalizeMovValue(draft.mov)}
                      onChange={(e) => setDraft({ ...draft, mov: normalizeMovValue(e.target.value) })}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">Selecione...</option>
                      {MOV_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* PDV Row with smart autocomplete */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Cód. PDV
                    </label>
                    <input
                      type="text"
                      list="logistics-pdv-codes"
                      value={draft.cod_pdv}
                      onChange={(e) => handlePdvCodeChange(e.target.value)}
                      placeholder="Digite o cód."
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase"
                    />
                  </div>

                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Cliente *
                    </label>
                    <input
                      type="text"
                      value={draft.cliente}
                      onChange={(e) => setDraft({ ...draft, cliente: e.target.value })}
                      placeholder="Nome fantasia / Razão social do PDV"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Setor
                    </label>
                    <input
                      type="text"
                      value={draft.setor}
                      onChange={(e) => setDraft({ ...draft, setor: e.target.value })}
                      placeholder="Ex: 104"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>
                </div>

                {pdvMatchInfo && (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {pdvMatchInfo}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Prod.
                    </label>
                    <input
                      type="text"
                      list="logistics-prod-codes"
                      value={draft.prod}
                      onChange={(e) => handleModalProdChange(e.target.value)}
                      placeholder="Ex: 118751"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    {(() => {
                      const normCode = (draft.prod || '').trim().toUpperCase();
                      const modalCodeDescs = prodDescriptionsMap.get(normCode) || [];
                      const descListId =
                        modalCodeDescs.length > 0
                          ? `logistics-prod-descs-${normCode}`
                          : 'logistics-all-descs';
                      return (
                        <>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Descrição
                            {modalCodeDescs.length > 1 && (
                              <span className="ml-1.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                                ({modalCodeDescs.length} variações)
                              </span>
                            )}
                          </label>
                          <input
                            type="text"
                            list={descListId}
                            value={draft.descricao}
                            onChange={(e) => setDraft({ ...draft, descricao: e.target.value })}
                            placeholder="Descrição do produto"
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                          {modalCodeDescs.length > 1 && (
                            <div className="mt-1.5 flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                              {modalCodeDescs.map((opt) => {
                                const isActive = draft.descricao.trim().toUpperCase() === opt.toUpperCase();
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => setDraft({ ...draft, descricao: opt })}
                                    className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                                      isActive
                                        ? 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Cidade / Bairro
                    </label>
                    <input
                      type="text"
                      value={draft.cidade_bairro}
                      onChange={(e) => setDraft({ ...draft, cidade_bairro: e.target.value })}
                      placeholder="Ex: TAGUATINGA / CENTRO"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Controle Interno & Status */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Controle Interno & Acompanhamento (não aparece no Print Ambev)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Status
                    </label>
                    <select
                      value={draft.status}
                      onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      {ROUTE_STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      CDD (BRASILIA / GAMA)
                    </label>
                    <select
                      value={draft.solicitante}
                      onChange={(e) => {
                        const nextCdd = e.target.value;
                        setDraft({ ...draft, solicitante: nextCdd, canal: cddToCanal(nextCdd) });
                      }}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                    >
                      <option value="">Selecione...</option>
                      {CDD_OPTIONS.map((cdd) => (
                        <option key={cdd} value={cdd}>
                          {cdd}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      RG (Manual)
                    </label>
                    <input
                      type="text"
                      value={draft.rg}
                      onChange={(e) => setDraft({ ...draft, rg: e.target.value })}
                      placeholder="Opcional"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Nota Fiscal (NF)
                    </label>
                    <input
                      type="text"
                      value={draft.nf}
                      onChange={(e) => setDraft({ ...draft, nf: e.target.value })}
                      placeholder="Opcional"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Abertura
                    </label>
                    <input
                      type="date"
                      value={draft.abertura}
                      onChange={(e) => setDraft({ ...draft, abertura: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Data Venc.
                    </label>
                    <input
                      type="date"
                      value={draft.data_venc}
                      onChange={(e) => setDraft({ ...draft, data_venc: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Obs. Plus
                    </label>
                    <input
                      type="text"
                      value={draft.obs_plus}
                      onChange={(e) => setDraft({ ...draft, obs_plus: e.target.value })}
                      placeholder="Observações da rota / motorista / ocorrência"
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.savePdv}
                      onChange={(e) => setDraft({ ...draft, savePdv: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    Salvar / atualizar Cód. PDV, Cliente e Cidade/Bairro
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {draft.id && (
                    <button
                      type="button"
                      disabled={savingRoute}
                      onClick={() => {
                        setDraft((prev) => ({
                          ...prev,
                          id: undefined,
                          previsao: todayIso(),
                          num_chamado: '',
                          rg: '',
                          nf: '',
                          abertura: todayIso(),
                          data_venc: '',
                          status: 'AGENDADO',
                          is_nok: 0,
                        }));
                        setIsDuplicatingRoute(true);
                        setUseRgLookup(false);
                        setRgMatchInfo(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50"
                      title="Criar uma nova linha com os mesmos dados, sem o nº de chamado e com data de hoje"
                    >
                      <CopyPlus className="w-3.5 h-3.5" />
                      Duplicar esta linha
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRouteModalOpen(false);
                      setIsDuplicatingRoute(false);
                    }}
                    className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancelar
                  </button>
                  {!draft.id && (
                    <button
                      type="button"
                      disabled={savingRoute}
                      onClick={() => void saveRouteInternal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-60"
                      title="Salva esta entrega e mantém os dados do PDV abertos sem chamado para lançar mais uma"
                    >
                      {savingRoute ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CopyPlus className="w-3.5 h-3.5" />}
                      Salvar e +1 cópia
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingRoute}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60"
                  >
                    {savingRoute ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    {draft.id ? 'Salvar Alterações' : 'Adicionar à Rota'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL: CRIAR / EDITAR PDV                                        */}
      {/* ================================================================ */}
      {pdvModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                Cadastro de PDV
              </h3>
              <button
                type="button"
                onClick={() => setPdvModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePdv} className="p-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Cód. PDV *
                  </label>
                  <input
                    type="text"
                    required
                    value={pdvDraft.cod_pdv}
                    onChange={(e) => setPdvDraft({ ...pdvDraft, cod_pdv: e.target.value.toUpperCase() })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Cliente
                  </label>
                  <input
                    type="text"
                    value={pdvDraft.cliente}
                    onChange={(e) => setPdvDraft({ ...pdvDraft, cliente: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Cidade / Bairro
                  </label>
                  <input
                    type="text"
                    value={pdvDraft.cidade_bairro}
                    onChange={(e) => setPdvDraft({ ...pdvDraft, cidade_bairro: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Setor
                  </label>
                  <input
                    type="text"
                    value={pdvDraft.setor}
                    onChange={(e) => setPdvDraft({ ...pdvDraft, setor: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Canal (ON / OFF)
                  </label>
                  <select
                    value={pdvDraft.canal || 'ON'}
                    onChange={(e) => {
                      const nextCanal = e.target.value;
                      setPdvDraft({ ...pdvDraft, canal: nextCanal, solicitante: canalToCdd(nextCanal) });
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    <option value="ON">ON (CDD BRASILIA)</option>
                    <option value="OFF">OFF (CDD GAMA)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    CDD
                  </label>
                  <select
                    value={pdvDraft.solicitante || 'CDD BRASILIA'}
                    onChange={(e) => {
                      const nextCdd = e.target.value;
                      setPdvDraft({ ...pdvDraft, solicitante: nextCdd, canal: cddToCanal(nextCdd) });
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                  >
                    {CDD_OPTIONS.map((cdd) => (
                      <option key={cdd} value={cdd}>
                        {cdd}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Endereço Completo (opcional)
                </label>
                <input
                  type="text"
                  value={pdvDraft.endereco}
                  onChange={(e) => setPdvDraft({ ...pdvDraft, endereco: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Observações de Entrega (horário, contato, restrições)
                </label>
                <textarea
                  rows={2}
                  value={pdvDraft.observacoes}
                  onChange={(e) => setPdvDraft({ ...pdvDraft, observacoes: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPdvModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPdv}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800"
                >
                  {savingPdv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Salvar PDV
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL: CONFIRMAR IMPORTAÇÃO DE PLANILHA EXCEL                    */}
      {/* ================================================================ */}
      {importModalOpen && importPreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                Confirmar Importação de Rotas
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                <div>
                  Arquivo: <strong className="text-slate-900 dark:text-white">{importPreview.fileName}</strong>
                </div>
                <div>
                  Chamados identificados:{' '}
                  <strong className="font-mono text-blue-700 dark:text-blue-400">{importPreview.rows.length}</strong>
                </div>
                <div className="text-[11px] text-slate-500">
                  Abas lidas: {importPreview.sheets.join(', ')}
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importMode === 'append'}
                    onChange={() => setImportMode('append')}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">Acrescentar sem duplicar (Recomendado)</div>
                    <div className="text-[11px] text-slate-500">
                      Mantém o histórico existente, adiciona apenas chamados novos e atualiza o cadastro de PDVs.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="importMode"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-semibold text-rose-700 dark:text-rose-400">Substituir toda a base de rotas</div>
                    <div className="text-[11px] text-slate-500">
                      Apaga os chamados atuais e grava apenas o conteúdo desta planilha (o cadastro de PDVs é preservado).
                    </div>
                  </div>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleConfirmImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60"
                >
                  {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {importing ? 'Importando...' : 'Importar Agora'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL: CONFIRMAÇÃO DE EXCLUSÃO                                   */}
      {/* ================================================================ */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 shadow-2xl">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
              Confirmar exclusão
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {deleteConfirm.kind === 'route'
                ? `Deseja remover o chamado ${deleteConfirm.item.num_chamado || 'S/N'} (${deleteConfirm.item.cliente}) da rota de ${formatDateBr(deleteConfirm.item.previsao)}?`
                : `Deseja excluir o PDV ${deleteConfirm.item.cod_pdv} (${deleteConfirm.item.cliente}) do cadastro permanente?`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
