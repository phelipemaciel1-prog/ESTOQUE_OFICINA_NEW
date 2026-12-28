import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Edit3,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileWarning,
  FileX2,
  Receipt,
  SearchX,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getTodayIsoSp } from '../lib/brTime';
import {
  evaluateBatchReturnNf,
  type BatchReturnNfMatchItem,
} from '../lib/batchReturnNfLookup';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getNfRetornoStageLabel,
  type NfRetornoStage,
} from '../lib/nfRetorno';
import { exportReturnEquipmentsExcel } from '../lib/returnCollectionPdf';
import { FiscalFilesDownloadMenu } from './FiscalFilesDownloadMenu';
import { FiscalPairBadge } from './FiscalPairBadge';
import type { Equipment } from '../types';

type BatchResultFilter =
  | 'FOUND'
  | 'WITH_NF'
  | 'WITHOUT_NF'
  | 'SEM_NF_ARMAZENAGEM'
  | 'NOT_FOUND';

interface BatchReturnNfCheckPanelProps {
  rawText: string;
  onChangeRawText: (text: string) => void;
  allStockEquipments: Equipment[];
  canEditNf: boolean;
  canManageManifest: boolean;
  onOpenEquipment?: (rg: string) => void;
  onOpenBatchDates: (rgs: string[]) => void;
  onOpenManifest: (rgs: string[]) => void;
  onDataUpdated: (feedbackMsg: string) => Promise<void> | void;
}

