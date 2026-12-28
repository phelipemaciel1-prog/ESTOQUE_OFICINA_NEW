import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Barcode,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Columns3,
  Cog,
  Edit3,
  Eye,
  FileCode2,
  FolderLock,
  Package,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  Square,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  type ColumnDef,
  DEFAULT_VISIBLE_COLUMNS,
  getEquipmentCellValue,
  isBlockedEquipment,
  MASTER_COLUMNS,
} from '../lib/columns';
import { computeSafePdfColumnStyles, type ReportColumn } from '../lib/reportExports';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getReturnCategoryLabel,
  isEligibleForNfRetorno,
  type NfRetornoStage,
} from '../lib/nfRetorno';
import {
  EQUIPMENT_TAG_OPTIONS,
  type AuthUser,
  type CatalogItem,
  type ColumnPreferences,
  type CompanySettings,
  type Equipment,
  type EquipmentTagType,
  type StockColumnsAdminConfig,
} from '../types';
import type { ServiceOrder } from '../oficina/types';
import { getWorkshopOrderRgs, normalizeOrderRgForLookup } from '../oficina/utils/orderIntegration';
import { loadOrdersWithMigration, normalizeOrderRecord } from '../oficina/utils/storageMigration';
import { BarcodeLabelModal } from './BarcodeLabelModal';
import { BatchFiscalLinkerView } from './BatchFiscalLinkerView';
import { BatchFiscalModal } from './BatchFiscalModal';
import { ColumnConfiguratorModal } from './ColumnConfiguratorModal';
import { FiscalFilesDownloadMenu } from './FiscalFilesDownloadMenu';
import { ReturnNfManagerView } from './ReturnNfManagerView';
import { SegregatedStockView } from './SegregatedStockView';

interface StockDashboardProps {
  user: AuthUser;
  company: CompanySettings;
  catalogs: CatalogItem[];
  syncTrigger: number;
  stockColumnsConfig?: StockColumnsAdminConfig;
  onRefreshSettings?: () => void;
  onOpenEquipment: (rg: string) => void;
  onQuickExportSelected: (selectedRgs: string[]) => void;
}

interface EquipmentsResponse {
  items: Equipment[];
  workshopScanError?: string;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalActive: number;
    statusCounts: Array<{ status: string; count: number }>;
    cddCounts: Array<{ cdd: string; count: number }>;
  };
}

