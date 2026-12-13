import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightCircle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  FileText,
  MessageSquare,
  Paperclip,
  Save,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, buildAuthenticatedFileUrl } from '../lib/api';
import {
  EQUIPMENT_TAG_OPTIONS,
  SEGREGATED_INVESTIGATION_STATUSES,
  type AuthUser,
  type CatalogItem,
  type SegregatedAttachment,
  type SegregatedDetailResponse,
} from '../types';

interface SegregatedDetailModalProps {
  segregatedId: number | null;
  user: AuthUser;
  catalogs: CatalogItem[];
  onClose: () => void;
  onChanged: () => void;
  onPromotedToStock?: (rg: string) => void;
}

const SEGREGATION_REASON_SUGGESTIONS = [
  'Não localizado no Log Smart / Estoque Padrão',
  'Divergência de RG / Etiqueta',
  'Equipamento físico sem NF de entrada',
  'Saída indevida — ainda físico no pátio',
  'Retido aguardando posicionamento Ambev / Metalfrio',
  'Equipamento avariado / aguardando definição',
];

export const SegregatedDetailModal: React.FC<SegregatedDetailModalProps> = ({
  segregatedId,
  user,
  catalogs,
  onClose,
  onChanged,
  onPromotedToStock,
}) => {
  const [detail, setDetail] = useState<SegregatedDetailResponse | null>(null);
  const [tab, setTab] = useState<'dados' | 'observacoes' | 'anexos' | 'regularizar'>('dados');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Editable form state
  const [form, setForm] = useState<Record<string, string>>({});

  // Observations
  const [obsText, setObsText] = useState('');
  const [obsSaving, setObsSaving] = useState(false);
  const [confirmDeleteObsId, setConfirmDeleteObsId] = useState<number | null>(null);

  // Attachments
  const [attCategory, setAttCategory] = useState<'FOTO' | 'DOCUMENTO' | 'EVIDENCIA'>('FOTO');
  const [uploading, setUploading] = useState(false);
  const [confirmDeleteAttId, setConfirmDeleteAttId] = useState<number | null>(null);
  const [previewAtt, setPreviewAtt] = useState<SegregatedAttachment | null>(null);

  // Promote to stock
  const [removeAfterPromote, setRemoveAfterPromote] = useState(false);
  const [promoting, setPromoting] = useState(false);

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canEdit = isAdmin || user.permissions.includes('edit_stock') || user.permissions.includes('create_stock');
  const canAttach = isAdmin || user.permissions.includes('manage_attachments') || canEdit;
  const canDelete = isAdmin || user.permissions.includes('delete_stock') || user.permissions.includes('edit_stock');

  const cddCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CDD'), [catalogs]);
  const statusCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'STATUS'), [catalogs]);
  const condicaoCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CONDICAO'), [catalogs]);
  const customTagCatalog = useMemo(() => catalogs.filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE'), [catalogs]);

  const mergedTagOptions = useMemo(() => {
    const base = EQUIPMENT_TAG_OPTIONS.map((t) => ({ value: t.value as string, label: t.label }));
    for (const c of customTagCatalog) {
      if (!base.some((b) => b.value.toUpperCase() === c.name.toUpperCase())) {
        base.push({ value: c.name, label: c.name });
      }
    }
    return base;
  }, [customTagCatalog]);

  const loadDetail = useCallback(async () => {
    if (!segregatedId) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SegregatedDetailResponse>(`/api/segregated/${segregatedId}`);
      setDetail(res);
      const it = res.item;
      setForm({
        rg: it.rg || '',
        cdd: it.cdd || '',
        logomarca: it.logomarca || '',
        modelo: it.modelo || '',
        etiqueta: it.etiqueta || '',
        status: it.status || '',
        condicao: it.condicao || '',
        sta: it.sta || '',
        data_estoque: it.data_estoque || '',
        hu: it.hu || '',
        contrato: it.contrato || '',
        nf: it.nf || '',
        os: it.os || '',
        descricao: it.descricao || '',
        endereco: it.endereco || '',
        rua: it.rua || '',
        data_fabricacao: it.data_fabricacao || '',
        patrimonio: it.patrimonio || '',
        voltagem: it.voltagem || '',
        legenda: it.legenda || '',
        cliente_nacional: it.cliente_nacional || 'Não',
        canal: it.canal || 'Off',
        conectividade: it.conectividade || 'Não',
        segregation_reason: it.segregation_reason || '',
        investigation_status: it.investigation_status || 'Em análise',
        tag_type: String(it.tag_type || ''),
        tag_comment: it.tag_comment || '',
        tag_highlight: it.tag_highlight ? '1' : '0',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar equipamento segregado.');
    } finally {
      setLoading(false);
    }
  }, [segregatedId]);

  useEffect(() => {
    setDetail(null);
    setTab('dados');
    setError('');
    setInfoMsg('');
    if (segregatedId) {
      loadDetail();
    }
  }, [segregatedId, loadDetail]);

  if (!segregatedId) return null;

  const item = detail?.item;

  const handleSaveData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;
    setSaving(true);
    setError('');
    setInfoMsg('');
    try {
      await apiFetch(`/api/segregated/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...form,
          tag_highlight: form.tag_highlight === '1',
        }),
      });
      setInfoMsg('Dados do equipamento segregado salvos com sucesso.');
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar alterações.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !obsText.trim()) return;
    setObsSaving(true);
    setError('');
    try {
      await apiFetch(`/api/segregated/${item.id}/observations`, {
        method: 'POST',
        body: JSON.stringify({ content: obsText.trim() }),
      });
      setObsText('');
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar observação.');
    } finally {
      setObsSaving(false);
    }
  };

  const handleDeleteObservation = async (obsId: number) => {
    setError('');
    try {
      await apiFetch(`/api/segregated/observations/${obsId}`, { method: 'DELETE' });
      setConfirmDeleteObsId(null);
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir observação.');
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!item || !files || files.length === 0) return;
    const fileArray = Array.from(files);
    setUploading(true);
    setError('');
    setInfoMsg('');
    try {
      const fd = new FormData();
      fd.append('category', attCategory);
      fileArray.forEach((f) => fd.append('files', f));
      await apiFetch(`/api/segregated/${item.id}/attachments`, {
        method: 'POST',
        body: fd,
      });
      setInfoMsg(`${fileArray.length} arquivo(s) anexado(s) com sucesso.`);
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar arquivo(s).');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAttachment = async (attId: number) => {
    setError('');
    try {
      await apiFetch(`/api/segregated/attachments/${attId}`, { method: 'DELETE' });
      setConfirmDeleteAttId(null);
      if (previewAtt?.id === attId) setPreviewAtt(null);
      await loadDetail();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir anexo.');
    }
  };

  const handlePromoteToStock = async () => {
    if (!item) return;
    setPromoting(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; rg: string }>(`/api/segregated/${item.id}/promote`, {
        method: 'POST',
        body: JSON.stringify({ removeFromSegregated: removeAfterPromote }),
      });
      onChanged();
      if (removeAfterPromote) {
        onPromotedToStock?.(res.rg);
        onClose();
      } else {
        setInfoMsg(`RG ${res.rg} regularizado e enviado para o Estoque Padrão com observações e anexos!`);
        await loadDetail();
        onPromotedToStock?.(res.rg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível regularizar para o Estoque Padrão.');
    } finally {
      setPromoting(false);
    }
  };

  const formatBytes = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-1.5 sm:p-4">
      <div className="w-full max-w-5xl max-h-[96dvh] sm:max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header — same layout as Stock EquipmentDetailModal */}
        <div className="shrink-0 px-3.5 py-3 sm:px-5 sm:py-4 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <span className="font-mono text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  RG {item?.rg || '...'}
                </span>
                {item && (
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate max-w-full">
                    · {item.cdd || 'Sem CDD'} · {item.logomarca || 'Sem marca'} · {item.modelo || 'Sem modelo'}
                  </span>
                )}
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  · Segregado (Fora das contagens)
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="sm:hidden p-1.5 -mr-1 -mt-1 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
                aria-label="Fechar ficha"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {item && (
              <div className="text-[11px] sm:text-xs text-slate-500 mt-1 tabular-nums leading-snug">
                Situação: {item.investigation_status || 'Em análise'} · Etiqueta: {item.etiqueta || '—'} · Atualizado em{' '}
                {new Date(item.updated_at).toLocaleString('pt-BR')} por {item.updated_by || item.created_by}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {detail && canEdit && !item?.promoted_to_stock && (
              <button
                type="button"
                onClick={() => setTab('regularizar')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
              >
                <ArrowRightCircle className="w-3.5 h-3.5" />
                Regularizar p/ Estoque
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              aria-label="Fechar ficha"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs — matching Stock EquipmentDetailModal */}
        <div className="shrink-0 px-2.5 py-2 sm:px-5 sm:py-0 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 sm:gap-1">
            {[
              { id: 'dados' as const, label: 'Ficha Técnica', icon: ClipboardList },
              {
                id: 'observacoes' as const,
                label: `Observações (${detail?.observations.length ?? 0})`,
                icon: MessageSquare,
              },
              {
                id: 'anexos' as const,
                label: `Fotos & Anexos (${detail?.attachments.length ?? 0})`,
                icon: Paperclip,
              },
              {
                id: 'regularizar' as const,
                label: 'Diagnóstico & Estoque',
                icon: Search,
              },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center justify-center sm:justify-start gap-1.5 px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-[11px] sm:text-xs font-medium rounded-lg sm:rounded-none border sm:border-0 sm:border-b-2 transition-colors min-w-0 ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 sm:bg-transparent sm:border-blue-600 sm:text-blue-700 sm:dark:text-blue-400 shadow-sm sm:shadow-none'
                      : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 sm:bg-transparent sm:border-transparent sm:text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="p-3 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {loading && !detail && (
            <div className="py-12 text-center text-sm text-slate-500">Carregando ficha do equipamento segregado...</div>
          )}
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {infoMsg}
            </div>
          )}

          {/* TAB 1: FICHA TÉCNICA */}
          {detail && tab === 'dados' && (
            <form onSubmit={handleSaveData} className="space-y-4">
              {/* Investigation reason & status */}
              <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20 space-y-3">
                <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Dados da Segregação &amp; Apuração
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Situação da Apuração
                    </label>
                    <select
                      disabled={!canEdit}
                      value={form.investigation_status || 'Em análise'}
                      onChange={(e) => setForm((p) => ({ ...p, investigation_status: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      {SEGREGATED_INVESTIGATION_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Motivo da Segregação (por que não está no estoque padrão?)
                    </label>
                    <input
                      disabled={!canEdit}
                      list="segregation-reasons-list"
                      value={form.segregation_reason || ''}
                      onChange={(e) => setForm((p) => ({ ...p, segregation_reason: e.target.value }))}
                      placeholder="Ex: Não consta no Log Smart, divergência de RG..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <datalist id="segregation-reasons-list">
                      {SEGREGATION_REASON_SUGGESTIONS.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>
                </div>
              </div>

              {/* Standard stock fields — identical 3-column grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">RG *</label>
                  <input
                    disabled={!canEdit}
                    required
                    value={form.rg || ''}
                    onChange={(e) => setForm((p) => ({ ...p, rg: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">CDD</label>
                  <select
                    disabled={!canEdit}
                    value={form.cdd || ''}
                    onChange={(e) => setForm((p) => ({ ...p, cdd: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {form.cdd && !cddCatalog.some((c) => c.name === form.cdd) && (
                      <option value={form.cdd}>{form.cdd}</option>
                    )}
                    {cddCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Status</label>
                  <select
                    disabled={!canEdit}
                    value={form.status || ''}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {form.status && !statusCatalog.some((s) => s.name === form.status) && (
                      <option value={form.status}>{form.status}</option>
                    )}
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
                    disabled={!canEdit}
                    value={form.condicao || ''}
                    onChange={(e) => setForm((p) => ({ ...p, condicao: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Não informado</option>
                    {form.condicao && !condicaoCatalog.some((c) => c.name === form.condicao) && (
                      <option value={form.condicao}>{form.condicao}</option>
                    )}
                    {condicaoCatalog.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {[
                  { k: 'logomarca', label: 'Logomarca' },
                  { k: 'modelo', label: 'Modelo (Equipamento)' },
                  { k: 'etiqueta', label: 'Etiqueta', mono: true },
                  { k: 'patrimonio', label: 'Patrimônio', mono: true },
                  { k: 'voltagem', label: 'Voltagem', mono: true },
                  { k: 'endereco', label: 'Endereço Estoque', mono: true },
                  { k: 'rua', label: 'Rua', mono: true },
                  { k: 'nf', label: 'NF Log Smart', mono: true },
                  { k: 'os', label: 'OS', mono: true },
                  { k: 'hu', label: 'HU', mono: true },
                  { k: 'data_estoque', label: 'Data Levantamento / Estoque', mono: true },
                  { k: 'data_fabricacao', label: 'Data Fabricação', mono: true },
                  { k: 'contrato', label: 'Contrato' },
                  { k: 'legenda', label: 'Legenda' },
                  { k: 'cliente_nacional', label: 'Cliente Nacional' },
                  { k: 'canal', label: 'Canal' },
                  { k: 'conectividade', label: 'Conectividade' },
                ].map((f) => (
                  <div key={f.k}>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{f.label}</label>
                    <input
                      disabled={!canEdit}
                      value={form[f.k] || ''}
                      onChange={(e) => setForm((p) => ({ ...p, [f.k]: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 ${
                        f.mono ? 'font-mono' : ''
                      }`}
                    />
                  </div>
                ))}

                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Descrição Completa</label>
                  <input
                    disabled={!canEdit}
                    value={form.descricao || ''}
                    onChange={(e) => setForm((p) => ({ ...p, descricao: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              {/* Marcação Operacional — identical to Stock EquipmentDetailModal */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3">
                <div className="text-xs font-semibold flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <Tag className="w-4 h-4 text-cyan-600" />
                  Marcação Operacional, Comentário e Destaque Visual
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-500 mb-1">Tipo de Marcação</label>
                    <select
                      disabled={!canEdit}
                      value={form.tag_type || ''}
                      onChange={(e) => setForm((p) => ({ ...p, tag_type: e.target.value }))}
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
                    <label className="block font-medium text-slate-500 mb-1">Comentário da Marcação</label>
                    <input
                      disabled={!canEdit || !form.tag_type}
                      value={form.tag_comment || ''}
                      onChange={(e) => setForm((p) => ({ ...p, tag_comment: e.target.value }))}
                      placeholder="Ex: Aguardando retorno do analista, RG divergente..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-50"
                    />
                  </div>
                </div>
                {form.tag_type && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={form.tag_highlight === '1'}
                      onChange={(e) => setForm((p) => ({ ...p, tag_highlight: e.target.checked ? '1' : '0' }))}
                    />
                    Destacar linha com outra cor na lista de segregados
                  </label>
                )}
              </div>

              {canEdit && (
                <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-lg disabled:opacity-60"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    <Save className="w-4 h-4" />
                    {saving ? 'Salvando...' : 'Salvar Ficha Técnica'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* TAB 2: OBSERVAÇÕES */}
          {detail && tab === 'observacoes' && (
            <div className="space-y-4">
              {canEdit && (
                <form onSubmit={handleAddObservation} className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Registrar nova anotação / andamento da apuração
                  </label>
                  <textarea
                    rows={3}
                    value={obsText}
                    onChange={(e) => setObsText(e.target.value)}
                    placeholder="Ex: Conferido fisicamente na Rua 3. Solicitado histórico no Log Smart por e-mail..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={obsSaving || !obsText.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {obsSaving ? 'Registrando...' : 'Adicionar Observação'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2.5">
                {detail.observations.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">
                    Nenhuma observação registrada para este equipamento segregado.
                  </div>
                ) : (
                  detail.observations.map((obs) => (
                    <div
                      key={obs.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs text-slate-500 tabular-nums">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{obs.author_name}</span> ·{' '}
                          {new Date(obs.created_at).toLocaleString('pt-BR')}
                        </div>
                        <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                          {obs.content}
                        </p>
                      </div>
                      {canDelete && (
                        <div className="shrink-0 flex items-center gap-1">
                          {confirmDeleteObsId === obs.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleDeleteObservation(obs.id)}
                                className="px-2 py-1 text-[11px] font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteObsId(null)}
                                className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Cancelar
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteObsId(obs.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Excluir observação"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: FOTOS & ANEXOS */}
          {detail && tab === 'anexos' && (
            <div className="space-y-4">
              {canAttach && (
                <div className="p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-slate-600 dark:text-slate-300">Categoria:</span>
                    <select
                      value={attCategory}
                      onChange={(e) => setAttCategory(e.target.value as 'FOTO' | 'DOCUMENTO' | 'EVIDENCIA')}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="FOTO">Foto do Equipamento / Placa</option>
                      <option value="DOCUMENTO">Documento (PDF, NF, Planilha)</option>
                      <option value="EVIDENCIA">Print / E-mail / Evidência</option>
                    </select>
                    <span className="text-[11px] text-slate-500">
                      JPG, PNG, WEBP, PDF, XML, XLSX, CSV, DOCX, TXT
                    </span>
                  </div>
                  <label
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white rounded-lg cursor-pointer shrink-0"
                    style={{ backgroundColor: 'var(--tec-button-bg)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? 'Enviando...' : 'Anexar Arquivos'}</span>
                    <input
                      type="file"
                      multiple
                      disabled={uploading}
                      accept=".jpg,.jpeg,.png,.webp,.pdf,.xml,.csv,.xlsx,.xls,.doc,.docx,.txt"
                      onChange={(e) => {
                        void handleUploadFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {detail.attachments.map((att) => {
                  const isImg = att.mime_type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(att.original_name);
                  const previewUrl = buildAuthenticatedFileUrl(`/api/segregated/attachments/${att.id}/file`);
                  const downloadUrl = buildAuthenticatedFileUrl(`/api/segregated/attachments/${att.id}/file?download=1`);
                  return (
                    <div
                      key={att.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
                    >
                      {isImg ? (
                        <button
                          type="button"
                          onClick={() => setPreviewAtt(att)}
                          className="h-36 w-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden cursor-pointer"
                          title="Visualizar foto"
                        >
                          <img
                            src={previewUrl}
                            alt={att.original_name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover hover:scale-105 transition-transform"
                          />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPreviewAtt(att)}
                          className="h-36 w-full bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 flex flex-col items-center justify-center gap-1.5 text-slate-500 transition-colors cursor-pointer"
                          title="Visualizar documento"
                        >
                          <FileText className="w-8 h-8 text-blue-600" />
                          <span className="text-[11px] font-medium uppercase">{att.category}</span>
                        </button>
                      )}
                      <div className="p-2.5 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate" title={att.original_name}>
                            {att.original_name}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {formatBytes(att.size_bytes)} · {att.uploaded_by}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {confirmDeleteAttId === att.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAttachment(att.id)}
                                className="px-2 py-1 text-[11px] font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white"
                              >
                                Excluir
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAttId(null)}
                                className="px-1.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              >
                                Não
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setPreviewAtt(att)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Visualizar arquivo"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <a
                                href={downloadUrl}
                                download={att.original_name}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Baixar"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAttId(att.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                  title="Excluir"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {detail.attachments.length === 0 && (
                  <div className="sm:col-span-3 py-10 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                    <Camera className="w-6 h-6 text-slate-400" />
                    Nenhuma foto ou arquivo anexado a este equipamento segregado.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: DIAGNÓSTICO & REGULARIZAÇÃO */}
          {detail && tab === 'regularizar' && (
            <div className="space-y-4">
              {/* Automatic diagnostic against official stock */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-blue-600" />
                  Diagnóstico Automático no Estoque Padrão (RG {detail.item.rg})
                </div>

                {detail.stockMatch.exists ? (
                  detail.stockMatch.is_active === 1 ? (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 space-y-1">
                      <div className="font-semibold">Este RG já consta ATIVO no Estoque Padrão!</div>
                      <div>
                        CDD: {detail.stockMatch.cdd || '—'} · Status: {detail.stockMatch.status || '—'} · Condição:{' '}
                        {detail.stockMatch.condicao || '—'}
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                      <div className="font-semibold">
                        Este RG já passou pelo Estoque Padrão, mas está INATIVO (com saída registrada).
                      </div>
                      <div>
                        Último CDD: {detail.stockMatch.cdd || '—'} · Último Status: {detail.stockMatch.status || '—'}
                        {detail.stockMatch.last_exit_date
                          ? ` · Última Saída: ${detail.stockMatch.last_exit_date} (${detail.stockMatch.last_exit_reason || 'sem motivo'})`
                          : ''}
                      </div>
                    </div>
                  )
                ) : (
                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                    <div className="font-semibold">
                      Este RG não consta na base oficial do Estoque Padrão (Log Smart).
                    </div>
                    <div>
                      Você pode manter o levantamento aqui nos Segregados (com fotos, documentos e observações) sem alterar nenhuma contagem oficial até finalizar a apuração.
                    </div>
                  </div>
                )}
              </div>

              {/* Promote to Standard Stock */}
              {canEdit && (
                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
                  <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Regularizar e Enviar para o Estoque Padrão
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Quando terminar de apurar este equipamento e quiser incorporá-lo nas contagens oficiais do Estoque Padrão, clique abaixo. Todos os dados preenchidos, observações e arquivos anexados serão copiados automaticamente para a ficha oficial no Estoque.
                  </p>
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={removeAfterPromote}
                      onChange={(e) => setRemoveAfterPromote(e.target.checked)}
                    />
                    Remover da lista de Segregados após enviar para o Estoque Padrão (se desmarcado, fica como "Regularizado")
                  </label>
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={promoting || (detail.stockMatch.exists && detail.stockMatch.is_active === 1)}
                      onClick={handlePromoteToStock}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                    >
                      <ArrowRightCircle className="w-4 h-4" />
                      {promoting ? 'Regularizando...' : 'Mover para Estoque Padrão Agora'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* In-app Lightbox Preview for Segregated Attachments */}
      {previewAtt && (() => {
        const previewUrl = buildAuthenticatedFileUrl(`/api/segregated/attachments/${previewAtt.id}/file`);
        const downloadUrl = buildAuthenticatedFileUrl(`/api/segregated/attachments/${previewAtt.id}/file?download=1`);
        const isImg =
          previewAtt.mime_type.startsWith('image/') ||
          /\.(jpg|jpeg|png|webp|gif)$/i.test(previewAtt.original_name);
        const isPdf =
          previewAtt.mime_type === 'application/pdf' || /\.pdf$/i.test(previewAtt.original_name);
        return (
          <div
            className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
            onClick={() => setPreviewAtt(null)}
          >
            <div
              className="w-full max-w-4xl max-h-[90dvh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {previewAtt.original_name}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {previewAtt.category} · {formatBytes(previewAtt.size_bytes)} · Enviado por {previewAtt.uploaded_by}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={downloadUrl}
                    download={previewAtt.original_name}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Baixar
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewAtt(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Fechar visualização"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4 min-h-[320px]">
                {isImg ? (
                  <img
                    src={previewUrl}
                    alt={previewAtt.original_name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-[75dvh] object-contain rounded-lg shadow"
                  />
                ) : isPdf ? (
                  <iframe
                    src={previewUrl}
                    title={previewAtt.original_name}
                    className="w-full h-[75dvh] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                  />
                ) : (
                  <div className="text-center space-y-3 py-12">
                    <FileText className="w-12 h-12 text-blue-600 mx-auto" />
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Pré-visualização não disponível para este tipo de arquivo.
                    </div>
                    <a
                      href={downloadUrl}
                      download={previewAtt.original_name}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      <Download className="w-4 h-4" />
                      Baixar Arquivo
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
