import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  LayoutGrid,
  List,
  Lock,
  MapPin,
  MessageSquare,
  Plus,
  Reply,
  Send,
  SlidersHorizontal,
  Trash2,
  Truck,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getTodayIsoSp } from '../lib/brTime';
import { isLabasqueRoute } from '../lib/routePrintPng';
import type {
  AuthUser,
  MuralPost,
  MuralPostKind,
  MuralPriority,
  MuralRecipientScope,
  MuralRecipientUser,
  MuralRouteSummaryResponse,
} from '../types';

interface MuralBoardProps {
  user: AuthUser;
  syncTrigger: number;
  onOpenRotas?: () => void;
  hideRouteSummary?: boolean;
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

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

type MuralLayoutMode = 'AUTO' | 'GRID' | 'LIST';

interface MuralLayoutConfig {
  mode: MuralLayoutMode;
  columns: 2 | 3 | 4;
  autoThreshold: number;
}

const DEFAULT_MURAL_LAYOUT: MuralLayoutConfig = {
  mode: 'AUTO',
  columns: 3,
  autoThreshold: 3,
};

function loadMuralLayoutConfig(userId: number): MuralLayoutConfig {
  try {
    const raw = localStorage.getItem(`tec_mural_layout_cfg_v1_${userId}`);
    if (!raw) return DEFAULT_MURAL_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<MuralLayoutConfig>;
    const mode: MuralLayoutMode =
      parsed.mode === 'GRID' || parsed.mode === 'LIST' || parsed.mode === 'AUTO'
        ? parsed.mode
        : DEFAULT_MURAL_LAYOUT.mode;
    const columns: 2 | 3 | 4 =
      parsed.columns === 2 || parsed.columns === 3 || parsed.columns === 4
        ? parsed.columns
        : DEFAULT_MURAL_LAYOUT.columns;
    const autoThreshold =
      typeof parsed.autoThreshold === 'number' && parsed.autoThreshold >= 2 && parsed.autoThreshold <= 10
        ? Math.round(parsed.autoThreshold)
        : DEFAULT_MURAL_LAYOUT.autoThreshold;
    return { mode, columns, autoThreshold };
  } catch {
    return DEFAULT_MURAL_LAYOUT;
  }
}

function localTodayIso(): string {
  return getTodayIsoSp();
}

function addDaysIso(iso: string, delta: number): string {
  const parts = iso.split('-').map(Number);
  const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date();
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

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

function formatDateBr(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

function formatDateShortWithWeekday(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAYS_SHORT[dt.getDay()] || '';
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} · ${wd}`;
}

function roleLabelShort(role: string): string {
  switch (role) {
    case 'ADMINISTRADOR':
      return 'Admin';
    case 'SUPERVISOR':
      return 'Supervisor';
    case 'OPERADOR':
      return 'Operador';
    case 'TECNICO':
      return 'Técnico';
    case 'AUDITOR':
      return 'Auditor';
    default:
      return 'Consulta';
  }
}

function stopStatusTone(status: string, isNok: number): string {
  const s = (status || '').trim().toUpperCase();
  if (s === 'CONCLUÍDO' || s === 'CONCLUIDO' || s === 'FINALIZADO') {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (isNok === 1 || s.includes('FECHADO') || s.includes('AUTORIZ') || s.includes('CANCEL') || s.includes('REAGEND')) {
    return 'text-rose-700 dark:text-rose-400';
  }
  if (s.includes('ROTA') || s.includes('ANDAMENTO')) {
    return 'text-sky-700 dark:text-sky-400';
  }
  return 'text-slate-600 dark:text-slate-400';
}

export const MuralBoard: React.FC<MuralBoardProps> = ({ user, syncTrigger, onOpenRotas, hideRouteSummary = false }) => {
  // Route Summary state
  const [routeDate, setRouteDate] = useState<string>(localTodayIso);
  const [routeSummary, setRouteSummary] = useState<MuralRouteSummaryResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(true);
  const [stopsExpanded, setStopsExpanded] = useState(false);

  // Mural posts & recipients state
  const [posts, setPosts] = useState<MuralPost[]>([]);
  const [recipients, setRecipients] = useState<MuralRecipientUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'abertos' | 'para_mim' | 'diretas' | 'atencao' | 'todos' | 'concluidos'>('abertos');
  const [composerOpen, setComposerOpen] = useState(false);

  // Composer form
  const [kind, setKind] = useState<MuralPostKind>('MENSAGEM');
  const [recipientScope, setRecipientScope] = useState<MuralRecipientScope>('ALL');
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [emoji, setEmoji] = useState('📌');
  const [priority, setPriority] = useState<MuralPriority>('NORMAL');
  const [needsAttention, setNeedsAttention] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [layoutConfig, setLayoutConfig] = useState<MuralLayoutConfig>(() => loadMuralLayoutConfig(user.id));
  const [layoutConfigOpen, setLayoutConfigOpen] = useState(false);
  const [expandedPostIds, setExpandedPostIds] = useState<number[]>([]);

  const isPrivileged = user.role === 'ADMINISTRADOR' || user.role === 'SUPERVISOR';
  const canSeeRotas = user.role === 'ADMINISTRADOR' || user.permissions.includes('view_rotas');
  const todayIso = useMemo(() => localTodayIso(), []);

  useEffect(() => {
    setLayoutConfig(loadMuralLayoutConfig(user.id));
  }, [user.id]);

  const updateLayoutConfig = useCallback(
    (patch: Partial<MuralLayoutConfig>) => {
      setLayoutConfig((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(`tec_mural_layout_cfg_v1_${user.id}`, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [user.id]
  );

  const toggleExpandPost = (postId: number) => {
    setExpandedPostIds((prev) =>
      prev.includes(postId) ? prev.filter((id) => id !== postId) : [...prev, postId]
    );
  };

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

  const loadRecipients = useCallback(async () => {
    try {
      const res = await apiFetch<{ users: MuralRecipientUser[] }>('/api/mural/recipients');
      setRecipients(Array.isArray(res.users) ? res.users : []);
    } catch {
      // ignore
    }
  }, []);

  const loadRouteSummary = useCallback(async (targetDate: string) => {
    setRouteLoading(true);
    try {
      const res = await apiFetch<MuralRouteSummaryResponse>(
        `/api/mural/route-summary?date=${encodeURIComponent(targetDate)}`
      );
      setRouteSummary(res);
    } catch {
      // keep previous summary
    } finally {
      setRouteLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPosts();
    void loadRecipients();
  }, [loadPosts, loadRecipients, syncTrigger]);

  useEffect(() => {
    if (!canSeeRotas || hideRouteSummary) {
      setRouteLoading(false);
      setRouteSummary(null);
      return;
    }
    void loadRouteSummary(routeDate);
  }, [canSeeRotas, hideRouteSummary, loadRouteSummary, routeDate, syncTrigger]);

  const selectableRecipients = useMemo(
    () => recipients.filter((u) => u.id !== user.id),
    [recipients, user.id]
  );

  const toggleRecipientId = (id: number) => {
    setSelectedRecipientIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleReplyDirect = (post: MuralPost) => {
    if (!post.author_id) return;
    setComposerOpen(true);
    setKind('MENSAGEM');
    setRecipientScope('USER');
    setSelectedRecipientIds(post.author_id === user.id ? post.recipient_ids : [post.author_id]);
    const baseTitle = (post.title || post.content || '').trim();
    const cleanTitle = baseTitle.startsWith('Re:') ? baseTitle : `Re: ${baseTitle}`.slice(0, 140);
    setTitle(cleanTitle);
    setContent('');
    setEmoji('💬');
    setPriority('NORMAL');
    setNeedsAttention(false);
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !content.trim()) {
      setErrorMsg('Escreva um título ou recado antes de enviar.');
      return;
    }
    if (recipientScope === 'USER' && selectedRecipientIds.length === 0) {
      setErrorMsg('Selecione ao menos um usuário destinatário ou escolha "Todos".');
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
          recipient_scope: recipientScope,
          recipient_ids: recipientScope === 'USER' ? selectedRecipientIds : [],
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
      setComposerOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao publicar no mural.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleDone = async (post: MuralPost) => {
    const nextDone = post.is_done ? 0 : 1;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id ? { ...p, is_done: nextDone, completed_by: nextDone ? user.full_name : '' } : p
      )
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
      setConfirmDeleteId(null);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível excluir este item.');
    }
  };

  const openCount = useMemo(() => posts.filter((p) => !p.is_done).length, [posts]);
  const directToMeCount = useMemo(
    () =>
      posts.filter(
        (p) => !p.is_done && p.recipient_scope === 'USER' && Array.isArray(p.recipient_ids) && p.recipient_ids.includes(user.id)
      ).length,
    [posts, user.id]
  );
  const directAllCount = useMemo(
    () => posts.filter((p) => !p.is_done && p.recipient_scope === 'USER').length,
    [posts]
  );
  const attentionCount = useMemo(
    () => posts.filter((p) => !p.is_done && (p.needs_attention === 1 || p.priority !== 'NORMAL')).length,
    [posts]
  );

  const visiblePosts = useMemo(() => {
    return posts.filter((p) => {
      if (filter === 'abertos') return !p.is_done;
      if (filter === 'para_mim') {
        return (
          !p.is_done &&
          p.recipient_scope === 'USER' &&
          Array.isArray(p.recipient_ids) &&
          p.recipient_ids.includes(user.id)
        );
      }
      if (filter === 'diretas') return !p.is_done && p.recipient_scope === 'USER';
      if (filter === 'concluidos') return p.is_done === 1;
      if (filter === 'atencao') return !p.is_done && (p.needs_attention === 1 || p.priority !== 'NORMAL');
      return true;
    });
  }, [posts, filter, user.id]);

  const isCompactGrid =
    layoutConfig.mode === 'GRID' ||
    (layoutConfig.mode === 'AUTO' && visiblePosts.length >= layoutConfig.autoThreshold);

  const gridColumnsClass =
    layoutConfig.columns === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : layoutConfig.columns === 4
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  const insertEmojiIntoText = (em: string) => {
    setEmoji(em);
    if (content) {
      setContent((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${em}`);
    }
  };

  const routeStats = routeSummary?.stats;
  const routeCompletionPct =
    routeStats && routeStats.total > 0 ? Math.round((routeStats.concluidos / routeStats.total) * 100) : 0;
  const previewStops = useMemo(() => {
    const list = routeSummary?.stops || [];
    return stopsExpanded ? list : list.slice(0, 4);
  }, [routeSummary, stopsExpanded]);

  return (
    <div className="space-y-4">
      {/* 1. RESUMO DA ROTA DO DIA */}
      {!hideRouteSummary && (
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#140F5E]/10 dark:bg-[#F5D400]/15 text-[#140F5E] dark:text-[#F5D400] flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm text-slate-900 dark:text-white leading-tight">
                Rota do Dia
              </h2>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {routeDate === todayIso ? 'Hoje · ' : ''}
                {formatDateShortWithWeekday(routeDate)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setRouteDate((d) => addDaysIso(d, -1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Dia anterior"
              aria-label="Dia anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            {routeDate !== todayIso && (
              <button
                type="button"
                onClick={() => setRouteDate(todayIso)}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Hoje
              </button>
            )}
            <button
              type="button"
              onClick={() => setRouteDate((d) => addDaysIso(d, 1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Próximo dia"
              aria-label="Próximo dia"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {onOpenRotas && (
              <button
                type="button"
                onClick={onOpenRotas}
                className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-[#140F5E] dark:text-[#F5D400] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <span>Abrir Rotas</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="p-4 space-y-3">
          {routeLoading && !routeSummary ? (
            <div className="py-5 text-center text-xs text-slate-400">Carregando resumo da rota...</div>
          ) : !routeStats || routeStats.total === 0 ? (
            <div className="py-3 text-center space-y-2.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Nenhuma parada programada para{' '}
                <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                  {formatDateBr(routeDate)}
                </span>
                .
              </div>
              {(routeSummary?.nextScheduled || routeSummary?.prevScheduled) && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {routeSummary.nextScheduled && (
                    <button
                      type="button"
                      onClick={() => setRouteDate(routeSummary.nextScheduled!.date)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#140F5E] dark:hover:border-[#F5D400] transition-colors"
                    >
                      <Calendar className="w-3 h-3" />
                      <span>
                        Próxima: {formatDateBr(routeSummary.nextScheduled.date)} ({routeSummary.nextScheduled.count})
                      </span>
                    </button>
                  )}
                  {routeSummary.prevScheduled && (
                    <button
                      type="button"
                      onClick={() => setRouteDate(routeSummary.prevScheduled!.date)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#140F5E] dark:hover:border-[#F5D400] transition-colors"
                    >
                      <Clock className="w-3 h-3" />
                      <span>
                        Última: {formatDateBr(routeSummary.prevScheduled.date)} ({routeSummary.prevScheduled.count})
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* 4-column tabular KPI row */}
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="py-2 px-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                  <div className="font-mono font-bold text-base text-slate-900 dark:text-white tabular-nums">
                    {routeStats.total}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Paradas</div>
                </div>
                <div className="py-2 px-1.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30">
                  <div className="font-mono font-bold text-base text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {routeStats.concluidos}
                  </div>
                  <div className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80">Concluídas</div>
                </div>
                <div className="py-2 px-1.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30">
                  <div className="font-mono font-bold text-base text-sky-700 dark:text-sky-400 tabular-nums">
                    {routeStats.emRota + routeStats.agendados}
                  </div>
                  <div className="text-[11px] text-sky-700/80 dark:text-sky-400/80">Pendentes</div>
                </div>
                <div
                  className={`py-2 px-1.5 rounded-lg ${
                    routeStats.ocorrencias > 0
                      ? 'bg-rose-50/80 dark:bg-rose-950/30'
                      : 'bg-slate-50 dark:bg-slate-800/50'
                  }`}
                >
                  <div
                    className={`font-mono font-bold text-base tabular-nums ${
                      routeStats.ocorrencias > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {routeStats.ocorrencias}
                  </div>
                  <div
                    className={`text-[11px] ${
                      routeStats.ocorrencias > 0
                        ? 'text-rose-700/80 dark:text-rose-400/80'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Ocorrências
                  </div>
                </div>
              </div>

              {/* Progress bar + movement breakdown */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    {routeStats.pdvCount} PDV{routeStats.pdvCount === 1 ? '' : 's'} · {routeStats.posicoes} Posição ·{' '}
                    {routeStats.retiradas} Retirada
                    {(routeStats as { labasqueCount?: number }).labasqueCount ? (
                      <span className="ml-1.5 font-bold text-amber-700 dark:text-amber-300">
                        · {(routeStats as { labasqueCount?: number }).labasqueCount} LABASQUE
                      </span>
                    ) : null}
                    {(routeStats as { nokCount?: number }).nokCount ? (
                      <span className="ml-1.5 font-bold text-red-600 dark:text-red-400">
                        · {(routeStats as { nokCount?: number }).nokCount} NOK
                      </span>
                    ) : null}
                  </span>
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {routeCompletionPct}% concluído
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                    style={{ width: `${routeCompletionPct}%` }}
                  />
                </div>
              </div>

              {/* Daily logistics note (Motorista / Veículo / Saída / Obs) */}
              {routeSummary?.dailyNote &&
                (routeSummary.dailyNote.motorista ||
                  routeSummary.dailyNote.veiculo ||
                  routeSummary.dailyNote.hora_saida ||
                  routeSummary.dailyNote.observacao_geral) && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]">
                      {routeSummary.dailyNote.motorista && (
                        <span>
                          <strong className="text-slate-800 dark:text-slate-200">Motorista:</strong>{' '}
                          {routeSummary.dailyNote.motorista}
                        </span>
                      )}
                      {routeSummary.dailyNote.ajudante && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span>
                            <strong className="text-slate-800 dark:text-slate-200">Ajudante:</strong>{' '}
                            {routeSummary.dailyNote.ajudante}
                          </span>
                        </>
                      )}
                      {routeSummary.dailyNote.veiculo && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono">{routeSummary.dailyNote.veiculo}</span>
                        </>
                      )}
                      {routeSummary.dailyNote.hora_saida && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono">Saída {routeSummary.dailyNote.hora_saida}</span>
                        </>
                      )}
                    </div>
                    {routeSummary.dailyNote.observacao_geral && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {routeSummary.dailyNote.observacao_geral}
                      </p>
                    )}
                  </div>
                )}

              {/* Compact list of stops */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 max-h-56 overflow-y-auto">
                {previewStops.map((stop) => (
                  <div
                    key={stop.id}
                    className={`py-2 first:pt-0 last:pb-0 flex items-start justify-between gap-2.5 text-xs ${
                      stop.is_nok === 1 ? 'bg-red-50/70 dark:bg-red-950/25 px-1.5 rounded' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 flex-wrap">
                        <span className="truncate">{stop.cliente || stop.cod_pdv || 'PDV sem nome'}</span>
                        {isLabasqueRoute(stop) && (
                          <span className="px-1 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700 text-[9px] font-extrabold uppercase">
                            LABASQUE
                          </span>
                        )}
                        {stop.is_nok === 1 && (
                          <span className="px-1 py-0.5 rounded border border-red-600 bg-red-600 text-white text-[9px] font-extrabold uppercase">
                            NOK
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {stop.cidade_bairro && (
                          <span className="inline-flex items-center gap-0.5 truncate max-w-[160px]">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span className="truncate">{stop.cidade_bairro}</span>
                          </span>
                        )}
                        {stop.mov && (
                          <>
                            <span>·</span>
                            <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                              {stop.mov.toUpperCase().startsWith('R')
                                ? 'Retirada'
                                : stop.mov.toUpperCase().startsWith('P')
                                ? 'Posição'
                                : stop.mov}
                            </span>
                          </>
                        )}
                        {stop.rg && (
                          <>
                            <span>·</span>
                            <span className="font-mono">RG {stop.rg}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${stopStatusTone(
                        stop.status,
                        stop.is_nok
                      )}`}
                    >
                      {stop.is_nok === 1 ? 'NOK · ' : ''}
                      {stop.status || 'Agendado'}
                    </span>
                  </div>
                ))}
              </div>

              {(routeSummary?.stops.length || 0) > 4 && (
                <button
                  type="button"
                  onClick={() => setStopsExpanded((v) => !v)}
                  className="w-full pt-2 border-t border-slate-100 dark:border-slate-800 inline-flex items-center justify-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-[#140F5E] dark:hover:text-[#F5D400] transition-colors"
                >
                  {stopsExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Mostrar menos paradas</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Ver todas as {routeSummary?.stops.length} paradas do dia</span>
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      </section>
      )}

      {/* 2. MURAL DE RECADOS & MENSAGENS DIRETAS */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
              Mural &amp; Mensagens
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {openCount} {openCount === 1 ? 'pendente' : 'pendentes'}
              {directToMeCount > 0 ? ` · ${directToMeCount} direta${directToMeCount === 1 ? '' : 's'} para você` : ''}
              {attentionCount > 0 ? ` · ${attentionCount} atenção` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLayoutConfigOpen((v) => !v)}
              title="Configurar exibição das mensagens (quadrinhos ou lista)"
              className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                layoutConfigOpen
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {isCompactGrid ? <LayoutGrid className="w-3.5 h-3.5" /> : <List className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Exibição</span>
              <SlidersHorizontal className="w-3 h-3 opacity-70" />
            </button>
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#140F5E] hover:bg-[#1C1678] dark:bg-[#F5D400] dark:hover:bg-[#E5C500] text-white dark:text-[#140F5E] transition-colors whitespace-nowrap shrink-0"
            >
              {composerOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{composerOpen ? 'Fechar' : 'Nova mensagem'}</span>
            </button>
          </div>
        </div>

        {/* Configurable Layout Strip */}
        {layoutConfigOpen && (
          <div className="px-4 sm:px-5 py-3 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Formato:</span>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                  {(
                    [
                      { id: 'AUTO', label: 'Automático' },
                      { id: 'GRID', label: 'Quadrinhos' },
                      { id: 'LIST', label: 'Lista' },
                    ] as Array<{ id: MuralLayoutMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateLayoutConfig({ mode: opt.id })}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        layoutConfig.mode === opt.id
                          ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {layoutConfig.mode !== 'LIST' && (
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Por linha:</span>
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    {([2, 3, 4] as const).map((cols) => (
                      <button
                        key={cols}
                        type="button"
                        onClick={() => updateLayoutConfig({ columns: cols })}
                        className={`px-2 py-1 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                          layoutConfig.columns === cols
                            ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {cols}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {layoutConfig.mode === 'AUTO' && (
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Virar quadrinhos com:</span>
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    {[2, 3, 4, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => updateLayoutConfig({ autoThreshold: n })}
                        className={`px-2 py-1 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                          layoutConfig.autoThreshold === n
                            ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {n}+
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {isCompactGrid
                ? `Exibindo em quadrinhos (${layoutConfig.columns} por linha no computador)`
                : layoutConfig.mode === 'AUTO'
                ? `Em lista — muda para quadrinhos a partir de ${layoutConfig.autoThreshold} mensagens`
                : 'Exibindo em lista completa'}
            </span>
          </div>
        )}

        {/* Composer */}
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

            {/* Audience Selector: Todos vs Usuários Específicos */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Enviar para
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setRecipientScope('ALL')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      recipientScope === 'ALL'
                        ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Todos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientScope('USER')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      recipientScope === 'USER'
                        ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Usuário(s)</span>
                  </button>
                </div>
              </div>

              {recipientScope === 'USER' && (
                <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                    <span>Selecione quem vai receber esta mensagem direta:</span>
                    {selectedRecipientIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedRecipientIds([])}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        Limpar ({selectedRecipientIds.length})
                      </button>
                    )}
                  </div>
                  {selectableRecipients.length === 0 ? (
                    <div className="text-xs text-slate-400 py-1">
                      Nenhum outro usuário ativo encontrado. Cadastre usuários em Configurações.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {selectableRecipients.map((u) => {
                        const checked = selectedRecipientIds.includes(u.id);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => toggleRecipientId(u.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                              checked
                                ? 'bg-[#140F5E] text-white border-[#140F5E] dark:bg-[#F5D400] dark:text-[#140F5E] dark:border-[#F5D400] font-semibold'
                                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                            }`}
                          >
                            {checked ? <Check className="w-3 h-3" /> : <UserIcon className="w-3 h-3 opacity-60" />}
                            <span>{u.full_name}</span>
                            <span className={`text-[10px] ${checked ? 'opacity-80' : 'text-slate-400'}`}>
                              · {roleLabelShort(u.role)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Type switcher & due date */}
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
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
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
                    recipientScope === 'USER'
                      ? 'Assunto da mensagem direta...'
                      : kind === 'TAREFA'
                      ? 'Título da tarefa para a equipe...'
                      : kind === 'LEMBRETE'
                      ? 'Lembrete rápido...'
                      : 'Assunto da mensagem para todos...'
                  }
                  className="flex-1 min-w-0 px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#140F5E]/25 dark:focus:ring-[#F5D400]/30"
                />
              </div>

              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="Escreva os detalhes do recado ou instrução (opcional)..."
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
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#140F5E] hover:bg-[#1C1678] dark:bg-[#F5D400] dark:hover:bg-[#E5C500] text-white dark:text-[#140F5E] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitting
                    ? 'Enviando...'
                    : recipientScope === 'USER'
                    ? 'Enviar direta'
                    : 'Publicar p/ todos'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Filter Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'abertos', label: `Abertos (${openCount})` },
              { id: 'para_mim', label: `Para mim (${directToMeCount})` },
              { id: 'diretas', label: `Diretas (${directAllCount})` },
              { id: 'atencao', label: `Atenção (${attentionCount})` },
              { id: 'todos', label: `Todos (${posts.length})` },
              { id: 'concluidos', label: 'Concluídos' },
            ] as Array<{
              id: 'abertos' | 'para_mim' | 'diretas' | 'atencao' | 'todos' | 'concluidos';
              label: string;
            }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors tabular-nums ${
                filter === tab.id
                  ? 'bg-[#140F5E] text-white dark:bg-[#F5D400] dark:text-[#140F5E]'
                  : tab.id === 'para_mim' && directToMeCount > 0
                  ? 'text-[#140F5E] dark:text-[#F5D400] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Posts List / Compact Grid Tiles */}
        <div className="p-4 max-h-[520px] overflow-y-auto">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">Carregando mural...</div>
          ) : visiblePosts.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {filter === 'para_mim'
                  ? 'Nenhuma mensagem direta aberta para você.'
                  : filter === 'diretas'
                  ? 'Nenhuma mensagem direta aberta.'
                  : filter === 'abertos'
                  ? 'Nenhuma tarefa ou recado pendente no mural.'
                  : 'Nenhum registro neste filtro.'}
              </div>
              {!composerOpen && (
                <button
                  type="button"
                  onClick={() => {
                    if (filter === 'diretas' || filter === 'para_mim') setRecipientScope('USER');
                    setComposerOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#140F5E] dark:hover:border-[#F5D400]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Escrever nova mensagem</span>
                </button>
              )}
            </div>
          ) : (
            <div className={isCompactGrid ? `grid gap-2.5 ${gridColumnsClass}` : 'space-y-2.5'}>
              {visiblePosts.map((post) => {
                const canDelete = isPrivileged || post.author_id === user.id;
                const isDirect = post.recipient_scope === 'USER';
                const isSentToMe =
                  isDirect && Array.isArray(post.recipient_ids) && post.recipient_ids.includes(user.id);
                const isUrgent = !post.is_done && post.priority === 'URGENTE';
                const isAttention = !post.is_done && (post.needs_attention === 1 || post.priority === 'ATENCAO');
                const cardTone = post.is_done
                  ? 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200/80 dark:border-slate-800/80 opacity-75'
                  : isUrgent
                  ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800/80'
                  : isAttention
                  ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/80'
                  : isDirect
                  ? 'bg-indigo-50/50 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-900/70'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800';

                const kindLabel =
                  post.kind === 'LEMBRETE' ? 'Lembrete' : post.kind === 'MENSAGEM' ? 'Mensagem' : 'Tarefa';

                const recipientText = isDirect
                  ? post.recipient_names.length > 0
                    ? post.recipient_names.join(', ')
                    : 'Usuário específico'
                  : 'Todos';

                const isExpanded = expandedPostIds.includes(post.id);
                const hasLongBody = Boolean(post.content && (post.content.length > 105 || post.content.includes('\n')));

                if (isCompactGrid) {
                  return (
                    <article
                      key={post.id}
                      className={`rounded-xl border p-3 flex flex-col justify-between gap-2 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${cardTone}`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleDone(post)}
                              aria-label={post.is_done ? 'Reabrir item' : 'Marcar como concluído'}
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                post.is_done
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600 hover:border-[#140F5E] dark:hover:border-[#F5D400] bg-white dark:bg-slate-950'
                              }`}
                            >
                              {post.is_done ? <Check className="w-3 h-3" /> : null}
                            </button>
                            <div className="min-w-0 flex items-start gap-1">
                              <span className="text-sm leading-snug shrink-0">{post.emoji || '📌'}</span>
                              <h3
                                className={`text-xs font-semibold leading-snug break-words ${
                                  !isExpanded ? 'line-clamp-2' : ''
                                } ${
                                  post.is_done
                                    ? 'line-through text-slate-500 dark:text-slate-400'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {post.title || post.content}
                              </h3>
                            </div>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            {isDirect && post.author_id && post.author_id !== user.id && (
                              <button
                                type="button"
                                onClick={() => handleReplyDirect(post)}
                                className="p-1 rounded-md text-slate-400 hover:text-[#140F5E] dark:hover:text-[#F5D400] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title={`Responder para ${post.author_name}`}
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete &&
                              (confirmDeleteId === post.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(post)}
                                    className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-red-600 hover:bg-red-700 text-white"
                                  >
                                    Excluir
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 py-0.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                                  >
                                    Não
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(post.id)}
                                  className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                  title="Excluir do mural"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </div>

                        {post.title && post.content && (
                          <div className="pl-6 space-y-1">
                            <p
                              className={`text-xs leading-snug whitespace-pre-wrap break-words ${
                                !isExpanded ? 'line-clamp-3' : ''
                              } ${
                                post.is_done ? 'text-slate-400 dark:text-slate-500' : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {post.content}
                            </p>
                            {hasLongBody && (
                              <button
                                type="button"
                                onClick={() => toggleExpandPost(post.id)}
                                className="text-[11px] font-semibold text-[#140F5E] dark:text-[#F5D400] hover:underline"
                              >
                                {isExpanded ? 'Mostrar menos' : 'Ver tudo'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-black/5 dark:border-white/5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                          <span className="font-medium text-slate-700 dark:text-slate-300 truncate max-w-[110px]">
                            {post.author_name}
                          </span>
                          <span>→</span>
                          <span
                            className={`inline-flex items-center gap-0.5 truncate max-w-[120px] ${
                              isDirect
                                ? 'font-semibold text-indigo-700 dark:text-indigo-300'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {isDirect ? <Lock className="w-2.5 h-2.5 shrink-0" /> : <Users className="w-2.5 h-2.5 shrink-0" />}
                            <span className="truncate">
                              {isSentToMe && post.recipient_names.length === 1 ? 'Você' : recipientText}
                            </span>
                          </span>
                          {post.priority === 'URGENTE' && !post.is_done && (
                            <span className="font-bold text-rose-700 dark:text-rose-400">· Urgente</span>
                          )}
                          {(post.needs_attention === 1 || post.priority === 'ATENCAO') &&
                            post.priority !== 'URGENTE' &&
                            !post.is_done && (
                              <span className="font-semibold text-amber-700 dark:text-amber-400">· Atenção</span>
                            )}
                          {post.due_date && (
                            <span className="font-mono tabular-nums">· {formatDateBr(post.due_date)}</span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums shrink-0">{formatDateTime(post.created_at)}</span>
                      </div>
                    </article>
                  );
                }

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

                          <div className="flex items-center gap-1 shrink-0">
                            {isDirect && post.author_id && post.author_id !== user.id && (
                              <button
                                type="button"
                                onClick={() => handleReplyDirect(post)}
                                className="p-1 rounded-md text-slate-400 hover:text-[#140F5E] dark:hover:text-[#F5D400] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                title={`Responder para ${post.author_name}`}
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDelete &&
                              (confirmDeleteId === post.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(post)}
                                    className="px-2 py-0.5 text-[11px] font-semibold rounded bg-red-600 hover:bg-red-700 text-white"
                                  >
                                    Excluir
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 py-0.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                                  >
                                    Não
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(post.id)}
                                  className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                  title="Excluir do mural"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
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

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-medium text-slate-700 dark:text-slate-300">{post.author_name}</span>
                          <span>→</span>
                          <span
                            className={`inline-flex items-center gap-1 ${
                              isDirect
                                ? 'font-semibold text-indigo-700 dark:text-indigo-300'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {isDirect ? <Lock className="w-3 h-3 shrink-0" /> : <Users className="w-3 h-3 shrink-0" />}
                            <span>{isSentToMe && post.recipient_names.length === 1 ? 'Você (Direta)' : recipientText}</span>
                          </span>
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
                              <span className="font-mono tabular-nums">Prazo {formatDateBr(post.due_date)}</span>
                            </>
                          )}
                          <span>·</span>
                          <span className="font-mono tabular-nums">{formatDateTime(post.created_at)}</span>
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
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
