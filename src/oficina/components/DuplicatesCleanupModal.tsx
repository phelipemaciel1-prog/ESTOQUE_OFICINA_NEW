import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Eye, GitMerge, Paperclip, Wrench, X } from 'lucide-react';
import type { ServiceOrder } from '../types';
import {
  findAllOficinaDuplicateGroups,
  orderRgsConflict,
  type OficinaDuplicateGroup,
} from '../utils/orderIntegration';

interface DuplicatesCleanupModalProps {
  isOpen: boolean;
  orders: ServiceOrder[];
  canMerge: boolean;
  onClose: () => void;
  onOpenOrder: (order: ServiceOrder) => void;
  onRequestMergePair: (primary: ServiceOrder, secondary: ServiceOrder) => void;
}

export const DuplicatesCleanupModal: React.FC<DuplicatesCleanupModalProps> = ({
  isOpen,
  orders,
  canMerge,
  onClose,
  onOpenOrder,
  onRequestMergePair,
}) => {
  const groups = useMemo(() => findAllOficinaDuplicateGroups(orders), [orders]);
  const [selectedPrimaryByGroup, setSelectedPrimaryByGroup] = useState<Record<string, string>>({});

  if (!isOpen) return null;

  const getPrimaryId = (group: OficinaDuplicateGroup): string => {
    const chosen = selectedPrimaryByGroup[group.key];
    if (chosen && group.orders.some((o) => o.id === chosen)) return chosen;
    return group.orders[0]?.id || '';
  };

  return (
    <div className="no-print fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-amber-600 px-5 py-4 text-white dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <GitMerge className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold leading-tight">
                Revisar Duplicidades na Oficina ({groups.length})
              </h3>
              <p className="mt-0.5 text-xs text-amber-100">
                Escolha qual chamado fica como principal e unifique os duplicados com transferência automática de fotos e histórico.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-white/15 transition"
            title="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-sm text-slate-700 dark:text-slate-200">
          {groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 p-8 text-center dark:border-emerald-900 dark:bg-emerald-950/30">
              <Check className="h-10 w-10 text-emerald-600 dark:text-emerald-400" />
              <p className="mt-3 text-base font-bold text-emerald-900 dark:text-emerald-200">
                Nenhuma duplicidade encontrada!
              </p>
              <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                Todos os RGs em aberto e números de OS da Oficina estão únicos.
              </p>
            </div>
          ) : (
            groups.map((group) => {
              const primaryId = getPrimaryId(group);
              const primaryOrder = group.orders.find((o) => o.id === primaryId) || group.orders[0];
              return (
                <div
                  key={group.key}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-700">
                    <div>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="font-bold text-slate-900 dark:text-slate-100">{group.title}</span>
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          {group.reason === 'open_rg'
                            ? 'RG aberto duplicado'
                            : group.reason === 'os_orcamento'
                              ? 'OS Orçamento repetida'
                              : 'OS Reprocesso repetida'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{group.subtitle}</p>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    {group.orders.map((ord) => {
                      const isPrimary = ord.id === primaryOrder.id;
                      const rgConflictWithPrimary = !isPrimary && orderRgsConflict(primaryOrder, ord);
                      return (
                        <div
                          key={ord.id}
                          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border p-3 transition ${
                            isPrimary
                              ? 'border-emerald-400 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/30'
                              : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                            <input
                              type="radio"
                              name={`primary-${group.key}`}
                              checked={isPrimary}
                              onChange={() =>
                                setSelectedPrimaryByGroup((prev) => ({ ...prev, [group.key]: ord.id }))
                              }
                              className="mt-1 accent-emerald-600"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                                <span className="font-mono">RG {ord.rg || '—'}</span>
                                <span>·</span>
                                <span className="font-mono">
                                  OS Orç: {ord.osOrcamento || '(sem nº)'}
                                </span>
                                {ord.osReprocesso && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono">OS Rep: {ord.osReprocesso}</span>
                                  </>
                                )}
                                {isPrimary && (
                                  <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                    PRINCIPAL
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                                <span>Situação: <strong>{ord.situacaoAtual || ord.statusOS || 'EM ABERTO'}</strong></span>
                                {ord.cdd && <span>CDD: {ord.cdd}</span>}
                                {ord.tecnicoResponsavel && (
                                  <span className="inline-flex items-center gap-1">
                                    <Wrench className="h-3 w-3" />
                                    {ord.tecnicoResponsavel}
                                  </span>
                                )}
                                {ord.dataAvaliacao && <span>Entrada: {ord.dataAvaliacao}</span>}
                                {(ord.anexos?.length || 0) > 0 && (
                                  <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-semibold">
                                    <Paperclip className="h-3 w-3" />
                                    {ord.anexos?.length} foto(s)
                                  </span>
                                )}
                                {(ord.pecasSelecionadas?.length || 0) > 0 && (
                                  <span>{ord.pecasSelecionadas?.length} peça(s)</span>
                                )}
                              </div>
                              {rgConflictWithPrimary && (
                                <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                  RGs diferentes — abra a ficha para corrigir o RG ou o nº de OS manualmente.
                                </p>
                              )}
                            </div>
                          </label>

                          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                            <button
                              type="button"
                              onClick={() => onOpenOrder(ord)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Abrir
                            </button>
                            {!isPrimary && canMerge && (
                              <button
                                type="button"
                                disabled={rgConflictWithPrimary}
                                onClick={() => onRequestMergePair(primaryOrder, ord)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <GitMerge className="h-3.5 w-3.5" />
                                Unificar na Principal
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            A unificação move as fotos/anexos no servidor para a OS principal e remove a duplicata de forma definitiva.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
