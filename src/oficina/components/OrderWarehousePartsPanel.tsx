import React, { useState, useMemo, useCallback } from 'react';
import type { AppliedWarehousePart, PartReferenceType, ServiceOrder } from '../types';
import {
  applyOrderWarehousePartsOnServer,
  type WorkshopPartCatalogItem,
} from '../utils/networkSync';
import {
  Boxes,
  Search,
  Plus,
  Minus,
  Trash2,
  Check,
  RotateCcw,
  AlertCircle,
  ClipboardCheck,
  RefreshCw,
} from 'lucide-react';

interface OrderWarehousePartsPanelProps {
  orderId: string;
  isPersistedOrder: boolean;
  canEdit: boolean;
  isAdminMode: boolean; // false for TECNICO
  appliedParts: AppliedWarehousePart[];
  techSelectedParts: string[];
  techPartsQuantities?: Record<string, number>;
  techPartsNotes?: string;
  techChecklist?: string[];
  catalogParts: WorkshopPartCatalogItem[];
  loadingCatalog: boolean;
  onRefreshCatalog: () => void | Promise<void>;
  onChangeAppliedParts: (next: AppliedWarehousePart[]) => void;
  onServerOrderSynced: (order: ServiceOrder, updatedAt?: number) => void;
}

function makeItemId(): string {
  return `wp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeTokenText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'DE',
  'DA',
  'DO',
  'DOS',
  'DAS',
  'PARA',
  'COM',
  'SEM',
  'POR',
  'NA',
  'NO',
  'EM',
  'PECA',
  'PECAS',
  'TROCA',
  'NOVA',
  'NOVO',
]);

export const OrderWarehousePartsPanel: React.FC<OrderWarehousePartsPanelProps> = ({
  orderId,
  isPersistedOrder,
  canEdit,
  isAdminMode,
  appliedParts,
  techSelectedParts,
  techPartsQuantities = {},
  techPartsNotes = '',
  techChecklist = [],
  catalogParts,
  loadingCatalog,
  onRefreshCatalog,
  onChangeAppliedParts,
  onServerOrderSynced,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customCode, setCustomCode] = useState('');
  const [customName, setCustomName] = useState('');
  const [customQty, setCustomQty] = useState(1);
  const [customRef, setCustomRef] = useState<PartReferenceType>('AMB');
  const [busyAction, setBusyAction] = useState<string>('');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const canManageWarehouseParts = canEdit && isAdminMode;

  const catalogById = useMemo(() => {
    const map = new Map<number, WorkshopPartCatalogItem>();
    for (const p of catalogParts) map.set(p.id, p);
    return map;
  }, [catalogParts]);

  // Build smart suggestions matching what the technician marked in their checklist/notes
  const smartSuggestions = useMemo(() => {
    if (!isAdminMode || catalogParts.length === 0) return [];
    const sourceText = [...techSelectedParts, techPartsNotes].filter(Boolean).join(' ');
    const normSource = normalizeTokenText(sourceText);
    if (!normSource) return [];

    const tokens = Array.from(
      new Set(
        normSource
          .split(/[\s,/;-]+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 3 && !STOP_WORDS.has(t.toUpperCase()))
      )
    );
    if (tokens.length === 0) return [];

    const alreadyLinkedIds = new Set(
      appliedParts.filter((a) => a.partId != null).map((a) => Number(a.partId))
    );

    const scored: { part: WorkshopPartCatalogItem; score: number }[] = [];
    for (const p of catalogParts) {
      if (p.to_identify || alreadyLinkedIds.has(p.id)) continue;
      const hay = normalizeTokenText(`${p.code} ${p.name} ${p.compatible_models || ''}`);
      let score = 0;
      for (const tk of tokens) {
        if (hay.includes(tk)) {
          score += p.code && normalizeTokenText(p.code) === tk ? 5 : 2;
        }
      }
      if (score > 0) {
        scored.push({ part: p, score });
      }
    }

    return scored
      .sort((a, b) => b.score - a.score || b.part.quantity - a.part.quantity)
      .slice(0, 6)
      .map((x) => x.part);
  }, [isAdminMode, catalogParts, techSelectedParts, techPartsNotes, appliedParts]);

  const searchMatches = useMemo(() => {
    const q = normalizeTokenText(searchQuery);
    if (!q) return [];
    const terms = q.split(' ').filter(Boolean);
    return catalogParts
      .filter((p) => {
        if (p.to_identify) return false;
        const hay = normalizeTokenText(
          `${p.code} ${p.name} ${p.reference_type || ''} ${p.invoice_number || ''} ${p.address_code} ${p.compatible_models || ''}`
        );
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 8);
  }, [catalogParts, searchQuery]);

  const addCatalogPart = useCallback(
    (part: WorkshopPartCatalogItem, defaultQty = 1) => {
      if (!canManageWarehouseParts) return;
      setNotice(null);
      const existingPendingIdx = appliedParts.findIndex(
        (item) => item.partId === part.id && !item.stockDeducted
      );
      if (existingPendingIdx >= 0) {
        const next = appliedParts.map((it, idx) =>
          idx === existingPendingIdx ? { ...it, quantity: it.quantity + Math.max(1, defaultQty) } : it
        );
        onChangeAppliedParts(next);
      } else {
        const nextItem: AppliedWarehousePart = {
          id: makeItemId(),
          partId: part.id,
          code: part.code || '',
          name: part.name,
          quantity: Math.max(1, defaultQty),
          referenceType:
            part.reference_type === 'AMB' || part.reference_type === 'OAMB'
              ? part.reference_type
              : '',
          invoiceNumber: part.invoice_number || '',
          stockDeducted: false,
        };
        onChangeAppliedParts([...appliedParts, nextItem]);
      }
      setSearchQuery('');
    },
    [appliedParts, canManageWarehouseParts, onChangeAppliedParts]
  );

  const handleAddCustomPart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageWarehouseParts) return;
    if (!customName.trim()) {
      setNotice({ type: 'err', text: 'Informe o nome/descrição da peça.' });
      return;
    }
    const nextItem: AppliedWarehousePart = {
      id: makeItemId(),
      partId: null,
      code: customCode.trim().toUpperCase(),
      name: customName.trim(),
      quantity: Math.max(1, Math.floor(Number(customQty) || 1)),
      referenceType: customRef,
      invoiceNumber: '',
      stockDeducted: false,
    };
    onChangeAppliedParts([...appliedParts, nextItem]);
    setCustomCode('');
    setCustomName('');
    setCustomQty(1);
    setShowCustomForm(false);
    setNotice(null);
  };

  const handleQtyChange = (itemId: string, delta: number) => {
    if (!canManageWarehouseParts) return;
    onChangeAppliedParts(
      appliedParts.map((it) =>
        it.id === itemId && !it.stockDeducted
          ? { ...it, quantity: Math.max(1, it.quantity + delta) }
          : it
      )
    );
  };

  const handleRefChange = (itemId: string, ref: PartReferenceType) => {
    if (!canManageWarehouseParts) return;
    onChangeAppliedParts(
      appliedParts.map((it) =>
        it.id === itemId && !it.stockDeducted ? { ...it, referenceType: ref } : it
      )
    );
  };

  const handleRemovePending = (itemId: string) => {
    if (!canManageWarehouseParts) return;
    onChangeAppliedParts(appliedParts.filter((it) => it.id !== itemId || it.stockDeducted));
  };

  const pendingLinkedCount = useMemo(
    () => appliedParts.filter((it) => !it.stockDeducted && it.partId != null).length,
    [appliedParts]
  );

  const handleDeductStock = async (targetItemId?: string) => {
    if (!canManageWarehouseParts) return;
    setNotice(null);
    if (!isPersistedOrder || !orderId) {
      setNotice({
        type: 'err',
        text: 'Salve esta nova OS primeiro para baixar as peças do estoque físico.',
      });
      return;
    }
    setBusyAction(targetItemId || 'deduct_all');
    try {
      const res = await applyOrderWarehousePartsOnServer(orderId, {
        action: 'deduct',
        items: appliedParts,
        targetItemId,
      });
      if (!res.ok || !res.order) {
        setNotice({ type: 'err', text: res.error || 'Erro ao baixar peças do estoque.' });
        return;
      }
      onChangeAppliedParts(res.order.pecasEstoqueAplicadas || []);
      onServerOrderSynced(res.order, res.updatedAt);
      await onRefreshCatalog();
      setNotice({
        type: 'ok',
        text:
          res.deductedCount && res.deductedCount > 0
            ? `${res.deductedCount} peça(s) baixada(s) do estoque físico e vinculada(s) à OS.`
            : 'Lista de peças sincronizada.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao baixar peças do estoque.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handleReverseStock = async (itemId: string) => {
    if (!canManageWarehouseParts || !isPersistedOrder || !orderId) return;
    setNotice(null);
    setBusyAction(`rev_${itemId}`);
    try {
      const res = await applyOrderWarehousePartsOnServer(orderId, {
        action: 'reverse',
        targetItemId: itemId,
        removeItem: false,
      });
      if (!res.ok || !res.order) {
        setNotice({ type: 'err', text: res.error || 'Erro ao estornar peça.' });
        return;
      }
      onChangeAppliedParts(res.order.pecasEstoqueAplicadas || []);
      onServerOrderSynced(res.order, res.updatedAt);
      await onRefreshCatalog();
      setNotice({
        type: 'ok',
        text: 'Baixa estornada com sucesso — a quantidade voltou ao saldo físico.',
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao estornar peça.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const hasTechInfo =
    techSelectedParts.length > 0 || Boolean(techPartsNotes.trim()) || techChecklist.length > 0;

  return (
    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Boxes className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Peças do Estoque Físico na OS (Código · Nome · Qtd · AMB/OAMB)
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isAdminMode
                ? 'Adicione as peças reais com base no checklist do técnico e dê baixa direta no estoque físico.'
                : 'Peças vinculadas pelo administrativo ao estoque físico da oficina.'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {canManageWarehouseParts && pendingLinkedCount > 0 && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleDeductStock()}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {busyAction === 'deduct_all'
                  ? 'Baixando...'
                  : `Baixar Estoque (${pendingLinkedCount})`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void onRefreshCatalog()}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Atualizar saldos do estoque físico"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Notice */}
      {notice && (
        <div
          className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {/* Technician Checklist Reference + Smart Suggestions (Admin only) */}
      {isAdminMode && hasTechInfo && (
        <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
            <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Indicado no Checklist do Técnico:</span>
          </div>
          {techSelectedParts.length > 0 && (
            <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {techSelectedParts
                .map((p) => {
                  const q = Math.max(1, techPartsQuantities[p] || 1);
                  return q > 1 ? `${q}x ${p}` : p;
                })
                .join(' · ')}
            </div>
          )}
          {techPartsNotes.trim() && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Obs. técnico: <strong className="text-slate-700 dark:text-slate-200">{techPartsNotes}</strong>
            </div>
          )}

          {canManageWarehouseParts && smartSuggestions.length > 0 && (
            <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/60 space-y-1.5">
              <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                Sugestões encontradas no Estoque Físico (clique para adicionar à OS):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {smartSuggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addCatalogPart(p, 1)}
                    className="px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left text-[11px] flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-3 h-3 text-blue-600 shrink-0" />
                    {p.code && <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{p.code}</span>}
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[160px]">
                      {p.name}
                    </span>
                    {p.reference_type && (
                      <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                        {p.reference_type}
                      </span>
                    )}
                    <span className="font-mono tabular-nums text-slate-500">
                      (Saldo: {p.quantity})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Admin Picker: Search Physical Stock or Add Custom */}
      {canManageWarehouseParts && (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar peça no estoque físico por código, nome, NF ou AMB/OAMB..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowCustomForm((v) => !v)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showCustomForm ? 'Fechar Avulsa' : 'Adicionar Avulsa'}</span>
            </button>
          </div>

          {/* Search Results Dropdown */}
          {searchQuery.trim() && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 divide-y divide-slate-200 dark:divide-slate-700 max-h-52 overflow-y-auto">
              {searchMatches.length === 0 ? (
                <div className="p-2.5 text-xs text-slate-500 flex items-center justify-between">
                  <span>Nenhuma peça encontrada no estoque físico.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomName(searchQuery.trim());
                      setShowCustomForm(true);
                      setSearchQuery('');
                    }}
                    className="font-bold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    + Adicionar como avulsa
                  </button>
                </div>
              ) : (
                searchMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addCatalogPart(p, 1)}
                    className="w-full px-3 py-2 text-left hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center justify-between gap-2 text-xs transition"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {p.code && (
                          <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                            {p.code}
                          </span>
                        )}
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </span>
                        {p.reference_type && (
                          <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                            · {p.reference_type}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {[
                          p.address_code || 'Sem endereço',
                          p.invoice_number ? `NF ${p.invoice_number}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-mono tabular-nums font-bold ${
                          p.quantity <= 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        Saldo: {p.quantity}
                      </span>
                      <span className="px-2 py-1 rounded bg-blue-600 text-white font-bold text-[11px]">
                        + Incluir
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {/* Custom / Non-catalog Part Inline Form */}
          {showCustomForm && (
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-2 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                <div className="col-span-2 sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Código</label>
                  <input
                    type="text"
                    placeholder="Ex: P-102"
                    value={customCode}
                    onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase"
                  />
                </div>
                <div className="col-span-2 sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">
                    Nome / Descrição *
                  </label>
                  <input
                    type="text"
                    placeholder="Descrição da peça"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Qtd</label>
                  <input
                    type="number"
                    min={1}
                    value={customQty}
                    onChange={(e) => setCustomQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums text-right font-bold"
                  />
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-0.5">Ref.</label>
                  <select
                    value={customRef}
                    onChange={(e) => setCustomRef(e.target.value as PartReferenceType)}
                    className="w-full px-1.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                  >
                    <option value="">—</option>
                    <option value="AMB">AMB</option>
                    <option value="OAMB">OAMB</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleAddCustomPart}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Incluir Peça na OS</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Applied Parts Table */}
      {appliedParts.length === 0 ? (
        <div className="py-4 px-3 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
          Nenhuma peça física adicionada ainda nesta OS.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-[11px] text-slate-500">
                <th className="py-2 px-2.5 font-semibold">Código</th>
                <th className="py-2 px-2 font-semibold">Peça</th>
                <th className="py-2 px-2 font-semibold w-20">Ref.</th>
                <th className="py-2 px-2 font-semibold text-center w-24">Qtd</th>
                <th className="py-2 px-2 font-semibold">Situação</th>
                {canManageWarehouseParts && <th className="py-2 px-2.5 font-semibold text-right">Ação</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {appliedParts.map((item) => {
                const livePart = item.partId != null ? catalogById.get(item.partId) : undefined;
                const insufficient =
                  !item.stockDeducted && livePart != null && item.quantity > livePart.quantity;
                return (
                  <tr key={item.id} className="align-middle">
                    <td className="py-2 px-2.5 font-mono font-bold text-slate-700 dark:text-slate-200">
                      {item.code || '—'}
                    </td>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.name}
                      </div>
                      {livePart && (
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          Saldo atual: {livePart.quantity}
                          {livePart.address_code ? ` · ${livePart.address_code}` : ''}
                          {item.invoiceNumber ? ` · NF ${item.invoiceNumber}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      {canManageWarehouseParts && !item.stockDeducted ? (
                        <select
                          value={item.referenceType || ''}
                          onChange={(e) => handleRefChange(item.id, e.target.value as PartReferenceType)}
                          className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono font-bold text-[11px]"
                        >
                          <option value="">—</option>
                          <option value="AMB">AMB</option>
                          <option value="OAMB">OAMB</option>
                        </select>
                      ) : (
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                          {item.referenceType || '—'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-center">
                      {canManageWarehouseParts && !item.stockDeducted ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={item.quantity <= 1}
                            onClick={() => handleQtyChange(item.id, -1)}
                            className="p-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-35"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center font-mono tabular-nums font-bold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleQtyChange(item.id, 1)}
                            className="p-1 rounded border border-slate-300 dark:border-slate-700"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span className="font-mono tabular-nums font-bold">{item.quantity}</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-[11px]">
                      {item.stockDeducted ? (
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold leading-tight">
                          Baixada
                          {item.stockDeductedAt && (
                            <div className="text-[10px] text-slate-500 font-mono">
                              {item.stockDeductedAt}
                            </div>
                          )}
                        </div>
                      ) : item.partId == null ? (
                        <span className="text-slate-500 font-semibold">Avulsa (sem estoque)</span>
                      ) : insufficient ? (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          Saldo insuficiente
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          Pendente de baixa
                        </span>
                      )}
                    </td>
                    {canManageWarehouseParts && (
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {item.stockDeducted ? (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => void handleReverseStock(item.id)}
                              className="px-2 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                              title="Devolver quantidade ao saldo do estoque físico"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{busyAction === `rev_${item.id}` ? '...' : 'Estornar'}</span>
                            </button>
                          ) : (
                            <>
                              {item.partId != null && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyAction) || insufficient}
                                  onClick={() => void handleDeductStock(item.id)}
                                  className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{busyAction === item.id ? '...' : 'Baixar'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemovePending(item.id)}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                title="Remover da OS"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
