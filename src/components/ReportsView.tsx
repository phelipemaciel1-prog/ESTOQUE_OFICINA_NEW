import { getTodayIsoSp } from '../lib/brTime';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  RotateCcw,
  Save,
  Sparkles,
  Table,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  DEFAULT_VISIBLE_COLUMNS,
  LOGSMART_CARGA_COLUMNS,
  MASTER_COLUMNS,
  getEquipmentCellValue,
} from '../lib/columns';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getReturnCategoryLabel,
  hasExplicitNfRetornoRecord,
  isEligibleForNfRetorno,
  type NfRetornoStage,
} from '../lib/nfRetorno';
import { exportNfRetornoWorkbook } from '../lib/nfRetornoExcel';
import {
  buildBreakdownFromRows,
  buildWhatsappSummaryText,
  exportStyledReportExcel,
  exportStyledReportPdf,
  isNoWrapColumn,
  type BreakdownSection,
  type ReportColumn,
  type ReportExportPayload,
  type ReportSummaryMetric,
} from '../lib/reportExports';
import { fetchServerSyncState } from '../oficina/utils/networkSync';
import { isOrderCompleted, type ServiceOrder } from '../oficina/types';
import {
  EQUIPMENT_TAG_OPTIONS,
  SEGREGATED_INVESTIGATION_STATUSES,
  type AdminDiariasPayload,
  type AuthUser,
  type CatalogItem,
  type CompanySettings,
  type Equipment,
  type ExitRecord,
  type ImportDiff,
  type ImportVersion,
  type InventorySession,
  type LogisticsRoute,
  type PermissionKey,
  type SegregatedEquipment,
  type StockColumnsAdminConfig,
} from '../types';

type ReportMode =
  | 'ESTOQUE'
  | 'SELECIONADOS'
  | 'OFICINA_CUSTOM'
  | 'NF_RETORNO'
  | 'SEGREGADOS'
  | 'ROTAS'
  | 'SAIDAS'
  | 'INVENTARIO'
  | 'DIVERGENCIAS'
  | 'DIARIAS_ADMIN'
  | 'ONE_TAP_OFICINA'
  | 'ONE_TAP_ROTAS'
  | 'ONE_TAP_NF_RETORNO';

interface SavedReportPreset {
  id: string;
  name: string;
  mode: ReportMode;
  filters: {
    cdd: string;
    status: string;
    condicao: string;
    logomarca: string;
    tagFilter: string;
    nfRetornoFilter: string;
    ruaFilter: string;
    searchQuery: string;
    oficinaSituacao: string;
    oficinaComOs: 'TODOS' | 'COM_OS' | 'SEM_OS';
    oficinaComFotos: 'TODOS' | 'COM_FOTOS' | 'SEM_FOTOS';
    dateFrom: string;
    dateTo: string;
    nfStageFilter: 'TODOS' | NfRetornoStage;
    nfIncludeInactive: boolean;
    segStatusFilter: string;
    rotaStatusFilter: string;
    rotaMovFilter: string;
    rotaNokOnly: boolean;
    diariaPerson: string;
    diariaType: 'TODOS' | 'DIARIA' | 'CARGA_DESCARGA' | 'ADIANTAMENTO';
    diariaSettled: 'TODOS' | 'ABERTO' | 'ACERTADO';
  };
  columnOrder: 'CARGA' | 'PAINEL';
  selectedCols: string[];
  selectedOficinaCols: string[];
  includeLetterhead: boolean;
  includeSummaryBlock: boolean;
  paperFormat: 'a4' | 'a3';
}

interface ReportsViewProps {
  user?: AuthUser;
  company: CompanySettings;
  catalogs: CatalogItem[];
  preselectedRgs: string[];
  stockColumnsConfig?: StockColumnsAdminConfig;
}

const PRESETS_STORAGE_KEY = 'tec_reports_saved_presets_v1';

const EQUIPMENT_MODES: ReportMode[] = ['ESTOQUE', 'SELECIONADOS'];

const OFICINA_REPORT_COLUMNS: ReportColumn[] = [
  { key: 'rg', label: 'RG', noWrap: true },
  { key: 'osOrcamento', label: 'OS Orçamento', noWrap: true },
  { key: 'osReprocesso', label: 'OS Reprocesso', noWrap: true },
  { key: 'cdd', label: 'CDD' },
  { key: 'marca', label: 'Logomarca' },
  { key: 'modelo', label: 'Modelo' },
  { key: 'referenciaAmbev', label: 'Etiqueta', noWrap: true },
  { key: 'stockStatus', label: 'Status Estoque' },
  { key: 'stockCondicao', label: 'Condição Estoque' },
  { key: 'situacaoAtual', label: 'Situação Oficina' },
  { key: 'statusOS', label: 'Status OS' },
  { key: 'parecerTecnico', label: 'Parecer Técnico' },
  { key: 'tecnicoResponsavel', label: 'Técnico Resp.' },
  { key: 'anexosCount', label: 'Qtd Fotos', noWrap: true, align: 'right' },
  { key: 'temperaturaFinal', label: 'Temp. Final', noWrap: true, align: 'center' },
  { key: 'dataAvaliacao', label: 'Data Avaliação', noWrap: true, align: 'center' },
  { key: 'dataFinalizacao', label: 'Data Finalização', noWrap: true, align: 'center' },
  { key: 'observacoes', label: 'Observações' },
];

const DEFAULT_OFICINA_REPORT_COLS = [
  'rg',
  'osOrcamento',
  'cdd',
  'marca',
  'modelo',
  'situacaoAtual',
  'parecerTecnico',
  'tecnicoResponsavel',
  'anexosCount',
  'dataAvaliacao',
];

const REPORT_BASE_CARDS: Array<{
  id: ReportMode;
  label: string;
  shortDesc: string;
  adminOnly?: boolean;
  permKey?: PermissionKey;
}> = [
  { id: 'ESTOQUE', label: 'Estoque', shortDesc: 'Completo ou filtrado (CDD, marcação, NF, rua)', permKey: 'report_stock' },
  { id: 'SELECIONADOS', label: 'Selecionados', shortDesc: 'Itens marcados no Painel Inicial', permKey: 'report_stock' },
  { id: 'OFICINA_CUSTOM', label: 'Oficina & OS', shortDesc: 'Cruza OS, estoque, parecer e fotos', permKey: 'report_oficina' },
  { id: 'NF_RETORNO', label: 'NF Retorno MTF', shortDesc: 'Etapas, chaves de acesso e coleta', permKey: 'report_nf_retorno' },
  { id: 'SEGREGADOS', label: 'Segregados', shortDesc: 'Equipamentos em apuração fora do estoque', permKey: 'report_stock' },
  { id: 'ROTAS', label: 'Rotas & Logística', shortDesc: 'Chamados por período, status e NOK', permKey: 'report_rotas' },
  { id: 'SAIDAS', label: 'Saídas / Baixas', shortDesc: 'Histórico com filtro de datas e motivo', permKey: 'report_exits' },
  { id: 'INVENTARIO', label: 'Inventário', shortDesc: 'Encontrados e pendentes por sessão', permKey: 'run_inventory' },
  { id: 'DIVERGENCIAS', label: 'Divergências', shortDesc: 'Conferência por importação Log Smart', permKey: 'report_stock' },
  { id: 'DIARIAS_ADMIN', label: 'Diárias (Admin)', shortDesc: 'Diárias, carga/descarga e adiantamentos', adminOnly: true, permKey: 'view_diarias' },
];

function diffDaysFromTodaySp(rawDate?: string | null): number | null {
  const ts = parseDateBrOrIso(rawDate);
  if (!ts) return null;
  const todayIso = getTodayIsoSp();
  const todayTs = new Date(`${todayIso}T00:00:00`).getTime();
  return Math.floor((todayTs - ts) / 86400000);
}

