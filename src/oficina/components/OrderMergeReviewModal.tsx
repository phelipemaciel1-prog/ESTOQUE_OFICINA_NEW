import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, ExternalLink, GitMerge, Paperclip, X } from 'lucide-react';
import type { ServiceOrder } from '../types';
import { getOrderMergeConflicts, orderRgsConflict } from '../utils/orderIntegration';

interface OrderMergeReviewModalProps {
  sourceOrder: ServiceOrder;
  candidates: ServiceOrder[];
  reason?: 'open_rg' | 'os_orcamento' | 'os_reprocesso' | null;
  busy?: boolean;
  onCancel: () => void;
  onOpenExisting?: (existingOrder: ServiceOrder) => void;
  onIntegrate: (
    targetId: string,
    fieldChoices: Partial<Record<keyof ServiceOrder, 'primary' | 'secondary'>>
  ) => void;
}

export const OrderMergeReviewModal: React.FC<OrderMergeReviewModalProps> = ({
  sourceOrder,
  candidates,
  reason,
  busy = false,
  onCancel,
  onOpenExisting,
  onIntegrate,
}) => {
  const safeCandidates = useMemo(
    () => candidates.filter((candidate) => !orderRgsConflict(candidate, sourceOrder)),
    [candidates, sourceOrder]
  );
  const [targetId, setTargetId] = useState(
    safeCandidates.length >= 1 ? safeCandidates[0].id : ''
  );
  const [fieldChoices, setFieldChoices] = useState<
    Partial<Record<keyof ServiceOrder, 'primary' | 'secondary'>>
  >({});

  const target = candidates.find((candidate) => candidate.id === targetId);
  const conflicts = useMemo(
    () => (target ? getOrderMergeConflicts(target, sourceOrder) : []),
    [target, sourceOrder]
  );
  const hasAnySafeCandidate = safeCandidates.length > 0;

  const reasonLabel =
    reason === 'os_orcamento'
      ? 'Mesmo número de OS Orçamento já cadastrado'
      : reason === 'os_reprocesso'
        ? 'Mesmo número de OS Reprocesso já cadastrado'
        : 'Este equipamento (RG) já possui chamado em aberto na Oficina';

  return (
    <div className="no-print fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between bg-slate-800 px-5 py-4 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
              <GitMerge className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold">Chamado duplicado encontrado</h3>
              <p className="mt-0.5 text-xs text-slate-300">
                {reasonLabel} · RG {sourceOrder.rg || 'não informado'} · OS {sourceOrder.osOrcamento || '(sem nº)'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onCancel} disabled={busy} title="Fechar" className="rounded p-1 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm text-slate-700 dark:text-slate-200">
          {!hasAnySafeCandidate && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Não é possível unificar automaticamente porque os registros têm <strong>RGs diferentes</strong>. Abra o chamado existente para verificar o número da OS.
              </span>
            </div>
          )}

          {hasAnySafeCandidate && (
            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                Chamado já aberto (ficará como Principal)
              </span>
              <select
                value={targetId}
                disabled={busy}
                onChange={(event) => {
                  setTargetId(event.target.value);
                  setFieldChoices({});
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Selecione a OS principal</option>
                {[...candidates]
                  .sort((a, b) =>
                    (a.rg || a.osOrcamento || '').localeCompare(
                      b.rg || b.osOrcamento || '',
                      'pt-BR',
                      { numeric: true, sensitivity: 'base' }
                    )
                  )
                  .map((candidate) => {
                    const rgMismatch = orderRgsConflict(candidate, sourceOrder);
                    return (
                      <option key={candidate.id} value={candidate.id} disabled={rgMismatch}>
                        RG {candidate.rg || '—'} · OS Orç: {candidate.osOrcamento || '(sem nº)'} · Situação: {candidate.situacaoAtual || candidate.statusOS || 'EM ABERTO'} · {candidate.cdd || '-'}
                        {rgMismatch ? ' (RG diferente — bloqueado)' : ''}
                      </option>
                    );
                  })}
              </select>
            </label>
          )}

          {target && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
                  <div className="font-bold text-emerald-900 dark:text-emerald-200">OS Principal (mantida)</div>
                  <div className="mt-1 space-y-0.5 text-slate-700 dark:text-slate-300">
                    <div>RG: <span className="font-mono font-semibold">{target.rg || '—'}</span></div>
                    <div>OS Orç: <span className="font-mono">{target.osOrcamento || '(sem nº)'}</span> · OS Rep: <span className="font-mono">{target.osReprocesso || '—'}</span></div>
                    <div>Situação: <strong>{target.situacaoAtual || target.statusOS || 'EM ABERTO'}</strong></div>
                    <div>Técnico: {target.tecnicoResponsavel || '—'}</div>
                    <div className="inline-flex items-center gap-1 text-slate-500">
                      <Paperclip className="h-3 w-3" /> {target.anexos?.length || 0} anexo(s) · {target.pecasSelecionadas?.length || 0} peça(s)
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/20">
                  <div className="font-bold text-amber-900 dark:text-amber-200">Chamado a incorporar (será removido)</div>
                  <div className="mt-1 space-y-0.5 text-slate-700 dark:text-slate-300">
                    <div>RG: <span className="font-mono font-semibold">{sourceOrder.rg || '—'}</span></div>
                    <div>OS Orç: <span className="font-mono">{sourceOrder.osOrcamento || '(sem nº)'}</span> · OS Rep: <span className="font-mono">{sourceOrder.osReprocesso || '—'}</span></div>
                    <div>Situação: <strong>{sourceOrder.situacaoAtual || sourceOrder.statusOS || 'EM ABERTO'}</strong></div>
                    <div>Técnico: {sourceOrder.tecnicoResponsavel || '—'}</div>
                    <div className="inline-flex items-center gap-1 text-slate-500">
                      <Paperclip className="h-3 w-3" /> {sourceOrder.anexos?.length || 0} anexo(s) · {sourceOrder.pecasSelecionadas?.length || 0} peça(s)
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
                Campos vazios da OS principal serão preenchidos automaticamente, todas as peças, histórico e fotos/anexos no servidor serão transferidos para a OS principal e a duplicata será removida de forma definitiva.
              </div>

              {conflicts.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Campos com valores diferentes — escolha qual valor manter:
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 dark:bg-slate-800">
                        <tr>
                          <th className="px-3 py-2">Campo</th>
                          <th className="px-3 py-2">Manter da Principal</th>
                          <th className="px-3 py-2">Usar da Duplicata</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conflicts.map((conflict) => {
                          const selected = fieldChoices[conflict.field] || 'primary';
                          return (
                            <tr key={conflict.field} className="border-t border-slate-200 align-top dark:border-slate-700">
                              <th className="px-3 py-2 font-semibold">{conflict.label}</th>
                              <td className="max-w-[14rem] whitespace-pre-wrap break-words px-3 py-2">
                                <label className="flex items-start gap-1.5 cursor-pointer">
                                  <input
                                    type="radio"
                                    name={`merge-field-${String(conflict.field)}`}
                                    checked={selected === 'primary'}
                                    onChange={() =>
                                      setFieldChoices((prev) => ({ ...prev, [conflict.field]: 'primary' }))
                                    }
                                    className="mt-0.5 accent-emerald-600"
                                  />
                                  <span>{conflict.existingValue}</span>
                                </label>
                              </td>
                              <td className="max-w-[14rem] whitespace-pre-wrap break-words px-3 py-2">
                                <label className="flex items-start gap-1.5 cursor-pointer">
                                  <input
                                    type="radio"
                                    name={`merge-field-${String(conflict.field)}`}
                                    checked={selected === 'secondary'}
                                    onChange={() =>
                                      setFieldChoices((prev) => ({ ...prev, [conflict.field]: 'secondary' }))
                                    }
                                    className="mt-0.5 accent-amber-600"
                                  />
                                  <span>{conflict.incomingValue}</span>
                                </label>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                  Sem divergências entre campos preenchidos — os campos vazios, fotos e histórico serão unidos automaticamente.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-4 dark:border-slate-800">
          <div>
            {target && onOpenExisting && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onOpenExisting(target)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir chamado existente
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold dark:border-slate-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busy || !target || orderRgsConflict(target, sourceOrder)}
              onClick={() => target && onIntegrate(target.id, fieldChoices)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-4 w-4" />
              {busy ? 'Unificando...' : 'Unificar chamados agora'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
