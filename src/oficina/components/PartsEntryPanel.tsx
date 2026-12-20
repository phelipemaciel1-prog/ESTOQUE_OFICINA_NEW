import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { apiFetch } from '../../lib/api';
import { getTodayIsoSp } from '../../lib/brTime';
import { parseNFeXml } from '../../lib/nfeXmlParser';
import type { PartReferenceType } from '../types';
import type { WorkshopPart } from './PartsCatalogView';
import {
  FileCode2,
  FilePlus2,
  History,
  Upload,
  Plus,
  Trash2,
  Check,
  AlertCircle,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Package,
} from 'lucide-react';

interface EntryHistoryItem {
  id: number;
  entry_id: number;
  part_id: number | null;
  code: string;
  name: string;
  quantity: number;
  unit: string;
  unit_price: number;
  reference_type: PartReferenceType;
  matched_existing: boolean;
  created_at: string;
}

interface EntryHistoryRow {
  id: number;
  entry_type: 'XML' | 'MANUAL' | string;
  invoice_number: string;
  nfe_key: string;
  entry_date: string;
  supplier: string;
  reference_type: PartReferenceType;
  notes: string;
  total_items: number;
  total_qty: number;
  created_by: string;
  created_at: string;
  items: EntryHistoryItem[];
}

interface DraftEntryLine {
  uid: string;
  selected: boolean;
  part_id: number | null;
  code: string;
  name: string;
  quantity: number;
  unit: string;
  unit_price: number;
  reference_type: PartReferenceType;
  shelf: string;
  rack_level: string;
  box: string;
}

interface XmlDraftBatch {
  uid: string;
  fileName: string;
  invoice_number: string;
  nfe_key: string;
  entry_date: string;
  supplier: string;
  reference_type: PartReferenceType;
  notes: string;
  items: DraftEntryLine[];
  error?: string;
}

interface PartsEntryPanelProps {
  workshopParts: WorkshopPart[];
  allowCreate: boolean;
  onEntrySaved: (summaryMessage: string, createdOrUpdatedNames: string[]) => void | Promise<void>;
}

