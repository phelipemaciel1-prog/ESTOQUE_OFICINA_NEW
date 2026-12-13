import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, MuralPost, MuralPostKind, MuralPriority } from '../types';

interface MuralBoardProps {
  user: AuthUser;
  syncTrigger: number;
}

const MURAL_EMOJIS = ['📌', '⚠️', '🚨', '✅', '🔧', '🚚', '📦', '📞', '🔥', '💡', '👍', '⏰'];

const KIND_OPTIONS: Array<{ id: MuralPostKind; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'TAREFA', label: 'Tarefa', icon: ClipboardList },
  { id: 'LEMBRETE', label: 'Lembrete', icon: Bell },
  { id: 'MENSAGEM', label: 'Mensagem', icon: MessageSquare },
];

const PRIORITY_OPTIONS: Array<{ id: MuralPriority; label: string }> = [
  { id: 'NORMAL', label: 'Normal' },
  { id: 'ATENCAO', label: 'Atenção' },
  { id: 'URGENTE', label: 'Urgente' },
];

function formatDateTime(iso: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso.slice(0, 16);
  }
}

function formatDueDate(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

export const MuralBoard: React.FC<MuralBoardProps> = ({ user, syncTrigger }) => {
  const [posts, setPosts] = useState<MuralPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'abertos' | 'atencao' | 'todos' | 'concluidos'>('abertos');
  const [composerOpen, setComposerOpen] = useState(true);

  const [kind, setKind] = useState<MuralPostKind>('TAREFA');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [emoji, setEmoji] = useState('📌');
  const [priority, setPriority] = useState<MuralPriority>('NORMAL');
  const [needsAttention, setNeedsAttention] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const isPrivileged = user.role === 'ADMINISTRADOR' || user.role === 'SUPERVISOR';

  const loadPosts = useCallback(async () => {
    try {
      const res = await apiFetch<{ posts: MuralPost[] }>('/api/mural');
      setPosts(Array.isArray(res.posts) ? res.posts : []);
    } catch {
      // keep previous list on transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts, syncTrigger]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !content.trim()) {
      setErrorMsg('Escreva um título ou recado antes de publicar.');
      return;
    }
    setErrorMsg('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; post: MuralPost }>('/api/mural', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          title: title.trim(),
          content: content.trim(),
          emoji,
          priority,
          needs_attention: needsAttention || priority === 'URGENTE',
          due_date: dueDate,
        }),
      });
      if (res.post) {
        setPosts((prev) => [res.post, ...prev]);
      } else {
        await loadPosts();
      }
      setTitle('');
      setContent('');
      setPriority('NORMAL');
      setNeedsAttention(false);
      setDueDate('');
      setEmoji(kind === 'LEMBRETE' ? '⏰' : kind === 'MENSAGEM' ? '💬' : '📌');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao publicar no mural.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleDone = async (post: MuralPost) => {
    const nextDone = post.is_done ? 0 : 1;
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, is_done: nextDone, completed_by: nextDone ? user.full_name : '' } : p))
    );
    try {
      const res = await apiFetch<{ ok: boolean; post: MuralPost }>(`/api/mural/${post.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_done: Boolean(nextDone) }),
      });
      if (res.post) {
        setPosts((prev) => prev.map((p) => (p.id === post.id ? res.post : p)));
      }
    } catch {
      void loadPosts();
    }
  };

  const handleDelete = async (post: MuralPost) => {
    try {
      await apiFetch(`/api/mural/${post.id}`, { method: 'DELETE' });
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível excluir este item.');
    }
  };

  const openCount = useMemo(() => posts.filter((p) => !p.is_done).length, [posts]);
  const attentionCount = useMemo(
    () => posts.filter((p) => !p.is_done && (p.needs_attention === 1 || p.priority !== 'NORMAL')).length,
    [posts]
  );

  const visiblePosts = useMemo(() => {
    return posts.filter((p) => {
      if (filter === 'abertos') return !p.is_done;
      if (filter === 'concluidos') return p.is_done === 1;
      if (filter === 'atencao') return !p.is_done && (p.needs_attention === 1 || p.priority !== 'NORMAL');
      return true;
    });
  }, [posts, filter]);

  const insertEmojiIntoText = (em: string) => {
    setEmoji(em);
    if (content) {
      setContent((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${em}`);
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
            Mural
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {openCount} {openCount === 1 ? 'pendência aberta' : 'pendências abertas'}
            {attentionCount > 0 ? ` · ${attentionCount} com atenção` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#140F5E] hover:bg-[#1C1678] dark:bg-[#F5D400] dark:hover:bg-[#E5C500] text-white dark:text-[#140F5E] transition-colors"
        >
          {composerOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{composerOpen ? 'Fechar' : 'Novo recado'}</span>
        </button>
      </div>

      {/* Quick Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="p-4 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 space-y-3"
        >
          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs">
              {errorMsg}
            </div>
          )}

          {/* Type switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              {KIND_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = kind === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setKind(opt.id);
                      if (opt.id === 'LEMBRETE' && emoji === '📌') setEmoji('⏰');
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Calendar className="w-3.5 h-3.5" />
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                aria-label="Data limite opcional"
                className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-mono"
              />
            </label>
          </div>

          {/* Title & Body */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span
                className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-lg shrink-0 select-none"
                title="Emoji selecionado"
              >
                {emoji}
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                placeholder={
                  kind === 'TAREFA'
                    ? 'Título da tarefa...'
                    : kind === 'LEMBRETE'
                    ? 'Lembrete rápido...'
                    : 'Assunto da mensagem...'
                }
                className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#140F5E]/25 dark:focus:ring-[#F5D400]/30"
              />
            </div>

            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="Detalhes, recado para o turno ou observação (opcional)..."
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#140F5E]/25 dark:focus:ring-[#F5D400]/30 resize-none"
            />
          </div>

          {/* Emoji Picker Strip */}
          <div className="flex items-center gap-1 flex-wrap">
            {MURAL_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => insertEmojiIntoText(em)}
                className={`w-7 h-7 rounded-md text-sm flex items-center justify-center transition-colors ${
                  emoji === em
                    ? 'bg-[#140F5E]/15 dark:bg-[#F5D400]/20 ring-1 ring-[#140F5E] dark:ring-[#F5D400]'
                    : 'hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title={`Usar ${em}`}
              >
                {em}
              </button>
            ))}
          </div>

          {/* Priority + Attention + Submit */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as MuralPriority)}
                aria-label="Prioridade"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    Prioridade: {p.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setNeedsAttention((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  needsAttention
                    ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 dark:border-amber-600 text-amber-900 dark:text-amber-200'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Atenção</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || (!title.trim() && !content.trim())}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#140F5E] hover:bg-[#1C1678] dark:bg-[#F5D400] dark:hover:bg-[#E5C500] text-white dark:text-[#140F5E] disabled:opacity-50 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Enviando...' : 'Publicar'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="px-4 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
        {(
          [
            { id: 'abertos', label: `Abertos (${openCount})` },
            { id: 'atencao', label: `Atenção (${attentionCount})` },
            { id: 'todos', label: `Todos (${posts.length})` },
            { id: 'concluidos', label: 'Concluídos' },
          ] as Array<{ id: 'abertos' | 'atencao' | 'todos' | 'concluidos'; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              filter === tab.id
                ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Posts List */}
      <div className="p-4 space-y-2.5 max-h-[540px] overflow-y-auto">
        {loading ? (
          <div className="py-10 text-center text-xs text-slate-400">Carregando mural...</div>
        ) : visiblePosts.length === 0 ? (
          <div className="py-10 text-center space-y-1">
            <CheckCircle2 className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {filter === 'abertos'
                ? 'Nenhuma tarefa ou recado pendente no mural.'
                : 'Nenhum registro neste filtro.'}
            </div>
          </div>
        ) : (
          visiblePosts.map((post) => {
            const canDelete = isPrivileged || post.author_id === user.id;
            const isUrgent = !post.is_done && post.priority === 'URGENTE';
            const isAttention = !post.is_done && (post.needs_attention === 1 || post.priority === 'ATENCAO');
            const cardTone = post.is_done
              ? 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200/80 dark:border-slate-800/80 opacity-75'
              : isUrgent
              ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800/80'
              : isAttention
              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/80'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800';

            const kindLabel =
              post.kind === 'LEMBRETE' ? 'Lembrete' : post.kind === 'MENSAGEM' ? 'Mensagem' : 'Tarefa';

            return (
              <article
                key={post.id}
                className={`rounded-xl border p-3.5 transition-colors ${cardTone}`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => void handleToggleDone(post)}
                    aria-label={post.is_done ? 'Reabrir item' : 'Marcar como concluído'}
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      post.is_done
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 hover:border-[#140F5E] dark:hover:border-[#F5D400] bg-white dark:bg-slate-950'
                    }`}
                  >
                    {post.is_done ? <Check className="w-3.5 h-3.5" /> : null}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-base leading-none shrink-0">{post.emoji || '📌'}</span>
                        <h3
                          className={`text-sm font-semibold leading-snug break-words ${
                            post.is_done
                              ? 'line-through text-slate-500 dark:text-slate-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {post.title || post.content}
                        </h3>
                      </div>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(post)}
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0 transition-colors"
                          title="Excluir do mural"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {post.title && post.content && (
                      <p
                        className={`text-xs leading-relaxed whitespace-pre-wrap break-words ${
                          post.is_done ? 'text-slate-400 dark:text-slate-500' : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {post.content}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{post.author_name}</span>
                      <span>·</span>
                      <span>{kindLabel}</span>
                      {post.priority === 'URGENTE' && !post.is_done && (
                        <>
                          <span>·</span>
                          <span className="font-bold text-rose-700 dark:text-rose-400">Urgente</span>
                        </>
                      )}
                      {(post.needs_attention === 1 || post.priority === 'ATENCAO') &&
                        post.priority !== 'URGENTE' &&
                        !post.is_done && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-amber-700 dark:text-amber-400">Atenção</span>
                          </>
                        )}
                      {post.due_date && (
                        <>
                          <span>·</span>
                          <span className="font-mono">Prazo {formatDueDate(post.due_date)}</span>
                        </>
                      )}
                      <span>·</span>
                      <span className="font-mono">{formatDateTime(post.created_at)}</span>
                      {post.is_done === 1 && post.completed_by && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Feito por {post.completed_by}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
};