export const StockDashboard: React.FC<StockDashboardProps> = ({
  user,
  company,
  catalogs,
  syncTrigger,
  stockColumnsConfig,
  onRefreshSettings,
  onOpenEquipment,
  onQuickExportSelected,
}) => {
  const [stockSection, setStockSection] = useState<
    'PADRAO' | 'SEGREGADOS' | 'RETORNOS_NF' | 'VINCULAR_XML'
  >('PADRAO');
  const [mountedXmlLinker, setMountedXmlLinker] = useState(false);
  const [segregatedCount, setSegregatedCount] = useState<number | null>(null);
  const [retornosCount, setRetornosCount] = useState<number | null>(null);
  const [returnNfBatchTrigger, setReturnNfBatchTrigger] = useState<number>(0);
  const [xmlQueueCount, setXmlQueueCount] = useState<number>(0);
  const [data, setData] = useState<EquipmentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [workshopOrderRgs, setWorkshopOrderRgs] = useState<Set<string>>(new Set());
  const [workshopOrdersError, setWorkshopOrdersError] = useState('');
  const [workshopOrdersRevision, setWorkshopOrdersRevision] = useState(0);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);

  // Filters & query
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [cdd, setCdd] = useState('TODOS');
  const [status, setStatus] = useState('TODOS');
  const [condicao, setCondicao] = useState('TODOS');
  const [logomarca, setLogomarca] = useState('TODOS');
  const [tagFilter, setTagFilter] = useState('TODOS');
  const [nfRetornoFilter, setNfRetornoFilter] = useState<
    | 'TODOS'
    | 'ENVIADA'
    | 'RECOLHIDO'
    | 'PENDENTE'
    | 'SEM_NF_ARMAZENAGEM'
    | 'COM_NF_ARMAZENAGEM'
    | 'QUALQUER_NF'
  >('TODOS');
  const [nfRetornoDateFrom, setNfRetornoDateFrom] = useState('');
  const [nfRetornoDateTo, setNfRetornoDateTo] = useState('');
  const [sort, setSort] = useState('rg');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Selection
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);

  // Columns preferences
  const [colPrefs, setColPrefs] = useState<ColumnPreferences>({
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    columnOrder: MASTER_COLUMNS.map((c) => c.key),
    presets: [],
  });
  const [colModalOpen, setColModalOpen] = useState(false);
  const [dragCol, setDragCol] = useState<string | null>(null);

  // Batch, Mark, Delete, NF Retorno & Create Modals
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchUpdates, setBatchUpdates] = useState({ status: '', condicao: '', cdd: '', rua: '', observation: '' });
  const [markModalRgs, setMarkModalRgs] = useState<string[] | null>(null);
  const [markTagType, setMarkTagType] = useState<EquipmentTagType>('SAIDA_CONTINGENCIA');
  const [markComment, setMarkComment] = useState('');
  const [markHighlight, setMarkHighlight] = useState(true);
  const [markSaving, setMarkSaving] = useState(false);
  const [quickNfRgs, setQuickNfRgs] = useState<string[] | null>(null);
  const [quickNfStage, setQuickNfStage] = useState<NfRetornoStage>('ENVIADA_MTF');
  const [quickNfNumber, setQuickNfNumber] = useState('');
  const [quickNfSentDate, setQuickNfSentDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickNfCollectedDate, setQuickNfCollectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickNfCollectedBy, setQuickNfCollectedBy] = useState('');
  const [quickNfNotes, setQuickNfNotes] = useState('');
  const [quickNfRecordExit, setQuickNfRecordExit] = useState(false);
  const [quickNfSaving, setQuickNfSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [batchFiscalOpen, setBatchFiscalOpen] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState('');
  const [labelModalItems, setLabelModalItems] = useState<Equipment[]>([]);
  const [labelInitialMode, setLabelInitialMode] = useState<'BARCODE' | 'QR'>('BARCODE');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newEquip, setNewEquip] = useState({
    rg: '',
    cdd: 'CDD GAMA',
    logomarca: 'STELLA ARTOIS',
    modelo: '',
    etiqueta: '',
    status: 'Disponível',
    condicao: 'Em manutenção',
    descricao: '',
    voltagem: '220',
    rua: '',
  });

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canCreate = isAdmin || user.permissions.includes('create_stock');
  const canEdit = isAdmin || user.permissions.includes('edit_stock');
  const canBatch = isAdmin || user.permissions.includes('batch_edit');
  const canFiscal = isAdmin || user.permissions.includes('manage_fiscal');
  const canQuickNfRetorno = canEdit || canFiscal;
  const canDelete = isAdmin || user.permissions.includes('delete_stock');
  const canExport = isAdmin || user.permissions.includes('export_reports');
  const canPrint = isAdmin || user.permissions.includes('print_reports');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const loadPreferences = useCallback(async () => {
    try {
      const prefs = await apiFetch<ColumnPreferences>('/api/preferences/columns');
      setColPrefs(prefs);
    } catch {
      // use defaults
    }
  }, []);

  useEffect(() => {
    loadPreferences();
  }, [loadPreferences]);

  const hasLoadedStockRef = useRef(false);

  const loadEquipments = useCallback(async (showSpinner = true) => {
    if (showSpinner || !hasLoadedStockRef.current) {
      setLoading(true);
    }
    setError('');
    try {
      const effectiveNfDateTo = nfRetornoDateTo || nfRetornoDateFrom;
      const params = new URLSearchParams({
        q: debouncedQ,
        cdd,
        status,
        condicao,
        logomarca,
        tagFilter,
        nfRetornoFilter,
        sort,
        dir,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (nfRetornoDateFrom) params.set('nfRetornoDateFrom', nfRetornoDateFrom);
      if (effectiveNfDateTo) params.set('nfRetornoDateTo', effectiveNfDateTo);
      const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
      hasLoadedStockRef.current = true;
      setData(resp);
      if (resp.workshopScanError) {
        setWorkshopOrdersError(resp.workshopScanError);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar estoque.');
    } finally {
      setLoading(false);
    }
  }, [
    debouncedQ,
    cdd,
    status,
    condicao,
    logomarca,
    tagFilter,
    nfRetornoFilter,
    nfRetornoDateFrom,
    nfRetornoDateTo,
    sort,
    dir,
    page,
    pageSize,
  ]);

  const lastSyncRef = useRef(syncTrigger);
  useEffect(() => {
    const isSyncOnly = syncTrigger !== lastSyncRef.current;
    lastSyncRef.current = syncTrigger;
    loadEquipments(!isSyncOnly);
  }, [loadEquipments, syncTrigger]);

  const prevStockSectionRef = useRef(stockSection);
  useEffect(() => {
    if (prevStockSectionRef.current !== stockSection && stockSection === 'PADRAO') {
      loadEquipments(false);
    }
    prevStockSectionRef.current = stockSection;
  }, [stockSection, loadEquipments]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ summary?: { total?: number } }>('/api/segregated')
      .then((resp) => {
        if (!cancelled) setSegregatedCount(resp.summary?.total ?? 0);
      })
      .catch(() => {
        // Keep standard stock unobstructed if segregated summary fails
      });
    return () => {
      cancelled = true;
    };
  }, [syncTrigger]);

  useEffect(() => {
    const handleOrdersStorageChange = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('c_oficina_orders_')) {
        setWorkshopOrdersRevision((revision) => revision + 1);
      }
    };
    window.addEventListener('storage', handleOrdersStorageChange);
    return () => window.removeEventListener('storage', handleOrdersStorageChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const localRgs = getWorkshopOrderRgs(loadOrdersWithMigration([]));
    setWorkshopOrderRgs(localRgs);
    setWorkshopOrdersError('');
    apiFetch<{ orders: ServiceOrder[] }>('/api/oficina/state')
      .then((state) => {
        if (!Array.isArray(state.orders)) {
          throw new Error('Resposta da Oficina inválida.');
        }
        if (cancelled) return;
        const normalizedOrders = state.orders.map((order, index) =>
          normalizeOrderRecord(order, index)
        );
        const serverRgs = getWorkshopOrderRgs(normalizedOrders);
        setWorkshopOrderRgs(new Set([...localRgs, ...serverRgs]));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setWorkshopOrdersError(
          err instanceof Error
            ? `Não foi possível verificar OS abertas na Oficina: ${err.message}`
            : 'Não foi possível verificar OS abertas na Oficina.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, [syncTrigger, workshopOrdersRevision]);

  const dedupeCatalog = useCallback((items: CatalogItem[]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = item.name.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, []);

  const statusCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'STATUS')),
    [catalogs, dedupeCatalog]
  );
  const condicaoCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'CONDICAO')),
    [catalogs, dedupeCatalog]
  );
  const cddCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'CDD')),
    [catalogs, dedupeCatalog]
  );
  const marcaCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'MARCA')),
    [catalogs, dedupeCatalog]
  );
  const customFieldCatalogs = useMemo(
    () => catalogs.filter((c) => c.catalog_type === 'CAMPO_PERSONALIZADO'),
    [catalogs]
  );
  const mergedTagOptions = useMemo(() => {
    const dynamicTags = catalogs.filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE');
    const seen = new Set(EQUIPMENT_TAG_OPTIONS.map((t) => t.value.trim().toLowerCase()));
    const list = EQUIPMENT_TAG_OPTIONS.map((t) => ({ ...t }));
    for (const d of dynamicTags) {
      const key = d.name.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push({
          value: d.name,
          label: d.name,
          rowClass: 'bg-cyan-50/80 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/45 border-l-4 border-l-cyan-500',
          badgeClass: 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-200 dark:border-cyan-700',
        });
      }
    }
    for (const eq of data?.items || []) {
      const rawTag = String(eq.tag_type || '').trim();
      const key = rawTag.toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push({
          value: rawTag,
          label: rawTag,
          rowClass: 'bg-cyan-50/80 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/45 border-l-4 border-l-cyan-500',
          badgeClass: 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-200 dark:border-cyan-700',
        });
      }
    }
    return list;
  }, [catalogs, data?.items]);

  const statusColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of statusCatalog) map.set(s.name, s.color);
    return map;
  }, [statusCatalog]);

  const orderedVisibleColumns = useMemo(() => {
    const labelOverrides = stockColumnsConfig?.labels || {};
    const allDefs: ColumnDef[] = [
      ...MASTER_COLUMNS.map((c) => ({ ...c, label: labelOverrides[c.key] || c.label })),
      ...customFieldCatalogs.map((c) => {
        const key = `custom:${c.name}`;
        return {
          key,
          label: labelOverrides[key] || c.name,
          defaultVisible: false,
          sortable: false,
        };
      }),
    ];
    const isDefaultVis =
      colPrefs.presets.length === 0 &&
      colPrefs.visibleColumns.length === DEFAULT_VISIBLE_COLUMNS.length &&
      DEFAULT_VISIBLE_COLUMNS.every((k, idx) => colPrefs.visibleColumns[idx] === k);
    const effectiveVis =
      isDefaultVis && Array.isArray(stockColumnsConfig?.defaultVisible) && stockColumnsConfig!.defaultVisible!.length > 0
        ? stockColumnsConfig!.defaultVisible!
        : colPrefs.visibleColumns;
    const effectiveOrder =
      isDefaultVis && Array.isArray(stockColumnsConfig?.defaultOrder) && stockColumnsConfig!.defaultOrder!.length > 0
        ? stockColumnsConfig!.defaultOrder!
        : colPrefs.columnOrder;

    const visSet = new Set(effectiveVis);
    const ordered = effectiveOrder.filter((k) => visSet.has(k));
    for (const k of effectiveVis) {
      if (!ordered.includes(k)) ordered.push(k);
    }
    return ordered
      .map((k) => allDefs.find((d) => d.key === k))
      .filter((d): d is ColumnDef => Boolean(d));
  }, [colPrefs, customFieldCatalogs, stockColumnsConfig]);

  const saveColumnPreferences = async (next: ColumnPreferences) => {
    setColPrefs(next);
    await apiFetch('/api/preferences/columns', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
  };

  const saveAdminColumnsConfig = async (cfg: StockColumnsAdminConfig) => {
    await apiFetch('/api/settings/stock_columns_config', {
      method: 'PUT',
      body: JSON.stringify(cfg),
    });
    onRefreshSettings?.();
  };

  const handleHeaderDrop = async (targetKey: string) => {
    if (!dragCol || dragCol === targetKey) return;
    const vis = orderedVisibleColumns.map((c) => c.key);
    const fromIdx = vis.indexOf(dragCol);
    const toIdx = vis.indexOf(targetKey);
    if (fromIdx < 0 || toIdx < 0) return;

    const nextVis = [...vis];
    const [moved] = nextVis.splice(fromIdx, 1);
    nextVis.splice(toIdx, 0, moved);

    const remainingOrder = colPrefs.columnOrder.filter((k) => !nextVis.includes(k));
    await saveColumnPreferences({
      ...colPrefs,
      visibleColumns: nextVis,
      columnOrder: [...nextVis, ...remainingOrder],
    });
    setDragCol(null);
  };

  const handleSort = (colKey: string) => {
    if (sort === colKey) {
      setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSort(colKey);
      setDir('asc');
    }
    setPage(1);
  };

  const toggleSelectAllOnPage = () => {
    const pageRgs = (data?.items || []).map((i) => i.rg);
    const allSelected = pageRgs.length > 0 && pageRgs.every((rg) => selectedRgs.includes(rg));
    if (allSelected) {
      setSelectedRgs((prev) => prev.filter((rg) => !pageRgs.includes(rg)));
    } else {
      setSelectedRgs((prev) => Array.from(new Set([...prev, ...pageRgs])));
    }
  };

  const toggleSelectRow = (rg: string) => {
    setSelectedRgs((prev) => (prev.includes(rg) ? prev.filter((x) => x !== rg) : [...prev, rg]));
  };

  const handleBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/equipments/batch-update', {
      method: 'POST',
      body: JSON.stringify({
        rgs: selectedRgs,
        updates: {
          status: batchUpdates.status,
          condicao: batchUpdates.condicao,
          cdd: batchUpdates.cdd,
          rua: batchUpdates.rua,
        },
        observation: batchUpdates.observation,
      }),
    });
    setBatchModalOpen(false);
    setBatchUpdates({ status: '', condicao: '', cdd: '', rua: '', observation: '' });
    setSelectedRgs([]);
    await loadEquipments();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/equipments', {
      method: 'POST',
      body: JSON.stringify(newEquip),
    });
    setCreateModalOpen(false);
    setNewEquip({
      rg: '',
      cdd: 'CDD GAMA',
      logomarca: 'STELLA ARTOIS',
      modelo: '',
      etiqueta: '',
      status: 'Disponível',
      condicao: 'Em manutenção',
      descricao: '',
      voltagem: '220',
      rua: '',
    });
    await loadEquipments();
  };

  const openMarkModal = (rgs: string[], existingEq?: Equipment) => {
    setMarkModalRgs(rgs);
    if (existingEq && existingEq.tag_type) {
      setMarkTagType(existingEq.tag_type as EquipmentTagType);
      setMarkComment(existingEq.tag_comment || '');
      setMarkHighlight(existingEq.tag_highlight === 1);
    } else {
      setMarkTagType('SAIDA_CONTINGENCIA');
      setMarkComment('');
      setMarkHighlight(true);
    }
  };

  const handleMarkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markModalRgs || markModalRgs.length === 0) return;
    setMarkSaving(true);
    setError('');
    try {
      await apiFetch('/api/equipments/batch-mark', {
        method: 'POST',
        body: JSON.stringify({
          rgs: markModalRgs,
          tag_type: markTagType,
          tag_comment: markComment.trim(),
          tag_highlight: markHighlight,
        }),
      });
      setMarkModalRgs(null);
      setSelectedRgs((prev) => (markModalRgs.length > 1 ? [] : prev));
      await loadEquipments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao marcar equipamentos.');
    } finally {
      setMarkSaving(false);
    }
  };

  const handleBatchDeleteConfirm = async () => {
    if (selectedRgs.length === 0) return;
    setDeletingBatch(true);
    setError('');
    try {
      await apiFetch('/api/equipments/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ rgs: selectedRgs }),
      });
      setDeleteConfirmOpen(false);
      setSelectedRgs([]);
      await loadEquipments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir equipamentos selecionados.');
    } finally {
      setDeletingBatch(false);
    }
  };

  const openQuickNfRetornoModal = (rgs: string[], existingEq?: Equipment) => {
    const today = new Date().toISOString().slice(0, 10);
    setQuickNfRgs(rgs);
    if (existingEq) {
      const currentStage = getEquipmentNfRetornoStage(existingEq);
      setQuickNfStage(currentStage === 'PENDENTE' ? 'ENVIADA_MTF' : currentStage);
      setQuickNfNumber(existingEq.nf_retorno_num || '');
      setQuickNfSentDate((existingEq.nf_retorno_date || '').slice(0, 10) || today);
      setQuickNfCollectedDate((existingEq.nf_retorno_collected_date || '').slice(0, 10) || today);
      setQuickNfCollectedBy(existingEq.nf_retorno_collected_by || '');
      setQuickNfNotes(existingEq.nf_retorno_collected_notes || existingEq.nf_retorno_notes || '');
    } else {
      setQuickNfStage('ENVIADA_MTF');
      setQuickNfNumber('');
      setQuickNfSentDate(today);
      setQuickNfCollectedDate(today);
      setQuickNfCollectedBy('');
      setQuickNfNotes('');
    }
    setQuickNfRecordExit(false);
  };

  const handleQuickNfRetornoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickNfRgs || quickNfRgs.length === 0) return;
    setQuickNfSaving(true);
    setError('');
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
      setBatchFeedback(
        quickNfStage === 'RECOLHIDO'
          ? `${count} equipamento(s) marcado(s) como Recolhido pela Metalfrio${quickNfRecordExit ? ' (com saída registrada no estoque)' : ''}.`
          : quickNfStage === 'ENVIADA_MTF'
          ? `NF de Retorno marcada como enviada p/ Metalfrio (${formatIsoDateBr(quickNfSentDate)}) para ${count} equipamento(s).`
          : quickNfStage === 'SEM_NF_ARMAZENAGEM'
          ? `${count} equipamento(s) marcado(s) como Sem NF de Armazenagem.`
          : `NF de Retorno retornada para Pendente em ${count} equipamento(s).`
      );
      setQuickNfRgs(null);
      setSelectedRgs((prev) => (quickNfRgs.length > 1 ? [] : prev));
      await loadEquipments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar Nota de Retorno.');
    } finally {
      setQuickNfSaving(false);
    }
  };

  const hasActiveFilters =
    Boolean(q) ||
    cdd !== 'TODOS' ||
    status !== 'TODOS' ||
    condicao !== 'TODOS' ||
    logomarca !== 'TODOS' ||
    tagFilter !== 'TODOS' ||
    nfRetornoFilter !== 'TODOS' ||
    Boolean(nfRetornoDateFrom) ||
    Boolean(nfRetornoDateTo);

  const resetAllFilters = () => {
    setQ('');
    setDebouncedQ('');
    setCdd('TODOS');
    setStatus('TODOS');
    setCondicao('TODOS');
    setLogomarca('TODOS');
    setTagFilter('TODOS');
    setNfRetornoFilter('TODOS');
    setNfRetornoDateFrom('');
    setNfRetornoDateTo('');
    setPage(1);
  };

  const summary = data?.summary;
  const pageItems = data?.items || [];
  const allOnPageSelected = pageItems.length > 0 && pageItems.every((i) => selectedRgs.includes(i.rg));

  const handleOpenBatchLabels = async (mode: 'BARCODE' | 'QR' = 'BARCODE') => {
    if (selectedRgs.length === 0) return;
    setLabelInitialMode(mode);
    const selSet = new Set(selectedRgs);
    const matchedOnPage = pageItems.filter((i) => selSet.has(i.rg));
    if (matchedOnPage.length === selectedRgs.length || matchedOnPage.length >= 10) {
      setLabelModalItems(matchedOnPage.slice(0, 10));
      return;
    }
    try {
      const resp = await apiFetch<EquipmentsResponse>('/api/equipments?all=1');
      const allMatched = resp.items.filter((i) => selSet.has(i.rg));
      setLabelModalItems((allMatched.length > 0 ? allMatched : matchedOnPage).slice(0, 10));
    } catch {
      setLabelModalItems(matchedOnPage.slice(0, 10));
    }
  };

  const handlePrintDashboardPdf = async (scope: 'page' | 'all' | 'selected') => {
    setPrintMenuOpen(false);
    setPrintingPdf(true);
    try {
      let rowsToPrint: Equipment[] = pageItems;
      if (scope === 'all') {
        const effectiveNfDateTo = nfRetornoDateTo || nfRetornoDateFrom;
        const params = new URLSearchParams({
          q: debouncedQ,
          cdd,
          status,
          condicao,
          logomarca,
          tagFilter,
          nfRetornoFilter,
          sort,
          dir,
          all: '1',
        });
        if (nfRetornoDateFrom) params.set('nfRetornoDateFrom', nfRetornoDateFrom);
        if (effectiveNfDateTo) params.set('nfRetornoDateTo', effectiveNfDateTo);
        const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
        rowsToPrint = resp.items;
      } else if (scope === 'selected') {
        const params = new URLSearchParams({
          sort,
          dir,
          all: '1',
        });
        const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
        const selSet = new Set(selectedRgs);
        rowsToPrint = resp.items.filter((i) => selSet.has(i.rg));
      }

      const cols = orderedVisibleColumns;
      const useLandscape = cols.length > 5;
      const doc = new jsPDF({
        orientation: useLandscape ? 'landscape' : 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const marginX = 8;
      const printableW = pageWidth - marginX * 2;
      const nowStr = new Date().toLocaleString('pt-BR');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text('ESTOQUE TEC. MOVIMENTAÇÃO — Painel Inicial', marginX, 10);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      const cleanAddress =
        company.address && company.address.trim() !== 'Brasília / Gama - DF' ? company.address.trim() : '';
      const headerMeta = [company.name, cleanAddress, `Emitido em ${nowStr}`, `Por: ${user.full_name}`]
        .filter(Boolean)
        .join(' · ');
      doc.text(headerMeta, marginX, 14.5);

      const activeFilters = [
        debouncedQ ? `Busca: "${debouncedQ}"` : '',
        cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
        status !== 'TODOS' ? `Status: ${status}` : '',
        condicao !== 'TODOS' ? `Condição: ${condicao}` : '',
        logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
        scope === 'page'
          ? `Escopo: Página ${page} (${rowsToPrint.length} itens)`
          : scope === 'selected'
          ? `Escopo: Selecionados (${rowsToPrint.length} itens)`
          : `Escopo: Lista Filtrada (${rowsToPrint.length} itens)`,
      ]
        .filter(Boolean)
        .join(' | ');
      doc.text(activeFilters, marginX, 19);

      const kpiText = [
        `Total Ativos: ${summary?.totalActive ?? rowsToPrint.length}`,
        ...(summary?.statusCounts || []).slice(0, 5).map((sc) => `${sc.status}: ${sc.count}`),
      ].join('   ·   ');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(30, 64, 175);
      doc.text(kpiText, marginX, 24);

      const colCount = cols.length + 1;
      let fontSize = 7.8;
      let cellPadding: number | { top: number; right: number; bottom: number; left: number } = 1.4;
      if (colCount > 16) {
        fontSize = 4.2;
        cellPadding = { top: 0.6, right: 0.4, bottom: 0.6, left: 0.4 };
      } else if (colCount > 10) {
        fontSize = 5.8;
        cellPadding = { top: 0.9, right: 0.7, bottom: 0.9, left: 0.7 };
      } else if (colCount > 7) {
        fontSize = 6.8;
        cellPadding = { top: 1.1, right: 0.9, bottom: 1.1, left: 0.9 };
      }

      const padH = typeof cellPadding === 'number' ? cellPadding : cellPadding.right;
      const pdfCols: ReportColumn[] = [
        { key: '_idx', label: '#', noWrap: true, align: 'right' },
        ...cols.map((c) => ({ key: c.key, label: c.label })),
      ];
      const pdfRowMaps = rowsToPrint.map((eq, idx) => {
        const map: Record<string, string> = {
          _idx: String(scope === 'page' ? (page - 1) * pageSize + idx + 1 : idx + 1),
        };
        for (const c of cols) map[c.key] = getEquipmentCellValue(eq, c.key) || '—';
        return map;
      });
      const safeColumnStyles = computeSafePdfColumnStyles(
        doc,
        pdfCols,
        pdfRowMaps,
        printableW,
        fontSize,
        padH
      );
      safeColumnStyles[0] = { ...(safeColumnStyles[0] || {}), cellWidth: 9, halign: 'right' };

      autoTable(doc, {
        startY: 27,
        margin: { left: marginX, right: marginX, top: 8, bottom: 8 },
        tableWidth: printableW,
        head: [['#', ...cols.map((c) => c.label)]],
        body: pdfRowMaps.map((m) => pdfCols.map((c) => m[c.key] ?? '—')),
        styles: {
          font: 'helvetica',
          fontSize,
          cellPadding,
          textColor: [15, 23, 42],
          lineWidth: 0.08,
          lineColor: [203, 213, 225],
          valign: 'middle',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          lineWidth: 0.12,
          lineColor: [148, 163, 184],
        },
        columnStyles: safeColumnStyles,
      });

      const totalPages = doc.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `ESTOQUE TEC. MOVIMENTAÇÃO · Painel Inicial · Página ${i} de ${totalPages}`,
          marginX,
          pageHeight - 3.5
        );
      }

      doc.save(`ESTOQUE_TEC_Tela_Inicial_${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar impressão da tela inicial.');
    } finally {
      setPrintingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Print-only Header */}
      <div className="hidden print:block border-b border-slate-300 pb-2 mb-2">
        <div className="text-base font-bold">ESTOQUE TEC. MOVIMENTAÇÃO — Painel de Estoque</div>
        <div className="text-xs text-slate-600">
          {[
            company.name,
            `Emitido em ${new Date().toLocaleString('pt-BR')}`,
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            status !== 'TODOS' ? `Status: ${status}` : '',
            condicao !== 'TODOS' ? `Condição: ${condicao}` : '',
            logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
            debouncedQ ? `Busca: "${debouncedQ}"` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>

      {/* Sub-menu do Estoque: Estoque Padrão vs Equipamentos Segregados (isolado) */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2">
        <div className="inline-flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setStockSection('PADRAO')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              stockSection === 'PADRAO'
                ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Estoque Padrão</span>
            {typeof summary?.totalActive === 'number' && (
              <span
                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded ${
                  stockSection === 'PADRAO'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {summary.totalActive}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setStockSection('SEGREGADOS')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              stockSection === 'SEGREGADOS'
                ? 'bg-amber-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:text-amber-800 dark:hover:text-amber-200'
            }`}
          >
            <FolderLock className="w-3.5 h-3.5" />
            <span>Equipamentos Segregados</span>
            {segregatedCount !== null && (
              <span
                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded ${
                  stockSection === 'SEGREGADOS'
                    ? 'bg-white/20 text-white'
                    : 'bg-amber-100/80 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                }`}
              >
                {segregatedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setStockSection('RETORNOS_NF')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              stockSection === 'RETORNOS_NF'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:text-emerald-800 dark:hover:text-emerald-200'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Retornos de NF · Gerencial</span>
              {retornosCount !== null && (
              <span
                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded ${
                  stockSection === 'RETORNOS_NF'
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-100/80 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                }`}
              >
                {retornosCount}
              </span>
            )}
          </button>

          {user.permissions.includes('manage_fiscal') && (
            <button
              type="button"
              onClick={() => {
                setMountedXmlLinker(true);
                setStockSection('VINCULAR_XML');
              }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                stockSection === 'VINCULAR_XML'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/30 hover:text-blue-700 dark:hover:text-blue-200'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Vincular XML / PDF</span>
              {xmlQueueCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded ${
                    stockSection === 'VINCULAR_XML'
                      ? 'bg-white/20 text-white'
                      : 'bg-blue-100/80 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  }`}
                >
                  {xmlQueueCount}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
          {stockSection === 'SEGREGADOS'
            ? 'Área de apuração isolada · não soma nas contagens nem inventários do estoque padrão'
            : stockSection === 'RETORNOS_NF'
              ? 'Gestão de NFs de retorno, coletas da Metalfrio, romaneios para assinatura do motorista e relatórios'
              : stockSection === 'VINCULAR_XML'
                ? 'Suba vários XMLs, PDFs ou ZIP, informe o RG na frente de cada arquivo e vincule automático na ficha'
                : 'Equipamentos segregados ficam separados e não alteram as contagens abaixo'}
        </div>
      </div>

      {mountedXmlLinker && user.permissions.includes('manage_fiscal') && (
        <div className={stockSection === 'VINCULAR_XML' ? 'block' : 'hidden'}>
          <BatchFiscalLinkerView
            user={user}
            syncTrigger={syncTrigger}
            onOpenEquipment={onOpenEquipment}
            onQueueCountChange={setXmlQueueCount}
            onDataChanged={() => {
              loadEquipments();
            }}
          />
        </div>
      )}

      {stockSection === 'VINCULAR_XML' ? null : stockSection === 'SEGREGADOS' ? (
        <SegregatedStockView
          user={user}
          catalogs={catalogs}
          syncTrigger={syncTrigger}
          onCountChange={setSegregatedCount}
          onPromotedToStock={() => {
            loadEquipments();
          }}
        />
      ) : stockSection === 'RETORNOS_NF' ? (
        <ReturnNfManagerView
          user={user}
          catalogs={catalogs}
          company={company}
          syncTrigger={syncTrigger}
          openBatchCheckTrigger={returnNfBatchTrigger}
          onOpenEquipment={onOpenEquipment}
          onCountChange={setRetornosCount}
          onDataChanged={() => {
            loadEquipments();
          }}
        />
      ) : (
        <>
      {/* KPI Status Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStatus('TODOS');
            setPage(1);
          }}
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            status === 'TODOS'
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Ativos
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.totalActive ?? '—'}
          </div>
        </button>

        {(summary?.statusCounts || []).slice(0, 5).map((sc) => {
          const color = statusColorMap.get(sc.status) || '#475569';
          const isActiveFilter = status === sc.status;
          return (
            <button
              key={sc.status}
              type="button"
              onClick={() => {
                setStatus(isActiveFilter ? 'TODOS' : sc.status);
                setPage(1);
              }}
              className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
                isActiveFilter
                  ? 'border-blue-600 ring-1 ring-blue-600/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="truncate">{sc.status}</span>
              </div>
              <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {sc.count}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter & Actions Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        {/* Row 1: Full-width spacious free search */}
        <div className="relative w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Pesquisa livre: digite RG, etiqueta, modelo, logomarca, rua, patrimônio, OS, HU ou Nº NF de retorno..."
            className="w-full pl-10 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              title="Limpar pesquisa"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Row 2: Structured dropdown filters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <select
            value={cdd}
            onChange={(e) => {
              setCdd(e.target.value);
              setPage(1);
            }}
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
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="TODOS">Status: Todos</option>
            {statusCatalog.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={condicao}
            onChange={(e) => {
              setCondicao(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="TODOS">Condição: Todas</option>
            {condicaoCatalog.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
            <option value="SEM_CONDICAO">Sem condição informada</option>
          </select>

          <select
            value={logomarca}
            onChange={(e) => {
              setLogomarca(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="TODOS">Marca: Todas</option>
            {marcaCatalog.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={tagFilter}
            onChange={(e) => {
              setTagFilter(e.target.value);
              setPage(1);
            }}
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

          <select
            value={nfRetornoFilter}
            onChange={(e) => {
              setNfRetornoFilter(
                e.target.value as
                  | 'TODOS'
                  | 'ENVIADA'
                  | 'RECOLHIDO'
                  | 'PENDENTE'
                  | 'SEM_NF_ARMAZENAGEM'
                  | 'COM_NF_ARMAZENAGEM'
                  | 'QUALQUER_NF'
              );
              setPage(1);
            }}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg border bg-white dark:bg-slate-800 ${
              nfRetornoFilter === 'ENVIADA' || nfRetornoFilter === 'QUALQUER_NF'
                ? 'border-blue-400 text-blue-800 dark:text-blue-300'
                : nfRetornoFilter === 'COM_NF_ARMAZENAGEM'
                ? 'border-indigo-400 text-indigo-800 dark:text-indigo-300'
                : nfRetornoFilter === 'RECOLHIDO'
                ? 'border-emerald-400 text-emerald-800 dark:text-emerald-300'
                : nfRetornoFilter === 'SEM_NF_ARMAZENAGEM'
                ? 'border-rose-400 text-rose-800 dark:text-rose-300'
                : nfRetornoFilter === 'PENDENTE'
                ? 'border-amber-400 text-amber-800 dark:text-amber-300'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          >
            <option value="TODOS">NF Retorno / Remessa: Todas</option>
            <option value="ENVIADA">Enviado p/ MTF</option>
            <option value="SEM_NF_ARMAZENAGEM">Sem NF de Armazenagem</option>
            <option value="COM_NF_ARMAZENAGEM">Com NF de Armazenagem (Remessa)</option>
            <option value="RECOLHIDO">Recolhido p/ Metalfrio</option>
            <option value="PENDENTE">Aguardando NF (Sucata/Retido)</option>
            <option value="QUALQUER_NF">Qualquer NF Retorno</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setStockSection('RETORNOS_NF');
              setReturnNfBatchTrigger((n) => n + 1);
            }}
            title="Colar vários RGs em lote para ver o que tem NF de Retorno e o que não tem, podendo editar sem sair do filtro"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-bold rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 text-amber-800 dark:text-amber-200 whitespace-nowrap transition-colors"
          >
            <ClipboardList className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Filtrar RGs em Lote (NF Retorno)</span>
          </button>
        </div>

        {/* Row 2b: Atalhos rápidos de Marcações de NF no Estoque */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-slate-500 dark:text-slate-400 mr-0.5">
            Marcações NF:
          </span>
          {(
            [
              {
                id: 'TODOS',
                label: 'Todas',
                active: 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900',
                idle: 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
              },
              {
                id: 'ENVIADA',
                label: 'Enviado p/ MTF',
                active: 'bg-blue-600 text-white border-blue-600',
                idle: 'border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/50 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-950/60',
              },
              {
                id: 'SEM_NF_ARMAZENAGEM',
                label: 'Sem NF de Armazenagem',
                active: 'bg-rose-600 text-white border-rose-600',
                idle: 'border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 bg-rose-50/50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60',
              },
              {
                id: 'COM_NF_ARMAZENAGEM',
                label: 'Com NF Remessa (Armaz.)',
                active: 'bg-indigo-600 text-white border-indigo-600',
                idle: 'border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 bg-indigo-50/50 dark:bg-indigo-950/30 hover:bg-indigo-100 dark:hover:bg-indigo-950/60',
              },
              {
                id: 'RECOLHIDO',
                label: 'Recolhido MTF',
                active: 'bg-emerald-600 text-white border-emerald-600',
                idle: 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/60',
              },
              {
                id: 'PENDENTE',
                label: 'Aguardando NF',
                active: 'bg-amber-600 text-white border-amber-600',
                idle: 'border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 bg-amber-50/50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/60',
              },
            ] as const
          ).map((chip) => {
            const isActive = nfRetornoFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setNfRetornoFilter(isActive && chip.id !== 'TODOS' ? 'TODOS' : chip.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md border font-semibold transition-colors whitespace-nowrap ${
                  isActive ? chip.active : chip.idle
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Row 3: Data de Envio de NF Retorno p/ MTF */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Envio NF Retorno p/ MTF:
          </span>

          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            <input
              type="date"
              value={nfRetornoDateFrom}
              onChange={(e) => {
                setNfRetornoDateFrom(e.target.value);
                setPage(1);
              }}
              title="Data exata de envio p/ MTF (ou início do período)"
              className={`min-w-0 max-w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                nfRetornoDateFrom
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
            <span className="text-[11px] text-slate-400">até</span>
            <input
              type="date"
              value={nfRetornoDateTo}
              onChange={(e) => {
                setNfRetornoDateTo(e.target.value);
                setPage(1);
              }}
              title="Fim do período (opcional — deixe em branco para filtrar só o dia ao lado)"
              className={`min-w-0 max-w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                nfRetornoDateTo
                  ? 'border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              const today = new Date().toISOString().slice(0, 10);
              setNfRetornoDateFrom(today);
              setNfRetornoDateTo('');
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Enviadas Hoje
          </button>

          {(nfRetornoDateFrom || nfRetornoDateTo) && (
            <button
              type="button"
              onClick={() => {
                setNfRetornoDateFrom('');
                setNfRetornoDateTo('');
                setPage(1);
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              Limpar data MTF
            </button>
          )}

          {nfRetornoDateFrom && !nfRetornoDateTo && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Filtrando exatamente o dia <strong className="font-mono text-slate-700 dark:text-slate-200">{formatIsoDateBr(nfRetornoDateFrom)}</strong> (preencha &ldquo;até&rdquo; para intervalo)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setColModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Columns3 className="w-3.5 h-3.5" />
              Personalizar Colunas ({orderedVisibleColumns.length})
            </button>

            {canPrint && (
              <div className="relative">
                <button
                  type="button"
                  disabled={printingPdf}
                  onClick={() => setPrintMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {printingPdf ? 'Gerando PDF...' : 'Imprimir Tela'}
                  <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                </button>
                {printMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setPrintMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="absolute left-0 mt-1 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 p-1.5 text-xs space-y-1">
                      <button
                        type="button"
                        onClick={() => handlePrintDashboardPdf('page')}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        PDF — O que está na tela ({pageItems.length} itens)
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintDashboardPdf('all')}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        PDF — Todos filtrados ({data?.total ?? 0} itens)
                      </button>
                      {selectedRgs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handlePrintDashboardPdf('selected')}
                          className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-blue-600 dark:text-blue-400"
                        >
                          PDF — Somente selecionados ({selectedRgs.length})
                        </button>
                      )}
                      <div className="border-t border-slate-200 dark:border-slate-800 my-1" />
                      <button
                        type="button"
                        onClick={() => {
                          setPrintMenuOpen(false);
                          window.setTimeout(() => window.print(), 60);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        Imprimir direto na impressora (Ctrl+P)
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {canCreate && (
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Novo Equipamento
              </button>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpar Filtros
              </button>
            )}

            {selectedRgs.length > 0 && (
              <>
                {(canEdit || canBatch) && (
                  <button
                    type="button"
                    onClick={() => openMarkModal(selectedRgs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-cyan-600 text-white hover:bg-cyan-700 whitespace-nowrap"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Marcar / Comentar ({selectedRgs.length})
                  </button>
                )}
                {canBatch && (
                  <button
                    type="button"
                    onClick={() => setBatchModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Editar Lote ({selectedRgs.length})
                  </button>
                )}
                {canQuickNfRetorno && (
                  <button
                    type="button"
                    onClick={() => openQuickNfRetornoModal(selectedRgs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 whitespace-nowrap"
                    title="Marcar ou desmarcar Nota de Retorno para todos os selecionados"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Nota de Retorno ({selectedRgs.length})
                  </button>
                )}
                {canFiscal && (
                  <button
                    type="button"
                    onClick={() => setBatchFiscalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                    title="Anexar NF (XML, Chave e PDF) para todos os equipamentos selecionados"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Anexar NF em Lote ({selectedRgs.length})
                  </button>
                )}
                <FiscalFilesDownloadMenu
                  rgs={selectedRgs}
                  label={`Baixar XML/PDF (${selectedRgs.length})`}
                  defaultNfType="ALL"
                  variant="primary"
                  align="left"
                  onSuccess={(msg) => {
                    setError('');
                    setBatchFeedback(msg);
                  }}
                  onError={(msg) => setError(msg)}
                />
                <button
                  type="button"
                  onClick={() => handleOpenBatchLabels('BARCODE')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                  title="Imprimir folha Pimaco 4083 (Código de Barras ou QR Code)"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  Etiquetas Pimaco ({Math.min(selectedRgs.length, 10)})
                </button>
                {canExport && (
                  <button
                    type="button"
                    onClick={() => onQuickExportSelected(selectedRgs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                  >
                    Exportar Selecionados ({selectedRgs.length})
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir Selecionados ({selectedRgs.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRgs([])}
                  className="text-xs text-slate-500 hover:text-slate-700 px-2 py-1"
                >
                  Limpar seleção
                </button>
              </>
            )}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Exibindo {pageItems.length} de {data?.total ?? 0} registros
          </div>
        </div>
      </div>

      {batchFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{batchFeedback}</span>
          <button type="button" onClick={() => setBatchFeedback('')} className="text-emerald-700 dark:text-emerald-300">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {workshopOrdersError && (
        <div role="status" className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-sm text-amber-800 dark:text-amber-200">
          {workshopOrdersError} A indicação junto ao RG pode estar desatualizada.
        </div>
      )}

      {/* Main Equipment Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
                <th className="no-print w-10 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={toggleSelectAllOnPage}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    title="Selecionar todos desta página"
                  >
                    {allOnPageSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                {orderedVisibleColumns.map((col) => {
                  const isSorted = sort === col.key;
                  return (
                    <th
                      key={col.key}
                      draggable
                      onDragStart={() => setDragCol(col.key)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleHeaderDrop(col.key)}
                      className="px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 whitespace-nowrap select-none cursor-grab active:cursor-grabbing"
                      title="Arraste para reordenar coluna ou clique para ordenar"
                    >
                      <button
                        type="button"
                        onClick={() => col.sortable && handleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        <span>{col.label}</span>
                        {col.sortable &&
                          (isSorted ? (
                            dir === 'asc' ? (
                              <ArrowUp className="w-3 h-3 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-30" />
                          ))}
                      </button>
                    </th>
                  );
                })}
                <th className="no-print px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right whitespace-nowrap">
                  Ficha
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {loading && pageItems.length === 0 ? (
                <tr>
                  <td colSpan={orderedVisibleColumns.length + 2} className="px-4 py-12 text-center text-slate-500">
                    Carregando equipamentos do servidor...
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={orderedVisibleColumns.length + 2} className="px-4 py-12 text-center text-slate-500">
                    Nenhum equipamento encontrado com os filtros aplicados.
                  </td>
                </tr>
              ) : (
                pageItems.map((eq) => {
                  const blocked = isBlockedEquipment(eq);
                  const isSelected = selectedRgs.includes(eq.rg);
                  const stColor = statusColorMap.get(eq.status) || '#475569';
                  const rawTag = String(eq.tag_type || '').trim();
                  const tagMeta = rawTag
                    ? mergedTagOptions.find(
                        (t) => t.value.trim().toLowerCase() === rawTag.toLowerCase()
                      ) || {
                        value: rawTag,
                        label: rawTag,
                        rowClass:
                          'bg-cyan-50/80 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/45 border-l-4 border-l-cyan-500',
                        badgeClass:
                          'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-200 dark:border-cyan-700',
                      }
                    : undefined;
                  const useTagRowColor = Boolean(tagMeta && eq.tag_highlight === 1);
                  const rowNfStage = getEquipmentNfRetornoStage(eq);
                  return (
                    <tr
                      key={eq.rg}
                      className={`transition-colors ${
                        useTagRowColor && tagMeta
                          ? tagMeta.rowClass
                          : blocked
                          ? 'bg-red-50/70 dark:bg-red-950/25 hover:bg-red-100/70 dark:hover:bg-red-950/40'
                          : isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/25'
                          : rowNfStage === 'SEM_NF_ARMAZENAGEM'
                          ? 'bg-rose-50/60 dark:bg-rose-950/20 hover:bg-rose-100/60 dark:hover:bg-rose-950/35 border-l-4 border-l-rose-500'
                          : rowNfStage === 'ENVIADA_MTF'
                          ? 'bg-blue-50/45 dark:bg-blue-950/15 hover:bg-blue-100/50 dark:hover:bg-blue-950/30 border-l-4 border-l-blue-500'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="no-print px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSelectRow(eq.rg)}
                          className="text-slate-500 hover:text-blue-600"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      {orderedVisibleColumns.map((col) => {
                        const val = getEquipmentCellValue(eq, col.key);
                        if (col.key === 'rg') {
                          const nfStage = rowNfStage;
                          const sentDateBr = formatIsoDateBr(eq.nf_retorno_date);
                          const collectedDateBr = formatIsoDateBr(eq.nf_retorno_collected_date);
                          const hasRetDocs = Boolean(eq.nf_retorno_has_xml || eq.nf_retorno_has_pdf);
                          const hasArmInfo = Boolean(
                            String(eq.nf_armazenagem_num || '').trim() ||
                              eq.nf_armazenagem_has_xml ||
                              eq.nf_armazenagem_has_pdf
                          );
                          return (
                            <td key={col.key} className="px-3 py-2.5 whitespace-nowrap">
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => onOpenEquipment(eq.rg)}
                                    className="font-mono font-medium text-blue-700 dark:text-blue-400 hover:underline tabular-nums"
                                  >
                                    {val}
                                  </button>
                                  {(eq.in_workshop || workshopOrderRgs.has(normalizeOrderRgForLookup(eq.rg))) && (
                                    <span
                                      role="img"
                                      aria-label="Equipamento em atendimento na Oficina"
                                      title="Equipamento em atendimento na Oficina"
                                      className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-orange-900 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200"
                                    >
                                      <Cog className="h-4 w-4" />
                                      Oficina
                                    </span>
                                  )}
                                  {nfStage === 'ENVIADA_MTF' && (
                                    <button
                                      type="button"
                                      onClick={() => canQuickNfRetorno && openQuickNfRetornoModal([eq.rg], eq)}
                                      title={`Enviado p/ MTF${sentDateBr ? ` em ${sentDateBr}` : ''}${eq.nf_retorno_num ? ` · NF #${eq.nf_retorno_num}` : ''} — clique para atualizar`}
                                      className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold leading-none text-blue-800 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200 hover:bg-blue-100 transition"
                                    >
                                      <Receipt className="h-3 w-3 shrink-0" />
                                      <span>
                                        Enviado p/ MTF{sentDateBr ? ` · ${sentDateBr}` : ''}
                                        {eq.nf_retorno_num ? ` · #${eq.nf_retorno_num}` : ''}
                                        {hasRetDocs
                                          ? ` (${[
                                              eq.nf_retorno_has_xml ? 'XML' : '',
                                              eq.nf_retorno_has_pdf ? 'PDF' : '',
                                            ]
                                              .filter(Boolean)
                                              .join('+')})`
                                          : ''}
                                      </span>
                                    </button>
                                  )}
                                  {nfStage === 'SEM_NF_ARMAZENAGEM' && (
                                    <button
                                      type="button"
                                      onClick={() => canQuickNfRetorno && openQuickNfRetornoModal([eq.rg], eq)}
                                      title="Sem NF de Armazenagem — clique para editar"
                                      className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold leading-none text-rose-800 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-200 hover:bg-rose-100 transition"
                                    >
                                      <AlertTriangle className="h-3 w-3 shrink-0" />
                                      <span>Sem NF de Armazenagem</span>
                                    </button>
                                  )}
                                  {nfStage === 'RECOLHIDO' && (
                                    <button
                                      type="button"
                                      onClick={() => canQuickNfRetorno && openQuickNfRetornoModal([eq.rg], eq)}
                                      title={`Recolhido pela Metalfrio${collectedDateBr ? ` em ${collectedDateBr}` : ''}${eq.nf_retorno_num ? ` · NF #${eq.nf_retorno_num}` : ''}${eq.nf_retorno_collected_by ? ` · ${eq.nf_retorno_collected_by}` : ''}`}
                                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold leading-none text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200 hover:bg-emerald-100 transition"
                                    >
                                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                                      <span>
                                        Recolhido MTF{collectedDateBr ? ` · ${collectedDateBr}` : ''}
                                        {eq.nf_retorno_num ? ` · #${eq.nf_retorno_num}` : ''}
                                      </span>
                                    </button>
                                  )}
                                  {hasArmInfo && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenEquipment(eq.rg)}
                                      title={`NF de Armazenagem / Remessa${eq.nf_armazenagem_num ? ` #${eq.nf_armazenagem_num}` : ''} — clique para abrir a ficha`}
                                      className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold leading-none text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200 hover:bg-indigo-100 transition"
                                    >
                                      <FileCode2 className="h-3 w-3 shrink-0" />
                                      <span>
                                        NF Remessa{eq.nf_armazenagem_num ? ` #${eq.nf_armazenagem_num}` : ''}
                                        {eq.nf_armazenagem_has_xml || eq.nf_armazenagem_has_pdf
                                          ? ` (${[
                                              eq.nf_armazenagem_has_xml ? 'XML' : '',
                                              eq.nf_armazenagem_has_pdf ? 'PDF' : '',
                                            ]
                                              .filter(Boolean)
                                              .join('+')})`
                                          : ''}
                                      </span>
                                    </button>
                                  )}
                                  {blocked && (
                                    <span
                                      title="Equipamento BLOQUEADO"
                                      className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase text-red-700 dark:text-red-300"
                                    >
                                      <AlertTriangle className="w-3 h-3" />
                                      BLOQ
                                    </span>
                                  )}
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
                                  <div className="text-[11px] text-slate-700 dark:text-slate-300 max-w-xs truncate" title={eq.tag_comment}>
                                    {eq.tag_comment}
                                  </div>
                                )}
                              </div>
                            </td>
                          );
                        }
                        if (col.key === 'status') {
                          return (
                            <td key={col.key} className="px-3 py-2.5 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: stColor }} />
                                {val}
                              </span>
                            </td>
                          );
                        }
                        return (
                          <td
                            key={col.key}
                            className={`px-3 py-2.5 whitespace-nowrap text-slate-800 dark:text-slate-200 ${
                              col.mono ? 'font-mono tabular-nums text-[13px]' : ''
                            }`}
                          >
                            {val || '—'}
                          </td>
                        );
                      })}

                      <td className="no-print px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canQuickNfRetorno && isEligibleForNfRetorno(eq) && (() => {
                            const rowNfStage = getEquipmentNfRetornoStage(eq);
                            const rowCat = getReturnCategoryLabel(eq);
                            return (
                              <button
                                type="button"
                                onClick={() => openQuickNfRetornoModal([eq.rg], eq)}
                                title={
                                  rowNfStage === 'RECOLHIDO'
                                    ? `Recolhido pela Metalfrio (${formatIsoDateBr(eq.nf_retorno_collected_date) || 'confirmado'}) — clique para editar`
                                    : rowNfStage === 'ENVIADA_MTF'
                                    ? `NF Retorno enviada p/ Metalfrio (${formatIsoDateBr(eq.nf_retorno_date) || 'enviada'}) — clique para marcar Recolhido ou editar`
                                    : rowNfStage === 'SEM_NF_ARMAZENAGEM'
                                    ? 'Sem NF de Armazenagem — clique para editar'
                                    : `Marcar NF de Retorno enviada p/ Metalfrio (${rowCat})`
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md border transition ${
                                  rowNfStage === 'RECOLHIDO'
                                    ? 'border-emerald-300 text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100'
                                    : rowNfStage === 'ENVIADA_MTF'
                                    ? 'border-blue-300 text-blue-800 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100'
                                    : rowNfStage === 'SEM_NF_ARMAZENAGEM'
                                    ? 'border-rose-300 text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100'
                                    : 'border-amber-300 text-amber-800 dark:text-amber-200 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100'
                                }`}
                              >
                                {rowNfStage === 'RECOLHIDO' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <Receipt className="w-3.5 h-3.5" />
                                )}
                                <span className="hidden xl:inline">
                                  {rowNfStage === 'RECOLHIDO'
                                    ? 'Recolhido'
                                    : rowNfStage === 'ENVIADA_MTF'
                                    ? 'NF Enviada'
                                    : rowNfStage === 'SEM_NF_ARMAZENAGEM'
                                    ? 'Sem NF Armaz.'
                                    : 'NF Retorno'}
                                </span>
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => {
                              setLabelInitialMode('QR');
                              setLabelModalItems([eq]);
                            }}
                            title="Ver no QR code / Etiqueta Pimaco"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          {(canEdit || canBatch) && (
                            <button
                              type="button"
                              onClick={() => openMarkModal([eq.rg], eq)}
                              title="Marcar / comentar equipamento"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border ${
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
                            onClick={() => onOpenEquipment(eq.rg)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Abrir
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="no-print px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>Por página:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>
              Página {page} de {data?.totalPages ?? 1}
            </span>
            <button
              type="button"
              disabled={!data || page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <ColumnConfiguratorModal
        open={colModalOpen}
        prefs={colPrefs}
        customFieldCatalogs={customFieldCatalogs}
        isAdmin={isAdmin}
        adminConfig={stockColumnsConfig}
        onClose={() => setColModalOpen(false)}
        onSave={saveColumnPreferences}
        onSaveAdminConfig={saveAdminColumnsConfig}
      />

      {/* Batch Edit Modal */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleBatchSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base">
                Edição em Lote ({selectedRgs.length} equipamentos)
              </h3>
              <button type="button" onClick={() => setBatchModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">Alterar Status (opcional)</label>
                <select
                  value={batchUpdates.status}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {statusCatalog.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alterar Condição (opcional)</label>
                <select
                  value={batchUpdates.condicao}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, condicao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {condicaoCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alterar CDD (opcional)</label>
                <select
                  value={batchUpdates.cdd}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, cdd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {cddCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alterar Rua (opcional)</label>
                <input
                  type="text"
                  value={batchUpdates.rua}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, rua: e.target.value }))}
                  placeholder="Deixe em branco para manter atual (ex: Rua A, Corredor 2)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Adicionar Observação em Lote (opcional)</label>
                <textarea
                  rows={2}
                  value={batchUpdates.observation}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, observation: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  placeholder="Ex: Conferido na baia 3 da oficina"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Aplicar Alterações
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Equipment Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base">Cadastrar Novo Equipamento</h3>
              <button type="button" onClick={() => setCreateModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">RG *</label>
                <input
                  required
                  value={newEquip.rg}
                  onChange={(e) => setNewEquip((p) => ({ ...p, rg: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Etiqueta</label>
                <input
                  value={newEquip.etiqueta}
                  onChange={(e) => setNewEquip((p) => ({ ...p, etiqueta: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">CDD</label>
                <select
                  value={newEquip.cdd}
                  onChange={(e) => setNewEquip((p) => ({ ...p, cdd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {cddCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Logomarca</label>
                <input
                  value={newEquip.logomarca}
                  onChange={(e) => setNewEquip((p) => ({ ...p, logomarca: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Modelo</label>
                <input
                  value={newEquip.modelo}
                  onChange={(e) => setNewEquip((p) => ({ ...p, modelo: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status</label>
                <select
                  value={newEquip.status}
                  onChange={(e) => setNewEquip((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {statusCatalog.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Condição</label>
                <select
                  value={newEquip.condicao}
                  onChange={(e) => setNewEquip((p) => ({ ...p, condicao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {condicaoCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Voltagem</label>
                <input
                  value={newEquip.voltagem}
                  onChange={(e) => setNewEquip((p) => ({ ...p, voltagem: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Rua</label>
                <input
                  value={newEquip.rua}
                  onChange={(e) => setNewEquip((p) => ({ ...p, rua: e.target.value }))}
                  placeholder="Ex: Rua A / Galpão 1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Descrição</label>
                <input
                  value={newEquip.descricao}
                  onChange={(e) => setNewEquip((p) => ({ ...p, descricao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Cadastrar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark / Comment / Highlight Modal */}
      {markModalRgs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleMarkSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <Tag className="w-4 h-4 text-cyan-600" />
                Marcar & Comentar ({markModalRgs.length} {markModalRgs.length === 1 ? 'equipamento' : 'equipamentos'})
              </h3>
              <button type="button" onClick={() => setMarkModalRgs(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">Categoria da Marcação</label>
                <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-1">
                  {mergedTagOptions.map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs font-medium ${
                        markTagType === opt.value
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="markTagType"
                        checked={markTagType === opt.value}
                        onChange={() => setMarkTagType(opt.value)}
                      />
                      <span className={`px-2 py-0.5 rounded border text-[11px] ${opt.badgeClass}`}>{opt.label}</span>
                    </label>
                  ))}
                  <label
                    className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs font-medium ${
                      markTagType === ''
                        ? 'border-red-500 bg-red-50/50 dark:bg-red-950/20'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="markTagType"
                      checked={markTagType === ''}
                      onChange={() => setMarkTagType('')}
                    />
                    <span className="text-slate-600 dark:text-slate-300">Remover marcação e cor</span>
                  </label>
                </div>
              </div>

              {markTagType !== '' && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">Comentário (exibido na lista)</label>
                    <textarea
                      rows={3}
                      value={markComment}
                      onChange={(e) => setMarkComment(e.target.value)}
                      placeholder="Ex: Saiu em contingência para evento, aguardando conferência de OS..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 cursor-pointer text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={markHighlight}
                      onChange={(e) => setMarkHighlight(e.target.checked)}
                      className="w-4 h-4 rounded"
                    />
                    <span>Destacar equipamento com outra cor na tabela do painel</span>
                  </label>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMarkModalRgs(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={markSaving}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-60"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                {markSaving ? 'Salvando...' : 'Salvar Marcação'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Delete Confirmation Modal */}
      {deleteConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-red-200 dark:border-red-900 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-red-700 dark:text-red-400 flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                Excluir {selectedRgs.length} {selectedRgs.length === 1 ? 'Equipamento' : 'Equipamentos'}
              </h3>
              <button type="button" onClick={() => setDeleteConfirmOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Tem certeza que deseja excluir permanentemente <strong>{selectedRgs.length}</strong> equipamento(s) selecionado(s) do painel de estoque?
            </p>
            <div className="max-h-28 overflow-y-auto p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300">
              {selectedRgs.slice(0, 20).join(', ')}
              {selectedRgs.length > 20 ? ` e mais ${selectedRgs.length - 20}...` : ''}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => setDeleteConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={handleBatchDeleteConfirm}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60"
              >
                {deletingBatch ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
      <BarcodeLabelModal
        isOpen={labelModalItems.length > 0}
        onClose={() => setLabelModalItems([])}
        equipments={labelModalItems}
        company={company}
        initialViewMode={labelInitialMode}
      />

      {/* Quick Nota de Retorno Metalfrio Modal */}
      {quickNfRgs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleQuickNfRetornoSubmit}
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-base flex items-center gap-2 text-blue-700 dark:text-blue-300">
                <Receipt className="w-4 h-4" />
                NF de Retorno · Metalfrio ({quickNfRgs.length}{' '}
                {quickNfRgs.length === 1 ? 'equipamento' : 'equipamentos'})
              </h3>
              <button
                type="button"
                onClick={() => setQuickNfRgs(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono text-slate-700 dark:text-slate-200 max-h-20 overflow-y-auto">
                RG: {quickNfRgs.join(', ')}
              </div>

              <div>
                <label className="block font-medium mb-1.5 text-slate-600 dark:text-slate-300">
                  Etapa do Retorno para Metalfrio
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickNfStage('ENVIADA_MTF')}
                    className={`p-2.5 rounded-lg border font-semibold text-left transition flex flex-col gap-0.5 ${
                      quickNfStage === 'ENVIADA_MTF'
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Receipt className="w-3.5 h-3.5" />
                      NF Enviada p/ MTF
                    </span>
                    <span className={`text-[10px] font-normal ${quickNfStage === 'ENVIADA_MTF' ? 'text-blue-100' : 'text-slate-500'}`}>
                      Com data de envio
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickNfStage('SEM_NF_ARMAZENAGEM')}
                    className={`p-2.5 rounded-lg border font-semibold text-left transition flex flex-col gap-0.5 ${
                      quickNfStage === 'SEM_NF_ARMAZENAGEM'
                        ? 'bg-rose-600 text-white border-rose-700'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Sem NF Armazenagem
                    </span>
                    <span className={`text-[10px] font-normal ${quickNfStage === 'SEM_NF_ARMAZENAGEM' ? 'text-rose-100' : 'text-slate-500'}`}>
                      Faltando NF armazenagem
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickNfStage('RECOLHIDO')}
                    className={`p-2.5 rounded-lg border font-semibold text-left transition flex flex-col gap-0.5 ${
                      quickNfStage === 'RECOLHIDO'
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5" />
                      Recolhido MTF
                    </span>
                    <span className={`text-[10px] font-normal ${quickNfStage === 'RECOLHIDO' ? 'text-emerald-100' : 'text-slate-500'}`}>
                      Coleta concluída
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickNfStage('PENDENTE')}
                    className={`p-2.5 rounded-lg border font-semibold text-left transition flex flex-col gap-0.5 ${
                      quickNfStage === 'PENDENTE'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>Aguardando NF</span>
                    <span className={`text-[10px] font-normal ${quickNfStage === 'PENDENTE' ? 'text-amber-100' : 'text-slate-500'}`}>
                      Voltar p/ pendente
                    </span>
                  </button>
                </div>
              </div>

              {quickNfStage !== 'PENDENTE' && quickNfStage !== 'SEM_NF_ARMAZENAGEM' && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                        Número da NF de Retorno
                      </label>
                      <input
                        type="text"
                        value={quickNfNumber}
                        onChange={(e) => setQuickNfNumber(e.target.value)}
                        placeholder="Ex: 001234"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                        Data de Envio p/ Metalfrio
                      </label>
                      <input
                        type="date"
                        value={quickNfSentDate}
                        onChange={(e) => setQuickNfSentDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                      />
                    </div>
                  </div>

                  {quickNfStage === 'RECOLHIDO' && (
                    <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-medium mb-1 text-emerald-900 dark:text-emerald-200">
                            Data do Recolhimento
                          </label>
                          <input
                            type="date"
                            value={quickNfCollectedDate}
                            onChange={(e) => setQuickNfCollectedDate(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-medium mb-1 text-emerald-900 dark:text-emerald-200">
                            Motorista / Romaneio / Resp.
                          </label>
                          <input
                            type="text"
                            value={quickNfCollectedBy}
                            onChange={(e) => setQuickNfCollectedBy(e.target.value)}
                            placeholder="Ex: Transp. Metalfrio · João"
                            className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800"
                          />
                        </div>
                      </div>
                      <label className="flex items-start gap-2 text-[11px] text-emerald-900 dark:text-emerald-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={quickNfRecordExit}
                          onChange={(e) => setQuickNfRecordExit(e.target.checked)}
                          className="mt-0.5 rounded border-emerald-400"
                        />
                        <span>
                          Também dar <strong>baixa / saída no Estoque</strong> agora (o equipamento continuará visível na aba <em>NF Retorno · MTF</em> como Recolhido).
                        </span>
                      </label>
                    </div>
                  )}

                  <div>
                    <label className="block font-medium mb-1 text-slate-600 dark:text-slate-300">
                      Observação / Lote (opcional)
                    </label>
                    <input
                      type="text"
                      value={quickNfNotes}
                      onChange={(e) => setQuickNfNotes(e.target.value)}
                      placeholder="Ex: Lote sucata maio / Retido Hub Gama"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setQuickNfRgs(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={quickNfSaving}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
                  quickNfStage === 'RECOLHIDO'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : quickNfStage === 'PENDENTE'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {quickNfSaving ? 'Salvando...' : 'Confirmar Etapa'}
              </button>
            </div>
          </form>
        </div>
      )}

      <BatchFiscalModal
        open={batchFiscalOpen}
        selectedRgs={selectedRgs}
        onClose={() => setBatchFiscalOpen(false)}
        onSuccess={(count, nfLabel) => {
          setBatchFiscalOpen(false);
          setSelectedRgs([]);
          setBatchFeedback(`${nfLabel} anexada com sucesso para ${count} equipamento(s)!`);
          loadEquipments();
        }}
      />
        </>
      )}
    </div>
  );
};
