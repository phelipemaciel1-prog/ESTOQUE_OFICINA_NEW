import { getTodayIsoSp } from '../lib/brTime';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Download,
  Edit3,
  FileDown,
  FileSpreadsheet,
  FileX2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  AuthUser,
  CatalogItem,
  CompanySettings,
  Equipment,
  ReturnCollectionDriverPreset,
  ReturnCollectionManifest,
} from '../types';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getNfRetornoStageLabel,
  isEligibleForNfRetorno,
  type NfRetornoStage,
} from '../lib/nfRetorno';
import {
  buildAdHocManifestFromEquipments,
  exportDailyCollectionsReportPdf,
  exportDriverSignatureManifestPdf,
  exportReturnEquipmentsExcel,
  exportReturnManagerExcel,
} from '../lib/returnCollectionPdf';
import { BatchReturnDatesModal } from './BatchReturnDatesModal';
import { BatchReturnNfCheckPanel } from './BatchReturnNfCheckPanel';
import { FiscalFilesDownloadMenu } from './FiscalFilesDownloadMenu';
import { FiscalPairBadge } from './FiscalPairBadge';
import { ReturnCollectionModal } from './ReturnCollectionModal';

interface ReturnNfManagerViewProps {
  user: AuthUser;
  catalogs: CatalogItem[];
  company: CompanySettings;
  syncTrigger: number;
  openBatchCheckTrigger?: number;
  onOpenEquipment?: (rg: string) => void;
  onCountChange?: (count: number) => void;
  onDataChanged?: () => void;
}

type ManagerSubTab = 'DASHBOARD' | 'COLETAS' | 'BASE' | 'CONFERIR_LOTE';
type PeriodPreset = 'DIA' | 'HOJE' | '7D' | 'MES' | 'PERSONALIZADO' | 'TODOS';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function isoStartOfMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