export const BatchReturnNfCheckPanel: React.FC<BatchReturnNfCheckPanelProps> = ({
  rawText,
  onChangeRawText,
  allStockEquipments,
  canEditNf,
  canManageManifest,
  onOpenEquipment,
  onOpenBatchDates,
  onOpenManifest,
  onDataUpdated,
}) => {
  const [resultFilter, setResultFilter] = useState<BatchResultFilter>('FOUND');
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  // Quick inline NF Retorno modal (edita 1 ou vários RGs sem sair do filtro!)
  const [quickNfRgs, setQuickNfRgs] = useState<string[] | null>(null);
  const [quickNfStage, setQuickNfStage] = useState<NfRetornoStage>('ENVIADA_MTF');
  const [quickNfNumber, setQuickNfNumber] = useState('');
  const [quickNfSentDate, setQuickNfSentDate] = useState('');
  const [quickNfCollectedDate, setQuickNfCollectedDate] = useState('');
  const [quickNfCollectedBy, setQuickNfCollectedBy] = useState('');
  const [quickNfNotes, setQuickNfNotes] = useState('');
  const [quickNfRecordExit, setQuickNfRecordExit] = useState(false);
  const [quickNfSaving, setQuickNfSaving] = useState(false);
  const [quickNfError, setQuickNfError] = useState('');

  const report = useMemo(
    () => evaluateBatchReturnNf(rawText, allStockEquipments),
    [rawText, allStockEquipments]
  );

  const visibleItems = useMemo<BatchReturnNfMatchItem[]>(() => {
    if (resultFilter === 'WITH_NF') return report.withNfItems;
    if (resultFilter === 'WITHOUT_NF') return report.withoutNfItems;
    if (resultFilter === 'SEM_NF_ARMAZENAGEM') return report.semNfArmazenagemItems;
    if (resultFilter === 'NOT_FOUND') return report.notFoundItems;
    return report.foundItems;
  }, [report, resultFilter]);

  const foundRgSet = useMemo(
    () => new Set(report.foundItems.map((it) => it.equipment?.rg || it.cleanedRg)),
    [report.foundItems]
  );

  // Mantém seleção limpa apenas para RGs que continuam na lista encontrada
  const validSelectedRgs = useMemo(
    () => selectedRgs.filter((rg) => foundRgSet.has(rg)),
    [selectedRgs, foundRgSet]
  );

  const visibleEquipments = useMemo(
    () =>
      visibleItems
        .filter((it) => it.found && it.equipment)
        .map((it) => it.equipment!),
    [visibleItems]
  );

  const selectedEquipments = useMemo(() => {
    const selectedSet = new Set(validSelectedRgs);
    return report.foundItems
      .filter((it) => it.equipment && selectedSet.has(it.equipment.rg))
      .map((it) => it.equipment!);
  }, [report.foundItems, validSelectedRgs]);

  const visibleSelectableRgs = useMemo(
    () => visibleEquipments.map((eq) => eq.rg),
    [visibleEquipments]
  );

  const allVisibleSelected =
    visibleSelectableRgs.length > 0 &&
    visibleSelectableRgs.every((rg) => validSelectedRgs.includes(rg));

  const toggleRg = (rg: string) => {
    setSelectedRgs((prev) =>
      prev.includes(rg) ? prev.filter((x) => x !== rg) : [...prev, rg]
    );
  };

  const handleCopyList = async (tag: string, rgs: string[]) => {
    if (rgs.length === 0) return;
    try {
      await navigator.clipboard.writeText(rgs.join('\n'));
      setCopiedTag(tag);
      window.setTimeout(() => {
        setCopiedTag((cur) => (cur === tag ? null : cur));
      }, 2200);
    } catch {
      // fallback silently
    }
  };

  const openQuickNfModal = (
    rgs: string[],
    existingEq?: Equipment | null,
    presetStage?: NfRetornoStage
  ) => {
    const today = getTodayIsoSp();
    setQuickNfError('');
    setQuickNfRgs(rgs);
    if (existingEq) {
      const currentStage = getEquipmentNfRetornoStage(existingEq);
      setQuickNfStage(
        presetStage || (currentStage === 'PENDENTE' ? 'ENVIADA_MTF' : currentStage)
      );
      setQuickNfNumber(existingEq.nf_retorno_num || '');
      setQuickNfSentDate((existingEq.nf_retorno_date || '').slice(0, 10) || today);
      setQuickNfCollectedDate(
        (existingEq.nf_retorno_collected_date || '').slice(0, 10) || today
      );
      setQuickNfCollectedBy(existingEq.nf_retorno_collected_by || '');
      setQuickNfNotes(
        existingEq.nf_retorno_collected_notes || existingEq.nf_retorno_notes || ''
      );
    } else {
      setQuickNfStage(presetStage || 'ENVIADA_MTF');
      setQuickNfNumber('');
      setQuickNfSentDate(today);
      setQuickNfCollectedDate(today);
      setQuickNfCollectedBy('');
      setQuickNfNotes('');
    }
    setQuickNfRecordExit(false);
  };

  const handleQuickMarkSemNfArmazenagem = async (rgs: string[]) => {
    if (rgs.length === 0 || quickNfSaving) return;
    setQuickNfSaving(true);
    setQuickNfError('');
    try {
      await apiFetch('/api/equipments/quick-nf-retorno', {
        method: 'POST',
        body: JSON.stringify({
          rgs,
          stage: 'SEM_NF_ARMAZENAGEM',
          marked: false,
        }),
      });
      await onDataUpdated(
        `${rgs.length} RG(s) marcado(s) como Sem NF de Armazenagem.`
      );
    } catch (err) {
      setQuickNfError(
        err instanceof Error
          ? err.message
          : 'Erro ao marcar Sem NF de Armazenagem.'
      );
    } finally {
      setQuickNfSaving(false);
    }
  };

  const handleQuickNfSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNfRgs || quickNfRgs.length === 0) return;
    setQuickNfSaving(true);
    setQuickNfError('');
    try {
      const isNoNfStage =
        quickNfStage === 'PENDENTE' || quickNfStage === 'SEM_NF_ARMAZENAGEM';
      await apiFetch('/api/equipments/quick-nf-retorno', {
        method: 'POST',
        body: JSON.stringify({
          rgs: quickNfRgs,
          stage: quickNfStage,
          marked: !isNoNfStage,
          nf_number: isNoNfStage ? '' : quickNfNumber.trim(),
          sent_date: isNoNfStage ? '' : quickNfSentDate,
          issue_date: isNoNfStage ? '' : quickNfSentDate,
          collected_date: quickNfStage === 'RECOLHIDO' ? quickNfCollectedDate : '',
          collected_by: quickNfStage === 'RECOLHIDO' ? quickNfCollectedBy.trim() : '',
          collected_notes: quickNfStage === 'RECOLHIDO' ? quickNfNotes.trim() : '',
          notes: quickNfNotes.trim(),
          record_exit: quickNfStage === 'RECOLHIDO' && quickNfRecordExit,
        }),
      });
      const count = quickNfRgs.length;
      const msg =
        quickNfStage === 'RECOLHIDO'
          ? `${count} RG(s) atualizado(s) para Recolhido pela Metalfrio.`
          : quickNfStage === 'ENVIADA_MTF'
            ? `Enviado p/ MTF salvo (${quickNfNumber.trim() ? `#${quickNfNumber.trim()} · ` : ''}${formatIsoDateBr(quickNfSentDate) || 'enviado'}) para ${count} RG(s).`
            : quickNfStage === 'SEM_NF_ARMAZENAGEM'
              ? `${count} RG(s) marcado(s) como Sem NF de Armazenagem.`
              : `NF de Retorno retornada para Sem NF / Pendente em ${count} RG(s).`;
      setQuickNfRgs(null);
      await onDataUpdated(msg);
    } catch (err) {
      setQuickNfError(
        err instanceof Error ? err.message : 'Erro ao atualizar NF de Retorno.'
      );
    } finally {
      setQuickNfSaving(false);
    }
  };

  const handleExportFilteredExcel = () => {
    if (visibleEquipments.length === 0) return;
    const isSemArm = resultFilter === 'SEM_NF_ARMAZENAGEM';
    exportReturnEquipmentsExcel({
      equipments: visibleEquipments,
      mode: isSemArm ? 'SEM_NF_ARMAZENAGEM' : 'AUTO',
      filePrefix: isSemArm
        ? 'Lote_Sem_NF_Armazenagem'
        : resultFilter === 'WITH_NF'
          ? 'Lote_Com_NF_Retorno'
          : resultFilter === 'WITHOUT_NF'
            ? 'Lote_Sem_NF_Retorno'
            : 'Lote_Retornos_NF',
    });
  };

  const handleExportSelectedExcel = () => {
    if (selectedEquipments.length === 0) return;
    exportReturnEquipmentsExcel({
      equipments: selectedEquipments,
      mode: resultFilter === 'SEM_NF_ARMAZENAGEM' ? 'SEM_NF_ARMAZENAGEM' : 'AUTO',
      filePrefix:
        resultFilter === 'SEM_NF_ARMAZENAGEM'
          ? 'Selecionados_Sem_NF_Armazenagem'
          : 'Selecionados_Retornos_NF',
    });
  };

  return (
    <div className="space-y-4">
      {/* Caixa de colagem de RGs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Conferir e Editar RGs em Lote (NF de Retorno)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Cole vários RGs do Excel/Cold (ignora <code className="font-mono font-bold">&apos;</code> e <code className="font-mono font-bold">`</code> no início). Veja na hora o que está <strong>Com NF</strong> ou <strong>Sem NF</strong> e edite sem sair deste filtro.
            </p>
          </div>
          {rawText.trim() && (
            <button
              type="button"
              onClick={() => {
                onChangeRawText('');
                setSelectedRgs([]);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 hover:border-rose-300 dark:hover:text-rose-400 transition"
            >
              <X className="w-3.5 h-3.5" />
              Limpar lista
            </button>
          )}
        </div>

        <textarea
          rows={5}
          value={rawText}
          onChange={(e) => onChangeRawText(e.target.value)}
          placeholder={"Cole os RGs aqui (1 por linha ou separados por vírgula/espaço):\n'2200123456\n`2200654321\n2200987654"}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
        />

        {report.items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold tabular-nums">
                Lidos: {report.items.length} RG(s)
              </span>
              {report.duplicateCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium tabular-nums">
                  Duplicados ignorados: {report.duplicateCount}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {report.withoutNfItems.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopyList(
                      'sem_nf',
                      report.withoutNfItems.map((i) => i.equipment?.rg || i.cleanedRg)
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-950/70 transition"
                >
                  {copiedTag === 'sem_nf' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedTag === 'sem_nf'
                    ? 'Copiado!'
                    : `Copiar Sem NF (${report.withoutNfItems.length})`}
                </button>
              )}
              {report.withNfItems.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopyList(
                      'com_nf',
                      report.withNfItems.map((i) => i.equipment?.rg || i.cleanedRg)
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition"
                >
                  {copiedTag === 'com_nf' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedTag === 'com_nf'
                    ? 'Copiado!'
                    : `Copiar Com NF (${report.withNfItems.length})`}
                </button>
              )}
              {report.notFoundItems.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopyList(
                      'nao_encontrados',
                      report.notFoundItems.map((i) => i.cleanedRg)
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-[11px] font-bold hover:bg-rose-100 dark:hover:bg-rose-950/70 transition"
                >
                  {copiedTag === 'nao_encontrados' ? (
                    <Check className="w-3 h-3" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedTag === 'nao_encontrados'
                    ? 'Copiado!'
                    : `Copiar Não Encontrados (${report.notFoundItems.length})`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cards clicáveis de filtro rápido */}
      {report.items.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <button
            type="button"
            onClick={() => setResultFilter('FOUND')}
            className={`text-left rounded-xl p-3.5 border transition ${
              resultFilter === 'FOUND'
                ? 'border-blue-600 ring-2 ring-blue-500/25 bg-blue-50/40 dark:bg-blue-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
            }`}
          >
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Encontrados no Estoque
            </div>
            <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {report.foundItems.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Ver todos os RGs achados
            </div>
          </button>

          <button
            type="button"
            onClick={() => setResultFilter('WITH_NF')}
            className={`text-left rounded-xl p-3.5 border transition ${
              resultFilter === 'WITH_NF'
                ? 'border-emerald-600 ring-2 ring-emerald-500/25 bg-emerald-50/50 dark:bg-emerald-950/35'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300'
            }`}
          >
            <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
              <FileCheck2 className="w-3.5 h-3.5" />
              Com NF de Retorno
            </div>
            <div className="mt-1 text-2xl font-display font-bold tabular-nums text-emerald-800 dark:text-emerald-300">
              {report.withNfItems.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {report.enviadaMtfCount} enviada(s) · {report.recolhidoCount} recolhido(s)
            </div>
          </button>

          <button
            type="button"
            onClick={() => setResultFilter('WITHOUT_NF')}
            className={`text-left rounded-xl p-3.5 border transition ${
              resultFilter === 'WITHOUT_NF'
                ? 'border-amber-600 ring-2 ring-amber-500/25 bg-amber-50/60 dark:bg-amber-950/35'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300'
            }`}
          >
            <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
              <FileWarning className="w-3.5 h-3.5" />
              Sem NF de Retorno
            </div>
            <div className="mt-1 text-2xl font-display font-bold tabular-nums text-amber-800 dark:text-amber-300">
              {report.withoutNfItems.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Aguardando NF / sem retorno
            </div>
          </button>

          <button
            type="button"
            onClick={() => setResultFilter('SEM_NF_ARMAZENAGEM')}
            className={`text-left rounded-xl p-3.5 border transition ${
              resultFilter === 'SEM_NF_ARMAZENAGEM'
                ? 'border-rose-600 ring-2 ring-rose-500/25 bg-rose-50/60 dark:bg-rose-950/35'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-rose-300'
            }`}
          >
            <div className="text-[11px] font-bold text-rose-700 dark:text-rose-400 flex items-center gap-1">
              <FileX2 className="w-3.5 h-3.5" />
              Sem NF Armazenagem
            </div>
            <div className="mt-1 text-2xl font-display font-bold tabular-nums text-rose-800 dark:text-rose-300">
              {report.semNfArmazenagemItems.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Excel limpo (CDD, RG, Logo, Modelo)
            </div>
          </button>

          <button
            type="button"
            onClick={() => setResultFilter('NOT_FOUND')}
            className={`text-left rounded-xl p-3.5 border transition ${
              resultFilter === 'NOT_FOUND'
                ? 'border-slate-600 ring-2 ring-slate-500/25 bg-slate-100/70 dark:bg-slate-800/60'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
            }`}
          >
            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
              <SearchX className="w-3.5 h-3.5" />
              Não Encontrados
            </div>
            <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-800 dark:text-slate-200">
              {report.notFoundItems.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Fora da base do Estoque
            </div>
          </button>
        </div>
      )}

      {/* Tabela de resultados + Barra de Edição sem sair do filtro */}
      {report.items.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {resultFilter !== 'NOT_FOUND' && (
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                Exibindo <strong>{visibleItems.length}</strong> RG(s)
                {validSelectedRgs.length > 0 && (
                  <span className="ml-2 text-blue-700 dark:text-blue-400 font-bold">
                    · {validSelectedRgs.length} selecionado(s)
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {visibleEquipments.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportFilteredExcel}
                      title={
                        resultFilter === 'SEM_NF_ARMAZENAGEM'
                          ? 'Baixar planilha limpa com CDD, RG, Logo e Modelo dos itens Sem NF de Armazenagem'
                          : 'Baixar planilha Excel do filtro atual'
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-950/60 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>
                        {resultFilter === 'SEM_NF_ARMAZENAGEM'
                          ? `Excel Sem NF Armaz. (${visibleEquipments.length})`
                          : `Excel do Filtro (${visibleEquipments.length})`}
                      </span>
                    </button>

                    {validSelectedRgs.length === 0 && (
                      <FiscalFilesDownloadMenu
                        rgs={visibleEquipments.map((eq) => eq.rg)}
                        label={`Baixar XML/PDF Filtro (${visibleEquipments.length})`}
                        defaultNfType="ALL"
                        variant="outline"
                        onSuccess={(msg) => onDataUpdated(msg)}
                        onError={(msg) => setQuickNfError(msg)}
                      />
                    )}
                  </>
                )}

                {report.withoutNfItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedRgs(
                        report.withoutNfItems
                          .filter((i) => i.equipment)
                          .map((i) => i.equipment!.rg)
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/60 whitespace-nowrap"
                  >
                    Selecionar Sem NF ({report.withoutNfItems.length})
                  </button>
                )}

                {validSelectedRgs.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedRgs([])}
                      className="px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Limpar seleção
                    </button>

                    <FiscalFilesDownloadMenu
                      rgs={validSelectedRgs}
                      label={`Baixar XML/PDF (${validSelectedRgs.length})`}
                      defaultNfType="ALL"
                      variant="primary"
                      onSuccess={(msg) => onDataUpdated(msg)}
                      onError={(msg) => setQuickNfError(msg)}
                    />

                    <button
                      type="button"
                      onClick={handleExportSelectedExcel}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap shadow-xs"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel Selecionados ({validSelectedRgs.length})</span>
                    </button>

                    {canEditNf && (
                      <button
                        type="button"
                        onClick={() =>
                          openQuickNfModal(validSelectedRgs, null, 'ENVIADA_MTF')
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold whitespace-nowrap shadow-xs"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>Enviado p/ MTF ({validSelectedRgs.length})</span>
                      </button>
                    )}

                    {canEditNf && (
                      <button
                        type="button"
                        disabled={quickNfSaving}
                        onClick={() => handleQuickMarkSemNfArmazenagem(validSelectedRgs)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold whitespace-nowrap shadow-xs disabled:opacity-50"
                      >
                        <FileX2 className="w-3.5 h-3.5" />
                        <span>Sem NF Armazenagem ({validSelectedRgs.length})</span>
                      </button>
                    )}

                    {canEditNf && (
                      <button
                        type="button"
                        onClick={() => onOpenBatchDates(validSelectedRgs)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Alterar Datas ({validSelectedRgs.length})</span>
                      </button>
                    )}

                    {canManageManifest && (
                      <button
                        type="button"
                        onClick={() => onOpenManifest(validSelectedRgs)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        <span>Romaneio ({validSelectedRgs.length})</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {resultFilter === 'NOT_FOUND' ? (
            <div className="p-4">
              {report.notFoundItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex flex-col items-center gap-2">
                  <CheckCircle2 className="w-6 h-6" />
                  Todos os RGs colados foram encontrados no Estoque!
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Estes {report.notFoundItems.length} RG(s) não constam na base do Estoque:
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {report.notFoundItems.map((item) => (
                      <span
                        key={item.cleanedRg}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-mono font-bold text-rose-800 dark:text-rose-200"
                      >
                        {item.cleanedRg}
                        {item.strippedPrefix && (
                          <span className="text-[10px] font-normal opacity-75">
                            (de {item.raw})
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 w-9 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedRgs((prev) =>
                              Array.from(new Set([...prev, ...visibleSelectableRgs]))
                            );
                          } else {
                            const visibleSet = new Set(visibleSelectableRgs);
                            setSelectedRgs((prev) => prev.filter((rg) => !visibleSet.has(rg)));
                          }
                        }}
                        className="rounded border-slate-300 text-blue-600"
                      />
                    </th>
                    <th className="px-3 py-2.5">RG</th>
                    <th className="px-3 py-2.5">Situação NF Retorno</th>
                    <th className="px-3 py-2.5">Nº NF Retorno</th>
                    <th className="px-3 py-2.5">Envio MTF</th>
                    <th className="px-3 py-2.5">Recolhimento / Motorista</th>
                    <th className="px-3 py-2.5">Status / Condição</th>
                    <th className="px-3 py-2.5">CDD · Modelo · Marca</th>
                    <th className="px-3 py-2.5 text-right">Ações (sem sair)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                      >
                        Nenhum RG nesta categoria do lote atual.
                      </td>
                    </tr>
                  ) : (
                    visibleItems.map((item) => {
                      const eq = item.equipment;
                      if (!eq) return null;
                      const checked = validSelectedRgs.includes(eq.rg);
                      const isWithNf = item.hasReturnNf;
                      const st = item.stage || 'PENDENTE';
                      return (
                        <tr
                          key={eq.rg}
                          className={`transition-colors ${
                            checked
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : !isWithNf
                                ? 'bg-amber-50/45 dark:bg-amber-950/15 hover:bg-amber-50/80 dark:hover:bg-amber-950/30'
                                : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRg(eq.rg)}
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {onOpenEquipment ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenEquipment(eq.rg)}
                                  className="font-mono font-bold text-blue-700 dark:text-blue-400 hover:underline"
                                  title="Abrir ficha completa sem perder o filtro"
                                >
                                  {eq.rg}
                                </button>
                              ) : (
                                <span className="font-mono font-bold">{eq.rg}</span>
                              )}
                              <FiscalPairBadge equipment={eq} />
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {isWithNf ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                  st === 'RECOLHIDO'
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800'
                                    : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border border-blue-300 dark:border-blue-800'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                COM NF · {getNfRetornoStageLabel(st)}
                              </span>
                            ) : st === 'SEM_NF_ARMAZENAGEM' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-700">
                                <FileX2 className="w-3 h-3" />
                                SEM NF DE ARMAZENAGEM
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                                <FileWarning className="w-3 h-3" />
                                SEM NF DE RETORNO
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {eq.nf_retorno_num ? `#${eq.nf_retorno_num}` : '—'}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatIsoDateBr(eq.nf_retorno_date) || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                            {eq.nf_retorno_collected_date ? (
                              <div className="space-y-0.5">
                                <div className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  {formatIsoDateBr(eq.nf_retorno_collected_date)}
                                  {eq.nf_retorno_truck_plate ? ` · ${eq.nf_retorno_truck_plate}` : ''}
                                </div>
                                {eq.nf_retorno_collected_by && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                                    {eq.nf_retorno_collected_by}
                                  </div>
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {eq.status || '—'}
                            </div>
                            {eq.condicao && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {eq.condicao}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                            <div className="truncate max-w-[220px]">
                              {[eq.cdd, eq.modelo, eq.logomarca].filter(Boolean).join(' · ') || '—'}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {canEditNf && (
                                <button
                                  type="button"
                                  onClick={() => openQuickNfModal([eq.rg], eq)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                                    isWithNf
                                      ? 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                                  }`}
                                  title="Editar ou lançar NF de Retorno sem sair do filtro"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{isWithNf ? 'Editar NF' : 'Lançar NF'}</span>
                                </button>
                              )}
                              {onOpenEquipment && (
                                <button
                                  type="button"
                                  onClick={() => onOpenEquipment(eq.rg)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-100 dark:hover:bg-blue-950/70 transition"
                                  title="Abrir ficha completa do equipamento sem perder este filtro"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Ficha</span>
                                </button>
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
          )}
        </div>
      )}

      {/* Modal Rápido de Edição de NF de Retorno (sobreposto, sem sair do filtro!) */}
      {quickNfRgs && quickNfRgs.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Editar NF de Retorno ({quickNfRgs.length === 1 ? `RG ${quickNfRgs[0]}` : `${quickNfRgs.length} RGs`})
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ao salvar, sua lista filtrada de RGs continua aberta e atualiza na hora.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickNfRgs(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleQuickNfSubmit} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Etapa da NF de Retorno
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'ENVIADA_MTF', label: 'Enviado p/ MTF' },
                      { id: 'SEM_NF_ARMAZENAGEM', label: 'Sem NF de Armazenagem' },
                      { id: 'RECOLHIDO', label: 'Recolhido MTF' },
                      { id: 'PENDENTE', label: 'Aguardando NF' },
                    ] as Array<{ id: NfRetornoStage; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQuickNfStage(opt.id)}
                      className={`px-2.5 py-2 rounded-lg font-bold border transition text-center ${
                        quickNfStage === opt.id
                          ? opt.id === 'RECOLHIDO'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : opt.id === 'ENVIADA_MTF'
                              ? 'bg-blue-600 text-white border-blue-600'
                              : opt.id === 'SEM_NF_ARMAZENAGEM'
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickNfStage !== 'PENDENTE' && quickNfStage !== 'SEM_NF_ARMAZENAGEM' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Nº da NF de Retorno
                    </label>
                    <input
                      type="text"
                      value={quickNfNumber}
                      onChange={(e) => setQuickNfNumber(e.target.value)}
                      placeholder="Ex.: 123456"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Data Envio NF p/ MTF
                    </label>
                    <input
                      type="date"
                      value={quickNfSentDate}
                      onChange={(e) => setQuickNfSentDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {quickNfStage === 'RECOLHIDO' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Data do Recolhimento
                    </label>
                    <input
                      type="date"
                      value={quickNfCollectedDate}
                      onChange={(e) => setQuickNfCollectedDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Motorista / Transportadora
                    </label>
                    <input
                      type="text"
                      value={quickNfCollectedBy}
                      onChange={(e) => setQuickNfCollectedBy(e.target.value)}
                      placeholder="Nome do motorista"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={quickNfRecordExit}
                      onChange={(e) => setQuickNfRecordExit(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Registrar saída automática no Estoque ao salvar</span>
                  </label>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  value={quickNfNotes}
                  onChange={(e) => setQuickNfNotes(e.target.value)}
                  placeholder="Anotação sobre a NF ou coleta..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              {quickNfError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                  {quickNfError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={quickNfSaving}
                  onClick={() => setQuickNfRgs(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={quickNfSaving}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs disabled:opacity-50"
                >
                  {quickNfSaving ? 'Salvando...' : 'Salvar NF de Retorno'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
