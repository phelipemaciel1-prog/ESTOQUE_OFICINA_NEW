import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CopyPlus,
  Edit3,
  MapPin,
  Search,
  Truck,
  User,
  X,
} from 'lucide-react';
import type { LogisticsRoute } from '../types';

export type RotaKanbanColKey = 'AGENDADO' | 'EM ROTA' | 'EM ANDAMENTO' | 'CONCLUÍDO' | 'OCORRENCIAS';

interface RotaKanbanBoardProps {
  routes: LogisticsRoute[];
  canWrite: boolean;
  routeStatusOptions: readonly string[];
  scopeLabel?: string;
  onQuickStatusChange: (
    item: LogisticsRoute,
    newStatus: string,
    opts?: { clearNok?: boolean }
  ) => Promise<void> | void;
  onToggleNok: (item: LogisticsRoute) => Promise<void> | void;
  onUpdateObsPlus: (item: LogisticsRoute, newObs: string) => Promise<void> | void;
  onOpenEditModal: (item: LogisticsRoute) => void;
  onDuplicateRoute?: (item: LogisticsRoute) => void;
}

const COLUMNS: Array<{
  key: RotaKanbanColKey;
  title: string;
  subtitle: string;
  dropStatus: string;
  headerBorder: string;
  countColor: string;
  emptyText: string;
}> = [
  {
    key: 'AGENDADO',
    title: 'Agendado',
    subtitle: 'Programados para saída',
    dropStatus: 'AGENDADO',
    headerBorder: 'border-b-slate-300 dark:border-b-slate-700',
    countColor: 'text-slate-700 dark:text-slate-200',
    emptyText: 'Nenhuma rota agendada neste filtro.',
  },
  {
    key: 'EM ROTA',
    title: 'Em Rota',
    subtitle: 'Equipe em deslocamento',
    dropStatus: 'EM ROTA',
    headerBorder: 'border-b-sky-500 dark:border-b-sky-500',
    countColor: 'text-sky-700 dark:text-sky-400',
    emptyText: 'Nenhuma rota em deslocamento.',
  },
  {
    key: 'EM ANDAMENTO',
    title: 'Em Andamento',
    subtitle: 'Atendimento em execução no PDV',
    dropStatus: 'EM ANDAMENTO',
    headerBorder: 'border-b-blue-600 dark:border-b-blue-500',
    countColor: 'text-blue-700 dark:text-blue-400',
    emptyText: 'Nenhum atendimento em andamento.',
  },
  {
    key: 'CONCLUÍDO',
    title: 'Concluído',
    subtitle: 'Chamados finalizados',
    dropStatus: 'CONCLUÍDO',
    headerBorder: 'border-b-emerald-500 dark:border-b-emerald-500',
    countColor: 'text-emerald-700 dark:text-emerald-400',
    emptyText: 'Nenhum chamado concluído neste filtro.',
  },
  {
    key: 'OCORRENCIAS',
    title: 'Ocorrências / Pendências',
    subtitle: 'Reagendado, PDV fechado, Ñ autoriz., Cancelado ou NOK',
    dropStatus: 'REAGENDADO',
    headerBorder: 'border-b-rose-500 dark:border-b-rose-500',
    countColor: 'text-rose-700 dark:text-rose-400',
    emptyText: 'Nenhuma ocorrência ou NOK.',
  },
];

