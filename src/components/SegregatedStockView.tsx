import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Eye,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  EQUIPMENT_TAG_OPTIONS,
  SEGREGATED_INVESTIGATION_STATUSES,
  type AuthUser,
  type CatalogItem,
  type EquipmentTagType,
  type SegregatedEquipment,
} from '../types';
import { SegregatedDetailModal } from './SegregatedDetailModal';

interface SegregatedStockViewProps {
  user: AuthUser;
  catalogs: CatalogItem[];
  syncTrigger: number;
  onCountChange?: (count: number) => void;
  onPromotedToStock?: (rg: string) => void;
}

interface SegregatedResponse {
  items: SegregatedEquipment[];
  total: number;
  summary: {
    total: number;
    emAnalise: number;
    aguardando: number;
    regularizados: number;
    descarte: number;
    cddCounts: Array<{ cdd: string; count: number }>;
  };
}

export const SegregatedStockView: React.FC<SegregatedStockViewProps> = ({
  user,
  catalogs,
  syncTrigger,
  onCountChange,
  onPromotedToStock,
}) => {
  const [data, setData] = useState<SegregatedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Filters
  const [q, setQ] = useState('');
  const [cdd, setCdd] = useState('TODOS');
  const [investigationStatus, setInvestigationStatus] = useState('TODOS');
  const [tagFilter, setTagFilter] = useState('TODOS');

  // Selection & Modals
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [openDetailId, setOpenDetailId] = useState<number | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newSeg, setNewSeg] = useState({
    rg: '',
    cdd: 'CDD GAMA',
    logomarca: '',
    modelo: '',
    etiqueta: '',
    status: '',
    condicao: '',
    voltagem: '220',
    rua: '',
    descricao: '',
    segregation_reason: 'Não localizado no Log Smart / Estoque Padrão',
    investigation_status: 'Em análise',
    tag_type: '',
    tag_comment: '',
  });

  // Tag modal
  const [tagModalIds, setTagModalIds] = useState<number[] | null>(null);
  const [tagType, setTagType] = useState<string>('');
  const [tagComment, setTagComment] = useState('');
  const [tagHighlight, setTagHighlight] = useState(true);
  const [tagSaving, setTagSaving] = useState(false);

  // Delete confirmation modal
  const [confirmDeleteEq, setConfirmDeleteEq] = useState<SegregatedEquipment | null>(null);
  const [deletingEq, setDeletingEq] = useState(false);

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canCreate = isAdmin || user.permissions.includes('create_stock') || user.permissions.includes('edit_stock');
  const canEdit = isAdmin || user.permissions.includes('edit_stock') || user.permissions.includes('batch_edit');
  const canDelete = isAdmin || user.permissions.includes('delete_stock') || user.permissions.includes('edit_stock');

  const cddCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CDD'), [catalogs]);
  const statusCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'STATUS'), [catalogs]);
  const condicaoCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CONDICAO'), [catalogs]);
  const customTagCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE'), [catalogs]);

  const mergedTagOptions = useMemo(() => {
    const base = EQUIPMENT_TAG_OPTIONS.map((t) => ({
      value: t.value as string,
      label: t.label,
      badgeClass: t.badgeClass,
      rowClass: t.rowClass,
    }));
    for (const c of customTagCatalog) {
      if (!base.some((b) => b.value.toUpperCase() === c.name.toUpperCase())) {
        base.push({
          value: c.name,
          label: c.name,
          badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-700',
          rowClass: 'bg-indigo-50/50 dark:bg-indigo-950/20',
        });
      }
    }
    return base;
  }, [customTagCatalog]);

  const tagMetaMap = useMemo(() => {
    const map = new Map<string, (typeof mergedTagOptions)[number]>();
    mergedTagOptions.forEach((opt) => map.set(opt.value, opt));
    return map;
  }, [mergedTagOptions]);

  const loadSegregated = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (cdd !== 'TODOS') params.set('cdd', cdd);
      if (investigationStatus !== 'TODOS') params.set('investigationStatus', investigationStatus);
      if (tagFilter !== 'TODOS') params.set('tagFilter', tagFilter);
      const res = await apiFetch<SegregatedResponse>(`/api/segregated?${params.toString()}`);
      setData(res);
      onCountChange?.(res.summary.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar equipamentos segregados.');
    } finally {
      setLoading(false);
    }
  }, [q, cdd, investigationStatus, tagFilter, onCountChange]);

  useEffect(() => {
    loadSegregated();
  }, [loadSegregated, syncTrigger]);

  const items = data?.items || [];
  const summary = data?.summary;

  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(items.map((i) => i.id));
  };
  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSeg.rg.trim()) return;
    setCreating(true);
    setError('');
    try {
      const res = await apiFetch<{ item: SegregatedEquipment }>('/api/segregated', {
        method: 'POST',
        body: JSON.stringify({
          ...newSeg,
          rg: newSeg.rg.trim(),
          tag_highlight: Boolean(newSeg.tag_type),
        }),
      });
      setCreateOpen(false);
      setNewSeg((prev) => ({
        ...prev,
        rg: '',
        modelo: '',
        etiqueta: '',
        rua: '',
        descricao: '',
        tag_type: '',
        tag_comment: '',
      }));
      setFeedback(`RG ${res.item.rg} cadastrado em Equipamentos Segregados (fora das contagens do estoque).`);
      await loadSegregated();
      setOpenDetailId(res.item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar equipamento segregado.');
    } finally {
      setCreating(false);
    }
  };

  const openTagModal = (ids: number[], existing?: SegregatedEquipment) => {
    setTagModalIds(ids);
    setTagType(String(existing?.tag_type || ''));
    setTagComment(existing?.tag_comment || '');
    setTagHighlight(existing ? Boolean(existing.tag_highlight) : true);
  };

  const handleSaveTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagModalIds || tagModalIds.length === 0) return;
    setTagSaving(true);
    setError('');
    try {
      await apiFetch('/api/segregated/batch-tag', {
        method: 'POST',
        body: JSON.stringify({
          ids: tagModalIds,
          tag_type: tagType,
          tag_comment: tagType ? tagComment.trim() : '',
          tag_highlight: Boolean(tagType) && tagHighlight,
        }),
      });
      setTagModalIds(null);
      setSelectedIds([]);
      setFeedback(`Marcação atualizada em ${tagModalIds.length} equipamento(s) segregado(s).`);
      await loadSegregated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar marcação.');
    } finally {
      setTagSaving(false);
    }
  };

  const handleDelete = async (eq: SegregatedEquipment) => {
    setError('');
    setDeletingEq(true);
    try {
      await apiFetch(`/api/segregated/${eq.id}`, { method: 'DELETE' });
      setConfirmDeleteEq(null);
      setFeedback(`RG ${eq.rg} removido dos Equipamentos Segregados.`);
      setSelectedIds((prev) => prev.filter((id) => id !== eq.id));
      await loadSegregated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover registro segregado.');
    } finally {
      setDeletingEq(false);
    }
  };

  const hasFilters = Boolean(q.trim()) || cdd !== 'TODOS' || investigationStatus !== 'TODOS' || tagFilter !== 'TODOS';

  return (
    <div className="space-y-4">
      {/* Isolation Notice */}
      <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Área isolada de Equipamentos Segregados.</span>{' '}
            Os itens registrados aqui <strong>não entram</strong> nas contagens do Estoque Padrão, KPIs, inventários, NF de Retorno nem relatórios — use para levantar dados, anexar provas e apurar por que o equipamento não consta no estoque.
          </div>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg shrink-0 whitespace-nowrap"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            <Plus className="w-4 h-4" />
            Novo Segregado
          </button>
        )}
      </div>

      {/* Independent KPI Strip (strictly segregated counts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setInvestigationStatus('TODOS')}
          className={`text-left p-3.5 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            investigationStatus === 'TODOS'
              ? 'border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/15'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Total Segregados
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.total ?? 0}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setInvestigationStatus(investigationStatus === 'Em análise' ? 'TODOS' : 'Em análise')
          }
          className={`text-left p-3.5 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            investigationStatus === 'Em análise'
              ? 'border-amber-500 ring-1 ring-amber-500/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-400">
            Em Análise
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {summary?.emAnalise ?? 0}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setInvestigationStatus(
              investigationStatus === 'Aguardando retorno' ? 'TODOS' : 'Aguardando retorno'
            )
          }
          className={`text-left p-3.5 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            investigationStatus === 'Aguardando retorno'
              ? 'border-blue-600 ring-1 ring-blue-600/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-blue-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-blue-700 dark:text-blue-400">
            Aguardando Retorno
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {summary?.aguardando ?? 0}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setInvestigationStatus(investigationStatus === 'Regularizado' ? 'TODOS' : 'Regularizado')
          }
          className={`text-left p-3.5 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            investigationStatus === 'Regularizado'
              ? 'border-emerald-600 ring-1 ring-emerald-600/25'
              : 'border-slate-200 dark:border-slate-800 hover:border-emerald-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Regularizados
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary?.regularizados ?? 0}
          </div>
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters & Batch Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Pesquisar segregados por RG, etiqueta, modelo, CDD, rua, motivo ou marcação..."
              className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={cdd}
              onChange={(e) => setCdd(e.target.value)}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">CDD: Todos</option>
              {cddCatalog.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={investigationStatus}
              onChange={(e) => setInvestigationStatus(e.target.value)}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Apuração: Todas</option>
              {SEGREGATED_INVESTIGATION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Marcação: Todas</option>
              <option value="MARCADOS">Somente Marcados</option>
              {mergedTagOptions.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
              <option value="SEM_MARCACAO">Sem Marcação</option>
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setCdd('TODOS');
                  setInvestigationStatus('TODOS');
                  setTagFilter('TODOS');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpar
              </button>
            )}
          </div>
        </div>

        {selectedIds.length > 0 && canEdit && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                {selectedIds.length} selecionado(s):
              </span>
              <button
                type="button"
                onClick={() => openTagModal(selectedIds)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-cyan-600 text-white hover:bg-cyan-700"
              >
                <Tag className="w-3.5 h-3.5" />
                Marcar / Comentar ({selectedIds.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-slate-500 hover:text-slate-700"
            >
              Limpar seleção
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase text-slate-500">
                <th className="w-10 px-3 py-2.5">
                  <button type="button" onClick={toggleSelectAll} className="text-slate-500 hover:text-slate-900">
                    {allSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-2.5">RG &amp; Marcação</th>
                <th className="px-3 py-2.5">CDD</th>
                <th className="px-3 py-2.5">Logomarca / Modelo</th>
                <th className="px-3 py-2.5">Etiqueta / Rua</th>
                <th className="px-3 py-2.5">Motivo da Segregação</th>
                <th className="px-3 py-2.5">Apuração</th>
                <th className="px-3 py-2.5">Anexos / Obs.</th>
                <th className="px-3 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    Carregando equipamentos segregados...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-500 space-y-2">
                    <div>Nenhum equipamento segregado cadastrado neste filtro.</div>
                    {canCreate && (
                      <button
                        type="button"
                        onClick={() => setCreateOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white rounded-lg"
                        style={{ backgroundColor: 'var(--tec-button-bg)' }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Cadastrar Primeiro Segregado
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                items.map((eq) => {
                  const isSelected = selectedIds.includes(eq.id);
                  const tagMeta = eq.tag_type ? tagMetaMap.get(String(eq.tag_type)) : undefined;
                  const rowHighlight = Boolean(eq.tag_highlight) && tagMeta?.rowClass ? tagMeta.rowClass : '';

                  return (
                    <tr
                      key={eq.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${rowHighlight} ${
                        isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSelect(eq.id)}
                          className="text-slate-500 hover:text-blue-600"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setOpenDetailId(eq.id)}
                              className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline tabular-nums"
                            >
                              {eq.rg}
                            </button>
                            {tagMeta && (
                              <span
                                title={eq.tag_comment || tagMeta.label}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${tagMeta.badgeClass}`}
                              >
                                <Tag className="w-2.5 h-2.5" />
                                {tagMeta.label}
                              </span>
                            )}
                          </div>
                          {eq.tag_comment && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 max-w-xs truncate" title={eq.tag_comment}>
                              {eq.tag_comment}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {eq.cdd || '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {eq.logomarca || '—'} · {eq.modelo || '—'}
                        </div>
                        {(eq.status || eq.condicao) && (
                          <div className="text-[11px] text-slate-500">
                            {[eq.status, eq.condicao].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono text-slate-600 dark:text-slate-300">
                        {eq.etiqueta || '—'}
                        {eq.rua ? ` · Rua ${eq.rua}` : ''}
                      </td>
                      <td className="px-3 py-2.5 max-w-[220px]">
                        <div className="text-slate-700 dark:text-slate-300 truncate" title={eq.segregation_reason}>
                          {eq.segregation_reason || '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            eq.investigation_status === 'Regularizado'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : eq.investigation_status === 'Aguardando retorno'
                              ? 'text-blue-700 dark:text-blue-400'
                              : eq.investigation_status === 'Descarte / Baixa'
                              ? 'text-slate-500'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {eq.investigation_status || 'Em análise'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5 text-slate-500 tabular-nums">
                          <span className="inline-flex items-center gap-1" title="Arquivos anexados">
                            <Paperclip className="w-3.5 h-3.5" />
                            {eq.attachments_count ?? 0}
                          </span>
                          <span className="inline-flex items-center gap-1" title="Observações">
                            <MessageSquare className="w-3.5 h-3.5" />
                            {eq.observations_count ?? 0}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openTagModal([eq.id], eq)}
                              title="Marcar / comentar equipamento segregado"
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                                eq.tag_type
                                  ? 'border-cyan-400 text-cyan-700 dark:text-cyan-300 bg-cyan-50/70 dark:bg-cyan-950/30'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Tag className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setOpenDetailId(eq.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Ficha
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEq(eq)}
                              title="Excluir segregado"
                              className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 hover:border-red-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
      </div>

      {/* Create Segregated Equipment Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                  Novo Equipamento Segregado
                </h3>
                <p className="text-xs text-slate-500">
                  Não entra nas contagens do Estoque Padrão. Após criar, a ficha abre automaticamente para anexar fotos e documentos.
                </p>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">RG / Identificador *</label>
                  <input
                    required
                    value={newSeg.rg}
                    onChange={(e) => setNewSeg((p) => ({ ...p, rg: e.target.value }))}
                    placeholder="Ex: AMBCHOP12345"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">CDD</label>
                  <select
                    value={newSeg.cdd}
                    onChange={(e) => setNewSeg((p) => ({ ...p, cdd: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {cddCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Situação da Apuração</label>
                  <select
                    value={newSeg.investigation_status}
                    onChange={(e) => setNewSeg((p) => ({ ...p, investigation_status: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {SEGREGATED_INVESTIGATION_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Logomarca</label>
                  <input
                    value={newSeg.logomarca}
                    onChange={(e) => setNewSeg((p) => ({ ...p, logomarca: e.target.value }))}
                    placeholder="Ex: BRAHMA, SKOL..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Modelo</label>
                  <input
                    value={newSeg.modelo}
                    onChange={(e) => setNewSeg((p) => ({ ...p, modelo: e.target.value }))}
                    placeholder="Ex: VN50, VISA..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Etiqueta</label>
                  <input
                    value={newSeg.etiqueta}
                    onChange={(e) => setNewSeg((p) => ({ ...p, etiqueta: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Status</label>
                  <select
                    value={newSeg.status}
                    onChange={(e) => setNewSeg((p) => ({ ...p, status: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {statusCatalog.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Condição</label>
                  <select
                    value={newSeg.condicao}
                    onChange={(e) => setNewSeg((p) => ({ ...p, condicao: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {condicaoCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Rua / Local Físico</label>
                  <input
                    value={newSeg.rua}
                    onChange={(e) => setNewSeg((p) => ({ ...p, rua: e.target.value }))}
                    placeholder="Ex: Rua 2 / Área Segregada"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Motivo da Segregação</label>
                  <input
                    value={newSeg.segregation_reason}
                    onChange={(e) => setNewSeg((p) => ({ ...p, segregation_reason: e.target.value }))}
                    placeholder="Por que este equipamento está sendo segregado?"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Marcação (opcional)</label>
                  <select
                    value={newSeg.tag_type}
                    onChange={(e) => setNewSeg((p) => ({ ...p, tag_type: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Sem marcação</option>
                    {mergedTagOptions.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Comentário da Marcação</label>
                  <input
                    value={newSeg.tag_comment}
                    onChange={(e) => setNewSeg((p) => ({ ...p, tag_comment: e.target.value }))}
                    placeholder="Detalhes rápidos..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/70 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                {creating ? 'Cadastrando...' : 'Cadastrar e Abrir Ficha'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch / Single Tag Modal */}
      {tagModalIds && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSaveTag}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <Tag className="w-4 h-4 text-cyan-600" />
                Marcar Segregados ({tagModalIds.length})
              </h3>
              <button type="button" onClick={() => setTagModalIds(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Tipo de Marcação
                </label>
                <select
                  value={tagType}
                  onChange={(e) => setTagType(e.target.value as EquipmentTagType | string)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Remover marcação</option>
                  {mergedTagOptions.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Comentário
                </label>
                <input
                  disabled={!tagType}
                  value={tagComment}
                  onChange={(e) => setTagComment(e.target.value)}
                  placeholder="Ex: Aguardando validação de RG"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-50"
                />
              </div>
              {tagType && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tagHighlight}
                    onChange={(e) => setTagHighlight(e.target.checked)}
                  />
                  Destacar linha com outra cor
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTagModalIds(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={tagSaving}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg bg-cyan-600 hover:bg-cyan-700 disabled:opacity-60"
              >
                {tagSaving ? 'Salvando...' : 'Salvar Marcação'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteEq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !deletingEq && setConfirmDeleteEq(null)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Excluir Equipamento Segregado?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Você está prestes a remover o <strong className="font-mono">{confirmDeleteEq.rg}</strong>
                  {confirmDeleteEq.modelo ? ` (${confirmDeleteEq.modelo})` : ''} da lista de segregados.
                  Todas as observações e anexos vinculados a este registro serão apagados permanentemente.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingEq}
                onClick={() => setConfirmDeleteEq(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingEq}
                onClick={() => void handleDelete(confirmDeleteEq)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
              >
                {deletingEq ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Segregated Detail Modal */}
      <SegregatedDetailModal
        segregatedId={openDetailId}
        user={user}
        catalogs={catalogs}
        onClose={() => setOpenDetailId(null)}
        onChanged={loadSegregated}
        onPromotedToStock={onPromotedToStock}
      />
    </div>
  );
};
