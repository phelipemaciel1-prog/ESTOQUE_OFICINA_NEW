import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  FileCheck2,
  Flame,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  PackageCheck,
  Paperclip,
  RotateCcw,
  Search,
  ShieldCheck,
  Unlock,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import {
  OPERATIONAL_STAGES,
  type OperationalStage,
  type ServiceOrder,
  compareOrdersByPriorityAndAge,
  getOperationalStageLabel,
  getOrderBallOwner,
  getOrderOpenDays,
  getOrderOverdueDays,
  getTechPrioritySealMeta,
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
} from '../types';

export type AdminKanbanColumnKey =
  | 'ENTRADA'
  | 'AVALIADA_OS'
  | 'PARADA_PECA'
  | 'EM_REPARO'
  | 'CONFERENCIA'
  | 'CONFERIDO'
  | 'BLOQUEADO';

interface OficinaKanbanBoardProps {
  orders: ServiceOrder[];
  slaLimitDays: number;
  canEdit: boolean;
  canConclude: boolean;
  canReturnToTech?: boolean;
  canManageTechRequests?: boolean;
  technicianOptions?: string[];
  releasingOrderId?: string | null;
  onOpenOrder: (order: ServiceOrder) => void;
  onOpenQuickConference: (order: ServiceOrder) => void;
  onOpenQuickView?: (selectedOrders: ServiceOrder[]) => void;
  onMarkConferido?: (order: ServiceOrder) => void;
  onUnmarkConferido?: (order: ServiceOrder) => void;
  onConclude?: (order: ServiceOrder) => void;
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

function classifyAdminKanbanColumn(order: ServiceOrder): AdminKanbanColumnKey {
  if (isOrderSegregatedInOficina(order)) return 'BLOQUEADO';
  if (isOrderChecked(order)) return 'CONFERIDO';
  if (isOrderAwaitingConference(order)) return 'CONFERENCIA';
  if (
    isOrderWaitingTrocaPecaApproval(order) ||
    Boolean(order.devolvidoAoAdm) ||
    Boolean(order.solicitacaoAbertura) ||
    isAwaitingOsReprocessoOrder(order) ||
    isBudgetClosedInCold(order)
  ) {
    return 'AVALIADA_OS';
  }
  if (isOrderAwaitingParts(order)) return 'PARADA_PECA';
  const sit = String(order.situacaoAtual || order.statusOS || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (sit.includes('PARAD')) return 'PARADA_PECA';
  if (
    isAwaitingReprocessoOrder(order) ||
    isAwaitingHigienizacaoOrder(order) ||
    sit.includes('CONSERTO') ||
    sit.includes('REPARO') ||
    sit.includes('REPROCESSO') ||
    sit.includes('HIGIENIZ') ||
    sit.includes('TESTE') ||
    sit.includes('EMBALAGEM')
  ) {
    return 'EM_REPARO';
  }
  const hasParecer = !isPlaceholderParecer(order.parecerTecnico);
  const hasOs = Boolean(String(order.osOrcamento || '').trim());
  if (hasParecer && !hasOs) return 'AVALIADA_OS';
  if (hasParecer && hasOs) return 'EM_REPARO';
  return 'ENTRADA';
}

export const OficinaKanbanBoard: React.FC<OficinaKanbanBoardProps> = ({
  orders,
  slaLimitDays,
  canEdit,
  canConclude,
  canReturnToTech = false,
  canManageTechRequests,
  technicianOptions = [],
  releasingOrderId,
  onOpenOrder,
  onOpenQuickConference,
  onOpenQuickView,
  onMarkConferido,
  onUnmarkConferido,
  onConclude,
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
      if (quickFilter === 'UNAUTHORIZED' && (isOrderAuthorizedForTechnician(o) || isOrderSegregatedInOficina(o))) {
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
        onInlineUpdate(order.id, {
          bloqueado: false,
          bloqueadoMotivo: '',
          bloqueadoPor: '',
          bloqueadoEm: '',
          avaliacaoAntiga: false,
          avaliacaoAntigaPor: '',
          avaliacaoAntigaEm: '',
          avaliacaoAntigaNota: '',
          motivoParada: '',
          motivoParadaDetalhe: '',
          motivoParadaPecaNome: '',
          customTabId: '',
          conferido: true,
          situacaoAtual: 'CONFERIDO',
          statusOS: 'CONFERIDO',
          aguardandoConferenciaPor: '',
          aguardandoConferenciaEm: '',
          aguardandoConferenciaObs: '',
          aguardandoConferenciaOrigem: '',
        });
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

    const baseReset: Partial<ServiceOrder> = {
      customTabId: '',
      ...(currentCol === 'BLOQUEADO'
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
      ...(currentCol === 'CONFERIDO'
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

    if (targetCol === 'ENTRADA') {
      onInlineUpdate(order.id, {
        ...baseReset,
        ...clearPausePatch,
        situacaoAtual: 'AGUARDANDO AVALIAÇÃO',
        statusOS: 'AGUARDANDO AVALIAÇÃO',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
        etapaOperacional: 'AVALIACAO',
      });
    } else if (targetCol === 'PARADA_PECA') {
      onInlineUpdate(order.id, {
        ...baseReset,
        situacaoAtual: 'AGUARDANDO PEÇA',
        statusOS: 'AGUARDANDO PEÇA',
        motivoParada: 'PECA',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
      });
    } else if (targetCol === 'EM_REPARO') {
      onInlineUpdate(order.id, {
        ...baseReset,
        ...clearPausePatch,
        situacaoAtual: 'EM CONSERTO',
        statusOS: 'EM CONSERTO',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
        etapaOperacional: resolveOrderOperationalStage(order) || 'REPARO',
      });
    } else if (targetCol === 'CONFERENCIA') {
      onInlineUpdate(order.id, {
        ...baseReset,
        ...clearPausePatch,
        situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
        statusOS: 'AGUARDANDO CONFERÊNCIA',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
      });
    } else if (targetCol === 'AVALIADA_OS') {
      onInlineUpdate(order.id, {
        ...baseReset,
        ...clearPausePatch,
        situacaoAtual: 'EM ANÁLISE',
        statusOS: 'EM ANÁLISE',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
      });
    }
  };

  return (
    <div className="space-y-3">
      {/* Barra de filtros do Kanban Administrativo */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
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
          <div className="relative flex-1 sm:w-64 min-w-[180px]">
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
        </div>
      </div>

      {/* Ações em lote quando houver cards marcados */}
      {selectedOrders.length > 0 && (
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-blue-900 dark:text-blue-200 tabular-nums">
            {selectedOrders.length} OS selecionada(s) no Kanban
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenQuickView && (
              <button
                type="button"
                onClick={() => onOpenQuickView(selectedOrders)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                <Layers className="w-3.5 h-3.5" />
                Abrir Detalhe em Tela Cheia ({selectedOrders.length})
              </button>
            )}
            {canEdit && onOpenPriorityDispatch && (
              <button
                type="button"
                onClick={() => onOpenPriorityDispatch(selectedOrders)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
              >
                <Flame className="w-3.5 h-3.5" />
                Definir Prioridade
              </button>
            )}
            {canEdit && onBlockOrders && (
              <button
                type="button"
                onClick={() => onBlockOrders(selectedOrders)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold"
              >
                <Ban className="w-3.5 h-3.5" />
                Bloquear
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-white dark:hover:bg-slate-800"
            >
              Limpar seleção
            </button>
          </div>
        </div>
      )}

      {/* Dica de arrastar / editar */}
      {canEdit && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
          Arraste cartões entre colunas para mover a etapa, use os seletores rápidos no cartão ou clique em <strong>Editar OS</strong> para abrir a ficha completa.
        </p>
      )}

      {/* Colunas do Kanban (Scroll horizontal limpo) */}
      <div className="flex gap-3 overflow-x-auto pb-3 items-start">
        {COLUMNS.map((col) => {
          const items = columnsMap[col.key] || [];
          const isDropTarget = dragOverColumn === col.key;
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
              className={`w-[300px] sm:w-[320px] shrink-0 rounded-xl border flex flex-col max-h-[76vh] transition-colors ${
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
                  <span className={`text-xs font-mono font-extrabold tabular-nums ${col.countClass}`}>
                    {items.length}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {col.subtitle}
                </p>
              </div>

              {/* Lista de cartões */}
              <div className="p-2 space-y-2 overflow-y-auto flex-1">
                {items.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[11px] text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                    {col.emptyHint}
                  </div>
                ) : (
                  items.map((order) => {
                    const isSelected = selectedIds.includes(order.id);
                    const isUrgent = isTechPriorityOrder(order) || order.prioridade === 'URGENTE';
                    const sealMeta = isTechPriorityOrder(order) ? getTechPrioritySealMeta(order) : null;
                    const overdueDays = getOrderOverdueDays(order);
                    const openDays = getOrderOpenDays(order.dataAvaliacao);
                    const unreadCount = getUnreadNotesCountForSide(order, 'OFFICE');
                    const isAuthorized = isOrderAuthorizedForTechnician(order);
                    const isWaitingTroca = isOrderWaitingTrocaPecaApproval(order);
                    const stage = resolveOrderOperationalStage(order);
                    const todayPriority = isPriorityOfToday(order);

                    return (
                      <div
                        key={order.id}
                        draggable={canEdit}
                        onDragStart={(e) => {
                          if (!canEdit) return;
                          e.dataTransfer.setData('text/plain', order.id);
                          setDraggingOrderId(order.id);
                        }}
                        onDragEnd={() => {
                          setDraggingOrderId(null);
                          setDragOverColumn(null);
                        }}
                        className={`rounded-lg border p-2.5 bg-white dark:bg-slate-950 shadow-xs space-y-2 transition-colors ${
                          order.devolvidoAoAdm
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
                        </div>

                        {/* Alertas operacionais críticos (sem poluição visual) */}
                        {(sealMeta || todayPriority || isWaitingTroca || order.devolvidoAoAdm || order.solicitacaoAbertura || isOrderSegregatedInOficina(order) || hasReopenRequest(order)) && (
                          <div className="space-y-1 text-[10px]">
                            {(sealMeta || todayPriority) && (
                              <div className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-semibold">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="inline-flex items-center gap-1">
                                    <Flame className="w-3 h-3 shrink-0" />
                                    {sealMeta ? sealMeta.label : 'PRIORIDADE DO DIA'}
                                  </span>
                                  {order.prioridadeDiaData && (
                                    <span className="font-mono">{order.prioridadeDiaData.split('-').reverse().join('/')}</span>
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

                        {/* Edição Rápida Inline no Cartão (Etapa Operacional + Técnico + Autorização) */}
                        {canEdit && (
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

                        {!canEdit && (
                          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <span className="inline-flex items-center gap-1">
                              <Wrench className="w-3 h-3" />
                              {getOperationalStageLabel(stage)}
                            </span>
                            <span className="truncate">{order.tecnicoResponsavel || 'Sem técnico'}</span>
                          </div>
                        )}

                        {/* Rodapé de ações administrativas */}
                        <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenOrder(order)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold"
                              title="Abrir ficha completa para edição"
                            >
                              <Edit3 className="w-3 h-3" />
                              Editar OS
                            </button>

                            {canEdit && onAuthorizeOrder && !isOrderSegregatedInOficina(order) && (
                              <button
                                type="button"
                                onClick={() => onAuthorizeOrder(order, !isAuthorized)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-colors ${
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
                                  <>
                                    <ShieldCheck className="w-3 h-3" />
                                    Liberada
                                  </>
                                ) : (
                                  <>
                                    <KeyRound className="w-3 h-3" />
                                    Liberar p/ Téc.
                                  </>
                                )}
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            {(order.anexos?.length || 0) > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 font-mono mr-0.5"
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
                                Concluir OS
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
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
