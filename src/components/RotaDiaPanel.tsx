import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarClock,
  Camera,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CopyPlus,
  Edit3,
  GripVertical,
  Loader2,
  MapPin,
  MessageSquareText,
  Plus,
  Save,
  Truck,
  User,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { isLabasqueRoute } from '../lib/routePrintPng';
import type { LogisticsDailyNote, LogisticsRoute } from '../types';

type RowColorMode = 'status' | 'pdv';

interface RotaDiaPanelProps {
  routes: LogisticsRoute[];
  canWrite: boolean;
  rowColorMode: RowColorMode;
  setRowColorMode: (mode: RowColorMode) => void;
  routeStatusOptions: readonly string[];
  reordering: boolean;
  onBulkUpdate: (
    ids: number[],
    payload: { previsao?: string; status?: string; contrato?: 'AMBEV' | 'LABASQUE'; is_nok?: number }
  ) => Promise<boolean>;
  onMoveRowStep: (visibleList: LogisticsRoute[], index: number, direction: -1 | 1) => void;
  onRowDrop: (visibleList: LogisticsRoute[], targetId: number) => void;
  draggingId: number | null;
  dragOverId: number | null;
  setDraggingId: (id: number | null) => void;
  setDragOverId: (id: number | null) => void;
  onQuickStatusChange: (item: LogisticsRoute, nextStatus: string) => Promise<void>;
  onToggleNok: (item: LogisticsRoute, checked: boolean) => Promise<void>;
  onUpdateObsPlus: (item: LogisticsRoute, nextObs: string) => Promise<void>;
  onOpenEditModal: (item: LogisticsRoute) => void;
  onDuplicateRoute?: (item: LogisticsRoute) => void;
  onOpenNewModalForDate: (dateIso: string) => void;
  onOpenPrintForDate: (dateIso: string) => void;
  onDayDateChange?: (dateIso: string) => void;
  onShowBanner: (type: 'success' | 'error' | 'info', text: string) => void;
  syncTrigger: number;
}

const WEEKDAY_NAMES = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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

function formatDateBr(iso: string): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatWeekdayBr(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return WEEKDAY_NAMES[d.getDay()] || '';
}

function normalizeStatusKey(status: string): string {
  const s = (status || '').trim().toUpperCase();
  if (s === 'CONCLUIDO' || s === 'CONCLUÍDO' || s === 'FINALIZADO') return 'CONCLUÍDO';
  if (s === 'CANCELADO' || s === 'CANCELADA') return 'CANCELADO';
  if (s.includes('AUTORIZ') || s === 'N AUTORIZ.' || s === 'Ñ AUTORIZ.' || s === 'NAO AUTORIZADO') return 'Ñ AUTORIZ.';
  if (s.includes('FECHADO')) return 'PDV FECHADO';
  if (s.includes('REAGEND')) return 'REAGENDADO';
  if (s.includes('ANDAMENTO')) return 'EM ANDAMENTO';
  if (s.includes('ROTA')) return 'EM ROTA';
  if (s.includes('AGEND')) return 'AGENDADO';
  return s || 'AGENDADO';
}

function normalizeMov(raw: string): '' | 'P' | 'R' {
  const v = (raw || '').trim().toUpperCase();
  if (v.startsWith('R')) return 'R';
  if (v.startsWith('P')) return 'P';
  return '';
}