function makeUid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeLookup(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function parseBrNumeric(raw: string, fallback = 0): number {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  // Format like "1.234,50" -> "1234.50" or "2,0000" -> "2.0000"
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : fallback;
}

function detectReferenceHint(text: string): PartReferenceType {
  const up = String(text || '').toUpperCase();
  if (!up.trim()) return '';
  // 1. Prioritize full OAMB code with trailing numbers (e.g., OAMB12345, OAMB-00987, OAMB 55412)
  const oambNum = up.match(/\bO\.?A\.?M\.?B([\s\-/.:#]*)(\d[A-Z0-9\-/.]*)\b/);
  if (oambNum) {
    const sep = oambNum[1].includes('-') ? '-' : oambNum[1].includes('/') ? '/' : '';
    return `OAMB${sep}${oambNum[2]}`.slice(0, 60);
  }
  // 2. Prioritize full AMB code with trailing numbers (e.g., AMB12345, AMB-00412, AMB 9981)
  const ambNum = up.match(/\bAMB([\s\-/.:#]*)(\d[A-Z0-9\-/.]*)\b/);
  if (ambNum) {
    const sep = ambNum[1].includes('-') ? '-' : ambNum[1].includes('/') ? '/' : '';
    return `AMB${sep}${ambNum[2]}`.slice(0, 60);
  }
  // 3. Bare OAMB / AMB fallback
  if (/\bOAMB\b|O\.A\.M\.B/.test(up)) return 'OAMB';
  if (/\bAMB\b|\bAMBEV\b/.test(up)) return 'AMB';
  return '';
}

function applyRefPrefix(current: string, prefix: 'AMB' | 'OAMB'): string {
  const clean = String(current || '').trim().toUpperCase();
  if (!clean) return prefix;
  if (/^OAMB/i.test(clean)) return `${prefix}${clean.slice(4)}`.slice(0, 60);
  if (/^AMB/i.test(clean)) return `${prefix}${clean.slice(3)}`.slice(0, 60);
  return `${prefix}${clean}`.slice(0, 60);
}

function getRefGroup(val: string): 'OAMB' | 'AMB' | '' {
  const up = String(val || '').trim().toUpperCase();
  if (!up) return '';
  if (up.startsWith('OAMB')) return 'OAMB';
  if (up.startsWith('AMB')) return 'AMB';
  return '';
}

function formatBrDate(iso: string): string {
  const clean = String(iso || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-');
    return `${d}/${m}/${y}`;
  }
  return clean || '—';
}

function createEmptyManualLine(defaultRef: PartReferenceType): DraftEntryLine {
  return {
    uid: makeUid(),
    selected: true,
    part_id: null,
    code: '',
    name: '',
    quantity: 1,
    unit: 'UN',
    unit_price: 0,
    reference_type: defaultRef,
    shelf: '',
    rack_level: '',
    box: '',
  };
}

export const PartsEntryPanel: React.FC<PartsEntryPanelProps> = ({
  workshopParts,
  allowCreate,
  onEntrySaved,
}) => {
  const [mode, setMode] = useState<'xml' | 'manual' | 'history'>('xml');
  const [localError, setLocalError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // XML state
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingXml, setIsDraggingXml] = useState(false);
  const [xmlBatches, setXmlBatches] = useState<XmlDraftBatch[]>([]);
  const [activeBatchUid, setActiveBatchUid] = useState<string>('');

  // Manual entry state
  const [manualDate, setManualDate] = useState<string>(() => getTodayIsoSp());
  const [manualInvoice, setManualInvoice] = useState('');
  const [manualSupplier, setManualSupplier] = useState('');
  const [manualRef, setManualRef] = useState<PartReferenceType>('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualLines, setManualLines] = useState<DraftEntryLine[]>(() => [createEmptyManualLine('')]);

  // History state
  const [entries, setEntries] = useState<EntryHistoryRow[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyRefFilter, setHistoryRefFilter] = useState<'TODAS' | 'AMB' | 'OAMB'>('TODAS');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'TODOS' | 'XML' | 'MANUAL'>('TODOS');
  const [expandedEntryId, setExpandedEntryId] = useState<number | null>(null);

  // Fast index of existing physical parts for automatic matching
  const partsLookup = useMemo(() => {
    const byId = new Map<number, WorkshopPart>();
    const byCode = new Map<string, WorkshopPart>();
    const byName = new Map<string, WorkshopPart>();
    for (const p of workshopParts) {
      byId.set(p.id, p);
      if (p.code?.trim()) {
        byCode.set(normalizeLookup(p.code), p);
      }
      if (p.name?.trim()) {
        byName.set(normalizeLookup(p.name), p);
      }
    }
    return { byId, byCode, byName };
  }, [workshopParts]);

  const sortedCatalogParts = useMemo(
    () =>
      [...workshopParts]
        .filter((p) => !p.to_identify)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR', { numeric: true, sensitivity: 'base' })),
    [workshopParts]
  );

  const resolveMatchedPart = useCallback(
    (line: Pick<DraftEntryLine, 'part_id' | 'code' | 'name'>): WorkshopPart | null => {
      if (line.part_id && partsLookup.byId.has(line.part_id)) {
        return partsLookup.byId.get(line.part_id) || null;
      }
      if (line.code.trim()) {
        const hit = partsLookup.byCode.get(normalizeLookup(line.code));
        if (hit) return hit;
      }
      if (line.name.trim()) {
        const hit = partsLookup.byName.get(normalizeLookup(line.name));
        if (hit) return hit;
      }
      return null;
    },
    [partsLookup]
  );

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const params = new URLSearchParams();
      if (historySearch.trim()) params.set('search', historySearch.trim());
      if (historyRefFilter !== 'TODAS') params.set('reference_type', historyRefFilter);
      if (historyTypeFilter !== 'TODOS') params.set('entry_type', historyTypeFilter);
      params.set('limit', '100');
      const res = await apiFetch<{ entries: EntryHistoryRow[] }>(`/api/oficina/parts/entries?${params.toString()}`);
      setEntries(res.entries || []);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao carregar notas lançadas.');
    } finally {
      setLoadingEntries(false);
    }
  }, [historySearch, historyRefFilter, historyTypeFilter]);

  useEffect(() => {
    if (mode === 'history') {
      void loadEntries();
    }
  }, [mode, loadEntries]);

  // --- XML Parsing ---
  const processXmlFiles = useCallback(
    async (files: FileList | File[]) => {
      setLocalError('');
      const fileArray = Array.from(files || []).filter((f) => f.name.toLowerCase().endsWith('.xml') || f.type.includes('xml'));
      if (fileArray.length === 0) {
        setLocalError('Selecione ao menos um arquivo .xml de Nota Fiscal (NF-e).');
        return;
      }

      const nextBatches: XmlDraftBatch[] = [];
      for (const file of fileArray) {
        try {
          const text = await file.text();
          const parsed = parseNFeXml(text);
          const refHint = detectReferenceHint(
            `${parsed.xPed || ''} ${parsed.infCpl} ${parsed.infAdFisco || ''} ${parsed.natOp} ${parsed.emitente.nome} ${parsed.destinatario.nome}`
          );
          const items: DraftEntryLine[] = (parsed.itens || []).map((it) => {
            const qty = Math.max(1, Math.round(parseBrNumeric(it.quantidade, 1)));
            const unitPrice = Math.max(0, parseBrNumeric(it.valorUnitario, 0));
            const itemHint =
              detectReferenceHint(`${it.xPed || ''} ${it.infAdProd || ''} ${it.codigo} ${it.descricao}`) || refHint;
            const matched = resolveMatchedPart({
              part_id: null,
              code: it.codigo,
              name: it.descricao,
            });
            return {
              uid: makeUid(),
              selected: true,
              part_id: matched?.id ?? null,
              code: (it.codigo || '').trim().toUpperCase(),
              name: (it.descricao || '').trim(),
              quantity: qty,
              unit: (it.unidade || 'UN').trim().toUpperCase().slice(0, 12) || 'UN',
              unit_price: unitPrice,
              reference_type: itemHint || matched?.reference_type || '',
              shelf: matched?.shelf || '',
              rack_level: matched?.rack_level || '',
              box: matched?.box || '',
            };
          });

          nextBatches.push({
            uid: makeUid(),
            fileName: file.name,
            invoice_number: parsed.nNF || '',
            nfe_key: parsed.chaveAcesso || '',
            entry_date: parsed.issueDate || getTodayIsoSp(),
            supplier: parsed.emitente.nome || parsed.emitente.fantasia || '',
            reference_type: refHint,
            notes: parsed.natOp ? `NF-e · ${parsed.natOp}` : '',
            items,
          });
        } catch (err) {
          nextBatches.push({
            uid: makeUid(),
            fileName: file.name,
            invoice_number: '',
            nfe_key: '',
            entry_date: getTodayIsoSp(),
            supplier: '',
            reference_type: '',
            notes: '',
            items: [],
            error: err instanceof Error ? err.message : 'XML inválido ou fora do padrão NF-e.',
          });
        }
      }

      setXmlBatches((prev) => {
        const merged = [...prev, ...nextBatches];
        if (!activeBatchUid && nextBatches[0]) {
          setActiveBatchUid(nextBatches[0].uid);
        }
        return merged;
      });
      if (nextBatches[0]) {
        setActiveBatchUid(nextBatches[0].uid);
      }
    },
    [activeBatchUid, resolveMatchedPart]
  );

  const activeBatch = useMemo(
    () => xmlBatches.find((b) => b.uid === activeBatchUid) || xmlBatches[0] || null,
    [xmlBatches, activeBatchUid]
  );

  const updateActiveBatch = (updater: (b: XmlDraftBatch) => XmlDraftBatch) => {
    if (!activeBatch) return;
    setXmlBatches((prev) => prev.map((b) => (b.uid === activeBatch.uid ? updater(b) : b)));
  };

  const updateBatchReference = (nextRefRaw: string, forceAll = false) => {
    const nextRef = nextRefRaw.toUpperCase().slice(0, 60);
    updateActiveBatch((b) => {
      const prevBatchRef = b.reference_type || '';
      return {
        ...b,
        reference_type: nextRef,
        items: b.items.map((it) =>
          forceAll || !it.reference_type || it.reference_type === prevBatchRef
            ? { ...it, reference_type: nextRef }
            : it
        ),
      };
    });
  };

  const handleConfirmXmlBatch = async () => {
    if (!activeBatch || !allowCreate) return;
    setLocalError('');
    const chosenItems = activeBatch.items.filter((it) => it.selected && it.name.trim() && it.quantity > 0);
    if (chosenItems.length === 0) {
      setLocalError('Selecione ao menos 1 item válido com descrição e quantidade maior que zero.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        entry_type: 'XML',
        invoice_number: activeBatch.invoice_number.trim(),
        nfe_key: activeBatch.nfe_key.trim(),
        entry_date: activeBatch.entry_date || getTodayIsoSp(),
        supplier: activeBatch.supplier.trim(),
        reference_type: activeBatch.reference_type,
        notes: activeBatch.notes.trim(),
        items: chosenItems.map((it) => {
          const matched = resolveMatchedPart(it);
          return {
            part_id: matched?.id ?? null,
            code: it.code.trim().toUpperCase(),
            name: it.name.trim(),
            quantity: Math.max(1, Math.floor(Number(it.quantity) || 1)),
            unit: it.unit.trim().toUpperCase() || 'UN',
            unit_price: Number(it.unit_price) || 0,
            reference_type: it.reference_type || activeBatch.reference_type,
            shelf: it.shelf.trim(),
            rack_level: it.rack_level.trim(),
            box: it.box.trim(),
          };
        }),
      };

      const res = await apiFetch<{
        createdCount: number;
        updatedCount: number;
        totalQty: number;
        entry: EntryHistoryRow;
      }>('/api/oficina/parts/entries', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const remaining = xmlBatches.filter((b) => b.uid !== activeBatch.uid);
      setXmlBatches(remaining);
      setActiveBatchUid(remaining[0]?.uid || '');

      const nfLabel = activeBatch.invoice_number ? `NF ${activeBatch.invoice_number}` : activeBatch.fileName;
      await onEntrySaved(
        `XML lançado (${nfLabel}): +${res.totalQty} un. em ${chosenItems.length} item(ns) — ${res.createdCount} nova(s), ${res.updatedCount} somada(s) ao estoque.`,
        chosenItems.map((i) => i.name.trim())
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao lançar XML no estoque.');
    } finally {
      setSubmitting(false);
    }
  };

  // --- Manual Entry Handlers ---
  const handleManualDefaultRefChange = (nextRefRaw: PartReferenceType, forceAll = false) => {
    const nextRef = nextRefRaw.toUpperCase().slice(0, 60);
    const prevRef = manualRef;
    setManualRef(nextRef);
    setManualLines((prev) =>
      prev.map((line) =>
        forceAll || !line.reference_type || line.reference_type === prevRef
          ? { ...line, reference_type: nextRef }
          : line
      )
    );
  };

  const handleManualPickExisting = (uid: string, partIdStr: string) => {
    const picked = sortedCatalogParts.find((p) => String(p.id) === partIdStr) || null;
    setManualLines((prev) =>
      prev.map((line) => {
        if (line.uid !== uid) return line;
        if (!picked) {
          return { ...line, part_id: null };
        }
        return {
          ...line,
          part_id: picked.id,
          code: picked.code || line.code,
          name: picked.name,
          unit: picked.unit || 'UN',
          reference_type: picked.reference_type || line.reference_type || manualRef,
          shelf: picked.shelf || line.shelf,
          rack_level: picked.rack_level || line.rack_level,
          box: picked.box || line.box,
        };
      })
    );
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowCreate) return;
    setLocalError('');
    const validLines = manualLines.filter((l) => l.name.trim() && l.quantity > 0);
    if (validLines.length === 0) {
      setLocalError('Informe ao menos 1 peça com descrição e quantidade maior que zero.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        entry_type: 'MANUAL',
        invoice_number: manualInvoice.trim(),
        entry_date: manualDate || getTodayIsoSp(),
        supplier: manualSupplier.trim(),
        reference_type: manualRef,
        notes: manualNotes.trim(),
        items: validLines.map((it) => {
          const matched = resolveMatchedPart(it);
          return {
            part_id: matched?.id ?? null,
            code: it.code.trim().toUpperCase(),
            name: it.name.trim(),
            quantity: Math.max(1, Math.floor(Number(it.quantity) || 1)),
            unit: it.unit.trim().toUpperCase() || 'UN',
            unit_price: Number(it.unit_price) || 0,
            reference_type: it.reference_type || manualRef,
            shelf: it.shelf.trim(),
            rack_level: it.rack_level.trim(),
            box: it.box.trim(),
          };
        }),
      };

      const res = await apiFetch<{
        createdCount: number;
        updatedCount: number;
        totalQty: number;
      }>('/api/oficina/parts/entries', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setManualInvoice('');
      setManualSupplier('');
      setManualNotes('');
      setManualLines([createEmptyManualLine(manualRef)]);

      const nfLabel = payload.invoice_number ? `NF ${payload.invoice_number}` : 'Entrada manual';
      await onEntrySaved(
        `${nfLabel} registrada: +${res.totalQty} un. em ${validLines.length} item(ns) — ${res.createdCount} nova(s), ${res.updatedCount} somada(s).`,
        validLines.map((i) => i.name.trim())
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Erro ao registrar entrada manual.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Mode Switcher Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Alimentação do Estoque Físico de Peças
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Importe notas fiscais por XML (NF-e) ou faça lançamento manual com Código, Descrição, Data, Nº da Nota e Referência AMB / OAMB.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {[
            { id: 'xml' as const, label: 'Importar XML (NF-e)', icon: FileCode2 },
            { id: 'manual' as const, label: 'Entrada Manual', icon: FilePlus2 },
            { id: 'history' as const, label: 'Notas Lançadas', icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setLocalError('');
                  setMode(tab.id);
                }}
                className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition border ${
                  active
                    ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {localError && (
        <div className="px-4 py-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {/* MODE 1: IMPORTAR XML */}
      {mode === 'xml' && (
        <div className="space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingXml(true);
            }}
            onDragLeave={() => setIsDraggingXml(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingXml(false);
              if (e.dataTransfer?.files) {
                void processXmlFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl border border-dashed p-6 text-center transition ${
              isDraggingXml
                ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
            }`}
          >
            <input
              ref={xmlInputRef}
              type="file"
              accept=".xml,application/xml,text/xml"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void processXmlFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-left">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Arraste arquivos XML de NF-e aqui ou selecione do computador
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Lê automaticamente Nº da Nota, Data, Fornecedor, Código, Descrição e Quantidade. Bloqueia importação duplicada pela chave da NF-e.
                </div>
              </div>
              <button
                type="button"
                disabled={!allowCreate}
                onClick={() => xmlInputRef.current?.click()}
                className="sm:ml-auto px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <FileCode2 className="w-4 h-4" />
                <span>Selecionar XML</span>
              </button>
            </div>
          </div>

          {/* Loaded XML queue */}
          {xmlBatches.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {xmlBatches.map((b) => {
                const isActive = activeBatch?.uid === b.uid;
                return (
                  <button
                    key={b.uid}
                    type="button"
                    onClick={() => setActiveBatchUid(b.uid)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 ${
                      isActive
                        ? 'bg-blue-600 text-white border-blue-600'
                        : b.error
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="font-mono">{b.invoice_number ? `NF ${b.invoice_number}` : b.fileName}</span>
                    <span className="opacity-75">({b.items.length})</span>
                  </button>
                );
              })}
            </div>
          )}

          {activeBatch && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {activeBatch.error ? (
                <div className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-bold text-rose-700 dark:text-rose-300">
                      Falha ao ler {activeBatch.fileName}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const rest = xmlBatches.filter((b) => b.uid !== activeBatch.uid);
                        setXmlBatches(rest);
                        setActiveBatchUid(rest[0]?.uid || '');
                      }}
                      className="text-xs font-bold text-slate-500 hover:text-rose-600"
                    >
                      Remover da fila
                    </button>
                  </div>
                  <p className="text-xs text-rose-600 dark:text-rose-400">{activeBatch.error}</p>
                </div>
              ) : (
                <>
                  {/* Invoice Metadata Header */}
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {activeBatch.fileName}
                          {activeBatch.nfe_key ? ` · Chave ${activeBatch.nfe_key.slice(0, 8)}...${activeBatch.nfe_key.slice(-8)}` : ''}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          Conferência da Nota antes de somar no estoque físico
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const rest = xmlBatches.filter((b) => b.uid !== activeBatch.uid);
                          setXmlBatches(rest);
                          setActiveBatchUid(rest[0]?.uid || '');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Descartar XML
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                      <div>
                        <label className="block font-semibold text-slate-500 mb-1">Nº da Nota</label>
                        <input
                          type="text"
                          value={activeBatch.invoice_number}
                          onChange={(e) =>
                            updateActiveBatch((b) => ({ ...b, invoice_number: e.target.value }))
                          }
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-500 mb-1">Data da Nota</label>
                        <input
                          type="date"
                          value={activeBatch.entry_date}
                          onChange={(e) => updateActiveBatch((b) => ({ ...b, entry_date: e.target.value }))}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block font-semibold text-slate-500 mb-1">Fornecedor / Emitente</label>
                        <input
                          type="text"
                          value={activeBatch.supplier}
                          onChange={(e) => updateActiveBatch((b) => ({ ...b, supplier: e.target.value }))}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-500 mb-1">
                          Referência (AMB / OAMB + Nº)
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            placeholder="Ex: AMB12345 / OAMB9876"
                            value={activeBatch.reference_type}
                            onChange={(e) => updateBatchReference(e.target.value)}
                            className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold uppercase text-slate-900 dark:text-slate-100"
                          />
                          {(['AMB', 'OAMB'] as const).map((prefix) => {
                            const active = getRefGroup(activeBatch.reference_type) === prefix;
                            return (
                              <button
                                key={prefix}
                                type="button"
                                title={`Aplicar prefixo ${prefix} em toda a nota`}
                                onClick={() =>
                                  updateBatchReference(applyRefPrefix(activeBatch.reference_type, prefix), true)
                                }
                                className={`px-2 py-2 rounded-lg border font-mono font-bold text-[11px] transition shrink-0 ${
                                  active
                                    ? prefix === 'AMB'
                                      ? 'bg-blue-600 text-white border-blue-600'
                                      : 'bg-amber-600 text-white border-amber-600'
                                    : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                                }`}
                              >
                                {prefix}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Items Review Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-3 w-8">
                            <input
                              type="checkbox"
                              checked={activeBatch.items.length > 0 && activeBatch.items.every((i) => i.selected)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                updateActiveBatch((b) => ({
                                  ...b,
                                  items: b.items.map((i) => ({ ...i, selected: checked })),
                                }));
                              }}
                              className="w-4 h-4 accent-blue-600"
                            />
                          </th>
                          <th className="py-2.5 px-2 font-semibold">Código</th>
                          <th className="py-2.5 px-2 font-semibold">Descrição da Peça</th>
                          <th className="py-2.5 px-2 font-semibold w-20 text-right">Qtd</th>
                          <th className="py-2.5 px-2 font-semibold w-36">Ref. (AMB/OAMB)</th>
                          <th className="py-2.5 px-2 font-semibold w-44">Destino no Estoque</th>
                          <th className="py-2.5 px-2 font-semibold w-36">Endereço (Opcional)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activeBatch.items.map((item) => {
                          const matched = resolveMatchedPart(item);
                          return (
                            <tr
                              key={item.uid}
                              className={!item.selected ? 'opacity-45 bg-slate-50/50 dark:bg-slate-900/40' : ''}
                            >
                              <td className="py-2 px-3 align-middle">
                                <input
                                  type="checkbox"
                                  checked={item.selected}
                                  onChange={(e) =>
                                    updateActiveBatch((b) => ({
                                      ...b,
                                      items: b.items.map((x) =>
                                        x.uid === item.uid ? { ...x, selected: e.target.checked } : x
                                      ),
                                    }))
                                  }
                                  className="w-4 h-4 accent-blue-600"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  value={item.code}
                                  onChange={(e) =>
                                    updateActiveBatch((b) => ({
                                      ...b,
                                      items: b.items.map((x) =>
                                        x.uid === item.uid
                                          ? { ...x, part_id: null, code: e.target.value.toUpperCase() }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="w-28 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  value={item.name}
                                  onChange={(e) =>
                                    updateActiveBatch((b) => ({
                                      ...b,
                                      items: b.items.map((x) =>
                                        x.uid === item.uid ? { ...x, part_id: null, name: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="w-full min-w-[200px] px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="number"
                                  min={1}
                                  value={item.quantity}
                                  onChange={(e) =>
                                    updateActiveBatch((b) => ({
                                      ...b,
                                      items: b.items.map((x) =>
                                        x.uid === item.uid
                                          ? { ...x, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="w-20 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums text-right font-bold text-slate-900 dark:text-slate-100"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  placeholder="AMB... / OAMB..."
                                  value={item.reference_type}
                                  onChange={(e) =>
                                    updateActiveBatch((b) => ({
                                      ...b,
                                      items: b.items.map((x) =>
                                        x.uid === item.uid
                                          ? { ...x, reference_type: e.target.value.toUpperCase().slice(0, 60) }
                                          : x
                                      ),
                                    }))
                                  }
                                  className="w-36 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold uppercase text-slate-800 dark:text-slate-100"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                {matched ? (
                                  <div className="text-emerald-700 dark:text-emerald-400 font-semibold leading-tight">
                                    Somar ao existente
                                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                      Saldo {matched.quantity} → {matched.quantity + item.quantity}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="text-blue-700 dark:text-blue-400 font-semibold leading-tight">
                                    Criar nova peça
                                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                      Saldo inicial: {item.quantity}
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <div className="grid grid-cols-3 gap-1">
                                  <input
                                    type="text"
                                    placeholder="E"
                                    title="Estante"
                                    value={item.shelf}
                                    onChange={(e) =>
                                      updateActiveBatch((b) => ({
                                        ...b,
                                        items: b.items.map((x) =>
                                          x.uid === item.uid ? { ...x, shelf: e.target.value } : x
                                        ),
                                      }))
                                    }
                                    className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                                  />
                                  <input
                                    type="text"
                                    placeholder="P"
                                    title="Prateleira"
                                    value={item.rack_level}
                                    onChange={(e) =>
                                      updateActiveBatch((b) => ({
                                        ...b,
                                        items: b.items.map((x) =>
                                          x.uid === item.uid ? { ...x, rack_level: e.target.value } : x
                                        ),
                                      }))
                                    }
                                    className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                                  />
                                  <input
                                    type="text"
                                    placeholder="C"
                                    title="Caixa"
                                    value={item.box}
                                    onChange={(e) =>
                                      updateActiveBatch((b) => ({
                                        ...b,
                                        items: b.items.map((x) =>
                                          x.uid === item.uid ? { ...x, box: e.target.value } : x
                                        ),
                                      }))
                                    }
                                    className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Footer Confirm */}
                  <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                      <strong>{activeBatch.items.filter((i) => i.selected).length}</strong> item(ns) selecionado(s) ·{' '}
                      <strong>
                        {activeBatch.items
                          .filter((i) => i.selected)
                          .reduce((acc, i) => acc + (Number(i.quantity) || 0), 0)}
                      </strong>{' '}
                      unidade(s) no total
                    </div>
                    <button
                      type="button"
                      disabled={submitting || !allowCreate}
                      onClick={() => void handleConfirmXmlBatch()}
                      className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Check className="w-4 h-4" />
                      <span>{submitting ? 'Lançando no Estoque...' : 'Confirmar e Somar no Estoque Físico'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODE 2: ENTRADA MANUAL */}
      {mode === 'manual' && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          {/* Invoice / Batch Header */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block font-semibold text-slate-500 mb-1">Data de Entrada *</label>
                <input
                  type="date"
                  required
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">Nº da Nota Fiscal</label>
                <input
                  type="text"
                  placeholder="Ex: 14582"
                  value={manualInvoice}
                  onChange={(e) => setManualInvoice(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">Referência (AMB / OAMB + Nº)</label>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    placeholder="Ex: AMB12345 / OAMB9876"
                    value={manualRef}
                    onChange={(e) => handleManualDefaultRefChange(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold uppercase text-slate-900 dark:text-slate-100"
                  />
                  {(['AMB', 'OAMB'] as const).map((prefix) => {
                    const active = getRefGroup(manualRef) === prefix;
                    return (
                      <button
                        key={prefix}
                        type="button"
                        title={`Usar prefixo ${prefix}`}
                        onClick={() => handleManualDefaultRefChange(applyRefPrefix(manualRef, prefix), true)}
                        className={`px-2 py-2 rounded-lg border font-mono font-bold text-[11px] transition shrink-0 ${
                          active
                            ? prefix === 'AMB'
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-amber-600 text-white border-amber-600'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {prefix}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">Fornecedor</label>
                <input
                  type="text"
                  placeholder="Ex: Metalfrio / Ambev / Distribuidora"
                  value={manualSupplier}
                  onChange={(e) => setManualSupplier(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">Observação</label>
                <input
                  type="text"
                  placeholder="Opcional"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Manual Items Rows */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Peças desta Entrada ({manualLines.length})
              </span>
              <button
                type="button"
                onClick={() => setManualLines((prev) => [...prev, createEmptyManualLine(manualRef)])}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar Peça</span>
              </button>
            </div>

            <div className="space-y-2">
              {manualLines.map((line, index) => {
                const matched = resolveMatchedPart(line);
                return (
                  <div
                    key={line.uid}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                        <span className="font-mono font-bold text-slate-400">#{index + 1}</span>
                        <select
                          value={line.part_id ? String(line.part_id) : ''}
                          onChange={(e) => handleManualPickExisting(line.uid, e.target.value)}
                          className="flex-1 max-w-md px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100"
                        >
                          <option value="">Nova peça ou digite código/descrição abaixo...</option>
                          {sortedCatalogParts.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.code ? `[${p.code}] ` : ''}
                              {p.name}
                              {p.reference_type ? ` (${p.reference_type})` : ''} — Saldo: {p.quantity}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2">
                        {matched ? (
                          <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                            Somar ao existente: {matched.quantity} → {matched.quantity + line.quantity}
                          </span>
                        ) : line.name.trim() ? (
                          <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                            Criará novo item no estoque
                          </span>
                        ) : null}
                        {manualLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setManualLines((prev) => prev.filter((x) => x.uid !== line.uid))}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            title="Remover linha"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                      <div className="col-span-2 sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Código</label>
                        <input
                          type="text"
                          placeholder="Ex: P-402"
                          value={line.code}
                          onChange={(e) =>
                            setManualLines((prev) =>
                              prev.map((x) =>
                                x.uid === line.uid ? { ...x, part_id: null, code: e.target.value.toUpperCase() } : x
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold uppercase text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Descrição da Peça *</label>
                        <input
                          type="text"
                          required
                          placeholder="Ex: Gaxeta Porta VN50 / Controlador Full Gauge"
                          value={line.name}
                          onChange={(e) =>
                            setManualLines((prev) =>
                              prev.map((x) =>
                                x.uid === line.uid ? { ...x, part_id: null, name: e.target.value } : x
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="col-span-1 sm:col-span-1">
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Qtd *</label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={line.quantity}
                          onChange={(e) =>
                            setManualLines((prev) =>
                              prev.map((x) =>
                                x.uid === line.uid
                                  ? { ...x, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) }
                                  : x
                              )
                            )
                          }
                          className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums font-bold text-right text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Referência (AMB/OAMB)</label>
                        <input
                          type="text"
                          placeholder="Ex: AMB12345"
                          value={line.reference_type}
                          onChange={(e) =>
                            setManualLines((prev) =>
                              prev.map((x) =>
                                x.uid === line.uid
                                  ? { ...x, reference_type: e.target.value.toUpperCase().slice(0, 60) }
                                  : x
                              )
                            )
                          }
                          className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold uppercase text-slate-800 dark:text-slate-100"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                          Endereço (E / P / C)
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                          <input
                            type="text"
                            placeholder="E01"
                            value={line.shelf}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((x) => (x.uid === line.uid ? { ...x, shelf: e.target.value } : x))
                              )
                            }
                            className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                          />
                          <input
                            type="text"
                            placeholder="P01"
                            value={line.rack_level}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((x) => (x.uid === line.uid ? { ...x, rack_level: e.target.value } : x))
                              )
                            }
                            className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                          />
                          <input
                            type="text"
                            placeholder="C01"
                            value={line.box}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((x) => (x.uid === line.uid ? { ...x, box: e.target.value } : x))
                              )
                            }
                            className="px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase text-center"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              Total:{' '}
              <strong>{manualLines.filter((l) => l.name.trim()).length}</strong> item(ns) ·{' '}
              <strong>
                {manualLines.filter((l) => l.name.trim()).reduce((acc, l) => acc + (Number(l.quantity) || 0), 0)}
              </strong>{' '}
              unidade(s)
            </div>
            <button
              type="submit"
              disabled={submitting || !allowCreate}
              className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{submitting ? 'Registrando Entrada...' : 'Registrar Entrada no Estoque'}</span>
            </button>
          </div>
        </form>
      )}

      {/* MODE 3: NOTAS LANÇADAS */}
      {mode === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar por nº da nota, fornecedor, código ou descrição da peça..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={historyRefFilter}
                onChange={(e) => setHistoryRefFilter(e.target.value as 'TODAS' | 'AMB' | 'OAMB')}
                className="px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="TODAS">Todas refs (AMB / OAMB)</option>
                <option value="AMB">Somente AMB</option>
                <option value="OAMB">Somente OAMB</option>
              </select>
              <select
                value={historyTypeFilter}
                onChange={(e) => setHistoryTypeFilter(e.target.value as 'TODOS' | 'XML' | 'MANUAL')}
                className="px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="TODOS">XML + Manual</option>
                <option value="XML">Somente XML</option>
                <option value="MANUAL">Somente Manual</option>
              </select>
              <button
                type="button"
                onClick={() => void loadEntries()}
                className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                title="Atualizar"
              >
                <RefreshCw className={`w-4 h-4 ${loadingEntries ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {entries.length === 0 ? (
            <div className="py-10 text-center space-y-2 text-xs text-slate-500">
              <Package className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <div>Nenhuma nota ou entrada registrada com os filtros atuais.</div>
            </div>
          ) : (
            <div className="space-y-2">
              {entries.map((entry) => {
                const expanded = expandedEntryId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedEntryId(expanded ? null : entry.id)}
                      className="w-full p-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                    >
                      <div className="space-y-0.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {entry.invoice_number ? `NF ${entry.invoice_number}` : `Lançamento #${entry.id}`}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                            {entry.entry_type}
                          </span>
                          {entry.reference_type && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span
                                className={`font-mono font-bold ${
                                  getRefGroup(entry.reference_type) === 'AMB'
                                    ? 'text-blue-700 dark:text-blue-400'
                                    : getRefGroup(entry.reference_type) === 'OAMB'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {entry.reference_type}
                              </span>
                            </>
                          )}
                          <span className="text-slate-400">·</span>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {formatBrDate(entry.entry_date)}
                          </span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {entry.supplier ? `${entry.supplier} · ` : ''}
                          Por <strong>{entry.created_by || 'Sistema'}</strong>
                          {entry.notes ? ` · ${entry.notes}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        <span>
                          <strong>{entry.total_items}</strong> it. / <strong>+{entry.total_qty}</strong> un.
                        </span>
                        {expanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3">
                        {entry.nfe_key && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-2 break-all">
                            Chave NF-e: {entry.nfe_key}
                          </div>
                        )}
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500">
                                <th className="py-1.5 pr-2 font-semibold">Código</th>
                                <th className="py-1.5 px-2 font-semibold">Descrição</th>
                                <th className="py-1.5 px-2 font-semibold text-right">Qtd</th>
                                <th className="py-1.5 px-2 font-semibold">Ref.</th>
                                <th className="py-1.5 pl-2 font-semibold">Ação</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60">
                              {entry.items.map((it) => (
                                <tr key={it.id}>
                                  <td className="py-1.5 pr-2 font-mono font-bold text-slate-700 dark:text-slate-200">
                                    {it.code || '—'}
                                  </td>
                                  <td className="py-1.5 px-2 font-semibold text-slate-900 dark:text-slate-100">
                                    {it.name}
                                  </td>
                                  <td className="py-1.5 px-2 font-mono tabular-nums text-right font-bold text-emerald-700 dark:text-emerald-400">
                                    +{it.quantity} {it.unit}
                                  </td>
                                  <td className="py-1.5 px-2 font-mono font-bold">
                                    {it.reference_type || '—'}
                                  </td>
                                  <td className="py-1.5 pl-2 text-slate-500 dark:text-slate-400">
                                    {it.matched_existing ? 'Somado ao saldo' : 'Peça criada'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