function parseDateBrOrIso(val?: string | null): number {
  const s = String(val || '').trim();
  if (!s) return 0;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return new Date(`${br[3]}-${br[2]}-${br[1]}T00:00:00`).getTime() || 0;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00`).getTime() || 0;
  return 0;
}

function formatCurrencyBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
}

function loadSavedPresets(): SavedReportPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  user,
  company,
  catalogs,
  preselectedRgs,
  stockColumnsConfig,
}) => {
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const [mode, setMode] = useState<ReportMode>(preselectedRgs.length > 0 ? 'SELECIONADOS' : 'ESTOQUE');

  // Common combinable filters
  const [cdd, setCdd] = useState('TODOS');
  const [status, setStatus] = useState('TODOS');
  const [condicao, setCondicao] = useState('TODOS');
  const [logomarca, setLogomarca] = useState('TODOS');
  const [tagFilter, setTagFilter] = useState('TODOS');
  const [nfRetornoFilter, setNfRetornoFilter] = useState('TODOS');
  const [ruaFilter, setRuaFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Oficina specific filters
  const [oficinaSituacao, setOficinaSituacao] = useState('TODOS');
  const [oficinaComOs, setOficinaComOs] = useState<'TODOS' | 'COM_OS' | 'SEM_OS'>('TODOS');
  const [oficinaComFotos, setOficinaComFotos] = useState<'TODOS' | 'COM_FOTOS' | 'SEM_FOTOS'>('TODOS');
  const [selectedOficinaCols, setSelectedOficinaCols] = useState<string[]>(DEFAULT_OFICINA_REPORT_COLS);

  // NF Retorno specific filters
  const [nfStageFilter, setNfStageFilter] = useState<'TODOS' | NfRetornoStage>('TODOS');
  const [nfIncludeInactive, setNfIncludeInactive] = useState(true);

  // Segregados specific filters
  const [segStatusFilter, setSegStatusFilter] = useState('TODOS');

  // Rotas specific filters
  const [rotaStatusFilter, setRotaStatusFilter] = useState('TODOS');
  const [rotaMovFilter, setRotaMovFilter] = useState('TODOS');
  const [rotaNokOnly, setRotaNokOnly] = useState(false);

  // Admin Diárias specific filters
  const [diariaPerson, setDiariaPerson] = useState('');
  const [diariaType, setDiariaType] = useState<'TODOS' | 'DIARIA' | 'CARGA_DESCARGA' | 'ADIANTAMENTO'>('TODOS');
  const [diariaSettled, setDiariaSettled] = useState<'TODOS' | 'ABERTO' | 'ACERTADO'>('TODOS');

  // Columns & Output Options
  const [columnOrder, setColumnOrder] = useState<'CARGA' | 'PAINEL'>('CARGA');
  const [selectedCols, setSelectedCols] = useState<string[]>(DEFAULT_VISIBLE_COLUMNS);
  const [includeLetterhead, setIncludeLetterhead] = useState(true);
  const [includeSummaryBlock, setIncludeSummaryBlock] = useState(true);
  const [paperFormat, setPaperFormat] = useState<'a4' | 'a3'>('a4');

  // Saved presets & collapsible filters (Etapa 8)
  const [savedPresets, setSavedPresets] = useState<SavedReportPreset[]>(() => loadSavedPresets());
  const [presetNameInput, setPresetNameInput] = useState('');
  const [showSavePresetForm, setShowSavePresetForm] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const generatedBy = user?.full_name || 'Sistema';
  const userPerms = user?.permissions || [];
  const hasSpecificReportPerms = userPerms.some((p) => p.startsWith('report_'));
  const canUseReportPerm = (permKey?: PermissionKey, adminOnly?: boolean) => {
    if (isAdmin) return true;
    if (adminOnly) return userPerms.includes('view_diarias');
    if (!permKey) return true;
    if (hasSpecificReportPerms) return userPerms.includes(permKey);
    return userPerms.includes('export_reports') || userPerms.includes('print_reports');
  };

  // Auxiliary lists
  const [inventories, setInventories] = useState<InventorySession[]>([]);
  const [selectedInvId, setSelectedInvId] = useState<number | ''>('');
  const [versions, setVersions] = useState<ImportVersion[]>([]);
  const [selectedVerId, setSelectedVerId] = useState<number | ''>('');

  // Preview state
  const [rawEquipments, setRawEquipments] = useState<Equipment[] | null>(null);
  const [previewPayload, setPreviewPayload] = useState<ReportExportPayload | null>(null);
  const [previewPageSize, setPreviewPageSize] = useState<number>(200);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const cddList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CDD'), [catalogs]);
  const statusList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'STATUS'), [catalogs]);
  const condList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CONDICAO'), [catalogs]);
  const marcaList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'MARCA'), [catalogs]);
  const customTagsList = useMemo(() => {
    const dynamic = catalogs
      .filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE' && c.is_active)
      .map((c) => c.name);
    const defaults = EQUIPMENT_TAG_OPTIONS.map((t) => t.value);
    return Array.from(new Set([...dynamic, ...defaults]));
  }, [catalogs]);

  const orderedMasterColumns = useMemo(() => {
    const labelOverrides = stockColumnsConfig?.labels || {};
    const withLabels = MASTER_COLUMNS.map((c) => ({
      ...c,
      label: labelOverrides[c.key] || c.label,
    }));
    const extended = [
      ...withLabels,
      { key: 'tag_type', label: 'Marcação', defaultVisible: false },
      { key: 'tag_comment', label: 'Obs. Marcação', defaultVisible: false },
      { key: 'nf_retorno_status', label: 'Etapa NF Retorno', defaultVisible: false },
      { key: 'nf_retorno_date', label: 'Data NF Retorno', defaultVisible: false },
    ];
    if (columnOrder === 'PAINEL') return extended;
    const rank = new Map(LOGSMART_CARGA_COLUMNS.map((k, idx) => [k, idx]));
    return [...extended].sort((a, b) => {
      const ra = rank.has(a.key) ? (rank.get(a.key) as number) : 999;
      const rb = rank.has(b.key) ? (rank.get(b.key) as number) : 999;
      return ra - rb;
    });
  }, [columnOrder, stockColumnsConfig]);

  useEffect(() => {
    apiFetch<{ inventories: InventorySession[] }>('/api/inventories')
      .then((r) => {
        setInventories(r.inventories || []);
        if (r.inventories?.length > 0) setSelectedInvId(r.inventories[0].id);
      })
      .catch(() => {
        // ignore if user has no inventory access
      });
    apiFetch<{ versions: ImportVersion[] }>('/api/imports')
      .then((r) => {
        setVersions(r.versions || []);
        if (r.versions?.length > 0) setSelectedVerId(r.versions[0].id);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  // Dynamically sync preview columns when user toggles columns on an open stock preview
  useEffect(() => {
    if (!rawEquipments || !EQUIPMENT_MODES.includes(mode) || !previewPayload) return;
    const activeDefs = orderedMasterColumns.filter((c) => selectedCols.includes(c.key));
    const headers: ReportColumn[] = activeDefs.map((c) => ({ key: c.key, label: c.label }));
    const rows = rawEquipments.map((eq) => {
      const r: Record<string, string> = {};
      for (const h of headers) {
        r[h.key] = h.key === 'nf_retorno_date'
          ? formatIsoDateBr(eq.nf_retorno_date)
          : getEquipmentCellValue(eq, h.key);
      }
      return r;
    });
    setPreviewPayload((prev) => (prev ? { ...prev, headers, rows } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawEquipments, orderedMasterColumns, selectedCols, mode]);

  const showTempFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg((cur) => (cur === msg ? null : cur)), 3500);
  };

  const resetFilters = () => {
    setCdd('TODOS');
    setStatus('TODOS');
    setCondicao('TODOS');
    setLogomarca('TODOS');
    setTagFilter('TODOS');
    setNfRetornoFilter('TODOS');
    setRuaFilter('');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setOficinaSituacao('TODOS');
    setOficinaComOs('TODOS');
    setOficinaComFotos('TODOS');
    setNfStageFilter('TODOS');
    setNfIncludeInactive(true);
    setSegStatusFilter('TODOS');
    setRotaStatusFilter('TODOS');
    setRotaMovFilter('TODOS');
    setRotaNokOnly(false);
    setDiariaPerson('');
    setDiariaType('TODOS');
    setDiariaSettled('TODOS');
  };

  const handleSavePreset = () => {
    const cleanName = presetNameInput.trim();
    if (!cleanName) return;
    const next: SavedReportPreset = {
      id: `${Date.now()}`,
      name: cleanName,
      mode,
      filters: {
        cdd,
        status,
        condicao,
        logomarca,
        tagFilter,
        nfRetornoFilter,
        ruaFilter,
        searchQuery,
        oficinaSituacao,
        oficinaComOs,
        oficinaComFotos,
        dateFrom,
        dateTo,
        nfStageFilter,
        nfIncludeInactive,
        segStatusFilter,
        rotaStatusFilter,
        rotaMovFilter,
        rotaNokOnly,
        diariaPerson,
        diariaType,
        diariaSettled,
      },
      columnOrder,
      selectedCols,
      selectedOficinaCols,
      includeLetterhead,
      includeSummaryBlock,
      paperFormat,
    };
    const updated = [next, ...savedPresets].slice(0, 20);
    setSavedPresets(updated);
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(updated));
    setPresetNameInput('');
    setShowSavePresetForm(false);
    showTempFeedback(`Modelo "${cleanName}" salvo com sucesso!`);
  };

  const handleApplyPreset = (preset: SavedReportPreset) => {
    if (preset.mode === 'DIARIAS_ADMIN' && !isAdmin) return;
    setMode(preset.mode);
    setCdd(preset.filters.cdd);
    setStatus(preset.filters.status);
    setCondicao(preset.filters.condicao);
    setLogomarca(preset.filters.logomarca);
    setTagFilter(preset.filters.tagFilter);
    setNfRetornoFilter(preset.filters.nfRetornoFilter);
    setRuaFilter(preset.filters.ruaFilter);
    setSearchQuery(preset.filters.searchQuery);
    setOficinaSituacao(preset.filters.oficinaSituacao);
    setOficinaComOs(preset.filters.oficinaComOs);
    setOficinaComFotos(preset.filters.oficinaComFotos);
    setDateFrom(preset.filters.dateFrom);
    setDateTo(preset.filters.dateTo);
    setNfStageFilter(preset.filters.nfStageFilter);
    setNfIncludeInactive(preset.filters.nfIncludeInactive);
    setSegStatusFilter(preset.filters.segStatusFilter);
    setRotaStatusFilter(preset.filters.rotaStatusFilter);
    setRotaMovFilter(preset.filters.rotaMovFilter);
    setRotaNokOnly(preset.filters.rotaNokOnly);
    setDiariaPerson(preset.filters.diariaPerson);
    setDiariaType(preset.filters.diariaType);
    setDiariaSettled(preset.filters.diariaSettled);
    setColumnOrder(preset.columnOrder);
    setSelectedCols(preset.selectedCols);
    setSelectedOficinaCols(preset.selectedOficinaCols);
    setIncludeLetterhead(preset.includeLetterhead);
    setIncludeSummaryBlock(preset.includeSummaryBlock);
    setPaperFormat(preset.paperFormat);
    setPreviewPayload(null);
    setRawEquipments(null);
    showTempFeedback(`Modelo "${preset.name}" carregado.`);
  };

  const handleDeletePreset = (id: string) => {
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(updated));
  };

  const buildDataset = async (overrideMode?: ReportMode): Promise<{
    payload: ReportExportPayload;
    equipments?: Equipment[];
    nfRetornoRaw?: Equipment[];
  }> => {
    const activeMode = overrideMode || mode;
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : 0;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : 0;
    const needle = searchQuery.trim().toLowerCase();
    const todayIso = getTodayIsoSp();
    const todayTs = new Date(`${todayIso}T00:00:00`).getTime();

    // === MODELOS DE UM TOQUE (ETAPA 8) ===
    if (activeMode === 'ONE_TAP_OFICINA') {
      const [oficinaRes, partsRes] = await Promise.all([
        fetchServerSyncState(),
        apiFetch<{
          parts: Array<{
            id: number;
            name: string;
            code: string;
            quantity: number;
            min_stock: number;
            address_code: string;
            to_identify: boolean;
          }>;
        }>('/api/oficina/parts').catch(() => ({ parts: [] })),
      ]);
      const allOrders = (oficinaRes?.orders || []).filter((o) => {
        if (cdd !== 'TODOS' && (o.cdd || '').toUpperCase() !== cdd.toUpperCase()) return false;
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(o.dataAvaliacao || o.avaliadoEm || o.lastTouchedAt);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        return true;
      });

      let overdueCount = 0;
      let openCount = 0;
      let totalLeadDays = 0;
      let leadSamples = 0;

      const enriched = allOrders.map((o) => {
        const done = isOrderCompleted(o);
        if (!done) openCount += 1;
        const prevTs = parseDateBrOrIso(o.dataPrevista);
        const startTs = parseDateBrOrIso(o.dataAvaliacao || o.avaliadoEm || o.lastTouchedAt);
        const endTs = done ? parseDateBrOrIso(o.dataFinalizacao) || todayTs : todayTs;
        const leadDays = startTs ? Math.max(0, Math.floor((endTs - startTs) / 86400000)) : 0;
        if (startTs) {
          totalLeadDays += leadDays;
          leadSamples += 1;
        }
        const overdueDays = !done && prevTs && prevTs < todayTs ? Math.floor((todayTs - prevTs) / 86400000) : 0;
        if (overdueDays > 0) overdueCount += 1;
        return { o, done, leadDays, overdueDays };
      });

      enriched.sort((a, b) => b.overdueDays - a.overdueDays || Number(a.done) - Number(b.done) || b.leadDays - a.leadDays);

      const lowStockParts = (partsRes.parts || []).filter((p) => !p.to_identify && p.quantity <= p.min_stock);
      const avgDays = leadSamples > 0 ? (totalLeadDays / leadSamples).toFixed(1) : '0.0';

      const headers: ReportColumn[] = [
        { key: 'atraso', label: 'Atraso', noWrap: true, align: 'center' },
        { key: 'osOrcamento', label: 'OS', noWrap: true },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'situacao', label: 'Situação' },
        { key: 'dataPrevista', label: 'Prevista', noWrap: true, align: 'center' },
        { key: 'tempoDias', label: 'Dias', noWrap: true, align: 'right' },
        { key: 'tecnico', label: 'Técnico' },
        { key: 'motivoParada', label: 'Motivo Parada / Obs.' },
      ];
      const rows = enriched.map(({ o, done, leadDays, overdueDays }) => ({
        atraso: overdueDays > 0 ? `ATRASADA (${overdueDays}d)` : done ? 'Concluída' : 'No prazo',
        osOrcamento: o.osOrcamento || o.osReprocesso || 'S/N',
        rg: o.rg || '',
        cdd: o.cdd || '',
        modelo: o.modelo || o.marca || '',
        situacao: done ? 'CONCLUÍDA' : o.situacaoAtual || o.statusOS || 'EM ABERTO',
        dataPrevista: formatIsoDateBr(o.dataPrevista) || o.dataPrevista || '—',
        tempoDias: `${leadDays}d`,
        tecnico: o.tecnicoResponsavel || 'Sem técnico',
        motivoParada:
          [o.motivoParada, o.motivoParadaPecaNome, o.motivoParadaDetalhe].filter(Boolean).join(': ') ||
          o.parecerTecnico ||
          '',
      }));

      const breakdowns: BreakdownSection[] = [
        buildBreakdownFromRows(rows, 'situacao', 'OS por Situação', 'Situação'),
        buildBreakdownFromRows(rows, 'cdd', 'OS por CDD', 'CDD'),
        lowStockParts.length > 0
          ? {
              title: 'Peças em Falta / Estoque Baixo',
              labelHeader: 'Peça (Endereço)',
              rows: lowStockParts.slice(0, 20).map((p) => ({
                label: `${p.name}${p.address_code ? ` (${p.address_code})` : ''}`,
                count: p.quantity,
                extra: `Mínimo: ${p.min_stock}`,
              })),
            }
          : null,
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório Executivo da Oficina — Atrasadas, Tempo Médio & Peças em Falta',
          subtitle: `Total: ${rows.length} OS · Atrasadas: ${overdueCount} · Tempo médio: ${avgDays}d · Peças em falta: ${lowStockParts.length}`,
          filterSummary: [
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : 'Todos os CDDs',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'RefrimaXX_Oficina_Executivo',
          headers,
          rows,
          company,
          generatedBy,
          metrics: [
            { label: 'Total de OS', value: String(rows.length) },
            { label: 'Atrasadas', value: String(overdueCount) },
            { label: 'Em Aberto', value: String(openCount) },
            { label: 'Tempo Médio', value: `${avgDays} dias` },
            { label: 'Peças em Falta', value: String(lowStockParts.length) },
          ],
          breakdowns,
        },
      };
    }

    if (activeMode === 'ONE_TAP_ROTAS') {
      const [routesRes, notesRes] = await Promise.all([
        apiFetch<{ routes: LogisticsRoute[] }>('/api/routes'),
        apiFetch<{ notes: Array<{ route_date: string; motorista: string }> }>('/api/routes/daily-notes').catch(() => ({
          notes: [],
        })),
      ]);
      const driverByDate = new Map<string, string>();
      for (const n of notesRes.notes || []) {
        if (n.route_date && n.motorista) driverByDate.set(n.route_date, n.motorista.trim());
      }

      const filtered = (routesRes.routes || []).filter((r) => {
        if (cdd !== 'TODOS') {
          const hayCdd = `${r.setor || ''} ${r.solicitante || ''} ${r.cidade_bairro || ''}`.toUpperCase();
          if (!hayCdd.includes(cdd.toUpperCase())) return false;
        }
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(r.previsao);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        return true;
      });

      let feitas = 0;
      let pendentes = 0;
      let naoRealizadas = 0;
      let atrasadas = 0;

      const rows = filtered.map((r) => {
        const stUp = String(r.status || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase();
        const isDone = stUp.includes('ATENDID') || stUp.includes('CONCLU') || stUp.includes('REALIZAD') || stUp === 'OK';
        const isNotDone = Boolean(r.is_nok) || stUp.includes('CANCEL') || stUp.includes('NAO REALIZ') || stUp.includes('NOK');
        const pTs = parseDateBrOrIso(r.previsao);
        const isLate = !isDone && !isNotDone && Boolean(pTs && pTs < todayTs);
        if (isNotDone) naoRealizadas += 1;
        else if (isDone) feitas += 1;
        else pendentes += 1;
        if (isLate) atrasadas += 1;

        const isoDate = (r.previsao || '').slice(0, 10);
        const motorista = driverByDate.get(isoDate) || 'Sem motorista informado';
        const cddVal = (r.setor || r.solicitante || 'Não informado').trim();
        const situacao = isNotDone ? 'NÃO REALIZADA' : isDone ? 'FEITA' : isLate ? 'PENDENTE (ATRASADA)' : 'PENDENTE';
        return {
          previsao: formatIsoDateBr(r.previsao) || r.previsao || '—',
          situacao,
          motorista,
          cdd: cddVal,
          num_chamado: r.num_chamado || '',
          cliente: r.cliente || '',
          cidade_bairro: r.cidade_bairro || '',
          mov: r.mov || '',
          rg: r.rg || '',
          motivo: isNotDone ? r.obs_plus || r.status || 'Sem motivo registrado' : r.obs_plus || '',
        };
      });

      const headers: ReportColumn[] = [
        { key: 'previsao', label: 'Data', noWrap: true, align: 'center' },
        { key: 'situacao', label: 'Situação', noWrap: true },
        { key: 'motorista', label: 'Motorista' },
        { key: 'cdd', label: 'CDD / Setor' },
        { key: 'num_chamado', label: 'Chamado', noWrap: true },
        { key: 'cliente', label: 'Cliente / PDV' },
        { key: 'cidade_bairro', label: 'Cidade / Bairro' },
        { key: 'mov', label: 'Tipo', noWrap: true },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'motivo', label: 'Motivo / Observação' },
      ];

      const breakdowns = [
        buildBreakdownFromRows(rows, 'motorista', 'Paradas por Motorista', 'Motorista'),
        buildBreakdownFromRows(rows, 'cdd', 'Paradas por CDD / Setor', 'CDD / Setor'),
        buildBreakdownFromRows(rows, 'situacao', 'Distribuição por Situação', 'Situação'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório Executivo de Rotas — Feitas, Pendentes & Não Realizadas',
          subtitle: `Total: ${rows.length} · Feitas: ${feitas} · Pendentes: ${pendentes} · Não Realizadas: ${naoRealizadas}`,
          filterSummary: [
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : 'Todos os CDDs',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'RefrimaXX_Rotas_Executivo',
          headers,
          rows,
          company,
          generatedBy,
          metrics: [
            { label: 'Total de Paradas', value: String(rows.length) },
            { label: 'Atrasadas', value: String(atrasadas) },
            { label: 'Feitas', value: String(feitas) },
            { label: 'Pendentes', value: String(pendentes) },
            { label: 'Não Realizadas', value: String(naoRealizadas) },
          ],
          breakdowns,
        },
      };
    }

    if (activeMode === 'ONE_TAP_NF_RETORNO') {
      const params = new URLSearchParams({ all: '1', scrapOnly: '1', includeInactive: '1' });
      if (cdd !== 'TODOS') params.set('cdd', cdd);
      const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
      const eligible = (res.items || []).filter((eq) => isEligibleForNfRetorno(eq)).filter((eq) => {
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(eq.nf_retorno_date || eq.data_estoque || eq.updated_at);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        return true;
      });

      const stageLabel = (s: NfRetornoStage) =>
        s === 'RECOLHIDO' ? '3. Recolhido MTF' : s === 'ENVIADA_MTF' ? '2. NF Enviada MTF' : '1. Aguardando NF';

      const enriched = eligible.map((eq) => {
        const stage = getEquipmentNfRetornoStage(eq);
        const refDate =
          stage === 'RECOLHIDO'
            ? eq.nf_retorno_collected_date || eq.nf_retorno_date || eq.updated_at
            : stage === 'ENVIADA_MTF'
            ? eq.nf_retorno_date || eq.updated_at
            : eq.data_estoque || eq.updated_at;
        const days = Math.max(0, diffDaysFromTodaySp(refDate) ?? 0);
        const isLate = stage !== 'RECOLHIDO' && days > 15;
        return { eq, stage, days, isLate, refDate };
      });

      // Mais antigos primeiro!
      enriched.sort((a, b) => b.days - a.days);

      const atrasadosCount = enriched.filter((x) => x.isLate).length;
      const stageStats = new Map<string, { count: number; totalDays: number }>();
      for (const x of enriched) {
        const lbl = stageLabel(x.stage);
        const cur = stageStats.get(lbl) || { count: 0, totalDays: 0 };
        cur.count += 1;
        cur.totalDays += x.days;
        stageStats.set(lbl, cur);
      }

      const headers: ReportColumn[] = [
        { key: 'dias_etapa', label: 'Dias na Etapa', noWrap: true, align: 'right' },
        { key: 'atraso', label: 'Status Prazo', noWrap: true, align: 'center' },
        { key: 'etapa', label: 'Etapa', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'modelo', label: 'Modelo' },
        { key: 'nf_retorno_num', label: 'Nº NF Retorno', noWrap: true },
        { key: 'nf_retorno_date', label: 'Envio MTF', noWrap: true, align: 'center' },
        { key: 'nf_retorno_collected_date', label: 'Recolhimento', noWrap: true, align: 'center' },
      ];

      const rows = enriched.map(({ eq, stage, days, isLate }) => ({
        dias_etapa: `${days} dia(s)`,
        atraso: isLate ? 'ATRASADO (>15d)' : stage === 'RECOLHIDO' ? 'Concluído' : 'No prazo',
        etapa: stageLabel(stage),
        cdd: eq.cdd || '',
        rg: eq.rg || '',
        modelo: eq.modelo || '',
        nf_retorno_num: eq.nf_retorno_num || '—',
        nf_retorno_date: formatIsoDateBr(eq.nf_retorno_date) || '—',
        nf_retorno_collected_date: formatIsoDateBr(eq.nf_retorno_collected_date) || '—',
      }));

      const stageBreakdown: BreakdownSection = {
        title: 'Quantidade e Média de Dias por Etapa',
        labelHeader: 'Etapa',
        rows: Array.from(stageStats.entries()).map(([label, st]) => ({
          label,
          count: st.count,
          extra: `Média: ${(st.totalDays / Math.max(1, st.count)).toFixed(1)} dias`,
        })),
      };

      const breakdowns = [
        stageBreakdown,
        buildBreakdownFromRows(rows, 'cdd', 'Por CDD', 'CDD'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        nfRetornoRaw: enriched.map((x) => x.eq),
        payload: {
          title: 'Relatório Executivo de NF de Retorno — Quantidade & Dias por Etapa (Mais Antigos Primeiro)',
          subtitle: `Total: ${rows.length} · Atrasados (>15d): ${atrasadosCount}`,
          filterSummary: [
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : 'Todos os CDDs',
            'Ordenado: Mais antigos primeiro',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'RefrimaXX_NF_Retorno_Etapas',
          headers,
          rows,
          company,
          generatedBy,
          metrics: [
            { label: 'Total no Fluxo', value: String(rows.length) },
            { label: 'Atrasados (>15d)', value: String(atrasadosCount) },
            {
              label: 'Aguardando NF',
              value: `${stageStats.get('1. Aguardando NF')?.count || 0} (méd. ${((stageStats.get('1. Aguardando NF')?.totalDays || 0) / Math.max(1, stageStats.get('1. Aguardando NF')?.count || 1)).toFixed(0)}d)`,
            },
            {
              label: 'Enviada MTF',
              value: `${stageStats.get('2. NF Enviada MTF')?.count || 0} (méd. ${((stageStats.get('2. NF Enviada MTF')?.totalDays || 0) / Math.max(1, stageStats.get('2. NF Enviada MTF')?.count || 1)).toFixed(0)}d)`,
            },
            { label: 'Recolhidos MTF', value: String(stageStats.get('3. Recolhido MTF')?.count || 0) },
          ],
          breakdowns,
        },
      };
    }

    // 1. HISTÓRICO DE SAÍDAS (com filtro de data, CDD, marca e busca!)
    if (activeMode === 'SAIDAS') {
      const res = await apiFetch<{ exits: ExitRecord[] }>('/api/exits');
      const filtered = (res.exits || []).filter((e) => {
        if (cdd !== 'TODOS' && (e.cdd || '').toUpperCase() !== cdd.toUpperCase()) return false;
        if (logomarca !== 'TODOS' && (e.logomarca || '').toUpperCase() !== logomarca.toUpperCase()) return false;
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(e.exit_date);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        if (needle) {
          const hay = `${e.equipment_rg} ${e.etiqueta} ${e.modelo} ${e.responsible} ${e.reason} ${e.observations}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const headers: ReportColumn[] = [
        { key: 'exit_date', label: 'Data Saída', noWrap: true, align: 'center' },
        { key: 'equipment_rg', label: 'RG', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'etiqueta', label: 'Etiqueta', noWrap: true },
        { key: 'responsible', label: 'Responsável' },
        { key: 'reason', label: 'Motivo' },
        { key: 'observations', label: 'Observações' },
      ];
      const rows = filtered.map((e) => ({
        exit_date: formatIsoDateBr(e.exit_date) || e.exit_date || '—',
        equipment_rg: e.equipment_rg || '',
        cdd: e.cdd || '',
        logomarca: e.logomarca || '',
        modelo: e.modelo || '',
        etiqueta: e.etiqueta || '',
        responsible: e.responsible || '',
        reason: e.reason || '',
        observations: e.observations || '',
      }));

      const filterParts = [
        dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
        dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
        cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
        logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
        needle ? `Busca: "${searchQuery.trim()}"` : '',
      ].filter(Boolean);

      const breakdowns = [
        buildBreakdownFromRows(rows, 'cdd', 'Saídas por CDD', 'CDD'),
        buildBreakdownFromRows(rows, 'reason', 'Saídas por Motivo', 'Motivo'),
        buildBreakdownFromRows(rows, 'logomarca', 'Saídas por Logomarca', 'Logomarca'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório de Histórico de Saídas',
          subtitle: `Registros: ${rows.length}`,
          filterSummary: filterParts.length > 0 ? filterParts.join(' · ') : 'Todas as saídas registradas',
          filePrefix: 'TEC_Relatorio_Saidas',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total de Saídas', value: String(rows.length) },
            { label: 'CDDs Distintos', value: String(new Set(rows.map((r) => r.cdd).filter(Boolean)).size) },
            { label: 'Motivos Distintos', value: String(new Set(rows.map((r) => r.reason).filter(Boolean)).size) },
          ],
          breakdowns,
        },
      };
    }

    // 2. DIVERGÊNCIAS DE IMPORTAÇÃO
    if (activeMode === 'DIVERGENCIAS') {
      if (!selectedVerId) throw new Error('Selecione uma versão de importação.');
      const res = await apiFetch<{ diffs: ImportDiff[] }>(
        `/api/imports/${selectedVerId}/diffs?diffType=TODOS&resolution=TODOS`
      );
      const headers: ReportColumn[] = [
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'diff_type', label: 'Tipo Divergência', noWrap: true },
        { key: 'resolution', label: 'Decisão' },
        { key: 'resolved_by', label: 'Conferido Por' },
        { key: 'resolved_at', label: 'Data Conferência', noWrap: true, align: 'center' },
      ];
      const rows = (res.diffs || []).map((d) => ({
        rg: d.rg,
        diff_type: d.diff_type,
        resolution: d.resolution,
        resolved_by: d.resolved_by || '—',
        resolved_at: d.resolved_at ? new Date(d.resolved_at).toLocaleString('pt-BR') : '—',
      }));
      const breakdowns = [
        buildBreakdownFromRows(rows, 'diff_type', 'Por Tipo de Divergência', 'Tipo'),
        buildBreakdownFromRows(rows, 'resolution', 'Por Decisão', 'Decisão'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: `Divergências de Importação (#${selectedVerId})`,
          subtitle: `Registros: ${rows.length}`,
          filterSummary: `Versão #${selectedVerId}`,
          filePrefix: `TEC_Divergencias_v${selectedVerId}`,
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total Divergências', value: String(rows.length) },
            { label: 'Pendentes', value: String(rows.filter((r) => r.resolution === 'PENDENTE').length) },
          ],
          breakdowns,
        },
      };
    }

    // 3. INVENTÁRIO
    if (activeMode === 'INVENTARIO') {
      if (!selectedInvId) throw new Error('Selecione uma sessão de inventário.');
      const res = await apiFetch<{
        inventory: InventorySession;
        foundEquipments: Array<Record<string, string>>;
        missingEquipments: Array<Record<string, string>>;
      }>(`/api/inventories/${selectedInvId}`);
      const headers: ReportColumn[] = [
        { key: 'situacao', label: 'Situação Contagem', noWrap: true },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'etiqueta', label: 'Etiqueta', noWrap: true },
        { key: 'status', label: 'Status' },
      ];
      const rows = [
        ...(res.foundEquipments || []).map((f) => ({ situacao: 'ENCONTRADO', ...f })),
        ...(res.missingEquipments || []).map((m) => ({ situacao: 'PENDENTE / AUSENTE', ...m })),
      ];
      const foundCount = res.foundEquipments?.length || 0;
      const missCount = res.missingEquipments?.length || 0;
      const pct = rows.length > 0 ? `${((foundCount / rows.length) * 100).toFixed(1)}%` : '0%';
      const breakdowns = [
        buildBreakdownFromRows(rows, 'situacao', 'Resumo da Contagem', 'Situação'),
        buildBreakdownFromRows(rows, 'cdd', 'Distribuição por CDD', 'CDD'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: `Inventário · ${res.inventory.code} - ${res.inventory.title}`,
          subtitle: `Encontrados: ${foundCount} · Ausentes: ${missCount}`,
          filterSummary: `Sessão ${res.inventory.code} (${res.inventory.status}) · Responsável: ${res.inventory.responsible_name}`,
          filePrefix: `TEC_Inventario_${res.inventory.code}`,
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total Esperado', value: String(rows.length) },
            { label: 'Encontrados', value: String(foundCount) },
            { label: 'Pendentes / Ausentes', value: String(missCount) },
            { label: 'Acuracidade', value: pct },
          ],
          breakdowns,
        },
      };
    }

    // 4. NF DE RETORNO · METALFRIO (POR ETAPAS)
    if (activeMode === 'NF_RETORNO') {
      const params = new URLSearchParams({ all: '1', scrapOnly: '1' });
      if (nfIncludeInactive) params.set('includeInactive', '1');
      if (cdd !== 'TODOS') params.set('cdd', cdd);

      const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
      const eligible = (res.items || []).filter((eq) => isEligibleForNfRetorno(eq));
      const filtered = eligible.filter((eq) => {
        const stage = getEquipmentNfRetornoStage(eq);
        if (nfStageFilter !== 'TODOS' && stage !== nfStageFilter) return false;
        if (needle) {
          const hay = `${eq.rg} ${eq.etiqueta} ${eq.modelo} ${eq.nf_retorno_num || ''} ${eq.nf_retorno_access_key || ''} ${eq.nf_retorno_notes || ''} ${eq.tag_comment || ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const stageLabel = (s: NfRetornoStage) =>
        s === 'RECOLHIDO' ? '3. Recolhido MTF' : s === 'ENVIADA_MTF' ? '2. NF Enviada MTF' : '1. Aguardando NF';

      const headers: ReportColumn[] = [
        { key: 'etapa', label: 'Etapa', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'etiqueta', label: 'Etiqueta', noWrap: true },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'categoria', label: 'Motivo / Cat.' },
        { key: 'nf_retorno_num', label: 'Nº NF Retorno', noWrap: true },
        { key: 'nf_retorno_date', label: 'Envio MTF', noWrap: true, align: 'center' },
        { key: 'nf_retorno_collected_date', label: 'Recolhimento', noWrap: true, align: 'center' },
        { key: 'nf_retorno_access_key', label: 'Chave de Acesso (44 díg.)', noWrap: true },
        { key: 'nf_retorno_notes', label: 'Observações' },
      ];

      const rows = filtered.map((eq) => ({
        etapa: stageLabel(getEquipmentNfRetornoStage(eq)),
        cdd: eq.cdd || '',
        rg: eq.rg || '',
        etiqueta: eq.etiqueta || '',
        logomarca: eq.logomarca || '',
        modelo: eq.modelo || '',
        categoria: getReturnCategoryLabel(eq),
        nf_retorno_num: eq.nf_retorno_num || '',
        nf_retorno_date: formatIsoDateBr(eq.nf_retorno_date) || '',
        nf_retorno_collected_date: formatIsoDateBr(eq.nf_retorno_collected_date) || '',
        nf_retorno_access_key: eq.nf_retorno_access_key || '',
        nf_retorno_notes: eq.nf_retorno_collected_notes || eq.nf_retorno_notes || eq.tag_comment || '',
      }));

      const pendCount = filtered.filter((e) => getEquipmentNfRetornoStage(e) === 'PENDENTE').length;
      const envCount = filtered.filter((e) => getEquipmentNfRetornoStage(e) === 'ENVIADA_MTF').length;
      const recCount = filtered.filter((e) => getEquipmentNfRetornoStage(e) === 'RECOLHIDO').length;

      const breakdowns = [
        buildBreakdownFromRows(rows, 'etapa', 'Equipamentos por Etapa', 'Etapa'),
        buildBreakdownFromRows(rows, 'cdd', 'Equipamentos por CDD', 'CDD'),
        buildBreakdownFromRows(rows, 'categoria', 'Equipamentos por Motivo', 'Motivo'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        nfRetornoRaw: filtered,
        payload: {
          title: 'Relatório de NF de Retorno · Metalfrio',
          subtitle: `Total: ${rows.length} · Aguardando: ${pendCount} · Enviada: ${envCount} · Recolhidos: ${recCount}`,
          filterSummary: [
            nfStageFilter !== 'TODOS' ? `Etapa: ${stageLabel(nfStageFilter)}` : 'Todas as etapas',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            nfIncludeInactive ? 'Inclui baixados' : 'Somente ativos',
            needle ? `Busca: "${searchQuery.trim()}"` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'TEC_NF_Retorno_Metalfrio',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total no Fluxo', value: String(rows.length) },
            { label: 'Aguardando NF', value: String(pendCount) },
            { label: 'NF Enviada MTF', value: String(envCount) },
            { label: 'Recolhidos MTF', value: String(recCount) },
          ],
          breakdowns,
        },
      };
    }

    // 5. EQUIPAMENTOS SEGREGADOS
    if (activeMode === 'SEGREGADOS') {
      const res = await apiFetch<{ items: SegregatedEquipment[] }>('/api/segregated');
      const filtered = (res.items || []).filter((eq) => {
        if (cdd !== 'TODOS' && (eq.cdd || '').toUpperCase() !== cdd.toUpperCase()) return false;
        if (segStatusFilter !== 'TODOS' && (eq.investigation_status || '') !== segStatusFilter) return false;
        if (tagFilter !== 'TODOS') {
          if (tagFilter === '__COM_MARCACAO__' && !(eq.tag_type || '').trim()) return false;
          if (tagFilter === '__SEM_MARCACAO__' && (eq.tag_type || '').trim()) return false;
          if (tagFilter !== '__COM_MARCACAO__' && tagFilter !== '__SEM_MARCACAO__' && (eq.tag_type || '') !== tagFilter) {
            return false;
          }
        }
        if (needle) {
          const hay = `${eq.rg} ${eq.etiqueta} ${eq.modelo} ${eq.logomarca} ${eq.segregation_reason} ${eq.tag_comment || ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const headers: ReportColumn[] = [
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'cdd', label: 'CDD' },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'etiqueta', label: 'Etiqueta', noWrap: true },
        { key: 'rua', label: 'Rua', noWrap: true },
        { key: 'investigation_status', label: 'Situação Análise' },
        { key: 'tag_type', label: 'Marcação' },
        { key: 'segregation_reason', label: 'Motivo da Segregação' },
        { key: 'tag_comment', label: 'Obs. / Apuração' },
        { key: 'created_at', label: 'Registrado em', noWrap: true, align: 'center' },
      ];
      const rows = filtered.map((eq) => ({
        rg: eq.rg || '',
        cdd: eq.cdd || '',
        logomarca: eq.logomarca || '',
        modelo: eq.modelo || '',
        etiqueta: eq.etiqueta || '',
        rua: eq.rua || '',
        investigation_status: eq.investigation_status || 'Em análise',
        tag_type: eq.tag_type || '',
        segregation_reason: eq.segregation_reason || '',
        tag_comment: eq.tag_comment || '',
        created_at: eq.created_at ? new Date(eq.created_at).toLocaleDateString('pt-BR') : '',
      }));

      const breakdowns = [
        buildBreakdownFromRows(rows, 'investigation_status', 'Por Situação da Análise', 'Situação'),
        buildBreakdownFromRows(rows, 'cdd', 'Por CDD', 'CDD'),
        buildBreakdownFromRows(rows, 'tag_type', 'Por Marcação', 'Marcação', 'Sem marcação'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório de Equipamentos Segregados',
          subtitle: `Registros: ${rows.length}`,
          filterSummary: [
            segStatusFilter !== 'TODOS' ? `Análise: ${segStatusFilter}` : 'Todas as situações',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            needle ? `Busca: "${searchQuery.trim()}"` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'TEC_Equipamentos_Segregados',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total Segregados', value: String(rows.length) },
            { label: 'Em Análise', value: String(rows.filter((r) => r.investigation_status === 'Em análise').length) },
            { label: 'Aguardando Retorno', value: String(rows.filter((r) => r.investigation_status === 'Aguardando retorno').length) },
            { label: 'Regularizados', value: String(rows.filter((r) => r.investigation_status === 'Regularizado').length) },
          ],
          breakdowns,
        },
      };
    }

    // 6. ROTAS & LOGÍSTICA
    if (activeMode === 'ROTAS') {
      const res = await apiFetch<{ routes: LogisticsRoute[] }>('/api/routes');
      const filtered = (res.routes || []).filter((r) => {
        if (rotaStatusFilter !== 'TODOS' && (r.status || '').toUpperCase() !== rotaStatusFilter.toUpperCase()) return false;
        if (rotaMovFilter !== 'TODOS' && (r.mov || '').toUpperCase() !== rotaMovFilter.toUpperCase()) return false;
        if (rotaNokOnly && !r.is_nok) return false;
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(r.previsao);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        if (needle) {
          const hay = `${r.num_chamado} ${r.cliente} ${r.cod_pdv} ${r.cidade_bairro} ${r.rg} ${r.solicitante} ${r.obs_plus}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const headers: ReportColumn[] = [
        { key: 'previsao', label: 'Previsão', noWrap: true, align: 'center' },
        { key: 'num_chamado', label: 'Chamado', noWrap: true },
        { key: 'mov', label: 'Mov.', noWrap: true },
        { key: 'cod_pdv', label: 'PDV', noWrap: true },
        { key: 'cliente', label: 'Cliente' },
        { key: 'cidade_bairro', label: 'Cidade / Bairro' },
        { key: 'rg', label: 'RG', noWrap: true },
        { key: 'descricao', label: 'Equipamento' },
        { key: 'solicitante', label: 'Solicitante' },
        { key: 'status', label: 'Status' },
        { key: 'nok_label', label: 'NOK', noWrap: true, align: 'center' },
        { key: 'obs_plus', label: 'Observações' },
      ];
      const rows = filtered.map((r) => ({
        previsao: formatIsoDateBr(r.previsao) || r.previsao || '',
        num_chamado: r.num_chamado || '',
        mov: r.mov || '',
        cod_pdv: r.cod_pdv || '',
        cliente: r.cliente || '',
        cidade_bairro: r.cidade_bairro || '',
        rg: r.rg || '',
        descricao: r.descricao || r.prod || '',
        solicitante: r.solicitante || '',
        status: r.status || '',
        nok_label: r.is_nok ? 'SIM' : 'Não',
        obs_plus: r.obs_plus || '',
      }));

      const breakdowns = [
        buildBreakdownFromRows(rows, 'status', 'Rotas por Status', 'Status'),
        buildBreakdownFromRows(rows, 'mov', 'Rotas por Movimentação', 'Movimentação'),
        buildBreakdownFromRows(rows, 'solicitante', 'Rotas por Solicitante', 'Solicitante'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório de Rotas & Logística',
          subtitle: `Chamados: ${rows.length}`,
          filterSummary: [
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            rotaStatusFilter !== 'TODOS' ? `Status: ${rotaStatusFilter}` : '',
            rotaMovFilter !== 'TODOS' ? `Mov: ${rotaMovFilter}` : '',
            rotaNokOnly ? 'Somente NOK' : '',
            needle ? `Busca: "${searchQuery.trim()}"` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Todas as rotas cadastradas',
          filePrefix: 'TEC_Relatorio_Rotas',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total Chamados', value: String(rows.length) },
            { label: 'PDVs Únicos', value: String(new Set(rows.map((r) => r.cod_pdv || r.cliente).filter(Boolean)).size) },
            { label: 'Com Ocorrência (NOK)', value: String(filtered.filter((r) => r.is_nok).length) },
          ],
          breakdowns,
        },
      };
    }

    // 7. DIÁRIAS & ADIANTAMENTOS (EXCLUSIVO ADMIN)
    if (activeMode === 'DIARIAS_ADMIN') {
      if (!isAdmin) throw new Error('Relatório exclusivo do Administrador.');
      const res = await apiFetch<AdminDiariasPayload>('/api/admin/diarias');
      const filtered = (res.entries || []).filter((e) => {
        if (diariaType !== 'TODOS' && e.entry_type !== diariaType) return false;
        if (diariaSettled === 'ABERTO' && e.is_settled) return false;
        if (diariaSettled === 'ACERTADO' && !e.is_settled) return false;
        if (diariaPerson.trim() && !e.person_name.toLowerCase().includes(diariaPerson.trim().toLowerCase())) {
          return false;
        }
        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(e.entry_date);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        if (needle) {
          const hay = `${e.person_name} ${e.notes} ${e.entry_type}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const typeLabel = (t: string) =>
        t === 'DIARIA' ? 'Diária (+)' : t === 'CARGA_DESCARGA' ? 'Carga / Descarga (+)' : 'Adiantamento (-)';

      let totalDiarias = 0;
      let totalCarga = 0;
      let totalAdiant = 0;
      for (const e of filtered) {
        if (e.entry_type === 'DIARIA') totalDiarias += Number(e.amount || 0);
        else if (e.entry_type === 'CARGA_DESCARGA') totalCarga += Number(e.amount || 0);
        else totalAdiant += Number(e.amount || 0);
      }
      const saldoLiquido = totalDiarias + totalCarga - totalAdiant;

      const headers: ReportColumn[] = [
        { key: 'entry_date', label: 'Data', noWrap: true, align: 'center' },
        { key: 'person_name', label: 'Nome (Motorista / Ajudante)' },
        { key: 'entry_type_label', label: 'Tipo', noWrap: true },
        { key: 'amount_fmt', label: 'Valor (R$)', noWrap: true, align: 'right' },
        { key: 'is_settled_label', label: 'Situação', noWrap: true, align: 'center' },
        { key: 'notes', label: 'Observação' },
      ];
      const rows = filtered.map((e) => ({
        entry_date: formatIsoDateBr(e.entry_date) || e.entry_date,
        person_name: e.person_name,
        entry_type_label: typeLabel(e.entry_type),
        amount_fmt: `${e.entry_type === 'ADIANTAMENTO' ? '- ' : '+ '}${formatCurrencyBrl(e.amount)}`,
        is_settled_label: e.is_settled ? 'Acertado' : 'Em aberto',
        notes: e.notes || '',
      }));

      // Per-person financial breakdown
      const byPerson = new Map<string, { count: number; saldo: number }>();
      for (const e of filtered) {
        const cur = byPerson.get(e.person_name) || { count: 0, saldo: 0 };
        cur.count += 1;
        cur.saldo += e.entry_type === 'ADIANTAMENTO' ? -Number(e.amount || 0) : Number(e.amount || 0);
        byPerson.set(e.person_name, cur);
      }
      const personBreakdown: BreakdownSection = {
        title: 'Resumo Financeiro por Pessoa',
        labelHeader: 'Pessoa',
        rows: Array.from(byPerson.entries())
          .sort((a, b) => b[1].saldo - a[1].saldo)
          .map(([label, info]) => ({
            label,
            count: info.count,
            extra: `Saldo: ${formatCurrencyBrl(info.saldo)}`,
          })),
      };

      return {
        payload: {
          title: 'Relatório de Diárias, Carga/Descarga & Adiantamentos (Admin)',
          subtitle: `Lançamentos: ${rows.length} · Saldo Líquido: ${formatCurrencyBrl(saldoLiquido)}`,
          filterSummary: [
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            diariaPerson.trim() ? `Pessoa: ${diariaPerson.trim()}` : '',
            diariaType !== 'TODOS' ? `Tipo: ${typeLabel(diariaType)}` : '',
            diariaSettled !== 'TODOS' ? `Situação: ${diariaSettled}` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Todos os lançamentos',
          filePrefix: 'TEC_Admin_Diarias',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Lançamentos', value: String(rows.length) },
            { label: 'Diárias (+)', value: formatCurrencyBrl(totalDiarias) },
            { label: 'Carga/Descarga (+)', value: formatCurrencyBrl(totalCarga) },
            { label: 'Adiantamentos (-)', value: formatCurrencyBrl(totalAdiant) },
            { label: 'Saldo Líquido', value: formatCurrencyBrl(saldoLiquido) },
          ],
          breakdowns: [personBreakdown],
        },
      };
    }

    // 8. OFICINA & ESTOQUE PERSONALIZÁVEL
    if (activeMode === 'OFICINA_CUSTOM') {
      const [oficinaRes, eqRes] = await Promise.all([
        fetchServerSyncState(),
        apiFetch<{ items: Equipment[] }>('/api/equipments?all=1'),
      ]);

      const eqByRg = new Map<string, Equipment>();
      for (const eq of eqRes.items || []) {
        const key = String(eq.rg || '').trim().toUpperCase();
        if (key) eqByRg.set(key, eq);
      }

      const ordersList: ServiceOrder[] = oficinaRes?.orders || [];
      const openOrderRgSet = new Set(
        ordersList.filter((o) => !isOrderCompleted(o)).map((o) => String(o.rg || '').trim().toUpperCase())
      );

      type MergedOficinaRow = {
        rg: string;
        osOrcamento: string;
        osReprocesso: string;
        cdd: string;
        marca: string;
        modelo: string;
        referenciaAmbev: string;
        stockStatus: string;
        stockCondicao: string;
        situacaoAtual: string;
        statusOS: string;
        parecerTecnico: string;
        tecnicoResponsavel: string;
        anexosCount: number;
        temperaturaFinal: string;
        dataAvaliacao: string;
        dataFinalizacao: string;
        observacoes: string;
        completed: boolean;
      };

      const mergedRows: MergedOficinaRow[] = ordersList.map((o) => {
        const eq = eqByRg.get(String(o.rg || '').trim().toUpperCase());
        return {
          rg: o.rg || '',
          osOrcamento: o.osOrcamento || '',
          osReprocesso: o.osReprocesso || '',
          cdd: o.cdd || eq?.cdd || '',
          marca: o.marca || eq?.logomarca || '',
          modelo: o.modelo || eq?.modelo || '',
          referenciaAmbev: o.referenciaAmbev || eq?.etiqueta || '',
          stockStatus: eq?.status || '',
          stockCondicao: eq?.condicao || o.stockCondicao || '',
          situacaoAtual: o.situacaoAtual || 'EM ABERTO',
          statusOS: o.statusOS || '',
          parecerTecnico: o.parecerTecnico || '',
          tecnicoResponsavel: o.tecnicoResponsavel || '',
          anexosCount: (o.anexos || []).length,
          temperaturaFinal: o.temperaturaFinal || '',
          dataAvaliacao: o.dataAvaliacao || '',
          dataFinalizacao: o.dataFinalizacao || '',
          observacoes: o.observacoes || '',
          completed: isOrderCompleted(o),
        };
      });

      for (const eq of oficinaRes?.stockMaintenanceEquipments || []) {
        const key = String(eq.rg || '').trim().toUpperCase();
        if (!key || openOrderRgSet.has(key)) continue;
        mergedRows.push({
          rg: eq.rg || '',
          osOrcamento: eq.os || '',
          osReprocesso: '',
          cdd: eq.cdd || '',
          marca: eq.logomarca || '',
          modelo: eq.modelo || '',
          referenciaAmbev: eq.etiqueta || '',
          stockStatus: eq.status || '',
          stockCondicao: eq.condicao || 'Em manutenção',
          situacaoAtual: 'EM MANUTENÇÃO (SEM OS)',
          statusOS: 'SEM OS',
          parecerTecnico: eq.tag_comment || 'AGUARDANDO AVALIAÇÃO',
          tecnicoResponsavel: '',
          anexosCount: 0,
          temperaturaFinal: '',
          dataAvaliacao: eq.data_estoque || '',
          dataFinalizacao: '',
          observacoes: eq.tag_comment || '',
          completed: false,
        });
      }

      const filtered = mergedRows.filter((r) => {
        if (cdd !== 'TODOS' && r.cdd.toUpperCase() !== cdd.toUpperCase()) return false;
        if (logomarca !== 'TODOS' && r.marca.toUpperCase() !== logomarca.toUpperCase()) return false;
        if (status !== 'TODOS' && r.stockStatus.toUpperCase() !== status.toUpperCase()) return false;
        if (condicao !== 'TODOS' && r.stockCondicao.toUpperCase() !== condicao.toUpperCase()) return false;

        if (oficinaSituacao === 'ABERTAS' && r.completed) return false;
        else if (oficinaSituacao === 'CONCLUIDAS' && !r.completed) return false;
        else if (
          oficinaSituacao !== 'TODOS' &&
          oficinaSituacao !== 'ABERTAS' &&
          oficinaSituacao !== 'CONCLUIDAS' &&
          r.situacaoAtual.toUpperCase() !== oficinaSituacao.toUpperCase()
        ) {
          return false;
        }

        const hasOs = Boolean(r.osOrcamento.trim() || r.osReprocesso.trim());
        if (oficinaComOs === 'COM_OS' && !hasOs) return false;
        if (oficinaComOs === 'SEM_OS' && hasOs) return false;

        if (oficinaComFotos === 'COM_FOTOS' && r.anexosCount === 0) return false;
        if (oficinaComFotos === 'SEM_FOTOS' && r.anexosCount > 0) return false;

        if (needle) {
          const hay = `${r.rg} ${r.osOrcamento} ${r.osReprocesso} ${r.modelo} ${r.parecerTecnico} ${r.observacoes} ${r.tecnicoResponsavel}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }

        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(r.dataAvaliacao);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        return true;
      });

      const activeCols = OFICINA_REPORT_COLUMNS.filter((c) => selectedOficinaCols.includes(c.key));
      const headers: ReportColumn[] = activeCols.length > 0 ? activeCols : [OFICINA_REPORT_COLUMNS[0]];
      const rows = filtered.map((item) => {
        const out: Record<string, string> = {};
        for (const h of headers) {
          const val = (item as Record<string, unknown>)[h.key];
          out[h.key] = val !== undefined && val !== null ? String(val) : '';
        }
        return out;
      });

      const fullRowsForBreakdown = filtered.map((r) => ({
        situacaoAtual: r.situacaoAtual,
        cdd: r.cdd,
        tecnicoResponsavel: r.tecnicoResponsavel,
      }));
      const breakdowns = [
        buildBreakdownFromRows(fullRowsForBreakdown, 'situacaoAtual', 'Por Situação na Oficina', 'Situação'),
        buildBreakdownFromRows(fullRowsForBreakdown, 'cdd', 'Por CDD', 'CDD'),
        buildBreakdownFromRows(fullRowsForBreakdown, 'tecnicoResponsavel', 'Por Técnico Responsável', 'Técnico', 'Sem técnico'),
      ].filter(Boolean) as BreakdownSection[];

      return {
        payload: {
          title: 'Relatório Oficina & Estoque Personalizável',
          subtitle: `Registros: ${rows.length}`,
          filterSummary: [
            oficinaSituacao !== 'TODOS' ? `Situação: ${oficinaSituacao}` : 'Todas as situações',
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
            oficinaComOs !== 'TODOS' ? `OS: ${oficinaComOs}` : '',
            oficinaComFotos !== 'TODOS' ? `Fotos: ${oficinaComFotos}` : '',
            dateFrom ? `De: ${formatIsoDateBr(dateFrom)}` : '',
            dateTo ? `Até: ${formatIsoDateBr(dateTo)}` : '',
            needle ? `Busca: "${searchQuery.trim()}"` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          filePrefix: 'TEC_Relatorio_Oficina',
          headers,
          rows,
          company,
          metrics: [
            { label: 'Total de Ordens', value: String(rows.length) },
            { label: 'Em Aberto', value: String(filtered.filter((r) => !r.completed).length) },
            { label: 'Concluídas', value: String(filtered.filter((r) => r.completed).length) },
            { label: 'Com Fotos', value: String(filtered.filter((r) => r.anexosCount > 0).length) },
          ],
          breakdowns,
        },
      };
    }

    // 9. ESTOQUE (COMPLETO / FILTRADO) OU SELECIONADOS NO PAINEL
    const params = new URLSearchParams({ all: '1' });
    if (activeMode === 'ESTOQUE') {
      if (cdd !== 'TODOS') params.set('cdd', cdd);
      if (status !== 'TODOS') params.set('status', status);
      if (condicao !== 'TODOS') params.set('condicao', condicao);
      if (logomarca !== 'TODOS') params.set('logomarca', logomarca);
    }

    const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
    let list = res.items || [];

    if (activeMode === 'SELECIONADOS') {
      const set = new Set(preselectedRgs);
      list = list.filter((i) => set.has(i.rg));
    } else {
      const ruaNeedle = ruaFilter.trim().toLowerCase();
      list = list.filter((eq) => {
        if (tagFilter === '__COM_MARCACAO__' && !(eq.tag_type || '').trim()) return false;
        if (tagFilter === '__SEM_MARCACAO__' && (eq.tag_type || '').trim()) return false;
        if (
          tagFilter !== 'TODOS' &&
          tagFilter !== '__COM_MARCACAO__' &&
          tagFilter !== '__SEM_MARCACAO__' &&
          (eq.tag_type || '').trim() !== tagFilter
        ) {
          return false;
        }

        if (nfRetornoFilter !== 'TODOS') {
          const stage = getEquipmentNfRetornoStage(eq);
          if (nfRetornoFilter === 'COM_NF' && !hasExplicitNfRetornoRecord(eq)) return false;
          if (nfRetornoFilter === 'PENDENTE' && !(isEligibleForNfRetorno(eq) && stage === 'PENDENTE')) return false;
          if (nfRetornoFilter === 'ENVIADA_MTF' && stage !== 'ENVIADA_MTF') return false;
          if (nfRetornoFilter === 'RECOLHIDO' && stage !== 'RECOLHIDO') return false;
        }

        if (ruaNeedle && !(eq.rua || '').toLowerCase().includes(ruaNeedle)) return false;

        if (needle) {
          const hay = `${eq.rg} ${eq.etiqueta} ${eq.modelo} ${eq.descricao} ${eq.os} ${eq.nf} ${eq.nf_retorno_num || ''} ${eq.tag_comment || ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
    }

    const activeDefs = orderedMasterColumns.filter((c) => selectedCols.includes(c.key));
    const headers: ReportColumn[] = (activeDefs.length > 0 ? activeDefs : orderedMasterColumns.slice(0, 1)).map((c) => ({
      key: c.key,
      label: c.label,
    }));
    const rows = list.map((eq) => {
      const r: Record<string, string> = {};
      for (const h of headers) {
        r[h.key] = h.key === 'nf_retorno_date'
          ? formatIsoDateBr(eq.nf_retorno_date)
          : getEquipmentCellValue(eq, h.key);
      }
      return r;
    });

    const summarySource = list.map((eq) => ({
      cdd: eq.cdd || '',
      status: eq.status || '',
      condicao: eq.condicao || '',
      logomarca: eq.logomarca || '',
    }));

    const breakdowns = [
      buildBreakdownFromRows(summarySource, 'cdd', 'Distribuição por CDD', 'CDD'),
      buildBreakdownFromRows(summarySource, 'status', 'Distribuição por Status', 'Status'),
      buildBreakdownFromRows(summarySource, 'condicao', 'Distribuição por Condição', 'Condição'),
      buildBreakdownFromRows(summarySource, 'logomarca', 'Distribuição por Logomarca', 'Logomarca'),
    ].filter(Boolean) as BreakdownSection[];

    const filterParts =
      mode === 'SELECIONADOS'
        ? [`Selecionados manualmente no Painel (${preselectedRgs.length} RGs)`]
        : [
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            status !== 'TODOS' ? `Status: ${status}` : '',
            condicao !== 'TODOS' ? `Condição: ${condicao}` : '',
            logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
            tagFilter !== 'TODOS' ? `Marcação: ${tagFilter}` : '',
            nfRetornoFilter !== 'TODOS' ? `NF Retorno: ${nfRetornoFilter}` : '',
            ruaFilter.trim() ? `Rua: ${ruaFilter.trim()}` : '',
            needle ? `Busca: "${searchQuery.trim()}"` : '',
          ].filter(Boolean);

    return {
      equipments: list,
      payload: {
        title: mode === 'SELECIONADOS' ? 'Relatório de Equipamentos Selecionados' : 'Relatório de Estoque',
        subtitle: `Equipamentos: ${rows.length}`,
        filterSummary: filterParts.length > 0 ? filterParts.join(' · ') : 'Estoque completo (todos os equipamentos ativos)',
        filePrefix: mode === 'SELECIONADOS' ? 'TEC_Estoque_Selecionados' : 'TEC_Relatorio_Estoque',
        headers,
        rows,
        company,
        metrics: [
          { label: 'Total Equipamentos', value: String(rows.length) },
          { label: 'CDDs', value: String(new Set(list.map((e) => e.cdd).filter(Boolean)).size) },
          { label: 'Com Marcação', value: String(list.filter((e) => Boolean((e.tag_type || '').trim())).length) },
          { label: 'Com NF Retorno', value: String(list.filter((e) => hasExplicitNfRetornoRecord(e)).length) },
        ],
        breakdowns,
      },
    };
  };

  const buildDatasetWithAuthor = async (overrideMode?: ReportMode) => {
    const ds = await buildDataset(overrideMode);
    return {
      ...ds,
      payload: {
        ...ds.payload,
        generatedBy: ds.payload.generatedBy || generatedBy,
      },
    };
  };

  const handlePreview = async (overrideMode?: ReportMode) => {
    if (overrideMode) setMode(overrideMode);
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = await buildDatasetWithAuthor(overrideMode);
      setRawEquipments(ds.equipments ?? null);
      setPreviewPayload(ds.payload);
      setPreviewPage(1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar pré-visualização.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = async (overrideMode?: ReportMode) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = await buildDatasetWithAuthor(overrideMode);
      const fname = exportStyledReportExcel(ds.payload);
      showTempFeedback(`Excel estilizado baixado: ${fname}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar Excel.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportNfRetorno4Sheets = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = await buildDatasetWithAuthor();
      const items = ds.nfRetornoRaw || [];
      const fname = exportNfRetornoWorkbook(items, {
        companyName: company.name,
        filterDescription: ds.payload.filterSummary,
      });
      showTempFeedback(`Planilha por etapas (4 abas) baixada: ${fname}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar planilha por etapas.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportCsv = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = await buildDatasetWithAuthor();
      const { headers, rows, filePrefix } = ds.payload;
      const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        headers.map((h) => esc(h.label)).join(';'),
        ...rows.map((r) => headers.map((h) => esc(r[h.key] ?? '')).join(';')),
      ];
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filePrefix}_${getTodayIsoSp()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showTempFeedback('Arquivo CSV baixado.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao exportar CSV.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportPdf = async (overrideMode?: ReportMode) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = await buildDatasetWithAuthor(overrideMode);
      const fname = exportStyledReportPdf(ds.payload, {
        includeLetterhead,
        includeSummaryBlock,
        paperFormat,
      });
      showTempFeedback(`PDF gerado: ${fname}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar PDF.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyWhatsappSummary = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ds = previewPayload ? { payload: previewPayload } : await buildDatasetWithAuthor();
      const text = buildWhatsappSummaryText(ds.payload);
      await navigator.clipboard.writeText(text);
      showTempFeedback('Resumo copiado para colar no WhatsApp!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível copiar o resumo.');
    } finally {
      setLoading(false);
    }
  };

  const visibleBaseCards = REPORT_BASE_CARDS.filter((c) => canUseReportPerm(c.permKey, c.adminOnly));
  const activeColumnCount = EQUIPMENT_MODES.includes(mode)
    ? selectedCols.length
    : mode === 'OFICINA_CUSTOM'
    ? selectedOficinaCols.length
    : previewPayload?.headers.length || 0;

  const previewRows = previewPayload?.rows || [];
  const previewHeaders = previewPayload?.headers || [];
  const effectivePageSize = previewPageSize === 0 ? Math.max(1, previewRows.length) : previewPageSize;
  const totalPreviewPages = Math.max(1, Math.ceil(previewRows.length / effectivePageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const startIndex = previewRows.length === 0 ? 0 : (safePreviewPage - 1) * effectivePageSize;
  const endIndex =
    previewPageSize === 0 ? previewRows.length : Math.min(previewRows.length, startIndex + effectivePageSize);
  const visiblePreviewRows = previewPageSize === 0 ? previewRows : previewRows.slice(startIndex, endIndex);

  return (
    <div className="space-y-5">
      {/* Main Configuration Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Central de Relatórios &amp; Exportações
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Excel estilizado com aba de Resumo + Detalhado, PDF com larguras seguras (sem quebra de dígitos) e resumo pronto para WhatsApp.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Limpar filtros
            </button>
            <button
              type="button"
              onClick={() => setShowSavePresetForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/50 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              Salvar modelo
            </button>
          </div>
        </div>

        {/* Save Preset Inline Bar */}
        {showSavePresetForm && (
          <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
            <Bookmark className="w-4 h-4 text-blue-600 shrink-0" />
            <input
              type="text"
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSavePreset();
              }}
              placeholder="Nome do modelo (ex: Ambev CDD Gama — Semanal)"
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              disabled={!presetNameInput.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium whitespace-nowrap"
            >
              Confirmar
            </button>
            <button
              type="button"
              onClick={() => setShowSavePresetForm(false)}
              className="px-2.5 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Saved Presets Quick Bar */}
        {savedPresets.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1">
              <Bookmark className="w-3.5 h-3.5" />
              Modelos salvos:
            </span>
            {savedPresets.map((preset) => (
              <div
                key={preset.id}
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className="px-2.5 py-1 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300 font-medium transition-colors"
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeletePreset(preset.id)}
                  title="Excluir modelo"
                  className="px-1.5 py-1 text-slate-400 hover:text-red-600 border-l border-slate-200 dark:border-slate-700"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Modelos de Um Toque (Etapa 8) */}
        <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                <span>Modelos Prontos de Um Toque</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Totais e atrasados no topo, período, CDD, título, data/hora e quem gerou ({generatedBy}) em PDF e Excel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={cdd}
                onChange={(e) => setCdd(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                title="Filtrar CDD nos modelos rápidos"
              >
                <option value="TODOS">Todos os CDDs</option>
                {cddList.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                title="Período: data inicial"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                title="Período: data final"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {([
              {
                id: 'ONE_TAP_OFICINA' as const,
                permKey: 'report_oficina',
                title: 'Oficina Executivo',
                desc: 'OS atrasadas, tempo médio e peças em falta',
                accent: 'border-amber-200 dark:border-amber-800/70',
              },
              {
                id: 'ONE_TAP_ROTAS' as const,
                permKey: 'report_rotas',
                title: 'Rotas por Motorista e CDD',
                desc: 'Feitas, pendentes e não realizadas com motivo',
                accent: 'border-indigo-200 dark:border-indigo-800/70',
              },
              {
                id: 'ONE_TAP_NF_RETORNO' as const,
                permKey: 'report_nf_retorno',
                title: 'NF de Retorno por Etapa',
                desc: 'Quantidade e dias por etapa (mais antigos primeiro)',
                accent: 'border-emerald-200 dark:border-emerald-800/70',
              },
            ] as Array<{
              id: 'ONE_TAP_OFICINA' | 'ONE_TAP_ROTAS' | 'ONE_TAP_NF_RETORNO';
              permKey: PermissionKey;
              title: string;
              desc: string;
              accent: string;
            }>)
              .filter((tpl) => canUseReportPerm(tpl.permKey))
              .map((tpl) => (
                <div
                  key={tpl.id}
                  className={`bg-white dark:bg-slate-900 rounded-xl border ${tpl.accent} p-3 flex flex-col justify-between gap-2.5`}
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">{tpl.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{tpl.desc}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handlePreview(tpl.id)}
                      className="flex-1 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      Ver
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleExportPdf(tpl.id)}
                      className="flex-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50"
                    >
                      PDF
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleExportExcel(tpl.id)}
                      className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                    >
                      Excel
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>

        {/* Base Selector Grid */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
            1. Relatórios detalhados (escolha a base)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {visibleBaseCards.map((card) => {
              const active = mode === card.id;
              const label =
                card.id === 'SELECIONADOS'
                  ? `${card.label} (${preselectedRgs.length})`
                  : card.label;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    setMode(card.id);
                    setRawEquipments(null);
                    setPreviewPayload(null);
                    setErrorMsg(null);
                  }}
                  className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50/90 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{label}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                    {card.shortDesc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Combinable Filters (Recolhíveis - Etapa 8) */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200 py-1 hover:text-blue-600"
          >
            <span className="flex items-center gap-1.5">
              <Filter className="w-4 h-4 text-blue-600" />
              <span>2. Filtros combináveis (recolhíveis)</span>
            </span>
            <span className="inline-flex items-center gap-1 text-slate-500">
              <span>{filtersOpen ? 'Recolher filtros' : 'Abrir filtros'}</span>
              {filtersOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>

          {filtersOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {/* CDD filter for Stock, Oficina, NF Retorno, Segregados, Saidas */}
            {(mode === 'ESTOQUE' ||
              mode === 'OFICINA_CUSTOM' ||
              mode === 'NF_RETORNO' ||
              mode === 'SEGREGADOS' ||
              mode === 'SAIDAS') && (
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">CDD</label>
                <select
                  value={cdd}
                  onChange={(e) => setCdd(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="TODOS">Todos os CDDs</option>
                  {cddList.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Status & Condição for Stock & Oficina */}
            {(mode === 'ESTOQUE' || mode === 'OFICINA_CUSTOM') && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Status no Estoque</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    {statusList.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Condição no Estoque</label>
                  <select
                    value={condicao}
                    onChange={(e) => setCondicao(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todas</option>
                    {condList.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {/* Logomarca for Stock, Oficina, Saídas */}
            {(mode === 'ESTOQUE' || mode === 'OFICINA_CUSTOM' || mode === 'SAIDAS') && (
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Logomarca</label>
                <select
                  value={logomarca}
                  onChange={(e) => setLogomarca(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="TODOS">Todas</option>
                  {marcaList.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Marcação for Stock & Segregados */}
            {(mode === 'ESTOQUE' || mode === 'SEGREGADOS') && (
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Marcação</label>
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="TODOS">Todas</option>
                  <option value="__COM_MARCACAO__">Somente Com Marcação</option>
                  <option value="__SEM_MARCACAO__">Somente Sem Marcação</option>
                  {customTagsList.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* NF Retorno & Rua for Stock */}
            {mode === 'ESTOQUE' && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">NF de Retorno (MTF)</label>
                  <select
                    value={nfRetornoFilter}
                    onChange={(e) => setNfRetornoFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    <option value="COM_NF">Já possui NF Retorno</option>
                    <option value="PENDENTE">Sucata/Retido Aguardando NF</option>
                    <option value="ENVIADA_MTF">NF Enviada p/ Metalfrio</option>
                    <option value="RECOLHIDO">Recolhido pela Metalfrio</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Rua / Localização</label>
                  <input
                    type="text"
                    value={ruaFilter}
                    onChange={(e) => setRuaFilter(e.target.value)}
                    placeholder="Ex: Rua A, Doca 2..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            )}

            {/* NF Retorno Dedicated Filters */}
            {mode === 'NF_RETORNO' && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Etapa do Fluxo</label>
                  <select
                    value={nfStageFilter}
                    onChange={(e) => setNfStageFilter(e.target.value as 'TODOS' | NfRetornoStage)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todas as Etapas</option>
                    <option value="PENDENTE">1. Aguardando NF</option>
                    <option value="ENVIADA_MTF">2. NF Enviada p/ Metalfrio</option>
                    <option value="RECOLHIDO">3. Equipamentos Recolhidos</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={nfIncludeInactive}
                      onChange={(e) => setNfIncludeInactive(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    Incluir já baixados do estoque
                  </label>
                </div>
              </>
            )}

            {/* Segregados Filters */}
            {mode === 'SEGREGADOS' && (
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Situação da Análise</label>
                <select
                  value={segStatusFilter}
                  onChange={(e) => setSegStatusFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="TODOS">Todas</option>
                  {SEGREGATED_INVESTIGATION_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Rotas Filters */}
            {mode === 'ROTAS' && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Status da Rota</label>
                  <select
                    value={rotaStatusFilter}
                    onChange={(e) => setRotaStatusFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    <option value="PROGRAMADO">Programado</option>
                    <option value="EM ROTA">Em Rota</option>
                    <option value="ATENDIDO">Atendido / Concluído</option>
                    <option value="REAGENDADO">Reagendado</option>
                    <option value="CANCELADO">Cancelado</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Movimentação</label>
                  <select
                    value={rotaMovFilter}
                    onChange={(e) => setRotaMovFilter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todas</option>
                    <option value="POSICAO">Posição / Entrega</option>
                    <option value="RETIRADA">Retirada</option>
                    <option value="TROCA">Troca</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={rotaNokOnly}
                      onChange={(e) => setRotaNokOnly(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    Somente ocorrências (NOK)
                  </label>
                </div>
              </>
            )}

            {/* Oficina Specific Filters */}
            {mode === 'OFICINA_CUSTOM' && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Situação na Oficina</label>
                  <select
                    value={oficinaSituacao}
                    onChange={(e) => setOficinaSituacao(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todas (Abertas + Concluídas)</option>
                    <option value="ABERTAS">Somente Em Aberto</option>
                    <option value="CONCLUIDAS">Somente Concluídas</option>
                    <option value="EM MANUTENÇÃO (SEM OS)">Estoque em Manut. sem OS</option>
                    <option value="AGUARDANDO PEÇA">Aguardando Peça</option>
                    <option value="EM ANDAMENTO">Em Andamento</option>
                    <option value="PRONTO PARA RETIRADA">Pronto para Retirada</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Vínculo de OS</label>
                  <select
                    value={oficinaComOs}
                    onChange={(e) => setOficinaComOs(e.target.value as 'TODOS' | 'COM_OS' | 'SEM_OS')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Com OS e Sem OS</option>
                    <option value="COM_OS">Somente Com Nº de OS</option>
                    <option value="SEM_OS">Somente Sem Nº de OS</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Anexos / Fotos</label>
                  <select
                    value={oficinaComFotos}
                    onChange={(e) => setOficinaComFotos(e.target.value as 'TODOS' | 'COM_FOTOS' | 'SEM_FOTOS')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    <option value="COM_FOTOS">Somente Com Fotos</option>
                    <option value="SEM_FOTOS">Somente Sem Fotos</option>
                  </select>
                </div>
              </>
            )}

            {/* Admin Diárias Filters */}
            {mode === 'DIARIAS_ADMIN' && isAdmin && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Pessoa (Motorista / Ajudante)</label>
                  <input
                    type="text"
                    value={diariaPerson}
                    onChange={(e) => setDiariaPerson(e.target.value)}
                    placeholder="Filtrar por nome..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Tipo de Lançamento</label>
                  <select
                    value={diariaType}
                    onChange={(e) =>
                      setDiariaType(e.target.value as 'TODOS' | 'DIARIA' | 'CARGA_DESCARGA' | 'ADIANTAMENTO')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    <option value="DIARIA">Diária (+)</option>
                    <option value="CARGA_DESCARGA">Carga / Descarga (+)</option>
                    <option value="ADIANTAMENTO">Adiantamento (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Acerto</label>
                  <select
                    value={diariaSettled}
                    onChange={(e) => setDiariaSettled(e.target.value as 'TODOS' | 'ABERTO' | 'ACERTADO')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="TODOS">Todos</option>
                    <option value="ABERTO">Somente Em Aberto</option>
                    <option value="ACERTADO">Somente Acertados</option>
                  </select>
                </div>
              </>
            )}

            {/* Date range for Oficina, Saídas, Rotas, Diárias */}
            {(mode === 'OFICINA_CUSTOM' || mode === 'SAIDAS' || mode === 'ROTAS' || mode === 'DIARIAS_ADMIN') && (
              <>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Data Inicial</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Data Final</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            )}

            {/* Free text search */}
            {mode !== 'SELECIONADOS' && mode !== 'INVENTARIO' && mode !== 'DIVERGENCIAS' && (
              <div>
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Busca Livre</label>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="RG, etiqueta, modelo, NF, OS, texto..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {/* Inventário selector */}
            {mode === 'INVENTARIO' && (
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Sessão de Inventário</label>
                <select
                  value={selectedInvId}
                  onChange={(e) => setSelectedInvId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {inventories.length === 0 && <option value="">Nenhuma sessão encontrada</option>}
                  {inventories.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.code} · {i.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Divergências selector */}
            {mode === 'DIVERGENCIAS' && (
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1 text-slate-700 dark:text-slate-300">Versão de Importação</label>
                <select
                  value={selectedVerId}
                  onChange={(e) => setSelectedVerId(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {versions.length === 0 && <option value="">Nenhuma importação encontrada</option>}
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.version_number} · {v.filename}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          )}
        </div>

        {/* Column Picker for Stock */}
        {EQUIPMENT_MODES.includes(mode) && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                3. Colunas incluídas ({selectedCols.length}):
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('PAINEL');
                    setSelectedCols(DEFAULT_VISIBLE_COLUMNS);
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  Principais do Painel (8)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('CARGA');
                    setSelectedCols(LOGSMART_CARGA_COLUMNS);
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Planilha de Carga (25)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('PAINEL');
                    setSelectedCols(orderedMasterColumns.map((c) => c.key));
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Todas ({orderedMasterColumns.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCols(['rg'])}
                  className="text-slate-500 hover:underline"
                >
                  Limpar (Só RG)
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orderedMasterColumns.map((col) => {
                const active = selectedCols.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() =>
                      setSelectedCols((prev) =>
                        prev.includes(col.key)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== col.key)
                            : prev
                          : [...prev, col.key]
                      )
                    }
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Column Picker for OFICINA_CUSTOM */}
        {mode === 'OFICINA_CUSTOM' && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                3. Colunas da Oficina ({selectedOficinaCols.length}):
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedOficinaCols(DEFAULT_OFICINA_REPORT_COLS)}
                  className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  Padrão Oficina (10)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOficinaCols(OFICINA_REPORT_COLUMNS.map((c) => c.key))}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Todas ({OFICINA_REPORT_COLUMNS.length})
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OFICINA_REPORT_COLUMNS.map((col) => {
                const active = selectedOficinaCols.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() =>
                      setSelectedOficinaCols((prev) =>
                        prev.includes(col.key)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== col.key)
                            : prev
                          : [...prev, col.key]
                      )
                    }
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* PDF Layout Options & Legibility Hint */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeLetterhead}
                onChange={(e) => setIncludeLetterhead(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              Cabeçalho timbrado com logo
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSummaryBlock}
                onChange={(e) => setIncludeSummaryBlock(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              Faixa de resumo no topo do PDF
            </label>
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400">Papel PDF:</span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                {(['a4', 'a3'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setPaperFormat(fmt)}
                    className={`px-2.5 py-1 text-[11px] font-medium uppercase transition-colors ${
                      paperFormat === fmt
                        ? 'bg-slate-900 dark:bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {activeColumnCount > 14 && paperFormat === 'a4' && (
            <div className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>
                Com {activeColumnCount} colunas, use papel <strong>A3</strong> ou reduza colunas para leitura ideal no PDF.
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons — Barra sempre visível (Sticky) */}
        <div className="sticky bottom-2 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 shadow-md flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handlePreview()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Eye className="w-4 h-4" />
            {loading ? 'Carregando...' : 'Visualizar na Tela'}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50 shadow-sm"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            <Download className="w-4 h-4" />
            Gerar PDF ({paperFormat.toUpperCase()})
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 disabled:opacity-50 shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Excel (.xlsx)
          </button>

          {(mode === 'NF_RETORNO' || mode === 'ONE_TAP_NF_RETORNO') && (
            <button
              type="button"
              disabled={loading}
              onClick={handleExportNfRetorno4Sheets}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Layers className="w-4 h-4" />
              Planilha por Etapas (4 abas)
            </button>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Table className="w-4 h-4" />
            CSV
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={handleCopyWhatsappSummary}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Copy className="w-4 h-4" />
            WhatsApp
          </button>
        </div>

        {/* Feedback / Error banners */}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {feedbackMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}
      </div>

      {/* Executive Summary + Preview Table */}
      {previewPayload && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* KPI Summary Strip */}
          {previewPayload.metrics && previewPayload.metrics.length > 0 && (
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
              {previewPayload.metrics.map((m) => (
                <div key={m.label}>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{m.label}</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Breakdown Inline Summary */}
          {previewPayload.breakdowns && previewPayload.breakdowns.length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-5 gap-y-1.5">
              {previewPayload.breakdowns.slice(0, 2).map((b) => (
                <div key={b.title} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{b.title}:</span>
                  {b.rows.slice(0, 5).map((r, i) => (
                    <span key={r.label} className="tabular-nums">
                      {i > 0 && <span className="text-slate-400 mr-1.5">·</span>}
                      {r.label}: <strong className="text-slate-900 dark:text-slate-100">{r.count}</strong>
                      {r.extra ? ` (${r.extra})` : ''}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Preview Header & Pagination Bar */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {previewPayload.title} ({previewRows.length} registros)
              </span>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {previewRows.length === 0
                  ? 'Nenhum registro encontrado'
                  : previewPageSize === 0
                  ? `Exibindo todos os ${previewRows.length} registros`
                  : `Exibindo ${startIndex + 1} a ${endIndex} de ${previewRows.length}`}
              </span>
            </div>

            {previewRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                  {[
                    { size: 200, label: '200 / pág' },
                    { size: 500, label: '500 / pág' },
                    { size: 0, label: `Ver Todos (${previewRows.length})` },
                  ].map((opt) => (
                    <button
                      key={opt.size}
                      type="button"
                      onClick={() => {
                        setPreviewPageSize(opt.size);
                        setPreviewPage(1);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        previewPageSize === opt.size
                          ? 'bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {previewPageSize > 0 && totalPreviewPages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safePreviewPage <= 1}
                      onClick={() => setPreviewPage(1)}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title="Primeira página"
                    >
                      <ChevronsLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={safePreviewPage <= 1}
                      onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title="Página anterior"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      {safePreviewPage} / {totalPreviewPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePreviewPage >= totalPreviewPages}
                      onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title="Próxima página"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={safePreviewPage >= totalPreviewPages}
                      onClick={() => setPreviewPage(totalPreviewPages)}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title="Última página"
                    >
                      <ChevronsRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {previewRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum registro encontrado com os filtros selecionados. Ajuste os filtros acima e clique em <strong>Visualizar na Tela</strong>.
            </div>
          ) : (
            <>
              {/* Mobile cards (< md) */}
              <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800 max-h-[65vh] overflow-y-auto">
                {visiblePreviewRows.map((row, idx) => (
                  <div key={startIndex + idx} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-slate-400 font-bold">#{startIndex + idx + 1}</span>
                      {previewHeaders[0] && (
                        <span className="font-bold text-slate-900 dark:text-white truncate">
                          {row[previewHeaders[0].key] || '—'}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                      {previewHeaders.slice(1, 7).map((h) => (
                        <div key={h.key} className="min-w-0">
                          <span className="text-slate-400 block">{h.label}</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200 break-words">
                            {row[h.key] || '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table (>= md) */}
              <div className="hidden md:block overflow-x-auto max-h-[60vh]">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-2.5 py-2 text-right font-medium text-slate-400 tabular-nums">#</th>
                      {previewHeaders.map((h) => (
                        <th key={h.key} className="px-3 py-2 font-semibold whitespace-nowrap">
                          {h.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {visiblePreviewRows.map((row, idx) => (
                      <tr
                        key={startIndex + idx}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-2.5 py-2 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                          {startIndex + idx + 1}
                        </td>
                        {previewHeaders.map((h) => {
                          const noWrap = isNoWrapColumn(h);
                          return (
                            <td
                              key={h.key}
                              className={`px-3 py-2 text-slate-800 dark:text-slate-200 ${
                                noWrap ? 'whitespace-nowrap font-mono tabular-nums text-xs' : 'max-w-[280px] truncate'
                              }`}
                              title={row[h.key] || ''}
                            >
                              {row[h.key] || '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
