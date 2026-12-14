import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownCircle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FileSpreadsheet,
  Lock,
  Package,
  Phone,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  StickyNote,
  Trash2,
  User,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import XLSX from 'xlsx-js-style';
import { apiFetch } from '../lib/api';
import type {
  AdminDiariaConfig,
  AdminDiariaEntry,
  AdminDiariaEntryType,
  AdminDiariaNote,
  AdminDiariaPerson,
  AdminDiariasPayload,
  CompanySettings,
} from '../types';

interface AdminDiariasViewProps {
  company?: CompanySettings;
  syncTrigger: number;
}

type PeriodPreset = 'MES_ATUAL' | 'SEMANA' | 'QUINZENA' | 'TODOS' | 'PERSONALIZADO';
type SettlementFilter = 'ABERTOS' | 'ACERTADOS' | 'TODOS';

const ENTRY_TYPE_META: Record<
  AdminDiariaEntryType,
  {
    label: string;
    shortLabel: string;
    sign: '+' | '-';
    badgeClass: string;
    amountClass: string;
  }
> = {
  DIARIA: {
    label: 'Diária',
    shortLabel: 'Diária',
    sign: '+',
    badgeClass:
      'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800',
    amountClass: 'text-blue-700 dark:text-blue-300',
  },
  CARGA_DESCARGA: {
    label: 'Carga / Descarga',
    shortLabel: 'Carga/Desc.',
    sign: '+',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800',
    amountClass: 'text-amber-700 dark:text-amber-300',
  },
  ADIANTAMENTO: {
    label: 'Adiantamento',
    shortLabel: 'Adiant.',
    sign: '-',
    badgeClass:
      'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800',
    amountClass: 'text-rose-600 dark:text-rose-400',
  },
};

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatInputMoney(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  return value.toFixed(2).replace('.', ',');
}

function parseInputMoney(raw: string): number {
  const cleaned = String(raw || '').trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
}

