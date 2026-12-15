import { getTodayIsoSp } from '../../lib/brTime';
import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ServiceOrder,
  getOrderEvaluatorName,
  getOrderUnifiedStatus,
  hasOrderBeenTouched,
  isOrderCompleted,
} from '../types';
import {
  X,
  Send,
  FileSpreadsheet,
  Copy,
  Check,
  CheckCircle2,
  Search,
} from 'lucide-react';

interface MetalfrioBatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  onConfirmMarkSent: (orderIds: string[]) => void;
}

export const MetalfrioBatchModal: React.FC<MetalfrioBatchModalProps> = ({
  isOpen,
  onClose,
  orders,
  onConfirmMarkSent,
}) => {
  const [includeUntouched, setIncludeUntouched] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copiedText, setCopiedText] = useState(false);

  const candidates = useMemo(() => {
    const base = orders.filter((o) => {
      if (isOrderCompleted(o)) return false;
      if (o.enviadoMetalfrio) return false;
      if (!includeUntouched && !hasOrderBeenTouched(o)) return false;
      return true;
    });
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (o) =>
        (o.rg || '').toLowerCase().includes(q) ||
        (o.cdd || '').toLowerCase().includes(q) ||
        (o.osOrcamento || '').toLowerCase().includes(q) ||
        (o.osReprocesso || '').toLowerCase().includes(q) ||
        (o.modelo || '').toLowerCase().includes(q) ||
        (o.parecerTecnico || '').toLowerCase().includes(q)
    );
  }, [orders, includeUntouched, search]);

  useEffect(() => {
    if (!isOpen) return;
    setIncludeUntouched(false);
    setSearch('');
    setCopiedText(false);
    const initialIds = orders
      .filter((o) => !isOrderCompleted(o) && !o.enviadoMetalfrio && hasOrderBeenTouched(o))
      .map((o) => o.id);
    setSelectedIds(initialIds);
  }, [isOpen, orders]);

  if (!isOpen) return null;

  const selectedOrders = candidates.filter((o) => selectedIds.includes(o.id));
  const allVisibleSelected =
    candidates.length > 0 && candidates.every((o) => selectedIds.includes(o.id));

  const toggleAllVisible = () => {
    const visibleIds = candidates.map((o) => o.id);
    if (allVisibleSelected) {
      const set = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !set.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const buildBatchMessage = () => {
    if (selectedOrders.length === 0) return '';
    const today = new Date().toLocaleDateString('pt-BR');
    const header = `*ENVIO METALFRIO (${today}) — ${selectedOrders.length} equipamento(s)*\n`;
    const lines = selectedOrders.map((o, idx) => {
      const parts = o.resumoPecas ? ` | Peças: ${o.resumoPecas}` : '';
      const door = o.checklistPdfData?.tipoPorta ? ` | Porta: ${o.checklistPdfData.tipoPorta}` : '';
      const fab = o.checklistPdfData?.fabricante ? ` | Fab: ${o.checklistPdfData.fabricante}` : '';
      return `${idx + 1}. *RG:* ${o.rg || '-'} | *CDD:* ${o.cdd || '-'} | *Mod:* ${o.modelo || '-'}${fab}${door} | *OS Orç:* ${o.osOrcamento || '-'}${o.osReprocesso ? ` | *Reproc:* ${o.osReprocesso}` : ''} | *Parecer:* ${o.parecerTecnico || '-'}${parts}`;
    });
    return `${header}\n${lines.join('\n')}`;
  };

  const handleExportExcel = (andMarkSent: boolean) => {
    if (selectedOrders.length === 0) return;
    const rows = selectedOrders.map((o) => ({
      'Data Avaliação': o.dataAvaliacao || '',
      CDD: o.cdd || '',
      RG: o.rg || '',
      Logo: o.marca || '',
      Modelo: o.modelo || '',
      Fabricante: o.checklistPdfData?.fabricante || '',
      'Tipo de Porta': o.checklistPdfData?.tipoPorta || '',
      'OS Orçamento': o.osOrcamento || '',
      'OS Reprocesso': o.osReprocesso || '',
      'Parecer Técnico': o.parecerTecnico || '',
      'Situação / Status': getOrderUnifiedStatus(o),
      'Peças Selecionadas': o.resumoPecas || '',
      'Obs. Peças': o.pecasObservacao || '',
      'Técnico Avaliador': getOrderEvaluatorName(o) || '',
      Observações: o.observacoes || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Lote_Metalfrio');
    XLSX.writeFile(wb, `Lote_Metalfrio_${getTodayIsoSp()}.xlsx`);

    if (andMarkSent) {
      onConfirmMarkSent(selectedOrders.map((o) => o.id));
      onClose();
    }
  };

  const handleCopyText = async () => {
    const txt = buildBatchMessage();
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 2500);
    } catch {
      setCopiedText(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500 flex items-center justify-center shrink-0">
              <Send className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">Lote de Envio para Metalfrio</h3>
              <p className="text-xs text-amber-200 truncate">
                Gere a planilha ou resumo dos pendentes e marque todos como MTF OK em 1 clique
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por RG, OS, CDD ou Modelo..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={includeUntouched}
              onChange={(e) => setIncludeUntouched(e.target.checked)}
              className="accent-violet-600 w-3.5 h-3.5"
            />
            <span>Mostrar também OS sem avaliação</span>
          </label>

          <button
            type="button"
            onClick={toggleAllVisible}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {allVisibleSelected ? 'Desmarcar Visíveis' : `Selecionar Visíveis (${candidates.length})`}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {candidates.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-sm">
              Nenhuma OS pendente de envio para a Metalfrio neste filtro.
            </div>
          ) : (
            candidates.map((order) => {
              const checked = selectedIds.includes(order.id);
              const evalName = getOrderEvaluatorName(order);
              return (
                <label
                  key={order.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition text-xs ${
                    checked
                      ? 'bg-violet-50/70 dark:bg-violet-950/30 border-violet-300 dark:border-violet-700'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleOne(order.id)}
                    className="mt-0.5 accent-violet-600 w-4 h-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        RG: {order.rg || '-'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 font-bold text-[11px]">
                        {order.cdd || '-'}
                      </span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {order.modelo || '-'}
                      </span>
                      {order.osOrcamento && (
                        <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                          Orç: {order.osOrcamento}
                        </span>
                      )}
                      {order.osReprocesso && (
                        <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                          Reproc: {order.osReprocesso}
                        </span>
                      )}
                      {evalName && (
                        <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                          • Téc: {evalName}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {order.parecerTecnico || 'Sem parecer'}
                      </span>
                      {order.resumoPecas ? ` — Peças: ${order.resumoPecas}` : ''}
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
            {selectedOrders.length} OS selecionada(s) para envio
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={selectedOrders.length === 0}
              onClick={() => void handleCopyText()}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {copiedText ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedText ? 'Texto Copiado!' : 'Copiar Resumo'}</span>
            </button>

            <button
              type="button"
              disabled={selectedOrders.length === 0}
              onClick={() => handleExportExcel(false)}
              className="px-3 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Só Baixar Excel</span>
            </button>

            <button
              type="button"
              disabled={selectedOrders.length === 0}
              onClick={() => handleExportExcel(true)}
              className="px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow disabled:opacity-40"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Baixar Excel e Marcar MTF OK</span>
            </button>

            <button
              type="button"
              disabled={selectedOrders.length === 0}
              onClick={() => {
                onConfirmMarkSent(selectedOrders.map((o) => o.id));
                onClose();
              }}
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <Check className="w-4 h-4" />
              <span>Só Marcar MTF OK</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