function normalizeCdd(canal: string, solicitante: string): { canal: string; cdd: string } {
  const c = (canal || '').trim().toUpperCase();
  const s = (solicitante || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();

  let outCanal = c === 'ON' ? 'ON' : c === 'OFF' ? 'OFF' : '';
  let outCdd = s.includes('BRASILIA') || s.includes('BSB') ? 'CDD BRASILIA' : s.includes('GAMA') ? 'CDD GAMA' : '';
  if (outCanal && !outCdd) outCdd = outCanal === 'ON' ? 'CDD BRASILIA' : 'CDD GAMA';
  if (outCdd && !outCanal) outCanal = outCdd === 'CDD BRASILIA' ? 'ON' : 'OFF';
  return { canal: outCanal, cdd: outCdd };
}

function computeRowBandFlags(rows: LogisticsRoute[]): boolean[] {
  const flags: boolean[] = [];
  const pdvBandMap = new Map<string, boolean>();
  let currentBlue = false;
  let prevPdv = '';

  for (let i = 0; i < rows.length; i++) {
    const pdv = (rows[i].cod_pdv || '').trim().toUpperCase();
    if (i === 0) {
      currentBlue = false;
    } else if (pdv && pdv === prevPdv) {
      // keep same color
    } else if (pdv && pdvBandMap.has(pdv)) {
      currentBlue = pdvBandMap.get(pdv)!;
    } else {
      currentBlue = !currentBlue;
    }
    if (pdv && !pdvBandMap.has(pdv)) pdvBandMap.set(pdv, currentBlue);
    flags.push(currentBlue);
    prevPdv = pdv;
  }
  return flags;
}

function statusBadgeStyle(status: string): string {
  const norm = normalizeStatusKey(status);
  switch (norm) {
    case 'CONCLUÍDO':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700';
    case 'EM ROTA':
      return 'bg-sky-50 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-700';
    case 'EM ANDAMENTO':
      return 'bg-blue-50 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-700';
    case 'AGENDADO':
      return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600';
    case 'REAGENDADO':
      return 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700';
    case 'PDV FECHADO':
      return 'bg-orange-50 text-orange-900 border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-700';
    case 'Ñ AUTORIZ.':
      return 'bg-purple-50 text-purple-900 border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700';
    case 'CANCELADO':
      return 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-700';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function getRowSurfaceClass(status: string, isNok: boolean, isBlue: boolean, colorMode: RowColorMode): string {
  if (isNok) {
    return 'bg-red-200/95 dark:bg-red-950/80 text-red-950 dark:text-red-100';
  }
  if (colorMode === 'pdv') {
    return isBlue ? 'bg-[#DBEAFE] dark:bg-sky-950/45' : 'bg-white dark:bg-slate-900';
  }
  const norm = normalizeStatusKey(status);
  switch (norm) {
    case 'CONCLUÍDO':
      return 'bg-emerald-100/75 dark:bg-emerald-950/40';
    case 'CANCELADO':
      return 'bg-rose-100/80 dark:bg-rose-950/45';
    case 'Ñ AUTORIZ.':
      return 'bg-purple-100/75 dark:bg-purple-950/40';
    case 'PDV FECHADO':
      return 'bg-orange-100/75 dark:bg-orange-950/40';
    case 'REAGENDADO':
      return 'bg-amber-100/75 dark:bg-amber-950/40';
    case 'EM ROTA':
      return 'bg-sky-100/80 dark:bg-sky-950/45';
    case 'EM ANDAMENTO':
      return 'bg-blue-100/70 dark:bg-blue-950/40';
    case 'AGENDADO':
    default:
      return 'bg-white dark:bg-slate-900';
  }
}

const EMPTY_DAILY_NOTE = (dateIso: string): LogisticsDailyNote => ({
  route_date: dateIso,
  motorista: '',
  ajudante: '',
  veiculo: '',
  hora_saida: '',
  observacao_geral: '',
  updated_by: '',
  updated_at: '',
});

export const RotaDiaPanel: React.FC<RotaDiaPanelProps> = ({
  routes,
  canWrite,
  rowColorMode,
  setRowColorMode,
  routeStatusOptions,
  reordering,
  onBulkUpdate,
  onMoveRowStep,
  onRowDrop,
  draggingId,
  dragOverId,
  setDraggingId,
  setDragOverId,
  onQuickStatusChange,
  onToggleNok,
  onUpdateObsPlus,
  onOpenEditModal,
  onDuplicateRoute,
  onOpenNewModalForDate,
  onOpenPrintForDate,
  onDayDateChange,
  onShowBanner,
  syncTrigger,
}) => {
  const [dayDate, setDayDate] = useState<string>(() => todayIso());
  const [cddFilter, setCddFilter] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDate, setBulkDate] = useState<string>(() => addDaysIso(todayIso(), 1));
  const [bulkStatus, setBulkStatus] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Daily dispatch note state
  const [note, setNote] = useState<LogisticsDailyNote>(() => EMPTY_DAILY_NOTE(todayIso()));
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteDirty, setNoteDirty] = useState(false);
  const [copiedRowId, setCopiedRowId] = useState<number | null>(null);
  const loadedNoteDateRef = useRef<string>('');
  const noteDirtyRef = useRef<boolean>(false);

  useEffect(() => {
    noteDirtyRef.current = noteDirty;
  }, [noteDirty]);

  useEffect(() => {
    onDayDateChange?.(dayDate);
  }, [dayDate, onDayDateChange]);

  const handleCopyClientPdv = async (item: LogisticsRoute) => {
    const text = [(item.cliente || '').trim(), (item.cod_pdv || '').trim()].filter(Boolean).join(' ');
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedRowId(item.id);
      window.setTimeout(() => {
        setCopiedRowId((prev) => (prev === item.id ? null : prev));
      }, 1500);
    } catch {
      onShowBanner('error', 'Não foi possível copiar para a área de transferência.');
    }
  };

  // Inline obs_plus drafts per stop
  const [obsEdits, setObsEdits] = useState<Record<number, string>>({});

  // Load daily dispatch note whenever date changes or sync fires (silent on background WS refresh)
  const loadDailyNote = useCallback(async (targetDate: string, silent = false) => {
    const isSameDate = loadedNoteDateRef.current === targetDate;
    if (silent && isSameDate && noteDirtyRef.current) {
      return;
    }
    if (!silent || !isSameDate) {
      setNoteLoading(true);
    }
    try {
      const res = await apiFetch<{ note: LogisticsDailyNote }>(
        `/api/routes/daily-note?date=${encodeURIComponent(targetDate)}`
      );
      if (silent && loadedNoteDateRef.current === targetDate && noteDirtyRef.current) {
        return;
      }
      loadedNoteDateRef.current = targetDate;
      setNote(res.note || EMPTY_DAILY_NOTE(targetDate));
      setNoteDirty(false);
    } catch {
      if (!silent || !isSameDate) {
        setNote(EMPTY_DAILY_NOTE(targetDate));
        setNoteDirty(false);
      }
    } finally {
      setNoteLoading(false);
    }
  }, []);

  useEffect(() => {
    const isSameDate = loadedNoteDateRef.current === dayDate;
    void loadDailyNote(dayDate, isSameDate);
    if (!isSameDate) {
      setSelectedIds(new Set());
      setBulkDate(addDaysIso(dayDate, 1));
    }
  }, [dayDate, loadDailyNote, syncTrigger]);

  // Stops for the selected day (preserves exact manual route order!)
  const dayRoutes = useMemo(() => {
    return routes.filter((r) => {
      if (r.previsao !== dayDate) return false;
      if (cddFilter) {
        const norm = normalizeCdd(r.canal, r.solicitante);
        if (norm.cdd !== cddFilter) return false;
      }
      return true;
    });
  }, [routes, dayDate, cddFilter]);

  const bandFlags = useMemo(() => computeRowBandFlags(dayRoutes), [dayRoutes]);

  // Daily summary metrics
  const stats = useMemo(() => {
    const total = dayRoutes.length;
    let concluded = 0;
    let open = 0;
    let incidents = 0;
    let nok = 0;
    let pCount = 0;
    let rCount = 0;
    let onCount = 0;
    let offCount = 0;
    const uniquePdvs = new Set<string>();

    for (const r of dayRoutes) {
      const st = normalizeStatusKey(r.status);
      if (st === 'CONCLUÍDO') concluded++;
      else if (st === 'AGENDADO' || st === 'EM ROTA' || st === 'EM ANDAMENTO') open++;
      else incidents++;

      if (r.is_nok) nok++;
      const mv = normalizeMov(r.mov);
      if (mv === 'P') pCount++;
      else if (mv === 'R') rCount++;

      const norm = normalizeCdd(r.canal, r.solicitante);
      if (norm.cdd === 'CDD BRASILIA') onCount++;
      else if (norm.cdd === 'CDD GAMA') offCount++;

      if (r.cod_pdv?.trim()) uniquePdvs.add(r.cod_pdv.trim().toUpperCase());
    }

    const pct = total > 0 ? Math.round((concluded / total) * 100) : 0;
    return { total, concluded, open, incidents, nok, pCount, rCount, onCount, offCount, uniquePdvs: uniquePdvs.size, pct };
  }, [dayRoutes]);

  const handleSaveDailyNote = async () => {
    if (!canWrite || noteSaving) return;
    setNoteSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; note?: LogisticsDailyNote }>('/api/routes/daily-note', {
        method: 'PUT',
        body: JSON.stringify({
          route_date: dayDate,
          motorista: note.motorista,
          ajudante: note.ajudante,
          veiculo: note.veiculo,
          hora_saida: note.hora_saida,
          observacao_geral: note.observacao_geral,
        }),
      });
      if (res.note) setNote(res.note);
      setNoteDirty(false);
      onShowBanner('success', `Observações e despacho do dia ${formatDateBr(dayDate)} salvos.`);
    } catch (err) {
      onShowBanner('error', err instanceof Error ? err.message : 'Erro ao salvar observações do dia.');
    } finally {
      setNoteSaving(false);
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (dayRoutes.length > 0 && selectedIds.size === dayRoutes.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(dayRoutes.map((r) => r.id)));
    }
  };

  const selectPendingOnly = () => {
    const pendingIds = dayRoutes
      .filter((r) => {
        const st = normalizeStatusKey(r.status);
        return st !== 'CONCLUÍDO' && st !== 'CANCELADO';
      })
      .map((r) => r.id);
    if (pendingIds.length === 0) {
      onShowBanner('info', 'Não há paradas pendentes neste dia para selecionar.');
      return;
    }
    setSelectedIds(new Set(pendingIds));
  };

  const applyBulkDate = async (targetDateIso?: string) => {
    const dt = (targetDateIso || bulkDate).trim();
    if (!dt) {
      onShowBanner('error', 'Escolha a nova data antes de aplicar em massa.');
      return;
    }
    setBulkBusy(true);
    const ok = await onBulkUpdate(Array.from(selectedIds), { previsao: dt });
    setBulkBusy(false);
    if (ok) {
      setSelectedIds(new Set());
    }
  };

  const applyBulkStatus = async () => {
    if (!bulkStatus) {
      onShowBanner('error', 'Selecione o status para aplicar em massa.');
      return;
    }
    setBulkBusy(true);
    const ok = await onBulkUpdate(Array.from(selectedIds), { status: bulkStatus });
    setBulkBusy(false);
    if (ok) {
      setSelectedIds(new Set());
      setBulkStatus('');
    }
  };

  const applyBulkNok = async (nokFlag: 0 | 1) => {
    setBulkBusy(true);
    const ok = await onBulkUpdate(Array.from(selectedIds), { is_nok: nokFlag });
    setBulkBusy(false);
    if (ok) {
      setSelectedIds(new Set());
    }
  };

  const handleCopyDailyWhatsappSummary = async () => {
    const lines: string[] = [
      `*ROTA DO DIA — ${formatDateBr(dayDate)} (${formatWeekdayBr(dayDate)})*`,
      '',
    ];
    if (note.motorista || note.veiculo || note.hora_saida) {
      if (note.motorista) lines.push(`• Motorista: ${note.motorista}${note.ajudante ? ` | Ajudante: ${note.ajudante}` : ''}`);
      if (note.veiculo) lines.push(`• Veículo/Placa: ${note.veiculo}`);
      if (note.hora_saida) lines.push(`• Saída: ${note.hora_saida}`);
      lines.push('');
    }
    lines.push(
      `• Total de Paradas: ${stats.total} (${stats.uniquePdvs} PDVs únicos)`,
      `• Movimentação: ${stats.pCount} Inst. (P) | ${stats.rCount} Rec. (R)`,
      `• CDDs: ${stats.onCount} CDD BRASILIA (ON) | ${stats.offCount} CDD GAMA (OFF)`,
      `• Progresso: ${stats.concluded}/${stats.total} concluídos (${stats.pct}%)`
    );
    if (stats.nok > 0) {
      lines.push(`• Atenção NOK: ${stats.nok} chamado(s) marcado(s) em vermelho`);
    }
    if (note.observacao_geral.trim()) {
      lines.push('', '*Observação Geral:*', note.observacao_geral.trim());
    }
    if (dayRoutes.length > 0) {
      lines.push('', '*Sequência da Rota:*');
      dayRoutes.forEach((r, idx) => {
        const mv = normalizeMov(r.mov) || '-';
        const labTag = isLabasqueRoute(r) ? ' [LABASQUE]' : '';
        const nokTag = r.is_nok ? ' [NOK]' : '';
        lines.push(
          `${idx + 1}. [${mv}]${labTag} ${r.cliente || 'S/N'} (PDV ${r.cod_pdv || '-'}) — ${r.cidade_bairro || '-'} · ${r.descricao || r.prod || '-'} · ${normalizeStatusKey(r.status)}${nokTag}`
        );
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onShowBanner('success', 'Resumo completo da Rota do Dia copiado para colar no WhatsApp!');
    } catch {
      onShowBanner('error', 'Não foi possível copiar o resumo automaticamente neste navegador.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Day Navigator & Action Strip */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-0.5">
            <button
              type="button"
              onClick={() => setDayDate((d) => addDaysIso(d, -1))}
              className="p-1.5 rounded-md hover:bg-white dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300"
              title="Dia anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 px-2">
              <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <input
                type="date"
                value={dayDate}
                onChange={(e) => {
                  if (e.target.value) setDayDate(e.target.value);
                }}
                className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setDayDate((d) => addDaysIso(d, 1))}
              className="p-1.5 rounded-md hover:bg-white dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300"
              title="Próximo dia"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDayDate(todayIso())}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => setDayDate(addDaysIso(todayIso(), 1))}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Amanhã
          </button>

          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 pl-1">
            {formatWeekdayBr(dayDate)}
          </span>

          <select
            value={cddFilter}
            onChange={(e) => setCddFilter(e.target.value)}
            className="ml-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">Todos os CDDs</option>
            <option value="CDD BRASILIA">ON — CDD BRASILIA</option>
            <option value="CDD GAMA">OFF — CDD GAMA</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => onOpenNewModalForDate(dayDate)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar Parada no Dia
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopyDailyWhatsappSummary()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5 text-emerald-600" />
            Copiar Resumo WhatsApp
          </button>
          <button
            type="button"
            onClick={() => onOpenPrintForDate(dayDate)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            Print Ambev do Dia
          </button>
        </div>
      </div>

      {/* 4 Daily KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Paradas na Rota do Dia</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
              {stats.total}
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              ({stats.uniquePdvs} PDVs)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {stats.pCount} Instalações (P) · {stats.rCount} Recolhas (R)
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Progresso do Dia</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {stats.concluded}
              <span className="text-sm font-normal text-slate-400">/{stats.total}</span>
            </span>
            <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {stats.pct}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all duration-300"
              style={{ width: `${stats.pct}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Distribuição CDD</div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {stats.open}
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 ml-1.5">em aberto</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            BSB (ON): {stats.onCount} · GAMA (OFF): {stats.offCount}
          </div>
        </div>

        <div
          className={`rounded-xl border p-4 ${
            stats.nok > 0
              ? 'bg-red-50/90 dark:bg-red-950/35 border-red-200 dark:border-red-900'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
            {stats.nok > 0 && <AlertTriangle className="w-3.5 h-3.5 text-red-600" />}
            Ocorrências / NOK do Dia
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {stats.incidents}
            </span>
            <span
              className={`text-xs font-bold tabular-nums ${
                stats.nok > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-400'
              }`}
            >
              · {stats.nok} NOK
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Cancelados, reagend., fechados ou NOK
          </div>
        </div>
      </div>

      {/* Dispatch Board & General Observation of the Day */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              Despacho & Observação Geral do Dia ({formatDateBr(dayDate)})
            </h3>
            {noteLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {note.updated_by && !noteDirty && (
              <span>
                Salvo por <strong className="text-slate-700 dark:text-slate-200">{note.updated_by}</strong>
              </span>
            )}
            {noteDirty && (
              <span className="font-semibold text-amber-700 dark:text-amber-400">Alterações não salvas</span>
            )}
            {canWrite && (
              <button
                type="button"
                disabled={noteSaving}
                onClick={() => void handleSaveDailyNote()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  noteDirty
                    ? 'bg-blue-700 hover:bg-blue-800 text-white'
                    : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200'
                }`}
              >
                {noteSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Salvar Observações do Dia
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              <User className="w-3 h-3 text-slate-400" />
              Motorista
            </label>
            <input
              type="text"
              disabled={!canWrite}
              value={note.motorista}
              onChange={(e) => {
                setNote({ ...note, motorista: e.target.value });
                setNoteDirty(true);
              }}
              placeholder="Nome do motorista"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              <Users className="w-3 h-3 text-slate-400" />
              Ajudante / Equipe
            </label>
            <input
              type="text"
              disabled={!canWrite}
              value={note.ajudante}
              onChange={(e) => {
                setNote({ ...note, ajudante: e.target.value });
                setNoteDirty(true);
              }}
              placeholder="Nome do ajudante"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              <Truck className="w-3 h-3 text-slate-400" />
              Veículo / Placa
            </label>
            <input
              type="text"
              disabled={!canWrite}
              value={note.veiculo}
              onChange={(e) => {
                setNote({ ...note, veiculo: e.target.value });
                setNoteDirty(true);
              }}
              placeholder="Ex: Caminhão 3/4 · ABC-1D23"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              <Clock className="w-3 h-3 text-slate-400" />
              Horário de Saída
            </label>
            <input
              type="time"
              disabled={!canWrite}
              value={note.hora_saida}
              onChange={(e) => {
                setNote({ ...note, hora_saida: e.target.value });
                setNoteDirty(true);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Observação Geral da Rota do Dia
          </label>
          <textarea
            rows={3}
            disabled={!canWrite}
            value={note.observacao_geral}
            onChange={(e) => {
              setNote({ ...note, observacao_geral: e.target.value });
              setNoteDirty(true);
            }}
            placeholder="Registre observações gerais do dia: prioridades, PDVs com horário restrito, avisos da Ambev, motivos de reagendamento, ocorrências em trânsito..."
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/70 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
          />
        </div>
      </div>

      {/* Bulk Action Bar (when rows are selected) */}
      {canWrite && selectedIds.size > 0 && (
        <div className="bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-900 dark:text-blue-200">
            <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>{selectedIds.size} parada(s) selecionada(s)</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline ml-1"
            >
              Limpar seleção
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bulk Date Change */}
            <div className="inline-flex flex-wrap items-center gap-1.5 bg-white dark:bg-slate-900 p-1 rounded-lg border border-blue-200 dark:border-blue-800">
              <CalendarClock className="w-3.5 h-3.5 text-blue-600 ml-1" />
              <input
                type="date"
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
                className="px-1.5 py-1 text-xs font-mono bg-transparent focus:outline-none"
              />
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void applyBulkDate(addDaysIso(dayDate, 1))}
                className="px-2 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                title="Jogar selecionados para o dia seguinte"
              >
                +1 Dia
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void applyBulkDate()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
              >
                {bulkBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                Mudar Data em Massa
              </button>
            </div>

            {/* Bulk Status Change */}
            <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value)}
                className="px-1.5 py-1 text-xs bg-transparent focus:outline-none"
              >
                <option value="">Alterar Status...</option>
                {routeStatusOptions.map((st) => (
                  <option key={st} value={st} className="bg-white dark:bg-slate-900">
                    {st}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={bulkBusy || !bulkStatus}
                onClick={() => void applyBulkStatus()}
                className="px-2 py-1 rounded text-xs font-semibold bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-40"
              >
                Aplicar
              </button>
            </div>

            {/* Bulk NOK */}
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkNok(1)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-800 dark:text-red-200 bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 hover:bg-red-200"
            >
              Marcar NOK
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkNok(0)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100"
            >
              Tirar NOK
            </button>
          </div>
        </div>
      )}

      {/* Stops Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && dayRoutes.length > 0 && (
            <>
              <button
                type="button"
                onClick={toggleSelectAll}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {selectedIds.size === dayRoutes.length ? 'Desmarcar todas' : 'Selecionar todas do dia'}
              </button>
              <button
                type="button"
                onClick={selectPendingOnly}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100"
                title="Seleciona todas as paradas não concluídas para remarcar a data de uma vez"
              >
                Selecionar Pendentes (p/ remarcar)
              </button>
            </>
          )}

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100/80 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setRowColorMode('status')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                rowColorMode === 'status'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Cor por Status
            </button>
            <button
              type="button"
              onClick={() => setRowColorMode('pdv')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                rowColorMode === 'pdv'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Azul por PDV
            </button>
          </div>
        </div>

        {reordering && (
          <div className="text-[11px] text-blue-600 font-medium flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" />
            Salvando ordem...
          </div>
        )}
      </div>

      {/* Day Route Sequence Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-blue-950 text-white text-[10px] uppercase tracking-wider">
                <th className="py-2.5 px-1.5 text-center w-8 border-r border-blue-900" title="Copiar Cliente + Cód. PDV">
                  <Copy className="w-3 h-3 mx-auto opacity-80" />
                </th>
                {canWrite && (
                  <th className="py-2.5 px-2 text-center w-9 border-r border-blue-900">
                    <input
                      type="checkbox"
                      checked={dayRoutes.length > 0 && selectedIds.size === dayRoutes.length}
                      onChange={toggleSelectAll}
                      title="Selecionar todas as paradas do dia"
                    />
                  </th>
                )}
                <th className="py-2.5 px-2 font-semibold text-center w-20 border-r border-blue-900">Seq.</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap border-r border-blue-900">Chamado / Mov.</th>
                <th className="py-2.5 px-2.5 font-semibold border-r border-blue-900">Cliente / PDV</th>
                <th className="py-2.5 px-2.5 font-semibold border-r border-blue-900">Produto / Descrição</th>
                <th className="py-2.5 px-2.5 font-semibold border-r border-blue-900">Cidade / Bairro</th>
                <th className="py-2.5 px-2.5 font-semibold border-r border-blue-900">Obs. da Parada</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap border-r border-blue-900">Status</th>
                {canWrite && <th className="py-2.5 px-2 font-semibold text-center border-r border-blue-900">Ações</th>}
                <th className="py-2.5 px-2 font-semibold text-center bg-red-900/90 text-red-100">NOK</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {dayRoutes.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    <Truck className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <div className="font-semibold text-slate-700 dark:text-slate-200">
                      Nenhuma parada programada para {formatDateBr(dayDate)}.
                    </div>
                  </td>
                </tr>
              ) : (
                dayRoutes.map((item, idx) => {
                  const isBlue = bandFlags[idx];
                  const isNok = Boolean(item.is_nok);
                  const isSelected = selectedIds.has(item.id);
                  const isDragTarget = dragOverId === item.id && draggingId !== item.id;
                  const mv = normalizeMov(item.mov);
                  const norm = normalizeCdd(item.canal, item.solicitante);
                  const rowBgCls = getRowSurfaceClass(item.status, isNok, isBlue, rowColorMode);
                  const obsValue = obsEdits[item.id] !== undefined ? obsEdits[item.id] : item.obs_plus || '';

                  return (
                    <tr
                      key={item.id}
                      draggable={canWrite}
                      onDragStart={() => setDraggingId(item.id)}
                      onDragOver={(e) => {
                        if (!canWrite) return;
                        e.preventDefault();
                        if (dragOverId !== item.id) setDragOverId(item.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverId === item.id) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        onRowDrop(dayRoutes, item.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverId(null);
                      }}
                      className={`transition-colors ${rowBgCls} ${
                        isSelected ? 'ring-2 ring-inset ring-blue-600/70' : ''
                      } ${isDragTarget ? 'ring-2 ring-inset ring-blue-600' : ''} ${
                        draggingId === item.id ? 'opacity-50' : ''
                      }`}
                    >
                      <td className="py-2 px-1 text-center border-r border-slate-200/80 dark:border-slate-800">
                        {(() => {
                          const isCopied = copiedRowId === item.id;
                          const previewText = [(item.cliente || '').trim(), (item.cod_pdv || '').trim()]
                            .filter(Boolean)
                            .join(' ');
                          return (
                            <button
                              type="button"
                              disabled={!previewText}
                              onClick={() => void handleCopyClientPdv(item)}
                              title={previewText ? `Copiar: ${previewText}` : 'Sem Cliente/PDV'}
                              className={`p-1 rounded transition-colors disabled:opacity-25 ${
                                isCopied
                                  ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60'
                                  : 'text-slate-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                              }`}
                            >
                              {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          );
                        })()}
                      </td>
                      {canWrite && (
                        <td className="py-2 px-2 text-center border-r border-slate-200/80 dark:border-slate-800">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(item.id)}
                            className="w-4 h-4 rounded border-slate-300 accent-blue-600 cursor-pointer"
                          />
                        </td>
                      )}

                      <td className="py-2 px-1.5 border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                        <div className="flex items-center justify-center gap-0.5">
                          <span className="font-mono font-bold text-[11px] text-slate-600 dark:text-slate-300 w-5 text-right mr-0.5">
                            {idx + 1}
                          </span>
                          {canWrite && (
                            <>
                              <span className="cursor-grab text-slate-400 hover:text-slate-700 p-0.5" title="Arrastar">
                                <GripVertical className="w-3.5 h-3.5" />
                              </span>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => onMoveRowStep(dayRoutes, idx, -1)}
                                className="p-0.5 rounded hover:bg-black/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                title="Subir parada"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === dayRoutes.length - 1}
                                onClick={() => onMoveRowStep(dayRoutes, idx, 1)}
                                className="p-0.5 rounded hover:bg-black/10 text-slate-600 dark:text-slate-300 disabled:opacity-25"
                                title="Descer parada"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {mv ? (
                            <span
                              className={`inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold ${
                                mv === 'R'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                              }`}
                            >
                              {mv}
                            </span>
                          ) : null}
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {item.num_chamado || 'S/N'}
                          </span>
                          {isLabasqueRoute(item) && (
                            <span className="px-1.5 py-0.5 rounded border border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700 text-[9px] font-extrabold uppercase tracking-wide">
                              LABASQUE
                            </span>
                          )}
                          {isNok && (
                            <span className="px-1.5 py-0.5 rounded border border-red-500 bg-red-600 text-white text-[9px] font-extrabold uppercase tracking-wide">
                              NOK
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                          {norm.canal || '—'} · {norm.cdd || item.solicitante || '—'}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 border-r border-slate-200/80 dark:border-slate-800 min-w-[190px]">
                        <div className="font-semibold text-slate-900 dark:text-white leading-snug">
                          {item.cliente || '—'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                          PDV: <strong>{item.cod_pdv || '—'}</strong>
                          {item.setor ? ` · Setor ${item.setor}` : ''}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 border-r border-slate-200/80 dark:border-slate-800 min-w-[175px]">
                        <div className="font-medium text-slate-800 dark:text-slate-100 leading-snug">
                          {item.descricao || '—'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.prod ? `Prod: ${item.prod}` : 'Sem cód.'}
                          {item.rg ? ` · RG: ${item.rg}` : ''}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 border-r border-slate-200/80 dark:border-slate-800 min-w-[150px] text-slate-700 dark:text-slate-200">
                        <span className="inline-flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span>{item.cidade_bairro || '—'}</span>
                        </span>
                      </td>

                      <td className="py-1.5 px-2 border-r border-slate-200/80 dark:border-slate-800 min-w-[175px]">
                        <input
                          type="text"
                          disabled={!canWrite}
                          value={obsValue}
                          onChange={(e) => setObsEdits((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          onBlur={() => {
                            if (obsEdits[item.id] !== undefined && obsEdits[item.id] !== (item.obs_plus || '')) {
                              const nextVal = obsEdits[item.id];
                              setObsEdits((prev) => {
                                const copy = { ...prev };
                                delete copy[item.id];
                                return copy;
                              });
                              void onUpdateObsPlus(item, nextVal);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          }}
                          placeholder="Anotar obs. da parada..."
                          className="w-full bg-white/70 dark:bg-slate-900/60 px-2 py-1 text-xs rounded border border-slate-200/80 dark:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-500 focus:outline-none"
                        />
                      </td>

                      <td className="py-2 px-2 border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                        {canWrite ? (
                          <select
                            value={normalizeStatusKey(item.status)}
                            onChange={(e) => void onQuickStatusChange(item, e.target.value)}
                            className={`px-1.5 py-1 rounded border text-[11px] font-semibold focus:outline-none cursor-pointer ${statusBadgeStyle(
                              item.status
                            )}`}
                          >
                            {routeStatusOptions.map((st) => (
                              <option key={st} value={st} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`inline-block px-2 py-1 rounded border text-[11px] font-semibold ${statusBadgeStyle(item.status)}`}>
                            {normalizeStatusKey(item.status)}
                          </span>
                        )}
                      </td>

                      {canWrite && (
                        <td className="py-2 px-2 text-center border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                          <div className="inline-flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(item)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-white/70 dark:hover:bg-slate-800"
                              title="Editar chamado completo"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {onDuplicateRoute && (
                              <button
                                type="button"
                                onClick={() => onDuplicateRoute(item)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-white/70 dark:hover:bg-slate-800"
                                title="Duplicar linha (sem nº de chamado, com data de hoje)"
                              >
                                <CopyPlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}

                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <select
                          disabled={!canWrite}
                          aria-label="Situação NOK"
                          value={isNok ? '1' : '0'}
                          onChange={(e) => void onToggleNok(item, e.target.value === '1')}
                          className={`px-2 py-1 rounded-md border text-[11px] font-bold shadow-xs cursor-pointer focus:outline-none disabled:opacity-60 ${
                            isNok
                              ? 'bg-red-600 text-white border-red-700'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          <option value="0" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                            OK
                          </option>
                          <option value="1" className="bg-white dark:bg-slate-900 text-red-700 dark:text-red-300">
                            NOK
                          </option>
                        </select>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Subtle Bottom Tip */}
      {noteDirty && canWrite && (
        <div className="flex items-center justify-end">
          <button
            type="button"
            disabled={noteSaving}
            onClick={() => void handleSaveDailyNote()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800"
          >
            {noteSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Salvar Observações do Dia
          </button>
        </div>
      )}
    </div>
  );
};
