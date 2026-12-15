import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  GripVertical,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Truck,
  User as UserIcon,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getRelativeIsoSp, getTodayIsoSp } from '../lib/brTime';
import { copyOrShareRoutePrintPng, filterAmbevOnlyRoutes, isLabasqueRoute } from '../lib/routePrintPng';
import type { AuthUser, LogisticsDailyNote, LogisticsRoute } from '../types';

const ROUTE_STATUS_OPTIONS = [
  'AGENDADO',
  'EM ROTA',
  'EM ANDAMENTO',
  'CONCLUÍDO',
  'REAGENDADO',
  'PDV FECHADO',
  'Ñ AUTORIZ.',
  'CANCELADO',
] as const;

async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

interface RotaDoDiaWidgetProps {
  user: AuthUser;
  syncTrigger: number;
  onOpenRotas?: () => void;
}

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDateBr(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

function formatDateWithWeekday(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAYS_SHORT[dt.getDay()] || '';
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} (${wd})`;
}

function normalizeStatusKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function statusBadgeClass(status: string, isNok: number): string {
  const k = normalizeStatusKey(status);
  if (k.includes('CONCLU')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
  }
  if (isNok === 1 || k.includes('FECHADO') || k.includes('AUTORIZ') || k.includes('CANCEL') || k.includes('REAGEND')) {
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800';
  }
  if (k.includes('ROTA') || k.includes('ANDAMENTO')) {
    return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
  }
  return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
}

export const RotaDoDiaWidget: React.FC<RotaDoDiaWidgetProps> = ({ user, syncTrigger, onOpenRotas }) => {
  const isAdmin = user.role === 'ADMINISTRADOR';
  const canEditRoutes = isAdmin || user.permissions.includes('edit_rotas');

  const todayIso = getTodayIsoSp();
  const tomorrowIso = getRelativeIsoSp(1);

  const [routeDate, setRouteDate] = useState<string>(todayIso);
  const [stops, setStops] = useState<LogisticsRoute[]>([]);
  const [dailyNote, setDailyNote] = useState<LogisticsDailyNote>({
    route_date: todayIso,
    motorista: '',
    ajudante: '',
    veiculo: '',
    hora_saida: '',
    observacao_geral: '',
    updated_by: '',
    updated_at: '',
  });
  const [loading, setLoading] = useState(false);
  const [editingDispatch, setEditingDispatch] = useState(false);
  const [dispatchDraft, setDispatchDraft] = useState({
    motorista: '',
    ajudante: '',
    veiculo: '',
    hora_saida: '',
    observacao_geral: '',
  });
  const [savingDispatch, setSavingDispatch] = useState(false);
  const [editingStopId, setEditingStopId] = useState<number | null>(null);
  const [stopNoteDraft, setStopNoteDraft] = useState('');
  const [savingStopId, setSavingStopId] = useState<number | null>(null);
  const [dragStopId, setDragStopId] = useState<number | null>(null);
  const [dragOverStopId, setDragOverStopId] = useState<number | null>(null);
  const [copiedWpp, setCopiedWpp] = useState(false);
  const [exportingPrint, setExportingPrint] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const hasLoadedRef = React.useRef(false);
  const lastSyncRef = React.useRef(syncTrigger);

  const loadDayData = useCallback(async (targetDate: string, showSpinner = true) => {
    if (showSpinner || !hasLoadedRef.current) {
      setLoading(true);
    }
    setErrorMsg('');
    try {
      const [routesRes, noteRes] = await Promise.all([
        apiFetch<{ routes: LogisticsRoute[] }>(`/api/routes?date=${encodeURIComponent(targetDate)}`),
        apiFetch<{ note: LogisticsDailyNote }>(`/api/routes/daily-note?date=${encodeURIComponent(targetDate)}`),
      ]);
      hasLoadedRef.current = true;
      setStops(Array.isArray(routesRes.routes) ? routesRes.routes : []);
      const note = noteRes.note || {
        route_date: targetDate,
        motorista: '',
        ajudante: '',
        veiculo: '',
        hora_saida: '',
        observacao_geral: '',
        updated_by: '',
        updated_at: '',
      };
      setDailyNote(note);
      setDispatchDraft({
        motorista: note.motorista || '',
        ajudante: note.ajudante || '',
        veiculo: note.veiculo || '',
        hora_saida: note.hora_saida || '',
        observacao_geral: note.observacao_geral || '',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível carregar a Rota do Dia.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const isSyncOnly = syncTrigger !== lastSyncRef.current;
    lastSyncRef.current = syncTrigger;
    void loadDayData(routeDate, !isSyncOnly);
  }, [routeDate, syncTrigger, loadDayData]);

  const ambevStops = useMemo(() => filterAmbevOnlyRoutes(stops), [stops]);

  const stats = useMemo(() => {
    let instalacoes = 0;
    let recolhas = 0;
    let concluidas = 0;
    let ocorrencias = 0;
    let nokCount = 0;
    let labasqueCount = 0;
    for (const s of stops) {
      const mov = String(s.mov || '').trim().toUpperCase();
      if (mov.startsWith('P') || mov.includes('INST')) instalacoes += 1;
      else if (mov.startsWith('R') || mov.includes('REC') || mov.includes('RET')) recolhas += 1;
      if (Number(s.is_nok || 0) === 1) nokCount += 1;
      if (isLabasqueRoute(s)) labasqueCount += 1;
      const st = normalizeStatusKey(s.status);
      if (st.includes('CONCLU')) concluidas += 1;
      else if (s.is_nok === 1 || st.includes('FECHADO') || st.includes('CANCEL') || st.includes('REAGEND') || st.includes('AUTORIZ')) {
        ocorrencias += 1;
      }
    }
    const total = stops.length;
    const pct = total > 0 ? Math.round((concluidas / total) * 100) : 0;
    return { total, instalacoes, recolhas, concluidas, ocorrencias, nokCount, labasqueCount, pct };
  }, [stops]);

  const handleSaveDispatch = async () => {
    if (!canEditRoutes) return;
    setSavingDispatch(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; note: LogisticsDailyNote }>('/api/routes/daily-note', {
        method: 'PUT',
        body: JSON.stringify({
          route_date: routeDate,
          ...dispatchDraft,
        }),
      });
      if (res.note) setDailyNote(res.note);
      setEditingDispatch(false);
      setFeedback('Despacho e observação do dia salvos em Rotas.');
      window.setTimeout(() => setFeedback(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar observação do dia.');
    } finally {
      setSavingDispatch(false);
    }
  };

  const handleSaveStopNote = async (stop: LogisticsRoute) => {
    if (!canEditRoutes) return;
    setSavingStopId(stop.id);
    setErrorMsg('');
    try {
      await apiFetch(`/api/routes/${stop.id}`, {
        method: 'PUT',
        body: JSON.stringify({ obs_plus: stopNoteDraft.trim(), savePdv: false }),
      });
      setStops((prev) => prev.map((s) => (s.id === stop.id ? { ...s, obs_plus: stopNoteDraft.trim() } : s)));
      setEditingStopId(null);
      setFeedback('Observação da parada salva em Rotas.');
      window.setTimeout(() => setFeedback(''), 2500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar observação da parada.');
    } finally {
      setSavingStopId(null);
    }
  };

  const handleUpdateStopStatus = async (stop: LogisticsRoute, nextStatus: string) => {
    if (!canEditRoutes || !nextStatus) return;
    const prevStops = stops;
    const norm = normalizeStatusKey(nextStatus);
    const nextIsNok =
      norm.includes('CONCLU') || norm.includes('AGEND') || norm.includes('ROTA') || norm.includes('ANDAMENTO')
        ? 0
        : Number(stop.is_nok || 0);

    setSavingStopId(stop.id);
    setErrorMsg('');
    setStops((prev) =>
      prev.map((s) => (s.id === stop.id ? { ...s, status: nextStatus, is_nok: nextIsNok } : s))
    );
    try {
      await apiFetch(`/api/routes/${stop.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: nextStatus,
          is_nok: nextIsNok,
          savePdv: false,
        }),
      });
      setFeedback(`Parada atualizada para ${nextStatus}.`);
      window.setTimeout(() => setFeedback(''), 2500);
    } catch (err) {
      setStops(prevStops);
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar status da parada.');
    } finally {
      setSavingStopId(null);
    }
  };

  const handleCopyPdv = async (stop: LogisticsRoute, mode: 'full' | 'code') => {
    const cliente = (stop.cliente || '').trim();
    const cod = (stop.cod_pdv || '').trim();
    const text =
      mode === 'code'
        ? cod
        : [cliente, cod].filter(Boolean).join(' ') || 'Cliente não informado';
    if (!text) return;
    await copyTextToClipboard(text);
    const key = `${mode}-${stop.id}`;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 2000);
  };

  const persistStopOrder = async (nextStops: LogisticsRoute[]) => {
    setStops(nextStops);
    if (!canEditRoutes || nextStops.length < 2) return;
    try {
      await apiFetch('/api/routes/reorder', {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: nextStops.map((s) => s.id) }),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reordenar paradas.');
    }
  };

  const moveStopByDelta = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= stops.length) return;
    const copy = [...stops];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    void persistStopOrder(copy);
  };

  const handleStopDrop = (targetId: number) => {
    if (dragStopId == null || dragStopId === targetId) {
      setDragStopId(null);
      setDragOverStopId(null);
      return;
    }
    const fromIdx = stops.findIndex((s) => s.id === dragStopId);
    const toIdx = stops.findIndex((s) => s.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const copy = [...stops];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    setDragStopId(null);
    setDragOverStopId(null);
    void persistStopOrder(copy);
  };

  const handleCopyWhatsApp = async () => {
    if (stops.length === 0 || exportingPrint) return;
    if (ambevStops.length === 0) {
      setErrorMsg('Nenhum chamado AMBEV nesta data para gerar o print automático (itens LABASQUE não entram no print).');
      return;
    }
    setExportingPrint(true);
    setErrorMsg('');
    try {
      const nonCancelled = ambevStops.filter((s) => !normalizeStatusKey(s.status).includes('CANCEL'));
      const rowsForPrint = nonCancelled.length > 0 ? nonCancelled : ambevStops;
      const outcome = await copyOrShareRoutePrintPng(rowsForPrint, routeDate);
      setCopiedWpp(true);
      window.setTimeout(() => setCopiedWpp(false), 2500);
      const labasqueHint =
        stats.labasqueCount > 0 ? ` (${stats.labasqueCount} LABASQUE fora do print)` : '';
      if (outcome === 'copied') {
        setFeedback(`Print da planilha copiado! Cole no WhatsApp (Ctrl+V).${labasqueHint}`);
      } else if (outcome === 'shared') {
        setFeedback(`Imagem da planilha pronta para enviar no WhatsApp.${labasqueHint}`);
      } else {
        setFeedback(`Imagem PNG da planilha baixada (pronta para WhatsApp).${labasqueHint}`);
      }
      window.setTimeout(() => setFeedback(''), 3500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar print da planilha.');
    } finally {
      setExportingPrint(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-[#140F5E]/[0.04] to-transparent dark:from-[#F5D400]/[0.06] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#140F5E] text-[#F5D400] flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-white leading-tight">
                Rota do Dia
              </h2>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {formatDateWithWeekday(routeDate)}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sincronizada automaticamente com Rotas &amp; Logística
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRouteDate(todayIso)}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              routeDate === todayIso
                ? 'bg-[#140F5E] text-white border-[#140F5E]'
                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
            }`}
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => setRouteDate(tomorrowIso)}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              routeDate === tomorrowIso
                ? 'bg-[#140F5E] text-white border-[#140F5E]'
                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
            }`}
          >
            Amanhã
          </button>
          <label className="relative inline-flex items-center">
            <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <input
              type="date"
              value={routeDate}
              onChange={(e) => e.target.value && setRouteDate(e.target.value)}
              className="min-h-[38px] pl-8 pr-2.5 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            />
          </label>
          <button
            type="button"
            disabled={exportingPrint || ambevStops.length === 0}
            onClick={() => void handleCopyWhatsApp()}
            title={
              ambevStops.length === 0 && stops.length > 0
                ? 'Sem chamados AMBEV para print automático (itens LABASQUE não entram no print)'
                : 'Copia a imagem PNG da planilha AMBEV para colar direto no WhatsApp'
            }
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
          >
            {exportingPrint ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : copiedWpp ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            <span>
              {exportingPrint ? 'Gerando print...' : copiedWpp ? 'Print copiado!' : 'Copiar print p/ WhatsApp'}
            </span>
          </button>
          {onOpenRotas && (
            <button
              type="button"
              onClick={onOpenRotas}
              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <span>Abrir Rotas</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip + Progress */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Total</div>
            <div className="text-lg font-display font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.total}
            </div>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Instalações</div>
            <div className="text-lg font-display font-bold text-blue-700 dark:text-blue-400 tabular-nums">
              {stats.instalacoes}
            </div>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Recolhas</div>
            <div className="text-lg font-display font-bold text-amber-700 dark:text-amber-400 tabular-nums">
              {stats.recolhas}
            </div>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Concluídas</div>
            <div className="text-lg font-display font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {stats.concluidas}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 flex flex-col justify-center">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>Progresso</span>
              <span className="font-bold text-slate-800 dark:text-slate-100 tabular-nums">{stats.pct}%</span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        </div>

        {(stats.labasqueCount > 0 || stats.nokCount > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {stats.labasqueCount > 0 && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-bold">
                <span>LABASQUE NA ROTA: {stats.labasqueCount}</span>
              </div>
            )}
            {stats.nokCount > 0 && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-red-300 bg-red-50 dark:bg-red-950/50 dark:border-red-800 text-red-700 dark:text-red-300 font-bold">
                <span>MARCADOS COMO NOK: {stats.nokCount}</span>
              </div>
            )}
          </div>
        )}

        {/* Dispatch / Day Info + Day Note (shared with Rotas) */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
          {!editingDispatch ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                  <span className="inline-flex items-center gap-1.5">
                    <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                    <strong>Motorista:</strong> {dailyNote.motorista || 'Não informado'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    <strong>Ajudante:</strong> {dailyNote.ajudante || 'Não informado'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-slate-400" />
                    <strong>Veículo:</strong> <span className="font-mono">{dailyNote.veiculo || '-'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <strong>Saída:</strong> <span className="font-mono">{dailyNote.hora_saida || '-'}</span>
                  </span>
                </div>
                {canEditRoutes && (
                  <button
                    type="button"
                    onClick={() => setEditingDispatch(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Editar despacho / obs.
                  </button>
                )}
              </div>
              {dailyNote.observacao_geral && (
                <div className="text-xs text-slate-700 dark:text-slate-300 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800 rounded-lg px-3 py-2 whitespace-pre-wrap">
                  <strong>Obs. do dia:</strong> {dailyNote.observacao_geral}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  value={dispatchDraft.motorista}
                  onChange={(e) => setDispatchDraft((p) => ({ ...p, motorista: e.target.value }))}
                  placeholder="Motorista"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  value={dispatchDraft.ajudante}
                  onChange={(e) => setDispatchDraft((p) => ({ ...p, ajudante: e.target.value }))}
                  placeholder="Ajudante"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  value={dispatchDraft.veiculo}
                  onChange={(e) => setDispatchDraft((p) => ({ ...p, veiculo: e.target.value }))}
                  placeholder="Veículo / Placa"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  value={dispatchDraft.hora_saida}
                  onChange={(e) => setDispatchDraft((p) => ({ ...p, hora_saida: e.target.value }))}
                  placeholder="Hora de saída (ex: 07:30)"
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <textarea
                rows={2}
                value={dispatchDraft.observacao_geral}
                onChange={(e) => setDispatchDraft((p) => ({ ...p, observacao_geral: e.target.value }))}
                placeholder="Observação do dia (salva automaticamente em Rotas)..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDispatch(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={savingDispatch}
                  onClick={() => void handleSaveDispatch()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#140F5E] text-white font-semibold disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingDispatch ? 'Salvando...' : 'Salvar em Rotas'}
                </button>
              </div>
            </div>
          )}
        </div>

        {feedback && (
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4" />
            <span>{feedback}</span>
          </div>
        )}
        {errorMsg && (
          <div className="text-xs font-medium text-red-600 dark:text-red-400">{errorMsg}</div>
        )}
      </div>

      {/* Stops List (Draggable + Inline Stop Note) */}
      <div className="p-4 sm:p-5">
        {loading && stops.length === 0 ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <RefreshCw className="w-4 h-4 animate-spin" />
            Carregando paradas de {formatDateBr(routeDate)}...
          </div>
        ) : stops.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 space-y-2">
            <div>Nenhuma parada programada para {formatDateBr(routeDate)}.</div>
            {routeDate === todayIso && (
              <button
                type="button"
                onClick={() => setRouteDate(tomorrowIso)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
              >
                Ver rota de amanhã ({formatDateBr(tomorrowIso)})
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {stops.map((stop, idx) => {
              const isEditingNote = editingStopId === stop.id;
              const isOver = dragOverStopId === stop.id && dragStopId !== stop.id;
              const isNok = Number(stop.is_nok || 0) === 1;
              const isLabasque = isLabasqueRoute(stop);
              return (
                <div
                  key={stop.id}
                  draggable={canEditRoutes}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    setDragStopId(stop.id);
                  }}
                  onDragOver={(e) => {
                    if (!canEditRoutes) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOverStopId(stop.id);
                  }}
                  onDragLeave={() => setDragOverStopId(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleStopDrop(stop.id);
                  }}
                  onDragEnd={(e) => {
                    e.stopPropagation();
                    setDragStopId(null);
                    setDragOverStopId(null);
                  }}
                  className={`rounded-xl border p-3 transition-all ${
                    isOver
                      ? 'border-[#140F5E] bg-blue-50/60 dark:bg-blue-950/30 ring-1 ring-[#140F5E]'
                      : isNok
                      ? 'border-red-300 dark:border-red-800 bg-red-50/80 dark:bg-red-950/35'
                      : isLabasque
                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/25'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {canEditRoutes && (
                      <div className="flex flex-col items-center gap-0.5 pt-0.5 shrink-0">
                        <GripVertical className="w-4 h-4 text-slate-400 cursor-grab" />
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveStopByDelta(idx, -1);
                            }}
                            title="Subir parada"
                            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3 h-3 text-slate-500" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === stops.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveStopByDelta(idx, 1);
                            }}
                            title="Descer parada"
                            className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3 h-3 text-slate-500" />
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-bold text-slate-400 tabular-nums">{idx + 1}.</span>
                          {stop.mov && (
                            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                              {stop.mov}
                            </span>
                          )}
                          {isLabasque && (
                            <span className="px-1.5 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-950 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700 text-[10px] font-extrabold uppercase tracking-wide">
                              LABASQUE
                            </span>
                          )}
                          {isNok && (
                            <span className="px-1.5 py-0.5 rounded border border-red-600 bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                              NOK
                            </span>
                          )}
                          <span className="font-semibold text-sm text-slate-900 dark:text-white break-words">
                            {stop.cliente || 'Cliente não informado'}
                          </span>
                          {stop.cod_pdv && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCopyPdv(stop, 'code');
                              }}
                              onMouseDown={(e) => e.stopPropagation()}
                              title="Clique para copiar o código do PDV"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-mono bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
                            >
                              <span>PDV {stop.cod_pdv}</span>
                              {copiedKey === `code-${stop.id}` ? (
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3 opacity-60" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleCopyPdv(stop, 'full');
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            title="Copiar nome do cliente e código do PDV"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium border transition-colors ${
                              copiedKey === `full-${stop.id}`
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-700 dark:text-emerald-300'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#140F5E] dark:hover:border-[#F5D400] hover:text-[#140F5E] dark:hover:text-[#F5D400]'
                            }`}
                          >
                            {copiedKey === `full-${stop.id}` ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copiar PDV</span>
                              </>
                            )}
                          </button>
                        </div>

                        {canEditRoutes ? (
                          <div
                            className="flex flex-wrap items-center gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={savingStopId === stop.id}
                              onClick={() => void handleUpdateStopStatus(stop, 'CONCLUÍDO')}
                              title="Marcar como Concluído"
                              className={`min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                                normalizeStatusKey(stop.status).includes('CONCLU')
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white dark:bg-slate-900 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Concluído</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingStopId === stop.id}
                              onClick={() => void handleUpdateStopStatus(stop, 'CANCELADO')}
                              title="Marcar como Cancelado"
                              className={`min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                                normalizeStatusKey(stop.status).includes('CANCEL')
                                  ? 'bg-red-600 text-white border-red-600'
                                  : 'bg-white dark:bg-slate-900 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40'
                              }`}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Cancelado</span>
                            </button>
                            <select
                              aria-label={`Status da parada ${stop.cliente || stop.cod_pdv || idx + 1}`}
                              value={stop.status || 'AGENDADO'}
                              disabled={savingStopId === stop.id}
                              onChange={(e) => void handleUpdateStopStatus(stop, e.target.value)}
                              className={`min-h-[30px] px-2 py-1 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${statusBadgeClass(
                                stop.status,
                                Number(stop.is_nok || 0)
                              )}`}
                            >
                              {!ROUTE_STATUS_OPTIONS.includes(
                                (stop.status || 'AGENDADO') as (typeof ROUTE_STATUS_OPTIONS)[number]
                              ) && (
                                <option value={stop.status || 'AGENDADO'}>{stop.status || 'AGENDADO'}</option>
                              )}
                              {ROUTE_STATUS_OPTIONS.map((opt) => (
                                <option key={opt} value={opt} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-md text-xs font-semibold border ${statusBadgeClass(
                              stop.status,
                              Number(stop.is_nok || 0)
                            )}`}
                          >
                            {stop.status || 'AGENDADO'}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                        {stop.cidade_bairro && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                            {stop.cidade_bairro}
                          </span>
                        )}
                        {(stop.descricao || stop.prod || stop.rg) && (
                          <span>
                            <strong>Equip.:</strong> {[stop.descricao || stop.prod, stop.rg ? `RG ${stop.rg}` : ''].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        {stop.num_chamado && (
                          <span className="font-mono text-slate-500">#{stop.num_chamado}</span>
                        )}
                      </div>

                      {!isEditingNote ? (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {stop.obs_plus ? (
                              <span className="text-slate-700 dark:text-slate-200">
                                <strong>Obs.:</strong> {stop.obs_plus}
                              </span>
                            ) : (
                              <span>Sem observação nesta parada</span>
                            )}
                          </div>
                          {canEditRoutes && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStopId(stop.id);
                                setStopNoteDraft(stop.obs_plus || '');
                              }}
                              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                            >
                              {stop.obs_plus ? 'Editar obs.' : '+ Obs.'}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={stopNoteDraft}
                            onChange={(e) => setStopNoteDraft(e.target.value)}
                            placeholder="Observação desta parada (salva em Rotas)..."
                            className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                          <button
                            type="button"
                            disabled={savingStopId === stop.id}
                            onClick={() => void handleSaveStopNote(stop)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#140F5E] text-white"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Salvar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStopId(null)}
                            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
