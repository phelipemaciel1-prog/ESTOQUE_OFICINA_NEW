import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Loader2, ShieldCheck, Truck, X } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface BatchReturnDatesModalProps {
  open: boolean;
  selectedRgs: string[];
  onClose: () => void;
  onSuccess: (summary: {
    updatedCount: number;
    sentDateLabel?: string;
    collectedDateLabel?: string;
  }) => void;
}

function getTodayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatBr(iso: string): string {
  if (!iso) return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export const BatchReturnDatesModal: React.FC<BatchReturnDatesModalProps> = ({
  open,
  selectedRgs,
  onClose,
  onSuccess,
}) => {
  const [updateSentDate, setUpdateSentDate] = useState(true);
  const [sentDate, setSentDate] = useState('');
  const [updateCollectedDate, setUpdateCollectedDate] = useState(false);
  const [collectedDate, setCollectedDate] = useState('');
  const [syncStage, setSyncStage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const today = getTodayIsoLocal();
    setUpdateSentDate(true);
    setSentDate(today);
    setUpdateCollectedDate(false);
    setCollectedDate(today);
    setSyncStage(false);
    setSaving(false);
    setError('');
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRgs.length === 0) {
      setError('Nenhum equipamento selecionado.');
      return;
    }
    if (!updateSentDate && !updateCollectedDate) {
      setError('Marque ao menos uma das datas (Envio p/ MTF ou Recolha) para alterar.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        updatedCount: number;
        missingRgs?: string[];
      }>('/api/fiscal/batch-return-dates', {
        method: 'POST',
        body: JSON.stringify({
          rgs: selectedRgs,
          update_sent_date: updateSentDate,
          sent_date: updateSentDate ? sentDate : '',
          update_collected_date: updateCollectedDate,
          collected_date: updateCollectedDate ? collectedDate : '',
          sync_stage: syncStage,
        }),
      });

      onSuccess({
        updatedCount: res.updatedCount ?? selectedRgs.length,
        sentDateLabel: updateSentDate
          ? sentDate
            ? `Envio MTF: ${formatBr(sentDate)}`
            : 'Envio MTF: limpa'
          : undefined,
        collectedDateLabel: updateCollectedDate
          ? collectedDate
            ? `Recolha: ${formatBr(collectedDate)}`
            : 'Recolha: limpa'
          : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar datas em lote.');
    } finally {
      setSaving(false);
    }
  };

  const today = getTodayIsoLocal();
  const previewRgs = selectedRgs.slice(0, 8);
  const extraCount = Math.max(0, selectedRgs.length - previewRgs.length);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Alterar Datas em Lote · NF de Retorno
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Aplicando em <strong>{selectedRgs.length}</strong> equipamento(s) selecionado(s)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* Selected RG preview */}
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">RGs:</span>
            {previewRgs.map((rg) => (
              <span
                key={rg}
                className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200"
              >
                {rg}
              </span>
            ))}
            {extraCount > 0 && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                +{extraCount} equipamento(s)
              </span>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs">
              {error}
            </div>
          )}

          {/* Option 1: Data de Envio p/ MTF */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              updateSentDate
                ? 'border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
            }`}
          >
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={updateSentDate}
                onChange={(e) => setUpdateSentDate(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
              />
              <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="font-semibold text-slate-900 dark:text-white">
                Alterar Data de Envio p/ MTF
              </span>
            </label>

            {updateSentDate && (
              <div className="mt-3 pl-6 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={sentDate}
                    onChange={(e) => setSentDate(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setSentDate(today)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setSentDate('')}
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                  >
                    Limpar data
                  </button>
                </div>
                {!sentDate && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Deixar em branco vai remover a data de envio p/ MTF dos itens selecionados.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Option 2: Data de Recolha */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              updateCollectedDate
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
            }`}
          >
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={updateCollectedDate}
                onChange={(e) => setUpdateCollectedDate(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 accent-emerald-600 cursor-pointer"
              />
              <Truck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="font-semibold text-slate-900 dark:text-white">
                Alterar Data de Recolha (Coleta MTF)
              </span>
            </label>

            {updateCollectedDate && (
              <div className="mt-3 pl-6 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={collectedDate}
                    onChange={(e) => setCollectedDate(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setCollectedDate(today)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollectedDate('')}
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                  >
                    Limpar data
                  </button>
                </div>
                {!collectedDate && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Deixar em branco vai remover a data de recolha dos itens selecionados.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Sync stage toggle */}
          <label className="flex items-start gap-2 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={syncStage}
              onChange={(e) => setSyncStage(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
            />
            <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong className="text-slate-800 dark:text-slate-100">
                Ajustar etapa automaticamente conforme as datas
              </strong>{' '}
              — preencher Recolha atualiza para <em>Recolhido</em>; limpar Recolha mantendo Envio volta para{' '}
              <em>Enviada p/ MTF</em>.
            </span>
          </label>

          {/* Non-destructive preservation note */}
          <div className="flex items-start gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Número da NF, chave de acesso, XML/PDF anexados, observações e dados do motorista são preservados
              intactos.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving || (!updateSentDate && !updateCollectedDate)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            <span>{saving ? 'Salvando...' : `Salvar Datas (${selectedRgs.length})`}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