function formatIsoDateBr(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPeriodRange(preset: PeriodPreset, customFrom: string, customTo: string): { from: string; to: string } {
  const now = new Date();
  const toIso = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  if (preset === 'TODOS') return { from: '', to: '' };
  if (preset === 'PERSONALIZADO') return { from: customFrom, to: customTo };

  if (preset === 'MES_ATUAL') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: toIso(start), to: toIso(end) };
  }
  if (preset === 'SEMANA') {
    const day = now.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return { from: toIso(monday), to: toIso(sunday) };
  }
  // QUINZENA
  const dayNum = now.getDate();
  if (dayNum <= 15) {
    return {
      from: toIso(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: toIso(new Date(now.getFullYear(), now.getMonth(), 15)),
    };
  }
  return {
    from: toIso(new Date(now.getFullYear(), now.getMonth(), 16)),
    to: toIso(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface PersonSummary {
  name: string;
  diariasCount: number;
  diariasTotal: number;
  cargoCount: number;
  cargoTotal: number;
  advCount: number;
  advTotal: number;
  netTotal: number;
  openIds: number[];
  entries: AdminDiariaEntry[];
}

export const AdminDiariasView: React.FC<AdminDiariasViewProps> = ({ company, syncTrigger }) => {
  const [config, setConfig] = useState<AdminDiariaConfig>({
    defaultDailyRate: 0,
    defaultCargoRate: 0,
  });
  const [entries, setEntries] = useState<AdminDiariaEntry[]>([]);
  const [notes, setNotes] = useState<AdminDiariaNote[]>([]);
  const [people, setPeople] = useState<AdminDiariaPerson[]>([]);
  const [suggestedNames, setSuggestedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Active sub-view
  const [activeSection, setActiveSection] = useState<'ACERTO' | 'PESSOAL' | 'ANOTACOES'>('ACERTO');

  // Config bar state
  const [dailyRateInput, setDailyRateInput] = useState('');
  const [cargoRateInput, setCargoRateInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  // Quick-add entry form (supports 1 or multiple selected people at once)
  const [entryType, setEntryType] = useState<AdminDiariaEntryType>('DIARIA');
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [personName, setPersonName] = useState('');
  const [entryDate, setEntryDate] = useState(getLocalTodayIso);
  const [amountInput, setAmountInput] = useState('');
  const [entryNotes, setEntryNotes] = useState('');
  const [submittingEntry, setSubmittingEntry] = useState(false);

  // Pessoal registry form
  const [editingPerson, setEditingPerson] = useState<AdminDiariaPerson | null>(null);
  const [pFullName, setPFullName] = useState('');
  const [pRoleLabel, setPRoleLabel] = useState('Motorista / Ajudante');
  const [pPhone, setPPhone] = useState('');
  const [pPixKey, setPPixKey] = useState('');
  const [pNotes, setPNotes] = useState('');
  const [savingPerson, setSavingPerson] = useState(false);
  const [confirmDeletePersonId, setConfirmDeletePersonId] = useState<number | null>(null);

  // Filters
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('MES_ATUAL');
  const [customFrom, setCustomFrom] = useState(() => getPeriodRange('MES_ATUAL', '', '').from);
  const [customTo, setCustomTo] = useState(() => getPeriodRange('MES_ATUAL', '', '').to);
  const [settlementFilter, setSettlementFilter] = useState<SettlementFilter>('ABERTOS');
  const [personFilter, setPersonFilter] = useState('TODOS');
  const [typeFilter, setTypeFilter] = useState<'TODOS' | AdminDiariaEntryType>('TODOS');
  const [searchQ, setSearchQ] = useState('');

  // Edit entry modal
  const [editingEntry, setEditingEntry] = useState<AdminDiariaEntry | null>(null);
  const [editPerson, setEditPerson] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editType, setEditType] = useState<AdminDiariaEntryType>('DIARIA');
  const [editAmount, setEditAmount] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSettled, setEditSettled] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // 2-step inline confirmations
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<number | null>(null);
  const [confirmSettlePerson, setConfirmSettlePerson] = useState<string | null>(null);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<number | null>(null);

  // Private admin notes form (with optional person link)
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [notePersonName, setNotePersonName] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [notePersonFilter, setNotePersonFilter] = useState('TODOS');
  const [savingNote, setSavingNote] = useState(false);
  const [editingNote, setEditingNote] = useState<AdminDiariaNote | null>(null);

  // Copy feedback indicator
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<AdminDiariasPayload>('/api/admin/diarias');
      setConfig(data.config || { defaultDailyRate: 0, defaultCargoRate: 0 });
      setDailyRateInput(formatInputMoney(data.config?.defaultDailyRate || 0));
      setCargoRateInput(formatInputMoney(data.config?.defaultCargoRate || 0));
      setEntries(data.entries || []);
      setNotes(data.notes || []);
      setPeople(data.people || []);
      setSuggestedNames(data.suggestedNames || []);
      setAmountInput((prev) => {
        if (prev.trim()) return prev;
        if (data.config?.defaultDailyRate > 0) return formatInputMoney(data.config.defaultDailyRate);
        return '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar módulo de diárias.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, syncTrigger]);

  // Switch launch type and auto-fill default rate
  const handleSelectEntryType = (nextType: AdminDiariaEntryType) => {
    setEntryType(nextType);
    if (nextType === 'DIARIA') {
      setAmountInput(config.defaultDailyRate > 0 ? formatInputMoney(config.defaultDailyRate) : '');
    } else if (nextType === 'CARGA_DESCARGA') {
      setAmountInput(config.defaultCargoRate > 0 ? formatInputMoney(config.defaultCargoRate) : '');
    } else {
      setAmountInput('');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const daily = parseInputMoney(dailyRateInput);
    const cargo = parseInputMoney(cargoRateInput);
    setSavingConfig(true);
    setError('');
    try {
      const res = await apiFetch<{ ok: boolean; config: AdminDiariaConfig }>(
        '/api/admin/diarias/config',
        {
          method: 'PUT',
          body: JSON.stringify({
            defaultDailyRate: daily,
            defaultCargoRate: cargo,
          }),
        }
      );
      setConfig(res.config);
      setDailyRateInput(formatInputMoney(res.config.defaultDailyRate));
      setCargoRateInput(formatInputMoney(res.config.defaultCargoRate));
      if (entryType === 'DIARIA' && res.config.defaultDailyRate > 0) {
        setAmountInput(formatInputMoney(res.config.defaultDailyRate));
      } else if (entryType === 'CARGA_DESCARGA' && res.config.defaultCargoRate > 0) {
        setAmountInput(formatInputMoney(res.config.defaultCargoRate));
      }
      setFeedback(
        `Valor único da diária salvo: ${formatBrl(res.config.defaultDailyRate)}${
          res.config.defaultCargoRate > 0 ? ` · Carga/Descarga padrão: ${formatBrl(res.config.defaultCargoRate)}` : ''
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar valores padrão.');
    } finally {
      setSavingConfig(false);
    }
  };

  const toggleSelectedPerson = (name: string) => {
    setSelectedPeople((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const typedName = personName.trim();
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const candidate of [...selectedPeople, ...(typedName ? [typedName] : [])]) {
      const clean = candidate.trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        targets.push(clean);
      }
    }
    const numericAmount = parseInputMoney(amountInput);
    if (targets.length === 0) {
      setError('Selecione pelo menos uma pessoa ou digite o nome do motorista/ajudante.');
      return;
    }
    if (numericAmount <= 0) {
      setError('Informe um valor maior que zero.');
      return;
    }
    setSubmittingEntry(true);
    setError('');
    try {
      await apiFetch('/api/admin/diarias/entries', {
        method: 'POST',
        body: JSON.stringify({
          person_name: targets[0],
          person_names: targets,
          entry_date: entryDate,
          entry_type: entryType,
          amount: numericAmount,
          notes: entryNotes.trim(),
        }),
      });
      const meta = ENTRY_TYPE_META[entryType];
      setFeedback(
        targets.length === 1
          ? `${meta.label} lançada para ${targets[0]} (${formatBrl(numericAmount)}).`
          : `${meta.label} lançada para ${targets.length} pessoas (${targets.join(', ')}) · ${formatBrl(numericAmount)} cada.`
      );
      setPersonName('');
      setSelectedPeople([]);
      setEntryNotes('');
      if (entryType === 'DIARIA' && config.defaultDailyRate > 0) {
        setAmountInput(formatInputMoney(config.defaultDailyRate));
      } else if (entryType === 'CARGA_DESCARGA' && config.defaultCargoRate > 0) {
        setAmountInput(formatInputMoney(config.defaultCargoRate));
      } else {
        setAmountInput('');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar lançamento.');
    } finally {
      setSubmittingEntry(false);
    }
  };

  const resetPersonForm = () => {
    setEditingPerson(null);
    setPFullName('');
    setPRoleLabel('Motorista / Ajudante');
    setPPhone('');
    setPPixKey('');
    setPNotes('');
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = pFullName.trim();
    if (!cleanName) {
      setError('Informe o nome completo da pessoa.');
      return;
    }
    setSavingPerson(true);
    setError('');
    try {
      if (editingPerson) {
        await apiFetch(`/api/admin/diarias/people/${editingPerson.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            full_name: cleanName,
            role_label: pRoleLabel.trim() || 'Motorista / Ajudante',
            phone: pPhone.trim(),
            pix_key: pPixKey.trim(),
            notes: pNotes.trim(),
          }),
        });
        setFeedback(`Cadastro de ${cleanName} atualizado.`);
      } else {
        await apiFetch('/api/admin/diarias/people', {
          method: 'POST',
          body: JSON.stringify({
            full_name: cleanName,
            role_label: pRoleLabel.trim() || 'Motorista / Ajudante',
            phone: pPhone.trim(),
            pix_key: pPixKey.trim(),
            notes: pNotes.trim(),
          }),
        });
        setFeedback(`${cleanName} cadastrado(a) no Pessoal.`);
      }
      resetPersonForm();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar cadastro de pessoal.');
    } finally {
      setSavingPerson(false);
    }
  };

  const handleDeletePerson = async (person: AdminDiariaPerson) => {
    setError('');
    try {
      await apiFetch(`/api/admin/diarias/people/${person.id}`, { method: 'DELETE' });
      setConfirmDeletePersonId(null);
      if (editingPerson?.id === person.id) resetPersonForm();
      setSelectedPeople((prev) => prev.filter((n) => n !== person.full_name));
      setFeedback(`${person.full_name} removido(a) do cadastro (lançamentos anteriores preservados).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover pessoa do cadastro.');
    }
  };

  const openEditModal = (entry: AdminDiariaEntry) => {
    setEditingEntry(entry);
    setEditPerson(entry.person_name);
    setEditDate(entry.entry_date);
    setEditType(entry.entry_type);
    setEditAmount(formatInputMoney(entry.amount));
    setEditNotes(entry.notes || '');
    setEditSettled(entry.is_settled === 1);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    const amt = parseInputMoney(editAmount);
    if (!editPerson.trim() || amt <= 0) {
      setError('Informe nome e valor válido.');
      return;
    }
    setSavingEdit(true);
    setError('');
    try {
      await apiFetch(`/api/admin/diarias/entries/${editingEntry.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          person_name: editPerson.trim(),
          entry_date: editDate,
          entry_type: editType,
          amount: amt,
          notes: editNotes.trim(),
          is_settled: editSettled,
        }),
      });
      setEditingEntry(null);
      setFeedback('Lançamento atualizado com sucesso.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar alteração.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleSettled = async (entry: AdminDiariaEntry) => {
    setError('');
    try {
      const nextSettled = entry.is_settled !== 1;
      await apiFetch(`/api/admin/diarias/entries/${entry.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_settled: nextSettled }),
      });
      setFeedback(
        nextSettled
          ? `Lançamento de ${entry.person_name} marcado como Acertado/Pago.`
          : `Lançamento de ${entry.person_name} reaberto.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar status de acerto.');
    }
  };

  const handleSettlePerson = async (person: PersonSummary) => {
    if (person.openIds.length === 0) return;
    setError('');
    try {
      await apiFetch('/api/admin/diarias/entries/settle', {
        method: 'POST',
        body: JSON.stringify({ ids: person.openIds, is_settled: true }),
      });
      setConfirmSettlePerson(null);
      setFeedback(
        `Acerto de ${person.name} finalizado (${person.openIds.length} lançamento(s) marcado(s) como pago).`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao finalizar acerto.');
    }
  };

  const handleDeleteEntry = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/admin/diarias/entries/${id}`, { method: 'DELETE' });
      setConfirmDeleteEntryId(null);
      setFeedback('Lançamento excluído.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir lançamento.');
    }
  };

  // Private admin notes CRUD
  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteContent.trim()) {
      setError('Escreva um título ou conteúdo para a anotação.');
      return;
    }
    setSavingNote(true);
    setError('');
    try {
      if (editingNote) {
        await apiFetch(`/api/admin/diarias/notes/${editingNote.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: noteTitle.trim(),
            content: noteContent.trim(),
            person_name: notePersonName.trim(),
            is_pinned: notePinned,
          }),
        });
        setFeedback('Anotação atualizada.');
      } else {
        await apiFetch('/api/admin/diarias/notes', {
          method: 'POST',
          body: JSON.stringify({
            title: noteTitle.trim(),
            content: noteContent.trim(),
            person_name: notePersonName.trim(),
            is_pinned: notePinned,
          }),
        });
        setFeedback(
          notePersonName.trim()
            ? `Anotação privada vinculada a ${notePersonName.trim()}.`
            : 'Anotação privada salva.'
        );
      }
      setEditingNote(null);
      setNoteTitle('');
      setNoteContent('');
      setNotePersonName('');
      setNotePinned(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar anotação.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleTogglePinNote = async (note: AdminDiariaNote) => {
    try {
      await apiFetch(`/api/admin/diarias/notes/${note.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_pinned: note.is_pinned !== 1 }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao fixar anotação.');
    }
  };

  const handleDeleteNote = async (id: number) => {
    try {
      await apiFetch(`/api/admin/diarias/notes/${id}`, { method: 'DELETE' });
      setConfirmDeleteNoteId(null);
      if (editingNote?.id === id) {
        setEditingNote(null);
        setNoteTitle('');
        setNoteContent('');
        setNotePersonName('');
        setNotePinned(false);
      }
      setFeedback('Anotação removida.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir anotação.');
    }
  };

  // Filtered entries
  const activePeriod = useMemo(
    () => getPeriodRange(periodPreset, customFrom, customTo),
    [periodPreset, customFrom, customTo]
  );

  const personInfoByName = useMemo(() => {
    const map = new Map<string, AdminDiariaPerson>();
    for (const p of people) {
      map.set(p.full_name.trim().toLowerCase(), p);
    }
    return map;
  }, [people]);

  const personOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const p of people) {
      const clean = p.full_name.trim();
      if (clean) byKey.set(clean.toLowerCase(), clean);
    }
    for (const e of entries) {
      const clean = e.person_name.trim();
      if (clean && !byKey.has(clean.toLowerCase())) byKey.set(clean.toLowerCase(), clean);
    }
    for (const n of notes) {
      const clean = (n.person_name || '').trim();
      if (clean && !byKey.has(clean.toLowerCase())) byKey.set(clean.toLowerCase(), clean);
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [people, entries, notes]);

  // Open balance & counts per person across all unsettled entries (for Pessoal directory)
  const personOpenStats = useMemo(() => {
    const map = new Map<string, { openNet: number; openCount: number; totalCount: number; notesCount: number }>();
    const ensure = (key: string) => {
      let cur = map.get(key);
      if (!cur) {
        cur = { openNet: 0, openCount: 0, totalCount: 0, notesCount: 0 };
        map.set(key, cur);
      }
      return cur;
    };
    for (const e of entries) {
      const key = e.person_name.trim().toLowerCase();
      if (!key) continue;
      const st = ensure(key);
      st.totalCount += 1;
      if (e.is_settled !== 1) {
        st.openCount += 1;
        const val = Number(e.amount) || 0;
        st.openNet += e.entry_type === 'ADIANTAMENTO' ? -val : val;
      }
    }
    for (const n of notes) {
      const key = (n.person_name || '').trim().toLowerCase();
      if (!key) continue;
      ensure(key).notesCount += 1;
    }
    return map;
  }, [entries, notes]);

  const unregisteredEntryNames = useMemo(() => {
    const out: string[] = [];
    for (const name of personOptions) {
      if (!personInfoByName.has(name.toLowerCase())) {
        out.push(name);
      }
    }
    return out;
  }, [personOptions, personInfoByName]);

  const filteredNotes = useMemo(() => {
    if (notePersonFilter === 'TODOS') return notes;
    if (notePersonFilter === '__GERAL__') {
      return notes.filter((n) => !(n.person_name || '').trim());
    }
    return notes.filter(
      (n) => (n.person_name || '').trim().toLowerCase() === notePersonFilter.toLowerCase()
    );
  }, [notes, notePersonFilter]);

  const filteredEntries = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return entries.filter((entry) => {
      if (activePeriod.from && entry.entry_date < activePeriod.from) return false;
      if (activePeriod.to && entry.entry_date > activePeriod.to) return false;
      if (settlementFilter === 'ABERTOS' && entry.is_settled === 1) return false;
      if (settlementFilter === 'ACERTADOS' && entry.is_settled !== 1) return false;
      if (personFilter !== 'TODOS' && entry.person_name.trim() !== personFilter) return false;
      if (typeFilter !== 'TODOS' && entry.entry_type !== typeFilter) return false;
      if (q) {
        const hay = `${entry.person_name} ${entry.notes} ${formatIsoDateBr(entry.entry_date)} ${ENTRY_TYPE_META[entry.entry_type]?.label || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, activePeriod, settlementFilter, personFilter, typeFilter, searchQ]);

  // Totals & Per-Person Summaries
  const totals = useMemo(() => {
    let diariasCount = 0;
    let diariasTotal = 0;
    let cargoCount = 0;
    let cargoTotal = 0;
    let advCount = 0;
    let advTotal = 0;

    const byPerson = new Map<string, PersonSummary>();

    for (const e of filteredEntries) {
      const key = e.person_name.trim();
      let p = byPerson.get(key);
      if (!p) {
        p = {
          name: key,
          diariasCount: 0,
          diariasTotal: 0,
          cargoCount: 0,
          cargoTotal: 0,
          advCount: 0,
          advTotal: 0,
          netTotal: 0,
          openIds: [],
          entries: [],
        };
        byPerson.set(key, p);
      }
      p.entries.push(e);
      if (e.is_settled !== 1) p.openIds.push(e.id);

      const val = Number(e.amount) || 0;
      if (e.entry_type === 'DIARIA') {
        diariasCount += 1;
        diariasTotal += val;
        p.diariasCount += 1;
        p.diariasTotal += val;
        p.netTotal += val;
      } else if (e.entry_type === 'CARGA_DESCARGA') {
        cargoCount += 1;
        cargoTotal += val;
        p.cargoCount += 1;
        p.cargoTotal += val;
        p.netTotal += val;
      } else if (e.entry_type === 'ADIANTAMENTO') {
        advCount += 1;
        advTotal += val;
        p.advCount += 1;
        p.advTotal += val;
        p.netTotal -= val;
      }
    }

    const people = Array.from(byPerson.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR')
    );

    return {
      diariasCount,
      diariasTotal: Math.round(diariasTotal * 100) / 100,
      cargoCount,
      cargoTotal: Math.round(cargoTotal * 100) / 100,
      advCount,
      advTotal: Math.round(advTotal * 100) / 100,
      netTotal: Math.round((diariasTotal + cargoTotal - advTotal) * 100) / 100,
      people,
    };
  }, [filteredEntries]);

  const triggerCopyFeedback = async (text: string, tag: string, msg: string) => {
    const ok = await copyText(text);
    if (!ok) {
      setError('Não foi possível copiar para a área de transferência.');
      return;
    }
    setCopiedTag(tag);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedTag(null), 1800);
    setFeedback(msg);
  };

  const handleCopyPersonSummary = (p: PersonSummary) => {
    const periodLabel =
      activePeriod.from || activePeriod.to
        ? `${formatIsoDateBr(activePeriod.from)} a ${formatIsoDateBr(activePeriod.to)}`
        : 'Todos os períodos';
    const sorted = [...p.entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date));
    const lines: string[] = [
      `*ACERTO DE DIÁRIAS · ${p.name.toUpperCase()}*`,
      `Período: ${periodLabel}`,
      '',
      ...sorted.map((e) => {
        const meta = ENTRY_TYPE_META[e.entry_type];
        const noteSuffix = e.notes ? ` (${e.notes})` : '';
        return `• ${formatIsoDateBr(e.entry_date)} — ${meta.label}: ${meta.sign} ${formatBrl(e.amount)}${noteSuffix}`;
      }),
      '',
      `Diárias (${p.diariasCount}): ${formatBrl(p.diariasTotal)}`,
      ...(p.cargoCount > 0 ? [`Carga/Descarga (${p.cargoCount}): ${formatBrl(p.cargoTotal)}`] : []),
      ...(p.advCount > 0 ? [`Adiantamentos (${p.advCount}): - ${formatBrl(p.advTotal)}`] : []),
      `*LÍQUIDO A PAGAR: ${formatBrl(p.netTotal)}*`,
    ];
    void triggerCopyFeedback(
      lines.join('\n'),
      `person:${p.name}`,
      `Resumo de ${p.name} copiado pronto para WhatsApp.`
    );
  };

  const handleCopyGeneralSummary = () => {
    if (totals.people.length === 0) {
      setError('Não há lançamentos no filtro atual para copiar.');
      return;
    }
    const periodLabel =
      activePeriod.from || activePeriod.to
        ? `${formatIsoDateBr(activePeriod.from)} a ${formatIsoDateBr(activePeriod.to)}`
        : 'Todos os períodos';
    const lines: string[] = [
      `*RESUMO GERAL DE DIÁRIAS & ADIANTAMENTOS*`,
      `Período: ${periodLabel} · Filtro: ${
        settlementFilter === 'ABERTOS'
          ? 'Em Aberto'
          : settlementFilter === 'ACERTADOS'
          ? 'Acertados'
          : 'Todos'
      }`,
      '',
      ...totals.people.map(
        (p) =>
          `• ${p.name}: Diárias (${p.diariasCount}) ${formatBrl(p.diariasTotal)}${
            p.cargoTotal > 0 ? ` + Carga/Desc. ${formatBrl(p.cargoTotal)}` : ''
          }${p.advTotal > 0 ? ` - Adiant. ${formatBrl(p.advTotal)}` : ''} = *${formatBrl(p.netTotal)}*`
      ),
      '',
      `Total Diárias (${totals.diariasCount}): ${formatBrl(totals.diariasTotal)}`,
      `Total Carga/Descarga (${totals.cargoCount}): ${formatBrl(totals.cargoTotal)}`,
      `Total Adiantamentos (${totals.advCount}): - ${formatBrl(totals.advTotal)}`,
      `*TOTAL LÍQUIDO A PAGAR: ${formatBrl(totals.netTotal)}*`,
    ];
    void triggerCopyFeedback(
      lines.join('\n'),
      'general:summary',
      'Resumo geral copiado para a área de transferência.'
    );
  };

  const handleExportExcel = () => {
    if (filteredEntries.length === 0) {
      setError('Não há lançamentos neste filtro para exportar.');
      return;
    }
    const companyName = company?.name || 'REFRIMAXX';
    const periodLabel =
      activePeriod.from || activePeriod.to
        ? `${formatIsoDateBr(activePeriod.from)} a ${formatIsoDateBr(activePeriod.to)}`
        : 'Todos os períodos';

    const border = {
      top: { style: 'thin', color: { rgb: 'CBD5E1' } },
      bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
      left: { style: 'thin', color: { rgb: 'CBD5E1' } },
      right: { style: 'thin', color: { rgb: 'CBD5E1' } },
    };

    const summaryAoa: Array<Array<string | number>> = [
      [`${companyName} — ACERTO DE DIÁRIAS, CARGA/DESCARGA E ADIANTAMENTOS`, '', '', '', '', '', ''],
      [`Período: ${periodLabel} · Gerado em ${new Date().toLocaleString('pt-BR')}`, '', '', '', '', '', ''],
      ['', '', '', '', '', '', ''],
      ['Nome', 'Qtd Diárias', 'Total Diárias', 'Carga / Descarga', 'Adiantamentos (-)', 'Líquido a Pagar', 'Em Aberto'],
      ...totals.people.map((p) => [
        p.name,
        p.diariasCount,
        p.diariasTotal,
        p.cargoTotal,
        p.advTotal,
        p.netTotal,
        p.openIds.length > 0 ? `${p.openIds.length} pend.` : 'Acertado',
      ]),
      [
        'TOTAL GERAL',
        totals.diariasCount,
        totals.diariasTotal,
        totals.cargoTotal,
        totals.advTotal,
        totals.netTotal,
        '',
      ],
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
    wsSummary['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
    ];
    wsSummary['!cols'] = [
      { wch: 28 },
      { wch: 13 },
      { wch: 17 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
      { wch: 14 },
    ];

    for (let c = 0; c < 7; c++) {
      const bRef = XLSX.utils.encode_cell({ r: 0, c });
      if (wsSummary[bRef]) {
        wsSummary[bRef].s = {
          fill: { fgColor: { rgb: '140F5E' } },
          font: { name: 'Calibri', sz: 12, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { vertical: 'center', horizontal: 'left' },
        };
      }
      const sRef = XLSX.utils.encode_cell({ r: 1, c });
      if (wsSummary[sRef]) {
        wsSummary[sRef].s = {
          fill: { fgColor: { rgb: 'EEF2FF' } },
          font: { name: 'Calibri', sz: 10, color: { rgb: '312E81' } },
        };
      }
      const hRef = XLSX.utils.encode_cell({ r: 3, c });
      if (wsSummary[hRef]) {
        wsSummary[hRef].s = {
          fill: { fgColor: { rgb: '1E3A8A' } },
          font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : 'center' },
          border,
        };
      }
    }

    const totalRowIdx = 4 + totals.people.length;
    for (let r = 4; r <= totalRowIdx; r++) {
      const isTotal = r === totalRowIdx;
      for (let c = 0; c < 7; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!wsSummary[ref]) wsSummary[ref] = { t: 's', v: '' };
        const isMoney = c >= 2 && c <= 5;
        wsSummary[ref].s = {
          fill: { fgColor: { rgb: isTotal ? 'E2E8F0' : r % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } },
          font: { name: 'Calibri', sz: 10, bold: isTotal || c === 0 || c === 5, color: { rgb: '0F172A' } },
          alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : isMoney ? 'right' : 'center' },
          border,
          ...(isMoney ? { numFmt: '"R$ "#,##0.00' } : {}),
        };
      }
    }

    const detailAoa: Array<Array<string | number>> = [
      ['Dia', 'Nome', 'Tipo', 'Valor (R$)', 'Impacto', 'Situação', 'Anotação'],
      ...filteredEntries.map((e) => [
        formatIsoDateBr(e.entry_date),
        e.person_name,
        ENTRY_TYPE_META[e.entry_type]?.label || e.entry_type,
        e.entry_type === 'ADIANTAMENTO' ? -e.amount : e.amount,
        e.entry_type === 'ADIANTAMENTO' ? 'Desconto (-)' : 'Crédito (+)',
        e.is_settled === 1 ? 'Acertado / Pago' : 'Em Aberto',
        e.notes || '',
      ]),
    ];

    const wsDetail = XLSX.utils.aoa_to_sheet(detailAoa);
    wsDetail['!cols'] = [
      { wch: 13 },
      { wch: 26 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
      { wch: 16 },
      { wch: 42 },
    ];
    for (let c = 0; c < 7; c++) {
      const hRef = XLSX.utils.encode_cell({ r: 0, c });
      if (wsDetail[hRef]) {
        wsDetail[hRef].s = {
          fill: { fgColor: { rgb: '334155' } },
          font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { vertical: 'center', horizontal: 'center' },
          border,
        };
      }
    }
    for (let r = 1; r <= filteredEntries.length; r++) {
      for (let c = 0; c < 7; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!wsDetail[ref]) wsDetail[ref] = { t: 's', v: '' };
        wsDetail[ref].s = {
          fill: { fgColor: { rgb: r % 2 === 0 ? 'F8FAFC' : 'FFFFFF' } },
          font: { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } },
          alignment: { vertical: 'center', horizontal: c === 3 ? 'right' : c === 0 || c === 4 || c === 5 ? 'center' : 'left' },
          border,
          ...(c === 3 ? { numFmt: '"R$ "#,##0.00' } : {}),
        };
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, '01 - Resumo por Pessoa');
    XLSX.utils.book_append_sheet(wb, wsDetail, '02 - Lançamentos');
    const stamp = getLocalTodayIso();
    const fname = `Acerto_Diarias_Admin_${stamp}.xlsx`;
    XLSX.writeFile(wb, fname);
    setFeedback(`Planilha exportada: ${fname}.`);
  };

  const openNotesCount = notes.length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Diárias, Carga/Descarga &amp; Adiantamentos
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <Lock className="w-3 h-3" />
              Exclusivo Administrador
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Controle reservado de diárias (valor único para motorista/ajudante), cargas e descargas, adiantamentos e anotações particulares.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setActiveSection('ACERTO')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                activeSection === 'ACERTO'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              Cálculo &amp; Lançamentos
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('PESSOAL')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                activeSection === 'PESSOAL'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span className="tabular-nums">Pessoal ({people.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('ANOTACOES')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                activeSection === 'ANOTACOES'
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <StickyNote className="w-3.5 h-3.5" />
              <span className="tabular-nums">Anotações ({openNotesCount})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyGeneralSummary}
            disabled={totals.people.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
          >
            {copiedTag === 'general:summary' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedTag === 'general:summary' ? 'Resumo copiado!' : 'Copiar Resumo'}
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredEntries.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-45"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Exportar Excel
          </button>
        </div>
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

      {activeSection === 'ACERTO' ? (
        <>
          {/* Unified Rate Config Bar */}
          <form
            onSubmit={handleSaveConfig}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-end justify-between gap-3"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Valor Único da Diária (Motorista / Ajudante)
                </label>
                <div className="relative w-44">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                    R$
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={dailyRateInput}
                    onChange={(e) => setDailyRateInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full pl-9 pr-3 py-2 text-xs font-mono font-semibold tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Padrão Carga / Descarga (opcional)
                </label>
                <div className="relative w-44">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                    R$
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={cargoRateInput}
                    onChange={(e) => setCargoRateInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full pl-9 pr-3 py-2 text-xs font-mono font-semibold tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingConfig ? 'Salvando...' : 'Salvar Valor Padrão'}
              </button>
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Preenchido automaticamente ao lançar Diária (você pode ajustar o valor em qualquer lançamento individual).
            </div>
          </form>

          {/* Quick Launch Form */}
          <form
            onSubmit={handleCreateEntry}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Lançamento Rápido
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-0.5">
                <button
                  type="button"
                  onClick={() => handleSelectEntryType('DIARIA')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    entryType === 'DIARIA'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  + Diária
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEntryType('CARGA_DESCARGA')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    entryType === 'CARGA_DESCARGA'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  + Carga / Descarga
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEntryType('ADIANTAMENTO')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    entryType === 'ADIANTAMENTO'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  - Adiantamento
                </button>
              </div>
            </div>

            {/* Quick Pessoal Selector (click 1 or multiple people to link) */}
            <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Vincular ao Pessoal (clique em 1 ou várias pessoas para lançar junto):
                </span>
                <div className="flex items-center gap-2">
                  {selectedPeople.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedPeople([])}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                    >
                      Limpar seleção ({selectedPeople.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveSection('PESSOAL')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <UserPlus className="w-3 h-3" />
                    Gerenciar Pessoal
                  </button>
                </div>
              </div>

              {personOptions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {personOptions.map((name) => {
                    const isSelected = selectedPeople.includes(name);
                    const info = personInfoByName.get(name.toLowerCase());
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => toggleSelectedPerson(name)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-600'
                        }`}
                      >
                        {isSelected ? <Check className="w-3 h-3 shrink-0" /> : <User className="w-3 h-3 shrink-0 opacity-60" />}
                        <span>{name}</span>
                        {info?.role_label && (
                          <span
                            className={`text-[10px] ${
                              isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-400'
                            }`}
                          >
                            · {info.role_label}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">
                  Nenhuma pessoa cadastrada ainda — digite o nome abaixo ou cadastre na aba Pessoal.
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  {selectedPeople.length > 0
                    ? `Outro nome (opcional · ${selectedPeople.length} selecionado(s))`
                    : 'Nome (Motorista / Ajudante)'}
                </label>
                <div className="relative">
                  <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required={selectedPeople.length === 0}
                    list="admin-diarias-names"
                    value={personName}
                    onChange={(e) => setPersonName(e.target.value)}
                    placeholder={
                      selectedPeople.length > 0 ? 'Adicionar mais alguém...' : 'Ex: João, Carlos...'
                    }
                    className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <datalist id="admin-diarias-names">
                    {Array.from(new Set([...personOptions, ...suggestedNames])).map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Dia
                </label>
                <input
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="lg:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Valor (R$)
                  </label>
                  {entryType === 'DIARIA' && config.defaultDailyRate > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAmountInput(formatInputMoney(Math.round((config.defaultDailyRate / 2) * 100) / 100))
                      }
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                      title="Preencher metade da diária padrão"
                    >
                      ½ diária
                    </button>
                  )}
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                    R$
                  </span>
                  <input
                    type="text"
                    required
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full pl-9 pr-3 py-2 text-xs font-mono font-semibold tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Anotação / Referência (opcional)
                </label>
                <input
                  type="text"
                  value={entryNotes}
                  onChange={(e) => setEntryNotes(e.target.value)}
                  placeholder={
                    entryType === 'CARGA_DESCARGA'
                      ? 'Ex: Descarga carreta Metalfrio'
                      : entryType === 'ADIANTAMENTO'
                      ? 'Ex: Vale via PIX'
                      : 'Ex: Rota CDD Sul'
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="lg:col-span-2">
                <button
                  type="submit"
                  disabled={submittingEntry}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 whitespace-nowrap ${
                    entryType === 'ADIANTAMENTO'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : entryType === 'CARGA_DESCARGA'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  {submittingEntry
                    ? 'Salvando...'
                    : selectedPeople.length + (personName.trim() ? 1 : 0) > 1
                      ? `Lançar (${selectedPeople.length + (personName.trim() ? 1 : 0)})`
                      : 'Lançar'}
                </button>
              </div>
            </div>
          </form>

          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wide font-semibold text-blue-700 dark:text-blue-400 flex items-center justify-between">
                <span>Diárias</span>
                <Calendar className="w-3.5 h-3.5" />
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
                {formatBrl(totals.diariasTotal)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {totals.diariasCount} {totals.diariasCount === 1 ? 'diária lançada' : 'diárias lançadas'}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wide font-semibold text-amber-700 dark:text-amber-400 flex items-center justify-between">
                <span>Carga / Descarga</span>
                <Package className="w-3.5 h-3.5" />
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-white">
                {formatBrl(totals.cargoTotal)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {totals.cargoCount} {totals.cargoCount === 1 ? 'lançamento' : 'lançamentos'}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wide font-semibold text-rose-600 dark:text-rose-400 flex items-center justify-between">
                <span>Adiantamentos (-)</span>
                <ArrowDownCircle className="w-3.5 h-3.5" />
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {totals.advTotal > 0 ? `- ${formatBrl(totals.advTotal)}` : formatBrl(0)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {totals.advCount} {totals.advCount === 1 ? 'vale descontado' : 'vales descontados'}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wide font-semibold text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
                <span>Líquido a Pagar</span>
                <Wallet className="w-3.5 h-3.5" />
              </div>
              <div
                className={`mt-1.5 text-xl sm:text-2xl font-display font-bold tabular-nums ${
                  totals.netTotal < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatBrl(totals.netTotal)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {totals.people.length} {totals.people.length === 1 ? 'pessoa no filtro' : 'pessoas no filtro'}
              </div>
            </div>
          </div>

          {/* Filters Toolbar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'MES_ATUAL', label: 'Mês Atual' },
                    { id: 'SEMANA', label: 'Semana' },
                    { id: 'QUINZENA', label: 'Quinzena' },
                    { id: 'TODOS', label: 'Todos' },
                    { id: 'PERSONALIZADO', label: 'Período' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriodPreset(p.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                      periodPreset === p.id
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}

                {periodPreset === 'PERSONALIZADO' && (
                  <div className="flex items-center gap-1.5 ml-1">
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                    <span className="text-xs text-slate-400">até</span>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                )}
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-0.5">
                {(
                  [
                    { id: 'ABERTOS', label: 'Em Aberto' },
                    { id: 'ACERTADOS', label: 'Acertados' },
                    { id: 'TODOS', label: 'Todos' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSettlementFilter(s.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                      settlementFilter === s.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Buscar por nome, anotação ou data..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <select
                value={personFilter}
                onChange={(e) => setPersonFilter(e.target.value)}
                className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="TODOS">Pessoa: Todas</option>
                {personOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'TODOS' | AdminDiariaEntryType)}
                className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="TODOS">Tipo: Todos</option>
                <option value="DIARIA">Diária</option>
                <option value="CARGA_DESCARGA">Carga / Descarga</option>
                <option value="ADIANTAMENTO">Adiantamento</option>
              </select>

              {(personFilter !== 'TODOS' || typeFilter !== 'TODOS' || searchQ.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setPersonFilter('TODOS');
                    setTypeFilter('TODOS');
                    setSearchQ('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Limpar
                </button>
              )}
            </div>
          </div>

          {/* Per-Person Settlement Summary Table */}
          {totals.people.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Resumo de Acerto por Pessoa
                </h3>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {activePeriod.from || activePeriod.to
                    ? `${formatIsoDateBr(activePeriod.from)} a ${formatIsoDateBr(activePeriod.to)}`
                    : 'Todos os períodos'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500 bg-slate-50/40 dark:bg-slate-900">
                      <th className="px-4 py-2.5">Nome</th>
                      <th className="px-3 py-2.5 text-center">Diárias</th>
                      <th className="px-3 py-2.5 text-right">Valor Diárias</th>
                      <th className="px-3 py-2.5 text-right">Carga / Descarga</th>
                      <th className="px-3 py-2.5 text-right">Adiantamentos (-)</th>
                      <th className="px-3 py-2.5 text-right">Líquido a Pagar</th>
                      <th className="px-4 py-2.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {totals.people.map((p) => {
                      const info = personInfoByName.get(p.name.toLowerCase());
                      const pStats = personOpenStats.get(p.name.toLowerCase());
                      return (
                      <tr key={p.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPersonFilter(personFilter === p.name ? 'TODOS' : p.name)}
                              className="hover:text-blue-600 dark:hover:text-blue-400 hover:underline text-left"
                              title="Filtrar lançamentos desta pessoa"
                            >
                              {p.name}
                            </button>
                            {info?.role_label && (
                              <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                {info.role_label}
                              </span>
                            )}
                            {info?.pix_key && (
                              <button
                                type="button"
                                onClick={() =>
                                  void triggerCopyFeedback(
                                    info.pix_key,
                                    `pix:${p.name}`,
                                    `Chave PIX de ${p.name} copiada.`
                                  )
                                }
                                className="text-[10px] font-mono text-blue-600 dark:text-blue-400 hover:underline"
                                title={`Copiar PIX: ${info.pix_key}`}
                              >
                                {copiedTag === `pix:${p.name}` ? 'PIX copiado!' : 'PIX'}
                              </button>
                            )}
                            {pStats && pStats.notesCount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNotePersonFilter(p.name);
                                  setActiveSection('ANOTACOES');
                                }}
                                className="inline-flex items-center gap-0.5 text-[10px] text-amber-700 dark:text-amber-400 hover:underline"
                                title="Ver anotações vinculadas a esta pessoa"
                              >
                                <StickyNote className="w-3 h-3" />
                                {pStats.notesCount}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {p.diariasCount}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatBrl(p.diariasTotal)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-300">
                          {p.cargoTotal > 0 ? formatBrl(p.cargoTotal) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                          {p.advTotal > 0 ? `- ${formatBrl(p.advTotal)}` : '—'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            p.netTotal < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatBrl(p.netTotal)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyPersonSummary(p)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                              title="Copiar extrato para WhatsApp"
                            >
                              {copiedTag === `person:${p.name}` ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copiar
                                </>
                              )}
                            </button>

                            {p.openIds.length > 0 &&
                              (confirmSettlePerson === p.name ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleSettlePerson(p)}
                                    className="px-2 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                                  >
                                    Confirmar Pago
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmSettlePerson(null)}
                                    className="px-1.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmSettlePerson(p.name)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                                  title="Marcar todos os lançamentos abertos desta pessoa como pagos"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Acertar ({p.openIds.length})
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Entries Ledger */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Lançamentos Detalhados
              </h3>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {filteredEntries.length} registro(s)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500 bg-slate-50/40 dark:bg-slate-900">
                    <th className="px-4 py-2.5">Dia</th>
                    <th className="px-3 py-2.5">Nome</th>
                    <th className="px-3 py-2.5">Tipo</th>
                    <th className="px-3 py-2.5">Anotação</th>
                    <th className="px-3 py-2.5 text-right">Valor</th>
                    <th className="px-3 py-2.5 text-center">Situação</th>
                    <th className="px-4 py-2.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        Carregando lançamentos...
                      </td>
                    </tr>
                  ) : filteredEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        Nenhum lançamento encontrado neste filtro. Use o formulário acima para registrar a primeira diária, carga/descarga ou adiantamento.
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((entry) => {
                      const meta = ENTRY_TYPE_META[entry.entry_type] || ENTRY_TYPE_META.DIARIA;
                      const isSettled = entry.is_settled === 1;
                      return (
                        <tr
                          key={entry.id}
                          className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                            isSettled ? 'opacity-80' : ''
                          }`}
                        >
                          <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                            {formatIsoDateBr(entry.entry_date)}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {entry.person_name}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td
                            className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-[280px] truncate"
                            title={entry.notes || ''}
                          >
                            {entry.notes || '—'}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${meta.amountClass}`}
                          >
                            {meta.sign} {formatBrl(entry.amount)}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleToggleSettled(entry)}
                              title={isSettled ? 'Clique para reabrir' : 'Clique para marcar como acertado/pago'}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition ${
                                isSettled
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                                  : 'border-slate-300 bg-white text-slate-600 hover:border-emerald-400 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {isSettled ? 'Acertado' : 'Em Aberto'}
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(entry)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Editar lançamento"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {confirmDeleteEntryId === entry.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteEntry(entry.id)}
                                    className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700"
                                  >
                                    Excluir
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEntryId(null)}
                                    className="p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteEntryId(entry.id)}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800"
                                  title="Excluir lançamento"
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
        </>
      ) : activeSection === 'PESSOAL' ? (
        /* Pessoal (Team Registry) Section */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleSavePerson}
            className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-600" />
                {editingPerson ? 'Editar Pessoa' : 'Cadastrar Pessoa'}
              </h3>
              {editingPerson && (
                <button
                  type="button"
                  onClick={resetPersonForm}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nome Completo *
                </label>
                <input
                  type="text"
                  required
                  value={pFullName}
                  onChange={(e) => setPFullName(e.target.value)}
                  placeholder="Ex: João Silva"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Função
                </label>
                <input
                  type="text"
                  list="admin-diarias-roles"
                  value={pRoleLabel}
                  onChange={(e) => setPRoleLabel(e.target.value)}
                  placeholder="Ex: Motorista, Ajudante, Chapa..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <datalist id="admin-diarias-roles">
                  <option value="Motorista" />
                  <option value="Ajudante" />
                  <option value="Motorista / Ajudante" />
                  <option value="Chapa / Carga e Descarga" />
                  <option value="Conferente" />
                </datalist>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={pPhone}
                    onChange={(e) => setPPhone(e.target.value)}
                    placeholder="(61) 99999-0000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Chave PIX
                  </label>
                  <input
                    type="text"
                    value={pPixKey}
                    onChange={(e) => setPPixKey(e.target.value)}
                    placeholder="CPF, celular ou e-mail"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Observação (opcional)
                </label>
                <textarea
                  rows={3}
                  value={pNotes}
                  onChange={(e) => setPNotes(e.target.value)}
                  placeholder="Combinados, placa habitual, conta..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 resize-y"
                />
              </div>

              <button
                type="submit"
                disabled={savingPerson}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingPerson ? 'Salvando...' : editingPerson ? 'Salvar Alterações' : 'Cadastrar Pessoa'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {unregisteredEntryNames.length > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-amber-900 dark:text-amber-200">
                  Nomes encontrados em lançamentos anteriores ainda sem ficha completa:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {unregisteredEntryNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setEditingPerson(null);
                        setPFullName(name);
                        setPRoleLabel('Motorista / Ajudante');
                        setPPhone('');
                        setPPixKey('');
                        setPNotes('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 font-medium"
                    >
                      <UserPlus className="w-3 h-3" />
                      Completar ficha: {name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Equipe Cadastrada ({people.length})
                </h3>
                <span className="text-[11px] text-slate-500">
                  Clique em Lançar ou Extrato para gerenciar por pessoa
                </span>
              </div>

              {people.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Nenhuma pessoa cadastrada ainda. Use o formulário ao lado para cadastrar seus motoristas, ajudantes e chapas.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {people.map((person) => {
                    const st = personOpenStats.get(person.full_name.trim().toLowerCase()) || {
                      openNet: 0,
                      openCount: 0,
                      totalCount: 0,
                      notesCount: 0,
                    };
                    return (
                      <div
                        key={person.id}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-slate-900 dark:text-white">
                              {person.full_name}
                            </span>
                            {person.role_label && (
                              <span className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                                {person.role_label}
                              </span>
                            )}
                            {st.openCount > 0 && (
                              <span
                                className={`font-mono text-xs font-bold tabular-nums ${
                                  st.openNet < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                Em aberto: {formatBrl(st.openNet)} ({st.openCount})
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {person.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="w-3 h-3" />
                                {person.phone}
                              </span>
                            )}
                            {person.pix_key && (
                              <button
                                type="button"
                                onClick={() =>
                                  void triggerCopyFeedback(
                                    person.pix_key,
                                    `dirpix:${person.id}`,
                                    `Chave PIX de ${person.full_name} copiada.`
                                  )
                                }
                                className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                {copiedTag === `dirpix:${person.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                PIX: {person.pix_key}
                              </button>
                            )}
                            <span className="tabular-nums">
                              {st.totalCount} lançamento(s) · {st.notesCount} anotação(ões)
                            </span>
                          </div>

                          {person.notes && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">
                              {person.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPeople([person.full_name]);
                              setPersonName('');
                              setActiveSection('ACERTO');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Lançar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPersonFilter(person.full_name);
                              setActiveSection('ACERTO');
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            Extrato
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNotePersonFilter(person.full_name);
                              setNotePersonName(person.full_name);
                              setActiveSection('ANOTACOES');
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            Notas
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPerson(person);
                              setPFullName(person.full_name);
                              setPRoleLabel(person.role_label || 'Motorista / Ajudante');
                              setPPhone(person.phone || '');
                              setPPixKey(person.pix_key || '');
                              setPNotes(person.notes || '');
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Editar cadastro"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeletePersonId === person.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeletePerson(person)}
                                className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold"
                              >
                                Excluir
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePersonId(null)}
                                className="p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePersonId(person.id)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600"
                              title="Remover pessoa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Private Admin Notes Section */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleSaveNote}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <StickyNote className="w-4 h-4 text-amber-600" />
                {editingNote ? 'Editar Anotação Privada' : 'Nova Anotação Privada'}
              </h3>
              {editingNote && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNote(null);
                    setNoteTitle('');
                    setNoteContent('');
                    setNotePersonName('');
                    setNotePinned(false);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Vincular a Pessoa (opcional)
              </label>
              <select
                value={notePersonName}
                onChange={(e) => setNotePersonName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Geral (sem vínculo individual)</option>
                {personOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Título / Assunto
              </label>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Ex: Acerto sexta-feira, combinados de carga..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Anotação
              </label>
              <textarea
                rows={6}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Anote detalhes de pagamento, combinados com motoristas/ajudantes, descontos ou lembretes particulares..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 resize-y"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={notePinned}
                  onChange={(e) => setNotePinned(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Fixar no topo
              </label>

              <button
                type="submit"
                disabled={savingNote}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingNote ? 'Salvando...' : editingNote ? 'Salvar Alteração' : 'Salvar Anotação'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {/* Notes filter by person */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Filtrar anotações:</span>
                <select
                  value={notePersonFilter}
                  onChange={(e) => setNotePersonFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
                >
                  <option value="TODOS">Todas ({notes.length})</option>
                  <option value="__GERAL__">
                    Geral ({notes.filter((n) => !(n.person_name || '').trim()).length})
                  </option>
                  {personOptions.map((name) => {
                    const cnt = notes.filter(
                      (n) => (n.person_name || '').trim().toLowerCase() === name.toLowerCase()
                    ).length;
                    return (
                      <option key={name} value={name}>
                        {name} ({cnt})
                      </option>
                    );
                  })}
                </select>
              </div>
              {notePersonFilter !== 'TODOS' && (
                <button
                  type="button"
                  onClick={() => setNotePersonFilter('TODOS')}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Mostrar todas
                </button>
              )}
            </div>

            {filteredNotes.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
                {notes.length === 0
                  ? 'Nenhuma anotação particular registrada ainda. Somente o Administrador consegue ver estas anotações.'
                  : 'Nenhuma anotação encontrada para esta pessoa.'}
              </div>
            ) : (
              filteredNotes.map((n) => (
                <div
                  key={n.id}
                  className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-2 ${
                    n.is_pinned === 1
                      ? 'border-amber-300 dark:border-amber-700'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {n.is_pinned === 1 && (
                          <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        )}
                        <h4 className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {n.title || 'Anotação sem título'}
                        </h4>
                        {n.person_name && (
                          <button
                            type="button"
                            onClick={() => setNotePersonFilter(n.person_name || 'TODOS')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold text-blue-700 dark:text-blue-300"
                          >
                            <User className="w-3 h-3" />
                            {n.person_name}
                          </button>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                        Atualizada em {new Date(n.updated_at || n.created_at).toLocaleString('pt-BR')}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTogglePinNote(n)}
                        title={n.is_pinned === 1 ? 'Desafixar' : 'Fixar no topo'}
                        className={`p-1.5 rounded-md border ${
                          n.is_pinned === 1
                            ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNote(n);
                          setNoteTitle(n.title || '');
                          setNoteContent(n.content || '');
                          setNotePersonName(n.person_name || '');
                          setNotePinned(n.is_pinned === 1);
                        }}
                        title="Editar anotação"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteNoteId === n.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteNote(n.id)}
                            className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold"
                          >
                            Excluir
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteNoteId(null)}
                            className="p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteNoteId(n.id)}
                          title="Excluir anotação"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {n.content && (
                    <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {n.content}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Edit Entry Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900 dark:text-white">
                Editar Lançamento
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                {(['DIARIA', 'CARGA_DESCARGA', 'ADIANTAMENTO'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEditType(t)}
                    className={`p-2 rounded-lg border font-semibold ${
                      editType === t
                        ? t === 'ADIANTAMENTO'
                          ? 'bg-rose-600 text-white border-rose-700'
                          : t === 'CARGA_DESCARGA'
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {ENTRY_TYPE_META[t].shortLabel}
                  </button>
                ))}
              </div>

              <div>
                <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                  Nome
                </label>
                <input
                  type="text"
                  required
                  list="admin-diarias-names"
                  value={editPerson}
                  onChange={(e) => setEditPerson(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                    Dia
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    required
                    inputMode="decimal"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full px-3 py-2 font-mono font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                  Anotação / Referência
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editSettled}
                  onChange={(e) => setEditSettled(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Marcar como Acertado / Pago</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50"
              >
                {savingEdit ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
