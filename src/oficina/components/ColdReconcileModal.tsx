import React, { useMemo, useState } from 'react';
import { readSpreadsheetSheets } from '../../lib/excelSafe';
import { ServiceOrder, getOrderUnifiedStatus, isOrderCompleted } from '../types';
import { normalizeOrderRg } from '../utils/orderIntegration';
import { X, Upload, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';

export interface ColdReconcilePatch {
  orderId: string;
  rg: string;
  changes: Partial<ServiceOrder>;
  summaryLabels: string[];
}

interface ColdReconcileModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  onApplyReconciliation: (patches: ColdReconcilePatch[]) => void;
}

function normStr(val: unknown): string {
  return String(val ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function normHeader(val: unknown): string {
  return normStr(val).replace(/[^A-Z0-9]/g, '');
}

interface ParsedColdRow {
  rg: string;
  osOrcamento: string;
  osReprocesso: string;
  osAny: string;
  statusRaw: string;
  tipoRaw: string;
}

export const ColdReconcileModal: React.FC<ColdReconcileModalProps> = ({
  isOpen,
  onClose,
  orders,
  onApplyReconciliation,
}) => {
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedColdRow[]>([]);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const openOrders = useMemo(
    () => orders.filter((o) => !isOrderCompleted(o)),
    [orders]
  );

  const patches = useMemo<ColdReconcilePatch[]>(() => {
    if (parsedRows.length === 0) return [];

    const byRg = new Map<string, ServiceOrder>();
    const byOs = new Map<string, ServiceOrder>();
    for (const o of openOrders) {
      const rgKey = normalizeOrderRg(o.rg);
      if (rgKey && !byRg.has(rgKey)) byRg.set(rgKey, o);
      const orc = (o.osOrcamento || '').trim().toUpperCase();
      if (orc && !byOs.has(orc)) byOs.set(orc, o);
      const rep = (o.osReprocesso || '').trim().toUpperCase();
      if (rep && !byOs.has(rep)) byOs.set(rep, o);
    }

    const patchById = new Map<string, ColdReconcilePatch>();

    for (const row of parsedRows) {
      const orcKey = row.osOrcamento.trim().toUpperCase();
      const repKey = row.osReprocesso.trim().toUpperCase();
      const anyKey = row.osAny.trim().toUpperCase();
      const rgKey = normalizeOrderRg(row.rg);

      const target =
        (orcKey && byOs.get(orcKey)) ||
        (repKey && byOs.get(repKey)) ||
        (anyKey && byOs.get(anyKey)) ||
        (rgKey && byRg.get(rgKey)) ||
        null;

      if (!target) continue;

      const existing = patchById.get(target.id) || {
        orderId: target.id,
        rg: target.rg,
        changes: {},
        summaryLabels: [],
      };

      const st = normStr(row.statusRaw);
      const tipo = normStr(row.tipoRaw);

      if (row.osOrcamento && !target.osOrcamento.trim()) {
        existing.changes.osOrcamento = row.osOrcamento.trim();
        existing.summaryLabels.push(`OS Orç.: ${row.osOrcamento.trim()}`);
      }
      if (row.osReprocesso && !target.osReprocesso.trim()) {
        existing.changes.osReprocesso = row.osReprocesso.trim();
        existing.summaryLabels.push(`OS Reproc.: ${row.osReprocesso.trim()}`);
      }
      if (row.osAny && !row.osOrcamento && !row.osReprocesso) {
        if (tipo.includes('REPROC') && !target.osReprocesso.trim()) {
          existing.changes.osReprocesso = row.osAny.trim();
          existing.summaryLabels.push(`OS Reproc.: ${row.osAny.trim()}`);
        } else if (!target.osOrcamento.trim()) {
          existing.changes.osOrcamento = row.osAny.trim();
          existing.summaryLabels.push(`OS Orç.: ${row.osAny.trim()}`);
        }
      }

      if (st.includes('NAO INTEGROU') || st.includes('ERRO') || st.includes('FALHA')) {
        if (getOrderUnifiedStatus(target).toUpperCase() !== 'NÃO INTEGROU') {
          existing.changes.situacaoAtual = 'NÃO INTEGROU';
          existing.changes.statusOS = 'NÃO INTEGROU';
          existing.summaryLabels.push('Situação -> NÃO INTEGROU');
        }
      } else if (st.includes('CANCEL')) {
        if (getOrderUnifiedStatus(target).toUpperCase() !== 'CANCELADO') {
          existing.changes.situacaoAtual = 'CANCELADO';
          existing.changes.statusOS = 'CANCELADO';
          existing.summaryLabels.push('Situação -> CANCELADO');
        }
      } else if (
        st.includes('ENCERRAD') ||
        st.includes('FECHAD') ||
        st.includes('FINALIZ') ||
        st.includes('CONCLU') ||
        st === 'OK'
      ) {
        const isReprocRow =
          Boolean(repKey) ||
          tipo.includes('REPROC') ||
          (anyKey && (target.osReprocesso || '').trim().toUpperCase() === anyKey);
        if (isReprocRow) {
          if (!target.encerradoColdReprocesso) {
            existing.changes.encerradoColdReprocesso = true;
            existing.changes.situacaoAtual = 'ENCERRADO';
            existing.changes.statusOS = 'ENCERRADO';
            existing.summaryLabels.push('Encerrado Reprocesso no Cold');
          }
        } else if (!target.encerradoColdOrcamento) {
          existing.changes.encerradoColdOrcamento = true;
          existing.changes.situacaoAtual = 'ENCERRADO';
          existing.changes.statusOS = 'ENCERRADO';
          existing.summaryLabels.push('Encerrado Orçamento no Cold');
        }
      }

      if (existing.summaryLabels.length > 0) {
        patchById.set(target.id, existing);
      }
    }

    return Array.from(patchById.values());
  }, [parsedRows, openOrders]);

  if (!isOpen) return null;

  const processMatrix = (rows: unknown[][]) => {
    setErrorMsg('');
    if (!rows || rows.length < 2) {
      setParsedRows([]);
      setErrorMsg('Planilha ou texto sem linhas suficientes para conciliar.');
      return;
    }

    let headerIdx = 0;
    for (let i = 0; i < Math.min(rows.length, 8); i++) {
      const filled = (rows[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
      if (filled >= 2) {
        headerIdx = i;
        break;
      }
    }

    const headers = (rows[headerIdx] || []).map(normHeader);
    const findIdx = (aliases: string[]) => {
      for (const a of aliases) {
        const idx = headers.findIndex((h) => h === a || h.includes(a));
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const colRg = findIdx(['RG', 'RGEQUIPAMENTO', 'PATRIMONIO', 'SERIE']);
    const colOrc = findIdx(['OSORCAMENTO', 'ORCAMENTO']);
    const colRep = findIdx(['OSREPROCESSO', 'REPROCESSO']);
    const colAnyOs = findIdx(['OS', 'ORDEM', 'NUMOS', 'NUMEROOS']);
    const colStatus = findIdx(['STATUS', 'SITUACAO', 'INTEGRACAO', 'ERRO', 'ESTADO']);
    const colTipo = findIdx(['TIPO', 'TIPOOS']);

    if (colRg === -1 && colOrc === -1 && colRep === -1 && colAnyOs === -1) {
      setParsedRows([]);
      setErrorMsg(
        'Não encontrei coluna de RG ou OS na planilha. Verifique se o cabeçalho tem "RG" ou "OS".'
      );
      return;
    }

    const parsed: ParsedColdRow[] = [];
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const val = (idx: number) => (idx >= 0 ? String(row[idx] ?? '').trim() : '');
      const rg = val(colRg);
      const osOrcamento = val(colOrc);
      const osReprocesso = val(colRep);
      const osAny = val(colAnyOs);
      const statusRaw = val(colStatus);
      const tipoRaw = val(colTipo);
      if (!rg && !osOrcamento && !osReprocesso && !osAny) continue;
      parsed.push({ rg, osOrcamento, osReprocesso, osAny, statusRaw, tipoRaw });
    }

    setParsedRows(parsed);
    // Select all matched by default
    window.setTimeout(() => {
      // selection populated on user view via derived state or fallback below
    }, 0);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const sheets = await readSpreadsheetSheets(buf, file.name);
      const matrix = sheets[0]?.rows || [];
      processMatrix(matrix);
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Erro ao ler a planilha do Cold.');
    }
    e.target.value = '';
  };

  const handleParseText = () => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const matrix = lines.map((line) => line.split(/[\t;,]+/).map((c) => c.trim()));
    processMatrix(matrix);
  };

  const effectiveSelectedIds =
    selectedOrderIds.length > 0 ? selectedOrderIds : patches.map((p) => p.orderId);

  const togglePatch = (id: string) => {
    const current = effectiveSelectedIds;
    if (current.includes(id)) {
      setSelectedOrderIds(current.filter((x) => x !== id));
    } else {
      setSelectedOrderIds([...current, id]);
    }
  };

  const patchesToApply = patches.filter((p) => effectiveSelectedIds.includes(p.orderId));

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500 flex items-center justify-center shrink-0">
              <RefreshCw className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">Conciliar Planilha do Cold</h3>
              <p className="text-xs text-amber-200 truncate">
                Cruza RG / OS com o Cold e sugere atualizações (sem apagar dados nem concluir automático)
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

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-sky-500 rounded-xl p-4 flex flex-col items-center justify-center text-center cursor-pointer bg-slate-50 dark:bg-slate-800/50 transition">
              <Upload className="w-6 h-6 text-sky-600 mb-1.5" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {fileName ? `Arquivo: ${fileName}` : 'Subir Planilha do Cold (.xlsx / .csv)'}
              </span>
              <span className="text-[11px] text-slate-500 mt-0.5">
                Deve conter colunas RG ou OS + Status / Situação
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <textarea
                rows={3}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Ou cole aqui linhas do Excel / Cold (com cabeçalho: RG | OS | Status)..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs font-mono text-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={!rawText.trim()}
                onClick={handleParseText}
                className="self-end px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold disabled:opacity-40"
              >
                Analisar Texto Colado
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {parsedRows.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {parsedRows.length} linha(s) lida(s) do Cold · {patches.length} OS encontrada(s) com atualização sugerida:
              </div>

              {patches.length === 0 ? (
                <div className="text-xs text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 text-center">
                  Nenhuma diferença nova encontrada nas OS em aberto da Oficina.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {patches.map((p) => {
                    const checked = effectiveSelectedIds.includes(p.orderId);
                    return (
                      <label
                        key={p.orderId}
                        className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border text-xs cursor-pointer ${
                          checked
                            ? 'bg-sky-50/70 dark:bg-sky-950/30 border-sky-300 dark:border-sky-700'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 opacity-60'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePatch(p.orderId)}
                            className="accent-sky-600 w-4 h-4 shrink-0"
                          />
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            RG {p.rg || '-'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 justify-end">
                          {p.summaryLabels.map((lbl, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-bold text-[11px]"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-slate-500">
            Nunca exclui OS e nunca move para Concluídas sem você marcar.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Fechar
            </button>
            <button
              type="button"
              disabled={patchesToApply.length === 0}
              onClick={() => {
                onApplyReconciliation(patchesToApply);
                onClose();
              }}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Aplicar Atualizações ({patchesToApply.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
