import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FileCheck2,
  Flame,
  Layers,
  MessageSquare,
  PackageCheck,
  Paperclip,
  RotateCcw,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import {
  type OficinaKanbanColumnKey,
  type ServiceOrder,
  compareOrdersByPriorityAndAge,
  getOficinaKanbanColumn,
  getOrderBallOwner,
  getOrderConferenceOrigin,
  getOrderOpenDays,
  getOrderOverdueDays,
  getOrderReadinessChecklist,
  getTechPrioritySealMeta,
  getUnreadNotesCountForSide,
  hasReopenRequest,
  isBudgetClosedInCold,
  isLegacyEvaluationOrder,
  isOrderBlocked,
  isOrderChecked,
  isOrderCompleted,
  isTechPriorityOrder,
} from '../types';

interface OficinaKanbanBoardProps {
  orders: ServiceOrder[];
  slaLimitDays: number;
  canEdit: boolean;
  canConclude: boolean;
  canReturnToTech?: boolean;
  releasingOrderId?: string | null;
  onOpenOrder: (order: ServiceOrder) => void;
  onOpenQuickConference: (order: ServiceOrder) => void;
  onOpenQuickView?: (selectedOrders: ServiceOrder[]) => void;
  onMarkConferido?: (order: ServiceOrder) => void;
  onReturnToTech?: (order: ServiceOrder) => void;
  onDismissReopenRequest?: (order: ServiceOrder) => void;
  onReleasePart: (order: ServiceOrder) => void;
}

const COLUMNS: Array<{
  key: OficinaKanbanColumnKey;
  title: string;
  ballLabel: string;
  ballSide: 'OFFICE' | 'TECH';
  headerAccent: string;
  countClass: string;
  emptyHint: string;
}> = [
  {
    key: 'ENTRADA',
    title: '1. Entrada / Avaliar',
    ballLabel: 'Bola: Técnico',
    ballSide: 'TECH',
    headerAccent: 'border-b-slate-300 dark:border-b-slate-700',
    countClass: 'text-slate-700 dark:text-slate-200',
    emptyHint: 'Nenhum equipamento aguardando avaliação inicial.',
  },
  {
    key: 'AVALIADA_OS',
    title: '2. Avaliada · Gerar OS',
    ballLabel: 'Bola: Escritório',
    ballSide: 'OFFICE',
    headerAccent: 'border-b-amber-400 dark:border-b-amber-600',
    countClass: 'text-amber-700 dark:text-amber-300',
    emptyHint: 'Todas as OS avaliadas já têm número/envio encaminhado.',
  },
  {
    key: 'PARADA_PECA',
    title: '3. Parada / Peça',
    ballLabel: 'Bola: Escritório',
    ballSide: 'OFFICE',
    headerAccent: 'border-b-orange-400 dark:border-b-orange-600',
    countClass: 'text-orange-700 dark:text-orange-300',
    emptyHint: 'Nenhuma OS parada aguardando peça ou retorno.',
  },
  {
    key: 'EM_REPARO',
    title: '4. Em Reparo / Bancada',
    ballLabel: 'Bola: Técnico',
    ballSide: 'TECH',
    headerAccent: 'border-b-blue-500 dark:border-b-blue-500',
    countClass: 'text-blue-700 dark:text-blue-300',
    emptyHint: 'Nenhuma OS ativa em reparo na bancada.',
  },
  {
    key: 'CONFERENCIA',
    title: '5. Aguardando Conferência',
    ballLabel: 'Bola: Escritório',
    ballSide: 'OFFICE',
    headerAccent: 'border-b-purple-500 dark:border-b-purple-500',
    countClass: 'text-purple-700 dark:text-purple-300',
    emptyHint: 'Nenhuma OS finalizada pelo técnico aguardando conferência.',
  },
];

