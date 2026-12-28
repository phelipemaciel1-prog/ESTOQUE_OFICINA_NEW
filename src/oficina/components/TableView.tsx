import { getTodayIsoSp } from '../../lib/brTime';
import React, { useState, useMemo, useEffect } from 'react';
import { exportJsonToXlsx } from '../../lib/excelSafe';
import {
  ServiceOrder,
  AppConfig,
  SituationColorsConfig,
  DEFAULT_THEME_COLORS,
  DEFAULT_SITUATION_COLORS,
  DEFAULT_TECHNICIANS,
  DEFAULT_OFICINA_COLUMNS,
  CANONICAL_OFICINA_SITUATIONS,
  ORDER_PRIORITIES,
  OficinaColumnConfig,
  OficinaMoveTargetTab,
  CUSTOM_OFICINA_TAB_COLORS,
  isOrderCompleted,
  isBudgetClosedInCold,
  isLegacyEvaluationOrder,
  isTechPriorityOrder,
  isChecklistDone,
  isOrderAwaitingConference,
  isOrderChecked,
  hasReopenRequest,
  isOrderOverdueEffective,
  isOrderPaused,
  hasOrderBeenTouched,
  getOrderConferenceOrigin,
  getOrderEvaluatorName,
  getOrderUnifiedStatus,
  getNowTimestampPtBr,
  getRowSituationStyle,
  getEffectiveFeatures,
  getOrderOpenDays,
  getOrderOverdueDays,
  getPauseReasonLabel,
  getTechPrioritySealMeta,
  compareOrdersByPriorityAndAge,
  isAwaitingOsReprocessoOrder,
  isAwaitingReprocessoOrder,
  isAwaitingHigienizacaoOrder,
  isOpenQueueOrder,
  isOrderBlocked,
  isOrderWaitingTrocaPecaApproval,
  isOrderSegregatedInOficina,
  isOrderCheckedInOficina,
  isOrderInAwaitingOsReprocessoTab,
  isOrderInAwaitingPartsTab,
  isOrderInCustomTab,
  isOrderInTechBenchTab,
  isOrderPendingAdminReview,
  isOrderNotEvaluatedInOficina,
  isOrderUrgentAdminAction,
  isOrderCorrectedByTechnician,
  getTechBenchInfo,
  getWorkshopActionOwner,
  formatIsoDateBr,
  sortOptionsPtBr,
} from '../types';
import { getStockOrderFields } from '../utils/stockOrderFields';
import { DateInput } from './DateInput';
import {
  ColumnFilterPopover,
  ColumnItemFilterMap,
  applyColumnItemFilters,
  getUniqueColumnFilterItems,
} from './ColumnFilterPopover';
import {
  Search,
  Edit2,
  Trash2,
  Eye,
  FileText,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  FilterX,
  FileSpreadsheet,
  Printer,
  Layers,
  Paperclip,
  AlertCircle,
  X,
  ZoomIn,
  ZoomOut,
  Clock,
  History,
  MoreHorizontal,
  QrCode,
  Plus,
  Send,
  UserCheck,
  Columns3,
  Archive,
  RotateCcw,
  Flame,
  FileCheck2,
  KeyRound,
  Lock,
  Unlock,
  Calendar,
  GripVertical,
  FolderInput,
} from 'lucide-react';
import type { StockMaintenanceEquipment } from '../utils/networkSync';

const OFICINA_DRAG_MIME = 'application/x-oficina-order-ids';

interface TableViewProps {
  orders: ServiceOrder[];
  config: AppConfig;
  tableMode?:
    | 'stock_maint'
    | 'not_evaluated'
    | 'tech_bench'
    | 'awaiting_os_reprocesso'
    | 'awaiting_parts'
    | 'to_check'
    | 'segregated'
    | 'open'
    | 'evaluated'
    | 'budget_closed'
    | 'awaiting_reprocesso'
    | 'awaiting_higienizacao'
    | 'legacy_eval'
    | 'awaiting_conference'
    | 'open_requests'
    | 'checked'
    | 'blocked'
    | `custom:${string}`;
  kpiScopeAllOpen?: boolean;
  onEdit: (order: ServiceOrder) => void;
  onDelete: (id: string) => void;
  onViewSummary: (order: ServiceOrder) => void;
  onConclude: (order: ServiceOrder) => void;
  onReturnToTech?: (order: ServiceOrder) => void;
  onDismissReopenRequest?: (order: ServiceOrder) => void;
  showReopenRequests?: boolean;
  onMarkConferido?: (order: ServiceOrder) => void;
  onBulkMarkConferido?: (ids: string[]) => void;
  onUnmarkConferido?: (order: ServiceOrder) => void;
  onSendToOfficeConference?: (order: ServiceOrder) => void;
  onBulkSendToOfficeConference?: (ids: string[]) => void;
  onMoveOrdersToTab?: (orderIds: string[], targetTabId: OficinaMoveTargetTab) => void;
  onOrderDragStart?: (orderIds: string[]) => void;
  onOrderDragEnd?: () => void;
  onBlockOrders?: (orders: ServiceOrder[]) => void;
  onUnblockOrders?: (orders: ServiceOrder[]) => void;
  onToggleConcludeManual?: (order: ServiceOrder) => void;
  onToggleMetalfrioFlag?: (order: ServiceOrder) => void;
  onToggleColdFlag?: (
    order: ServiceOrder,
    field: 'encerradoColdOrcamento' | 'encerradoColdReprocesso'
  ) => void;
  onOpenChecklistPdf?: (order: ServiceOrder) => void;
  onInlineUpdate: (
    orderId: string,
    field: keyof ServiceOrder,
    value: string
  ) => string | null; // returns error string if blocked (e.g. duplicate OS)
  onBulkUpdate: (
    ids: string[],
    updates: Partial<ServiceOrder>
  ) => void;
  onOpenPriorityDispatch?: (selectedOrders: ServiceOrder[]) => void;
  onBulkConclude: (ids: string[]) => void;
  onBulkDelete: (ids: string[]) => void;
  onPrintSelected: (selectedOrders: ServiceOrder[], initialMode?: 'table' | 'cards' | 'summary') => void;
  onOpenQuickView?: (selectedOrders: ServiceOrder[]) => void;
  tableZoom: number;
  onChangeZoom: (zoom: number) => void;
  onlyWithoutOs?: boolean;
  onChangeOnlyWithoutOs?: (val: boolean) => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onOpenQrLabel?: (order: ServiceOrder) => void;
  onOpenBatchQrLabels?: (orders: ServiceOrder[]) => void;
  focusedRg?: string | null;
  stockMaintenanceEquipments?: StockMaintenanceEquipment[];
  onOpenOrCreateForStockEq?: (eq: StockMaintenanceEquipment) => void;
  onOpenPartsTab?: () => void;
  canEdit?: boolean;
  canConclude?: boolean;
  canReturnToTech?: boolean;
  canDelete?: boolean;
  canManageTechRequests?: boolean;
  onApprovePartSwap?: (order: ServiceOrder) => void;
  onRefusePartSwap?: (order: ServiceOrder) => void;
  onRespondOpenRequest?: (order: ServiceOrder, approve: boolean) => void;
  onResolveReturnToAdm?: (order: ServiceOrder) => void;
  filterResetKey?: number;
}

type EditableField =
  | 'dataAvaliacao'
  | 'cdd'
  | 'osOrcamento'
  | 'osReprocesso'
  | 'rg'
  | 'marca'
  | 'modelo'
  | 'parecerTecnico'
  | 'statusChecklist'
  | 'statusOS'
  | 'situacaoAtual'
  | 'tecnicoResponsavel'
  | 'resumoPecas'
  | 'observacoes'
  | 'temperaturaFinal';

function parseBrDate(val: string): number {
  const clean = (val || '').trim();
  const match = clean.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!match) return 0;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const yearRaw = match[3] ? parseInt(match[3], 10) : 2026;
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  return year * 10000 + month * 100 + day;
}

function getPageNumbers(current: number, total: number): number[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const end = Math.min(total, start + 4);
  const pages: number[] = [];
  for (let i = start; i <= end; i++) pages.push(i);
  return pages;
}

type StatusFocusFilter =
  | 'ALL'
  | 'PENDENTE'
  | 'ABRIR_ORC'
  | 'ABRIR_REP'
  | 'NAO_INTEGROU'
  | 'ENCERRADO'
  | 'CANCELADO';

function normStatusStr(val?: string | null): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function matchesStatusFocus(order: ServiceOrder, focus: StatusFocusFilter): boolean {
  if (focus === 'ALL') return true;
  const sit = normStatusStr(order.situacaoAtual);
  const st = normStatusStr(order.statusOS);
  const combined = `${sit} ${st}`;

  switch (focus) {
    case 'PENDENTE':
      return (
        (!sit && !st) ||
        sit === 'PENDENTE' ||
        sit === 'EM ABERTO' ||
        st === 'ABERTA / ENTRADA' ||
        st === 'PENDENTE' ||
        sit.includes('EM MANUTENCAO (ESTOQUE)')
      );
    case 'ABRIR_ORC':
      return (
        combined.includes('ABRIR OS ORCAMENTO') ||
        (combined.includes('ABRIR') && combined.includes('ORCAMENTO'))
      );
    case 'ABRIR_REP':
      return (
        combined.includes('ABRIR OS REPROCESSO') ||
        (combined.includes('ABRIR') && combined.includes('REPROCESSO'))
      );
    case 'NAO_INTEGROU':
      return combined.includes('NAO INTEGROU') || combined.includes('ERRO INTEGR');
    case 'ENCERRADO':
      return (
        combined.includes('ENCERRAD') ||
        sit === 'CONCLUIDO' ||
        sit === 'CONCLUIDA' ||
        st === 'OK'
      );
    case 'CANCELADO':
      return combined.includes('CANCEL') || combined.includes('SUCATA');
    default:
      return true;
  }
}

