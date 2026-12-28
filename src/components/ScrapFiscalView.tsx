import { getTodayIsoSp } from '../lib/brTime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  KeyRound,
  Loader2,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Send,
  Square,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch, buildAuthenticatedFileUrl, getAuthToken } from '../lib/api';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getReturnCategoryLabel,
  type NfRetornoStage,
} from '../lib/nfRetorno';
import { exportNfRetornoWorkbook } from '../lib/nfRetornoExcel';
import { decodeNFeAccessKey } from '../lib/nfeXmlParser';
import type { CompanySettings, Equipment } from '../types';
import { BatchFiscalModal } from './BatchFiscalModal';
import { BatchReturnDatesModal } from './BatchReturnDatesModal';
import { FiscalPairBadge } from './FiscalPairBadge';
import { XmlZipImportModal } from './XmlZipImportModal';

function formatShortAccessKey(key: string): string {
  const digits = key.replace(/\D/g, '');
  if (digits.length <= 14) return digits;
  return `${digits.slice(0, 8)}…${digits.slice(-8)}`;
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface ScrapFiscalViewProps {
  company?: CompanySettings;
  syncTrigger: number;
  onOpenFiscalSheet: (rg: string) => void;
  onOpenEquipment?: (rg: string) => void;
}

type StageFilter = 'TODOS' | NfRetornoStage;

export const ScrapFiscalView: React.FC<ScrapFiscalViewProps> = ({
  company,
  syncTrigger,
  onOpenFiscalSheet,
  onOpenEquipment,
}) => {
  const [items, setItems] = useState<Equipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Filters
  const [stageFilter, setStageFilter] = useState<StageFilter>('TODOS');
  const [q, setQ] = useState('');
  const [cddFilter, setCddFilter] = useState('TODOS');
  const [categoryFilter, setCategoryFilter] = useState('TODOS');
  const [mtfDateFrom, setMtfDateFrom] = useState('');
  const [mtfDateTo, setMtfDateTo] = useState('');

  // Selection & pagination
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);
  const [batchDatesOpen, setBatchDatesOpen] = useState(false);
  const [nfPage, setNfPage] = useState(1);
  const NF_PAGE_SIZE = 30;

  // Stage update modal (single or batch)
  const [stageModalRgs, setStageModalRgs] = useState<string[] | null>(null);
  const [modalStage, setModalStage] = useState<NfRetornoStage>('ENVIADA_MTF');
  const [modalNfNumber, setModalNfNumber] = useState('');
  const [modalAccessKey, setModalAccessKey] = useState('');
  const [modalSentDate, setModalSentDate] = useState(getTodayIsoSp());
  const [modalCollectedDate, setModalCollectedDate] = useState(getTodayIsoSp());
  const [modalCollectedBy, setModalCollectedBy] = useState('');
  const [modalNotes, setModalNotes] = useState('');
  const [modalRecordExit, setModalRecordExit] = useState(false);
  const [modalSaving, setModalSaving] = useState(false);

  // Add arbitrary RG modal
  const [addRgModalOpen, setAddRgModalOpen] = useState(false);
  const [addRgInput, setAddRgInput] = useState('');
  const [addRgStage, setAddRgStage] = useState<NfRetornoStage>('ENVIADA_MTF');
  const [addRgNfNumber, setAddRgNfNumber] = useState('');
  const [addRgAccessKey, setAddRgAccessKey] = useState('');
  const [addRgSentDate, setAddRgSentDate] = useState(getTodayIsoSp());
  const [addRgCollectedDate, setAddRgCollectedDate] = useState(getTodayIsoSp());
  const [addRgCollectedBy, setAddRgCollectedBy] = useState('');
  const [addRgNotes, setAddRgNotes] = useState('');
  const [addRgSaving, setAddRgSaving] = useState(false);

  // Batch XML/PDF modal & quick copy/ZIP states
  const [batchFiscalOpen, setBatchFiscalOpen] = useState(false);
  const [xmlZipImportOpen, setXmlZipImportOpen] = useState(false);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [downloadingBatchType, setDownloadingBatchType] = useState<'ALL' | 'XML' | 'PDF' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        scrapOnly: '1',
        includeCollectedExits: '1',
        all: '1',
      });
      const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar controle de NF de Retorno.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadItems();
  }, [loadItems, syncTrigger]);

  // Derived stage counts
  const counts = useMemo(() => {
    let pendente = 0;
    let enviada = 0;
    let recolhido = 0;
    for (const eq of items) {
      const st = getEquipmentNfRetornoStage(eq);
      if (st === 'RECOLHIDO') recolhido += 1;
      else if (st === 'ENVIADA_MTF') enviada += 1;
      else pendente += 1;
    }
    return {
      total: items.length,
      pendente,
      enviada,
      recolhido,
    };
  }, [items]);

  // Unique CDDs and categories for filters
  const cddOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((eq) => {
      if (eq.cdd) set.add(eq.cdd);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((eq) => set.add(getReturnCategoryLabel(eq)));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const availableMtfDates = useMemo(() => {
    const countsByDate = new Map<string, number>();
    for (const eq of items) {
      const d = String(eq.nf_retorno_date || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        countsByDate.set(d, (countsByDate.get(d) || 0) + 1);
      }
    }
    return Array.from(countsByDate.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, count]) => ({ date, count }));
  }, [items]);

  // Filtered rows
  const filteredItems = useMemo(() => {
    const search = q.trim().toLowerCase();
    const effectiveTo = mtfDateTo || mtfDateFrom;
    return items.filter((eq) => {
      const stage = getEquipmentNfRetornoStage(eq);
      if (stageFilter !== 'TODOS' && stage !== stageFilter) return false;
      if (cddFilter !== 'TODOS' && eq.cdd !== cddFilter) return false;
      if (categoryFilter !== 'TODOS' && getReturnCategoryLabel(eq) !== categoryFilter) return false;

      if (mtfDateFrom || mtfDateTo) {
        const sentIso = String(eq.nf_retorno_date || '').slice(0, 10);
        if (!sentIso) return false;
        if (mtfDateFrom && sentIso < mtfDateFrom) return false;
        if (effectiveTo && sentIso > effectiveTo) return false;
      }

      if (search) {
        const haystack = [
          eq.rg,
          eq.etiqueta,
          eq.cdd,
          eq.logomarca,
          eq.modelo,
          eq.status,
          eq.condicao,
          eq.nf_retorno_num,
          eq.nf_retorno_access_key,
          eq.nf_retorno_notes,
          eq.nf_retorno_collected_by,
          eq.nf_retorno_collected_notes,
          eq.tag_comment,
          getReturnCategoryLabel(eq),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
  }, [items, stageFilter, cddFilter, categoryFilter, mtfDateFrom, mtfDateTo, q]);

  useEffect(() => {
    setNfPage(1);
  }, [stageFilter, cddFilter, categoryFilter, mtfDateFrom, mtfDateTo, q]);

  const nfTotalPages = Math.max(1, Math.ceil(filteredItems.length / NF_PAGE_SIZE));
  const safeNfPage = Math.min(nfPage, nfTotalPages);
  const paginatedItems = useMemo(
    () => filteredItems.slice((safeNfPage - 1) * NF_PAGE_SIZE, safeNfPage * NF_PAGE_SIZE),
    [filteredItems, safeNfPage]
  );

  // Keep selection synced with visible items
  const filteredRgSet = useMemo(() => new Set(filteredItems.map((i) => i.rg)), [filteredItems]);
  const visibleSelectedRgs = useMemo(
    () => selectedRgs.filter((rg) => filteredRgSet.has(rg)),
    [selectedRgs, filteredRgSet]
  );

  // Smart target scope for copy & batch ZIP download: selected rows if any, otherwise filtered list
  const actionScopeItems = useMemo(() => {
    if (visibleSelectedRgs.length > 0) {
      const selSet = new Set(visibleSelectedRgs);
      return filteredItems.filter((item) => selSet.has(item.rg));
    }
    return filteredItems;
  }, [filteredItems, visibleSelectedRgs]);

  const batchSummaryStats = useMemo(() => {
    const nfs: string[] = [];
    const nfSet = new Set<string>();
    const keys: string[] = [];
    const keySet = new Set<string>();
    let xmlItems = 0;
    let pdfItems = 0;
    let anyDocItems = 0;

    for (const eq of actionScopeItems) {
      const num = String(eq.nf_retorno_num || '').trim();
      if (num && !nfSet.has(num)) {
        nfSet.add(num);
        nfs.push(num);
      }
      const key = String(eq.nf_retorno_access_key || '').replace(/\D/g, '');
      if (key && !keySet.has(key)) {
        keySet.add(key);
        keys.push(key);
      }
      const hasXml = Boolean(eq.nf_retorno_has_xml || eq.nf_retorno_xml_id);
      const hasPdf = Boolean(eq.nf_retorno_has_pdf || eq.nf_retorno_pdf_id);
      if (hasXml) xmlItems += 1;
      if (hasPdf) pdfItems += 1;
      if (hasXml || hasPdf) anyDocItems += 1;
    }

    return {
      nfs,
      keys,
      xmlItems,
      pdfItems,
      anyDocItems,
    };
  }, [actionScopeItems]);

  const triggerCopy = async (text: string, tag: string, successMessage?: string) => {
    if (!text) return;
    const ok = await writeTextToClipboard(text);
    if (!ok) {
      setError('Não foi possível copiar para a área de transferência neste navegador.');
      return;
    }
    setCopiedTag(tag);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedTag(null), 1800);
    if (successMessage) {
      setError('');
      setFeedback(successMessage);
    }
  };

  const handleCopyBatchNfs = () => {
    if (batchSummaryStats.nfs.length === 0) {
      setError('Nenhum número de NF encontrado nos itens selecionados/filtrados.');
      return;
    }
    void triggerCopy(
      batchSummaryStats.nfs.join('\n'),
      'batch:nfs',
      `${batchSummaryStats.nfs.length} número(s) único(s) de NF copiado(s) para a área de transferência.`
    );
  };

  const handleCopyBatchKeys = () => {
    if (batchSummaryStats.keys.length === 0) {
      setError('Nenhuma chave de acesso encontrada nos itens selecionados/filtrados.');
      return;
    }
    void triggerCopy(
      batchSummaryStats.keys.join('\n'),
      'batch:keys',
      `${batchSummaryStats.keys.length} chave(s) de acesso única(s) copiada(s) para a área de transferência.`
    );
  };

  const handleCopyBatchSummary = () => {
    const withFiscal = actionScopeItems.filter(
      (eq) => String(eq.nf_retorno_num || '').trim() || String(eq.nf_retorno_access_key || '').trim()
    );
    if (withFiscal.length === 0) {
      setError('Nenhum equipamento com número ou chave de NF encontrado para copiar o resumo.');
      return;
    }
    const groups = new Map<
      string,
      { nfNum: string; key: string; date: string; rgs: string[] }
    >();
    for (const eq of withFiscal) {
      const nfNum = String(eq.nf_retorno_num || '').trim();
      const key = String(eq.nf_retorno_access_key || '').replace(/\D/g, '');
      const gKey = `${nfNum || 'SEM_NF'}||${key}`;
      if (!groups.has(gKey)) {
        groups.set(gKey, {
          nfNum,
          key,
          date: formatIsoDateBr(eq.nf_retorno_date) || '',
          rgs: [],
        });
      }
      const g = groups.get(gKey)!;
      if (!g.rgs.includes(eq.rg)) g.rgs.push(eq.rg);
    }

    const lines = Array.from(groups.values()).map((g) => {
      const parts = [
        `NF ${g.nfNum || 'S/N'}`,
        g.date ? `Envio ${g.date}` : '',
        g.key ? `Chave: ${g.key}` : '',
        `RGs (${g.rgs.length}): ${g.rgs.join(', ')}`,
      ].filter(Boolean);
      return parts.join(' | ');
    });

    void triggerCopy(
      lines.join('\n'),
      'batch:summary',
      `Resumo de ${groups.size} nota(s) fiscal(is) copiado pronto para e-mail ou WhatsApp.`
    );
  };

  const handleDownloadBatchZip = async (fileTypes: 'ALL' | 'XML' | 'PDF') => {
    const rgs = actionScopeItems.map((i) => i.rg);
    if (rgs.length === 0) {
      setError('Nenhum equipamento disponível para baixar anexos.');
      return;
    }
    setDownloadingBatchType(fileTypes);
    setError('');
    try {
      const token = getAuthToken();
      const res = await fetch('/api/fiscal/download-batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          rgs,
          fileTypes,
          nfType: 'RETORNO',
          deduplicate: false,
        }),
      });

      if (!res.ok) {
        let errMsg = `Erro ao gerar pacote ZIP (HTTP ${res.status}).`;
        try {
          const errData = (await res.json()) as { error?: string; detail?: string };
          if (errData.error || errData.detail) errMsg = String(errData.error || errData.detail);
        } catch {
          // ignore parse error
        }
        throw new Error(errMsg);
      }

      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const nameMatch = cd.match(/filename="?([^";]+)"?/i);
      const fallbackStamp = getTodayIsoSp();
      const filename =
        nameMatch?.[1] || `NF_Retorno_MTF_${fileTypes}_${fallbackStamp}.zip`;

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      const filesCount = Number(res.headers.get('x-files-count') || '0');
      const xmlCount = Number(res.headers.get('x-xml-count') || '0');
      const pdfCount = Number(res.headers.get('x-pdf-count') || '0');
      const detail =
        filesCount > 0
          ? `${filesCount} arquivo(s) (${xmlCount} XML · ${pdfCount} PDF) + RESUMO_NFS.txt`
          : filename;
      setFeedback(`Pacote ZIP baixado com sucesso: ${detail}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível baixar o pacote ZIP.');
    } finally {
      setDownloadingBatchType(null);
    }
  };

  const allVisibleSelected =
    filteredItems.length > 0 && visibleSelectedRgs.length === filteredItems.length;

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedRgs([]);
    } else {
      setSelectedRgs(filteredItems.map((i) => i.rg));
    }
  };

  const toggleRow = (rg: string) => {
    setSelectedRgs((prev) =>
      prev.includes(rg) ? prev.filter((item) => item !== rg) : [...prev, rg]
    );
  };

  const openStageModal = (
    rgs: string[],
    targetStage: NfRetornoStage,
    existingEq?: Equipment
  ) => {
    const today = getTodayIsoSp();
    setStageModalRgs(rgs);
    setModalStage(targetStage);
    if (existingEq) {
      setModalNfNumber(existingEq.nf_retorno_num || '');
      setModalAccessKey((existingEq.nf_retorno_access_key || '').replace(/\D/g, '').slice(0, 44));
      setModalSentDate((existingEq.nf_retorno_date || '').slice(0, 10) || today);
      setModalCollectedDate((existingEq.nf_retorno_collected_date || '').slice(0, 10) || today);
      setModalCollectedBy(existingEq.nf_retorno_collected_by || '');
      setModalNotes(existingEq.nf_retorno_collected_notes || existingEq.nf_retorno_notes || '');
    } else {
      setModalNfNumber('');
      setModalAccessKey('');
      setModalSentDate(today);
      setModalCollectedDate(today);
      setModalCollectedBy('');
      setModalNotes('');
    }
    setModalRecordExit(false);
  };

  const handleSaveStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stageModalRgs || stageModalRgs.length === 0) return;
    setModalSaving(true);
    setError('');
    try {
      await apiFetch('/api/equipments/quick-nf-retorno', {
        method: 'POST',
        body: JSON.stringify({
          rgs: stageModalRgs,
          stage: modalStage,
          marked: modalStage !== 'PENDENTE',
          nf_number: modalNfNumber.trim(),
          access_key: modalAccessKey.replace(/\D/g, '').slice(0, 44),
          sent_date: modalSentDate,
          issue_date: modalSentDate,
          collected_date: modalStage === 'RECOLHIDO' ? modalCollectedDate : '',
          collected_by: modalStage === 'RECOLHIDO' ? modalCollectedBy.trim() : '',
          collected_notes: modalStage === 'RECOLHIDO' ? modalNotes.trim() : '',
          notes: modalNotes.trim(),
          record_exit: modalStage === 'RECOLHIDO' && modalRecordExit,
        }),
      });
      const count = stageModalRgs.length;
      setFeedback(
        modalStage === 'RECOLHIDO'
          ? `${count} equipamento(s) marcado(s) como Recolhido pela Metalfrio${modalRecordExit ? ' com baixa no estoque' : ''}.`
          : modalStage === 'ENVIADA_MTF'
          ? `NF de Retorno registrada como Enviada p/ Metalfrio (${formatIsoDateBr(modalSentDate)}) para ${count} equipamento(s).`
          : `${count} equipamento(s) retornado(s) para Aguardando NF.`
      );
      setStageModalRgs(null);
      setSelectedRgs([]);
      await loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar etapa de NF de Retorno.');
    } finally {
      setModalSaving(false);
    }
  };

  const handleAddArbitraryRgs = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRgs = Array.from(
      new Set(
        addRgInput
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    if (parsedRgs.length === 0) {
      setError('Informe ao menos um RG válido.');
      return;
    }
    setAddRgSaving(true);
    setError('');
    try {
      const res = await apiFetch<{ ok: boolean; count: number; missing?: string[] }>(
        '/api/equipments/quick-nf-retorno',
        {
          method: 'POST',
          body: JSON.stringify({
            rgs: parsedRgs,
            stage: addRgStage,
            marked: addRgStage !== 'PENDENTE',
            nf_number: addRgNfNumber.trim(),
            access_key: addRgAccessKey.replace(/\D/g, '').slice(0, 44),
            sent_date: addRgSentDate,
            issue_date: addRgSentDate,
            collected_date: addRgStage === 'RECOLHIDO' ? addRgCollectedDate : '',
            collected_by: addRgStage === 'RECOLHIDO' ? addRgCollectedBy.trim() : '',
            collected_notes: addRgStage === 'RECOLHIDO' ? addRgNotes.trim() : '',
            notes: addRgNotes.trim(),
          }),
        }
      );
      const updatedCount = res.count || parsedRgs.length;
      setFeedback(
        `RG(s) incluído(s) no fluxo de NF de Retorno (${updatedCount} atualizado(s)).`
      );
      setAddRgModalOpen(false);
      setAddRgInput('');
      setAddRgNfNumber('');
      setAddRgAccessKey('');
      setAddRgNotes('');
      await loadItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível incluir o(s) RG(s).');
    } finally {
      setAddRgSaving(false);
    }
  };

  const handleExportExcel = (scope: 'all' | 'filtered') => {
    const dataset = scope === 'filtered' ? filteredItems : items;
    if (dataset.length === 0) {
      setError('Não há equipamentos para exportar neste filtro.');
      return;
    }
    const filterParts: string[] = [];
    if (scope === 'filtered') {
      if (stageFilter !== 'TODOS') filterParts.push(`Etapa: ${stageFilter}`);
      if (cddFilter !== 'TODOS') filterParts.push(`CDD: ${cddFilter}`);
      if (categoryFilter !== 'TODOS') filterParts.push(`Motivo: ${categoryFilter}`);
      if (q.trim()) filterParts.push(`Busca: "${q.trim()}"`);
    }
    const filename = exportNfRetornoWorkbook(dataset, {
      companyName: company?.name || 'Controle de Estoque',
      filterDescription: filterParts.length > 0 ? `Filtro: ${filterParts.join(' · ')}` : 'Base completa do fluxo MTF',
    });
    setFeedback(`Planilha gerada com sucesso: ${filename} (4 abas por etapa).`);
  };

  const hasFilters =
    stageFilter !== 'TODOS' ||
    cddFilter !== 'TODOS' ||
    categoryFilter !== 'TODOS' ||
    Boolean(mtfDateFrom) ||
    Boolean(mtfDateTo) ||
    Boolean(q.trim());

  const clearFilters = () => {
    setStageFilter('TODOS');
    setCddFilter('TODOS');
    setCategoryFilter('TODOS');
    setMtfDateFrom('');
    setMtfDateTo('');
    setQ('');
  };

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Receipt className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            NF de Retorno · Metalfrio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanhe sucatas, retidos no hub e descartes por etapa: Aguardando NF → NF Enviada p/ Metalfrio → Equipamentos Recolhidos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setXmlZipImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <FileArchive className="w-4 h-4" />
            Importar XMLs / ZIP
          </button>

          <button
            type="button"
            onClick={() => {
              const today = getTodayIsoSp();
              setAddRgStage('ENVIADA_MTF');
              setAddRgSentDate(today);
              setAddRgCollectedDate(today);
              setAddRgModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Incluir RG avulso
          </button>

          <button
            type="button"
            onClick={() => handleExportExcel('all')}
            disabled={items.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Exportar Planilha por Etapas (.xlsx)
          </button>
        </div>
      </div>

      {/* KPI Stage Selector Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStageFilter('TODOS')}
          className={`text-left p-4 rounded-xl border transition bg-white dark:bg-slate-900 ${
            stageFilter === 'TODOS'
              ? 'border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/15 dark:ring-slate-200/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] uppercase tracking-wide font-semibold text-slate-500 flex items-center justify-between">
            <span>Todos no Fluxo</span>
            <Filter className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
            {counts.total}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Sucatas, retidos e retornos</div>
        </button>

        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'PENDENTE' ? 'TODOS' : 'PENDENTE')}
          className={`text-left p-4 rounded-xl border transition bg-white dark:bg-slate-900 ${
            stageFilter === 'PENDENTE'
              ? 'border-amber-500 ring-1 ring-amber-500/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] uppercase tracking-wide font-semibold text-amber-700 dark:text-amber-400 flex items-center justify-between">
            <span>1. Aguardando NF</span>
            <Clock className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {counts.pendente}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Sem NF enviada p/ MTF</div>
        </button>

        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'ENVIADA_MTF' ? 'TODOS' : 'ENVIADA_MTF')}
          className={`text-left p-4 rounded-xl border transition bg-white dark:bg-slate-900 ${
            stageFilter === 'ENVIADA_MTF'
              ? 'border-blue-600 ring-1 ring-blue-600/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-blue-300'
          }`}
        >
          <div className="text-[11px] uppercase tracking-wide font-semibold text-blue-700 dark:text-blue-400 flex items-center justify-between">
            <span>2. NF Enviada MTF</span>
            <Send className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {counts.enviada}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Aguardando coleta Metalfrio</div>
        </button>

        <button
          type="button"
          onClick={() => setStageFilter(stageFilter === 'RECOLHIDO' ? 'TODOS' : 'RECOLHIDO')}
          className={`text-left p-4 rounded-xl border transition bg-white dark:bg-slate-900 ${
            stageFilter === 'RECOLHIDO'
              ? 'border-emerald-600 ring-1 ring-emerald-600/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-emerald-300'
          }`}
        >
          <div className="text-[11px] uppercase tracking-wide font-semibold text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
            <span>3. Recolhidos MTF</span>
            <Truck className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.recolhido}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Coleta finalizada</div>
        </button>
      </div>

      {/* Feedback & Errors */}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')} className="shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por RG, Nº NF, chave de acesso, modelo, CDD ou observação..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={cddFilter}
              onChange={(e) => setCddFilter(e.target.value)}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">CDD: Todos</option>
              {cddOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Motivo: Todos</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpar
              </button>
            )}

            {hasFilters && filteredItems.length > 0 && (
              <button
                type="button"
                onClick={() => handleExportExcel('filtered')}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Exportar Filtrados ({filteredItems.length})
              </button>
            )}
          </div>
        </div>

        {/* MTF Send Date Filter Bar */}
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Data Envio p/ MTF:
          </span>

          {availableMtfDates.length > 0 && (
            <select
              value={mtfDateFrom && !mtfDateTo ? mtfDateFrom : ''}
              onChange={(e) => {
                setMtfDateFrom(e.target.value);
                setMtfDateTo('');
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Selecionar dia enviado...</option>
              {availableMtfDates.map((d) => (
                <option key={d.date} value={d.date}>
                  {formatIsoDateBr(d.date)} ({d.count} {d.count === 1 ? 'item' : 'itens'})
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex items-center gap-1.5">
            <input
              type="date"
              value={mtfDateFrom}
              onChange={(e) => setMtfDateFrom(e.target.value)}
              title="Data exata de envio p/ MTF ou início do período"
              className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                mtfDateFrom
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
            <span className="text-[11px] text-slate-400">até</span>
            <input
              type="date"
              value={mtfDateTo}
              onChange={(e) => setMtfDateTo(e.target.value)}
              title="Fim do período (opcional — deixe em branco para filtrar só o dia ao lado)"
              className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                mtfDateTo
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              const today = getTodayIsoSp();
              setMtfDateFrom(today);
              setMtfDateTo('');
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Hoje
          </button>

          {(mtfDateFrom || mtfDateTo) && (
            <button
              type="button"
              onClick={() => {
                setMtfDateFrom('');
                setMtfDateTo('');
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              Limpar data
            </button>
          )}
        </div>

        {/* Quick Copy & Batch ZIP Download Strip (operates on selected rows or current filtered view) */}
        {actionScopeItems.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1 tabular-nums">
                {visibleSelectedRgs.length > 0
                  ? `Selecionados (${visibleSelectedRgs.length}):`
                  : `Lote visível (${filteredItems.length}):`}
              </span>
              <button
                type="button"
                onClick={handleCopyBatchNfs}
                disabled={batchSummaryStats.nfs.length === 0}
                title="Copiar todos os números únicos de NF do lote"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 disabled:opacity-45"
              >
                {copiedTag === 'batch:nfs' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span className="tabular-nums">
                  {copiedTag === 'batch:nfs'
                    ? 'NFs copiadas!'
                    : `Copiar Nº NFs (${batchSummaryStats.nfs.length})`}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyBatchKeys}
                disabled={batchSummaryStats.keys.length === 0}
                title="Copiar todas as chaves de acesso (44 dígitos) únicas do lote"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 disabled:opacity-45"
              >
                {copiedTag === 'batch:keys' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                )}
                <span className="tabular-nums">
                  {copiedTag === 'batch:keys'
                    ? 'Chaves copiadas!'
                    : `Copiar Chaves (${batchSummaryStats.keys.length})`}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyBatchSummary}
                disabled={batchSummaryStats.nfs.length === 0 && batchSummaryStats.keys.length === 0}
                title="Copiar resumo agrupado (NF + Chave + RGs) pronto para e-mail ou WhatsApp"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 disabled:opacity-45"
              >
                {copiedTag === 'batch:summary' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Receipt className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{copiedTag === 'batch:summary' ? 'Resumo copiado!' : 'Copiar Resumo MTF'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDownloadBatchZip('ALL')}
                disabled={batchSummaryStats.anyDocItems === 0 || downloadingBatchType !== null}
                title="Baixar pacote ZIP organizado (pastas XML/ e PDF/ + RESUMO_NFS.txt sem arquivos duplicados)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-45"
              >
                {downloadingBatchType === 'ALL' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileArchive className="w-3.5 h-3.5" />
                )}
                <span>Baixar XML + PDF (.zip)</span>
              </button>

              <button
                type="button"
                onClick={() => handleDownloadBatchZip('XML')}
                disabled={batchSummaryStats.xmlItems === 0 || downloadingBatchType !== null}
                title="Baixar apenas os XMLs anexados em um arquivo ZIP"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-900/40 disabled:opacity-45"
              >
                {downloadingBatchType === 'XML' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5" />
                )}
                <span>Só XMLs</span>
              </button>

              <button
                type="button"
                onClick={() => handleDownloadBatchZip('PDF')}
                disabled={batchSummaryStats.pdfItems === 0 || downloadingBatchType !== null}
                title="Baixar apenas os PDFs (DANFE) anexados em um arquivo ZIP"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 disabled:opacity-45"
              >
                {downloadingBatchType === 'PDF' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>Só PDFs</span>
              </button>
            </div>
          </div>
        )}

        {/* Batch selection stage actions */}
        {visibleSelectedRgs.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                Etapa ({visibleSelectedRgs.length}):
              </span>
              <button
                type="button"
                onClick={() => openStageModal(visibleSelectedRgs, 'ENVIADA_MTF')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Send className="w-3.5 h-3.5" />
                Marcar NF Enviada p/ MTF
              </button>
              <button
                type="button"
                onClick={() => setBatchFiscalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Anexar XML / PDF em Lote
              </button>
              <button
                type="button"
                onClick={() => openStageModal(visibleSelectedRgs, 'RECOLHIDO')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
              >
                <Truck className="w-3.5 h-3.5" />
                Marcar como Recolhidos
              </button>
              <button
                type="button"
                onClick={() => setBatchDatesOpen(true)}
                title="Alterar em lote a Data de Envio p/ MTF e/ou a Data de Recolha mantendo NF, chave e anexos intactos"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
              >
                <Calendar className="w-3.5 h-3.5" />
                Alterar Datas (Envio / Recolha)
              </button>
              <button
                type="button"
                onClick={() => openStageModal(visibleSelectedRgs, 'PENDENTE')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
              >
                Voltar p/ Pendente
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRgs([])}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            >
              Limpar seleção
            </button>
          </div>
        )}
      </div>

      {/* Main List: Mobile Cards (md:hidden) + Desktop Table (hidden md:block) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {loading ? (
            <div className="p-6 text-center text-sm text-slate-500">Carregando controle de NF de Retorno...</div>
          ) : paginatedItems.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Nenhum equipamento encontrado nesta etapa ou filtro.</div>
          ) : (
            paginatedItems.map((eq) => {
              const stage = getEquipmentNfRetornoStage(eq);
              const category = getReturnCategoryLabel(eq);
              const sentDateBr = formatIsoDateBr(eq.nf_retorno_date);
              const collectedDateBr = formatIsoDateBr(eq.nf_retorno_collected_date);
              const isSelected = selectedRgs.includes(eq.rg);
              return (
                <div
                  key={eq.rg}
                  className={`p-3.5 space-y-2.5 ${isSelected ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleRow(eq.rg)}
                        className="p-1 text-slate-500 hover:text-blue-600 shrink-0"
                        aria-label={`Selecionar RG ${eq.rg}`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-5 h-5 text-blue-600" />
                        ) : (
                          <Square className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEquipment ? onOpenEquipment(eq.rg) : onOpenFiscalSheet(eq.rg)
                            }
                            className="font-mono font-bold text-sm text-blue-700 dark:text-blue-400 hover:underline text-left"
                          >
                            RG {eq.rg}
                          </button>
                          <FiscalPairBadge equipment={eq} />
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                          {eq.cdd || '—'} · {eq.logomarca || '—'} · {eq.modelo || '—'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-1 rounded-md text-xs font-semibold border ${
                        stage === 'RECOLHIDO'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                          : stage === 'ENVIADA_MTF'
                          ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                      }`}
                    >
                      {stage === 'RECOLHIDO'
                        ? 'Recolhido'
                        : stage === 'ENVIADA_MTF'
                        ? 'Enviada MTF'
                        : 'Aguardando NF'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/40 rounded-lg p-2.5">
                    <div>
                      <span className="text-slate-400 block">Motivo</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{category}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">NF Retorno</span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                        {eq.nf_retorno_num || 'Sem NF'}
                      </span>
                    </div>
                    {sentDateBr && (
                      <div>
                        <span className="text-slate-400 block">Envio MTF</span>
                        <span>{sentDateBr}</span>
                      </div>
                    )}
                    {collectedDateBr && (
                      <div>
                        <span className="text-slate-400 block">Recolha</span>
                        <span>{collectedDateBr}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {stage === 'PENDENTE' && (
                      <button
                        type="button"
                        onClick={() => openStageModal([eq.rg], 'ENVIADA_MTF', eq)}
                        className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold"
                      >
                        Marcar Enviada MTF
                      </button>
                    )}
                    {stage === 'ENVIADA_MTF' && (
                      <button
                        type="button"
                        onClick={() => openStageModal([eq.rg], 'RECOLHIDO', eq)}
                        className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                      >
                        Confirmar Recolha
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenFiscalSheet(eq.rg)}
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      NFs / Anexos
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table View (untouched) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase text-slate-500">
                <th className="w-10 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    title="Selecionar todos visíveis"
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-2.5">CDD</th>
                <th className="px-3 py-2.5">RG</th>
                <th className="px-3 py-2.5">Equipamento</th>
                <th className="px-3 py-2.5">Motivo / Status</th>
                <th className="px-3 py-2.5">Etapa MTF</th>
                <th className="px-3 py-2.5">NF Retorno &amp; Envio</th>
                <th className="px-3 py-2.5">Recolhimento / Obs.</th>
                <th className="px-3 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Carregando controle de NF de Retorno...
                  </td>
                </tr>
              ) : paginatedItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Nenhum equipamento encontrado nesta etapa ou filtro.
                  </td>
                </tr>
              ) : (
                paginatedItems.map((eq) => {
                  const stage = getEquipmentNfRetornoStage(eq);
                  const category = getReturnCategoryLabel(eq);
                  const sentDateBr = formatIsoDateBr(eq.nf_retorno_date);
                  const collectedDateBr = formatIsoDateBr(eq.nf_retorno_collected_date);
                  const isSelected = selectedRgs.includes(eq.rg);

                  return (
                    <tr
                      key={eq.rg}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleRow(eq.rg)}
                          className="text-slate-500 hover:text-blue-600"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                        {eq.cdd || '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenEquipment ? onOpenEquipment(eq.rg) : onOpenFiscalSheet(eq.rg)
                              }
                              className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline text-left tabular-nums"
                            >
                              {eq.rg}
                            </button>
                            <FiscalPairBadge equipment={eq} />
                          </div>
                          {eq.is_active === 0 && (
                            <span className="text-[10px] font-medium text-slate-500">
                              Saída registrada
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {eq.logomarca || '—'} · {eq.modelo || '—'}
                        </div>
                        {(eq.etiqueta || eq.voltagem) && (
                          <div className="text-[11px] text-slate-500 font-mono">
                            {eq.etiqueta ? `Etiq ${eq.etiqueta}` : ''}
                            {eq.etiqueta && eq.voltagem ? ' · ' : ''}
                            {eq.voltagem ? `${eq.voltagem}V` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {category}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {eq.status || '—'}
                          {eq.condicao ? ` · ${eq.condicao}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {stage === 'RECOLHIDO' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            Recolhido MTF
                          </span>
                        ) : stage === 'ENVIADA_MTF' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200 font-semibold">
                            <Send className="w-3 h-3" />
                            NF Enviada MTF
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 font-semibold">
                            <Clock className="w-3 h-3" />
                            Aguardando NF
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {stage === 'PENDENTE' && !eq.nf_retorno_num && !eq.nf_retorno_access_key ? (
                          <span className="text-slate-400">Sem NF enviada</span>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                              <span>
                                {eq.nf_retorno_num ? `NF #${eq.nf_retorno_num}` : 'NF sem nº'}
                              </span>
                              {eq.nf_retorno_num && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void triggerCopy(
                                      String(eq.nf_retorno_num).trim(),
                                      `nf:${eq.rg}`
                                    )
                                  }
                                  title="Copiar número da NF"
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-sans font-semibold transition ${
                                    copiedTag === `nf:${eq.rg}`
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300'
                                  }`}
                                >
                                  {copiedTag === `nf:${eq.rg}` ? (
                                    <>
                                      <Check className="w-2.5 h-2.5" />
                                      Copiado
                                    </>
                                  ) : (
                                    <Copy className="w-2.5 h-2.5" />
                                  )}
                                </button>
                              )}
                              {sentDateBr && (
                                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                  · {sentDateBr}
                                </span>
                              )}
                            </div>

                            {eq.nf_retorno_access_key && (
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
                                  title={eq.nf_retorno_access_key}
                                >
                                  {formatShortAccessKey(eq.nf_retorno_access_key)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void triggerCopy(
                                      String(eq.nf_retorno_access_key || '').replace(/\D/g, ''),
                                      `key:${eq.rg}`
                                    )
                                  }
                                  title={`Copiar chave completa: ${eq.nf_retorno_access_key}`}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition ${
                                    copiedTag === `key:${eq.rg}`
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300'
                                  }`}
                                >
                                  {copiedTag === `key:${eq.rg}` ? (
                                    <>
                                      <Check className="w-2.5 h-2.5" />
                                      Chave copiada
                                    </>
                                  ) : (
                                    <>
                                      <KeyRound className="w-2.5 h-2.5" />
                                      Copiar chave
                                    </>
                                  )}
                                </button>
                              </div>
                            )}

                            {(eq.nf_retorno_has_pdf ||
                              eq.nf_retorno_pdf_id ||
                              eq.nf_retorno_has_xml ||
                              eq.nf_retorno_xml_id) && (
                              <div className="flex items-center gap-1.5 text-[10px]">
                                {eq.nf_retorno_pdf_id ? (
                                  <a
                                    href={buildAuthenticatedFileUrl(
                                      `/api/attachments/${eq.nf_retorno_pdf_id}/file?download=1`
                                    )}
                                    download
                                    title="Baixar PDF (DANFE) desta NF"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                                  >
                                    <FileText className="w-2.5 h-2.5" />
                                    PDF
                                    <Download className="w-2.5 h-2.5 opacity-80" />
                                  </a>
                                ) : eq.nf_retorno_has_pdf ? (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                                    <FileText className="w-3 h-3" />
                                    PDF
                                  </span>
                                ) : null}
                                {eq.nf_retorno_xml_id ? (
                                  <a
                                    href={buildAuthenticatedFileUrl(
                                      `/api/attachments/${eq.nf_retorno_xml_id}/file?download=1`
                                    )}
                                    download
                                    title="Baixar XML desta NF"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/50"
                                  >
                                    <FileCode2 className="w-2.5 h-2.5" />
                                    XML
                                    <Download className="w-2.5 h-2.5 opacity-80" />
                                  </a>
                                ) : eq.nf_retorno_has_xml ? (
                                  <span className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 font-semibold">
                                    <FileCode2 className="w-3 h-3" />
                                    XML
                                  </span>
                                ) : null}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 max-w-[220px]">
                        {stage === 'RECOLHIDO' ? (
                          <div className="space-y-0.5">
                            <div className="font-mono font-medium text-emerald-700 dark:text-emerald-300">
                              {collectedDateBr ? `Coleta ${collectedDateBr}` : 'Coleta confirmada'}
                            </div>
                            {eq.nf_retorno_collected_by && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate" title={eq.nf_retorno_collected_by}>
                                {eq.nf_retorno_collected_by}
                              </div>
                            )}
                            {(eq.nf_retorno_collected_notes || eq.nf_retorno_notes) && (
                              <div
                                className="text-[11px] text-slate-500 truncate"
                                title={eq.nf_retorno_collected_notes || eq.nf_retorno_notes || undefined}
                              >
                                {eq.nf_retorno_collected_notes || eq.nf_retorno_notes}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div
                            className="text-[11px] text-slate-500 truncate"
                            title={eq.nf_retorno_notes || eq.tag_comment || ''}
                          >
                            {eq.nf_retorno_notes || eq.tag_comment || '—'}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {stage === 'PENDENTE' && (
                            <button
                              type="button"
                              onClick={() => openStageModal([eq.rg], 'ENVIADA_MTF', eq)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white font-semibold hover:bg-blue-700"
                            >
                              <Send className="w-3 h-3" />
                              Enviar NF
                            </button>
                          )}
                          {stage === 'ENVIADA_MTF' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openStageModal([eq.rg], 'RECOLHIDO', eq)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                              >
                                <Truck className="w-3 h-3" />
                                Recolhido
                              </button>
                              <button
                                type="button"
                                onClick={() => openStageModal([eq.rg], 'ENVIADA_MTF', eq)}
                                className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Editar
                              </button>
                            </>
                          )}
                          {stage === 'RECOLHIDO' && (
                            <button
                              type="button"
                              onClick={() => openStageModal([eq.rg], 'RECOLHIDO', eq)}
                              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Editar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenFiscalSheet(eq.rg)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            NFs / Anexos
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span className="tabular-nums">
            Exibindo {paginatedItems.length} de {filteredItems.length} filtrado(s) ({items.length} total) · Página {safeNfPage} de {nfTotalPages}
          </span>
          {nfTotalPages > 1 ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeNfPage <= 1}
                onClick={() => setNfPage((p) => Math.max(1, p - 1))}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-xs disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={safeNfPage >= nfTotalPages}
                onClick={() => setNfPage((p) => Math.min(nfTotalPages, p + 1))}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-xs disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Próxima
              </button>
            </div>
          ) : (
            <span className="hidden sm:inline">
              Clique no RG para abrir a ficha completa ou use NFs / Anexos para XML e PDF.
            </span>
          )}
        </div>
      </div>

      {/* Stage Action Modal */}
      {stageModalRgs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveStage}
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-base flex items-center gap-2 text-slate-900 dark:text-white">
                {modalStage === 'RECOLHIDO' ? (
                  <Truck className="w-4 h-4 text-emerald-600" />
                ) : modalStage === 'ENVIADA_MTF' ? (
                  <Send className="w-4 h-4 text-blue-600" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600" />
                )}
                Atualizar Etapa MTF ({stageModalRgs.length}{' '}
                {stageModalRgs.length === 1 ? 'equipamento' : 'equipamentos'})
              </h3>
              <button
                type="button"
                onClick={() => setStageModalRgs(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono text-slate-700 dark:text-slate-200 max-h-20 overflow-y-auto">
                RG: {stageModalRgs.join(', ')}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setModalStage('ENVIADA_MTF')}
                  className={`p-2 rounded-lg border font-semibold text-center transition ${
                    modalStage === 'ENVIADA_MTF'
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  NF Enviada MTF
                </button>
                <button
                  type="button"
                  onClick={() => setModalStage('RECOLHIDO')}
                  className={`p-2 rounded-lg border font-semibold text-center transition ${
                    modalStage === 'RECOLHIDO'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Recolhido MTF
                </button>
                <button
                  type="button"
                  onClick={() => setModalStage('PENDENTE')}
                  className={`p-2 rounded-lg border font-semibold text-center transition ${
                    modalStage === 'PENDENTE'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Aguardando NF
                </button>
              </div>

              {modalStage !== 'PENDENTE' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                        Número da NF de Retorno
                      </label>
                      <input
                        type="text"
                        value={modalNfNumber}
                        onChange={(e) => setModalNfNumber(e.target.value)}
                        placeholder="Ex: 001234"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                        Data de Envio p/ Metalfrio
                      </label>
                      <input
                        type="date"
                        value={modalSentDate}
                        onChange={(e) => setModalSentDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-medium text-slate-600 dark:text-slate-300">
                        Chave de Acesso NF-e (44 dígitos · opcional)
                      </label>
                      {modalAccessKey.length > 0 && (
                        <span
                          className={`text-[10px] font-mono tabular-nums ${
                            modalAccessKey.length === 44
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {modalAccessKey.length}/44 dígitos
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={modalAccessKey}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 44);
                        setModalAccessKey(digits);
                        if (digits.length === 44 && !modalNfNumber.trim()) {
                          const decoded = decodeNFeAccessKey(digits);
                          if (decoded?.nfNumber) setModalNfNumber(decoded.nfNumber);
                        }
                      }}
                      placeholder="Cole a chave de 44 dígitos para preencher o nº da NF automaticamente"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-[11px]"
                    />
                  </div>

                  {modalStage === 'RECOLHIDO' && (
                    <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-medium mb-1 text-emerald-900 dark:text-emerald-200">
                            Data do Recolhimento
                          </label>
                          <input
                            type="date"
                            value={modalCollectedDate}
                            onChange={(e) => setModalCollectedDate(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-medium mb-1 text-emerald-900 dark:text-emerald-200">
                            Motorista / Romaneio / Resp.
                          </label>
                          <input
                            type="text"
                            value={modalCollectedBy}
                            onChange={(e) => setModalCollectedBy(e.target.value)}
                            placeholder="Ex: Transp. Metalfrio · Romaneio 45"
                            className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800"
                          />
                        </div>
                      </div>

                      <label className="flex items-start gap-2 text-[11px] text-emerald-900 dark:text-emerald-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={modalRecordExit}
                          onChange={(e) => setModalRecordExit(e.target.checked)}
                          className="mt-0.5 rounded border-emerald-400"
                        />
                        <span>
                          Dar <strong>baixa / saída no Estoque</strong> agora (o item permanece visível aqui na etapa Recolhidos e sai do estoque ativo).
                        </span>
                      </label>
                    </div>
                  )}

                  <div>
                    <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                      Observação / Lote (opcional)
                    </label>
                    <input
                      type="text"
                      value={modalNotes}
                      onChange={(e) => setModalNotes(e.target.value)}
                      placeholder="Ex: Lote sucata enviado por e-mail / Retido Hub"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setStageModalRgs(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={modalSaving}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
                  modalStage === 'RECOLHIDO'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : modalStage === 'PENDENTE'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {modalSaving ? 'Salvando...' : 'Salvar Etapa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Arbitrary RG Modal */}
      {addRgModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleAddArbitraryRgs}
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-base flex items-center gap-2 text-slate-900 dark:text-white">
                <Plus className="w-4 h-4 text-blue-600" />
                Incluir RG Avulso no Fluxo de NF Retorno
              </h3>
              <button
                type="button"
                onClick={() => setAddRgModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                  RG(s) do Estoque (um por linha ou separados por vírgula)
                </label>
                <textarea
                  rows={3}
                  required
                  value={addRgInput}
                  onChange={(e) => setAddRgInput(e.target.value)}
                  placeholder="Ex: AMBCHOP12345, 2014.00.10"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAddRgStage('ENVIADA_MTF')}
                  className={`p-2 rounded-lg border font-semibold ${
                    addRgStage === 'ENVIADA_MTF'
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  NF Enviada p/ Metalfrio
                </button>
                <button
                  type="button"
                  onClick={() => setAddRgStage('RECOLHIDO')}
                  className={`p-2 rounded-lg border font-semibold ${
                    addRgStage === 'RECOLHIDO'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Já Recolhido pela Metalfrio
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                    Número da NF
                  </label>
                  <input
                    type="text"
                    value={addRgNfNumber}
                    onChange={(e) => setAddRgNfNumber(e.target.value)}
                    placeholder="Ex: 001234"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                    Data de Envio MTF
                  </label>
                  <input
                    type="date"
                    value={addRgSentDate}
                    onChange={(e) => setAddRgSentDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-medium text-slate-600 dark:text-slate-300">
                    Chave de Acesso NF-e (44 dígitos · opcional)
                  </label>
                  {addRgAccessKey.length > 0 && (
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        addRgAccessKey.length === 44
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {addRgAccessKey.length}/44 dígitos
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={addRgAccessKey}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 44);
                    setAddRgAccessKey(digits);
                    if (digits.length === 44 && !addRgNfNumber.trim()) {
                      const decoded = decodeNFeAccessKey(digits);
                      if (decoded?.nfNumber) setAddRgNfNumber(decoded.nfNumber);
                    }
                  }}
                  placeholder="Cole a chave de 44 dígitos para extrair o nº da NF automaticamente"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-[11px]"
                />
              </div>

              {addRgStage === 'RECOLHIDO' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                      Data do Recolhimento
                    </label>
                    <input
                      type="date"
                      value={addRgCollectedDate}
                      onChange={(e) => setAddRgCollectedDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                      Motorista / Romaneio
                    </label>
                    <input
                      type="text"
                      value={addRgCollectedBy}
                      onChange={(e) => setAddRgCollectedBy(e.target.value)}
                      placeholder="Ex: Coleta MTF"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                  Observação / Lote
                </label>
                <input
                  type="text"
                  value={addRgNotes}
                  onChange={(e) => setAddRgNotes(e.target.value)}
                  placeholder="Ex: Retido no Hub / Descarte autorizado"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAddRgModalOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={addRgSaving}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
              >
                {addRgSaving ? 'Incluindo...' : 'Incluir no Fluxo'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch XML / PDF Attachment Modal */}
      <BatchFiscalModal
        open={batchFiscalOpen}
        selectedRgs={visibleSelectedRgs}
        onClose={() => setBatchFiscalOpen(false)}
        onSuccess={(count, nfLabel) => {
          setBatchFiscalOpen(false);
          setSelectedRgs([]);
          setFeedback(`${nfLabel} anexada com sucesso para ${count} equipamento(s)!`);
          loadItems();
        }}
      />

      {/* Batch ZIP/XML Reader & RG Linker Modal */}
      <XmlZipImportModal
        open={xmlZipImportOpen}
        onClose={() => setXmlZipImportOpen(false)}
        onSuccess={({ xmlCount, linkedCount, missingRgs }) => {
          setXmlZipImportOpen(false);
          setSelectedRgs([]);
          const missingNote =
            missingRgs.length > 0
              ? ` (RGs não encontrados no estoque: ${missingRgs.slice(0, 5).join(', ')}${missingRgs.length > 5 ? '…' : ''})`
              : '';
          setFeedback(
            `${xmlCount} XML(s) importado(s) e vinculado(s) com sucesso em ${linkedCount} equipamento(s) na ficha do estoque!${missingNote}`
          );
          loadItems();
        }}
      />
      {/* Batch Return Dates Modal (Envio MTF / Recolha) */}
      <BatchReturnDatesModal
        open={batchDatesOpen}
        selectedRgs={visibleSelectedRgs}
        onClose={() => setBatchDatesOpen(false)}
        onSuccess={({ updatedCount, sentDateLabel, collectedDateLabel }) => {
          setBatchDatesOpen(false);
          setSelectedRgs([]);
          const parts = [sentDateLabel, collectedDateLabel].filter(Boolean).join(' · ');
          setFeedback(
            `Datas atualizadas em lote para ${updatedCount} equipamento(s)${parts ? ` (${parts})` : ''}!`
          );
          loadItems();
        }}
      />
    </div>
  );
};