export const OficinaKanbanBoard: React.FC<OficinaKanbanBoardProps> = ({
  orders,
  slaLimitDays,
  canEdit,
  canReturnToTech = false,
  releasingOrderId,
  onOpenOrder,
  onOpenQuickConference,
  onOpenQuickView,
  onMarkConferido,
  onReturnToTech,
  onDismissReopenRequest,
  onReleasePart,
}) => {
  const [search, setSearch] = useState('');
  const [ballFilter, setBallFilter] = useState<'ALL' | 'OFFICE' | 'TECH' | 'UNREAD'>('ALL');
  const [techFilter, setTechFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isOrderChecked(o) &&
          !isLegacyEvaluationOrder(o) &&
          !isBudgetClosedInCold(o)
      ),
    [orders]
  );

  const technicianNames = useMemo(() => {
    const names = new Set<string>();
    for (const o of activeOrders) {
      const t = String(o.tecnicoResponsavel || o.bancadaIniciadaPor || '').trim();
      if (t) names.add(t);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [activeOrders]);

  const counts = useMemo(() => {
    let office = 0;
    let tech = 0;
    let unread = 0;
    for (const o of activeOrders) {
      if (getOrderBallOwner(o) === 'OFFICE') office += 1;
      else tech += 1;
      if (getUnreadNotesCountForSide(o, 'OFFICE') > 0) unread += 1;
    }
    return { all: activeOrders.length, office, tech, unread };
  }, [activeOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeOrders.filter((o) => {
      if (ballFilter === 'OFFICE' && getOrderBallOwner(o) !== 'OFFICE') return false;
      if (ballFilter === 'TECH' && getOrderBallOwner(o) !== 'TECH') return false;
      if (ballFilter === 'UNREAD' && getUnreadNotesCountForSide(o, 'OFFICE') === 0) return false;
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
        String(o.tecnicoResponsavel || '').toLowerCase().includes(q) ||
        String(o.motivoParadaPecaNome || '').toLowerCase().includes(q)
      );
    });
  }, [activeOrders, search, ballFilter, techFilter]);

  const columnsMap = useMemo(() => {
    const map: Record<OficinaKanbanColumnKey, ServiceOrder[]> = {
      ENTRADA: [],
      AVALIADA_OS: [],
      PARADA_PECA: [],
      EM_REPARO: [],
      CONFERENCIA: [],
    };
    for (const o of filteredOrders) {
      const col = getOficinaKanbanColumn(o);
      map[col].push(o);
    }
    for (const key of Object.keys(map) as OficinaKanbanColumnKey[]) {
      map[key].sort(compareOrdersByPriorityAndAge);
    }
    return map;
  }, [filteredOrders]);

  const selectedOrders = useMemo(() => {
    const idSet = new Set(selectedIds);
    return filteredOrders.filter((o) => idSet.has(o.id));
  }, [filteredOrders, selectedIds]);

  const toggleSelectOrder = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div className="space-y-3">
      {/* Barra de filtros do Quadro */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setBallFilter('ALL')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              ballFilter === 'ALL'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Todas ({counts.all})
          </button>
          <button
            type="button"
            onClick={() => setBallFilter('OFFICE')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              ballFilter === 'OFFICE'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Depende de mim ({counts.office})
          </button>
          <button
            type="button"
            onClick={() => setBallFilter('TECH')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              ballFilter === 'TECH'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Com o Técnico ({counts.tech})
          </button>
          {counts.unread > 0 && (
            <button
              type="button"
              onClick={() => setBallFilter('UNREAD')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                ballFilter === 'UNREAD'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Recados ({counts.unread})</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-none justify-end">
          {technicianNames.length > 0 && (
            <select
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <option value="">Todos os técnicos</option>
              {technicianNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <div className="relative min-w-[200px] flex-1 sm:flex-none">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar RG, OS, modelo, peça..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Barra de seleção do Quadro para Modo Kanban */}
      {selectedOrders.length > 0 && (
        <div className="bg-indigo-950 text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-bold">
            <Layers className="w-4 h-4 text-amber-400" />
            <span>
              {selectedOrders.length}{' '}
              {selectedOrders.length === 1 ? 'OS selecionada no quadro' : 'OS selecionadas no quadro'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenQuickView && (
              <button
                type="button"
                onClick={() => onOpenQuickView(selectedOrders)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Abrir Modo Kanban ({selectedOrders.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold"
            >
              Limpar seleção
            </button>
          </div>
        </div>
      )}

      {/* Colunas Kanban */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3 items-start">
        {COLUMNS.map((col) => {
          const items = columnsMap[col.key];
          const allColSelected =
            items.length > 0 && items.every((o) => selectedIds.includes(o.id));
          return (
            <section
              key={col.key}
              className="bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col max-h-[74vh]"
            >
              <header className={`px-3 py-2.5 border-b-2 ${col.headerAccent} bg-white dark:bg-slate-900 rounded-t-xl`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {items.length > 0 && (
                      <input
                        type="checkbox"
                        checked={allColSelected}
                        onChange={() => {
                          const ids = items.map((o) => o.id);
                          if (allColSelected) {
                            const idSet = new Set(ids);
                            setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
                          } else {
                            setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])));
                          }
                        }}
                        title="Selecionar toda a coluna"
                        className="accent-indigo-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                      />
                    )}
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {col.title}
                    </h3>
                  </div>
                  <span className={`font-mono tabular-nums text-xs font-bold ${col.countClass}`}>
                    {items.length}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {col.ballLabel}
                </div>
              </header>

              <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                {items.length === 0 ? (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center py-6 px-2">
                    {col.emptyHint}
                  </p>
                ) : (
                  items.map((order) => {
                    const openDays = getOrderOpenDays(order.dataAvaliacao) ?? 0;
                    const overdueDays = getOrderOverdueDays(order);
                    const isOverdue = overdueDays > 0 || openDays >= slaLimitDays;
                    const unread = getUnreadNotesCountForSide(order, 'OFFICE');
                    const readiness = getOrderReadinessChecklist(order);
                    const seal = isTechPriorityOrder(order) ? getTechPrioritySealMeta(order) : null;
                    const isReleasing = releasingOrderId === order.id;
                    const isOfficeConf =
                      col.key === 'CONFERENCIA' && getOrderConferenceOrigin(order) === 'ESCRITORIO';
                    const isTechConf =
                      col.key === 'CONFERENCIA' && !isOfficeConf;
                    const reopenReq = hasReopenRequest(order);

                    const isSelected = selectedIds.includes(order.id);
                    return (
                      <article
                        key={order.id}
                        className={`bg-white dark:bg-slate-900 border rounded-xl p-3 space-y-2 transition-colors ${
                          isSelected
                            ? 'ring-2 ring-indigo-500 border-indigo-500'
                            : reopenReq
                            ? 'border-amber-400 dark:border-amber-600 ring-1 ring-amber-300 dark:ring-amber-700'
                            : isOfficeConf
                            ? 'border-cyan-300 dark:border-cyan-700 border-l-4 border-l-cyan-500 hover:border-cyan-500'
                            : isTechConf
                            ? 'border-purple-300 dark:border-purple-700 border-l-4 border-l-purple-500 hover:border-purple-500'
                            : 'border-slate-200 dark:border-slate-700/90 hover:border-blue-400 dark:hover:border-blue-600'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOrder(order.id)}
                              title="Selecionar para Modo Kanban"
                              className="mt-0.5 accent-indigo-600 w-3.5 h-3.5 cursor-pointer shrink-0"
                            />
                            <button
                              type="button"
                              onClick={() => onOpenOrder(order)}
                              className="text-left min-w-0 flex-1 group"
                            >
                              <div className="font-mono font-bold text-xs text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                                RG {order.rg || 'Sem RG'}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                {[order.marca, order.modelo].filter(Boolean).join(' · ') || 'Equipamento'}
                              </div>
                            </button>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                              {order.osOrcamento ? `OS ${order.osOrcamento}` : 'Sem OS'}
                            </div>
                            <div
                              className={`text-[10px] font-mono tabular-nums ${
                                isOverdue
                                  ? 'text-rose-600 dark:text-rose-400 font-bold'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {openDays}d aberto
                            </div>
                          </div>
                        </div>

                        {/* Metadata limpa sem pill sandwich */}
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span>{order.cdd || 'Sem CDD'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[140px]">
                            {order.tecnicoResponsavel || 'Sem técnico'}
                          </span>
                        </div>

                        {seal && (
                          <div className={`text-[11px] font-bold flex items-center gap-1 ${seal.titleClass}`}>
                            <Flame className="w-3.5 h-3.5 shrink-0" />
                            <span>{seal.label}</span>
                            {order.prioridadeTecnicoNome && (
                              <span className="font-normal text-slate-500 dark:text-slate-400 truncate">
                                · {order.prioridadeTecnicoNome}
                              </span>
                            )}
                          </div>
                        )}

                        {order.bancadaIniciadaEm && col.key === 'EM_REPARO' && (
                          <div className="text-[11px] text-blue-700 dark:text-blue-300 flex items-center gap-1 font-medium">
                            <Wrench className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              Na bancada: {order.bancadaIniciadaPor || order.tecnicoResponsavel}
                            </span>
                          </div>
                        )}

                        {order.pecaLiberadaNome && col.key === 'EM_REPARO' && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1 font-medium">
                            <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">Peça liberada: {order.pecaLiberadaNome}</span>
                          </div>
                        )}

                        {reopenReq && (
                          <div className="rounded-lg bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 px-2.5 py-2 text-[11px] text-amber-950 dark:text-amber-100 space-y-1.5">
                            <div className="font-bold flex items-center gap-1 text-amber-800 dark:text-amber-200">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                              <span className="truncate">
                                Reabertura solicitada
                                {order.solicitacaoReaberturaPor ? ` · ${order.solicitacaoReaberturaPor}` : ''}
                              </span>
                            </div>
                            {order.solicitacaoReaberturaMotivo && (
                              <div className="text-[10px] text-amber-900 dark:text-amber-200 line-clamp-2">
                                {order.solicitacaoReaberturaMotivo}
                              </div>
                            )}
                            {(canReturnToTech && onReturnToTech) || onDismissReopenRequest ? (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {canReturnToTech && onReturnToTech && (
                                  <button
                                    type="button"
                                    onClick={() => onReturnToTech(order)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                    <span>Devolver</span>
                                  </button>
                                )}
                                {onDismissReopenRequest && (
                                  <button
                                    type="button"
                                    onClick={() => onDismissReopenRequest(order)}
                                    className="px-2 py-0.5 rounded border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-[10px] font-semibold hover:bg-amber-100"
                                  >
                                    Dispensar
                                  </button>
                                )}
                              </div>
                            ) : null}
                          </div>
                        )}

                        {col.key === 'PARADA_PECA' && (
                          <div className="rounded-lg bg-orange-50/80 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/70 px-2.5 py-1.5 text-[11px] text-orange-900 dark:text-orange-200">
                            <div className="font-semibold flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0 text-orange-600 dark:text-orange-400" />
                              <span className="truncate">
                                {order.motivoParadaPecaNome || order.motivoParadaDetalhe || order.situacaoAtual || 'Aguardando peça'}
                              </span>
                            </div>
                          </div>
                        )}

                        {col.key === 'CONFERENCIA' && (
                          <div className="space-y-1">
                            <div
                              className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md inline-flex items-center gap-1 border ${
                                isOfficeConf
                                  ? 'bg-cyan-50 dark:bg-cyan-950/50 border-cyan-300 dark:border-cyan-700 text-cyan-800 dark:text-cyan-200'
                                  : 'bg-purple-50 dark:bg-purple-950/50 border-purple-300 dark:border-purple-700 text-purple-800 dark:text-purple-200'
                              }`}
                            >
                              <span>{isOfficeConf ? 'Escritório (PC)' : 'Técnico'}</span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center justify-between gap-1">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isOfficeConf
                                    ? 'text-cyan-700 dark:text-cyan-300'
                                    : 'text-purple-700 dark:text-purple-300'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                Prontidão {readiness.score}/{readiness.total}
                              </span>
                              {order.temperaturaFinal && (
                                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300 font-semibold">
                                  {order.temperaturaFinal}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Rodapé do card: anexos, recados e botão contextual */}
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Paperclip className="w-3 h-3" />
                              {order.anexos?.length || 0}
                            </span>
                            {unread > 0 ? (
                              <button
                                type="button"
                                onClick={() => onOpenOrder(order)}
                                className="inline-flex items-center gap-1 font-bold text-indigo-700 dark:text-indigo-300 hover:underline tabular-nums"
                              >
                                <MessageSquare className="w-3 h-3" />
                                {unread} novo{unread > 1 ? 's' : ''}
                              </button>
                            ) : (order.recados?.length || 0) > 0 ? (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <MessageSquare className="w-3 h-3" />
                                {order.recados?.length}
                              </span>
                            ) : null}
                            {isOverdue && (
                              <Clock className="w-3 h-3 text-rose-500" />
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {col.key === 'PARADA_PECA' && canEdit && (
                              <button
                                type="button"
                                disabled={isReleasing}
                                onClick={() => onReleasePart(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                <PackageCheck className="w-3 h-3" />
                                <span>{isReleasing ? 'Liberando...' : 'Peça Chegou'}</span>
                              </button>
                            )}
                            {col.key === 'CONFERENCIA' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenQuickConference(order)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                    isOfficeConf
                                      ? 'border-cyan-300 dark:border-cyan-700 bg-cyan-50 dark:bg-cyan-950/40 hover:bg-cyan-100 text-cyan-800 dark:text-cyan-200'
                                      : 'border-purple-300 dark:border-purple-700 bg-purple-50 dark:bg-purple-950/40 hover:bg-purple-100 text-purple-800 dark:text-purple-200'
                                  }`}
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Revisar</span>
                                </button>
                                {canEdit && onMarkConferido && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkConferido(order)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold transition-colors whitespace-nowrap"
                                    title="Marcar como Conferido e mover para a aba Conferidos"
                                  >
                                    <FileCheck2 className="w-3 h-3" />
                                    <span>Conferido</span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onOpenOrder(order)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Abrir</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