export const ReturnNfManagerView: React.FC<ReturnNfManagerViewProps> = ({
  user,
  catalogs,
  company,
  syncTrigger,
  openBatchCheckTrigger,
  onOpenEquipment,
  onCountChange,
  onDataChanged,
}) => {
  const todayIso = getTodayIsoSp();
  const canManage =
    user.permissions.includes('manage_fiscal') || user.permissions.includes('manage_scrap');
  const canEditDates = canManage || user.permissions.includes('edit_stock');

  const [subTab, setSubTab] = useState<ManagerSubTab>(() =>
    openBatchCheckTrigger && openBatchCheckTrigger > 0 ? 'CONFERIR_LOTE' : 'DASHBOARD'
  );
  const [batchRgText, setBatchRgText] = useState('');
  const [batchDatesOverrideRgs, setBatchDatesOverrideRgs] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (openBatchCheckTrigger && openBatchCheckTrigger > 0) {
      setSubTab('CONFERIR_LOTE');
    }
  }, [openBatchCheckTrigger]);

  // Data
  const [returnEquipments, setReturnEquipments] = useState<Equipment[]>([]);
  const [allStockEquipments, setAllStockEquipments] = useState<Equipment[]>([]);
  const [manifests, setManifests] = useState<ReturnCollectionManifest[]>([]);
  const [recentDrivers, setRecentDrivers] = useState<ReturnCollectionDriverPreset[]>([]);

  // Filters
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('MES');
  const [selectedDay, setSelectedDay] = useState(todayIso);
  const [dateFrom, setDateFrom] = useState(isoStartOfMonth());
  const [dateTo, setDateTo] = useState(todayIso);
  const [cddFilter, setCddFilter] = useState('TODOS');
  const [stageFilter, setStageFilter] = useState<'TODOS' | NfRetornoStage>('TODOS');
  const [mtfDateFrom, setMtfDateFrom] = useState('');
  const [mtfDateTo, setMtfDateTo] = useState('');
  const [searchText, setSearchText] = useState('');

  // UI interactions
  const [expandedManifestIds, setExpandedManifestIds] = useState<Record<number, boolean>>({});
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);
  const [batchDatesOpen, setBatchDatesOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingManifest, setEditingManifest] = useState<ReturnCollectionManifest | null>(null);
  const [modalInitialRgs, setModalInitialRgs] = useState<string[] | undefined>(undefined);
  const [modalInitialDate, setModalInitialDate] = useState<string | undefined>(undefined);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [revertOnDelete, setRevertOnDelete] = useState(false);

  // Quick NF Retorno Modal (Enviado p/ MTF com data, Sem NF de Armazenagem, Recolhido, Aguardando)
  const [quickNfRgs, setQuickNfRgs] = useState<string[] | null>(null);
  const [quickNfStage, setQuickNfStage] = useState<NfRetornoStage>('ENVIADA_MTF');
  const [quickNfNumber, setQuickNfNumber] = useState('');
  const [quickNfSentDate, setQuickNfSentDate] = useState('');
  const [quickNfCollectedDate, setQuickNfCollectedDate] = useState('');
  const [quickNfCollectedBy, setQuickNfCollectedBy] = useState('');
  const [quickNfNotes, setQuickNfNotes] = useState('');
  const [quickNfRecordExit, setQuickNfRecordExit] = useState(false);
  const [quickNfSaving, setQuickNfSaving] = useState(false);
  const [quickNfError, setQuickNfError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [scrapRes, allRes, colRes] = await Promise.all([
        apiFetch<{ items: Equipment[] }>('/api/equipments?all=1&scrapOnly=1'),
        apiFetch<{ items: Equipment[] }>('/api/equipments?all=1'),
        apiFetch<{ items: ReturnCollectionManifest[]; recentDrivers: ReturnCollectionDriverPreset[] }>(
          '/api/fiscal/return-collections'
        ),
      ]);

      const scrapItems = scrapRes.items || [];
      const allItems = allRes.items || [];
      setReturnEquipments(scrapItems);
      setAllStockEquipments(allItems);
      setManifests(colRes.items || []);
      setRecentDrivers(colRes.recentDrivers || []);
      onCountChange?.(scrapItems.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dados gerenciais de retornos.');
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    loadData();
  }, [loadData, syncTrigger]);

  // Effective date range based on preset
  const activeRange = useMemo<{ from: string; to: string; label: string; slug: string }>(() => {
    if (periodPreset === 'DIA') {
      const br = formatIsoDateBr(selectedDay) || selectedDay;
      return { from: selectedDay, to: selectedDay, label: `Dia ${br}`, slug: selectedDay };
    }
    if (periodPreset === 'HOJE') {
      return { from: todayIso, to: todayIso, label: `Hoje (${formatIsoDateBr(todayIso)})`, slug: todayIso };
    }
    if (periodPreset === '7D') {
      const from = isoDaysAgo(6);
      return {
        from,
        to: todayIso,
        label: `Últimos 7 dias (${formatIsoDateBr(from)} a ${formatIsoDateBr(todayIso)})`,
        slug: `${from}_a_${todayIso}`,
      };
    }
    if (periodPreset === 'MES') {
      const from = isoStartOfMonth();
      return {
        from,
        to: todayIso,
        label: `Este mês (${formatIsoDateBr(from)} a ${formatIsoDateBr(todayIso)})`,
        slug: `${from}_a_${todayIso}`,
      };
    }
    if (periodPreset === 'PERSONALIZADO') {
      return {
        from: dateFrom,
        to: dateTo,
        label: `${formatIsoDateBr(dateFrom) || 'Início'} a ${formatIsoDateBr(dateTo) || 'Hoje'}`,
        slug: `${dateFrom || 'inicio'}_a_${dateTo || todayIso}`,
      };
    }
    return { from: '', to: '', label: 'Todo o período', slug: 'completo' };
  }, [periodPreset, selectedDay, todayIso, dateFrom, dateTo]);

  const inActiveRange = useCallback(
    (isoDate?: string | null): boolean => {
      if (!activeRange.from && !activeRange.to) return true;
      const d = String(isoDate || '').slice(0, 10);
      if (!d) return false;
      if (activeRange.from && d < activeRange.from) return false;
      if (activeRange.to && d > activeRange.to) return false;
      return true;
    },
    [activeRange]
  );

  // Available CDDs from catalogs + equipments
  const cddOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of catalogs) {
      if (c.catalog_type === 'CDD' && c.is_active) set.add(c.name);
    }
    for (const eq of returnEquipments) {
      if (eq.cdd?.trim()) set.add(eq.cdd.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalogs, returnEquipments]);

  const availableMtfDates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const eq of returnEquipments) {
      const d = String(eq.nf_retorno_date || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        counts.set(d, (counts.get(d) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, count]) => ({ date, count }));
  }, [returnEquipments]);

  // Base equipments filtered by CDD, Stage, MTF Send Date & search
  const filteredReturnEquipments = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const effectiveTo = mtfDateTo || mtfDateFrom;
    return returnEquipments.filter((eq) => {
      if (cddFilter !== 'TODOS' && (eq.cdd || '').trim() !== cddFilter) return false;
      if (stageFilter !== 'TODOS' && getEquipmentNfRetornoStage(eq) !== stageFilter) return false;
      if (mtfDateFrom || mtfDateTo) {
        const sentIso = String(eq.nf_retorno_date || '').slice(0, 10);
        if (!sentIso) return false;
        if (mtfDateFrom && sentIso < mtfDateFrom) return false;
        if (effectiveTo && sentIso > effectiveTo) return false;
      }
      if (q) {
        const hay = [
          eq.rg,
          eq.etiqueta,
          eq.modelo,
          eq.logomarca,
          eq.cdd,
          eq.status,
          eq.nf_retorno_num,
          eq.nf_armazenagem_num,
          eq.nf_retorno_access_key,
          eq.nf_retorno_collected_by,
          eq.nf_retorno_driver_cpf,
          eq.nf_retorno_truck_plate,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [returnEquipments, cddFilter, stageFilter, mtfDateFrom, mtfDateTo, searchText]);

  // Manifests filtered by date range, CDD, and search
  const filteredManifests = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return manifests.filter((m) => {
      if (!inActiveRange(m.collection_date)) return false;
      if (cddFilter !== 'TODOS') {
        const hasCdd = m.items.some((it) => (it.cdd || '').trim() === cddFilter);
        if (!hasCdd) return false;
      }
      if (q) {
        const hay = [
          m.manifest_code,
          m.driver_name,
          m.driver_cpf,
          m.truck_plate,
          m.trailer_plate,
          m.carrier_name,
          m.checker_name,
          m.notes,
          ...m.items.flatMap((it) => [it.equipment_rg, it.etiqueta, it.modelo, it.logomarca, it.nf_retorno_num]),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [manifests, inActiveRange, cddFilter, searchText]);

  // Set of RGs already covered by formal manifests (so we can spot loose collected equipments)
  const manifestedRgDateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of manifests) {
      for (const it of m.items) {
        set.add(`${it.equipment_rg.toUpperCase()}::${m.collection_date}`);
        set.add(it.equipment_rg.toUpperCase());
      }
    }
    return set;
  }, [manifests]);

  // Equipments marked "Recolhido" in the active date range WITHOUT a formal Romaneio
  const unassignedCollectedInRange = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return returnEquipments.filter((eq) => {
      if (getEquipmentNfRetornoStage(eq) !== 'RECOLHIDO') return false;
      if (eq.nf_retorno_collection_id) return false;
      if (manifestedRgDateKeys.has(eq.rg.toUpperCase())) return false;
      if (!inActiveRange(eq.nf_retorno_collected_date)) return false;
      if (cddFilter !== 'TODOS' && (eq.cdd || '').trim() !== cddFilter) return false;
      if (q) {
        const hay = [
          eq.rg,
          eq.modelo,
          eq.logomarca,
          eq.nf_retorno_num,
          eq.nf_retorno_collected_by,
          eq.nf_retorno_driver_cpf,
          eq.nf_retorno_truck_plate,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [returnEquipments, manifestedRgDateKeys, inActiveRange, cddFilter, searchText]);

  // Managerial KPIs (respecting CDD filter)
  const kpis = useMemo(() => {
    const scoped =
      cddFilter === 'TODOS'
        ? returnEquipments
        : returnEquipments.filter((eq) => (eq.cdd || '').trim() === cddFilter);
    let aguardandoNf = 0;
    let semNfArmazenagem = 0;
    let nfEnviada = 0;
    let recolhidosTotal = 0;
    let recolhidosPeriodo = 0;

    for (const eq of scoped) {
      const st = getEquipmentNfRetornoStage(eq);
      if (st === 'PENDENTE') aguardandoNf += 1;
      else if (st === 'SEM_NF_ARMAZENAGEM') semNfArmazenagem += 1;
      else if (st === 'ENVIADA_MTF') nfEnviada += 1;
      else {
        recolhidosTotal += 1;
        if (inActiveRange(eq.nf_retorno_collected_date)) {
          recolhidosPeriodo += 1;
        }
      }
    }

    const unitsInManifests = filteredManifests.reduce((acc, m) => acc + m.items.length, 0);
    return {
      total: scoped.length,
      aguardandoNf,
      semNfArmazenagem,
      nfEnviada,
      recolhidosTotal,
      recolhidosPeriodo: Math.max(recolhidosPeriodo, unitsInManifests + unassignedCollectedInRange.length),
      manifestsCount: filteredManifests.length,
      unitsInManifests,
    };
  }, [returnEquipments, cddFilter, inActiveRange, filteredManifests, unassignedCollectedInRange]);

  // Daily pickup timeline (grouping manifests + loose pickups by date)
  const dailyTimeline = useMemo(() => {
    const map = new Map<
      string,
      {
        date: string;
        manifests: ReturnCollectionManifest[];
        loose: Equipment[];
        totalUnits: number;
        drivers: Set<string>;
        plates: Set<string>;
      }
    >();

    const ensure = (date: string) => {
      const k = date || 'Sem data';
      let cur = map.get(k);
      if (!cur) {
        cur = { date: k, manifests: [], loose: [], totalUnits: 0, drivers: new Set(), plates: new Set() };
        map.set(k, cur);
      }
      return cur;
    };

    for (const m of filteredManifests) {
      const row = ensure(m.collection_date);
      row.manifests.push(m);
      row.totalUnits += m.items.length;
      if (m.driver_name) row.drivers.add(m.driver_name);
      const pl = [m.truck_plate, m.trailer_plate].filter(Boolean).join(' / ');
      if (pl) row.plates.add(pl);
    }

    for (const eq of unassignedCollectedInRange) {
      const dt = (eq.nf_retorno_collected_date || '').slice(0, 10) || 'Sem data';
      const row = ensure(dt);
      row.loose.push(eq);
      row.totalUnits += 1;
      if (eq.nf_retorno_collected_by) row.drivers.add(eq.nf_retorno_collected_by);
      if (eq.nf_retorno_truck_plate) row.plates.add(eq.nf_retorno_truck_plate);
    }

    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filteredManifests, unassignedCollectedInRange]);

  // CDD breakdown & Model breakdown
  const breakdowns = useMemo(() => {
    const cddMap = new Map<string, { cdd: string; pend: number; env: number; col: number; total: number }>();
    const modelMap = new Map<string, { label: string; pend: number; env: number; col: number; total: number }>();

    for (const eq of returnEquipments) {
      if (cddFilter !== 'TODOS' && (eq.cdd || '').trim() !== cddFilter) continue;
      const st = getEquipmentNfRetornoStage(eq);
      const cddKey = (eq.cdd || 'Sem CDD').trim();
      const c = cddMap.get(cddKey) || { cdd: cddKey, pend: 0, env: 0, col: 0, total: 0 };
      if (st === 'PENDENTE' || st === 'SEM_NF_ARMAZENAGEM') c.pend += 1;
      else if (st === 'ENVIADA_MTF') c.env += 1;
      else c.col += 1;
      c.total += 1;
      cddMap.set(cddKey, c);

      const mKey = (eq.modelo || 'Modelo não informado').trim();
      const m = modelMap.get(mKey) || { label: mKey, pend: 0, env: 0, col: 0, total: 0 };
      if (st === 'PENDENTE' || st === 'SEM_NF_ARMAZENAGEM') m.pend += 1;
      else if (st === 'ENVIADA_MTF') m.env += 1;
      else m.col += 1;
      m.total += 1;
      modelMap.set(mKey, m);
    }

    return {
      byCdd: Array.from(cddMap.values()).sort((a, b) => b.total - a.total),
      byModel: Array.from(modelMap.values()).sort((a, b) => b.total - a.total).slice(0, 12),
    };
  }, [returnEquipments, cddFilter]);

  const openNewManifest = (rgs?: string[], presetDate?: string) => {
    setEditingManifest(null);
    setModalInitialRgs(rgs);
    setModalInitialDate(presetDate || (periodPreset === 'DIA' ? selectedDay : todayIso));
    setModalOpen(true);
  };

  const openEditManifest = (manifest: ReturnCollectionManifest) => {
    setEditingManifest(manifest);
    setModalInitialRgs(undefined);
    setModalInitialDate(undefined);
    setModalOpen(true);
  };

  const handleDeleteManifest = async (id: number) => {
    try {
      await apiFetch(`/api/fiscal/return-collections/${id}?revert_collected=${revertOnDelete ? '1' : '0'}`, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      setRevertOnDelete(false);
      setFeedback('Romaneio removido com sucesso.');
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover romaneio.');
    }
  };

  const handleExportPeriodPdf = () => {
    exportDailyCollectionsReportPdf({
      title:
        periodPreset === 'DIA'
          ? `RECOLHIMENTOS DE NF DE RETORNO — ${formatIsoDateBr(selectedDay)}`
          : 'RELATÓRIO GERENCIAL DE RECOLHIMENTOS — NF DE RETORNO',
      periodLabel: activeRange.label,
      manifests: filteredManifests,
      unassignedCollected: unassignedCollectedInRange,
      company,
      fileSlug: activeRange.slug,
    });
  };

  const handleExportSingleDayPdf = (day: (typeof dailyTimeline)[number]) => {
    exportDailyCollectionsReportPdf({
      title: `RECOLHIMENTOS DE NF DE RETORNO — ${formatIsoDateBr(day.date) || day.date}`,
      periodLabel: `Dia ${formatIsoDateBr(day.date) || day.date}`,
      manifests: day.manifests,
      unassignedCollected: day.loose,
      company,
      fileSlug: day.date,
    });
  };

  const handleExportExcel = () => {
    exportReturnManagerExcel({
      periodLabel: activeRange.label,
      equipments: filteredReturnEquipments,
      manifests: filteredManifests,
      company,
      fileSlug: activeRange.slug,
    });
  };

  const selectedEquipmentsInBase = useMemo(() => {
    const set = new Set(selectedRgs);
    return returnEquipments.filter((eq) => set.has(eq.rg));
  }, [returnEquipments, selectedRgs]);

  const handleExportFilteredBaseExcel = () => {
    if (filteredReturnEquipments.length === 0) return;
    const isSemArm = stageFilter === 'SEM_NF_ARMAZENAGEM';
    exportReturnEquipmentsExcel({
      equipments: filteredReturnEquipments,
      mode: isSemArm ? 'SEM_NF_ARMAZENAGEM' : 'AUTO',
      filePrefix: isSemArm
        ? 'Sem_NF_Armazenagem'
        : stageFilter === 'ENVIADA_MTF'
          ? 'Enviado_MTF'
          : stageFilter === 'PENDENTE'
            ? 'Aguardando_NF'
            : stageFilter === 'RECOLHIDO'
              ? 'Recolhidos_MTF'
              : 'Filtro_Retornos_NF',
    });
  };

  const handleExportSelectedBaseExcel = () => {
    if (selectedEquipmentsInBase.length === 0) return;
    exportReturnEquipmentsExcel({
      equipments: selectedEquipmentsInBase,
      mode: stageFilter === 'SEM_NF_ARMAZENAGEM' ? 'SEM_NF_ARMAZENAGEM' : 'AUTO',
      filePrefix:
        stageFilter === 'SEM_NF_ARMAZENAGEM'
          ? 'Selecionados_Sem_NF_Armazenagem'
          : 'Selecionados_Retornos_NF',
    });
  };

  const openQuickNfModal = (
    rgs: string[],
    existingEq?: Equipment | null,
    presetStage?: NfRetornoStage
  ) => {
    const today = getTodayIsoSp();
    setQuickNfError('');
    setQuickNfRgs(rgs);
    if (existingEq) {
      const currentStage = getEquipmentNfRetornoStage(existingEq);
      setQuickNfStage(
        presetStage || (currentStage === 'PENDENTE' ? 'ENVIADA_MTF' : currentStage)
      );
      setQuickNfNumber(existingEq.nf_retorno_num || '');
      setQuickNfSentDate((existingEq.nf_retorno_date || '').slice(0, 10) || today);
      setQuickNfCollectedDate(
        (existingEq.nf_retorno_collected_date || '').slice(0, 10) || today
      );
      setQuickNfCollectedBy(existingEq.nf_retorno_collected_by || '');
      setQuickNfNotes(
        existingEq.nf_retorno_collected_notes || existingEq.nf_retorno_notes || ''
      );
    } else {
      setQuickNfStage(presetStage || 'ENVIADA_MTF');
      setQuickNfNumber('');
      setQuickNfSentDate(today);
      setQuickNfCollectedDate(today);
      setQuickNfCollectedBy('');
      setQuickNfNotes('');
    }
    setQuickNfRecordExit(false);
  };

  const handleQuickMarkSemNfArmazenagem = async (rgs: string[]) => {
    if (rgs.length === 0 || quickNfSaving) return;
    setQuickNfSaving(true);
    setError('');
    try {
      await apiFetch('/api/equipments/quick-nf-retorno', {
        method: 'POST',
        body: JSON.stringify({
          rgs,
          stage: 'SEM_NF_ARMAZENAGEM',
          marked: false,
        }),
      });
      setSelectedRgs([]);
      setFeedback(`${rgs.length} equipamento(s) marcado(s) como Sem NF de Armazenagem.`);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao marcar Sem NF de Armazenagem.'
      );
    } finally {
      setQuickNfSaving(false);
    }
  };

  const handleQuickNfSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNfRgs || quickNfRgs.length === 0) return;
    setQuickNfSaving(true);
    setQuickNfError('');
    try {
      const isNoNfStage =
        quickNfStage === 'PENDENTE' || quickNfStage === 'SEM_NF_ARMAZENAGEM';
      await apiFetch('/api/equipments/quick-nf-retorno', {
        method: 'POST',
        body: JSON.stringify({
          rgs: quickNfRgs,
          stage: quickNfStage,
          marked: !isNoNfStage,
          nf_number: isNoNfStage ? '' : quickNfNumber.trim(),
          sent_date: isNoNfStage ? '' : quickNfSentDate,
          issue_date: isNoNfStage ? '' : quickNfSentDate,
          collected_date: quickNfStage === 'RECOLHIDO' ? quickNfCollectedDate : '',
          collected_by: quickNfStage === 'RECOLHIDO' ? quickNfCollectedBy.trim() : '',
          collected_notes: quickNfStage === 'RECOLHIDO' ? quickNfNotes.trim() : '',
          notes: quickNfNotes.trim(),
          record_exit: quickNfStage === 'RECOLHIDO' && quickNfRecordExit,
        }),
      });
      const count = quickNfRgs.length;
      const msg =
        quickNfStage === 'RECOLHIDO'
          ? `${count} equipamento(s) marcado(s) como Recolhido pela Metalfrio.`
          : quickNfStage === 'ENVIADA_MTF'
            ? `Enviado p/ MTF salvo (${quickNfNumber.trim() ? `#${quickNfNumber.trim()} · ` : ''}${formatIsoDateBr(quickNfSentDate) || 'enviado'}) para ${count} equipamento(s).`
            : quickNfStage === 'SEM_NF_ARMAZENAGEM'
              ? `${count} equipamento(s) marcado(s) como Sem NF de Armazenagem.`
              : `${count} equipamento(s) retornado(s) para Aguardando NF.`;
      setQuickNfRgs(null);
      if (count > 1) setSelectedRgs([]);
      setFeedback(msg);
      await loadData();
      onDataChanged?.();
    } catch (err) {
      setQuickNfError(
        err instanceof Error ? err.message : 'Erro ao atualizar NF de Retorno.'
      );
    } finally {
      setQuickNfSaving(false);
    }
  };

  const toggleSelectRg = (rg: string) => {
    setSelectedRgs((prev) => (prev.includes(rg) ? prev.filter((x) => x !== rg) : [...prev, rg]));
  };

  const selectAllReadyInBase = () => {
    const rgs = filteredReturnEquipments
      .filter((eq) => getEquipmentNfRetornoStage(eq) === 'ENVIADA_MTF')
      .map((eq) => eq.rg);
    setSelectedRgs(rgs);
  };

  const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            Retornos de NF · Painel Gerencial
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Controle gerencial de devoluções Metalfrio, romaneios com dados do motorista/caminhão, PDF para assinatura e relatórios por dia.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>

          <button
            type="button"
            onClick={handleExportPeriodPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            <span>Relatório Coletas (PDF)</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Excel Gerencial</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('CONFERIR_LOTE')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'CONFERIR_LOTE'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'border border-amber-300 dark:border-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 text-amber-800 dark:text-amber-200'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>Conferir RGs em Lote</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => openNewManifest()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Coleta / Romaneio</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="underline text-[11px]">
            Fechar
          </button>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')} className="underline text-[11px]">
            Fechar
          </button>
        </div>
      )}

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStageFilter('TODOS');
            setSubTab('BASE');
          }}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Base de Retornos
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis.total}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Sucatas, retidos e retornos
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStageFilter('PENDENTE');
            setSubTab('BASE');
          }}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-amber-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
            Aguardando NF
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.aguardandoNf}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {pct(kpis.aguardandoNf, kpis.total)}%
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Sem NF vinculada/enviada
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStageFilter('SEM_NF_ARMAZENAGEM');
            setSubTab('BASE');
          }}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-rose-300 dark:hover:border-rose-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
            Sem NF Armazenagem
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-rose-800 dark:text-rose-300">
              {kpis.semNfArmazenagem}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {pct(kpis.semNfArmazenagem, kpis.total)}%
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Filtrar e baixar Excel
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStageFilter('ENVIADA_MTF');
            setSubTab('BASE');
          }}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
            NF Enviada · P/ Coleta
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.nfEnviada}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {pct(kpis.nfEnviada, kpis.total)}%
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Prontos para carregar
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('COLETAS')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            Recolhidos no Período
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.recolhidosPeriodo}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              de {kpis.recolhidosTotal} geral
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {activeRange.label}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('COLETAS')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-3.5 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Romaneios Registrados
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {kpis.manifestsCount}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {kpis.unitsInManifests} un.
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Coletas com motorista/placa
          </div>
        </button>
      </div>

      {/* Navigation Tabs + Period & Search Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
          {/* Sub-tabs */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setSubTab('DASHBOARD')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'DASHBOARD'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Visão Gerencial
            </button>
            <button
              type="button"
              onClick={() => setSubTab('COLETAS')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'COLETAS'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Coletas & Romaneios ({filteredManifests.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('BASE')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'BASE'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Base de Retornos ({filteredReturnEquipments.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('CONFERIR_LOTE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === 'CONFERIR_LOTE'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/40'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Conferir RGs em Lote</span>
            </button>
          </div>

          {/* Period presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'DIA', label: 'Dia Específico' },
                { id: 'HOJE', label: 'Hoje' },
                { id: '7D', label: '7 dias' },
                { id: 'MES', label: 'Este mês' },
                { id: 'PERSONALIZADO', label: 'Período' },
                { id: 'TODOS', label: 'Tudo' },
              ] as Array<{ id: PeriodPreset; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodPreset(p.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  periodPreset === p.id
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filter Inputs Row */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          {periodPreset === 'DIA' && (
            <div className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {periodPreset === 'PERSONALIZADO' && (
            <div className="inline-flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <span className="text-xs text-slate-400">até</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <select
            value={cddFilter}
            onChange={(e) => setCddFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
          >
            <option value="TODOS">Todos os CDDs</option>
            {cddOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {(subTab === 'BASE' || subTab === 'DASHBOARD') && (
            <select
              value={stageFilter}
              onChange={(e) => {
                const val = e.target.value as 'TODOS' | NfRetornoStage;
                setStageFilter(val);
                if (val !== 'TODOS' && subTab !== 'BASE') {
                  setSubTab('BASE');
                }
              }}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border bg-white dark:bg-slate-950 ${
                stageFilter === 'SEM_NF_ARMAZENAGEM'
                  ? 'border-rose-400 text-rose-800 dark:text-rose-300'
                  : stageFilter === 'ENVIADA_MTF'
                    ? 'border-blue-400 text-blue-800 dark:text-blue-300'
                    : stageFilter === 'RECOLHIDO'
                      ? 'border-emerald-400 text-emerald-800 dark:text-emerald-300'
                      : stageFilter === 'PENDENTE'
                        ? 'border-amber-400 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="TODOS">Todas as etapas</option>
              <option value="PENDENTE">Aguardando NF</option>
              <option value="SEM_NF_ARMAZENAGEM">Sem NF de Armazenagem</option>
              <option value="ENVIADA_MTF">NF Enviada · P/ Coleta</option>
              <option value="RECOLHIDO">Recolhido</option>
            </select>
          )}

          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Buscar motorista, CPF, placa, romaneio, RG, modelo ou NF..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
        </div>

        {/* Filter by NF Retorno MTF Send Date */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Data Envio NF p/ MTF:
          </span>

          {availableMtfDates.length > 0 && (
            <select
              value={mtfDateFrom && !mtfDateTo ? mtfDateFrom : ''}
              onChange={(e) => {
                setMtfDateFrom(e.target.value);
                setMtfDateTo('');
                if (e.target.value && subTab !== 'BASE') {
                  setStageFilter('ENVIADA_MTF');
                  setSubTab('BASE');
                }
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            >
              <option value="">Todas as datas de envio...</option>
              {availableMtfDates.map((d) => (
                <option key={d.date} value={d.date}>
                  {formatIsoDateBr(d.date)} ({d.count} {d.count === 1 ? 'item' : 'itens'})
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex items-center gap-1.5">
            <input
              type="date"
              value={mtfDateFrom}
              onChange={(e) => {
                setMtfDateFrom(e.target.value);
                if (e.target.value && subTab !== 'BASE') setSubTab('BASE');
              }}
              title="Data exata de envio p/ MTF (ou início do período)"
              className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-950 ${
                mtfDateFrom
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
              }`}
            />
            <span className="text-[11px] text-slate-400">até</span>
            <input
              type="date"
              value={mtfDateTo}
              onChange={(e) => {
                setMtfDateTo(e.target.value);
                if (e.target.value && subTab !== 'BASE') setSubTab('BASE');
              }}
              title="Fim do período (opcional — deixe em branco para filtrar apenas o dia ao lado)"
              className={`px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-950 ${
                mtfDateTo
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
              }`}
            />
          </div>

          {(mtfDateFrom || mtfDateTo) && (
            <button
              type="button"
              onClick={() => {
                setMtfDateFrom('');
                setMtfDateTo('');
              }}
              className="px-2 py-1.5 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
            >
              Limpar data MTF
            </button>
          )}
        </div>
      </div>

      {/* ================================================================ */}
      {/* TAB 1: VISÃO GERENCIAL                                           */}
      {/* ================================================================ */}
      {subTab === 'DASHBOARD' && (
        <div className="space-y-4">
          {/* Funnel bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                Funil de Evolução das NFs de Retorno
              </h3>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Total acompanhado: <strong className="text-slate-800 dark:text-slate-200">{kpis.total}</strong> equipamentos
              </div>
            </div>

            <div className="h-3.5 w-full rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 flex">
              {kpis.total > 0 && (
                <>
                  <div
                    style={{ width: `${(kpis.aguardandoNf / kpis.total) * 100}%` }}
                    className="bg-amber-500 transition-all"
                    title={`Aguardando NF: ${kpis.aguardandoNf}`}
                  />
                  <div
                    style={{ width: `${(kpis.semNfArmazenagem / kpis.total) * 100}%` }}
                    className="bg-rose-500 transition-all"
                    title={`Sem NF de Armazenagem: ${kpis.semNfArmazenagem}`}
                  />
                  <div
                    style={{ width: `${(kpis.nfEnviada / kpis.total) * 100}%` }}
                    className="bg-blue-600 transition-all"
                    title={`NF Enviada · P/ Coleta: ${kpis.nfEnviada}`}
                  />
                  <div
                    style={{ width: `${(kpis.recolhidosTotal / kpis.total) * 100}%` }}
                    className="bg-emerald-600 transition-all"
                    title={`Recolhido: ${kpis.recolhidosTotal}`}
                  />
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>
                <strong className="text-amber-700 dark:text-amber-400">{kpis.aguardandoNf}</strong> Aguardando NF ({pct(kpis.aguardandoNf, kpis.total)}%)
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span>
                <strong className="text-rose-700 dark:text-rose-400">{kpis.semNfArmazenagem}</strong> Sem NF Armazenagem ({pct(kpis.semNfArmazenagem, kpis.total)}%)
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span>
                <strong className="text-blue-700 dark:text-blue-400">{kpis.nfEnviada}</strong> NF Enviada / Aguardando Coleta ({pct(kpis.nfEnviada, kpis.total)}%)
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span>
                <strong className="text-emerald-700 dark:text-emerald-400">{kpis.recolhidosTotal}</strong> Recolhidos ({pct(kpis.recolhidosTotal, kpis.total)}%)
              </span>
            </div>
          </div>

          {/* Daily Collections Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                  Recolhimentos por Dia ({activeRange.label})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Clique em "PDF do Dia" para baixar o relatório consolidado daquele dia com motorista, CPF, placas e equipamentos.
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => openNewManifest()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Registrar Coleta</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Data</th>
                    <th className="px-4 py-2.5 text-right">Romaneios</th>
                    <th className="px-4 py-2.5">Motorista(s)</th>
                    <th className="px-4 py-2.5">Placa(s)</th>
                    <th className="px-4 py-2.5 text-right">Equipamentos</th>
                    <th className="px-4 py-2.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {dailyTimeline.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                        Nenhum recolhimento registrado neste período. Use <strong>Nova Coleta / Romaneio</strong> para registrar a saída de um caminhão.
                      </td>
                    </tr>
                  ) : (
                    dailyTimeline.map((day) => (
                      <tr key={day.date} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {formatIsoDateBr(day.date) || day.date}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {day.manifests.length}
                          {day.loose.length > 0 && (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 ml-1">
                              (+{day.loose.length} avulso)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                          {day.drivers.size > 0 ? Array.from(day.drivers).join(', ') : '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {day.plates.size > 0 ? Array.from(day.plates).join(' · ') : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {day.totalUnits}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (/^\d{4}-\d{2}-\d{2}$/.test(day.date)) {
                                  setPeriodPreset('DIA');
                                  setSelectedDay(day.date);
                                }
                                setSubTab('COLETAS');
                              }}
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                            >
                              Ver Dia
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportSingleDayPdf(day)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 text-[11px] font-semibold"
                            >
                              <Download className="w-3 h-3" />
                              <span>PDF do Dia</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2-Column Managerial Breakdowns: CDD & Models */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                  Situação de Retornos por CDD
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2">CDD</th>
                      <th className="px-3 py-2 text-right">Aguard. NF</th>
                      <th className="px-3 py-2 text-right">NF Enviada</th>
                      <th className="px-3 py-2 text-right">Recolhido</th>
                      <th className="px-4 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 tabular-nums">
                    {breakdowns.byCdd.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          Sem dados para exibir.
                        </td>
                      </tr>
                    ) : (
                      breakdowns.byCdd.map((r) => (
                        <tr key={r.cdd} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2 font-medium text-slate-800 dark:text-slate-200">{r.cdd}</td>
                          <td className="px-3 py-2 text-right font-mono text-amber-700 dark:text-amber-400">{r.pend}</td>
                          <td className="px-3 py-2 text-right font-mono text-blue-700 dark:text-blue-400">{r.env}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700 dark:text-emerald-400">{r.col}</td>
                          <td className="px-4 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100">{r.total}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                  Principais Modelos na Base de Retornos
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2">Modelo</th>
                      <th className="px-3 py-2 text-right">Aguard. NF</th>
                      <th className="px-3 py-2 text-right">P/ Coleta</th>
                      <th className="px-3 py-2 text-right">Recolhido</th>
                      <th className="px-4 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 tabular-nums">
                    {breakdowns.byModel.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          Sem dados para exibir.
                        </td>
                      </tr>
                    ) : (
                      breakdowns.byModel.map((r) => (
                        <tr key={r.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2 font-medium text-slate-800 dark:text-slate-200">{r.label}</td>
                          <td className="px-3 py-2 text-right font-mono text-amber-700 dark:text-amber-400">{r.pend}</td>
                          <td className="px-3 py-2 text-right font-mono text-blue-700 dark:text-blue-400">{r.env}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700 dark:text-emerald-400">{r.col}</td>
                          <td className="px-4 py-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100">{r.total}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: COLETAS & ROMANEIOS (MOTORISTA / CPF / PLACAS / PDF)      */}
      {/* ================================================================ */}
      {subTab === 'COLETAS' && (
        <div className="space-y-3">
          {/* Period summary strip */}
          <div className="bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <strong className="text-slate-900 dark:text-slate-100">{activeRange.label}</strong>
              <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
              <span>{filteredManifests.length} romaneio(s)</span>
              <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
              <span>
                {filteredManifests.reduce((s, m) => s + m.items.length, 0) + unassignedCollectedInRange.length}{' '}
                equipamento(s) recolhido(s)
              </span>
            </div>
            <button
              type="button"
              onClick={handleExportPeriodPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 text-xs font-semibold whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Baixar Relatório PDF ({periodPreset === 'DIA' ? formatIsoDateBr(selectedDay) : 'Período'})</span>
            </button>
          </div>

          {/* Registered Manifests List */}
          {filteredManifests.length === 0 && unassignedCollectedInRange.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <Truck className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhum romaneio ou recolhimento encontrado para {activeRange.label}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Registre um novo romaneio informando data, motorista, CPF, placas do caminhão e os equipamentos recolhidos para emitir o PDF de assinatura.
              </p>
              {canManage && (
                <button
                  type="button"
                  onClick={() => openNewManifest()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Criar Primeiro Romaneio</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredManifests.map((m) => {
                const isExpanded = Boolean(expandedManifestIds[m.id]);
                const plates = [m.truck_plate, m.trailer_plate].filter(Boolean).join(' / ');
                const uniqueNfs = Array.from(new Set(m.items.map((i) => i.nf_retorno_num).filter(Boolean)));

                return (
                  <div
                    key={m.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                  >
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            {m.manifest_code}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {m.driver_name}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono tabular-nums text-xs font-semibold text-blue-700 dark:text-blue-400">
                            {m.items.length} {m.items.length === 1 ? 'equipamento' : 'equipamentos'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>
                            Data: <strong className="text-slate-700 dark:text-slate-300">{formatIsoDateBr(m.collection_date)}</strong>
                            {m.departure_time ? ` às ${m.departure_time}` : ''}
                          </span>
                          <span>·</span>
                          <span>
                            CPF: <strong className="font-mono text-slate-700 dark:text-slate-300">{m.driver_cpf || 'Não informado'}</strong>
                          </span>
                          <span>·</span>
                          <span>
                            Placa(s): <strong className="font-mono text-slate-700 dark:text-slate-300">{plates || 'Não informada'}</strong>
                          </span>
                          {m.carrier_name && (
                            <>
                              <span>·</span>
                              <span>Transp.: {m.carrier_name}</span>
                            </>
                          )}
                          {m.checker_name && (
                            <>
                              <span>·</span>
                              <span>Conferente: {m.checker_name}</span>
                            </>
                          )}
                        </div>

                        {uniqueNfs.length > 0 && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                            NFs de Retorno: {uniqueNfs.map((n) => `#${n}`).join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => exportDriverSignatureManifestPdf(m, company)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>PDF p/ Motorista Assinar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedManifestIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{isExpanded ? 'Ocultar itens' : 'Ver itens'}</span>
                        </button>

                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditManifest(m)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                              title="Editar romaneio"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(confirmDeleteId === m.id ? null : m.id);
                                setRevertOnDelete(false);
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-300 dark:hover:border-red-800"
                              title="Excluir romaneio"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Inline Delete Confirmation */}
                    {confirmDeleteId === m.id && (
                      <div className="px-4 py-3 bg-red-50/90 dark:bg-red-950/30 border-t border-red-200 dark:border-red-900/60 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 text-xs text-red-800 dark:text-red-200">
                          <div className="font-semibold">
                            Confirmar exclusão do romaneio {m.manifest_code}?
                          </div>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={revertOnDelete}
                              onChange={(e) => setRevertOnDelete(e.target.checked)}
                              className="rounded border-red-300 text-red-600"
                            />
                            <span>Também reverter o status dos equipamentos de "Recolhido" para "NF Enviada / Pendente"</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteManifest(m.id)}
                            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                          >
                            Confirmar Exclusão
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Expanded Items Table */}
                    {isExpanded && (
                      <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            <tr>
                              <th className="px-4 py-2 w-10 text-center">#</th>
                              <th className="px-3 py-2">RG</th>
                              <th className="px-3 py-2">Etiqueta</th>
                              <th className="px-3 py-2">Modelo</th>
                              <th className="px-3 py-2">Logomarca</th>
                              <th className="px-3 py-2">CDD</th>
                              <th className="px-3 py-2">NF Retorno</th>
                              <th className="px-4 py-2">Chave de Acesso</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {m.items.map((it, idx) => (
                              <tr key={it.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                <td className="px-4 py-1.5 text-center font-mono text-[11px] text-slate-400">
                                  {idx + 1}
                                </td>
                                <td className="px-3 py-1.5 font-mono font-semibold whitespace-nowrap">
                                  {onOpenEquipment ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenEquipment(it.equipment_rg)}
                                      className="text-blue-700 dark:text-blue-400 hover:underline"
                                    >
                                      {it.equipment_rg}
                                    </button>
                                  ) : (
                                    it.equipment_rg
                                  )}
                                </td>
                                <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {it.etiqueta || '—'}
                                </td>
                                <td className="px-3 py-1.5 text-slate-800 dark:text-slate-200">
                                  {it.modelo || '—'}
                                </td>
                                <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">
                                  {it.logomarca || '—'}
                                </td>
                                <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {it.cdd || '—'}
                                </td>
                                <td className="px-3 py-1.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {it.nf_retorno_num ? `#${it.nf_retorno_num}` : 'Sem NF'}
                                </td>
                                <td className="px-4 py-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {it.nf_retorno_access_key || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Loose collected equipments without formal Romaneio */}
              {unassignedCollectedInRange.length > 0 && (
                <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Recolhidos avulsos sem romaneio formal ({unassignedCollectedInRange.length})
                      </div>
                      <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                        Equipamentos marcados como recolhidos direto na ficha, mas ainda sem registro de CPF/placa em romaneio.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const first = unassignedCollectedInRange[0];
                          const adhoc = buildAdHocManifestFromEquipments(
                            (first.nf_retorno_collected_date || todayIso).slice(0, 10),
                            first.nf_retorno_collected_by || 'Motorista não informado',
                            first.nf_retorno_driver_cpf || '',
                            first.nf_retorno_truck_plate || '',
                            '',
                            user.full_name,
                            unassignedCollectedInRange
                          );
                          exportDriverSignatureManifestPdf(adhoc, company);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100/60 whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>Gerar PDF p/ Assinar</span>
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() =>
                            openNewManifest(
                              unassignedCollectedInRange.map((e) => e.rg),
                              (unassignedCollectedInRange[0]?.nf_retorno_collected_date || todayIso).slice(0, 10)
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Formalizar Romaneio</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: BASE COMPLETA DE RETORNOS + SELEÇÃO P/ ROMANEIO           */}
      {/* ================================================================ */}
      {subTab === 'BASE' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              Exibindo <strong>{filteredReturnEquipments.length}</strong> equipamento(s)
              {selectedRgs.length > 0 && (
                <>
                  <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
                  <strong className="text-blue-700 dark:text-blue-400">{selectedRgs.length} selecionado(s)</strong>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {filteredReturnEquipments.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportFilteredBaseExcel}
                    title={
                      stageFilter === 'SEM_NF_ARMAZENAGEM'
                        ? 'Baixar planilha limpa com CDD, RG, Logo e Modelo dos equipamentos Sem NF de Armazenagem'
                        : 'Baixar planilha Excel do filtro atual'
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-950/60 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>
                      {stageFilter === 'SEM_NF_ARMAZENAGEM'
                        ? `Excel Sem NF Armaz. (${filteredReturnEquipments.length})`
                        : `Excel do Filtro (${filteredReturnEquipments.length})`}
                    </span>
                  </button>

                  {selectedRgs.length === 0 && (
                    <FiscalFilesDownloadMenu
                      rgs={filteredReturnEquipments.map((eq) => eq.rg)}
                      label={`Baixar XML/PDF Filtro (${filteredReturnEquipments.length})`}
                      defaultNfType="ALL"
                      variant="outline"
                      onSuccess={(msg) => {
                        setError('');
                        setFeedback(msg);
                      }}
                      onError={(msg) => setError(msg)}
                    />
                  )}
                </>
              )}

              <button
                type="button"
                onClick={selectAllReadyInBase}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Selecionar prontos p/ coleta
              </button>

              {selectedRgs.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedRgs([])}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Limpar seleção
                  </button>

                  <FiscalFilesDownloadMenu
                    rgs={selectedRgs}
                    label={`Baixar XML/PDF (${selectedRgs.length})`}
                    defaultNfType="ALL"
                    variant="primary"
                    onSuccess={(msg) => {
                      setError('');
                      setFeedback(msg);
                    }}
                    onError={(msg) => setError(msg)}
                  />

                  <button
                    type="button"
                    onClick={handleExportSelectedBaseExcel}
                    title="Baixar planilha Excel apenas dos equipamentos selecionados"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap shadow-xs"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel Selecionados ({selectedRgs.length})</span>
                  </button>

                  {canEditDates && (
                    <button
                      type="button"
                      onClick={() =>
                        openQuickNfModal(selectedRgs, null, 'ENVIADA_MTF')
                      }
                      title="Marcar selecionados como Enviado p/ MTF informando a data"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold whitespace-nowrap shadow-xs"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Enviado p/ MTF ({selectedRgs.length})</span>
                    </button>
                  )}

                  {canEditDates && (
                    <button
                      type="button"
                      disabled={quickNfSaving}
                      onClick={() => handleQuickMarkSemNfArmazenagem(selectedRgs)}
                      title="Marcar selecionados como Sem NF de Armazenagem"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold whitespace-nowrap shadow-xs disabled:opacity-50"
                    >
                      <FileX2 className="w-3.5 h-3.5" />
                      <span>Sem NF Armazenagem ({selectedRgs.length})</span>
                    </button>
                  )}

                  {canEditDates && (
                    <button
                      type="button"
                      onClick={() => setBatchDatesOpen(true)}
                      title="Alterar em lote a Data de Envio p/ MTF e/ou a Data de Recolha"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Alterar Datas ({selectedRgs.length})</span>
                    </button>
                  )}

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => openNewManifest(selectedRgs)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>Romaneio ({selectedRgs.length})</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5 w-9 text-center">
                    <input
                      type="checkbox"
                      checked={
                        filteredReturnEquipments.length > 0 &&
                        filteredReturnEquipments.every((eq) => selectedRgs.includes(eq.rg))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedRgs(filteredReturnEquipments.map((eq) => eq.rg));
                        } else {
                          setSelectedRgs([]);
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600"
                    />
                  </th>
                  <th className="px-3 py-2.5">RG</th>
                  <th className="px-3 py-2.5">Modelo</th>
                  <th className="px-3 py-2.5">Logomarca</th>
                  <th className="px-3 py-2.5">CDD</th>
                  <th className="px-3 py-2.5">Etapa</th>
                  <th className="px-3 py-2.5">NF Retorno</th>
                  <th className="px-3 py-2.5">Envio MTF</th>
                  <th className="px-3 py-2.5">Recolhimento / Motorista</th>
                  {canEditDates && <th className="px-3 py-2.5 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredReturnEquipments.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canEditDates ? 10 : 9}
                      className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                    >
                      Nenhum equipamento encontrado com os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  filteredReturnEquipments.map((eq) => {
                    const st = getEquipmentNfRetornoStage(eq);
                    const checked = selectedRgs.includes(eq.rg);
                    const stageColor =
                      st === 'RECOLHIDO'
                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                        : st === 'ENVIADA_MTF'
                          ? 'text-blue-700 dark:text-blue-400 font-semibold'
                          : st === 'SEM_NF_ARMAZENAGEM'
                            ? 'text-rose-700 dark:text-rose-400 font-bold'
                            : 'text-amber-700 dark:text-amber-400 font-medium';
                    return (
                      <tr
                        key={eq.rg}
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                          checked
                            ? 'bg-blue-50/50 dark:bg-blue-950/20'
                            : st === 'SEM_NF_ARMAZENAGEM'
                              ? 'bg-rose-50/35 dark:bg-rose-950/15'
                              : ''
                        }`}
                      >
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectRg(eq.rg)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {onOpenEquipment ? (
                              <button
                                type="button"
                                onClick={() => onOpenEquipment(eq.rg)}
                                className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                              >
                                {eq.rg}
                              </button>
                            ) : (
                              <span className="font-mono font-semibold">{eq.rg}</span>
                            )}
                            <FiscalPairBadge equipment={eq} />
                          </div>
                        </td>
                        <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{eq.modelo || '—'}</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{eq.logomarca || '—'}</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {eq.cdd || '—'}
                        </td>
                        <td className={`px-3 py-2 whitespace-nowrap ${stageColor}`}>
                          {st === 'SEM_NF_ARMAZENAGEM' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-[11px] font-bold text-rose-800 dark:text-rose-200">
                              <FileX2 className="w-3 h-3" />
                              {getNfRetornoStageLabel(st)}
                            </span>
                          ) : (
                            getNfRetornoStageLabel(st)
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {eq.nf_retorno_num ? `#${eq.nf_retorno_num}` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatIsoDateBr(eq.nf_retorno_date) || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                          {eq.nf_retorno_collected_date ? (
                            <div className="space-y-0.5">
                              <div className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                {formatIsoDateBr(eq.nf_retorno_collected_date)}
                                {eq.nf_retorno_truck_plate ? ` · ${eq.nf_retorno_truck_plate}` : ''}
                              </div>
                              {eq.nf_retorno_collected_by && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                                  {eq.nf_retorno_collected_by}
                                  {eq.nf_retorno_driver_cpf ? ` · ${eq.nf_retorno_driver_cpf}` : ''}
                                </div>
                              )}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        {canEditDates && (
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openQuickNfModal([eq.rg], eq)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 transition"
                              title="Marcar Enviado p/ MTF, Sem NF de Armazenagem ou Recolhido"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Editar NF</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 4: CONFERIR E EDITAR RGS EM LOTE (COM NF / SEM NF)           */}
      {/* ================================================================ */}
      {subTab === 'CONFERIR_LOTE' && (
        <BatchReturnNfCheckPanel
          rawText={batchRgText}
          onChangeRawText={setBatchRgText}
          allStockEquipments={
            allStockEquipments.length > 0 ? allStockEquipments : returnEquipments
          }
          canEditNf={canEditDates}
          canManageManifest={canManage}
          onOpenEquipment={onOpenEquipment}
          onOpenBatchDates={(rgs) => {
            setBatchDatesOverrideRgs(rgs);
            setBatchDatesOpen(true);
          }}
          onOpenManifest={(rgs) => openNewManifest(rgs)}
          onDataUpdated={async (msg) => {
            setFeedback(msg);
            await loadData();
            onDataChanged?.();
          }}
        />
      )}

      {/* Create / Edit Romaneio Modal */}
      <ReturnCollectionModal
        open={modalOpen}
        user={user}
        company={company}
        allEquipments={allStockEquipments.length > 0 ? allStockEquipments : returnEquipments}
        recentDrivers={recentDrivers}
        editingManifest={editingManifest}
        initialRgs={modalInitialRgs}
        initialDate={modalInitialDate}
        onClose={() => setModalOpen(false)}
        onSaved={async (saved) => {
          setModalOpen(false);
          setSelectedRgs([]);
          setFeedback(
            `Romaneio ${saved.manifest_code} salvo com ${saved.item_count} equipamento(s) · Motorista ${saved.driver_name}.`
          );
          await loadData();
          onDataChanged?.();
          if (subTab !== 'CONFERIR_LOTE') {
            setSubTab('COLETAS');
            setExpandedManifestIds((prev) => ({ ...prev, [saved.id]: true }));
          }
        }}
      />
      {/* Batch Return Dates Modal (Envio MTF / Recolha) */}
      <BatchReturnDatesModal
        open={batchDatesOpen}
        selectedRgs={batchDatesOverrideRgs ?? selectedRgs}
        onClose={() => {
          setBatchDatesOpen(false);
          setBatchDatesOverrideRgs(null);
        }}
        onSuccess={async ({ updatedCount, sentDateLabel, collectedDateLabel }) => {
          setBatchDatesOpen(false);
          setBatchDatesOverrideRgs(null);
          if (subTab !== 'CONFERIR_LOTE') {
            setSelectedRgs([]);
          }
          const parts = [sentDateLabel, collectedDateLabel].filter(Boolean).join(' · ');
          setFeedback(
            `Datas atualizadas em lote para ${updatedCount} equipamento(s)${parts ? ` (${parts})` : ''}.`
          );
          await loadData();
          onDataChanged?.();
        }}
      />

      {/* Quick NF Retorno Modal (Enviado p/ MTF com data, Sem NF de Armazenagem, Recolhido, Aguardando) */}
      {quickNfRgs && quickNfRgs.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Atualizar Retorno de NF (
                  {quickNfRgs.length === 1
                    ? `RG ${quickNfRgs[0]}`
                    : `${quickNfRgs.length} equipamentos`}
                  )
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Marque como Enviado p/ MTF com data, Sem NF de Armazenagem, Recolhido ou Aguardando NF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickNfRgs(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleQuickNfSubmit} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1.5">
                  Etapa do Retorno
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'ENVIADA_MTF', label: 'Enviado p/ MTF' },
                      { id: 'SEM_NF_ARMAZENAGEM', label: 'Sem NF de Armazenagem' },
                      { id: 'RECOLHIDO', label: 'Recolhido MTF' },
                      { id: 'PENDENTE', label: 'Aguardando NF' },
                    ] as Array<{ id: NfRetornoStage; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQuickNfStage(opt.id)}
                      className={`px-2.5 py-2 rounded-lg font-bold border transition text-center ${
                        quickNfStage === opt.id
                          ? opt.id === 'RECOLHIDO'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : opt.id === 'ENVIADA_MTF'
                              ? 'bg-blue-600 text-white border-blue-600'
                              : opt.id === 'SEM_NF_ARMAZENAGEM'
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickNfStage !== 'PENDENTE' && quickNfStage !== 'SEM_NF_ARMAZENAGEM' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Data de Envio p/ MTF
                    </label>
                    <input
                      type="date"
                      value={quickNfSentDate}
                      onChange={(e) => setQuickNfSentDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Nº da NF de Retorno (opcional)
                    </label>
                    <input
                      type="text"
                      value={quickNfNumber}
                      onChange={(e) => setQuickNfNumber(e.target.value)}
                      placeholder="Ex.: 123456"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {quickNfStage === 'RECOLHIDO' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Data do Recolhimento
                    </label>
                    <input
                      type="date"
                      value={quickNfCollectedDate}
                      onChange={(e) => setQuickNfCollectedDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                      Motorista / Transportadora
                    </label>
                    <input
                      type="text"
                      value={quickNfCollectedBy}
                      onChange={(e) => setQuickNfCollectedBy(e.target.value)}
                      placeholder="Nome do motorista"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={quickNfRecordExit}
                      onChange={(e) => setQuickNfRecordExit(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Registrar saída automática no Estoque ao salvar</span>
                  </label>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  value={quickNfNotes}
                  onChange={(e) => setQuickNfNotes(e.target.value)}
                  placeholder="Anotação sobre a NF, armazenagem ou coleta..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              {quickNfError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                  {quickNfError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={quickNfSaving}
                  onClick={() => setQuickNfRgs(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={quickNfSaving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-xs disabled:opacity-50"
                >
                  {quickNfSaving ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