function normalizeRouteStatus(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function classifyRouteColumn(item: LogisticsRoute): RotaKanbanColKey {
  const st = normalizeRouteStatus(item.status);
  if (Number(item.is_nok) === 1 && !st.includes('CONCLU')) return 'OCORRENCIAS';
  if (st === 'EM ROTA') return 'EM ROTA';
  if (st === 'EM ANDAMENTO') return 'EM ANDAMENTO';
  if (st === 'CONCLUIDO') return 'CONCLUÍDO';
  if (
    st === 'REAGENDADO' ||
    st === 'PDV FECHADO' ||
    st.includes('AUTORIZ') ||
    st === 'CANCELADO'
  ) {
    return 'OCORRENCIAS';
  }
  return 'AGENDADO';
}

function formatIsoDateBr(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

export const RotaKanbanBoard: React.FC<RotaKanbanBoardProps> = ({
  routes,
  canWrite,
  routeStatusOptions,
  scopeLabel,
  onQuickStatusChange,
  onToggleNok,
  onUpdateObsPlus,
  onOpenEditModal,
  onDuplicateRoute,
}) => {
  const [localSearch, setLocalSearch] = useState('');
  const [driverFilter, setDriverFilter] = useState('');
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<RotaKanbanColKey | null>(null);
  const [editingObsId, setEditingObsId] = useState<number | null>(null);
  const [obsDraft, setObsDraft] = useState('');

  const drivers = useMemo(() => {
    const set = new Set<string>();
    for (const r of routes) {
      const m = String(r.setor || r.solicitante || '').trim();
      if (m) set.add(m);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [routes]);

  const filtered = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    return routes.filter((r) => {
      if (driverFilter && String(r.setor || r.solicitante || '').trim() !== driverFilter) return false;
      if (!q) return true;
      const hay = [
        r.cliente,
        r.cod_pdv,
        r.num_chamado,
        r.rg,
        r.cidade_bairro,
        r.setor,
        r.canal,
        r.prod,
        r.descricao,
        r.obs_plus,
        r.solicitante,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [routes, localSearch, driverFilter]);

  const grouped = useMemo(() => {
    const map: Record<RotaKanbanColKey, LogisticsRoute[]> = {
      AGENDADO: [],
      'EM ROTA': [],
      'EM ANDAMENTO': [],
      CONCLUÍDO: [],
      OCORRENCIAS: [],
    };
    for (const r of filtered) {
      map[classifyRouteColumn(r)].push(r);
    }
    return map;
  }, [filtered]);

  return (
    <div className="space-y-3">
      {/* Barra superior do Kanban de Rotas */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
          <Truck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>
            <strong>Kanban de Rotas</strong>
            {scopeLabel ? ` · ${scopeLabel}` : ''} ({filtered.length} chamado{filtered.length === 1 ? '' : 's'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-64 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filtrar PDV, cliente, chamado, RG..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {drivers.length > 0 && (
            <select
              value={driverFilter}
              onChange={(e) => setDriverFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value="">Todos os setores / solicitantes</option>
              {drivers.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {canWrite && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
          Arraste cartões entre colunas ou altere o status diretamente no cartão. Clique em <strong>Editar</strong> para abrir todos os dados da rota.
        </p>
      )}

      {/* Colunas do Kanban de Rotas */}
      <div className="flex gap-3 overflow-x-auto pb-3 items-start">
        {COLUMNS.map((col) => {
          const items = grouped[col.key] || [];
          const isOver = dragOverCol === col.key;
          return (
            <div
              key={col.key}
              onDragOver={(e) => {
                if (!canWrite || draggingId === null) return;
                e.preventDefault();
                setDragOverCol(col.key);
              }}
              onDragLeave={() => {
                if (dragOverCol === col.key) setDragOverCol(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverCol(null);
                const rawId = e.dataTransfer.getData('text/plain');
                const id = Number(rawId || draggingId);
                setDraggingId(null);
                if (!id || !canWrite) return;
                const found = routes.find((r) => r.id === id);
                if (!found) return;
                if (classifyRouteColumn(found) !== col.key) {
                  const shouldClearNok = col.key !== 'OCORRENCIAS' && Number(found.is_nok) === 1;
                  void onQuickStatusChange(found, col.dropStatus, { clearNok: shouldClearNok });
                }
              }}
              className={`w-[295px] sm:w-[315px] shrink-0 rounded-xl border flex flex-col max-h-[75vh] transition-colors ${
                isOver
                  ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-400 dark:border-blue-600 ring-2 ring-blue-400/40'
                  : 'bg-slate-50/80 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className={`px-3 py-2.5 border-b-2 ${col.headerBorder} bg-white dark:bg-slate-900 rounded-t-xl`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {col.title}
                  </h3>
                  <span className={`text-xs font-mono font-extrabold tabular-nums ${col.countColor}`}>
                    {items.length}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {col.subtitle}
                </p>
              </div>

              <div className="p-2 space-y-2 overflow-y-auto flex-1">
                {items.length === 0 ? (
                  <div className="px-3 py-6 text-center text-[11px] text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                    {col.emptyText}
                  </div>
                ) : (
                  items.map((item) => {
                    const isNok = Number(item.is_nok) === 1;
                    const mov = String(item.mov || '').trim().toUpperCase();
                    const isEditingObs = editingObsId === item.id;
                    return (
                      <div
                        key={item.id}
                        draggable={canWrite}
                        onDragStart={(e) => {
                          if (!canWrite) return;
                          e.dataTransfer.setData('text/plain', String(item.id));
                          setDraggingId(item.id);
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDragOverCol(null);
                        }}
                        className={`rounded-lg border p-2.5 bg-white dark:bg-slate-950 shadow-xs space-y-2 transition-colors ${
                          isNok
                            ? 'border-red-400 dark:border-red-700 ring-1 ring-red-300 dark:ring-red-900'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {/* Topo: Cliente + Mov + Data */}
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenEditModal(item)}
                            className="text-left min-w-0 flex-1 group"
                          >
                            <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                              {item.cliente || 'Cliente não informado'}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {item.cod_pdv ? `PDV ${item.cod_pdv}` : 'Sem PDV'}
                              {item.num_chamado ? ` · Ch. ${item.num_chamado}` : ''}
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {mov && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                  mov === 'P'
                                    ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                }`}
                                title={mov === 'P' ? 'Instalação (P)' : 'Recolha (R)'}
                              >
                                {mov}
                              </span>
                            )}
                            {isNok && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-extrabold">
                                NOK
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Detalhes principais */}
                        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                          {item.cidade_bairro && (
                            <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{item.cidade_bairro}</span>
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              <Calendar className="w-3 h-3 shrink-0" />
                              {formatIsoDateBr(item.previsao)}
                            </span>
                            {item.rg && (
                              <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                                RG {item.rg}
                              </span>
                            )}
                          </div>

                          {item.descricao && (
                            <div className="text-[10px] text-slate-700 dark:text-slate-300 truncate">
                              {item.descricao}
                            </div>
                          )}

                          {(item.setor || item.solicitante || item.canal) && (
                            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1 truncate">
                                <User className="w-3 h-3 shrink-0" />
                                {[item.setor, item.canal].filter(Boolean).join(' · ') || 'Sem setor'}
                              </span>
                              {item.solicitante && (
                                <span className="font-mono shrink-0">{item.solicitante}</span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Observação inline */}
                        {isEditingObs ? (
                          <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <textarea
                              rows={2}
                              value={obsDraft}
                              onChange={(e) => setObsDraft(e.target.value)}
                              placeholder="Observação da rota..."
                              className="w-full px-2 py-1 rounded border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-[11px]"
                            />
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setEditingObsId(null)}
                                className="px-2 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void onUpdateObsPlus(item, obsDraft.trim());
                                  setEditingObsId(null);
                                }}
                                className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold"
                              >
                                Salvar
                              </button>
                            </div>
                          </div>
                        ) : item.obs_plus ? (
                          <div
                            onClick={() => {
                              if (!canWrite) return;
                              setEditingObsId(item.id);
                              setObsDraft(item.obs_plus || '');
                            }}
                            className={`text-[10px] px-2 py-1 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 line-clamp-2 ${
                              canWrite ? 'cursor-pointer hover:border-blue-300' : ''
                            }`}
                            title={canWrite ? 'Clique para editar observação' : item.obs_plus}
                          >
                            {item.obs_plus}
                          </div>
                        ) : null}

                        {/* Ações e Status Inline */}
                        <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                          {canWrite ? (
                            <select
                              value={item.status || 'AGENDADO'}
                              onChange={(e) => void onQuickStatusChange(item, e.target.value)}
                              aria-label="Status da rota"
                              className="flex-1 min-w-0 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[10px] font-semibold text-slate-800 dark:text-slate-100"
                            >
                              {routeStatusOptions.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                              {item.status || 'AGENDADO'}
                            </span>
                          )}

                          <div className="flex items-center gap-1 shrink-0">
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => void onToggleNok(item)}
                                className={`px-1.5 py-1 rounded text-[10px] font-bold border transition ${
                                  isNok
                                    ? 'bg-red-600 text-white border-red-700'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-red-300'
                                }`}
                                title={isNok ? 'Remover marcação NOK' : 'Marcar como NOK'}
                              >
                                <AlertTriangle className="w-3 h-3" />
                              </button>
                            )}
                            {canWrite && !item.obs_plus && !isEditingObs && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingObsId(item.id);
                                  setObsDraft('');
                                }}
                                className="px-1.5 py-1 rounded text-[10px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Adicionar observação"
                              >
                                Obs
                              </button>
                            )}
                            {canWrite && onDuplicateRoute && (
                              <button
                                type="button"
                                onClick={() => onDuplicateRoute(item)}
                                className="inline-flex items-center justify-center p-1 rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                                title="Duplicar linha (sem nº de chamado, com data de hoje)"
                              >
                                <CopyPlus className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(item)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold"
                              title="Abrir modal completo da rota"
                            >
                              <Edit3 className="w-3 h-3" />
                              Editar
                            </button>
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
