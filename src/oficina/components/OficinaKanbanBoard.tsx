import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileCheck2,
  Flame,
  History,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  PackageCheck,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import {
  CANONICAL_OFICINA_SITUATIONS,
  CUSTOM_OFICINA_TAB_COLORS,
  OPERATIONAL_STAGES,
  ORDER_PAUSE_REASONS,
  ORDER_PRIORITIES,
  type AppConfig,
  type CustomOficinaTab,
  type OficinaMoveTargetTab,
  type OperationalStage,
  type OrderPauseReason,
  type OrderPriority,
  type ServiceOrder,
  compareOrdersByPriorityAndAge,
  formatIsoDateBr,
  getNormalizedScheduledDate,
  getNowTimestampPtBr,
  getOperationalStageLabel,
  getOrderActiveCustomTab,
  getOrderBallOwner,
  getOrderOpenDays,
  getOrderOverdueDays,
  getTechBenchInfo,
  getTechPrioritySealMeta,
  getTodayFormatted,
  getTodayIsoLocal,
  getUnreadNotesCountForSide,
  hasReopenRequest,
  isAwaitingHigienizacaoOrder,
  isAwaitingOsReprocessoOrder,
  isAwaitingReprocessoOrder,
  isBudgetClosedInCold,
  isLegacyEvaluationOrder,
  isOrderAuthorizedForTechnician,
  isOrderAwaitingConference,
  isOrderAwaitingParts,
  isOrderBlocked,
  isOrderChecked,
  isOrderCompleted,
  isOrderSegregatedInOficina,
  isOrderWaitingTrocaPecaApproval,
  isPlaceholderParecer,
  isPriorityOfToday,
  isTechPriorityOrder,
  resolveOrderOperationalStage,
  shiftIsoDateLocal,
  situationRequiresPauseReason,
  sortOptionsPtBr,
} from '../types';

const OFICINA_DRAG_MIME = 'application/x-oficina-order-ids';

export type AdminKanbanColumnKey =
  | 'ENTRADA'
  | 'AVALIADA_OS'
  | 'PARADA_PECA'
  | 'EM_REPARO'
  | 'CONFERENCIA'
  | 'CONFERIDO'
  | 'BLOQUEADO';

interface InlineEditDraft {
  osOrcamento: string;
  osReprocesso: string;
  cdd: string;
  marca: string;
  modelo: string;
  situacaoAtual: string;
  parecerTecnico: string;
  prioridade: OrderPriority;
  prioridadeDiaData: string;
  motivoParada: OrderPauseReason | '';
  motivoParadaPecaNome: string;
  observacoes: string;
  customTabId: string;
  targetColumn: AdminKanbanColumnKey;
}

interface QuickCreateDraft {
  rg: string;
  osOrcamento: string;
  cdd: string;
  marca: string;
  modelo: string;
  tecnicoResponsavel: string;
  prioridade: OrderPriority;
  prioridadeDiaData: string;
  observacoes: string;
  targetColumn: AdminKanbanColumnKey;
}

interface OficinaKanbanBoardProps {
  orders: ServiceOrder[];
  config?: AppConfig;
  slaLimitDays: number;
  canEdit: boolean;
  canCreate?: boolean;
  canConclude: boolean;
  canDelete?: boolean;
  canReturnToTech?: boolean;
  canManageTechRequests?: boolean;
  customTabs?: CustomOficinaTab[];
  activeCustomTab?: CustomOficinaTab | null;
  onClearActiveCustomTab?: () => void;
  onSelectCustomTab?: (tabId: string | null) => void;
  moveTabTargets?: Array<{ id: OficinaMoveTargetTab; label: string; isCustom?: boolean }>;
  onMoveOrdersToTab?: (orderIds: string[], targetTabId: OficinaMoveTargetTab) => void;
  onOrderDragStart?: (orderIds: string[]) => void;
  onOrderDragEnd?: () => void;
  technicianOptions?: string[];
  releasingOrderId?: string | null;
  onOpenOrder: (order: ServiceOrder) => void;
  onOpenNewOrderModal?: () => void;
  onQuickCreateOrder?: (newOrder: ServiceOrder) => void;
  onOpenQuickConference: (order: ServiceOrder) => void;
  onOpenQuickView?: (selectedOrders: ServiceOrder[]) => void;
  onMarkConferido?: (order: ServiceOrder) => void;
  onBulkMarkConferido?: (ids: string[]) => void;
  onUnmarkConferido?: (order: ServiceOrder) => void;
  onSendToOfficeConference?: (order: ServiceOrder) => void;
  onConclude?: (order: ServiceOrder) => void;
  onBulkConclude?: (ids: string[]) => void;
  onBulkUpdate?: (ids: string[], updates: Partial<ServiceOrder>) => void;
  onDeleteOrder?: (orderId: string) => void;
  onBulkDelete?: (ids: string[]) => void;
  onPrintOrders?: (orders: ServiceOrder[]) => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onBlockOrders?: (orders: ServiceOrder[]) => void;
  onUnblockOrders?: (orders: ServiceOrder[]) => void;
  onReturnToTech?: (order: ServiceOrder) => void;
  onDismissReopenRequest?: (order: ServiceOrder) => void;
  onReleasePart: (order: ServiceOrder) => void;
  onInlineUpdate?: (orderId: string, patch: Partial<ServiceOrder>) => void;
  onAuthorizeOrder?: (order: ServiceOrder, authorized: boolean) => void;
  onRespondOpenRequest?: (order: ServiceOrder, approve: boolean) => void;
  onApprovePartSwap?: (order: ServiceOrder) => void;
  onRefusePartSwap?: (order: ServiceOrder) => void;
  onResolveReturnToAdm?: (order: ServiceOrder) => void;
  onOpenPriorityDispatch?: (orders: ServiceOrder[]) => void;
}

const COLUMNS: Array<{
  key: AdminKanbanColumnKey;
  title: string;
  subtitle: string;
  headerAccent: string;
  countClass: string;
  emptyHint: string;
}> = [
  {
    key: 'ENTRADA',
    title: '1. Entrada / Avaliação',
    subtitle: 'Aguardando avaliação técnica',
    headerAccent: 'border-b-slate-300 dark:border-b-slate-700',
    countClass: 'text-slate-700 dark:text-slate-200',
    emptyHint: 'Nenhum equipamento aguardando avaliação.',
  },
  {
    key: 'AVALIADA_OS',
    title: '2. Ag. OS / Aprovação ADM',
    subtitle: 'Sem nº OS, Ag. OS Reprocesso, Troca de Peça ou Devolvida',
    headerAccent: 'border-b-amber-400 dark:border-b-amber-600',
    countClass: 'text-amber-700 dark:text-amber-300',
    emptyHint: 'Nenhuma pendência administrativa de OS/aprovação.',
  },
  {
    key: 'PARADA_PECA',
    title: '3. Paradas / Peça',
    subtitle: 'Aguardando peça ou parada',
    headerAccent: 'border-b-orange-400 dark:border-b-orange-600',
    countClass: 'text-orange-700 dark:text-orange-300',
    emptyHint: 'Nenhuma OS parada ou aguardando peça.',
  },
  {
    key: 'EM_REPARO',
    title: '4. Em Execução / Reprocesso',
    subtitle: 'Reparo, Higienização, Teste e Embalagem',
    headerAccent: 'border-b-blue-500 dark:border-b-blue-500',
    countClass: 'text-blue-700 dark:text-blue-300',
    emptyHint: 'Nenhum equipamento em execução na oficina.',
  },
  {
    key: 'CONFERENCIA',
    title: '5. Aguardando Conferência',
    subtitle: 'Finalizado pelo técnico p/ conferência',
    headerAccent: 'border-b-purple-500 dark:border-b-purple-500',
    countClass: 'text-purple-700 dark:text-purple-300',
    emptyHint: 'Nenhuma OS aguardando conferência.',
  },
  {
    key: 'CONFERIDO',
    title: '6. Conferidos',
    subtitle: 'Conferidos prontos para conclusão',
    headerAccent: 'border-b-emerald-500 dark:border-b-emerald-500',
    countClass: 'text-emerald-700 dark:text-emerald-300',
    emptyHint: 'Nenhuma OS conferida pendente de conclusão.',
  },
  {
    key: 'BLOQUEADO',
    title: '7. Segregados / Bloqueados',
    subtitle: 'Bloqueio administrativo ativo',
    headerAccent: 'border-b-rose-500 dark:border-b-rose-500',
    countClass: 'text-rose-700 dark:text-rose-300',
    emptyHint: 'Nenhuma OS bloqueada no momento.',
  },
];