export const TableView: React.FC<TableViewProps> = ({
  orders,
  config,
  tableMode = 'open',
  kpiScopeAllOpen = false,
  onEdit,
  onDelete,
  onViewSummary,
  onConclude,
  onReturnToTech,
  onDismissReopenRequest,
  showReopenRequests = false,
  onMarkConferido,
  onBulkMarkConferido,
  onUnmarkConferido,
  onSendToOfficeConference,
  onBulkSendToOfficeConference,
  onMoveOrdersToTab,
  onOrderDragStart,
  onOrderDragEnd,
  onBlockOrders,
  onUnblockOrders,
  onToggleConcludeManual,
  onToggleMetalfrioFlag,
  onToggleColdFlag,
  onOpenChecklistPdf,
  onInlineUpdate,
  onBulkUpdate,
  onOpenPriorityDispatch,
  onBulkConclude,
  onBulkDelete,
  onPrintSelected,
  onOpenQuickView,
  tableZoom,
  onChangeZoom,
  onlyWithoutOs: controlledOnlyWithoutOs,
  onChangeOnlyWithoutOs,
  onOpenRgHistory,
  onOpenQrLabel,
  onOpenBatchQrLabels,
  focusedRg,
  stockMaintenanceEquipments = [],
  onOpenOrCreateForStockEq: _onOpenOrCreateForStockEq,
  onOpenPartsTab,
  canEdit = true,
  canConclude = true,
  canReturnToTech = false,
  canDelete = true,
  canManageTechRequests,
  onApprovePartSwap,
  onRefusePartSwap,
  onRespondOpenRequest,
  onResolveReturnToAdm,
  filterResetKey = 0,
}) => {
  const canManageWorkflow = canManageTechRequests ?? canEdit;
  const [searchQuery, setSearchQuery] = useState(focusedRg || '');
  const prevFocusedRgRef = React.useRef<string | null | undefined>(focusedRg);

  useEffect(() => {
    if (focusedRg && focusedRg !== prevFocusedRgRef.current) {
      setSearchQuery(focusedRg);
      setCurrentPage(1);
    } else if (!focusedRg && prevFocusedRgRef.current) {
      setSearchQuery(prev => (prev === prevFocusedRgRef.current ? '' : prev));
      setCurrentPage(1);
    }
    prevFocusedRgRef.current = focusedRg;
  }, [focusedRg]);

  // Header filters
  const [filterData, setFilterData] = useState('');
  const [filterCDD, setFilterCDD] = useState('');
  const [filterOS, setFilterOS] = useState('');
  const [filterReprocesso, setFilterReprocesso] = useState('');
  const [filterRG, setFilterRG] = useState('');
  const [filterMarca, setFilterMarca] = useState('');
  const [filterModelo, setFilterModelo] = useState('');
  const [filterParecer, setFilterParecer] = useState('');
  const [filterChecklist, setFilterChecklist] = useState('');
  const [filterStatusOS, setFilterStatusOS] = useState('');
  const [filterSituacao, setFilterSituacao] = useState('');
  const [filterTecnico, setFilterTecnico] = useState('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [localOnlyWithoutOs, setLocalOnlyWithoutOs] = useState(false);
  const [quickFilter, setQuickFilter] = useState<
    'ALL' | 'TOUCHED' | 'UNTOUCHED' | 'CHECKLIST_DONE' | 'WITH_REPROCESSO' | 'MISSING_COLD_REPROC'
  >('ALL');
  const [statusFocusFilter, setStatusFocusFilter] = useState<StatusFocusFilter>('ALL');
  const [metalfrioFilter, setMetalfrioFilter] = useState<'ALL' | 'SENT' | 'PENDING'>('ALL');
  const [prioritySealFilter, setPrioritySealFilter] = useState<
    'ALL' | 'ANY_SEAL' | 'PRIORIDADE' | 'URGENTE' | 'ANALISE_ANTIGOS'
  >('ALL');
  const [priorityTechFilter, setPriorityTechFilter] = useState('');
  const [toCheckSubFilter, setToCheckSubFilter] = useState<
    'ALL' | 'URGENT_ADM' | 'BENCH' | 'CONFERENCE' | 'OPEN_REQ' | 'PART_SWAP' | 'RETURNED_ADM'
  >('ALL');
  const [techBenchSubFilter, setTechBenchSubFilter] = useState<'ALL' | 'OPEN' | 'FINISHED' | 'SENT'>('ALL');
  const [segregatedSubFilter, setSegregatedSubFilter] = useState<'ALL' | 'BLOCKED' | 'LEGACY'>('ALL');
  const [columnItemFilters, setColumnItemFilters] = useState<ColumnItemFilterMap>({});
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [compactView, setCompactView] = useState(false);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedIds([]);
    setCurrentPage(1);
    setToCheckSubFilter('ALL');
    setTechBenchSubFilter('ALL');
    setSegregatedSubFilter('ALL');
  }, [tableMode]);

  useEffect(() => {
    if (!openActionMenuId) return;
    const closeMenu = () => setOpenActionMenuId(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, [openActionMenuId]);

  const onlyWithoutOs = controlledOnlyWithoutOs !== undefined ? controlledOnlyWithoutOs : localOnlyWithoutOs;
  const setOnlyWithoutOs = (val: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof val === 'function' ? val(onlyWithoutOs) : val;
    if (onChangeOnlyWithoutOs) onChangeOnlyWithoutOs(next);
    else setLocalOnlyWithoutOs(next);
  };

  // Sorting — default open queue sorts by Priority + Overdue + Oldest first
  const [sortField, setSortField] = useState<keyof ServiceOrder>(
    tableMode === 'open' ? 'prioridade' : 'dataAvaliacao'
  );
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(
    tableMode === 'open' ? 'asc' : 'desc'
  );

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(config.itensPorPaginaPadrao || 15);

  useEffect(() => {
    setItemsPerPage(config.itensPorPaginaPadrao || 15);
    setCurrentPage(1);
  }, [config.itensPorPaginaPadrao]);

  // Inline editing state
  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: EditableField;
    value: string;
  } | null>(null);
  const [inlineError, setInlineError] = useState<string>('');

  // Multi-selection & bulk edit
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkField, setBulkField] = useState<keyof ServiceOrder>('situacaoAtual');
  const [bulkValue, setBulkValue] = useState<string>('');

  const openOficinaRgSet = useMemo(() => {
    const s = new Set<string>();
    for (const o of orders) {
      if (isOrderCompleted(o)) continue;
      const norm = (o.rg || '').trim().replace(/[^a-z0-9]/gi, '').toUpperCase();
      if (norm) s.add(norm);
    }
    return s;
  }, [orders]);

  const virtualStockOrders = useMemo<ServiceOrder[]>(() => {
    if (!stockMaintenanceEquipments || stockMaintenanceEquipments.length === 0) return [];
    return stockMaintenanceEquipments
      .filter((eq) => {
        const norm = (eq.rg || '').trim().replace(/[^a-z0-9]/gi, '').toUpperCase();
        return !norm || !openOficinaRgSet.has(norm);
      })
      .map((eq) => ({
        ...getStockOrderFields(eq),
        id: `stock-virtual-${eq.rg}`,
        dataAvaliacao: eq.data_estoque || '',
        dataFinalizacao: '',
        parecerTecnico: eq.tag_comment || 'AGUARDANDO ABERTURA DE OS',
        statusChecklist: 'PENDENTE',
        osReprocesso: '',
        statusOS: 'ABERTA / ENTRADA',
        pecasObservacao: '',
        pecasSelecionadas: [],
        resumoPecas: '',
        situacaoAtual: 'EM MANUTENÇÃO (ESTOQUE)',
        anexos: [],
        tecnicoResponsavel: '',
        checklistTecnico: [],
        temperaturaFinal: '',
        historico: [],
        estoqueBaixado: [],
      }));
  }, [stockMaintenanceEquipments, openOficinaRgSet]);

  const customOficinaTabs = useMemo(
    () => (Array.isArray(config.customOficinaTabs) ? config.customOficinaTabs : []),
    [config.customOficinaTabs]
  );

  const moveTabTargets = useMemo(() => {
    const list: Array<{
      id: OficinaMoveTargetTab;
      label: string;
      dotClass: string;
      isCustom?: boolean;
    }> = [
      { id: 'not_evaluated', label: 'Não Avaliados', dotClass: 'bg-slate-400' },
      { id: 'tech_bench', label: 'Bancada do Técnico', dotClass: 'bg-indigo-500' },
      { id: 'awaiting_os_reprocesso', label: 'Ag. OS Reprocesso', dotClass: 'bg-amber-500' },
      { id: 'awaiting_parts', label: 'Ag. Peça', dotClass: 'bg-orange-500' },
      { id: 'to_check', label: 'Conferir', dotClass: 'bg-purple-500' },
      ...customOficinaTabs.map((ct) => {
        const cm =
          CUSTOM_OFICINA_TAB_COLORS.find((c) => c.value === ct.color) ||
          CUSTOM_OFICINA_TAB_COLORS[0];
        return {
          id: `custom:${ct.id}` as OficinaMoveTargetTab,
          label: ct.label,
          dotClass: cm.dotClass,
          isCustom: true,
        };
      }),
      { id: 'checked', label: 'Conferidos', dotClass: 'bg-violet-500' },
      ...(canConclude
        ? [{ id: 'completed' as OficinaMoveTargetTab, label: 'Finalizados', dotClass: 'bg-emerald-500' }]
        : []),
      { id: 'segregated', label: 'Segregados', dotClass: 'bg-rose-500' },
    ];
    return list.filter((item) => item.id !== tableMode);
  }, [customOficinaTabs, canConclude, tableMode]);

  const handleRowDragStart = (e: React.DragEvent<HTMLTableRowElement>, order: ServiceOrder) => {
    if (!canEdit || order.id.startsWith('stock-virtual-')) {
      e.preventDefault();
      return;
    }
    const realSelected = selectedIds.filter((id) => !id.startsWith('stock-virtual-'));
    const dragIds =
      realSelected.includes(order.id) && realSelected.length > 0 ? realSelected : [order.id];
    try {
      e.dataTransfer.setData(OFICINA_DRAG_MIME, JSON.stringify(dragIds));
      e.dataTransfer.setData('text/plain', dragIds.join(','));
      e.dataTransfer.effectAllowed = 'move';
    } catch {
      // ignore dataTransfer errors
    }
    onOrderDragStart?.(dragIds);
  };

  const handleRowDragEnd = () => {
    onOrderDragEnd?.();
  };

  // COMBINED: stock_maint, not_evaluated, awaiting_os_reprocesso, awaiting_parts, to_check, custom:*, checked, segregated
  const activeOrders = useMemo(() => {
    if (showReopenRequests) {
      return orders.filter((o) => hasReopenRequest(o));
    }
    if (kpiScopeAllOpen) {
      return orders.filter((o) => !isOrderCompleted(o) && !isOrderBlocked(o));
    }
    if (tableMode === 'stock_maint') {
      return virtualStockOrders;
    }
    if (tableMode?.startsWith('custom:')) {
      const customId = tableMode.slice('custom:'.length);
      return orders.filter((o) => isOrderInCustomTab(o, customId, customOficinaTabs));
    }
    if (tableMode === 'not_evaluated') {
      return orders.filter((o) => isOrderNotEvaluatedInOficina(o, customOficinaTabs));
    }
    if (tableMode === 'tech_bench') {
      return orders.filter((o) => isOrderInTechBenchTab(o, customOficinaTabs));
    }
    if (tableMode === 'awaiting_parts') {
      return orders.filter((o) => isOrderInAwaitingPartsTab(o, customOficinaTabs));
    }
    if (tableMode === 'awaiting_os_reprocesso' || tableMode === 'budget_closed') {
      return orders.filter((o) => isOrderInAwaitingOsReprocessoTab(o, customOficinaTabs));
    }
    if (tableMode === 'to_check') {
      return orders.filter((o) => isOrderPendingAdminReview(o, customOficinaTabs));
    }
    if (tableMode === 'segregated') {
      return orders.filter((o) => isOrderSegregatedInOficina(o));
    }
    if (tableMode === 'blocked') {
      return orders.filter((o) => isOrderBlocked(o));
    }
    if (tableMode === 'checked') {
      return orders.filter((o) => isOrderCheckedInOficina(o));
    }
    if (tableMode === 'awaiting_conference') {
      return orders.filter((o) => !isOrderCompleted(o) && !isOrderBlocked(o) && isOrderAwaitingConference(o));
    }
    if (tableMode === 'open_requests') {
      return orders.filter((o) => !isOrderCompleted(o) && Boolean(o.solicitacaoAbertura));
    }
    if (tableMode === 'awaiting_reprocesso') {
      return orders.filter((o) => isAwaitingReprocessoOrder(o));
    }
    if (tableMode === 'awaiting_higienizacao') {
      return orders.filter((o) => isAwaitingHigienizacaoOrder(o));
    }
    if (tableMode === 'legacy_eval') {
      return orders.filter((o) => isLegacyEvaluationOrder(o));
    }
    if (tableMode === 'evaluated') {
      return orders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isLegacyEvaluationOrder(o) &&
          hasOrderBeenTouched(o)
      );
    }
    const openOficina = orders.filter((o) => isOpenQueueOrder(o));
    return [...openOficina, ...virtualStockOrders];
  }, [orders, virtualStockOrders, tableMode, showReopenRequests, kpiScopeAllOpen, customOficinaTabs]);
  const situationColors = config.situationColors || DEFAULT_SITUATION_COLORS;
  const themeColors = config.themeColors || DEFAULT_THEME_COLORS;
  const features = useMemo(() => getEffectiveFeatures(config), [config]);
  const slaWarn = config.slaWarningDays ?? 5;
  const slaCrit = config.slaCriticalDays ?? 10;

  const rgCountsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) {
      const k = (o.rg || '').trim().toUpperCase();
      if (k) map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [orders]);

  const overdueCount = useMemo(() => {
    if (!features.slaTracking) return 0;
    return activeOrders.filter(o => {
      const d = getOrderOpenDays(o.dataAvaliacao);
      return d !== null && d >= slaWarn;
    }).length;
  }, [activeOrders, features.slaTracking, slaWarn]);

  const withoutOsCount = useMemo(
    () =>
      activeOrders.filter(
        o => !(o.osOrcamento || '').trim() && !(o.osReprocesso || '').trim()
      ).length,
    [activeOrders]
  );

  const touchedCount = useMemo(
    () => activeOrders.filter((o) => hasOrderBeenTouched(o)).length,
    [activeOrders]
  );
  const checklistDoneCount = useMemo(
    () => activeOrders.filter((o) => isChecklistDone(o)).length,
    [activeOrders]
  );
  const withReprocessoCount = useMemo(
    () => activeOrders.filter((o) => Boolean((o.osReprocesso || '').trim())).length,
    [activeOrders]
  );
  const missingColdReprocCount = useMemo(
    () =>
      activeOrders.filter(
        (o) => Boolean((o.osReprocesso || '').trim()) && !o.encerradoColdReprocesso
      ).length,
    [activeOrders]
  );

  const metalfrioSentCount = useMemo(
    () => activeOrders.filter((o) => !o.id.startsWith('stock-virtual-') && Boolean(o.enviadoMetalfrio)).length,
    [activeOrders]
  );
  const metalfrioPendingCount = useMemo(
    () => activeOrders.filter((o) => !o.id.startsWith('stock-virtual-') && !o.enviadoMetalfrio).length,
    [activeOrders]
  );

  const statusFocusCounts = useMemo(() => {
    const counts = {
      PENDENTE: 0,
      ABRIR_ORC: 0,
      ABRIR_REP: 0,
      NAO_INTEGROU: 0,
      ENCERRADO: 0,
      CANCELADO: 0,
    };
    for (const o of activeOrders) {
      if (matchesStatusFocus(o, 'PENDENTE')) counts.PENDENTE += 1;
      if (matchesStatusFocus(o, 'ABRIR_ORC')) counts.ABRIR_ORC += 1;
      if (matchesStatusFocus(o, 'ABRIR_REP')) counts.ABRIR_REP += 1;
      if (matchesStatusFocus(o, 'NAO_INTEGROU')) counts.NAO_INTEGROU += 1;
      if (matchesStatusFocus(o, 'ENCERRADO')) counts.ENCERRADO += 1;
      if (matchesStatusFocus(o, 'CANCELADO')) counts.CANCELADO += 1;
    }
    return counts;
  }, [activeOrders]);

  // Keep selectedIds valid
  useEffect(() => {
    const activeSet = new Set(activeOrders.map(o => o.id));
    setSelectedIds(prev => prev.filter(id => activeSet.has(id)));
  }, [activeOrders]);

  const uniqueValues = useMemo(() => {
    const collect = (arr: string[], extractor: (o: ServiceOrder) => string) => {
      const collected = [...arr.filter(Boolean)];
      for (const o of activeOrders) {
        const v = (extractor(o) || '').trim();
        if (v) collected.push(v);
      }
      return sortOptionsPtBr(collected);
    };

    return {
      cdds: collect(config.cdds, o => o.cdd),
      marcas: collect(config.marcas, o => o.marca),
      pareceres: collect(config.pareceres, o => o.parecerTecnico),
      checklists: collect(config.statusChecklistList, o => o.statusChecklist),
      statusList: collect(config.statusList, o => o.statusOS),
      situacoes: collect([...CANONICAL_OFICINA_SITUATIONS, ...config.situacoes], o => getOrderUnifiedStatus(o)),
      tecnicos: collect(config.technicians || DEFAULT_TECHNICIANS, o => o.tecnicoResponsavel || ''),
      priorityTechs: collect([], o => o.prioridadeTecnicoNome || ''),
    };
  }, [activeOrders, config]);

  const prioritySealCounts = useMemo(() => {
    let anySeal = 0;
    let prioridade = 0;
    let urgente = 0;
    let analiseAntigos = 0;
    for (const o of activeOrders) {
      if (!isTechPriorityOrder(o)) continue;
      anySeal += 1;
      const sealVal = getTechPrioritySealMeta(o).value;
      if (sealVal === 'PRIORIDADE') prioridade += 1;
      if (sealVal === 'URGENTE') urgente += 1;
      if (sealVal === 'ANALISE_ANTIGOS') analiseAntigos += 1;
    }
    return { anySeal, prioridade, urgente, analiseAntigos };
  }, [activeOrders]);

  const activeColumnItemFilterCount = Object.values(columnItemFilters).filter(
    (arr) => Array.isArray(arr) && arr.length > 0
  ).length;

  const hasActiveFilters = Boolean(
    searchQuery ||
      filterData ||
      filterCDD ||
      filterOS ||
      filterReprocesso ||
      filterRG ||
      filterMarca ||
      filterModelo ||
      filterParecer ||
      filterChecklist ||
      filterStatusOS ||
      filterSituacao ||
      filterTecnico ||
      onlyOverdue ||
      onlyWithoutOs ||
      quickFilter !== 'ALL' ||
      statusFocusFilter !== 'ALL' ||
      toCheckSubFilter !== 'ALL' ||
      techBenchSubFilter !== 'ALL' ||
      segregatedSubFilter !== 'ALL' ||
      metalfrioFilter !== 'ALL' ||
      prioritySealFilter !== 'ALL' ||
      priorityTechFilter ||
      activeColumnItemFilterCount > 0
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setFilterData('');
    setFilterCDD('');
    setFilterOS('');
    setFilterReprocesso('');
    setFilterRG('');
    setFilterMarca('');
    setFilterModelo('');
    setFilterParecer('');
    setFilterChecklist('');
    setFilterStatusOS('');
    setFilterSituacao('');
    setFilterTecnico('');
    setOnlyOverdue(false);
    setOnlyWithoutOs(false);
    setQuickFilter('ALL');
    setStatusFocusFilter('ALL');
    setToCheckSubFilter('ALL');
    setTechBenchSubFilter('ALL');
    setSegregatedSubFilter('ALL');
    setMetalfrioFilter('ALL');
    setPrioritySealFilter('ALL');
    setPriorityTechFilter('');
    setColumnItemFilters({});
    setCurrentPage(1);
  };

  useEffect(() => {
    if (filterResetKey > 0) {
      clearAllFilters();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterResetKey]);

  const handleSort = (field: keyof ServiceOrder) => {
    if (sortField === field) {
      setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const baseFilteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeOrders.filter(o => {
      const matchesGlobal =
        !q ||
        (o.osOrcamento || '').toLowerCase().includes(q) ||
        (o.osReprocesso || '').toLowerCase().includes(q) ||
        (o.rg || '').toLowerCase().includes(q) ||
        (o.cdd || '').toLowerCase().includes(q) ||
        (o.marca || '').toLowerCase().includes(q) ||
        (o.modelo || '').toLowerCase().includes(q) ||
        (o.parecerTecnico || '').toLowerCase().includes(q) ||
        (o.statusOS || '').toLowerCase().includes(q) ||
        (o.tecnicoResponsavel || '').toLowerCase().includes(q) ||
        (o.prioridadeTecnicoNome || '').toLowerCase().includes(q) ||
        (o.prioridadeTecnicoObs || '').toLowerCase().includes(q) ||
        (o.prioridadeDiaData || '').toLowerCase().includes(q) ||
        formatIsoDateBr(o.prioridadeDiaData).toLowerCase().includes(q) ||
        (isTechPriorityOrder(o) ? getTechPrioritySealMeta(o).label.toLowerCase().includes(q) : false) ||
        (o.bloqueadoMotivo || '').toLowerCase().includes(q) ||
        (o.resumoPecas || '').toLowerCase().includes(q) ||
        (o.observacoes || '').toLowerCase().includes(q);

      const matchesData = (o.dataAvaliacao || '').toLowerCase().includes(filterData.toLowerCase());
      const matchesCDD = !filterCDD || (o.cdd || '').toLowerCase() === filterCDD.toLowerCase();
      const matchesOS = (o.osOrcamento || '').toLowerCase().includes(filterOS.toLowerCase());
      const matchesRep = (o.osReprocesso || '').toLowerCase().includes(filterReprocesso.toLowerCase());
      const matchesRG = (o.rg || '').toLowerCase().includes(filterRG.toLowerCase());
      const matchesMarca = !filterMarca || (o.marca || '').toLowerCase() === filterMarca.toLowerCase();
      const matchesModelo = (o.modelo || '').toLowerCase().includes(filterModelo.toLowerCase());
      const matchesParecer =
        !filterParecer || (o.parecerTecnico || '').toLowerCase() === filterParecer.toLowerCase();
      const matchesChecklist =
        !filterChecklist || (o.statusChecklist || '').toLowerCase() === filterChecklist.toLowerCase();
      const matchesStatusOS =
        !filterStatusOS || (o.statusOS || '').toLowerCase() === filterStatusOS.toLowerCase();
      const matchesSit =
        !filterSituacao ||
        getOrderUnifiedStatus(o).toLowerCase() === filterSituacao.toLowerCase() ||
        (o.situacaoAtual || '').toLowerCase() === filterSituacao.toLowerCase();
      const matchesTec =
        !filterTecnico || (o.tecnicoResponsavel || '').toLowerCase() === filterTecnico.toLowerCase();
      const openDays = onlyOverdue ? getOrderOpenDays(o.dataAvaliacao) : null;
      const matchesOverdue = !onlyOverdue || (openDays !== null && openDays >= slaWarn);
      const hasAnyOs = Boolean((o.osOrcamento || '').trim() || (o.osReprocesso || '').trim());
      const matchesWithoutOs = !onlyWithoutOs || !hasAnyOs;
      const matchesQuick =
        quickFilter === 'ALL'
          ? true
          : quickFilter === 'TOUCHED'
          ? hasOrderBeenTouched(o)
          : quickFilter === 'UNTOUCHED'
          ? !hasOrderBeenTouched(o)
          : quickFilter === 'CHECKLIST_DONE'
          ? isChecklistDone(o)
          : quickFilter === 'WITH_REPROCESSO'
          ? Boolean((o.osReprocesso || '').trim())
          : Boolean((o.osReprocesso || '').trim()) && !o.encerradoColdReprocesso;

      const matchesFocus = matchesStatusFocus(o, statusFocusFilter);

      const matchesMetalfrio =
        metalfrioFilter === 'ALL'
          ? true
          : metalfrioFilter === 'SENT'
          ? Boolean(o.enviadoMetalfrio)
          : !o.id.startsWith('stock-virtual-') && !o.enviadoMetalfrio;

      const hasTechPriority = isTechPriorityOrder(o);
      const matchesPrioritySeal =
        prioritySealFilter === 'ALL'
          ? true
          : prioritySealFilter === 'ANY_SEAL'
          ? hasTechPriority
          : hasTechPriority && getTechPrioritySealMeta(o).value === prioritySealFilter;

      const matchesPriorityTech =
        !priorityTechFilter ||
        String(o.prioridadeTecnicoNome || '').trim().toLowerCase() === priorityTechFilter.trim().toLowerCase();

      const matchesToCheckSub =
        tableMode !== 'to_check' || toCheckSubFilter === 'ALL'
          ? true
          : toCheckSubFilter === 'URGENT_ADM'
          ? isOrderUrgentAdminAction(o)
          : toCheckSubFilter === 'BENCH'
          ? !isOrderUrgentAdminAction(o) && hasOrderBeenTouched(o)
          : toCheckSubFilter === 'CONFERENCE'
          ? isOrderAwaitingConference(o)
          : toCheckSubFilter === 'OPEN_REQ'
          ? Boolean(o.solicitacaoAbertura)
          : toCheckSubFilter === 'PART_SWAP'
          ? isOrderWaitingTrocaPecaApproval(o)
          : Boolean(o.devolvidoAoAdm);

      const matchesTechBenchSub =
        tableMode !== 'tech_bench' || techBenchSubFilter === 'ALL'
          ? true
          : (() => {
              const info = getTechBenchInfo(o);
              if (techBenchSubFilter === 'FINISHED') return info.state === 'FINISHED_BY_TECH';
              if (techBenchSubFilter === 'SENT') return info.state === 'SENT_TO_ADM';
              return info.state === 'OPEN_IN_BENCH' || info.state === null;
            })();

      const matchesSegregatedSub =
        tableMode !== 'segregated' || segregatedSubFilter === 'ALL'
          ? true
          : segregatedSubFilter === 'BLOCKED'
          ? isOrderBlocked(o)
          : isLegacyEvaluationOrder(o);

      return (
        matchesGlobal &&
        matchesData &&
        matchesCDD &&
        matchesOS &&
        matchesRep &&
        matchesRG &&
        matchesMarca &&
        matchesModelo &&
        matchesParecer &&
        matchesChecklist &&
        matchesStatusOS &&
        matchesSit &&
        matchesTec &&
        matchesOverdue &&
        matchesWithoutOs &&
        matchesQuick &&
        matchesFocus &&
        matchesMetalfrio &&
        matchesPrioritySeal &&
        matchesPriorityTech &&
        matchesToCheckSub &&
        matchesTechBenchSub &&
        matchesSegregatedSub
      );
    });
  }, [
    activeOrders,
    searchQuery,
    filterData,
    filterCDD,
    filterOS,
    filterReprocesso,
    filterRG,
    filterMarca,
    filterModelo,
    filterParecer,
    filterChecklist,
    filterStatusOS,
    filterSituacao,
    filterTecnico,
    onlyOverdue,
    onlyWithoutOs,
    quickFilter,
    statusFocusFilter,
    metalfrioFilter,
    prioritySealFilter,
    priorityTechFilter,
    tableMode,
    toCheckSubFilter,
    techBenchSubFilter,
    segregatedSubFilter,
    slaWarn,
  ]);

  const columnGetters = useMemo<Record<string, (o: ServiceOrder) => string>>(
    () => ({
      dataAvaliacao: (o) => o.dataAvaliacao || '',
      dataFinalizacao: (o) => o.dataFinalizacao || '',
      cdd: (o) => o.cdd || '',
      osOrcamento: (o) => o.osOrcamento || '',
      osReprocesso: (o) => o.osReprocesso || '',
      rg: (o) => o.rg || '',
      marca: (o) => o.marca || '',
      modelo: (o) => o.modelo || '',
      parecerTecnico: (o) => o.parecerTecnico || '',
      statusChecklist: (o) => o.statusChecklist || '',
      statusOS: (o) => o.statusOS || '',
      situacaoAtual: (o) => getOrderUnifiedStatus(o),
      tecnicoResponsavel: (o) => o.tecnicoResponsavel || '',
      resumoPecas: (o) => o.resumoPecas || (o.pecasSelecionadas || []).join(', ') || '',
      observacoes: (o) => o.observacoes || '',
      temperaturaFinal: (o) => o.temperaturaFinal || '',
      mtf: (o) =>
        o.id.startsWith('stock-virtual-')
          ? 'Estoque'
          : o.enviadoMetalfrio
          ? 'MTF OK'
          : 'Pend. MTF',
      compactDataCdd: (o) => [o.cdd, o.dataAvaliacao].filter(Boolean).join(' · '),
      compactOs: (o) => [o.osOrcamento, o.osReprocesso].filter(Boolean).join(' / '),
      compactRgEquip: (o) => [o.rg, o.marca, o.modelo].filter(Boolean).join(' · '),
      compactParecerTec: (o) => [o.parecerTecnico, o.tecnicoResponsavel].filter(Boolean).join(' · '),
    }),
    []
  );

  const filteredOrders = useMemo(() => {
    return applyColumnItemFilters(baseFilteredOrders, columnItemFilters, columnGetters);
  }, [baseFilteredOrders, columnItemFilters, columnGetters]);

  const sortedOrders = useMemo(() => {
    return [...filteredOrders].sort((a, b) => {
      if (sortField === 'prioridade') {
        const cmp = compareOrdersByPriorityAndAge(a, b);
        return sortDirection === 'asc' ? cmp : -cmp;
      }
      if (sortField === 'dataAvaliacao' || sortField === 'dataFinalizacao' || sortField === 'dataPrevista') {
        const da = parseBrDate(String(a[sortField] || ''));
        const db = parseBrDate(String(b[sortField] || ''));
        return sortDirection === 'asc' ? da - db : db - da;
      }

      const aVal = (a[sortField] || '').toString().trim();
      const bVal = (b[sortField] || '').toString().trim();
      const cmp = aVal.localeCompare(bVal, 'pt-BR', { numeric: true, sensitivity: 'base' });
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [filteredOrders, sortField, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(sortedOrders.length / itemsPerPage));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const startIndex = (currentPage - 1) * itemsPerPage;
  const currentOrders = sortedOrders.slice(startIndex, startIndex + itemsPerPage);
  const pageNumbers = getPageNumbers(currentPage, totalPages);

  const selectedOrders = useMemo(() => {
    const idSet = new Set(selectedIds);
    return sortedOrders.filter(o => idSet.has(o.id));
  }, [sortedOrders, selectedIds]);

  const allCurrentPageSelected =
    currentOrders.length > 0 && currentOrders.every(o => selectedIds.includes(o.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectPage = () => {
    const pageIds = currentOrders.map(o => o.id);
    if (allCurrentPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds(prev => prev.filter(id => !pageSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const selectAllFiltered = () => {
    setSelectedIds(sortedOrders.map(o => o.id));
  };

  const startInlineEdit = (order: ServiceOrder, field: EditableField) => {
    setInlineError('');
    setEditingCell({
      id: order.id,
      field,
      value: String(order[field] || ''),
    });
  };

  const commitInlineEdit = (overrideValue?: string) => {
    if (!editingCell) return;
    const nextVal = overrideValue !== undefined ? overrideValue : editingCell.value;
    const err = onInlineUpdate(editingCell.id, editingCell.field, nextVal);
    if (err) {
      setInlineError(err);
      return;
    }
    setEditingCell(null);
  };

  const renderSelectOptionsForBulk = (): string[] | null => {
    switch (bulkField) {
      case 'prioridade':
        return [...ORDER_PRIORITIES]
          .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
          .map((p) => p.value);
      case 'cdd':
        return sortOptionsPtBr(config.cdds);
      case 'parecerTecnico':
        return sortOptionsPtBr(config.pareceres);
      case 'statusChecklist':
        return sortOptionsPtBr(config.statusChecklistList);
      case 'statusOS':
        return sortOptionsPtBr(config.statusList);
      case 'situacaoAtual':
        return sortOptionsPtBr([...CANONICAL_OFICINA_SITUATIONS, ...config.situacoes]);
      case 'marca':
        return sortOptionsPtBr(config.marcas);
      case 'tecnicoResponsavel':
        return sortOptionsPtBr(config.technicians || DEFAULT_TECHNICIANS);
      default:
        return null;
    }
  };

  const bulkOptions = renderSelectOptionsForBulk();

  const handleApplyBulk = () => {
    if (selectedIds.length === 0 || !bulkValue.trim()) return;
    onBulkUpdate(
      selectedIds,
      bulkField === 'situacaoAtual'
        ? { situacaoAtual: bulkValue, statusOS: bulkValue }
        : { [bulkField]: bulkValue }
    );
    setBulkValue('');
  };

  const SortIcon = ({ field }: { field: keyof ServiceOrder }) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 opacity-35 shrink-0" />;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 shrink-0" />
    );
  };

  const renderInlineSelect = (
    order: ServiceOrder,
    field: EditableField,
    options: string[],
    displayNode: React.ReactNode
  ) => {
    if (!canEdit) {
      return <div className="px-1 -mx-1 py-0.5">{displayNode}</div>;
    }
    const isEditing = editingCell?.id === order.id && editingCell?.field === field;
    const currentVal = String(order[field] || '');
    const mergedOptions = sortOptionsPtBr(
      currentVal ? [currentVal, ...options] : options
    );

    if (isEditing) {
      return (
        <select
          autoFocus
          value={editingCell.value}
          onChange={e => commitInlineEdit(e.target.value)}
          onBlur={() => setEditingCell(null)}
          onKeyDown={e => {
            if (e.key === 'Escape') setEditingCell(null);
          }}
          className="w-full min-w-[110px] bg-white dark:bg-slate-900 border-2 border-amber-500 rounded-md px-1.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100 shadow-sm focus:outline-none"
        >
          <option value="">(Vazio)</option>
          {mergedOptions.map(opt => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    return (
      <div
        onClick={() => startInlineEdit(order, field)}
        title="Clique para editar diretamente"
        className="cursor-pointer rounded px-1 -mx-1 py-0.5 hover:ring-1 hover:ring-amber-400/80 transition"
      >
        {displayNode}
      </div>
    );
  };

  const renderInlineInput = (
    order: ServiceOrder,
    field: EditableField,
    displayNode: React.ReactNode,
    inputClass = 'w-24'
  ) => {
    if (!canEdit) {
      return <div className="px-1 -mx-1 py-0.5">{displayNode}</div>;
    }
    const isEditing = editingCell?.id === order.id && editingCell?.field === field;
    if (isEditing) {
      if (field === 'dataAvaliacao') {
        return (
          <DateInput
            compact
            autoFocus
            value={editingCell.value}
            onChange={val => setEditingCell({ ...editingCell, value: val })}
            onCommit={val => commitInlineEdit(val)}
            onCancel={() => setEditingCell(null)}
          />
        );
      }
      return (
        <input
          type="text"
          autoFocus
          value={editingCell.value}
          onChange={e => setEditingCell({ ...editingCell, value: e.target.value })}
          onBlur={() => commitInlineEdit()}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitInlineEdit();
            } else if (e.key === 'Escape') {
              setEditingCell(null);
            }
          }}
          className={`${inputClass} bg-white dark:bg-slate-900 border-2 border-amber-500 rounded-md px-1.5 py-0.5 text-xs font-bold text-slate-900 dark:text-slate-100 shadow-sm focus:outline-none`}
        />
      );
    }

    return (
      <div
        onClick={() => startInlineEdit(order, field)}
        title="Clique para editar diretamente"
        className="cursor-pointer rounded px-1 -mx-1 py-0.5 hover:ring-1 hover:ring-amber-400/80 transition"
      >
        {displayNode}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Barra de Busca e Filtros Enxuta */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Pesquisar por OS Orçamento, OS Reprocesso, RG, Marca, Modelo ou Peças..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-8 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCurrentPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterCDD}
              onChange={e => {
                setFilterCDD(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <option value="">CDD: Todos</option>
              {uniqueValues.cdds.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setCompactView(v => !v)}
              title="Alternar entre visão enxuta (sem rolagem lateral) e todas as colunas"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                !compactView
                  ? 'bg-indigo-600 text-white border-indigo-700'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>{compactView ? 'Visão Compacta' : 'Todas Colunas'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowExtraFilters(v => !v)}
              className={`inline-flex items-center gap-1 font-semibold px-2.5 py-1.5 rounded-lg text-xs border transition ${
                showExtraFilters
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-200'
              }`}
            >
              <span>{showExtraFilters ? 'Menos filtros' : 'Filtros avançados'}</span>
              {showExtraFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {/* Zoom Controls */}
            <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => onChangeZoom(tableZoom - 10)}
                disabled={tableZoom <= 65}
                className="p-1 rounded text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 transition"
                title="Diminuir Zoom da Tela de OS"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <select
                value={tableZoom}
                onChange={e => onChangeZoom(Number(e.target.value))}
                title="Zoom da tela de OS"
                className="bg-transparent px-1 py-0.5 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
              >
                {[70, 80, 90, 100, 110, 120, 130, 140].map(z => (
                  <option key={z} value={z}>
                    {z}%
                  </option>
                ))}
                {![70, 80, 90, 100, 110, 120, 130, 140].includes(tableZoom) && (
                  <option value={tableZoom}>{tableZoom}%</option>
                )}
              </select>
              <button
                type="button"
                onClick={() => onChangeZoom(tableZoom + 10)}
                disabled={tableZoom >= 140}
                className="p-1 rounded text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 transition"
                title="Aumentar Zoom da Tela de OS"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {tableZoom !== 100 && (
                <button
                  type="button"
                  onClick={() => onChangeZoom(100)}
                  className="px-1.5 py-0.5 ml-0.5 rounded text-[11px] font-bold bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-100"
                  title="Voltar zoom para 100%"
                >
                  100%
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Linha única de filtros de foco do fluxo */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {tableMode === 'stock_maint' && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                Puxados do Estoque Manutenção ({activeOrders.length}) · Marque os itens desejados para agendar em lote para o técnico
              </span>
            )}
            {tableMode === 'tech_bench' && (() => {
              const finishedCount = activeOrders.filter(
                (o) => getTechBenchInfo(o).state === 'FINISHED_BY_TECH'
              ).length;
              const sentCount = activeOrders.filter(
                (o) => getTechBenchInfo(o).state === 'SENT_TO_ADM'
              ).length;
              const openBenchCount = activeOrders.filter((o) => {
                const st = getTechBenchInfo(o).state;
                return st === 'OPEN_IN_BENCH' || st === null;
              }).length;
              const subItems: Array<{
                id: 'ALL' | 'OPEN' | 'FINISHED' | 'SENT';
                label: string;
                count: number;
                activeCls: string;
                idleCls: string;
              }> = [
                {
                  id: 'ALL',
                  label: 'Todas na Bancada',
                  count: activeOrders.length,
                  activeCls: 'bg-indigo-600 text-white shadow-xs',
                  idleCls: 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white',
                },
                {
                  id: 'OPEN',
                  label: 'Abertas / Em Bancada',
                  count: openBenchCount,
                  activeCls: 'bg-blue-600 text-white shadow-xs',
                  idleCls: 'text-blue-700 dark:text-blue-300 hover:text-blue-900',
                },
                {
                  id: 'FINISHED',
                  label: 'Finalizadas pelo Técnico',
                  count: finishedCount,
                  activeCls: 'bg-emerald-600 text-white shadow-xs',
                  idleCls: 'text-emerald-700 dark:text-emerald-300 hover:text-emerald-900',
                },
                {
                  id: 'SENT',
                  label: 'Enviadas ao ADM',
                  count: sentCount,
                  activeCls: 'bg-violet-600 text-white shadow-xs',
                  idleCls: 'text-violet-700 dark:text-violet-300 hover:text-violet-900',
                },
              ];
              return (
                <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {subItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        setTechBenchSubFilter(it.id);
                        setCurrentPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition whitespace-nowrap tabular-nums ${
                        techBenchSubFilter === it.id ? it.activeCls : it.idleCls
                      }`}
                    >
                      {it.label} ({it.count})
                    </button>
                  ))}
                </div>
              );
            })()}
            {tableMode === 'to_check' && (() => {
              const urgentAdmCount = activeOrders.filter((o) => isOrderUrgentAdminAction(o)).length;
              const benchCount = activeOrders.filter(
                (o) => !isOrderUrgentAdminAction(o) && hasOrderBeenTouched(o)
              ).length;
              const confCount = activeOrders.filter((o) => isOrderAwaitingConference(o)).length;
              const openReqCount = activeOrders.filter((o) => Boolean(o.solicitacaoAbertura)).length;
              const partSwapCount = activeOrders.filter((o) => isOrderWaitingTrocaPecaApproval(o)).length;
              const retAdmCount = activeOrders.filter((o) => Boolean(o.devolvidoAoAdm)).length;
              const subItems: Array<{
                id: 'ALL' | 'URGENT_ADM' | 'BENCH' | 'CONFERENCE' | 'OPEN_REQ' | 'PART_SWAP' | 'RETURNED_ADM';
                label: string;
                count: number;
                accent?: boolean;
              }> = [
                { id: 'URGENT_ADM', label: 'Ação do ADM (Urgente)', count: urgentAdmCount, accent: true },
                { id: 'BENCH', label: 'Avaliadas / Em bancada', count: benchCount },
                { id: 'ALL', label: 'Todas p/ Conferir', count: activeOrders.length },
                ...(confCount > 0 ? [{ id: 'CONFERENCE' as const, label: 'Finalizadas', count: confCount }] : []),
                ...(openReqCount > 0 ? [{ id: 'OPEN_REQ' as const, label: 'Liberação', count: openReqCount }] : []),
                ...(partSwapCount > 0 ? [{ id: 'PART_SWAP' as const, label: 'Troca Peça', count: partSwapCount }] : []),
                ...(retAdmCount > 0 ? [{ id: 'RETURNED_ADM' as const, label: 'Dev. ADM', count: retAdmCount }] : []),
              ];
              return (
                <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {subItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        setToCheckSubFilter(it.id);
                        setCurrentPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition whitespace-nowrap tabular-nums ${
                        toCheckSubFilter === it.id
                          ? it.accent
                            ? 'bg-purple-600 text-white shadow-xs'
                            : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : it.accent && it.count > 0
                          ? 'text-purple-700 dark:text-purple-300 hover:text-purple-900 dark:hover:text-purple-100'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {it.label} ({it.count})
                    </button>
                  ))}
                </div>
              );
            })()}
            {tableMode === 'segregated' && (() => {
              const blkCount = activeOrders.filter((o) => isOrderBlocked(o)).length;
              const legCount = activeOrders.filter((o) => isLegacyEvaluationOrder(o)).length;
              const subItems: Array<{ id: 'ALL' | 'BLOCKED' | 'LEGACY'; label: string; count: number; isRed?: boolean }> = [
                { id: 'ALL', label: 'Todos', count: activeOrders.length },
                { id: 'BLOCKED', label: 'Bloqueados', count: blkCount, isRed: true },
                { id: 'LEGACY', label: 'Antigas / Outro Téc.', count: legCount },
              ];
              return (
                <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-red-50/80 dark:bg-red-950/35 border border-red-200 dark:border-red-800/70">
                  {subItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => {
                        setSegregatedSubFilter(it.id);
                        setCurrentPage(1);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition whitespace-nowrap tabular-nums ${
                        segregatedSubFilter === it.id
                          ? it.isRed
                            ? 'bg-red-600 text-white shadow-xs'
                            : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : it.isRed
                          ? 'text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {it.isRed && <Lock className="w-3 h-3" />}
                      <span>
                        {it.label} ({it.count})
                      </span>
                    </button>
                  ))}
                </div>
              );
            })()}
            {(tableMode === 'budget_closed' || tableMode === 'awaiting_os_reprocesso') && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-100 dark:bg-sky-950/50 text-sky-900 dark:text-sky-200 border border-sky-300 dark:border-sky-800 font-bold">
                Aguardando OS Reprocesso ({activeOrders.length})
              </span>
            )}
            {tableMode === 'awaiting_reprocesso' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800 font-bold">
                Aguardando Reprocesso ({activeOrders.length})
              </span>
            )}
            {tableMode === 'awaiting_higienizacao' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-100 dark:bg-teal-950/50 text-teal-900 dark:text-teal-200 border border-teal-300 dark:border-teal-800 font-bold">
                Aguardando Higienização ({activeOrders.length})
              </span>
            )}
            {tableMode === 'evaluated' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800 font-bold">
                <UserCheck className="w-3.5 h-3.5" />
                Avaliadas ({activeOrders.length})
              </span>
            )}
            {tableMode === 'open_requests' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800 font-bold">
                <KeyRound className="w-3.5 h-3.5" />
                Pedidos de Liberação ({activeOrders.length})
              </span>
            )}
            {tableMode === 'blocked' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-800 font-bold">
                <Lock className="w-3.5 h-3.5" />
                Bloqueadas ({activeOrders.length})
              </span>
            )}

            {tableMode !== 'evaluated' &&
              tableMode !== 'stock_maint' &&
              tableMode !== 'not_evaluated' &&
              tableMode !== 'to_check' &&
              tableMode !== 'segregated' && (
              <button
                type="button"
                onClick={() => {
                  setQuickFilter((prev) => (prev === 'UNTOUCHED' ? 'ALL' : 'UNTOUCHED'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-lg border transition ${
                  quickFilter === 'UNTOUCHED'
                    ? 'bg-slate-700 text-white border-slate-800'
                    : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                <span>Sem Avaliar ({Math.max(0, activeOrders.length - touchedCount)})</span>
              </button>
            )}

            {(tableMode === 'open' || tableMode === 'not_evaluated') && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOnlyWithoutOs(v => !v);
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-lg border transition ${
                    onlyWithoutOs
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  }`}
                  title="Equipamentos sem OS de Orçamento nem Reprocesso"
                >
                  <AlertCircle className="w-3 h-3" />
                  <span>Sem OS ({withoutOsCount})</span>
                </button>
                {(
                  [
                    {
                      key: 'PENDENTE',
                      label: 'Pendente',
                      count: statusFocusCounts.PENDENTE,
                      activeCls: 'bg-slate-700 text-white border-slate-800',
                      idleCls: 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
                    },
                    {
                      key: 'ABRIR_ORC',
                      label: 'Abrir Orç.',
                      count: statusFocusCounts.ABRIR_ORC,
                      activeCls: 'bg-violet-600 text-white border-violet-700',
                      idleCls: 'bg-violet-50 dark:bg-violet-950/30 hover:bg-violet-100 text-violet-800 dark:text-violet-200 border-violet-200 dark:border-violet-800',
                    },
                    {
                      key: 'ABRIR_REP',
                      label: 'Abrir Reproc.',
                      count: statusFocusCounts.ABRIR_REP,
                      activeCls: 'bg-indigo-600 text-white border-indigo-700',
                      idleCls: 'bg-indigo-50 dark:bg-indigo-950/30 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800',
                    },
                    {
                      key: 'NAO_INTEGROU',
                      label: 'Não Integrou',
                      count: statusFocusCounts.NAO_INTEGROU,
                      activeCls: 'bg-orange-600 text-white border-orange-700',
                      idleCls: 'bg-orange-50 dark:bg-orange-950/30 hover:bg-orange-100 text-orange-800 dark:text-orange-200 border-orange-200 dark:border-orange-800',
                    },
                    {
                      key: 'ENCERRADO',
                      label: 'Encerrado',
                      count: statusFocusCounts.ENCERRADO,
                      activeCls: 'bg-emerald-600 text-white border-emerald-700',
                      idleCls: 'bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800',
                    },
                    {
                      key: 'CANCELADO',
                      label: 'Cancelado',
                      count: statusFocusCounts.CANCELADO,
                      activeCls: 'bg-rose-600 text-white border-rose-700',
                      idleCls: 'bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800',
                    },
                  ] as const
                ).map((item) => {
                  const active = statusFocusFilter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setStatusFocusFilter((prev) => (prev === item.key ? 'ALL' : item.key));
                        setCurrentPage(1);
                      }}
                      className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-lg border transition ${
                        active ? item.activeCls : item.idleCls
                      }`}
                    >
                      <span>{item.label} ({item.count})</span>
                    </button>
                  );
                })}
              </>
            )}

            {tableMode !== 'stock_maint' && (
              <button
                type="button"
                onClick={() => {
                  setMetalfrioFilter((prev) => (prev === 'PENDING' ? 'ALL' : 'PENDING'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-lg border transition ${
                  metalfrioFilter === 'PENDING'
                    ? 'bg-amber-600 text-white border-amber-700'
                    : 'bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
                title="Mostrar apenas OS ainda não enviadas para Metalfrio"
              >
                <Send className="w-3 h-3" />
                <span>Pend. MTF ({metalfrioPendingCount})</span>
              </button>
            )}

            {tableMode === 'evaluated' && (
              <button
                type="button"
                onClick={() => {
                  setMetalfrioFilter((prev) => (prev === 'SENT' ? 'ALL' : 'SENT'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-lg border transition ${
                  metalfrioFilter === 'SENT'
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                }`}
              >
                <span>Enviado MTF ({metalfrioSentCount})</span>
              </button>
            )}

            {prioritySealCounts.anySeal > 0 && (
              <select
                value={prioritySealFilter}
                onChange={(e) => {
                  setPrioritySealFilter(
                    e.target.value as 'ALL' | 'ANY_SEAL' | 'PRIORIDADE' | 'URGENTE' | 'ANALISE_ANTIGOS'
                  );
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                  prioritySealFilter !== 'ALL'
                    ? 'bg-amber-600 text-white border-amber-700'
                    : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800'
                }`}
                title="Filtrar por Selo de Prioridade"
              >
                <option value="ALL">Selo Prioridade: Todos</option>
                <option value="ANY_SEAL">Com Prioridade / Selo ({prioritySealCounts.anySeal})</option>
                <option value="URGENTE">Urgente ({prioritySealCounts.urgente})</option>
                <option value="PRIORIDADE">Prioridade ({prioritySealCounts.prioridade})</option>
                <option value="ANALISE_ANTIGOS">Análise Antigos ({prioritySealCounts.analiseAntigos})</option>
              </select>
            )}

            {uniqueValues.priorityTechs.length > 0 && (
              <select
                value={priorityTechFilter}
                onChange={(e) => {
                  setPriorityTechFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                  priorityTechFilter
                    ? 'bg-orange-600 text-white border-orange-700'
                    : 'bg-orange-50 dark:bg-orange-950/30 text-orange-800 dark:text-orange-200 border-orange-300 dark:border-orange-800'
                }`}
                title="Filtrar pelo Técnico designado na prioridade"
              >
                <option value="">Téc. Prioridade: Todos</option>
                {uniqueValues.priorityTechs.map((tech) => (
                  <option key={tech} value={tech}>
                    {tech}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-semibold px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800 transition"
              >
                <FilterX className="w-3.5 h-3.5" />
                <span>Limpar</span>
              </button>
            )}
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline ml-auto">
            Exibindo {currentOrders.length} de {sortedOrders.length}
          </span>
        </div>

        {/* Painel Recolhível de Filtros Avançados e Legenda */}
        {showExtraFilters && (
          <div className="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={filterMarca}
                onChange={e => {
                  setFilterMarca(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="">Logo / Marca: Todas</option>
                {uniqueValues.marcas.map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>

              <select
                value={filterSituacao}
                onChange={e => {
                  setFilterSituacao(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="">Situação / Status: Todas</option>
                {uniqueValues.situacoes.map(sit => (
                  <option key={sit} value={sit}>{sit}</option>
                ))}
              </select>

              <select
                value={metalfrioFilter}
                onChange={e => {
                  setMetalfrioFilter(e.target.value as 'ALL' | 'SENT' | 'PENDING');
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="ALL">Metalfrio: Todas ({activeOrders.length})</option>
                <option value="PENDING">Pendente Envio MTF ({metalfrioPendingCount})</option>
                <option value="SENT">Enviado para MTF ({metalfrioSentCount})</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setQuickFilter((prev) => (prev === 'TOUCHED' ? 'ALL' : 'TOUCHED'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded-lg border transition ${
                  quickFilter === 'TOUCHED'
                    ? 'bg-indigo-600 text-white border-indigo-700'
                    : 'bg-indigo-50 dark:bg-indigo-950/30 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
                }`}
              >
                <span>Avaliados ({touchedCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickFilter((prev) => (prev === 'CHECKLIST_DONE' ? 'ALL' : 'CHECKLIST_DONE'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded-lg border transition ${
                  quickFilter === 'CHECKLIST_DONE'
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                }`}
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>Checklist Feito ({checklistDoneCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickFilter((prev) => (prev === 'WITH_REPROCESSO' ? 'ALL' : 'WITH_REPROCESSO'));
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded-lg border transition ${
                  quickFilter === 'WITH_REPROCESSO'
                    ? 'bg-violet-600 text-white border-violet-700'
                    : 'bg-violet-50 dark:bg-violet-950/30 hover:bg-violet-100 text-violet-800 dark:text-violet-200 border-violet-200 dark:border-violet-800'
                }`}
              >
                <span>Com Reprocesso ({withReprocessoCount})</span>
              </button>
              {missingColdReprocCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickFilter((prev) =>
                      prev === 'MISSING_COLD_REPROC' ? 'ALL' : 'MISSING_COLD_REPROC'
                    );
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1 font-semibold px-2.5 py-1 rounded-lg border transition ${
                    quickFilter === 'MISSING_COLD_REPROC'
                      ? 'bg-sky-600 text-white border-sky-700'
                      : 'bg-sky-50 dark:bg-sky-950/30 hover:bg-sky-100 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800'
                  }`}
                >
                  <span>Falta Cold Reproc. ({missingColdReprocCount})</span>
                </button>
              )}
              {features.slaTracking && overdueCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setOnlyOverdue(v => !v);
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 font-semibold px-2.5 py-1 rounded-lg border transition ${
                    onlyOverdue
                      ? 'bg-rose-600 text-white border-rose-700'
                      : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Atrasadas ≥ {slaWarn}d ({overdueCount})</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="text-slate-400 uppercase mr-1">Cores por Status:</span>
              {(
                [
                  { key: 'aberto', label: 'Pendente / Em Aberto' },
                  { key: 'analise', label: 'Abrir OS Orçamento' },
                  { key: 'reprocesso', label: 'Abrir OS Reprocesso' },
                  { key: 'naoIntegrou', label: 'Não Integrou' },
                  { key: 'andamento', label: 'Em Andamento' },
                  { key: 'retorno', label: 'Ag. Retorno MTF' },
                  { key: 'pecas', label: 'Ag. Peças' },
                  { key: 'teste', label: 'Em Teste Final' },
                  { key: 'conferencia', label: 'Ag. Conferência (Técnico)' },
                  { key: 'conferenciaEscritorio', label: 'Ag. Conferência (Escritório/PC)' },
                  { key: 'conferido', label: 'Conferido' },
                  { key: 'bloqueado', label: 'Bloqueada' },
                  { key: 'concluido', label: 'Encerrado (Ag. Concluir)' },
                  { key: 'sucata', label: 'Cancelado / Sucata' },
                ] as { key: keyof SituationColorsConfig; label: string }[]
              ).map(item => {
                const pair = situationColors[item.key] || DEFAULT_SITUATION_COLORS[item.key] || DEFAULT_SITUATION_COLORS.aberto;
                return (
                  <span
                    key={item.key}
                    style={{
                      backgroundColor: pair.bg,
                      color: pair.text,
                      borderLeft: `4px solid ${pair.border}`,
                    }}
                    className="px-2 py-0.5 rounded border border-slate-200/70"
                  >
                    {item.label}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Inline Duplicate Error Banner */}
      {inlineError && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{inlineError}</span>
          </div>
          <button
            onClick={() => setInlineError('')}
            className="text-rose-600 hover:text-rose-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bulk Action Bar (appears when rows are checked) */}
      {selectedIds.length > 0 && (
        <div className="bg-slate-900 border border-slate-700 text-white p-3.5 rounded-xl shadow-md flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              style={{ backgroundColor: themeColors.accentColor }}
              className="inline-flex items-center space-x-1.5 text-white font-black px-3 py-1.5 rounded-lg"
            >
              <Layers className="w-4 h-4" />
              <span>{selectedIds.length} selecionada(s)</span>
            </span>
            {sortedOrders.length > selectedIds.length && (
              <button
                onClick={selectAllFiltered}
                className="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg font-bold transition"
              >
                Selecionar todas filtradas ({sortedOrders.length})
              </button>
            )}
            <button
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg font-bold transition"
            >
              Limpar seleção
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {canEdit && onOpenPriorityDispatch && (
              <button
                type="button"
                onClick={() => onOpenPriorityDispatch(selectedOrders)}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold flex items-center space-x-1.5 transition shadow-sm whitespace-nowrap"
                title="Agendar em lote a data e o técnico para olhar os equipamentos selecionados (cria OS automaticamente para itens do Estoque Manut.)"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Agendar Dia p/ Técnico</span>
              </button>
            )}

            {canEdit && tableMode !== 'stock_maint' && (
              <>
                <span className="font-bold text-amber-200">Alterar em massa:</span>
                <select
                  value={bulkField}
                  onChange={e => {
                    setBulkField(e.target.value as keyof ServiceOrder);
                    setBulkValue('');
                  }}
                  className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white font-semibold focus:outline-none"
                >
                  {[
                    { value: 'cdd', label: 'CDD' },
                    { value: 'statusChecklist', label: 'Checklist' },
                    { value: 'dataAvaliacao', label: 'Data Avaliação' },
                    { value: 'marca', label: 'Logo' },
                    { value: 'modelo', label: 'Modelo' },
                    { value: 'parecerTecnico', label: 'Parecer Técnico' },
                    { value: 'prioridade', label: 'Prioridade da Fila' },
                    { value: 'situacaoAtual', label: 'Situação / Status' },
                    { value: 'statusOS', label: 'Status OS (Legado)' },
                    ...(features.technicianAndTimeline
                      ? [{ value: 'tecnicoResponsavel', label: 'Técnico Responsável' }]
                      : []),
                  ]
                    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
                    .map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                </select>

                {bulkOptions ? (
                  <select
                    value={bulkValue}
                    onChange={e => setBulkValue(e.target.value)}
                    className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white font-semibold max-w-[200px] focus:outline-none"
                  >
                    <option value="">Escolha o novo valor...</option>
                    {bulkOptions.map(opt => {
                      const prioLabel =
                        bulkField === 'prioridade'
                          ? ORDER_PRIORITIES.find((p) => p.value === opt)?.label || opt
                          : opt;
                      return (
                        <option key={opt} value={opt}>
                          {prioLabel}
                        </option>
                      );
                    })}
                  </select>
                ) : bulkField === 'dataAvaliacao' ? (
                  <div className="w-36">
                    <DateInput value={bulkValue} onChange={setBulkValue} />
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="Digite o novo valor..."
                    value={bulkValue}
                    onChange={e => setBulkValue(e.target.value)}
                    className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white placeholder-slate-400 focus:outline-none w-40"
                  />
                )}

                <button
                  onClick={handleApplyBulk}
                  disabled={!bulkValue.trim()}
                  style={{ backgroundColor: themeColors.accentColor }}
                  className="px-3 py-1.5 hover:opacity-90 disabled:opacity-40 text-white rounded-lg font-bold transition"
                >
                  Aplicar
                </button>
              </>
            )}

            {canEdit && onMoveOrdersToTab && tableMode !== 'stock_maint' && moveTabTargets.length > 0 && (
              <div className="inline-flex items-center gap-1 bg-slate-800 border border-blue-500/60 rounded-lg px-2 py-1">
                <FolderInput className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <select
                  aria-label="Mover OS selecionadas para aba"
                  defaultValue=""
                  onChange={(e) => {
                    const target = e.target.value as OficinaMoveTargetTab | '';
                    if (!target) return;
                    onMoveOrdersToTab(selectedIds, target);
                    setSelectedIds([]);
                    e.target.value = '';
                  }}
                  className="bg-transparent text-white font-bold text-xs focus:outline-none cursor-pointer pr-1"
                >
                  <option value="" className="bg-slate-900 text-slate-300">
                    Mover p/ Aba...
                  </option>
                  {moveTabTargets.map((t) => (
                    <option key={t.id} value={t.id} className="bg-slate-900 text-white">
                      {t.isCustom ? `★ ${t.label}` : t.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {canEdit && tableMode !== 'stock_maint' && (
              tableMode === 'legacy_eval' || tableMode === 'segregated' ? (
                <button
                  type="button"
                  onClick={() => {
                    const restoreOrders = selectedOrders.filter(
                      (o) => !o.id.startsWith('stock-virtual-') && (isOrderBlocked(o) || o.avaliacaoAntiga)
                    );
                    if (restoreOrders.length > 0) {
                      if (onUnblockOrders) {
                        onUnblockOrders(restoreOrders);
                      } else {
                        onBulkUpdate(
                          restoreOrders.map((o) => o.id),
                          { bloqueado: false, avaliacaoAntiga: false, pinnedTabId: '' }
                        );
                      }
                    }
                    setSelectedIds([]);
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center space-x-1 transition shadow-sm whitespace-nowrap"
                  title="Desbloquear / liberar as OS selecionadas da aba Bloqueados e devolver para a fila ativa"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Desbloquear / Liberar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onBulkUpdate(selectedIds, {
                      avaliacaoAntiga: true,
                      avaliacaoAntigaEm: getNowTimestampPtBr(),
                    });
                    setSelectedIds([]);
                  }}
                  className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
                  title="Mover as OS selecionadas para a aba Segregados (Antigas / Outro Técnico)"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>Segregar</span>
                </button>
              )
            )}

            {canEdit && tableMode !== 'stock_maint' && (
              <button
                type="button"
                onClick={() =>
                  onBulkUpdate(selectedIds, {
                    enviadoMetalfrio: true,
                    enviadoMetalfrioEm: getNowTimestampPtBr(),
                  })
                }
                className="px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
                title="Marcar todas as selecionadas como Enviadas para a Metalfrio"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Enviado MTF</span>
              </button>
            )}

            {canEdit &&
              onBulkMarkConferido &&
              tableMode !== 'checked' &&
              tableMode !== 'blocked' &&
              tableMode !== 'segregated' &&
              tableMode !== 'stock_maint' && (
              <button
                type="button"
                onClick={() => {
                  onBulkMarkConferido(selectedIds);
                  setSelectedIds([]);
                }}
                className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold flex items-center space-x-1 transition shadow-sm whitespace-nowrap"
                title="Marcar as OS selecionadas como Conferido e mover para a aba Conferidos"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Conferido</span>
              </button>
            )}

            {canEdit &&
              onBulkSendToOfficeConference &&
              tableMode !== 'awaiting_conference' &&
              tableMode !== 'to_check' &&
              tableMode !== 'blocked' &&
              tableMode !== 'segregated' &&
              tableMode !== 'stock_maint' && (
              <button
                type="button"
                onClick={() => {
                  onBulkSendToOfficeConference(selectedIds);
                  setSelectedIds([]);
                }}
                className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white rounded-lg font-bold flex items-center space-x-1 transition shadow-sm whitespace-nowrap"
                title="Enviar as OS selecionadas para a aba Conferir"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Enviar p/ Conferir</span>
              </button>
            )}

            {canEdit &&
              onBlockOrders &&
              tableMode !== 'blocked' &&
              tableMode !== 'segregated' &&
              tableMode !== 'stock_maint' && (
              <button
                type="button"
                onClick={() => {
                  const realSelected = selectedOrders.filter((o) => !o.id.startsWith('stock-virtual-'));
                  if (realSelected.length > 0) onBlockOrders(realSelected);
                }}
                className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold flex items-center space-x-1 transition shadow-sm whitespace-nowrap"
                title="Bloquear as OS selecionadas com motivo (move para Segregados e trava alterações do técnico)"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Bloquear</span>
              </button>
            )}

            {canEdit &&
              onUnblockOrders &&
              tableMode !== 'segregated' &&
              (tableMode === 'blocked' || selectedOrders.some((o) => isOrderBlocked(o))) && (
              <button
                type="button"
                onClick={() => {
                  const blockedSel = selectedOrders.filter((o) => isOrderBlocked(o));
                  if (blockedSel.length > 0) {
                    onUnblockOrders(blockedSel);
                    setSelectedIds([]);
                  }
                }}
                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold flex items-center space-x-1 transition shadow-sm whitespace-nowrap"
                title="Desbloquear as OS selecionadas e devolvê-las para a fila anterior"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Desbloquear</span>
              </button>
            )}

            {canConclude && tableMode !== 'stock_maint' && (
              <button
                onClick={() => onBulkConclude(selectedIds)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Finalizar</span>
              </button>
            )}

            {onOpenQuickView && (
              <button
                type="button"
                onClick={() => onOpenQuickView(selectedOrders)}
                className="px-3 py-1.5 bg-violet-700 hover:bg-violet-800 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
                title="Abrir visualização em Modo Kanban em página inteira das OS selecionadas com fotos prontas para arrastar"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Modo Kanban ({selectedOrders.length})</span>
              </button>
            )}

            <button
              onClick={() => onPrintSelected(selectedOrders, 'summary')}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
              title="Imprimir ou gerar PDF com o Resumo Completo de cada OS selecionada (1 OS por página A4)"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Resumos (1/pág)</span>
            </button>

            <button
              onClick={() => onPrintSelected(selectedOrders, 'table')}
              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg font-bold flex items-center space-x-1 transition whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir Linhas</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const cols = (
                  config.oficinaColumns && config.oficinaColumns.length > 0
                    ? config.oficinaColumns
                    : DEFAULT_OFICINA_COLUMNS
                ).filter(
                  (c) =>
                    c.visible &&
                    c.key !== 'dataFinalizacao' &&
                    (features.technicianAndTimeline || c.key !== 'tecnicoResponsavel')
                );
                const sheetCols = cols.length > 0 ? cols : DEFAULT_OFICINA_COLUMNS.filter((c) => c.visible && c.key !== 'dataFinalizacao');
                const rows = selectedOrders.map((o) => {
                  const row: Record<string, string> = {};
                  let hasOrcEnc = false;
                  let hasRepEnc = false;
                  for (const c of sheetCols) {
                    const val = (o as unknown as Record<string, unknown>)[c.key];
                    row[c.label] =
                      c.key === 'situacaoAtual'
                        ? getOrderUnifiedStatus(o)
                        : val !== undefined && val !== null
                        ? String(val)
                        : '';
                    if (c.key === 'osOrcamento') {
                      row['Orçamento Encerrado'] = o.encerradoColdOrcamento ? 'SIM' : 'NÃO';
                      hasOrcEnc = true;
                    }
                    if (c.key === 'osReprocesso') {
                      row['Reprocesso Encerrado'] = o.encerradoColdReprocesso ? 'SIM' : 'NÃO';
                      hasRepEnc = true;
                    }
                  }
                  if (!hasOrcEnc) {
                    row['OS Orçamento'] = o.osOrcamento || '';
                    row['Orçamento Encerrado'] = o.encerradoColdOrcamento ? 'SIM' : 'NÃO';
                  }
                  if (!hasRepEnc) {
                    row['OS Reprocesso'] = o.osReprocesso || '';
                    row['Reprocesso Encerrado'] = o.encerradoColdReprocesso ? 'SIM' : 'NÃO';
                  }
                  row['Enviado Metalfrio'] = o.enviadoMetalfrio ? 'SIM' : 'NÃO';
                  row['Concluído'] = isOrderCompleted(o) ? 'SIM' : 'NÃO';
                  return row;
                });
                void exportJsonToXlsx(rows, 'Oficina_Abertas', `Oficina_Selecao_${getTodayIsoSp()}.xlsx`);
              }}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
              title="Baixar planilha Excel (.xlsx) apenas com os itens selecionados"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Planilha (.xlsx)</span>
            </button>

            {features.refrigerationChecklistAndQr && onOpenBatchQrLabels && (
              <button
                type="button"
                onClick={() => {
                  if (selectedOrders.length > 10) {
                    setInlineError(
                      `O padrão Pimaco 4083 comporta até 10 etiquetas por folha (você selecionou ${selectedOrders.length} linhas). Selecione no máximo 10.`
                    );
                    return;
                  }
                  setInlineError('');
                  onOpenBatchQrLabels(selectedOrders);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold flex items-center space-x-1 transition ${
                  selectedOrders.length > 10
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
                title="Imprimir etiquetas QR em lote no formato Pimaco 4083 (máx. 10 por folha)"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Etiquetas Pimaco 4083 ({selectedOrders.length}/10)</span>
              </button>
            )}

            {canDelete && tableMode !== 'stock_maint' && (
              <button
                onClick={() => onBulkDelete(selectedIds)}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Cards (< md) */}
      <div className="md:hidden space-y-3" style={{ zoom: tableZoom / 100 } as React.CSSProperties}>
        {currentOrders.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center text-slate-400 font-medium border border-slate-100 dark:border-slate-800">
            {tableMode === 'stock_maint'
              ? 'Nenhum equipamento pendente puxado do Estoque em Manutenção.'
              : tableMode === 'not_evaluated'
              ? 'Nenhuma OS aguardando avaliação técnica no momento.'
              : tableMode === 'to_check'
              ? 'Nenhum envio ou movimentação do técnico aguardando conferência.'
              : tableMode === 'segregated' || tableMode === 'blocked'
              ? 'Nenhuma ordem de serviço segregada ou bloqueada no momento.'
              : tableMode === 'open_requests'
              ? 'Nenhum pedido de liberação pendente no momento.'
              : 'Nenhuma ordem de serviço encontrada.'}
          </div>
        ) : (
          currentOrders.map(order => {
            const style = getRowSituationStyle(order, situationColors);
            const checked = selectedIds.includes(order.id);
            const attCount = (order.anexos || []).length;
            const openDays = features.slaTracking ? getOrderOpenDays(order.dataAvaliacao) : null;
            const rgKey = (order.rg || '').trim().toUpperCase();
            const rgCount = rgKey ? rgCountsMap.get(rgKey) || 0 : 0;

            const dueOverdueDays = getOrderOverdueDays(order);
            const isOverdue = isOrderOverdueEffective(order, slaCrit);
            const blockedRow = isOrderBlocked(order);

            return (
              <div
                key={order.id}
                style={
                  blockedRow
                    ? { backgroundColor: '#fee2e2', borderColor: '#dc2626', color: '#7f1d1d' }
                    : style.cardStyle
                }
                className={`rounded-2xl p-4 shadow-sm border space-y-3 ${
                  blockedRow
                    ? 'border-l-4 border-l-red-600 ring-1 ring-red-400'
                    : dueOverdueDays > 0
                    ? 'ring-1 ring-rose-400'
                    : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start space-x-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelectRow(order.id)}
                      className="mt-1 accent-amber-500 w-4 h-4"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isTechPriorityOrder(order) && (() => {
                          const seal = getTechPrioritySealMeta(order);
                          return (
                            <span
                              title={
                                `${seal.label} p/ ${order.prioridadeTecnicoNome || 'Técnico'}` +
                                (order.prioridadeTecnicoObs ? ` — Obs: ${order.prioridadeTecnicoObs}` : '')
                              }
                              className={`inline-flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded ${seal.badgeClass}`}
                            >
                              <Flame className="w-2.5 h-2.5" />
                              {seal.label} · {order.prioridadeTecnicoNome || 'Técnico'}
                            </span>
                          );
                        })()}
                        {order.prioridadeDiaData && (
                          <span
                            title={`Agendada para o técnico em ${formatIsoDateBr(order.prioridadeDiaData)}`}
                            className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200 font-mono tabular-nums"
                          >
                            <Calendar className="w-2.5 h-2.5" />
                            Agenda {formatIsoDateBr(order.prioridadeDiaData)}
                          </span>
                        )}
                        {!order.id.startsWith('stock-virtual-') && (() => {
                          const owner = getWorkshopActionOwner(order);
                          const corrected = isOrderCorrectedByTechnician(order);
                          const bench = getTechBenchInfo(order);
                          return (
                            <>
                              {bench.openedAt && (
                                <span
                                  title={`Bancada iniciada por ${bench.openedBy || 'Técnico'} em ${bench.openedAt}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200 font-mono tabular-nums"
                                >
                                  Abriu: {bench.openedAt}
                                  {bench.openedBy ? ` · ${bench.openedBy}` : ''}
                                </span>
                              )}
                              {bench.finishedAt && (
                                <span
                                  title={`Finalizada pelo técnico ${bench.finishedBy || ''} em ${bench.finishedAt}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono tabular-nums"
                                >
                                  Finalizou: {bench.finishedAt}
                                  {bench.finishedBy ? ` · ${bench.finishedBy}` : ''}
                                </span>
                              )}
                              {bench.sentLabel && !(bench.finishedAt && bench.sentLabel === 'Concluída pelo Técnico') && (
                                <span
                                  title={`${bench.sentLabel} por ${bench.sentBy || 'Técnico'}${bench.sentAt ? ` em ${bench.sentAt}` : ''}${bench.sentSummary ? ` · ${bench.sentSummary}` : ''}`}
                                  className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded font-mono tabular-nums border ${
                                    bench.isInitialPartOrder
                                      ? 'bg-sky-100 text-sky-900 border-sky-300'
                                      : 'bg-violet-100 text-violet-800 border-violet-300'
                                  }`}
                                >
                                  {bench.sentLabel}
                                  {bench.sentAt ? `: ${bench.sentAt}` : ''}
                                </span>
                              )}
                              {corrected && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  Corrigida p/ conferir
                                </span>
                              )}
                              {(owner.side === 'ADM' || owner.side === 'TECNICO') && (
                                <span
                                  title={`${owner.label}: ${owner.detail}`}
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                    owner.side === 'ADM'
                                      ? 'bg-purple-50 text-purple-800 border-purple-200'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {owner.side === 'ADM' ? `ADM · ${owner.detail}` : `Técnico · ${owner.detail}`}
                                </span>
                              )}
                            </>
                          );
                        })()}
                        {order.avaliacaoAntiga && (
                          <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-800 text-amber-50">
                            {order.avaliacaoAntigaNota?.trim() || 'Antiga / Outro Téc.'}
                          </span>
                        )}
                        {order.prioridade && order.prioridade !== 'NORMAL' && (
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                              order.prioridade === 'URGENTE'
                                ? 'bg-rose-600 text-white'
                                : order.prioridade === 'ALTA'
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {order.prioridade}
                          </span>
                        )}
                        <span className="text-xs font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800">
                          {order.cdd || '-'}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          {order.dataAvaliacao || '-'}
                        </span>
                        {dueOverdueDays > 0 ? (
                          <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-rose-600 text-white">
                            Atrasada {dueOverdueDays}d
                          </span>
                        ) : order.dataPrevista ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300">
                            Prev: {order.dataPrevista}
                          </span>
                        ) : openDays !== null ? (
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                              isOverdue
                                ? 'bg-rose-600 text-white'
                                : openDays >= slaWarn
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {openDays}d
                          </span>
                        ) : null}
                      </div>
                      <h4 className="font-bold text-slate-900 text-sm mt-1">
                        {order.marca || '-'}{' '}
                        <span className="font-medium text-slate-600">{order.modelo}</span>
                      </h4>
                    </div>
                  </div>
                  <span
                    style={style.badgeStyle}
                    className="text-[11px] font-bold px-2 py-1 rounded-lg shrink-0"
                  >
                    {order.situacaoAtual || order.statusOS || '-'}
                  </span>
                </div>

                {(isOrderPaused(order) && order.motivoParada) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-orange-50 border border-orange-300 text-[11px] text-orange-900">
                    <span>
                      <strong>Parada:</strong> {getPauseReasonLabel(order.motivoParada)}
                      {order.motivoParadaPecaNome ? ` · ${order.motivoParadaPecaNome}` : ''}
                      {order.motivoParadaDetalhe ? ` (${order.motivoParadaDetalhe})` : ''}
                    </span>
                    {order.motivoParada === 'PECA' && onOpenPartsTab && (
                      <button
                        type="button"
                        onClick={onOpenPartsTab}
                        className="px-2 py-0.5 rounded bg-orange-600 text-white font-bold"
                      >
                        Ver Peças
                      </button>
                    )}
                  </div>
                )}

                {isOrderAwaitingConference(order) && (() => {
                  const isOfficeConf = getOrderConferenceOrigin(order) === 'ESCRITORIO';
                  return (
                    <div
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                        isOfficeConf
                          ? 'bg-cyan-100 border-cyan-300 text-cyan-900'
                          : 'bg-purple-100 border-purple-300 text-purple-900'
                      }`}
                    >
                      {isOfficeConf ? 'Conferência (Escritório/PC)' : 'Aguardando conferência (Técnico)'}
                      {order.aguardandoConferenciaPor
                        ? ` · ${isOfficeConf ? 'Por' : 'Técnico'}: ${order.aguardandoConferenciaPor}`
                        : ''}
                      {order.aguardandoConferenciaEm ? ` (${order.aguardandoConferenciaEm})` : ''}
                    </div>
                  );
                })()}

                {isOrderBlocked(order) && (
                  <div className="px-2.5 py-2 rounded-lg bg-rose-100 border border-rose-300 text-[11px] text-rose-950 space-y-1">
                    <div className="flex items-center justify-between gap-2 font-extrabold">
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        <span>OS BLOQUEADA</span>
                      </span>
                      {canEdit && onUnblockOrders && (
                        <button
                          type="button"
                          onClick={() => onUnblockOrders([order])}
                          className="px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold inline-flex items-center gap-1"
                        >
                          <Unlock className="w-3 h-3" />
                          <span>Desbloquear</span>
                        </button>
                      )}
                    </div>
                    <div>
                      <strong>Motivo:</strong> {order.bloqueadoMotivo || 'Não informado'}
                    </div>
                    {(order.bloqueadoPor || order.bloqueadoEm) && (
                      <div className="text-[10px] opacity-80">
                        Por {order.bloqueadoPor || 'Oficina'}
                        {order.bloqueadoEm ? ` · ${order.bloqueadoEm}` : ''}
                      </div>
                    )}
                  </div>
                )}

                {isOrderChecked(order) && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-violet-100 border border-violet-300 text-[11px] text-violet-900 font-semibold">
                    Conferido
                    {order.conferidoPor ? ` · Por: ${order.conferidoPor}` : ''}
                    {order.conferidoEm ? ` (${order.conferidoEm})` : ''}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-xs bg-white/80 p-2.5 rounded-xl border border-slate-200/70">
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">OS Orçamento</span>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {!order.id.startsWith('stock-virtual-') && canEdit && onToggleColdFlag && (
                        <input
                          type="checkbox"
                          checked={Boolean(order.encerradoColdOrcamento)}
                          onChange={() => onToggleColdFlag(order, 'encerradoColdOrcamento')}
                          title="Marcar OS Orçamento como Encerrada"
                          className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                        />
                      )}
                      <span className={`font-mono font-bold ${order.encerradoColdOrcamento ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {order.osOrcamento || '-'}
                      </span>
                      {order.encerradoColdOrcamento && (
                        <span className="text-[9px] font-extrabold px-1 rounded bg-emerald-100 text-emerald-800">Enc.</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">OS Reprocesso</span>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {!order.id.startsWith('stock-virtual-') && canEdit && onToggleColdFlag && (
                        <input
                          type="checkbox"
                          checked={Boolean(order.encerradoColdReprocesso)}
                          onChange={() => onToggleColdFlag(order, 'encerradoColdReprocesso')}
                          title="Marcar OS Reprocesso como Encerrada"
                          className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                        />
                      )}
                      <span className={`font-mono font-bold ${order.encerradoColdReprocesso ? 'text-emerald-700' : 'text-indigo-700'}`}>
                        {order.osReprocesso || '-'}
                      </span>
                      {order.encerradoColdReprocesso && (
                        <span className="text-[9px] font-extrabold px-1 rounded bg-emerald-100 text-emerald-800">Enc.</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">RG</span>
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="font-mono text-slate-700 break-all">{order.rg || '-'}</span>
                      {features.rgHistory && onOpenRgHistory && order.rg && rgCount > 1 && (
                        <button
                          type="button"
                          onClick={() => onOpenRgHistory(order.rg, order.id)}
                          className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800"
                        >
                          {rgCount}x
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Parecer</span>
                    <span className="font-bold text-slate-800">{order.parecerTecnico || '-'}</span>
                  </div>
                  {features.technicianAndTimeline && order.tecnicoResponsavel && (
                    <div className="col-span-2">
                      <span className="block text-[10px] font-bold text-slate-400 uppercase">Técnico</span>
                      <span className="font-bold text-indigo-800">{order.tecnicoResponsavel}</span>
                    </div>
                  )}
                </div>

                {order.resumoPecas && (
                  <p className="text-xs text-slate-700 truncate">
                    <strong>Peças:</strong> {order.resumoPecas}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {isChecklistDone(order) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white font-extrabold">
                      <ClipboardCheck className="w-3 h-3" />
                      CHECKLIST FEITO
                    </span>
                  )}
                  {hasOrderBeenTouched(order) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">
                      <UserCheck className="w-3 h-3" />
                      AVALIADO{getOrderEvaluatorName(order) ? ` · ${getOrderEvaluatorName(order)}` : ''}
                    </span>
                  )}
                  {(order.checklistPdfData?.tipoPorta || order.checklistPdfData?.fabricante) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                      {[order.checklistPdfData?.tipoPorta ? `Porta: ${order.checklistPdfData.tipoPorta}` : '', order.checklistPdfData?.fabricante ? `Fab: ${order.checklistPdfData.fabricante}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  {!order.id.startsWith('stock-virtual-') && (
                    <button
                      type="button"
                      disabled={!canEdit || !onToggleMetalfrioFlag}
                      onClick={() => onToggleMetalfrioFlag?.(order)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold border ${
                        order.enviadoMetalfrio
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-amber-100 text-amber-800 border-amber-300'
                      }`}
                    >
                      <Send className="w-3 h-3" />
                      {order.enviadoMetalfrio ? 'Enviado MTF' : 'Pendente MTF'}
                    </button>
                  )}
                  {!order.id.startsWith('stock-virtual-') && (
                    <div className="flex flex-wrap items-center gap-3 ml-auto">
                      {onToggleConcludeManual && (
                        <label className="inline-flex items-center gap-1 font-bold text-emerald-800 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!canConclude}
                            checked={isOrderCompleted(order)}
                            onChange={() => onToggleConcludeManual(order)}
                            className="accent-emerald-600 w-3.5 h-3.5"
                          />
                          <span>Concluído</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70">
                  <span className="text-[11px] font-semibold text-slate-500 flex items-center space-x-1">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{attCount}/7 anexos</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {onOpenChecklistPdf && !order.id.startsWith('stock-virtual-') && (
                      <button
                        onClick={() => onOpenChecklistPdf(order)}
                        className="p-2 bg-amber-50 border border-amber-300 hover:bg-amber-500 hover:text-white text-amber-800 rounded-lg"
                        title="Gerar Checklist Ambev (PDF)"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                    )}
                    {features.refrigerationChecklistAndQr && onOpenQrLabel && (
                      <button
                        onClick={() => onOpenQrLabel(order)}
                        className="p-2 bg-white border border-slate-200 hover:bg-slate-800 hover:text-white text-slate-700 rounded-lg"
                        title="Etiqueta QR"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}
                    {canEdit && onMarkConferido && isOrderAwaitingConference(order) && (
                      <button
                        type="button"
                        onClick={() => onMarkConferido(order)}
                        className="px-2.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                        title="Marcar como Conferido e mover para a aba Conferidos"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Conferido</span>
                      </button>
                    )}
                    {canEdit &&
                      onSendToOfficeConference &&
                      !isOrderAwaitingConference(order) &&
                      !isOrderBlocked(order) &&
                      !order.id.startsWith('stock-virtual-') && (
                        <button
                          type="button"
                          onClick={() => onSendToOfficeConference(order)}
                          className="px-2.5 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                          title="Enviar para Conferência pelo PC (cor ciano)"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>p/ Conferência</span>
                        </button>
                      )}
                    {canEdit && !order.id.startsWith('stock-virtual-') && (
                      isOrderBlocked(order) ? (
                        onUnblockOrders && (
                          <button
                            type="button"
                            onClick={() => onUnblockOrders([order])}
                            className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                            title="Desbloquear esta OS"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Desbloquear</span>
                          </button>
                        )
                      ) : (
                        onBlockOrders && (
                          <button
                            type="button"
                            onClick={() => onBlockOrders([order])}
                            className="px-2.5 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                            title="Bloquear esta OS com motivo"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Bloquear</span>
                          </button>
                        )
                      )
                    )}
                    {canEdit && onUnmarkConferido && isOrderChecked(order) && (
                      <button
                        type="button"
                        onClick={() => onUnmarkConferido(order)}
                        className="px-2.5 py-1.5 bg-slate-600 hover:bg-slate-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                        title="Tirar de Conferidos e voltar para Em Aberto"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Voltar p/ Abertas</span>
                      </button>
                    )}
                    {canConclude && (
                      <button
                        onClick={() => onConclude(order)}
                        className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Concluir OS</span>
                      </button>
                    )}
                    {canReturnToTech && onReturnToTech && (isOrderAwaitingConference(order) || hasReopenRequest(order)) && (
                      <button
                        onClick={() => onReturnToTech(order)}
                        className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold"
                      >
                        Devolver p/ Ajuste
                      </button>
                    )}
                    {hasReopenRequest(order) && onDismissReopenRequest && (
                      <button
                        type="button"
                        onClick={() => onDismissReopenRequest(order)}
                        className="px-2.5 py-1.5 bg-amber-100 border border-amber-400 hover:bg-amber-200 text-amber-950 rounded-lg text-xs font-bold"
                        title={order.solicitacaoReaberturaMotivo || 'Dispensar solicitação de reabertura'}
                      >
                        Dispensar Reabertura
                      </button>
                    )}
                    <button
                      onClick={() => onViewSummary(order)}
                      className="p-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg"
                      title="Ver Resumo"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {canEdit && (
                      <button
                        onClick={() => onEdit(order)}
                        className="p-2 bg-white border border-slate-200 hover:bg-amber-500 hover:text-white text-slate-700 rounded-lg"
                        title="Editar"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={() => onDelete(order.id)}
                        className="p-2 bg-white border border-slate-200 hover:bg-rose-500 hover:text-white text-slate-700 rounded-lg"
                        title="Excluir"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table (>= md) — Visão Compacta responsiva (8 colunas sem rolagem) ou Todas Colunas */}
      {(() => {
        const activeColumns: OficinaColumnConfig[] = (
          config.oficinaColumns && config.oficinaColumns.length > 0
            ? config.oficinaColumns
            : DEFAULT_OFICINA_COLUMNS
        ).filter(
          (c) =>
            c.visible &&
            c.key !== 'dataFinalizacao' &&
            (features.technicianAndTimeline || c.key !== 'tecnicoResponsavel')
        );
        const tableCols =
          activeColumns.length > 0
            ? activeColumns
            : DEFAULT_OFICINA_COLUMNS.filter(
                (c) => c.visible && c.key !== 'dataFinalizacao'
              );

        const renderColFilterTrigger = (colKey: string, label: string) => {
          const getter = columnGetters[colKey];
          if (!getter) return null;
          const { values, hasEmpty } = getUniqueColumnFilterItems(
            baseFilteredOrders,
            getter,
            columnItemFilters,
            colKey,
            columnGetters
          );
          return (
            <ColumnFilterPopover
              label={label}
              items={values}
              hasEmpty={hasEmpty}
              selected={columnItemFilters[colKey] || []}
              onChange={(next) => {
                setColumnItemFilters((prev) => ({ ...prev, [colKey]: next }));
                setCurrentPage(1);
              }}
            />
          );
        };

        const renderHeaderCol = (col: OficinaColumnConfig) => {
          const sortable = col.key !== 'resumoPecas' && col.key !== 'observacoes' && col.key !== 'temperaturaFinal';
          let extraCls = '';
          if (col.key === 'osOrcamento') {
            extraCls = 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300';
          } else if (col.key === 'osReprocesso') {
            extraCls = 'bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-300';
          }
          return (
            <th
              key={col.key}
              className={`py-2.5 px-2 select-none whitespace-nowrap ${extraCls}`}
            >
              <div className="flex items-center space-x-1">
                <button
                  type="button"
                  onClick={sortable ? () => handleSort(col.key) : undefined}
                  className={`inline-flex items-center space-x-1 ${sortable ? 'cursor-pointer hover:text-slate-900 dark:hover:text-white' : 'cursor-default'}`}
                >
                  <span>{col.label}</span>
                  {sortable && <SortIcon field={col.key} />}
                </button>
                {renderColFilterTrigger(col.key, col.label)}
              </div>
            </th>
          );
        };

        const renderFilterCol = (col: OficinaColumnConfig) => {
          switch (col.key) {
            case 'dataAvaliacao':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Data..."
                    value={filterData}
                    onChange={e => { setFilterData(e.target.value); setCurrentPage(1); }}
                    className="w-16 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'cdd':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterCDD}
                    onChange={e => { setFilterCDD(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.cdds.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </th>
              );
            case 'osOrcamento':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Orç..."
                    value={filterOS}
                    onChange={e => { setFilterOS(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'osReprocesso':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Reproc..."
                    value={filterReprocesso}
                    onChange={e => { setFilterReprocesso(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'rg':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="RG..."
                    value={filterRG}
                    onChange={e => { setFilterRG(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'marca':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterMarca}
                    onChange={e => { setFilterMarca(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todas</option>
                    {uniqueValues.marcas.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </th>
              );
            case 'modelo':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Modelo..."
                    value={filterModelo}
                    onChange={e => { setFilterModelo(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'parecerTecnico':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterParecer}
                    onChange={e => { setFilterParecer(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.pareceres.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </th>
              );
            case 'statusChecklist':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterChecklist}
                    onChange={e => { setFilterChecklist(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.checklists.map(sc => <option key={sc} value={sc}>{sc}</option>)}
                  </select>
                </th>
              );
            case 'statusOS':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterStatusOS}
                    onChange={e => { setFilterStatusOS(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.statusList.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </th>
              );
            case 'situacaoAtual':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterSituacao}
                    onChange={e => { setFilterSituacao(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todas</option>
                    {uniqueValues.situacoes.map(sit => <option key={sit} value={sit}>{sit}</option>)}
                  </select>
                </th>
              );
            case 'tecnicoResponsavel':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterTecnico}
                    onChange={e => { setFilterTecnico(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.tecnicos.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </th>
              );
            default:
              return <th key={col.key} className="p-1.5"></th>;
          }
        };

        const renderBodyCell = (
          order: ServiceOrder,
          col: OficinaColumnConfig,
          rowStyle: ReturnType<typeof getRowSituationStyle>,
          openDays: number | null,
          rgCount: number
        ) => {
          switch (col.key) {
            case 'dataAvaliacao': {
              const dueOverdue = getOrderOverdueDays(order);
              return (
                <td key={col.key} className="py-2 px-2 font-semibold text-slate-600 whitespace-nowrap">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center space-x-1">
                      {order.prioridade && order.prioridade !== 'NORMAL' && (
                        <span
                          className={`text-[9px] font-black px-1 py-0.5 rounded ${
                            order.prioridade === 'URGENTE'
                              ? 'bg-rose-600 text-white'
                              : order.prioridade === 'ALTA'
                              ? 'bg-amber-500 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {order.prioridade === 'URGENTE' ? 'URG' : order.prioridade}
                        </span>
                      )}
                      {renderInlineInput(order, 'dataAvaliacao', <span>{order.dataAvaliacao || '-'}</span>, 'w-16')}
                      {openDays !== null && (
                        <span
                          title={`${openDays} dia(s) em aberto`}
                          className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                            openDays >= slaCrit
                              ? 'bg-rose-600 text-white'
                              : openDays >= slaWarn
                              ? 'bg-amber-500 text-white'
                              : 'bg-slate-200/80 text-slate-700'
                          }`}
                        >
                          {openDays}d
                        </span>
                      )}
                    </div>
                    {isTechPriorityOrder(order) && (() => {
                      const seal = getTechPrioritySealMeta(order);
                      return (
                        <span
                          title={
                            `${seal.label} p/ ${order.prioridadeTecnicoNome || 'Técnico'}` +
                            (order.prioridadeTecnicoObs ? ` — Obs: ${order.prioridadeTecnicoObs}` : '')
                          }
                          className={`inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded w-fit ${seal.badgeClass}`}
                        >
                          <Flame className="w-2.5 h-2.5" />
                          {seal.label} · {order.prioridadeTecnicoNome || 'Técnico'}
                        </span>
                      );
                    })()}
                    {order.prioridadeDiaData && (
                      <span
                        title={`Agendada para o técnico olhar em ${formatIsoDateBr(order.prioridadeDiaData)}`}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 font-mono tabular-nums w-fit"
                      >
                        <Calendar className="w-2.5 h-2.5 shrink-0" />
                        Agenda {formatIsoDateBr(order.prioridadeDiaData)}
                      </span>
                    )}
                    {!order.id.startsWith('stock-virtual-') && (() => {
                      const owner = getWorkshopActionOwner(order);
                      const corrected = isOrderCorrectedByTechnician(order);
                      const bench = getTechBenchInfo(order);
                      return (
                        <>
                          {bench.openedAt && (
                            <span
                              title={`Bancada iniciada por ${bench.openedBy || 'Técnico'} em ${bench.openedAt}`}
                              className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200 font-mono tabular-nums w-fit"
                            >
                              Abriu: {bench.openedAt}
                              {bench.openedBy ? ` · ${bench.openedBy}` : ''}
                            </span>
                          )}
                          {bench.finishedAt && (
                            <span
                              title={`Finalizada pelo técnico ${bench.finishedBy || ''} em ${bench.finishedAt}`}
                              className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono tabular-nums w-fit"
                            >
                              Finalizou: {bench.finishedAt}
                              {bench.finishedBy ? ` · ${bench.finishedBy}` : ''}
                            </span>
                          )}
                          {bench.sentLabel && !(bench.finishedAt && bench.sentLabel === 'Concluída pelo Técnico') && (
                            <span
                              title={`${bench.sentLabel} por ${bench.sentBy || 'Técnico'}${bench.sentAt ? ` em ${bench.sentAt}` : ''}${bench.sentSummary ? ` · ${bench.sentSummary}` : ''}`}
                              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded font-mono tabular-nums w-fit border ${
                                bench.isInitialPartOrder
                                  ? 'bg-sky-100 text-sky-900 border-sky-300'
                                  : 'bg-violet-100 text-violet-800 border-violet-300'
                              }`}
                            >
                              {bench.sentLabel}
                              {bench.sentAt ? `: ${bench.sentAt}` : ''}
                            </span>
                          )}
                          {corrected && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 w-fit">
                              Corrigida pelo técnico
                            </span>
                          )}
                          {(owner.side === 'ADM' || owner.side === 'TECNICO') && (
                            <span
                              title={`${owner.label}: ${owner.detail}`}
                              className={`text-[10px] font-semibold w-fit ${
                                owner.side === 'ADM' ? 'text-purple-700' : 'text-slate-500'
                              }`}
                            >
                              {owner.side === 'ADM' ? `Sua vez · ${owner.detail}` : `Técnico · ${owner.detail}`}
                            </span>
                          )}
                        </>
                      );
                    })()}
                    {order.avaliacaoAntiga && (
                      <span
                        title={order.avaliacaoAntigaPor ? `Marcada por ${order.avaliacaoAntigaPor}${order.avaliacaoAntigaEm ? ` em ${order.avaliacaoAntigaEm}` : ''}` : 'Avaliação antiga / outro técnico'}
                        className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-800 text-amber-50 w-fit"
                      >
                        {order.avaliacaoAntigaNota?.trim() || 'Antiga / Outro Téc.'}
                      </span>
                    )}
                    {order.dataPrevista && (
                      <span
                        className={`text-[10px] font-bold ${
                          dueOverdue > 0
                            ? 'text-rose-700 bg-rose-100 border border-rose-300 px-1.5 py-0.5 rounded w-fit'
                            : 'text-slate-500'
                        }`}
                      >
                        {dueOverdue > 0 ? `Atrasada ${dueOverdue}d (${order.dataPrevista})` : `Prev: ${order.dataPrevista}`}
                      </span>
                    )}
                  </div>
                </td>
              );
            }
            case 'cdd':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'cdd',
                    config.cdds,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/80 text-indigo-800 border border-indigo-200">
                      {order.cdd || '-'}
                    </span>
                  )}
                </td>
              );
            case 'osOrcamento':
              return (
                <td key={col.key} className="py-2 px-2 font-mono font-bold text-amber-800 whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    {!order.id.startsWith('stock-virtual-') && (
                      <input
                        type="checkbox"
                        disabled={!canEdit || !onToggleColdFlag}
                        checked={Boolean(order.encerradoColdOrcamento)}
                        onChange={() => onToggleColdFlag?.(order, 'encerradoColdOrcamento')}
                        onClick={(e) => e.stopPropagation()}
                        title={
                          order.encerradoColdOrcamentoEm
                            ? `Orçamento encerrado em ${order.encerradoColdOrcamentoEm}`
                            : 'Marcar OS de Orçamento como Encerrada'
                        }
                        className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                      />
                    )}
                    {renderInlineInput(
                      order,
                      'osOrcamento',
                      order.id.startsWith('stock-virtual-') ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-700 text-[11px] font-bold">
                          <Plus className="w-3 h-3 text-amber-700 dark:text-amber-300" />
                          <span>Cadastrar OS</span>
                        </span>
                      ) : (
                        <span className={order.encerradoColdOrcamento ? 'text-emerald-700' : ''}>
                          {order.osOrcamento || '-'}
                        </span>
                      ),
                      'w-28'
                    )}
                    {!order.id.startsWith('stock-virtual-') && order.encerradoColdOrcamento && (
                      <span className="text-[9px] font-sans font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Enc.
                      </span>
                    )}
                  </div>
                </td>
              );
            case 'osReprocesso':
              return (
                <td key={col.key} className="py-2 px-2 font-mono font-bold text-indigo-700 whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    {!order.id.startsWith('stock-virtual-') && (
                      <input
                        type="checkbox"
                        disabled={!canEdit || !onToggleColdFlag}
                        checked={Boolean(order.encerradoColdReprocesso)}
                        onChange={() => onToggleColdFlag?.(order, 'encerradoColdReprocesso')}
                        onClick={(e) => e.stopPropagation()}
                        title={
                          order.encerradoColdReprocessoEm
                            ? `Reprocesso encerrado em ${order.encerradoColdReprocessoEm}`
                            : 'Marcar OS de Reprocesso como Encerrada'
                        }
                        className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                      />
                    )}
                    {renderInlineInput(
                      order,
                      'osReprocesso',
                      <span className={order.encerradoColdReprocesso ? 'text-emerald-700' : ''}>
                        {order.osReprocesso || '-'}
                      </span>,
                      'w-24'
                    )}
                    {!order.id.startsWith('stock-virtual-') && order.encerradoColdReprocesso && (
                      <span className="text-[9px] font-sans font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Enc.
                      </span>
                    )}
                  </div>
                </td>
              );
            case 'rg': {
              const evalName = getOrderEvaluatorName(order);
              const doorInfo = order.checklistPdfData?.tipoPorta || '';
              const fabInfo = order.checklistPdfData?.fabricante || '';
              return (
                <td key={col.key} className="py-2 px-2 font-mono text-slate-700 whitespace-nowrap">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center space-x-1">
                      {renderInlineInput(order, 'rg', <span>{order.rg || '-'}</span>, 'w-28')}
                      {hasOrderBeenTouched(order) && (
                        <span
                          title={
                            evalName
                              ? `Avaliado por ${evalName}${order.avaliadoEm || order.lastTouchedAt ? ` em ${order.avaliadoEm || order.lastTouchedAt}` : ''}`
                              : 'Equipamento avaliado'
                          }
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-sans font-extrabold bg-indigo-100 text-indigo-800 border border-indigo-200"
                        >
                          <UserCheck className="w-2.5 h-2.5" />
                          <span>AVALIADO{evalName ? ` · ${evalName}` : ''}</span>
                        </span>
                      )}
                      {features.rgHistory && onOpenRgHistory && order.rg && (
                        <button
                          type="button"
                          onClick={() => onOpenRgHistory(order.rg, order.id)}
                          title={`Ver prontuário deste RG (${rgCount} registro(s))`}
                          className={`px-1 py-0.5 rounded text-[10px] font-sans font-extrabold inline-flex items-center space-x-0.5 transition ${
                            rgCount > 1
                              ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-500 hover:text-white'
                              : 'text-slate-400 hover:text-indigo-700 hover:bg-indigo-50'
                          }`}
                        >
                          <History className="w-3 h-3" />
                          {rgCount > 1 && <span>{rgCount}</span>}
                        </button>
                      )}
                    </div>
                    {(doorInfo || fabInfo) && (
                      <div className="text-[10px] font-sans text-slate-500 font-semibold">
                        {[doorInfo ? `Porta: ${doorInfo}` : '', fabInfo ? `Fab: ${fabInfo}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                </td>
              );
            }
            case 'marca':
              return (
                <td key={col.key} className="py-2 px-2 font-bold text-slate-900 max-w-[140px]">
                  {renderInlineSelect(
                    order,
                    'marca',
                    config.marcas,
                    <span className="block truncate" title={order.marca}>
                      {order.marca || '-'}
                    </span>
                  )}
                </td>
              );
            case 'modelo':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-700 max-w-[130px]">
                  {renderInlineInput(
                    order,
                    'modelo',
                    <span className="block truncate" title={order.modelo}>
                      {order.modelo || '-'}
                    </span>,
                    'w-24'
                  )}
                </td>
              );
            case 'parecerTecnico':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'parecerTecnico',
                    config.pareceres,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/80 text-slate-800 border border-slate-200">
                      {order.parecerTecnico || '-'}
                    </span>
                  )}
                </td>
              );
            case 'statusChecklist':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap text-[11px] font-semibold text-slate-700">
                  {renderInlineSelect(
                    order,
                    'statusChecklist',
                    config.statusChecklistList,
                    isChecklistDone(order) ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-extrabold">
                        <ClipboardCheck className="w-3 h-3" />
                        {order.statusChecklist || 'CHECKLIST FEITO'}
                      </span>
                    ) : (
                      <span>{order.statusChecklist || '-'}</span>
                    )
                  )}
                </td>
              );
            case 'statusOS':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'statusOS',
                    config.statusList,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/85 text-slate-800 border border-slate-300/70">
                      {order.statusOS || '-'}
                    </span>
                  )}
                </td>
              );
            case 'situacaoAtual':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  <div className="flex flex-col gap-1">
                    {order.id.startsWith('stock-virtual-') ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700">
                        Estoque s/ OS
                      </span>
                    ) : (
                      renderInlineSelect(
                        order,
                        'situacaoAtual',
                        Array.from(new Set([...CANONICAL_OFICINA_SITUATIONS, ...config.situacoes])),
                        <span
                          style={rowStyle.badgeStyle}
                          className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold"
                        >
                          {getOrderUnifiedStatus(order)}
                        </span>
                      )
                    )}
                    {isOrderAwaitingConference(order) && (() => {
                      const isOfficeConf = getOrderConferenceOrigin(order) === 'ESCRITORIO';
                      return (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span
                            className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${
                              isOfficeConf
                                ? 'bg-cyan-100 border-cyan-300 text-cyan-900'
                                : 'bg-purple-100 border-purple-300 text-purple-900'
                            }`}
                          >
                            {isOfficeConf ? 'PC' : 'Técnico'}
                            {order.aguardandoConferenciaPor ? ` · ${order.aguardandoConferenciaPor}` : ''}
                          </span>
                          {canEdit && onMarkConferido && (
                            <button
                              type="button"
                              onClick={() => onMarkConferido(order)}
                              className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-extrabold shadow-xs"
                              title="Marcar como Conferido e mover para a aba Conferidos"
                            >
                              Conferido
                            </button>
                          )}
                          {canConclude && (
                            <button
                              type="button"
                              onClick={() => onConclude(order)}
                              className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                            >
                              Concluir OS
                            </button>
                          )}
                          {canReturnToTech && onReturnToTech && (
                            <button
                              type="button"
                              onClick={() => onReturnToTech(order)}
                              className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-extrabold"
                            >
                              Devolver
                            </button>
                          )}
                        </div>
                      );
                    })()}
                    {isOrderChecked(order) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900">
                          Conferido{order.conferidoPor ? ` · ${order.conferidoPor}` : ''}
                        </span>
                        {canConclude && (
                          <button
                            type="button"
                            onClick={() => onConclude(order)}
                            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                          >
                            Concluir OS
                          </button>
                        )}
                        {canEdit && onSendToOfficeConference && (
                          <button
                            type="button"
                            onClick={() => onSendToOfficeConference(order)}
                            className="px-1.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-extrabold"
                            title="Voltar para fila de Conferência (cor ciano)"
                          >
                            p/ Conferência
                          </button>
                        )}
                        {canEdit && onUnmarkConferido && (
                          <button
                            type="button"
                            onClick={() => onUnmarkConferido(order)}
                            className="px-1.5 py-0.5 rounded bg-slate-600 hover:bg-slate-700 text-white text-[10px] font-extrabold"
                            title="Tirar de Conferidos e voltar para Em Aberto"
                          >
                            Voltar
                          </button>
                        )}
                      </div>
                    )}
                    {hasReopenRequest(order) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span
                          title={order.solicitacaoReaberturaMotivo || 'Técnico solicitou reabertura'}
                          className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 border border-amber-400 text-amber-950"
                        >
                          Reabertura solicitada
                          {order.solicitacaoReaberturaPor ? ` · ${order.solicitacaoReaberturaPor}` : ''}
                        </span>
                        {canReturnToTech && onReturnToTech && (
                          <button
                            type="button"
                            onClick={() => onReturnToTech(order)}
                            className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-extrabold"
                            title="Devolver p/ Ajuste (Técnico)"
                          >
                            Devolver p/ Ajuste
                          </button>
                        )}
                        {onDismissReopenRequest && (
                          <button
                            type="button"
                            onClick={() => onDismissReopenRequest(order)}
                            className="px-1.5 py-0.5 rounded border border-amber-400 bg-white text-amber-900 text-[10px] font-bold hover:bg-amber-100"
                          >
                            Dispensar
                          </button>
                        )}
                      </div>
                    )}
                    {order.devolvidoAoAdm && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span
                          title={order.devolvidoAoAdmMotivo || 'Técnico devolveu esta OS ao ADM'}
                          className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-100 border border-rose-400 text-rose-950"
                        >
                          Devolvida ao ADM{order.devolvidoAoAdmPor ? ` · ${order.devolvidoAoAdmPor}` : ''}
                        </span>
                        {canManageWorkflow && onResolveReturnToAdm && (
                          <button
                            type="button"
                            onClick={() => onResolveReturnToAdm(order)}
                            className="px-1.5 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[10px] font-extrabold"
                            title="Responder ao técnico e liberar devolução"
                          >
                            Responder
                          </button>
                        )}
                      </div>
                    )}
                    {order.solicitacaoAbertura && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span
                          title={order.solicitacaoAberturaMotivo || 'Técnico pediu liberação da OS'}
                          className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-100 border border-indigo-400 text-indigo-950"
                        >
                          Pediu liberação{order.solicitacaoAberturaPor ? ` · ${order.solicitacaoAberturaPor}` : ''}
                        </span>
                        {canManageWorkflow && onRespondOpenRequest && (
                          <>
                            <button
                              type="button"
                              onClick={() => onRespondOpenRequest(order, true)}
                              className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                            >
                              Liberar OS
                            </button>
                            <button
                              type="button"
                              onClick={() => onRespondOpenRequest(order, false)}
                              className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-700 text-[10px] font-bold hover:bg-slate-100"
                            >
                              Recusar
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    {isOrderWaitingTrocaPecaApproval(order) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 border border-amber-400 text-amber-950">
                          Troca de Peça (Ag. ADM)
                        </span>
                        {canManageWorkflow && onApprovePartSwap && (
                          <button
                            type="button"
                            onClick={() => onApprovePartSwap(order)}
                            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                          >
                            Aprovar Troca
                          </button>
                        )}
                        {canManageWorkflow && onRefusePartSwap && (
                          <button
                            type="button"
                            onClick={() => onRefusePartSwap(order)}
                            className="px-1.5 py-0.5 rounded border border-rose-300 bg-white text-rose-700 text-[10px] font-bold hover:bg-rose-50"
                          >
                            Recusar
                          </button>
                        )}
                      </div>
                    )}
                    {isOrderBlocked(order) && (
                      <div className="flex flex-col gap-0.5 pt-0.5 max-w-[260px]">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-700 text-white">
                            <Lock className="w-2.5 h-2.5" />
                            BLOQUEADA
                          </span>
                          {canEdit && onUnblockOrders && (
                            <button
                              type="button"
                              onClick={() => onUnblockOrders([order])}
                              className="px-1.5 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-extrabold inline-flex items-center gap-0.5"
                              title="Desbloquear esta OS"
                            >
                              <Unlock className="w-2.5 h-2.5" />
                              <span>Desbloquear</span>
                            </button>
                          )}
                        </div>
                        {order.bloqueadoMotivo && (
                          <span
                            title={order.bloqueadoMotivo}
                            className="text-[10px] font-semibold text-rose-900 bg-rose-100 border border-rose-300 px-1.5 py-0.5 rounded whitespace-normal break-words"
                          >
                            Motivo: {order.bloqueadoMotivo}
                          </span>
                        )}
                      </div>
                    )}
                    {!isOrderAwaitingConference(order) &&
                      !isOrderChecked(order) &&
                      !isOrderBlocked(order) &&
                      !order.id.startsWith('stock-virtual-') &&
                      canEdit &&
                      onSendToOfficeConference && (
                        <button
                          type="button"
                          onClick={() => onSendToOfficeConference(order)}
                          className="w-fit px-1.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-bold transition"
                          title="Enviar esta OS para Conferência pelo PC (cor ciano, distinta do técnico)"
                        >
                          + Conferência (PC)
                        </button>
                      )}
                    {isOrderPaused(order) && order.motivoParada && (
                      <button
                        type="button"
                        onClick={() => {
                          if (order.motivoParada === 'PECA' && onOpenPartsTab) onOpenPartsTab();
                          else onEdit(order);
                        }}
                        title="Clique para ver Peças ou editar motivo de parada"
                        className="text-left text-[10px] font-bold text-orange-800 bg-orange-100 border border-orange-300 px-1.5 py-0.5 rounded w-fit hover:bg-orange-200"
                      >
                        Parada: {order.motivoParada === 'PECA' && order.motivoParadaPecaNome ? order.motivoParadaPecaNome : order.motivoParada}
                      </button>
                    )}
                  </div>
                </td>
              );
            case 'tecnicoResponsavel':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap text-[11px] font-bold text-indigo-800">
                  {renderInlineSelect(
                    order,
                    'tecnicoResponsavel',
                    config.technicians || DEFAULT_TECHNICIANS,
                    <span>{order.tecnicoResponsavel || '-'}</span>
                  )}
                </td>
              );
            case 'resumoPecas':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-600 max-w-[180px]">
                  {renderInlineInput(
                    order,
                    'resumoPecas',
                    <span className="block truncate" title={order.resumoPecas}>
                      {order.resumoPecas || '-'}
                    </span>,
                    'w-40'
                  )}
                </td>
              );
            case 'observacoes':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-600 max-w-[180px]">
                  {renderInlineInput(
                    order,
                    'observacoes',
                    <span className="block truncate" title={order.observacoes}>
                      {order.observacoes || '-'}
                    </span>,
                    'w-40'
                  )}
                </td>
              );
            case 'temperaturaFinal':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-700 font-mono whitespace-nowrap">
                  {renderInlineInput(
                    order,
                    'temperaturaFinal',
                    <span>{order.temperaturaFinal || '-'}</span>,
                    'w-16'
                  )}
                </td>
              );
            default:
              return <td key={col.key} className="py-2 px-2">-</td>;
          }
        };

        const renderCompactRow = (
          order: ServiceOrder,
          idx: number,
          rowStyle: ReturnType<typeof getRowSituationStyle>,
          isChecked: boolean,
          attCount: number,
          openDays: number | null,
          rgCount: number
        ) => {
          const evalName = getOrderEvaluatorName(order);
          const doorInfo = order.checklistPdfData?.tipoPorta || '';
          const fabInfo = order.checklistPdfData?.fabricante || '';
          const isVirtual = order.id.startsWith('stock-virtual-');
          const openMenuUp = idx >= Math.max(1, currentOrders.length - 2);
          const blockedRow = isOrderBlocked(order);

          return (
            <tr
              key={order.id}
              draggable={Boolean(canEdit && !isVirtual && editingCell?.id !== order.id)}
              onDragStart={(e) => handleRowDragStart(e, order)}
              onDragEnd={handleRowDragEnd}
              style={
                blockedRow
                  ? {
                      ...rowStyle.rowStyle,
                      backgroundColor: '#fee2e2',
                      borderLeft: '4px solid #dc2626',
                    }
                  : rowStyle.rowStyle
              }
              className={`transition ${
                blockedRow ? 'text-red-950' : ''
              } ${isChecked ? 'ring-2 ring-inset ring-amber-400' : ''}`}
            >
              {/* 1. Checkbox + Alça de Arrastar */}
              <td
                onClick={e => {
                  if (e.target === e.currentTarget) toggleSelectRow(order.id);
                }}
                className="py-2 px-1.5 text-center cursor-pointer align-top"
              >
                <div className="flex flex-col items-center gap-1 mt-0.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelectRow(order.id)}
                    aria-label={`Selecionar OS ${order.osOrcamento || order.rg}`}
                    className="accent-amber-500 w-4 h-4 cursor-pointer"
                  />
                  {canEdit && !isVirtual && (
                    <span
                      title={
                        isChecked && selectedIds.length > 1
                          ? `Arraste para mover as ${selectedIds.length} OS selecionadas para outra aba`
                          : 'Arraste esta linha até qualquer aba acima para mover a OS'
                      }
                      className="text-slate-400 hover:text-blue-600 cursor-grab active:cursor-grabbing"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </td>

              {/* 2. CDD / Data / Prazo */}
              <td className="py-2 px-1.5 align-top">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1">
                    {order.prioridade && order.prioridade !== 'NORMAL' && (
                      <span
                        className={`text-[9px] font-black px-1 py-0.5 rounded leading-none ${
                          order.prioridade === 'URGENTE'
                            ? 'bg-rose-600 text-white'
                            : order.prioridade === 'ALTA'
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {order.prioridade === 'URGENTE' ? 'URG' : order.prioridade}
                      </span>
                    )}
                    {renderInlineSelect(
                      order,
                      'cdd',
                      config.cdds,
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/85 text-indigo-800 border border-indigo-200 leading-tight">
                        {order.cdd || '-'}
                      </span>
                    )}
                    {openDays !== null && (
                      <span
                        title={`${openDays} dia(s) em aberto`}
                        className={`text-[10px] font-black px-1 py-0.5 rounded leading-none ${
                          openDays >= slaCrit
                            ? 'bg-rose-600 text-white'
                            : openDays >= slaWarn
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {openDays}d
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-600">
                    {renderInlineInput(order, 'dataAvaliacao', <span>{order.dataAvaliacao || '-'}</span>, 'w-20')}
                  </div>
                  {isTechPriorityOrder(order) && (() => {
                    const seal = getTechPrioritySealMeta(order);
                    return (
                      <span
                        title={
                          `${seal.label} p/ ${order.prioridadeTecnicoNome || 'Técnico'}` +
                          (order.prioridadeTecnicoObs ? ` — Obs: ${order.prioridadeTecnicoObs}` : '')
                        }
                        className={`inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded w-fit leading-tight ${seal.badgeClass}`}
                      >
                        <Flame className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate max-w-[145px]">
                          {seal.label} · {order.prioridadeTecnicoNome || 'Técnico'}
                        </span>
                      </span>
                    );
                  })()}
                  {order.prioridadeDiaData && (
                    <span
                      title={`Agendada para o técnico em ${formatIsoDateBr(order.prioridadeDiaData)}`}
                      className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700 font-mono tabular-nums w-fit leading-tight"
                    >
                      <Calendar className="w-2.5 h-2.5 shrink-0" />
                      Agenda {formatIsoDateBr(order.prioridadeDiaData)}
                    </span>
                  )}
                  {!order.id.startsWith('stock-virtual-') && (() => {
                    const owner = getWorkshopActionOwner(order);
                    const corrected = isOrderCorrectedByTechnician(order);
                    const bench = getTechBenchInfo(order);
                    return (
                      <>
                        {bench.openedAt && (
                          <span
                            title={`Bancada iniciada por ${bench.openedBy || 'Técnico'} em ${bench.openedAt}`}
                            className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200 font-mono tabular-nums w-fit leading-tight"
                          >
                            Abriu: {bench.openedAt}
                          </span>
                        )}
                        {bench.finishedAt && (
                          <span
                            title={`Finalizada pelo técnico ${bench.finishedBy || ''} em ${bench.finishedAt}`}
                            className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono tabular-nums w-fit leading-tight"
                          >
                            Finalizou: {bench.finishedAt}
                          </span>
                        )}
                        {bench.sentLabel && !(bench.finishedAt && bench.sentLabel === 'Concluída pelo Técnico') && (
                          <span
                            title={`${bench.sentLabel} por ${bench.sentBy || 'Técnico'}${bench.sentAt ? ` em ${bench.sentAt}` : ''}${bench.sentSummary ? ` · ${bench.sentSummary}` : ''}`}
                            className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded font-mono tabular-nums w-fit leading-tight border ${
                              bench.isInitialPartOrder
                                ? 'bg-sky-100 text-sky-900 border-sky-300'
                                : 'bg-violet-100 text-violet-800 border-violet-300'
                            }`}
                          >
                            {bench.sentLabel}
                            {bench.sentAt ? `: ${bench.sentAt}` : ''}
                          </span>
                        )}
                        {corrected && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 w-fit leading-tight">
                            Corrigida pelo técnico
                          </span>
                        )}
                        {(owner.side === 'ADM' || owner.side === 'TECNICO') && (
                          <span
                            title={`${owner.label}: ${owner.detail}`}
                            className={`text-[10px] font-semibold w-fit leading-tight ${
                              owner.side === 'ADM' ? 'text-purple-700' : 'text-slate-500'
                            }`}
                          >
                            {owner.side === 'ADM' ? `Sua vez · ${owner.detail}` : `Técnico · ${owner.detail}`}
                          </span>
                        )}
                      </>
                    );
                  })()}
                  {order.avaliacaoAntiga && (
                    <span
                      title={order.avaliacaoAntigaPor ? `Marcada por ${order.avaliacaoAntigaPor}${order.avaliacaoAntigaEm ? ` em ${order.avaliacaoAntigaEm}` : ''}` : 'Avaliação antiga / outro técnico'}
                      className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-800 text-amber-50 w-fit leading-tight"
                    >
                      {order.avaliacaoAntigaNota?.trim() || 'Antiga / Outro Téc.'}
                    </span>
                  )}
                  {order.dataPrevista && (() => {
                    const dueOverdue = getOrderOverdueDays(order);
                    return (
                      <span
                        className={`text-[10px] font-bold leading-tight ${
                          dueOverdue > 0
                            ? 'text-rose-700 bg-rose-100 border border-rose-300 px-1 py-0.5 rounded w-fit'
                            : 'text-slate-500'
                        }`}
                      >
                        {dueOverdue > 0 ? `Atrasada ${dueOverdue}d` : `Prev: ${order.dataPrevista}`}
                      </span>
                    );
                  })()}
                </div>
              </td>

              {/* 3. OS (Orç. / Reproc.) */}
              <td className="py-2 px-1.5 align-top font-mono">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1 flex-wrap">
                    {!isVirtual && (
                      <input
                        type="checkbox"
                        disabled={!canEdit || !onToggleColdFlag}
                        checked={Boolean(order.encerradoColdOrcamento)}
                        onChange={() => onToggleColdFlag?.(order, 'encerradoColdOrcamento')}
                        onClick={(e) => e.stopPropagation()}
                        title={
                          order.encerradoColdOrcamentoEm
                            ? `Orçamento encerrado em ${order.encerradoColdOrcamentoEm}`
                            : 'Marcar OS de Orçamento como Encerrada'
                        }
                        className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                      />
                    )}
                    {renderInlineInput(
                      order,
                      'osOrcamento',
                      isVirtual ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-sans font-bold">
                          <Plus className="w-2.5 h-2.5 text-amber-700" />
                          <span>Cadastrar OS</span>
                        </span>
                      ) : (
                        <span className={`font-bold ${order.encerradoColdOrcamento ? 'text-emerald-700' : 'text-amber-800'}`}>
                          {order.osOrcamento || '-'}
                        </span>
                      ),
                      'w-20'
                    )}
                    {!isVirtual && order.encerradoColdOrcamento && (
                      <span className="text-[9px] font-sans font-extrabold px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Enc.
                      </span>
                    )}
                  </div>

                  {!isVirtual && (
                    <div className="flex items-center gap-1 flex-wrap text-[11px]">
                      <input
                        type="checkbox"
                        disabled={!canEdit || !onToggleColdFlag}
                        checked={Boolean(order.encerradoColdReprocesso)}
                        onChange={() => onToggleColdFlag?.(order, 'encerradoColdReprocesso')}
                        onClick={(e) => e.stopPropagation()}
                        title={
                          order.encerradoColdReprocessoEm
                            ? `Reprocesso encerrado em ${order.encerradoColdReprocessoEm}`
                            : 'Marcar OS de Reprocesso como Encerrada'
                        }
                        className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                      />
                      <span className="font-sans text-[10px] font-semibold text-slate-400">Rep:</span>
                      {renderInlineInput(
                        order,
                        'osReprocesso',
                        <span className={`font-bold ${order.encerradoColdReprocesso ? 'text-emerald-700' : 'text-indigo-700'}`}>
                          {order.osReprocesso || '-'}
                        </span>,
                        'w-20'
                      )}
                      {order.encerradoColdReprocesso && (
                        <span className="text-[9px] font-sans font-extrabold px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                          Enc.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </td>

              {/* 4. RG / Equipamento */}
              <td className="py-2 px-1.5 align-top">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center gap-1 flex-wrap font-mono text-slate-800">
                    {renderInlineInput(
                      order,
                      'rg',
                      <span className="font-bold break-all">{order.rg || '-'}</span>,
                      'w-24'
                    )}
                    {features.rgHistory && onOpenRgHistory && order.rg && (
                      <button
                        type="button"
                        onClick={() => onOpenRgHistory(order.rg, order.id)}
                        title={`Ver prontuário deste RG (${rgCount} registro(s))`}
                        className={`px-1 py-0.5 rounded text-[10px] font-sans font-extrabold inline-flex items-center space-x-0.5 transition ${
                          rgCount > 1
                            ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-500 hover:text-white'
                            : 'text-slate-400 hover:text-indigo-700 hover:bg-indigo-50'
                        }`}
                      >
                        <History className="w-3 h-3" />
                        {rgCount > 1 && <span>{rgCount}</span>}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-600">
                    {renderInlineInput(
                      order,
                      'modelo',
                      <span className="font-semibold text-slate-700 break-words">{order.modelo || '-'}</span>,
                      'w-24'
                    )}
                    {order.marca && (
                      <span className="text-[10px] font-bold text-slate-500">· {order.marca}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {hasOrderBeenTouched(order) && (
                      <span
                        title={
                          evalName
                            ? `Avaliado por ${evalName}${order.avaliadoEm || order.lastTouchedAt ? ` em ${order.avaliadoEm || order.lastTouchedAt}` : ''}`
                            : 'Equipamento avaliado'
                        }
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-indigo-100 text-indigo-800 border border-indigo-200"
                      >
                        <UserCheck className="w-2.5 h-2.5 shrink-0" />
                        <span>AVALIADO{evalName ? ` · ${evalName}` : ''}</span>
                      </span>
                    )}
                    {isChecklistDone(order) && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
                        <ClipboardCheck className="w-2.5 h-2.5 shrink-0" />
                        <span>CHK</span>
                      </span>
                    )}
                    {(doorInfo || fabInfo) && (
                      <span className="text-[10px] text-slate-500 font-semibold">
                        {[doorInfo ? `Porta: ${doorInfo}` : '', fabInfo ? `Fab: ${fabInfo}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                </div>
              </td>

              {/* 5. Parecer / Técnico */}
              <td className="py-2 px-1.5 align-top">
                <div className="flex flex-col gap-1">
                  {renderInlineSelect(
                    order,
                    'parecerTecnico',
                    config.pareceres,
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold bg-white/80 text-slate-800 border border-slate-200 whitespace-normal leading-tight text-left">
                      {order.parecerTecnico || '-'}
                    </span>
                  )}
                  {features.technicianAndTimeline && (
                    <div className="text-[10px] font-bold text-indigo-800">
                      {renderInlineSelect(
                        order,
                        'tecnicoResponsavel',
                        config.technicians || DEFAULT_TECHNICIANS,
                        <span className="inline-flex items-center gap-1 whitespace-normal leading-tight">
                          <span className="text-slate-400 font-semibold">Téc:</span>
                          <span>{order.tecnicoResponsavel || '-'}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </td>

              {/* 6. Situação */}
              <td className="py-2 px-1.5 align-top">
                <div className="flex flex-col gap-1">
                  {isVirtual ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 whitespace-normal leading-tight">
                      Estoque s/ OS
                    </span>
                  ) : (
                    renderInlineSelect(
                      order,
                      'situacaoAtual',
                      Array.from(new Set([...CANONICAL_OFICINA_SITUATIONS, ...config.situacoes])),
                      <span
                        style={rowStyle.badgeStyle}
                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-normal leading-tight text-left"
                      >
                        {getOrderUnifiedStatus(order)}
                      </span>
                    )
                  )}
                  {isOrderAwaitingConference(order) && (() => {
                    const isOfficeConf = getOrderConferenceOrigin(order) === 'ESCRITORIO';
                    return (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span
                          className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${
                            isOfficeConf
                              ? 'bg-cyan-100 border-cyan-300 text-cyan-900'
                              : 'bg-purple-100 border-purple-300 text-purple-900'
                          }`}
                        >
                          {isOfficeConf ? 'PC' : 'Técnico'}
                          {order.aguardandoConferenciaPor ? ` · ${order.aguardandoConferenciaPor}` : ''}
                        </span>
                        {canEdit && onMarkConferido && (
                          <button
                            type="button"
                            onClick={() => onMarkConferido(order)}
                            className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-extrabold shadow-xs"
                            title="Marcar como Conferido e mover para a aba Conferidos"
                          >
                            Conferido
                          </button>
                        )}
                        {canConclude && (
                          <button
                            type="button"
                            onClick={() => onConclude(order)}
                            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                          >
                            Concluir OS
                          </button>
                        )}
                        {canReturnToTech && onReturnToTech && (
                          <button
                            type="button"
                            onClick={() => onReturnToTech(order)}
                            className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-extrabold"
                          >
                            Devolver
                          </button>
                        )}
                      </div>
                    );
                  })()}
                  {isOrderChecked(order) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900">
                        Conferido{order.conferidoPor ? ` · ${order.conferidoPor}` : ''}
                      </span>
                      {canConclude && (
                        <button
                          type="button"
                          onClick={() => onConclude(order)}
                          className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                        >
                          Concluir OS
                        </button>
                      )}
                      {canEdit && onSendToOfficeConference && (
                        <button
                          type="button"
                          onClick={() => onSendToOfficeConference(order)}
                          className="px-1.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-extrabold"
                          title="Voltar para fila de Conferência (cor ciano)"
                        >
                          p/ Conferência
                        </button>
                      )}
                      {canEdit && onUnmarkConferido && (
                        <button
                          type="button"
                          onClick={() => onUnmarkConferido(order)}
                          className="px-1.5 py-0.5 rounded bg-slate-600 hover:bg-slate-700 text-white text-[10px] font-extrabold"
                          title="Tirar de Conferidos e voltar para Em Aberto"
                        >
                          Voltar
                        </button>
                      )}
                    </div>
                  )}
                  {hasReopenRequest(order) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span
                        title={order.solicitacaoReaberturaMotivo || 'Técnico solicitou reabertura'}
                        className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 border border-amber-400 text-amber-950"
                      >
                        Reabertura solicitada
                        {order.solicitacaoReaberturaPor ? ` · ${order.solicitacaoReaberturaPor}` : ''}
                      </span>
                      {canReturnToTech && onReturnToTech && (
                        <button
                          type="button"
                          onClick={() => onReturnToTech(order)}
                          className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-extrabold"
                          title="Devolver p/ Ajuste (Técnico)"
                        >
                          Devolver p/ Ajuste
                        </button>
                      )}
                      {onDismissReopenRequest && (
                        <button
                          type="button"
                          onClick={() => onDismissReopenRequest(order)}
                          className="px-1.5 py-0.5 rounded border border-amber-400 bg-white text-amber-900 text-[10px] font-bold hover:bg-amber-100"
                        >
                          Dispensar
                        </button>
                      )}
                    </div>
                  )}
                  {order.devolvidoAoAdm && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span
                        title={order.devolvidoAoAdmMotivo || 'Técnico devolveu esta OS ao ADM'}
                        className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-100 border border-rose-400 text-rose-950"
                      >
                        Devolvida ao ADM{order.devolvidoAoAdmPor ? ` · ${order.devolvidoAoAdmPor}` : ''}
                      </span>
                      {canManageWorkflow && onResolveReturnToAdm && (
                        <button
                          type="button"
                          onClick={() => onResolveReturnToAdm(order)}
                          className="px-1.5 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white text-[10px] font-extrabold"
                        >
                          Responder
                        </button>
                      )}
                    </div>
                  )}
                  {order.solicitacaoAbertura && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span
                        title={order.solicitacaoAberturaMotivo || 'Técnico pediu liberação da OS'}
                        className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-100 border border-indigo-400 text-indigo-950"
                      >
                        Pediu liberação{order.solicitacaoAberturaPor ? ` · ${order.solicitacaoAberturaPor}` : ''}
                      </span>
                      {canManageWorkflow && onRespondOpenRequest && (
                        <>
                          <button
                            type="button"
                            onClick={() => onRespondOpenRequest(order, true)}
                            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                          >
                            Liberar OS
                          </button>
                          <button
                            type="button"
                            onClick={() => onRespondOpenRequest(order, false)}
                            className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-700 text-[10px] font-bold hover:bg-slate-100"
                          >
                            Recusar
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {isOrderWaitingTrocaPecaApproval(order) && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 border border-amber-400 text-amber-950">
                        Troca de Peça (Ag. ADM)
                      </span>
                      {canManageWorkflow && onApprovePartSwap && (
                        <button
                          type="button"
                          onClick={() => onApprovePartSwap(order)}
                          className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                        >
                          Aprovar Troca
                        </button>
                      )}
                      {canManageWorkflow && onRefusePartSwap && (
                        <button
                          type="button"
                          onClick={() => onRefusePartSwap(order)}
                          className="px-1.5 py-0.5 rounded border border-rose-300 bg-white text-rose-700 text-[10px] font-bold hover:bg-rose-50"
                        >
                          Recusar
                        </button>
                      )}
                    </div>
                  )}
                  {isOrderBlocked(order) && (
                    <div className="flex flex-col gap-0.5 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-700 text-white">
                          <Lock className="w-2.5 h-2.5" />
                          BLOQUEADA
                        </span>
                        {canEdit && onUnblockOrders && (
                          <button
                            type="button"
                            onClick={() => onUnblockOrders([order])}
                            className="px-1.5 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-extrabold inline-flex items-center gap-0.5"
                            title="Desbloquear esta OS"
                          >
                            <Unlock className="w-2.5 h-2.5" />
                            <span>Desbloquear</span>
                          </button>
                        )}
                      </div>
                      {order.bloqueadoMotivo && (
                        <span
                          title={order.bloqueadoMotivo}
                          className="text-[10px] font-semibold text-rose-900 bg-rose-100 border border-rose-300 px-1.5 py-0.5 rounded whitespace-normal break-words leading-snug"
                        >
                          Motivo: {order.bloqueadoMotivo}
                        </span>
                      )}
                    </div>
                  )}
                  {!isOrderAwaitingConference(order) &&
                    !isOrderChecked(order) &&
                    !isOrderBlocked(order) &&
                    !isVirtual &&
                    canEdit &&
                    onSendToOfficeConference && (
                      <button
                        type="button"
                        onClick={() => onSendToOfficeConference(order)}
                        className="w-fit px-1.5 py-0.5 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-[10px] font-bold transition"
                        title="Enviar esta OS para Conferência pelo PC (cor ciano, distinta do técnico)"
                      >
                        + Conferência (PC)
                      </button>
                    )}
                  {isOrderPaused(order) && order.motivoParada && (
                    <button
                      type="button"
                      onClick={() => {
                        if (order.motivoParada === 'PECA' && onOpenPartsTab) onOpenPartsTab();
                        else onEdit(order);
                      }}
                      className="text-left text-[10px] font-bold text-orange-800 bg-orange-100 border border-orange-300 px-1.5 py-0.5 rounded w-fit hover:bg-orange-200"
                    >
                      Parada: {order.motivoParada === 'PECA' && order.motivoParadaPecaNome ? order.motivoParadaPecaNome : order.motivoParada}
                    </button>
                  )}
                </div>
              </td>

              {/* 7. MTF / Concluir */}
              <td className="py-2 px-1.5 text-center align-top">
                {isVirtual ? (
                  <span className="text-[10px] text-slate-400">—</span>
                ) : (
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      disabled={!canEdit || !onToggleMetalfrioFlag}
                      onClick={() => onToggleMetalfrioFlag?.(order)}
                      title={
                        order.enviadoMetalfrio
                          ? `Enviado para Metalfrio${order.enviadoMetalfrioEm ? ` em ${order.enviadoMetalfrioEm}` : ''}`
                          : 'Marcar como Enviado para Metalfrio'
                      }
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold border transition whitespace-nowrap ${
                        order.enviadoMetalfrio
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200'
                          : 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200'
                      }`}
                    >
                      <Send className="w-2.5 h-2.5" />
                      <span>{order.enviadoMetalfrio ? 'MTF OK' : 'Pend. MTF'}</span>
                    </button>
                    {onToggleConcludeManual && (
                      <label
                        className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-bold text-emerald-800 whitespace-nowrap"
                        title="Marque esta caixinha apenas quando quiser mover esta OS para Concluídas"
                      >
                        <input
                          type="checkbox"
                          disabled={!canConclude}
                          checked={isOrderCompleted(order)}
                          onChange={() => onToggleConcludeManual(order)}
                          className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer"
                        />
                        <span>Concluído</span>
                      </label>
                    )}
                  </div>
                )}
              </td>

              {/* 8. Ações */}
              <td className="py-2 px-1.5 text-right align-top">
                <div className="relative inline-flex items-center justify-end gap-1">
                  {onOpenChecklistPdf && !isVirtual && (
                    <button
                      type="button"
                      onClick={() => onOpenChecklistPdf(order)}
                      className="px-1.5 py-1 bg-amber-50 border border-amber-300 hover:bg-amber-500 hover:text-white text-amber-800 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 transition"
                      title="Gerar / Preencher Checklist Ambev (PDF)"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">PDF</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => (canEdit ? onEdit(order) : onViewSummary(order))}
                    className={`px-1.5 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-0.5 transition ${
                      attCount > 0
                        ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-600 hover:text-white border border-indigo-200'
                        : 'bg-white/90 text-slate-700 border border-slate-200 hover:bg-slate-800 hover:text-white'
                    }`}
                    title={canEdit ? 'Abrir OS, Peças e Anexos' : 'Ver detalhes da OS'}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Abrir</span>
                    {attCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 px-1 rounded bg-white/80 text-indigo-900 text-[9px]">
                        <Paperclip className="w-2.5 h-2.5" />
                        {attCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenActionMenuId((prev) => (prev === order.id ? null : order.id));
                    }}
                    className="p-1 bg-white/90 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition"
                    title="Mais ações (Resumo, Etiqueta, Prontuário, Excluir)"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>

                  {openActionMenuId === order.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute right-0 ${
                        openMenuUp ? 'bottom-full mb-1' : 'top-full mt-1'
                      } w-48 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1.5 z-40 text-left text-xs font-semibold text-slate-700 dark:text-slate-200`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenActionMenuId(null);
                          onViewSummary(order);
                        }}
                        className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        <Eye className="w-3.5 h-3.5 text-sky-600" />
                        <span>Ver Resumo / Peças</span>
                      </button>

                      {features.refrigerationChecklistAndQr && onOpenQrLabel && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenActionMenuId(null);
                            onOpenQrLabel(order);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                        >
                          <QrCode className="w-3.5 h-3.5 text-slate-600" />
                          <span>Etiqueta QR Code</span>
                        </button>
                      )}

                      {features.rgHistory && onOpenRgHistory && order.rg && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenActionMenuId(null);
                            onOpenRgHistory(order.rg, order.id);
                          }}
                          className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                        >
                          <History className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Prontuário do RG</span>
                        </button>
                      )}

                      {canEdit && !isVirtual && onMoveOrdersToTab && moveTabTargets.length > 0 && (
                        <>
                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                          <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1">
                            <FolderInput className="w-3 h-3" />
                            <span>Mover para aba</span>
                          </div>
                          <div className="max-h-40 overflow-y-auto">
                            {moveTabTargets.map((target) => (
                              <button
                                key={target.id}
                                type="button"
                                onClick={() => {
                                  setOpenActionMenuId(null);
                                  onMoveOrdersToTab([order.id], target.id);
                                }}
                                className="w-full px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                              >
                                <span className={`w-2 h-2 rounded-full shrink-0 ${target.dotClass}`} />
                                <span className="truncate">{target.label}</span>
                              </button>
                            ))}
                          </div>
                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                        </>
                      )}

                      {canEdit && !isVirtual && (
                        isOrderBlocked(order) ? (
                          onUnblockOrders && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenActionMenuId(null);
                                onUnblockOrders([order]);
                              }}
                              className="w-full px-3 py-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 flex items-center gap-2 text-emerald-700 dark:text-emerald-400"
                            >
                              <Unlock className="w-3.5 h-3.5" />
                              <span>Desbloquear OS</span>
                            </button>
                          )
                        ) : (
                          onBlockOrders && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenActionMenuId(null);
                                onBlockOrders([order]);
                              }}
                              className="w-full px-3 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 text-rose-700 dark:text-rose-400"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Bloquear OS</span>
                            </button>
                          )
                        )
                      )}

                      {canDelete && !isVirtual && (
                        <>
                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                          <button
                            type="button"
                            onClick={() => {
                              setOpenActionMenuId(null);
                              onDelete(order.id);
                            }}
                            className="w-full px-3 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 text-rose-600 dark:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Excluir OS</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </td>
            </tr>
          );
        };

        return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse" style={{ zoom: tableZoom / 100 } as React.CSSProperties}>
            <thead>
              {compactView ? (
                <>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-semibold">
                    <th className="py-2.5 px-1.5 w-8 text-center rounded-tl-xl">
                      <input
                        type="checkbox"
                        checked={allCurrentPageSelected}
                        onChange={toggleSelectPage}
                        title="Selecionar todos desta página"
                        className="accent-blue-600 w-4 h-4 cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-1.5 select-none">
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleSort('dataAvaliacao')}
                          className="inline-flex items-center space-x-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>CDD / Data</span>
                          <SortIcon field="dataAvaliacao" />
                        </button>
                        {renderColFilterTrigger('compactDataCdd', 'CDD / Data')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 select-none bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300">
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleSort('osOrcamento')}
                          className="inline-flex items-center space-x-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>OS Orç. / Reproc.</span>
                          <SortIcon field="osOrcamento" />
                        </button>
                        {renderColFilterTrigger('compactOs', 'OS Orç. / Reproc.')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 select-none">
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleSort('rg')}
                          className="inline-flex items-center space-x-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>RG / Equip.</span>
                          <SortIcon field="rg" />
                        </button>
                        {renderColFilterTrigger('compactRgEquip', 'RG / Equip.')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 select-none">
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleSort('parecerTecnico')}
                          className="inline-flex items-center space-x-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>Parecer / Téc.</span>
                          <SortIcon field="parecerTecnico" />
                        </button>
                        {renderColFilterTrigger('compactParecerTec', 'Parecer / Téc.')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 select-none">
                      <div className="flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => handleSort('situacaoAtual')}
                          className="inline-flex items-center space-x-1 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>Situação</span>
                          <SortIcon field="situacaoAtual" />
                        </button>
                        {renderColFilterTrigger('situacaoAtual', 'Situação')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 text-center bg-sky-50/70 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200">
                      <div className="inline-flex items-center space-x-1">
                        <span>MTF / Conc.</span>
                        {renderColFilterTrigger('mtf', 'MTF / Conc.')}
                      </div>
                    </th>
                    <th className="py-2.5 px-1.5 text-right rounded-tr-xl">Ações</th>
                  </tr>

                  {showExtraFilters && (
                    <tr className="bg-slate-100/80 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs">
                      <th className="p-1"></th>
                      <th className="p-1 space-y-1">
                        <select
                          value={filterCDD}
                          onChange={e => { setFilterCDD(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[96px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-[11px]"
                        >
                          <option value="">CDD</option>
                          {uniqueValues.cdds.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <input
                          type="text"
                          placeholder="Data..."
                          value={filterData}
                          onChange={e => { setFilterData(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[96px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px]"
                        />
                      </th>
                      <th className="p-1 space-y-1">
                        <input
                          type="text"
                          placeholder="Orç..."
                          value={filterOS}
                          onChange={e => { setFilterOS(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[100px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px]"
                        />
                        <input
                          type="text"
                          placeholder="Reproc..."
                          value={filterReprocesso}
                          onChange={e => { setFilterReprocesso(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[100px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px]"
                        />
                      </th>
                      <th className="p-1 space-y-1">
                        <input
                          type="text"
                          placeholder="RG..."
                          value={filterRG}
                          onChange={e => { setFilterRG(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[120px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px]"
                        />
                        <input
                          type="text"
                          placeholder="Modelo..."
                          value={filterModelo}
                          onChange={e => { setFilterModelo(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[120px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-0.5 text-[11px]"
                        />
                      </th>
                      <th className="p-1 space-y-1">
                        <select
                          value={filterParecer}
                          onChange={e => { setFilterParecer(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[120px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-[11px]"
                        >
                          <option value="">Parecer</option>
                          {uniqueValues.pareceres.map(p => <option key={p} value={p}>{p}</option>)}
                        </select>
                        {features.technicianAndTimeline && (
                          <select
                            value={filterTecnico}
                            onChange={e => { setFilterTecnico(e.target.value); setCurrentPage(1); }}
                            className="w-full max-w-[120px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-[11px]"
                          >
                            <option value="">Técnico</option>
                            {uniqueValues.tecnicos.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        )}
                      </th>
                      <th className="p-1">
                        <select
                          value={filterSituacao}
                          onChange={e => { setFilterSituacao(e.target.value); setCurrentPage(1); }}
                          className="w-full max-w-[120px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-0.5 text-[11px]"
                        >
                          <option value="">Situação</option>
                          {uniqueValues.situacoes.map(sit => <option key={sit} value={sit}>{sit}</option>)}
                        </select>
                      </th>
                      <th className="p-1 text-center text-[10px] font-bold text-slate-500">MTF / Conc.</th>
                      <th className="p-1"></th>
                    </tr>
                  )}
                </>
              ) : (
                <>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-semibold">
                    <th className="py-2.5 px-2.5 w-8 text-center">
                      <input
                        type="checkbox"
                        checked={allCurrentPageSelected}
                        onChange={toggleSelectPage}
                        title="Selecionar todos desta página"
                        className="accent-blue-600 w-4 h-4 cursor-pointer"
                      />
                    </th>
                    {tableCols.map(renderHeaderCol)}
                    <th className="py-2.5 px-2 text-center whitespace-nowrap bg-sky-50/70 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200">
                      <div className="inline-flex items-center space-x-1">
                        <span>MTF / Concluir</span>
                        {renderColFilterTrigger('mtf', 'MTF / Concluir')}
                      </div>
                    </th>
                    <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Ações</th>
                  </tr>

                  {/* Filtros por coluna aparecem somente quando "Filtros avançados" estiver aberto */}
                  {showExtraFilters && (
                    <tr className="bg-slate-100/80 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs">
                      <th className="p-1.5"></th>
                      {tableCols.map(renderFilterCol)}
                      <th className="p-1.5 text-center text-[10px] font-bold text-slate-500">MTF / Conc.</th>
                      <th className="p-1.5"></th>
                    </tr>
                  )}
                </>
              )}
            </thead>
            <tbody className="divide-y divide-slate-200/70 text-xs font-medium text-slate-700">
              {currentOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={compactView ? 8 : tableCols.length + 3}
                    className="text-center py-12 text-slate-400 font-medium text-sm"
                  >
                    {tableMode === 'stock_maint'
                      ? 'Nenhum equipamento pendente puxado do Estoque em Manutenção.'
                      : tableMode === 'not_evaluated'
                      ? 'Nenhuma ordem de serviço não avaliada encontrada.'
                      : tableMode === 'to_check'
                      ? 'Nenhuma OS enviada ou alterada pelo técnico aguardando conferência.'
                      : tableMode === 'segregated' || tableMode === 'blocked'
                      ? 'Nenhuma ordem de serviço segregada ou bloqueada no momento.'
                      : tableMode === 'open_requests'
                      ? 'Nenhum pedido de liberação de OS pendente no momento.'
                      : tableMode === 'awaiting_conference'
                      ? 'Nenhuma OS aguardando conferência no momento.'
                      : tableMode === 'budget_closed'
                      ? 'Nenhuma OS com orçamento encerrado no Cold neste filtro.'
                      : 'Nenhuma ordem de serviço encontrada com os filtros atuais.'}
                  </td>
                </tr>
              ) : (
                currentOrders.map((order, idx) => {
                  const rowStyle = getRowSituationStyle(order, situationColors);
                  const isChecked = selectedIds.includes(order.id);
                  const attCount = (order.anexos || []).length;
                  const openDays = features.slaTracking ? getOrderOpenDays(order.dataAvaliacao) : null;
                  const rgKey = (order.rg || '').trim().toUpperCase();
                  const rgCount = rgKey ? rgCountsMap.get(rgKey) || 0 : 0;

                  if (compactView) {
                    return renderCompactRow(order, idx, rowStyle, isChecked, attCount, openDays, rgCount);
                  }

                  const openMenuUp = idx >= Math.max(1, currentOrders.length - 2);
                  const blockedRow = isOrderBlocked(order);

                  return (
                    <tr
                      key={order.id}
                      draggable={Boolean(canEdit && !order.id.startsWith('stock-virtual-') && editingCell?.id !== order.id)}
                      onDragStart={(e) => handleRowDragStart(e, order)}
                      onDragEnd={handleRowDragEnd}
                      style={
                        blockedRow
                          ? {
                              ...rowStyle.rowStyle,
                              backgroundColor: '#fee2e2',
                              borderLeft: '4px solid #dc2626',
                            }
                          : rowStyle.rowStyle
                      }
                      className={`transition ${
                        blockedRow ? 'text-red-950' : ''
                      } ${
                        isChecked ? 'ring-2 ring-inset ring-amber-400' : ''
                      }`}
                    >
                      <td
                        onClick={e => {
                          if (e.target === e.currentTarget) toggleSelectRow(order.id);
                        }}
                        className="py-2 px-2 text-center cursor-pointer"
                      >
                        <div className="inline-flex items-center gap-1">
                          {canEdit && !order.id.startsWith('stock-virtual-') && (
                            <span
                              title={
                                isChecked && selectedIds.length > 1
                                  ? `Arraste para mover as ${selectedIds.length} OS selecionadas para outra aba`
                                  : 'Arraste esta linha até qualquer aba acima para mover a OS'
                              }
                              className="text-slate-400 hover:text-blue-600 cursor-grab active:cursor-grabbing"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectRow(order.id)}
                            aria-label={`Selecionar OS ${order.osOrcamento || order.rg}`}
                            className="accent-amber-500 w-4 h-4 cursor-pointer"
                          />
                        </div>
                      </td>

                      {tableCols.map((col) => renderBodyCell(order, col, rowStyle, openDays, rgCount))}

                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        {order.id.startsWith('stock-virtual-') ? (
                          <span className="text-[10px] text-slate-400">—</span>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!canEdit || !onToggleMetalfrioFlag}
                              onClick={() => onToggleMetalfrioFlag?.(order)}
                              title={
                                order.enviadoMetalfrio
                                  ? `Enviado para Metalfrio${order.enviadoMetalfrioEm ? ` em ${order.enviadoMetalfrioEm}` : ''}`
                                  : 'Marcar como Enviado para Metalfrio'
                              }
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold border transition ${
                                order.enviadoMetalfrio
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200'
                                  : 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200'
                              }`}
                            >
                              <Send className="w-2.5 h-2.5" />
                              <span>{order.enviadoMetalfrio ? 'MTF OK' : 'Pend. MTF'}</span>
                            </button>
                            {onToggleConcludeManual && (
                              <label
                                className="inline-flex items-center gap-1 cursor-pointer text-[11px] font-bold text-emerald-800 pl-1 border-l border-slate-300/70"
                                title="Marque esta caixinha apenas quando quiser mover esta OS para Concluídas"
                              >
                                <input
                                  type="checkbox"
                                  disabled={!canConclude}
                                  checked={isOrderCompleted(order)}
                                  onChange={() => onToggleConcludeManual(order)}
                                  className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer"
                                />
                                <span>Concluído</span>
                              </label>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="relative inline-flex items-center space-x-1">
                          {onOpenChecklistPdf && !order.id.startsWith('stock-virtual-') && (
                            <button
                              type="button"
                              onClick={() => onOpenChecklistPdf(order)}
                              className="px-2 py-1 bg-amber-50 border border-amber-300 hover:bg-amber-500 hover:text-white text-amber-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition"
                              title="Gerar / Preencher Checklist Ambev (PDF)"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => (canEdit ? onEdit(order) : onViewSummary(order))}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition ${
                              attCount > 0
                                ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-600 hover:text-white border border-indigo-200'
                                : 'bg-white/90 text-slate-700 border border-slate-200 hover:bg-slate-800 hover:text-white'
                            }`}
                            title={canEdit ? 'Abrir OS, Peças e Anexos' : 'Ver detalhes da OS'}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>{order.id.startsWith('stock-virtual-') ? 'Abrir OS' : 'Abrir'}</span>
                            {attCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 ml-0.5 px-1 rounded bg-white/80 text-indigo-900 text-[10px]">
                                <Paperclip className="w-2.5 h-2.5" />
                                {attCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenActionMenuId((prev) => (prev === order.id ? null : order.id));
                            }}
                            className="p-1.5 bg-white/90 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition"
                            title="Mais ações (Resumo, Etiqueta, Prontuário, Excluir)"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>

                          {openActionMenuId === order.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`absolute right-0 ${
                                openMenuUp ? 'bottom-full mb-1' : 'top-full mt-1'
                              } w-48 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1.5 z-40 text-left text-xs font-semibold text-slate-700 dark:text-slate-200`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenActionMenuId(null);
                                  onViewSummary(order);
                                }}
                                className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                              >
                                <Eye className="w-3.5 h-3.5 text-sky-600" />
                                <span>Ver Resumo / Peças</span>
                              </button>

                              {features.refrigerationChecklistAndQr && onOpenQrLabel && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    onOpenQrLabel(order);
                                  }}
                                  className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <QrCode className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Etiqueta QR Code</span>
                                </button>
                              )}

                              {features.rgHistory && onOpenRgHistory && order.rg && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    onOpenRgHistory(order.rg, order.id);
                                  }}
                                  className="w-full px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <History className="w-3.5 h-3.5 text-indigo-600" />
                                  <span>Prontuário do RG</span>
                                </button>
                              )}

                              {canEdit && !order.id.startsWith('stock-virtual-') && onMoveOrdersToTab && moveTabTargets.length > 0 && (
                                <>
                                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1">
                                    <FolderInput className="w-3 h-3" />
                                    <span>Mover para aba</span>
                                  </div>
                                  <div className="max-h-40 overflow-y-auto">
                                    {moveTabTargets.map((target) => (
                                      <button
                                        key={target.id}
                                        type="button"
                                        onClick={() => {
                                          setOpenActionMenuId(null);
                                          onMoveOrdersToTab([order.id], target.id);
                                        }}
                                        className="w-full px-3 py-1.5 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                                      >
                                        <span className={`w-2 h-2 rounded-full shrink-0 ${target.dotClass}`} />
                                        <span className="truncate">{target.label}</span>
                                      </button>
                                    ))}
                                  </div>
                                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                                </>
                              )}

                              {canEdit && !order.id.startsWith('stock-virtual-') && (
                                isOrderBlocked(order) ? (
                                  onUnblockOrders && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        onUnblockOrders([order]);
                                      }}
                                      className="w-full px-3 py-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 flex items-center gap-2 text-emerald-700 dark:text-emerald-400"
                                    >
                                      <Unlock className="w-3.5 h-3.5" />
                                      <span>Desbloquear OS</span>
                                    </button>
                                  )
                                ) : (
                                  onBlockOrders && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        onBlockOrders([order]);
                                      }}
                                      className="w-full px-3 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 text-rose-700 dark:text-rose-400"
                                    >
                                      <Lock className="w-3.5 h-3.5" />
                                      <span>Bloquear OS</span>
                                    </button>
                                  )
                                )
                              )}

                              {canDelete && !order.id.startsWith('stock-virtual-') && (
                                <>
                                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      onDelete(order.id);
                                    }}
                                    className="w-full px-3 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 text-rose-600 dark:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Excluir OS</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 text-xs text-slate-600 dark:text-slate-300 font-medium">
            <span>
              Mostrando {sortedOrders.length > 0 ? startIndex + 1 : 0} a{' '}
              {Math.min(startIndex + itemsPerPage, sortedOrders.length)} de {sortedOrders.length} em aberto
            </span>
            <div className="flex items-center space-x-1.5">
              <span>Por página:</span>
              <select
                value={itemsPerPage}
                onChange={e => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value={15}>15</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(1)}
              disabled={currentPage === 1}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Primeira Página"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Página Anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {pageNumbers.map(num => (
              <button
                key={num}
                onClick={() => setCurrentPage(num)}
                style={
                  num === currentPage
                    ? { backgroundColor: 'var(--tec-button-bg)', borderColor: 'var(--tec-button-bg)' }
                    : undefined
                }
                className={`min-w-[30px] h-8 px-2 rounded-lg text-xs font-bold border transition ${
                  num === currentPage
                    ? 'text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
              >
                {num}
              </button>
            ))}

            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Próxima Página"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCurrentPage(totalPages)}
              disabled={currentPage === totalPages}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Última Página"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
        );
      })()}
    </div>
  );
};
