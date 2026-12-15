import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Edit3,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportJsonToXlsx } from '../lib/excelSafe';
import type { AuthUser, LabasqueStockItem } from '../types';

interface LabasqueStockViewProps {
  user: AuthUser;
  syncTrigger: number;
}

interface LabasqueDraft {
  id?: number;
  rg: string;
  patrimonio: string;
  data_recolha: string;
  local_recolha: string;
  observacoes: string;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateBr(iso: string): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function formatDateTimeBr(iso: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const EMPTY_DRAFT = (): LabasqueDraft => ({
  rg: '',
  patrimonio: '',
  data_recolha: todayIso(),
  local_recolha: '',
  observacoes: '',
});

export const LabasqueStockView: React.FC<LabasqueStockViewProps> = ({ user, syncTrigger }) => {
  const [items, setItems] = useState<LabasqueStockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<LabasqueDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LabasqueStockItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canWrite =
    user.role === 'ADMINISTRADOR' ||
    user.role === 'SUPERVISOR' ||
    user.permissions.some((p) => ['create_stock', 'edit_stock'].includes(p));

  const canDelete =
    user.role === 'ADMINISTRADOR' ||
    user.role === 'SUPERVISOR' ||
    user.permissions.some((p) => ['delete_stock', 'edit_stock'].includes(p));

  const showBanner = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
  }, []);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), 5000);
    return () => window.clearTimeout(t);
  }, [banner]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: LabasqueStockItem[] }>('/api/labasque-stock');
      setItems(Array.isArray(res.items) ? res.items : []);
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao carregar estoque Labasque.');
    } finally {
      setLoading(false);
    }
  }, [showBanner]);

  useEffect(() => {
    void loadItems();
  }, [loadItems, syncTrigger]);

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return items.filter((it) => {
      if (dataInicio && (!it.data_recolha || it.data_recolha < dataInicio)) return false;
      if (dataFim && (!it.data_recolha || it.data_recolha > dataFim)) return false;
      if (q) {
        const hay = [it.rg, it.patrimonio, it.local_recolha, it.observacoes, formatDateBr(it.data_recolha)]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, searchText, dataInicio, dataFim]);

  const kpis = useMemo(() => {
    const currentMonthPrefix = todayIso().slice(0, 7);
    let recolhidosMes = 0;
    let comPatrimonio = 0;
    let comLocal = 0;
    for (const it of filteredItems) {
      if (it.data_recolha?.startsWith(currentMonthPrefix)) recolhidosMes++;
      if (it.patrimonio?.trim()) comPatrimonio++;
      if (it.local_recolha?.trim()) comLocal++;
    }
    return { total: filteredItems.length, recolhidosMes, comPatrimonio, comLocal };
  }, [filteredItems]);

  const openNewModal = () => {
    setDraft(EMPTY_DRAFT());
    setModalOpen(true);
  };

  const openEditModal = (it: LabasqueStockItem) => {
    setDraft({
      id: it.id,
      rg: it.rg || '',
      patrimonio: it.patrimonio || '',
      data_recolha: it.data_recolha || '',
      local_recolha: it.local_recolha || '',
      observacoes: it.observacoes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.rg.trim() && !draft.patrimonio.trim()) {
      showBanner('error', 'Informe ao menos o RG ou o Patrimônio.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        rg: draft.rg.trim().toUpperCase(),
        patrimonio: draft.patrimonio.trim().toUpperCase(),
        data_recolha: draft.data_recolha.trim(),
        local_recolha: draft.local_recolha.trim(),
        observacoes: draft.observacoes.trim(),
      };
      if (draft.id) {
        await apiFetch(`/api/labasque-stock/${draft.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showBanner('success', `Registro Labasque ${payload.rg || payload.patrimonio} atualizado.`);
      } else {
        await apiFetch('/api/labasque-stock', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showBanner('success', `Equipamento Labasque ${payload.rg || payload.patrimonio} adicionado ao estoque.`);
      }
      setModalOpen(false);
      await loadItems();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao salvar registro Labasque.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/labasque-stock/${deleteTarget.id}`, { method: 'DELETE' });
      showBanner('success', `Registro Labasque ${deleteTarget.rg || deleteTarget.patrimonio} removido.`);
      setDeleteTarget(null);
      await loadItems();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : 'Erro ao excluir registro Labasque.');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportExcel = async () => {
    if (filteredItems.length === 0) {
      showBanner('info', 'Nenhum registro Labasque filtrado para exportar.');
      return;
    }
    const rows = filteredItems.map((it) => ({
      RG: it.rg || '',
      PATRIMÔNIO: it.patrimonio || '',
      'DATA DA RECOLHA': formatDateBr(it.data_recolha),
      'LOCAL DA RECOLHA': it.local_recolha || '',
      OBSERVAÇÕES: it.observacoes || '',
      'ATUALIZADO POR': it.updated_by || it.created_by || '',
      'ATUALIZADO EM': formatDateTimeBr(it.updated_at || it.created_at),
    }));
    await exportJsonToXlsx(
      rows,
      'Estoque Labasque',
      `Estoque_Labasque_${todayIso()}.xlsx`,
      [18, 18, 18, 32, 42, 22, 20]
    );
    showBanner('success', `Planilha do Estoque Labasque exportada (${filteredItems.length} itens).`);
  };

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
              : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5 rounded hover:bg-black/5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-amber-200 dark:border-amber-900/60 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
                Controle de Estoque — Labasque
              </h2>
              <span className="px-2 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700 text-[10px] font-extrabold uppercase tracking-wide">
                BASE SEPARADA
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Registro exclusivo para equipamentos Labasque — não se mistura ao estoque geral Ambev / Log Smart.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={openNewModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Novo Item Labasque
            </button>
          )}
          <button
            type="button"
            disabled={filteredItems.length === 0}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Gerar Planilha Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => void loadItems()}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            title="Atualizar lista"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Labasque (Filtrado)</div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
            {kpis.total}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Recolhidos no Mês Atual</div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {kpis.recolhidosMes}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Com Patrimônio / Local</div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {kpis.comPatrimonio}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              pat. · {kpis.comLocal} c/ local
            </span>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Buscar por RG, Patrimônio, Local da recolha ou Observações..."
            className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500 dark:text-slate-400">De:</span>
          <input
            type="date"
            value={dataInicio}
            onChange={(e) => setDataInicio(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
          />
          <span className="text-slate-500 dark:text-slate-400">Até:</span>
          <input
            type="date"
            value={dataFim}
            onChange={(e) => setDataFim(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
          />
        </div>

        {(searchText || dataInicio || dataFim) && (
          <button
            type="button"
            onClick={() => {
              setSearchText('');
              setDataInicio('');
              setDataFim('');
            }}
            className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline px-1"
          >
            Limpar filtros
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-amber-900 text-white text-[11px] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">RG</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Patrimônio</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Data da Recolha</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Local da Recolha</th>
                <th className="py-2.5 px-3 font-semibold">Observações</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Atualizado por</th>
                {(canWrite || canDelete) && <th className="py-2.5 px-3 font-semibold text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                    Carregando estoque Labasque...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    <Package className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <div className="font-medium text-slate-700 dark:text-slate-300">
                      Nenhum equipamento Labasque registrado com os filtros atuais.
                    </div>
                    {canWrite && (
                      <div className="text-[11px] mt-1">
                        Clique em <strong>Novo Item Labasque</strong> para cadastrar RG, patrimônio e data de recolha.
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                filteredItems.map((it) => (
                  <tr key={it.id} className="hover:bg-amber-50/40 dark:hover:bg-amber-950/20 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {it.rg || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                      {it.patrimonio || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {formatDateBr(it.data_recolha)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 min-w-[180px]">
                      <span className="inline-flex items-start gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{it.local_recolha || '—'}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 min-w-[220px] whitespace-pre-wrap">
                      {it.observacoes || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <div>{it.updated_by || it.created_by || '—'}</div>
                      <div className="font-mono text-[10px] opacity-80">
                        {formatDateTimeBr(it.updated_at || it.created_at)}
                      </div>
                    </td>
                    {(canWrite || canDelete) && (
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => openEditModal(it)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/50"
                              title="Editar registro"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(it)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                              title="Excluir registro"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                {draft.id ? 'Editar Item — Estoque Labasque' : 'Novo Item — Estoque Labasque'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    RG *
                  </label>
                  <input
                    type="text"
                    value={draft.rg}
                    onChange={(e) => setDraft({ ...draft, rg: e.target.value.toUpperCase() })}
                    placeholder="Ex: 123456"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Patrimônio *
                  </label>
                  <input
                    type="text"
                    value={draft.patrimonio}
                    onChange={(e) => setDraft({ ...draft, patrimonio: e.target.value.toUpperCase() })}
                    placeholder="Ex: PAT-9088"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Data da Recolha
                  </label>
                  <input
                    type="date"
                    value={draft.data_recolha}
                    onChange={(e) => setDraft({ ...draft, data_recolha: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Local da Recolha
                  </label>
                  <input
                    type="text"
                    value={draft.local_recolha}
                    onChange={(e) => setDraft({ ...draft, local_recolha: e.target.value })}
                    placeholder="Cliente / Cidade / Endereço"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Observações
                </label>
                <textarea
                  rows={3}
                  value={draft.observacoes}
                  onChange={(e) => setDraft({ ...draft, observacoes: e.target.value })}
                  placeholder="Estado do equipamento, motivos, notas da recolha..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  {draft.id ? 'Salvar Alterações' : 'Cadastrar no Estoque Labasque'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md shadow-2xl p-5 space-y-4">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
              Excluir Registro Labasque
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Tem certeza que deseja excluir o registro{' '}
              <strong className="font-mono">{deleteTarget.rg || deleteTarget.patrimonio}</strong> do estoque Labasque?
              Esta ação não afeta o estoque principal.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