export function classifyAdminKanbanColumn(order: ServiceOrder): AdminKanbanColumnKey {
  if (isOrderSegregatedInOficina(order)) return 'BLOQUEADO';
  if (isOrderChecked(order)) return 'CONFERIDO';
  if (isOrderAwaitingConference(order)) return 'CONFERENCIA';
  if (
    isOrderWaitingTrocaPecaApproval(order) ||
    Boolean(order.devolvidoAoAdm) ||
    Boolean(order.solicitacaoAbertura)
  ) {
    return 'AVALIADA_OS';
  }
  const sit = String(order.situacaoAtual || order.statusOS || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (isOrderAwaitingParts(order) || sit.includes('PARAD')) return 'PARADA_PECA';
  if (
    sit === 'AGUARDANDO OS DE REPROCESSO' ||
    sit.includes('AGUARDANDO OS') ||
    sit === 'EM ANALISE' ||
    sit.includes('APROVACAO')
  ) {
    return 'AVALIADA_OS';
  }
  if (sit === 'AGUARDANDO REAVALIACAO') {
    return 'ENTRADA';
  }
  if (
    sit.includes('EM ANDAMENTO') ||
    sit.includes('CONSERTO') ||
    sit.includes('REPARO') ||
    sit.includes('HIGIENIZ') ||
    sit.includes('TESTE') ||
    sit.includes('EMBALAGEM') ||
    (sit.includes('REPROCESSO') && !sit.includes('AGUARDANDO OS'))
  ) {
    return 'EM_REPARO';
  }
  if (isAwaitingOsReprocessoOrder(order) || isBudgetClosedInCold(order)) {
    return 'AVALIADA_OS';
  }
  if (isAwaitingReprocessoOrder(order) || isAwaitingHigienizacaoOrder(order)) {
    return 'EM_REPARO';
  }
  const hasParecer = !isPlaceholderParecer(order.parecerTecnico);
  const hasOs = Boolean(String(order.osOrcamento || '').trim());
  if (hasParecer && !hasOs) return 'AVALIADA_OS';
  if (hasParecer && hasOs) return 'EM_REPARO';
  return 'ENTRADA';
}

function buildInitialColumnFields(col: AdminKanbanColumnKey): Partial<ServiceOrder> {
  const nowStamp = getNowTimestampPtBr();
  if (col === 'PARADA_PECA') {
    return {
      situacaoAtual: 'AGUARDANDO PEÇA',
      statusOS: 'AGUARDANDO PEÇA',
      motivoParada: 'PECA',
      motivoParadaEm: nowStamp,
      etapaOperacional: 'REPARO',
    };
  }
  if (col === 'EM_REPARO') {
    return {
      situacaoAtual: 'EM CONSERTO',
      statusOS: 'EM CONSERTO',
      etapaOperacional: 'REPARO',
    };
  }
  if (col === 'AVALIADA_OS') {
    return {
      situacaoAtual: 'EM ANÁLISE',
      statusOS: 'EM ANÁLISE',
      parecerTecnico: 'EM ANÁLISE',
      etapaOperacional: 'AVALIACAO',
    };
  }
  if (col === 'CONFERENCIA') {
    return {
      situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
      statusOS: 'AGUARDANDO CONFERÊNCIA',
      aguardandoConferenciaOrigem: 'ESCRITORIO',
      aguardandoConferenciaEm: nowStamp,
    };
  }
  if (col === 'CONFERIDO') {
    return {
      situacaoAtual: 'CONFERIDO',
      statusOS: 'CONFERIDO',
      conferido: true,
      conferidoEm: nowStamp,
      etapaOperacional: 'EMBALAGEM',
    };
  }
  return {
    situacaoAtual: 'AGUARDANDO AVALIAÇÃO',
    statusOS: 'AGUARDANDO AVALIAÇÃO',
    parecerTecnico: 'AGUARDANDO AVALIAÇÃO',
    etapaOperacional: 'AVALIACAO',
  };
}

const createEmptyQuickDraft = (col: AdminKanbanColumnKey = 'ENTRADA'): QuickCreateDraft => ({
  rg: '',
  osOrcamento: '',
  cdd: '',
  marca: '',
  modelo: '',
  tecnicoResponsavel: '',
  prioridade: 'NORMAL',
  prioridadeDiaData: '',
  observacoes: '',
  targetColumn: col,
});

export const OficinaKanbanBoard: React.FC<OficinaKanbanBoardProps> = ({
  orders,
  config,
  slaLimitDays,
  canEdit,
  canCreate = false,
  canConclude,
  canDelete = false,
  canReturnToTech = false,
  canManageTechRequests,
  customTabs = [],
  activeCustomTab = null,
  onClearActiveCustomTab,
  onSelectCustomTab,
  moveTabTargets = [],
  onMoveOrdersToTab,
  onOrderDragStart,
  onOrderDragEnd,
  technicianOptions = [],
  releasingOrderId,
  onOpenOrder,
  onOpenNewOrderModal,
  onQuickCreateOrder,
  onOpenQuickConference,
  onOpenQuickView,
  onMarkConferido,
  onBulkMarkConferido,
  onUnmarkConferido,
  onSendToOfficeConference,
  onConclude,
  onBulkConclude,
  onBulkUpdate,
  onDeleteOrder,
  onBulkDelete,
  onPrintOrders,
  onOpenRgHistory,
  onBlockOrders,
  onUnblockOrders,
  onReturnToTech,
  onDismissReopenRequest,
  onReleasePart,
  onInlineUpdate,
  onAuthorizeOrder,
  onRespondOpenRequest,
  onApprovePartSwap,
  onRefusePartSwap,
  onResolveReturnToAdm,
  onOpenPriorityDispatch,
}) => {
  const canManageWorkflow = canManageTechRequests ?? canEdit;
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<
    'ALL' | 'OFFICE' | 'TECH' | 'ALERTS' | 'UNAUTHORIZED' | 'UNREAD'
  >('ALL');
  const [techFilter, setTechFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [draggingOrderId, setDraggingOrderId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<AdminKanbanColumnKey | null>(null);

  // Quick-create state (top bar OR inside a specific column)
  const [showTopQuickCreate, setShowTopQuickCreate] = useState(false);
  const [topCreateDraft, setTopCreateDraft] = useState<QuickCreateDraft>(() =>
    createEmptyQuickDraft('ENTRADA')
  );
  const [topCreateError, setTopCreateError] = useState('');

  const [columnQuickAddKey, setColumnQuickAddKey] = useState<AdminKanbanColumnKey | null>(null);
  const [columnQuickAddRg, setColumnQuickAddRg] = useState('');
  const [columnQuickAddOs, setColumnQuickAddOs] = useState('');
  const [columnQuickAddModelo, setColumnQuickAddModelo] = useState('');
  const [columnQuickAddDate, setColumnQuickAddDate] = useState('');

  // In-card quick inline edit state
  const [inlineEditOrderId, setInlineEditOrderId] = useState<string | null>(null);
  const [inlineDraft, setInlineDraft] = useState<InlineEditDraft | null>(null);

  // Bulk inline selects
  const [bulkTechValue, setBulkTechValue] = useState('');
  const [bulkStageValue, setBulkStageValue] = useState<OperationalStage | ''>('');
  const [bulkMoveTabValue, setBulkMoveTabValue] = useState<OficinaMoveTargetTab | ''>('');

  const todayIso = getTodayIsoLocal();
  const tomorrowIso = shiftIsoDateLocal(todayIso, 1);

  const activeOrders = useMemo(
    () => orders.filter((o) => !isOrderCompleted(o)),
    [orders]
  );

  const allTechNames = useMemo(() => {
    const names = new Set<string>(technicianOptions.filter(Boolean));
    for (const o of activeOrders) {
      const t = String(o.tecnicoResponsavel || o.bancadaIniciadaPor || '').trim();
      if (t) names.add(t);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [activeOrders, technicianOptions]);

  const cddOptions = useMemo(() => sortOptionsPtBr(config?.cdds || []), [config?.cdds]);
  const marcaOptions = useMemo(() => sortOptionsPtBr(config?.marcas || []), [config?.marcas]);
  const modeloOptions = useMemo(() => sortOptionsPtBr(config?.modelos || []), [config?.modelos]);
  const parecerOptions = useMemo(() => sortOptionsPtBr(config?.pareceres || []), [config?.pareceres]);
  const situacaoOptions = useMemo(
    () =>
      sortOptionsPtBr([
        ...CANONICAL_OFICINA_SITUATIONS,
        ...(config?.situacoes || []),
        ...(config?.statusList || []),
      ]),
    [config?.situacoes, config?.statusList]
  );

  const counts = useMemo(() => {
    let office = 0;
    let tech = 0;
    let alerts = 0;
    let unauthorized = 0;
    let unread = 0;
    for (const o of activeOrders) {
      if (getOrderBallOwner(o) === 'OFFICE') office += 1;
      else tech += 1;
      if (
        Boolean(o.devolvidoAoAdm) ||
        Boolean(o.solicitacaoAbertura) ||
        isOrderWaitingTrocaPecaApproval(o) ||
        hasReopenRequest(o)
      ) {
        alerts += 1;
      }
      if (!isOrderAuthorizedForTechnician(o) && !isOrderSegregatedInOficina(o)) {
        unauthorized += 1;
      }
      if (getUnreadNotesCountForSide(o, 'OFFICE') > 0) unread += 1;
    }
    return { all: activeOrders.length, office, tech, alerts, unauthorized, unread };
  }, [activeOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeOrders.filter((o) => {
      if (quickFilter === 'OFFICE' && getOrderBallOwner(o) !== 'OFFICE') return false;
      if (quickFilter === 'TECH' && getOrderBallOwner(o) !== 'TECH') return false;
      if (
        quickFilter === 'ALERTS' &&
        !Boolean(o.devolvidoAoAdm) &&
        !Boolean(o.solicitacaoAbertura) &&
        !isOrderWaitingTrocaPecaApproval(o) &&
        !hasReopenRequest(o)
      ) {
        return false;
      }
      if (
        quickFilter === 'UNAUTHORIZED' &&
        (isOrderAuthorizedForTechnician(o) || isOrderSegregatedInOficina(o))
      ) {
        return false;
      }
      if (quickFilter === 'UNREAD' && getUnreadNotesCountForSide(o, 'OFFICE') === 0) return false;
      if (techFilter) {
        const t = String(o.tecnicoResponsavel || o.bancadaIniciadaPor || '').trim();
        if (t !== techFilter) return false;
      }
      if (!q) return true;
      return (
        String(o.rg || '').toLowerCase().includes(q) ||
        String(o.osOrcamento || '').toLowerCase().includes(q) ||
        String(o.osReprocesso || '').toLowerCase().includes(q) ||
        String(o.modelo || '').toLowerCase().includes(q) ||
        String(o.marca || '').toLowerCase().includes(q) ||
        String(o.cdd || '').toLowerCase().includes(q) ||
        String(o.parecerTecnico || '').toLowerCase().includes(q) ||
        String(o.tecnicoResponsavel || '').toLowerCase().includes(q) ||
        String(o.motivoParadaPecaNome || '').toLowerCase().includes(q)
      );
    });
  }, [activeOrders, search, quickFilter, techFilter]);

  const columnsMap = useMemo(() => {
    const map: Record<AdminKanbanColumnKey, ServiceOrder[]> = {
      ENTRADA: [],
      AVALIADA_OS: [],
      PARADA_PECA: [],
      EM_REPARO: [],
      CONFERENCIA: [],
      CONFERIDO: [],
      BLOQUEADO: [],
    };
    for (const o of filteredOrders) {
      map[classifyAdminKanbanColumn(o)].push(o);
    }
    for (const key of Object.keys(map) as AdminKanbanColumnKey[]) {
      map[key].sort(compareOrdersByPriorityAndAge);
    }
    return map;
  }, [filteredOrders]);

  const selectedOrders = useMemo(() => {
    const idSet = new Set(selectedIds);
    return filteredOrders.filter((o) => idSet.has(o.id));
  }, [filteredOrders, selectedIds]);

  const toggleSelectOrder = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleOpenInlineEdit = (order: ServiceOrder) => {
    if (!canEdit) return;
    if (inlineEditOrderId === order.id) {
      setInlineEditOrderId(null);
      setInlineDraft(null);
      return;
    }
    setInlineEditOrderId(order.id);
    setInlineDraft({
      osOrcamento: order.osOrcamento || '',
      osReprocesso: order.osReprocesso || '',
      cdd: order.cdd || '',
      marca: order.marca || '',
      modelo: order.modelo || '',
      situacaoAtual: order.situacaoAtual || order.statusOS || 'PENDENTE',
      parecerTecnico: order.parecerTecnico || '',
      prioridade: (order.prioridade || 'NORMAL') as OrderPriority,
      prioridadeDiaData: getNormalizedScheduledDate(order),
      motivoParada: (order.motivoParada || '') as OrderPauseReason | '',
      motivoParadaPecaNome: order.motivoParadaPecaNome || '',
      observacoes: order.observacoes || '',
      customTabId: getOrderActiveCustomTab(order, customTabs)?.id || order.customTabId || '',
      targetColumn: classifyAdminKanbanColumn(order),
    });
  };

  const buildColumnMovePatch = (
    order: ServiceOrder,
    targetCol: AdminKanbanColumnKey
  ): Partial<ServiceOrder> => {
    const currentCol = classifyAdminKanbanColumn(order);
    const nowStamp = getNowTimestampPtBr();
    const baseReset: Partial<ServiceOrder> = {
      customTabId: '',
      ...(currentCol === 'BLOQUEADO' || isOrderSegregatedInOficina(order)
        ? {
            bloqueado: false,
            bloqueadoMotivo: '',
            bloqueadoPor: '',
            bloqueadoEm: '',
            avaliacaoAntiga: false,
            avaliacaoAntigaPor: '',
            avaliacaoAntigaEm: '',
            avaliacaoAntigaNota: '',
          }
        : {}),
      ...(currentCol === 'CONFERIDO' || order.conferido
        ? {
            conferido: false,
            conferidoEm: '',
            conferidoPor: '',
          }
        : {}),
    };

    const clearPausePatch: Partial<ServiceOrder> = {
      motivoParada: '',
      motivoParadaDetalhe: '',
      motivoParadaPecaNome: '',
    };

    const clearConferencePatch: Partial<ServiceOrder> = {
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
    };

    if (targetCol === 'CONFERIDO') {
      return {
        ...baseReset,
        ...clearPausePatch,
        ...clearConferencePatch,
        conferido: true,
        conferidoEm: order.conferidoEm || nowStamp,
        situacaoAtual: 'CONFERIDO',
        statusOS: 'CONFERIDO',
        etapaOperacional: 'EMBALAGEM',
      };
    }

    if (targetCol === 'ENTRADA') {
      const hasRealParecer = !isPlaceholderParecer(order.parecerTecnico);
      const nextSit = hasRealParecer ? 'AGUARDANDO REAVALIAÇÃO' : 'AGUARDANDO AVALIAÇÃO';
      return {
        ...baseReset,
        ...clearPausePatch,
        ...clearConferencePatch,
        situacaoAtual: nextSit,
        statusOS: nextSit,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        etapaOperacional: 'AVALIACAO',
      };
    }

    if (targetCol === 'PARADA_PECA') {
      return {
        ...baseReset,
        ...clearConferencePatch,
        situacaoAtual: 'AGUARDANDO PEÇA',
        statusOS: 'AGUARDANDO PEÇA',
        motivoParada: order.motivoParada || 'PECA',
        motivoParadaEm: order.motivoParadaEm || nowStamp,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        etapaOperacional: 'REPARO',
      };
    }

    if (targetCol === 'EM_REPARO') {
      return {
        ...baseReset,
        ...clearPausePatch,
        ...clearConferencePatch,
        situacaoAtual: 'EM CONSERTO',
        statusOS: 'EM CONSERTO',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        etapaOperacional: resolveOrderOperationalStage(order) || 'REPARO',
      };
    }

    if (targetCol === 'CONFERENCIA') {
      return {
        ...baseReset,
        ...clearPausePatch,
        situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
        statusOS: 'AGUARDANDO CONFERÊNCIA',
        aguardandoConferenciaOrigem: order.aguardandoConferenciaOrigem || 'ESCRITORIO',
        aguardandoConferenciaEm: order.aguardandoConferenciaEm || nowStamp,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
      };
    }

    // AVALIADA_OS
    return {
      ...baseReset,
      ...clearPausePatch,
      ...clearConferencePatch,
      situacaoAtual: 'EM ANÁLISE',
      statusOS: 'EM ANÁLISE',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      etapaOperacional: 'AVALIACAO',
    };
  };

  const handleSaveInlineEdit = (order: ServiceOrder) => {
    if (!inlineDraft || !onInlineUpdate) return;
    const currentCol = classifyAdminKanbanColumn(order);
    const nextDay = inlineDraft.prioridadeDiaData.trim().slice(0, 10);
    const prevCustomTabId = getOrderActiveCustomTab(order, customTabs)?.id || order.customTabId || '';
    const customTabChanged = inlineDraft.customTabId !== prevCustomTabId;
    const chosenCustomTab = inlineDraft.customTabId
      ? customTabs.find((t) => t.id === inlineDraft.customTabId) || null
      : null;

    let resolvedSituation = inlineDraft.situacaoAtual;
    if (
      customTabChanged &&
      chosenCustomTab?.linkedSituacao &&
      inlineDraft.situacaoAtual === (order.situacaoAtual || order.statusOS || 'PENDENTE')
    ) {
      resolvedSituation = chosenCustomTab.linkedSituacao;
    }
    const needsPause = situationRequiresPauseReason(resolvedSituation);

    const patch: Partial<ServiceOrder> = {
      osOrcamento: inlineDraft.osOrcamento.trim(),
      osReprocesso: inlineDraft.osReprocesso.trim(),
      cdd: inlineDraft.cdd.trim(),
      marca: inlineDraft.marca.trim(),
      modelo: inlineDraft.modelo.trim(),
      situacaoAtual: resolvedSituation,
      statusOS: resolvedSituation,
      parecerTecnico: inlineDraft.parecerTecnico,
      prioridade: inlineDraft.prioridade,
      prioridadeDiaData: nextDay,
      ...(nextDay ? { autorizadoTecnico: true } : {}),
      observacoes: inlineDraft.observacoes.trim(),
      ...(customTabChanged
        ? {
            customTabId: inlineDraft.customTabId || '',
            ...(chosenCustomTab?.linkedEtapa
              ? { etapaOperacional: chosenCustomTab.linkedEtapa }
              : {}),
          }
        : {}),
      ...(needsPause
        ? {
            motivoParada: (inlineDraft.motivoParada || chosenCustomTab?.linkedMotivoParada || 'PECA') as OrderPauseReason,
            motivoParadaPecaNome: inlineDraft.motivoParadaPecaNome.trim(),
          }
        : {
            motivoParada: '',
            motivoParadaDetalhe: '',
            motivoParadaPecaNome: '',
          }),
    };

    if (inlineDraft.targetColumn !== currentCol) {
      if (inlineDraft.targetColumn === 'BLOQUEADO') {
        onInlineUpdate(order.id, patch);
        onBlockOrders?.([{ ...order, ...patch }]);
      } else {
        const mergedOrder = { ...order, ...patch };
        const movePatch = buildColumnMovePatch(mergedOrder, inlineDraft.targetColumn);
        // Merge em chamada única para não sobrescrever edições inline com estado anterior
        onInlineUpdate(order.id, {
          ...patch,
          ...movePatch,
          ...(customTabChanged && inlineDraft.customTabId
            ? { customTabId: inlineDraft.customTabId }
            : {}),
        });
      }
    } else {
      onInlineUpdate(order.id, patch);
    }

    setInlineEditOrderId(null);
    setInlineDraft(null);
  };

  const handleSubmitQuickCreate = (draft: QuickCreateDraft, onDone: () => void) => {
    if (!canCreate || !onQuickCreateOrder) return;
    const cleanRg = draft.rg.trim();
    const cleanOs = draft.osOrcamento.trim();
    if (!cleanRg && !cleanOs) {
      setTopCreateError('Informe ao menos o RG do equipamento ou o número da OS.');
      return;
    }
    const dayIso = draft.prioridadeDiaData.trim().slice(0, 10);
    const colFields = buildInitialColumnFields(draft.targetColumn);
    const newOrder: ServiceOrder = {
      id: `os-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      dataAvaliacao: getTodayFormatted(),
      dataFinalizacao: '',
      cdd: draft.cdd.trim(),
      osOrcamento: cleanOs,
      osReprocesso: '',
      rg: cleanRg,
      marca: draft.marca.trim(),
      modelo: draft.modelo.trim(),
      parecerTecnico: colFields.parecerTecnico || 'AGUARDANDO AVALIAÇÃO',
      statusChecklist: 'PENDENTE',
      statusOS: colFields.statusOS || 'AGUARDANDO AVALIAÇÃO',
      situacaoAtual: colFields.situacaoAtual || 'AGUARDANDO AVALIAÇÃO',
      pecasObservacao: '',
      referenciaAmbev: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      observacoes: draft.observacoes.trim(),
      anexos: [],
      tecnicoResponsavel: draft.tecnicoResponsavel.trim(),
      prioridade: draft.prioridade || 'NORMAL',
      prioridadeDiaData: dayIso,
      autorizadoTecnico: Boolean(dayIso || draft.tecnicoResponsavel.trim()),
      checklistTecnico: [],
      temperaturaFinal: '',
      avaliado: false,
      concluidoManual: false,
      enviadoMetalfrio: false,
      estoqueBaixado: [],
      historico: [],
      ...colFields,
      ...(activeCustomTab ? { customTabId: activeCustomTab.id } : {}),
    };
    onQuickCreateOrder(newOrder);
    setTopCreateError('');
    onDone();
  };

  const handleMoveToColumn = (order: ServiceOrder, targetCol: AdminKanbanColumnKey) => {
    if (!canEdit) return;
    const currentCol = classifyAdminKanbanColumn(order);
    if (currentCol === targetCol) return;

    if (targetCol === 'BLOQUEADO') {
      onBlockOrders?.([order]);
      return;
    }
    if (targetCol === 'CONFERIDO') {
      if (currentCol === 'BLOQUEADO' && onInlineUpdate) {
        onInlineUpdate(order.id, buildColumnMovePatch(order, 'CONFERIDO'));
        return;
      }
      onMarkConferido?.(order);
      return;
    }
    if (!onInlineUpdate) {
      if (currentCol === 'BLOQUEADO') onUnblockOrders?.([order]);
      if (currentCol === 'CONFERIDO') onUnmarkConferido?.(order);
      return;
    }

    onInlineUpdate(order.id, buildColumnMovePatch(order, targetCol));
  };

  return (
    <div className="space-y-3">
      {/* Barra de filtros + Criação rápida do Kanban Administrativo */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setQuickFilter('ALL')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                quickFilter === 'ALL'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Todas ({counts.all})
            </button>
            {counts.alerts > 0 && (
              <button
                type="button"
                onClick={() => setQuickFilter('ALERTS')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  quickFilter === 'ALERTS'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Pendências ADM ({counts.alerts})
              </button>
            )}
            <button
              type="button"
              onClick={() => setQuickFilter('OFFICE')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                quickFilter === 'OFFICE'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Depende de mim ({counts.office})
            </button>
            <button
              type="button"
              onClick={() => setQuickFilter('TECH')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                quickFilter === 'TECH'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Com Técnico ({counts.tech})
            </button>
            {counts.unauthorized > 0 && (
              <button
                type="button"
                onClick={() => setQuickFilter('UNAUTHORIZED')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  quickFilter === 'UNAUTHORIZED'
                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Não autorizadas ({counts.unauthorized})
              </button>
            )}
            {counts.unread > 0 && (
              <button
                type="button"
                onClick={() => setQuickFilter('UNREAD')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  quickFilter === 'UNREAD'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Recados ({counts.unread})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative flex-1 sm:w-56 min-w-[170px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar RG, OS, modelo, técnico..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="">Todos os técnicos</option>
              {allTechNames.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            {customTabs.length > 0 && onSelectCustomTab && (
              <select
                value={activeCustomTab?.id || ''}
                onChange={(e) => onSelectCustomTab(e.target.value || null)}
                aria-label="Filtrar Kanban por aba personalizada"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="">Todas as abas</option>
                {customTabs.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    Aba: {ct.label}
                  </option>
                ))}
              </select>
            )}

            {canCreate && (onQuickCreateOrder || onOpenNewOrderModal) && (
              <button
                type="button"
                onClick={() => {
                  if (onQuickCreateOrder) {
                    setShowTopQuickCreate((prev) => !prev);
                    setTopCreateError('');
                  } else {
                    onOpenNewOrderModal?.();
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  showTopQuickCreate
                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                {showTopQuickCreate ? 'Fechar criação' : 'Nova OS no Kanban'}
              </button>
            )}
          </div>
        </div>

        {activeCustomTab && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[11px] border ${
                  CUSTOM_OFICINA_TAB_COLORS.find((c) => c.value === activeCustomTab.color)?.badgeClass ||
                  'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                }`}
              >
                <Tag className="w-3 h-3" />
                {activeCustomTab.label}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Kanban sincronizado com esta aba personalizada ({activeOrders.length} OS). Arraste um cartão para as abas do topo ou use &ldquo;Mover p/ Aba&rdquo;.
              </span>
            </div>
            {onClearActiveCustomTab && (
              <button
                type="button"
                onClick={onClearActiveCustomTab}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <X className="w-3 h-3" />
                Ver todas no Kanban
              </button>
            )}
          </div>
        )}

        {/* Criação rápida inline diretamente no Kanban (sem abrir ficha) */}
        {showTopQuickCreate && canCreate && onQuickCreateOrder && (
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Criar OS direto no Kanban
              </span>
              {onOpenNewOrderModal && (
                <button
                  type="button"
                  onClick={() => {
                    setShowTopQuickCreate(false);
                    onOpenNewOrderModal();
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  Abrir Ficha Completa
                </button>
              )}
            </div>

            {topCreateError && (
              <div className="text-xs text-rose-600 dark:text-rose-400 font-semibold">
                {topCreateError}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              <input
                type="text"
                value={topCreateDraft.rg}
                onChange={(e) => {
                  setTopCreateDraft((d) => ({ ...d, rg: e.target.value }));
                  if (topCreateError) setTopCreateError('');
                }}
                placeholder="RG do equipamento *"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={topCreateDraft.osOrcamento}
                onChange={(e) => {
                  setTopCreateDraft((d) => ({ ...d, osOrcamento: e.target.value }));
                  if (topCreateError) setTopCreateError('');
                }}
                placeholder="Nº OS Orçamento"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
              />
              <select
                value={topCreateDraft.cdd}
                onChange={(e) => setTopCreateDraft((d) => ({ ...d, cdd: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
              >
                <option value="">CDD (opcional)</option>
                {cddOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={topCreateDraft.marca}
                onChange={(e) => setTopCreateDraft((d) => ({ ...d, marca: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
              >
                <option value="">Logomarca</option>
                {marcaOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="text"
                list="kanban-quick-modelos"
                value={topCreateDraft.modelo}
                onChange={(e) => setTopCreateDraft((d) => ({ ...d, modelo: e.target.value }))}
                placeholder="Modelo (ex: VN50)"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <select
                value={topCreateDraft.targetColumn}
                onChange={(e) =>
                  setTopCreateDraft((d) => ({
                    ...d,
                    targetColumn: e.target.value as AdminKanbanColumnKey,
                  }))
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-semibold"
              >
                {COLUMNS.filter((c) => c.key !== 'BLOQUEADO').map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <datalist id="kanban-quick-modelos">
              {modeloOptions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={topCreateDraft.tecnicoResponsavel}
                  onChange={(e) =>
                    setTopCreateDraft((d) => ({ ...d, tecnicoResponsavel: e.target.value }))
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                >
                  <option value="">Sem técnico</option>
                  {allTechNames.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                <select
                  value={topCreateDraft.prioridade}
                  onChange={(e) =>
                    setTopCreateDraft((d) => ({
                      ...d,
                      prioridade: e.target.value as OrderPriority,
                    }))
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                >
                  {ORDER_PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      Prioridade: {p.label}
                    </option>
                  ))}
                </select>

                <div className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <input
                    type="date"
                    value={topCreateDraft.prioridadeDiaData}
                    onChange={(e) =>
                      setTopCreateDraft((d) => ({ ...d, prioridadeDiaData: e.target.value }))
                    }
                    aria-label="Agendar data para o técnico"
                    className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTopCreateDraft((d) => ({ ...d, prioridadeDiaData: todayIso }))
                    }
                    className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                      topCreateDraft.prioridadeDiaData === todayIso
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTopCreateDraft((d) => ({ ...d, prioridadeDiaData: tomorrowIso }))
                    }
                    className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                      topCreateDraft.prioridadeDiaData === tomorrowIso
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    Amanhã
                  </button>
                </div>

                <input
                  type="text"
                  value={topCreateDraft.observacoes}
                  onChange={(e) =>
                    setTopCreateDraft((d) => ({ ...d, observacoes: e.target.value }))
                  }
                  placeholder="Obs. rápida (opcional)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 min-w-[160px]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowTopQuickCreate(false);
                    setTopCreateDraft(createEmptyQuickDraft('ENTRADA'));
                    setTopCreateError('');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleSubmitQuickCreate(topCreateDraft, () => {
                      setTopCreateDraft(createEmptyQuickDraft(topCreateDraft.targetColumn));
                      setShowTopQuickCreate(false);
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                >
                  <Check className="w-3.5 h-3.5" />
                  Criar no Kanban
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Ações em lote quando houver cards marcados */}
      {selectedOrders.length > 0 && (
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-blue-900 dark:text-blue-200 tabular-nums">
            {selectedOrders.length} OS selecionada(s) no Kanban
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canEdit && onOpenPriorityDispatch && (
              <button
                type="button"
                onClick={() => onOpenPriorityDispatch(selectedOrders)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold whitespace-nowrap"
              >
                <Calendar className="w-3.5 h-3.5" />
                Agendar Dia / Prioridade
              </button>
            )}

            {canEdit && onBulkUpdate && (
              <>
                <select
                  value={bulkTechValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBulkTechValue('');
                    if (!val) return;
                    onBulkUpdate(
                      selectedOrders.map((o) => o.id),
                      {
                        tecnicoResponsavel: val === '__CLEAR__' ? '' : val,
                        ...(val !== '__CLEAR__' ? { autorizadoTecnico: true } : {}),
                      }
                    );
                  }}
                  aria-label="Atribuir técnico em lote"
                  className="px-2 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold"
                >
                  <option value="">Atribuir técnico...</option>
                  {allTechNames.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  <option value="__CLEAR__">Remover técnico</option>
                </select>

                <select
                  value={bulkStageValue}
                  onChange={(e) => {
                    const val = e.target.value as OperationalStage | '';
                    setBulkStageValue('');
                    if (!val) return;
                    onBulkUpdate(
                      selectedOrders.map((o) => o.id),
                      { etapaOperacional: val }
                    );
                  }}
                  aria-label="Alterar etapa em lote"
                  className="px-2 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold"
                >
                  <option value="">Alterar etapa...</option>
                  {OPERATIONAL_STAGES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </>
            )}

            {canEdit && onMoveOrdersToTab && moveTabTargets.length > 0 && (
              <select
                value={bulkMoveTabValue}
                onChange={(e) => {
                  const target = e.target.value as OficinaMoveTargetTab | '';
                  setBulkMoveTabValue('');
                  if (!target) return;
                  onMoveOrdersToTab(
                    selectedOrders.map((o) => o.id),
                    target
                  );
                  setSelectedIds([]);
                }}
                aria-label="Mover selecionadas para aba"
                className="px-2 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold"
              >
                <option value="">Mover p/ Aba...</option>
                {moveTabTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.isCustom ? `★ ${t.label}` : t.label}
                  </option>
                ))}
              </select>
            )}

            {canEdit && onBulkMarkConferido && (
              <button
                type="button"
                onClick={() => {
                  onBulkMarkConferido(selectedOrders.map((o) => o.id));
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Conferir
              </button>
            )}

            {canConclude && onBulkConclude && (
              <button
                type="button"
                onClick={() => {
                  onBulkConclude(selectedOrders.map((o) => o.id));
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                Concluir
              </button>
            )}

            {onPrintOrders && (
              <button
                type="button"
                onClick={() => onPrintOrders(selectedOrders)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir
              </button>
            )}

            {onOpenQuickView && (
              <button
                type="button"
                onClick={() => onOpenQuickView(selectedOrders)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 font-semibold hover:bg-blue-100/60 whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Tela Cheia ({selectedOrders.length})
              </button>
            )}

            {canEdit && onBlockOrders && (
              <button
                type="button"
                onClick={() => onBlockOrders(selectedOrders)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold whitespace-nowrap"
              >
                <Ban className="w-3.5 h-3.5" />
                Bloquear
              </button>
            )}

            {canDelete && onBulkDelete && (
              <button
                type="button"
                onClick={() => {
                  onBulkDelete(selectedOrders.map((o) => o.id));
                  setSelectedIds([]);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Excluir
              </button>
            )}

            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Limpar
            </button>
          </div>
        </div>
      )}

      {/* Dica de arrastar / editar */}
      {canEdit && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
          Arraste cartões entre colunas, clique em <strong>Editar</strong> no cartão para alterar OS, parecer, situação e agenda direto no quadro, ou em <strong>Agendar</strong> para enviar ao técnico.
        </p>
      )}

      {/* Colunas do Kanban (Layout preservado — scroll horizontal limpo) */}
      <div className="flex gap-3 overflow-x-auto pb-3 items-start">
        {COLUMNS.map((col) => {
          const items = columnsMap[col.key] || [];
          const isDropTarget = dragOverColumn === col.key;
          const isColumnQuickAddOpen = columnQuickAddKey === col.key;

          return (
            <div
              key={col.key}
              onDragOver={(e) => {
                if (!canEdit || !draggingOrderId) return;
                e.preventDefault();
                setDragOverColumn(col.key);
              }}
              onDragLeave={() => {
                if (dragOverColumn === col.key) setDragOverColumn(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverColumn(null);
                const droppedId = e.dataTransfer.getData('text/plain') || draggingOrderId;
                setDraggingOrderId(null);
                if (!droppedId) return;
                const ord = activeOrders.find((o) => o.id === droppedId);
                if (ord) handleMoveToColumn(ord, col.key);
              }}
              className={`w-[305px] sm:w-[325px] shrink-0 rounded-xl border flex flex-col max-h-[76vh] transition-colors ${
                isDropTarget
                  ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-400 dark:border-blue-600 ring-2 ring-blue-400/40'
                  : 'bg-slate-50/80 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Cabeçalho da coluna */}
              <div className={`px-3 py-2.5 border-b-2 ${col.headerAccent} bg-white dark:bg-slate-900 rounded-t-xl`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {col.title}
                  </h3>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canCreate && onQuickCreateOrder && col.key !== 'BLOQUEADO' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isColumnQuickAddOpen) {
                            setColumnQuickAddKey(null);
                          } else {
                            setColumnQuickAddKey(col.key);
                            setColumnQuickAddRg('');
                            setColumnQuickAddOs('');
                            setColumnQuickAddModelo('');
                            setColumnQuickAddDate('');
                          }
                        }}
                        className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400"
                        title={`Criar OS direto em ${col.title}`}
                        aria-label={`Criar OS direto em ${col.title}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <span className={`text-xs font-mono font-extrabold tabular-nums ${col.countClass}`}>
                      {items.length}
                    </span>
                  </div>
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {col.subtitle}
                </p>
              </div>

              {/* Lista de cartões */}
              <div className="p-2 space-y-2 overflow-y-auto flex-1">
                {/* Mini-cartão de criação rápida na própria coluna */}
                {isColumnQuickAddOpen && canCreate && onQuickCreateOrder && (
                  <div className="rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-950 p-2.5 space-y-2 shadow-xs">
                    <div className="flex items-center justify-between text-[11px] font-bold text-blue-700 dark:text-blue-300">
                      <span>Nova OS nesta coluna</span>
                      <button
                        type="button"
                        onClick={() => setColumnQuickAddKey(null)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={columnQuickAddRg}
                        onChange={(e) => setColumnQuickAddRg(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (columnQuickAddRg.trim() || columnQuickAddOs.trim())) {
                            e.preventDefault();
                            handleSubmitQuickCreate(
                              {
                                ...createEmptyQuickDraft(col.key),
                                rg: columnQuickAddRg,
                                osOrcamento: columnQuickAddOs,
                                modelo: columnQuickAddModelo,
                                prioridadeDiaData: columnQuickAddDate,
                              },
                              () => setColumnQuickAddKey(null)
                            );
                          }
                        }}
                        placeholder="RG *"
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={columnQuickAddOs}
                        onChange={(e) => setColumnQuickAddOs(e.target.value)}
                        placeholder="OS Orç."
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <input
                      type="text"
                      list="kanban-quick-modelos"
                      value={columnQuickAddModelo}
                      onChange={(e) => setColumnQuickAddModelo(e.target.value)}
                      placeholder="Modelo (opcional)"
                      className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="date"
                        value={columnQuickAddDate}
                        onChange={(e) => setColumnQuickAddDate(e.target.value)}
                        className="flex-1 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[10px] text-slate-800 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setColumnQuickAddDate(todayIso)}
                        className={`px-1.5 py-1 rounded border text-[10px] font-semibold ${
                          columnQuickAddDate === todayIso
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Hoje
                      </button>
                      <button
                        type="button"
                        onClick={() => setColumnQuickAddDate(tomorrowIso)}
                        className={`px-1.5 py-1 rounded border text-[10px] font-semibold ${
                          columnQuickAddDate === tomorrowIso
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Amanhã
                      </button>
                    </div>
                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setColumnQuickAddKey(null)}
                        className="px-2 py-1 rounded text-[10px] font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={!columnQuickAddRg.trim() && !columnQuickAddOs.trim()}
                        onClick={() =>
                          handleSubmitQuickCreate(
                            {
                              ...createEmptyQuickDraft(col.key),
                              rg: columnQuickAddRg,
                              osOrcamento: columnQuickAddOs,
                              modelo: columnQuickAddModelo,
                              prioridadeDiaData: columnQuickAddDate,
                            },
                            () => setColumnQuickAddKey(null)
                          )
                        }
                        className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-[10px] font-bold"
                      >
                        Criar OS
                      </button>
                    </div>
                  </div>
                )}

                {items.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[11px] text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                    {col.emptyHint}
                  </div>
                ) : (
                  items.map((order) => {
                    const isSelected = selectedIds.includes(order.id);
                    const isEditingInline = inlineEditOrderId === order.id && inlineDraft !== null;
                    const isUrgent = isTechPriorityOrder(order) || order.prioridade === 'URGENTE';
                    const sealMeta = isTechPriorityOrder(order) ? getTechPrioritySealMeta(order) : null;
                    const overdueDays = getOrderOverdueDays(order);
                    const openDays = getOrderOpenDays(order.dataAvaliacao);
                    const unreadCount = getUnreadNotesCountForSide(order, 'OFFICE');
                    const isAuthorized = isOrderAuthorizedForTechnician(order);
                    const isWaitingTroca = isOrderWaitingTrocaPecaApproval(order);
                    const stage = resolveOrderOperationalStage(order);
                    const todayPriority = isPriorityOfToday(order);
                    const scheduledDate = getNormalizedScheduledDate(order);
                    const cardCustomTab = getOrderActiveCustomTab(order, customTabs);

                    return (
                      <div
                        key={order.id}
                        draggable={canEdit && !isEditingInline}
                        onDragStart={(e) => {
                          if (!canEdit || isEditingInline) return;
                          const dragIds =
                            selectedIds.includes(order.id) && selectedIds.length > 0
                              ? selectedIds
                              : [order.id];
                          e.dataTransfer.setData('text/plain', order.id);
                          e.dataTransfer.setData(OFICINA_DRAG_MIME, JSON.stringify(dragIds));
                          e.dataTransfer.effectAllowed = 'move';
                          setDraggingOrderId(order.id);
                          onOrderDragStart?.(dragIds);
                        }}
                        onDragEnd={() => {
                          setDraggingOrderId(null);
                          setDragOverColumn(null);
                          onOrderDragEnd?.();
                        }}
                        className={`rounded-lg border p-2.5 bg-white dark:bg-slate-950 shadow-xs space-y-2 transition-colors ${
                          isEditingInline
                            ? 'border-blue-500 dark:border-blue-500 ring-2 ring-blue-500/20'
                            : order.devolvidoAoAdm
                            ? 'border-rose-400 dark:border-rose-700 ring-1 ring-rose-300 dark:ring-rose-900'
                            : isWaitingTroca
                            ? 'border-amber-400 dark:border-amber-600 ring-1 ring-amber-300 dark:ring-amber-900'
                            : isUrgent
                            ? 'border-rose-300 dark:border-rose-800'
                            : isSelected
                            ? 'border-blue-500 ring-1 ring-blue-400'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {/* Linha 1: Checkbox + RG + OS + Dias */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOrder(order.id)}
                              className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              aria-label={`Selecionar OS ${order.osOrcamento || order.rg}`}
                            />
                            <button
                              type="button"
                              onClick={() => onOpenOrder(order)}
                              className="text-left min-w-0 group"
                              title="Abrir Ficha Técnica"
                            >
                              <div className="text-xs font-mono font-extrabold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                                RG {order.rg || 'SEM RG'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                                {order.osOrcamento ? `OS ${order.osOrcamento}` : 'Sem OS Orç.'}
                                {order.osReprocesso ? ` · Rep. ${order.osReprocesso}` : ''}
                              </div>
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono tabular-nums">
                            {unreadCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold inline-flex items-center gap-0.5">
                                <MessageSquare className="w-2.5 h-2.5" />
                                {unreadCount}
                              </span>
                            )}
                            <span
                              className={`font-semibold ${
                                overdueDays > 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {openDays}d
                            </span>
                          </div>
                        </div>

                        {/* Equipamento + Parecer */}
                        <div className="text-[11px] text-slate-700 dark:text-slate-300 space-y-0.5">
                          <div className="font-semibold truncate">
                            {[order.marca, order.modelo].filter(Boolean).join(' · ') || 'Equipamento não informado'}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="truncate">{order.parecerTecnico || 'Sem parecer'}</span>
                            {order.cdd && <span className="font-mono shrink-0">{order.cdd}</span>}
                          </div>
                          {cardCustomTab && (
                            <div className="pt-0.5">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  CUSTOM_OFICINA_TAB_COLORS.find((c) => c.value === cardCustomTab.color)?.badgeClass ||
                                  'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                                }`}
                              >
                                <Tag className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate max-w-[180px]">{cardCustomTab.label}</span>
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Linha de Agenda do Técnico (visível para qualquer data agendada, clicável p/ reagendar) */}
                        {scheduledDate && !sealMeta && !todayPriority && (
                          <button
                            type="button"
                            disabled={!canEdit || !onOpenPriorityDispatch}
                            onClick={() => onOpenPriorityDispatch?.([order])}
                            className="w-full px-2 py-1 rounded bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200 text-[10px] font-semibold flex items-center justify-between gap-1 hover:bg-blue-100/80 dark:hover:bg-blue-900/50 transition-colors"
                            title="Clique para alterar agendamento ou técnico"
                          >
                            <span className="inline-flex items-center gap-1 truncate">
                              <Calendar className="w-3 h-3 shrink-0" />
                              Agenda:{' '}
                              {scheduledDate === tomorrowIso
                                ? `Amanhã (${formatIsoDateBr(scheduledDate).slice(0, 5)})`
                                : formatIsoDateBr(scheduledDate)}
                            </span>
                            {order.prioridadeTecnicoNome && (
                              <span className="truncate max-w-[110px] opacity-80">
                                {order.prioridadeTecnicoNome}
                              </span>
                            )}
                          </button>
                        )}

                        {/* Datas/Horas da Bancada do Técnico (Abertura, Finalização e Envio ao ADM) */}
                        {(() => {
                          const bench = getTechBenchInfo(order);
                          if (!bench.openedAt && !bench.finishedAt && !bench.sentLabel) return null;
                          return (
                            <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
                              {bench.openedAt && (
                                <span
                                  title={`Bancada iniciada por ${bench.openedBy || 'Técnico'} em ${bench.openedAt}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800 font-bold"
                                >
                                  Abriu: {bench.openedAt}
                                </span>
                              )}
                              {bench.finishedAt && (
                                <span
                                  title={`Finalizada pelo técnico ${bench.finishedBy || ''} em ${bench.finishedAt}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 font-extrabold"
                                >
                                  Finalizou: {bench.finishedAt}
                                </span>
                              )}
                              {bench.sentLabel && !(bench.finishedAt && bench.sentLabel === 'Concluída pelo Técnico') && (
                                <span
                                  title={`${bench.sentLabel} por ${bench.sentBy || 'Técnico'}${bench.sentAt ? ` em ${bench.sentAt}` : ''}${bench.sentSummary ? ` · ${bench.sentSummary}` : ''}`}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-extrabold border ${
                                    bench.isInitialPartOrder
                                      ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 border-sky-300 dark:border-sky-700'
                                      : 'bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-200 border-violet-300 dark:border-violet-700'
                                  }`}
                                >
                                  {bench.sentLabel}
                                  {bench.sentAt ? `: ${bench.sentAt}` : ''}
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {/* Alertas operacionais críticos */}
                        {(sealMeta || todayPriority || isWaitingTroca || order.devolvidoAoAdm || order.solicitacaoAbertura || isOrderSegregatedInOficina(order) || hasReopenRequest(order)) && (
                          <div className="space-y-1 text-[10px]">
                            {(sealMeta || todayPriority) && (
                              <div className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-semibold">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="inline-flex items-center gap-1">
                                    <Flame className="w-3 h-3 shrink-0" />
                                    {sealMeta ? sealMeta.label : 'AGENDA DE HOJE'}
                                  </span>
                                  {scheduledDate && (
                                    <span className="font-mono">{formatIsoDateBr(scheduledDate).slice(0, 5)}</span>
                                  )}
                                </div>
                                {order.prioridadeTecnicoObs && (
                                  <div className="font-normal mt-0.5 line-clamp-2">{order.prioridadeTecnicoObs}</div>
                                )}
                              </div>
                            )}
                            {isWaitingTroca && (
                              <div className="px-2 py-1 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-semibold space-y-1">
                                <div className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3 shrink-0" />
                                  <span>Ag. Aprovação ADM (Troca de Peça)</span>
                                </div>
                                {canManageWorkflow && (onApprovePartSwap || onRefusePartSwap) && (
                                  <div className="flex items-center gap-1.5">
                                    {onApprovePartSwap && (
                                      <button
                                        type="button"
                                        onClick={() => onApprovePartSwap(order)}
                                        className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold shrink-0"
                                        title="Aprovar Troca de Peça e liberar continuidade"
                                      >
                                        Aprovar Troca
                                      </button>
                                    )}
                                    {onRefusePartSwap && (
                                      <button
                                        type="button"
                                        onClick={() => onRefusePartSwap(order)}
                                        className="px-1.5 py-0.5 rounded border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-300 font-bold shrink-0"
                                        title="Recusar Troca de Peça e informar o motivo ao técnico"
                                      >
                                        Recusar
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                            {order.devolvidoAoAdm && (
                              <div className="px-2 py-1 rounded bg-rose-100/80 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-100 space-y-1">
                                <div className="font-bold flex items-center justify-between gap-1">
                                  <span>Devolvida ao ADM ({order.devolvidoAoAdmPor || 'Técnico'})</span>
                                  {canManageWorkflow && onResolveReturnToAdm && (
                                    <button
                                      type="button"
                                      onClick={() => onResolveReturnToAdm(order)}
                                      className="px-1.5 py-0.5 rounded bg-rose-700 hover:bg-rose-800 text-white font-bold shrink-0"
                                      title="Escrever retorno para o técnico e encerrar devolução"
                                    >
                                      Responder
                                    </button>
                                  )}
                                </div>
                                {order.devolvidoAoAdmMotivo && (
                                  <div className="line-clamp-2">{order.devolvidoAoAdmMotivo}</div>
                                )}
                              </div>
                            )}
                            {order.solicitacaoAbertura && (
                              <div className="px-2 py-1 rounded bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-200 space-y-1">
                                <div className="font-bold">
                                  Pediu liberação: {order.solicitacaoAberturaPor || 'Técnico'}
                                </div>
                                {order.solicitacaoAberturaMotivo && (
                                  <div className="line-clamp-2">{order.solicitacaoAberturaMotivo}</div>
                                )}
                                {canManageWorkflow && onRespondOpenRequest && (
                                  <div className="flex items-center gap-1.5 pt-0.5">
                                    <button
                                      type="button"
                                      onClick={() => onRespondOpenRequest(order, true)}
                                      className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                                      title="Liberar OS para o técnico iniciar o serviço"
                                    >
                                      Liberar OS
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onRespondOpenRequest(order, false)}
                                      className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold"
                                      title="Recusar pedido e informar o motivo ao técnico"
                                    >
                                      Recusar
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                            {isOrderBlocked(order) && (
                              <div className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200">
                                <strong>Bloqueada:</strong> {order.bloqueadoMotivo || 'Motivo não informado'}
                              </div>
                            )}
                            {!isOrderBlocked(order) && isLegacyEvaluationOrder(order) && (
                              <div className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200">
                                <strong>Avaliação Antiga / Outro Téc.:</strong>{' '}
                                {order.avaliacaoAntigaNota || 'Segregada da fila ativa'}
                              </div>
                            )}
                            {hasReopenRequest(order) && (
                              <div className="px-2 py-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-1">
                                <span>Pediu reabertura</span>
                                {onDismissReopenRequest && (
                                  <button
                                    type="button"
                                    onClick={() => onDismissReopenRequest(order)}
                                    className="underline font-bold"
                                  >
                                    Dispensar
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Edição Rápida Inline no Cartão (Etapa Operacional + Técnico) */}
                        {canEdit && !isEditingInline && (
                          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <select
                              value={stage}
                              onChange={(e) =>
                                onInlineUpdate?.(order.id, {
                                  etapaOperacional: e.target.value as OperationalStage,
                                })
                              }
                              aria-label="Etapa operacional"
                              title="Alterar etapa operacional"
                              className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                            >
                              {OPERATIONAL_STAGES.map((st) => (
                                <option key={st.value} value={st.value}>
                                  {st.label}
                                </option>
                              ))}
                            </select>

                            <select
                              value={order.tecnicoResponsavel || ''}
                              onChange={(e) =>
                                onInlineUpdate?.(order.id, {
                                  tecnicoResponsavel: e.target.value,
                                  ...(e.target.value && order.autorizadoTecnico === undefined
                                    ? { autorizadoTecnico: true }
                                    : {}),
                                })
                              }
                              aria-label="Técnico responsável"
                              title="Atribuir técnico responsável"
                              className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                            >
                              <option value="">Sem técnico</option>
                              {allTechNames.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {/* Painel de Edição Direta dentro do Cartão (sem precisar abrir a ficha) */}
                        {canEdit && isEditingInline && inlineDraft && (
                          <div className="pt-2 border-t border-blue-200 dark:border-blue-800 space-y-2 text-[11px]">
                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  OS Orçamento
                                </label>
                                <input
                                  type="text"
                                  value={inlineDraft.osOrcamento}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, osOrcamento: e.target.value } : d
                                    )
                                  }
                                  placeholder="Nº OS"
                                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  OS Reprocesso
                                </label>
                                <input
                                  type="text"
                                  value={inlineDraft.osReprocesso}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, osReprocesso: e.target.value } : d
                                    )
                                  }
                                  placeholder="Nº Reproc."
                                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Situação
                                </label>
                                <select
                                  value={inlineDraft.situacaoAtual}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, situacaoAtual: e.target.value } : d
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  {situacaoOptions.map((sit) => (
                                    <option key={sit} value={sit}>
                                      {sit}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Parecer Técnico
                                </label>
                                <select
                                  value={inlineDraft.parecerTecnico}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, parecerTecnico: e.target.value } : d
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  <option value="">Sem parecer</option>
                                  {parecerOptions.map((p) => (
                                    <option key={p} value={p}>
                                      {p}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {situationRequiresPauseReason(inlineDraft.situacaoAtual) && (
                              <div className="grid grid-cols-2 gap-1.5">
                                <div>
                                  <label className="block text-[10px] font-semibold text-orange-700 dark:text-orange-300 mb-0.5">
                                    Motivo Parada
                                  </label>
                                  <select
                                    value={inlineDraft.motivoParada || 'PECA'}
                                    onChange={(e) =>
                                      setInlineDraft((d) =>
                                        d
                                          ? {
                                              ...d,
                                              motivoParada: e.target.value as OrderPauseReason,
                                            }
                                          : d
                                      )
                                    }
                                    className="w-full px-1.5 py-1 rounded border border-orange-300 dark:border-orange-700 bg-orange-50/50 dark:bg-orange-950/30 text-[10px] font-semibold"
                                  >
                                    {ORDER_PAUSE_REASONS.map((r) => (
                                      <option key={r.value} value={r.value}>
                                        {r.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-orange-700 dark:text-orange-300 mb-0.5">
                                    Peça Aguardada
                                  </label>
                                  <input
                                    type="text"
                                    value={inlineDraft.motivoParadaPecaNome}
                                    onChange={(e) =>
                                      setInlineDraft((d) =>
                                        d ? { ...d, motivoParadaPecaNome: e.target.value } : d
                                      )
                                    }
                                    placeholder="Ex: Compressor"
                                    className="w-full px-2 py-1 rounded border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-[10px]"
                                  />
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Prioridade
                                </label>
                                <select
                                  value={inlineDraft.prioridade}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d
                                        ? { ...d, prioridade: e.target.value as OrderPriority }
                                        : d
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  {ORDER_PRIORITIES.map((p) => (
                                    <option key={p.value} value={p.value}>
                                      {p.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Mover p/ Coluna
                                </label>
                                <select
                                  value={inlineDraft.targetColumn}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d
                                        ? {
                                            ...d,
                                            targetColumn: e.target.value as AdminKanbanColumnKey,
                                          }
                                        : d
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  {COLUMNS.map((c) => (
                                    <option key={c.key} value={c.key}>
                                      {c.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {customTabs.length > 0 && (
                              <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                  Aba Personalizada
                                </label>
                                <select
                                  value={inlineDraft.customTabId}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, customTabId: e.target.value } : d
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  <option value="">Sem aba personalizada</option>
                                  {customTabs.map((ct) => (
                                    <option key={ct.id} value={ct.id}>
                                      {ct.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Agenda do Técnico (Data)
                              </label>
                              <div className="flex items-center gap-1">
                                <input
                                  type="date"
                                  value={inlineDraft.prioridadeDiaData}
                                  onChange={(e) =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, prioridadeDiaData: e.target.value } : d
                                    )
                                  }
                                  className="flex-1 px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[10px] text-slate-900 dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, prioridadeDiaData: todayIso } : d
                                    )
                                  }
                                  className={`px-1.5 py-1 rounded border text-[10px] font-semibold ${
                                    inlineDraft.prioridadeDiaData === todayIso
                                      ? 'bg-blue-600 text-white border-blue-600'
                                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  Hoje
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInlineDraft((d) =>
                                      d ? { ...d, prioridadeDiaData: tomorrowIso } : d
                                    )
                                  }
                                  className={`px-1.5 py-1 rounded border text-[10px] font-semibold ${
                                    inlineDraft.prioridadeDiaData === tomorrowIso
                                      ? 'bg-blue-600 text-white border-blue-600'
                                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  Amanhã
                                </button>
                                {inlineDraft.prioridadeDiaData && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInlineDraft((d) =>
                                        d ? { ...d, prioridadeDiaData: '' } : d
                                      )
                                    }
                                    className="p-1 rounded border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-rose-600"
                                    title="Limpar data"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Observação
                              </label>
                              <textarea
                                rows={2}
                                value={inlineDraft.observacoes}
                                onChange={(e) =>
                                  setInlineDraft((d) =>
                                    d ? { ...d, observacoes: e.target.value } : d
                                  )
                                }
                                placeholder="Observação rápida..."
                                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-900 dark:text-slate-100"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineEditOrderId(null);
                                  setInlineDraft(null);
                                  onOpenOrder(order);
                                }}
                                className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-0.5"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Ficha completa
                              </button>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInlineEditOrderId(null);
                                    setInlineDraft(null);
                                  }}
                                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveInlineEdit(order)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold"
                                >
                                  <Save className="w-3 h-3" />
                                  Salvar
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {!canEdit && (
                          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <span className="inline-flex items-center gap-1">
                              <Wrench className="w-3 h-3" />
                              {getOperationalStageLabel(stage)}
                            </span>
                            <span className="truncate">{order.tecnicoResponsavel || 'Sem técnico'}</span>
                          </div>
                        )}

                        {/* Rodapé de ações administrativas diretas */}
                        <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            {canEdit && onInlineUpdate && (
                              <button
                                type="button"
                                onClick={() => handleOpenInlineEdit(order)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold transition-colors ${
                                  isEditingInline
                                    ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                                }`}
                                title="Editar OS rapidamente direto neste cartão"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                {isEditingInline ? 'Editando' : 'Editar'}
                              </button>
                            )}

                            {canEdit && onOpenPriorityDispatch && (
                              <button
                                type="button"
                                onClick={() => onOpenPriorityDispatch([order])}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-colors ${
                                  scheduledDate
                                    ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-100'
                                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-blue-50'
                                }`}
                                title="Agendar dia e técnico para esta OS"
                              >
                                <Calendar className="w-3 h-3" />
                                Agendar
                              </button>
                            )}

                            {canEdit && onAuthorizeOrder && !isOrderSegregatedInOficina(order) && (
                              <button
                                type="button"
                                onClick={() => onAuthorizeOrder(order, !isAuthorized)}
                                className={`p-1 rounded-md text-[10px] font-bold border transition-colors ${
                                  isAuthorized
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100'
                                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-blue-50'
                                }`}
                                title={
                                  isAuthorized
                                    ? `Liberada p/ técnico${order.autorizadoPor ? ` por ${order.autorizadoPor}` : ''} — clique para voltar a somente consulta`
                                    : 'Somente consulta para técnico — clique para liberar execução'
                                }
                              >
                                {isAuthorized ? (
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <KeyRound className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5">
                            {(order.anexos?.length || 0) > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 font-mono mr-0.5 tabular-nums"
                                title={`${order.anexos?.length || 0} anexo(s)`}
                              >
                                <Paperclip className="w-3 h-3" />
                                {order.anexos?.length || 0}
                              </span>
                            )}

                            {col.key === 'PARADA_PECA' && canEdit && (
                              <button
                                type="button"
                                disabled={releasingOrderId === order.id}
                                onClick={() => onReleasePart(order)}
                                className="p-1 rounded-md bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-200 hover:bg-orange-200"
                                title="Liberar peça e retomar"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {col.key !== 'CONFERENCIA' &&
                              col.key !== 'CONFERIDO' &&
                              col.key !== 'BLOQUEADO' &&
                              canEdit &&
                              onSendToOfficeConference && (
                                <button
                                  type="button"
                                  onClick={() => onSendToOfficeConference(order)}
                                  className="p-1 rounded-md text-slate-400 hover:text-cyan-600 hover:bg-cyan-50 dark:hover:bg-cyan-950/40"
                                  title="Enviar para Conferência"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                </button>
                              )}

                            {col.key === 'CONFERENCIA' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenQuickConference(order)}
                                  className="p-1 rounded-md bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-200 hover:bg-purple-200"
                                  title="Conferência rápida"
                                >
                                  <FileCheck2 className="w-3.5 h-3.5" />
                                </button>
                                {canEdit && onMarkConferido && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkConferido(order)}
                                    className="p-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-200"
                                    title="Marcar como Conferido"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canReturnToTech && onReturnToTech && (
                                  <button
                                    type="button"
                                    onClick={() => onReturnToTech(order)}
                                    className="p-1 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-200 hover:bg-rose-200"
                                    title="Devolver p/ Ajuste (Técnico)"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}

                            {col.key === 'CONFERIDO' && canConclude && onConclude && (
                              <button
                                type="button"
                                onClick={() => onConclude(order)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold"
                                title="Concluir OS definitivamente"
                              >
                                <ArrowRight className="w-3 h-3" />
                                Concluir
                              </button>
                            )}

                            {col.key === 'BLOQUEADO' && canEdit && onUnblockOrders ? (
                              <button
                                type="button"
                                onClick={() => onUnblockOrders([order])}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold"
                                title="Desbloquear OS"
                              >
                                <Unlock className="w-3 h-3" />
                                Desbloquear
                              </button>
                            ) : canEdit && onBlockOrders && col.key !== 'BLOQUEADO' ? (
                              <button
                                type="button"
                                onClick={() => onBlockOrders([order])}
                                className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Bloquear OS"
                              >
                                <Lock className="w-3.5 h-3.5" />
                              </button>
                            ) : null}

                            {onOpenRgHistory && order.rg && (
                              <button
                                type="button"
                                onClick={() => onOpenRgHistory(order.rg, order.id)}
                                className="p-1 rounded-md text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                                title="Histórico do RG"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {onPrintOrders && (
                              <button
                                type="button"
                                onClick={() => onPrintOrders([order])}
                                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Imprimir OS"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {onOpenQuickView && (
                              <button
                                type="button"
                                onClick={() => onOpenQuickView([order])}
                                className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                title="Visualizar resumo em tela cheia"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onOpenOrder(order)}
                              className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title="Abrir Ficha Completa (Estilo Kanban)"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>

                            {canDelete && onDeleteOrder && (
                              <button
                                type="button"
                                onClick={() => onDeleteOrder(order.id)}
                                className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Excluir OS"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Botão discreto no rodapé da coluna para criar OS diretamente ali */}
                {canCreate && onQuickCreateOrder && col.key !== 'BLOQUEADO' && !isColumnQuickAddOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setColumnQuickAddKey(col.key);
                      setColumnQuickAddRg('');
                      setColumnQuickAddOs('');
                      setColumnQuickAddModelo('');
                      setColumnQuickAddDate('');
                    }}
                    className="w-full py-1.5 px-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-white dark:hover:bg-slate-900 transition-colors inline-flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nova OS aqui
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
