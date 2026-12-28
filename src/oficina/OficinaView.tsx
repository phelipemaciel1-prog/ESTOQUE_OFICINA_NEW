import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  BellRing,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  Flame,
  FolderOpen,
  GitMerge,
  LayoutGrid,
  List,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Smartphone,
  Tag,
  Wrench,
  X,
} from 'lucide-react';
import { playScannerTone } from '../lib/scannerAudio';
import type { AuthUser, CatalogItem, CompanySettings } from '../types';
import {
  type AppConfig,
  type AttachmentSlotKey,
  type ChecklistPdfData,
  type CustomOficinaTab,
  type OficinaMoveTargetTab,
  CUSTOM_OFICINA_TAB_COLORS,
  DEFAULT_CONFIG,
  TECH_PRIORITY_SEALS,
  buildOrderPatchForTargetTab,
  buildReopenToCheckPatch,
  canRoleEvaluateOrder,
  formatIsoDateBr,
  getNormalizedScheduledDate,
  getNowTimestampPtBr,
  ATTACHMENT_SLOTS,
  getOrderActiveCustomTab,
  getOrderConferenceOrigin,
  getOrderOficinaTabKey,
  getTechBenchInfo,
  getTechPrioritySealMeta,
  getTodayFormatted,
  getTodayIsoLocal,
  getUnreadNotesCountForSide,
  getWeeklyWorkshopSummary,
  hasOrderBeenTouched,
  hasReopenRequest,
  isBudgetClosedInCold,
  isHigienizacaoOrder,
  isLegacyEvaluationOrder,
  isOrderAwaitingConference,
  isOrderAwaitingParts,
  isOrderBlocked,
  isOrderCheckedInOficina,
  isOrderCompleted,
  isOrderInAwaitingOsReprocessoTab,
  isOrderInAwaitingPartsTab,
  isOrderInTechBenchTab,
  isOrderNotEvaluatedInOficina,
  isOrderOverdueEffective,
  isOrderOverdueScheduled,
  isOrderPendingAdminReview,
  isOrderSegregatedInOficina,
  isOrderWaitingTrocaPecaApproval,
  isPlaceholderParecer,
  isPriorityOfToday,
  resolveOrderOperationalStage,
  shiftIsoDateLocal,
  situationRequiresPauseReason,
  type OrderAttachmentMeta,
  type OrderPriority,
  type ServiceOrder,
  type TechPrioritySeal,
  type TechnicianUserOption,
} from './types';
import {
  buildAttachmentFileName,
  copyOrderAttachmentsLocally,
  deleteAllOrderAttachments,
  renameOrderAttachmentsLocally,
  retryPendingAttachmentUploadsDetailed,
  saveAttachmentFile,
  saveAutoBackupSnapshot,
} from './utils/attachmentsDb';
import {
  approvePartSwapOnServer,
  authorizeOrderOnServer,
  concludeOficinaOrder,
  deleteSingleOficinaOrder,
  dismissOrderReopen,
  fetchOficinaTechnicianUsers,
  fetchPendingPartRequestsCount,
  fetchServerAttachmentList,
  fetchServerSyncStateWithError,
  fetchWorkshopPartNames,
  mergeOficinaOrdersOnServer,
  type OrderVersionConflict,
  pushServerSyncState,
  releaseOrderPartOnServer,
  resolveReturnToAdmOnServer,
  respondOpenRequestOnServer,
  returnOrderToTech,
  saveSingleOficinaOrder,
  type ServerAttachmentListItem,
  shouldApplyServerWorkshopState,
  shouldAutoPushWorkshopState,
  shouldForceInitialWorkshopSync,
  shouldPreserveLocalWorkshopOrders,
  shouldSeedUninitializedWorkshopServer,
  type StockAttachmentListItem,
  type StockMaintenanceEquipment,
  syncStockConditionFromOficina,
  syncTechnicianParecerToServer,
  updateServerOsNumber,
} from './utils/networkSync';
import {
  CONFIG_STORAGE_KEY,
  loadConfigWithMigration,
  loadOrdersWithMigration,
  loadPartsWithMigration,
  mergeWithDefaultConfig,
  normalizeOrderRecord,
  ORDERS_STORAGE_KEY,
  PARTS_STORAGE_KEY,
} from './utils/storageMigration';
import {
  findAllOficinaDuplicateGroups,
  findOrderDuplicateCandidates,
  mergeOrdersWithChoices,
  normalizeOrderRgForLookup,
  orderRgsConflict,
} from './utils/orderIntegration';
import { hydrateOrdersWithServerAttachments } from './utils/attachmentHydration';
import { getStockOrderFields } from './utils/stockOrderFields';
import { AttachmentViewerModal } from './components/AttachmentViewerModal';
import { AttachmentsFolderModal } from './components/AttachmentsFolderModal';
import { BackupModal } from './components/BackupModal';
import { ChecklistPdfModal } from './components/ChecklistPdfModal';
import { CompletedTableView } from './components/CompletedTableView';
import { DashboardView } from './components/DashboardView';
import { DuplicatesCleanupModal } from './components/DuplicatesCleanupModal';
import { EquipmentHistoryModal } from './components/EquipmentHistoryModal';
import { ImportModal, type OrderIntegrationPlan } from './components/ImportModal';
import { LabelsPrintView } from './components/LabelsPrintView';
import { OrderMergeReviewModal } from './components/OrderMergeReviewModal';
import { OrderModal } from './components/OrderModal';
import { OSSummaryModal } from './components/OSSummaryModal';
import { PartsCatalogView } from './components/PartsCatalogView';
import { PrintOrdersModal, type PrintOrdersLayoutMode } from './components/PrintOrdersModal';
import { QrLabelModal } from './components/QrLabelModal';
import { SettingsModal } from './components/SettingsModal';
import { SystemManualModal } from './components/SystemManualModal';
import { TableView } from './components/TableView';
import { MobileTechnicianView } from './components/MobileTechnicianView';
import { MetalfrioBatchModal } from './components/MetalfrioBatchModal';
import { ColdReconcileModal, type ColdReconcilePatch } from './components/ColdReconcileModal';
import { OficinaKanbanBoard } from './components/OficinaKanbanBoard';
import { QuickConferenceDrawer } from './components/QuickConferenceDrawer';
import { BatchRgPriorityModal } from './components/BatchRgPriorityModal';
import {
  applyBatchRgPriorityPlan,
  type BatchRgIntent,
  type BatchRgPriorityPlan,
} from './utils/batchRgPriority';

import type { BrowserNotificationPreferences } from '../lib/browserNotifications';

interface OficinaViewProps {
  user: AuthUser;
  syncTrigger: number;
  onOpenEquipmentInStock: (rg: string) => void;
  onStockUpdated: () => void;
  focusedRg?: string | null;
  onClearFocusedRg?: () => void;
  company?: CompanySettings;
  catalogs?: CatalogItem[];
  browserNotifActive?: boolean;
  browserNotifPrefs?: BrowserNotificationPreferences;
  onOpenBrowserNotifications?: () => void;
}

type OficinaSubTab =
  | 'stock_maint'
  | 'not_evaluated'
  | 'tech_bench'
  | 'awaiting_os_reprocesso'
  | 'awaiting_parts'
  | 'to_check'
  | 'checked'
  | 'completed'
  | 'segregated'
  | 'labels'
  | 'catalog'
  | 'dashboard'
  | `custom:${string}`;

const OFICINA_DRAG_MIME = 'application/x-oficina-order-ids';

type OficinaQueueTableSubTab =
  | 'not_evaluated'
  | 'tech_bench'
  | 'awaiting_os_reprocesso'
  | 'awaiting_parts'
  | 'to_check'
  | 'checked'
  | 'segregated'
  | `custom:${string}`;

function isOficinaQueueTableSubTab(tab: OficinaSubTab): tab is OficinaQueueTableSubTab {
  return (
    tab === 'not_evaluated' ||
    tab === 'tech_bench' ||
    tab === 'awaiting_os_reprocesso' ||
    tab === 'awaiting_parts' ||
    tab === 'to_check' ||
    tab === 'checked' ||
    tab === 'segregated' ||
    tab.startsWith('custom:')
  );
}

const SYNC_TS_KEY = 'c_oficina_server_updated_at';

interface PendingOrderMerge {
  sourceOrder: ServiceOrder;
  candidates: ServiceOrder[];
  reason?: 'open_rg' | 'os_orcamento' | 'os_reprocesso' | null;
}

function normalizeRgKey(val: string): string {
  return normalizeOrderRgForLookup(val);
}

export const OficinaView: React.FC<OficinaViewProps> = ({
  user,
  syncTrigger,
  onOpenEquipmentInStock,
  onStockUpdated,
  focusedRg,
  onClearFocusedRg,
  company,
  catalogs = [],
  browserNotifActive,
  browserNotifPrefs,
  onOpenBrowserNotifications,
}) => {
  const [subTab, setSubTab] = useState<OficinaSubTab>('to_check');
  const [isMobileTechMode, setIsMobileTechMode] = useState<boolean>(() => user.role === 'TECNICO');
  const [orders, setOrders] = useState<ServiceOrder[]>(() => loadOrdersWithMigration([]));
  const [parts, setParts] = useState<string[]>(() => loadPartsWithMigration());
  const [config, setConfig] = useState<AppConfig>(() => loadConfigWithMigration());
  const [tableZoom, setTableZoom] = useState<number>(() => {
    const cfg = loadConfigWithMigration();
    return typeof cfg.tableZoom === 'number' ? cfg.tableZoom : 100;
  });

  const [stockMaintenance, setStockMaintenance] = useState<StockMaintenanceEquipment[]>([]);
  const [serverAttachmentList, setServerAttachmentList] = useState<ServerAttachmentListItem[]>([]);
  const [stockAttachmentList, setStockAttachmentList] = useState<StockAttachmentListItem[]>([]);
  const [onlyWithoutOs, setOnlyWithoutOs] = useState(false);
  const [kpiQuickFilter, setKpiQuickFilter] = useState<
    | null
    | 'awaiting_return'
    | 'overdue'
    | 'no_tech'
    | 'awaiting_parts'
    | 'awaiting_conference'
    | 'unread_notes'
    | 'reopen_requests'
  >(null);
  const [viewLayout, setViewLayout] = useState<'table' | 'kanban'>(() => {
    try {
      return localStorage.getItem('c_oficina_view_layout') === 'kanban' ? 'kanban' : 'table';
    } catch {
      return 'table';
    }
  });
  const handleSelectViewLayout = useCallback((layout: 'table' | 'kanban') => {
    setViewLayout(layout);
    try {
      localStorage.setItem('c_oficina_view_layout', layout);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [quickConferenceOpen, setQuickConferenceOpen] = useState(false);
  const [quickConferenceSource, setQuickConferenceSource] = useState<'conference' | 'selection'>('conference');
  const [quickSelectedOrderIds, setQuickSelectedOrderIds] = useState<string[]>([]);
  const [quickConferenceOrderId, setQuickConferenceOrderId] = useState<string | null>(null);
  const [releasingOrderId, setReleasingOrderId] = useState<string | null>(null);
  const [resolveReturnTarget, setResolveReturnTarget] = useState<ServiceOrder | null>(null);
  const [resolveReturnReply, setResolveReturnReply] = useState('');
  const [resolveReturnBusy, setResolveReturnBusy] = useState(false);
  const [refuseOpenTarget, setRefuseOpenTarget] = useState<ServiceOrder | null>(null);
  const [refuseOpenReason, setRefuseOpenReason] = useState('');
  const [refuseOpenBusy, setRefuseOpenBusy] = useState(false);
  const [refusePartSwapTarget, setRefusePartSwapTarget] = useState<ServiceOrder | null>(null);
  const [refusePartSwapReason, setRefusePartSwapReason] = useState('');
  const [refusePartSwapBusy, setRefusePartSwapBusy] = useState(false);
  const [workflowActionBusyId, setWorkflowActionBusyId] = useState<string | null>(null);
  const [pendingPartRequestsCount, setPendingPartRequestsCount] = useState<number>(0);
  const [showKpiStrip, setShowKpiStrip] = useState(false);
  const [showWeeklySummary, setShowWeeklySummary] = useState(false);
  const [pcAgendaDate, setPcAgendaDate] = useState<string>(() => getTodayIsoLocal());
  const [settingsFocusSection, setSettingsFocusSection] = useState<'custom_tabs' | null>(null);
  const [draggingOrderIds, setDraggingOrderIds] = useState<string[]>([]);
  const [dragOverTabId, setDragOverTabId] = useState<OficinaSubTab | null>(null);
  const [filterByPcAgendaDate, setFilterByPcAgendaDate] = useState(false);
  const [tableFilterResetKey, setTableFilterResetKey] = useState(0);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const [syncStatus, setSyncStatus] = useState<'checking' | 'connected' | 'local-only'>('checking');
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
  const [toastMsg, setToastMsg] = useState('');
  useEffect(() => {
    if (!toastMsg) return;
    const timer = window.setTimeout(() => setToastMsg(''), 6000);
    return () => window.clearTimeout(timer);
  }, [toastMsg]);
  const [technicianUsers, setTechnicianUsers] = useState<TechnicianUserOption[]>([]);
  const [priorityDispatchOrders, setPriorityDispatchOrders] = useState<ServiceOrder[] | null>(null);
  const [priorityDispatchUserId, setPriorityDispatchUserId] = useState<string>('');
  const [priorityDispatchMode, setPriorityDispatchMode] = useState<'AGENDA' | TechPrioritySeal>('AGENDA');
  const [priorityDispatchObs, setPriorityDispatchObs] = useState<string>('');
  const [priorityDispatchDayDate, setPriorityDispatchDayDate] = useState<string>('');
  const [isBatchRgModalOpen, setIsBatchRgModalOpen] = useState<boolean>(false);
  const [stockConcludeQueue, setStockConcludeQueue] = useState<
    Array<{ rg: string; isScrap: boolean }>
  >([]);
  const stockConcludePrompt = stockConcludeQueue[0] || null;
  const enqueueStockConcludePrompts = useCallback(
    (items: Array<{ rg: string; isScrap: boolean }>) => {
      if (items.length === 0) return;
      setStockConcludeQueue((prev) => {
        const seen = new Set(prev.map((x) => normalizeRgKey(x.rg)));
        const next = [...prev];
        for (const item of items) {
          const key = normalizeRgKey(item.rg);
          if (key && !seen.has(key)) {
            seen.add(key);
            next.push(item);
          }
        }
        return next;
      });
    },
    []
  );
  const dismissCurrentStockConcludePrompt = useCallback(() => {
    setStockConcludeQueue((prev) => prev.slice(1));
  }, []);
  const [warehousePartNames, setWarehousePartNames] = useState<string[]>([]);
  const unifiedPartsList = useMemo(() => {
    const byUpper = new Map<string, string>();
    for (const raw of [...parts, ...warehousePartNames]) {
      const clean = String(raw || '').trim();
      if (!clean) continue;
      const key = clean.toUpperCase();
      if (!byUpper.has(key)) byUpper.set(key, clean);
    }
    return Array.from(byUpper.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [parts, warehousePartNames]);

  useEffect(() => {
    let active = true;
    void fetchOficinaTechnicianUsers().then((list) => {
      if (active) setTechnicianUsers(list);
    });
    void fetchPendingPartRequestsCount().then((count) => {
      if (active) setPendingPartRequestsCount(count);
    });
    void fetchWorkshopPartNames().then((names) => {
      if (active) setWarehousePartNames(names);
    });
    return () => {
      active = false;
    };
  }, [syncTrigger]);

  const isApplyingRemoteRef = useRef(false);
  const initialSyncStartedRef = useRef(false);
  const initialSyncCompletedRef = useRef(false);
  const lastServerUpdatedAtRef = useRef<number>((() => {
    try {
      return Number(localStorage.getItem(SYNC_TS_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  })());
  const pushTimerRef = useRef<number | null>(null);
  const inFlightPushCountRef = useRef(0);
  const localMutationSeqRef = useRef(0);
  const latestStateRef = useRef({ orders, parts, config });
  latestStateRef.current = { orders, parts, config };

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [moreMenuOpen]);

  // Modals state
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<ServiceOrder | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [summaryOrder, setSummaryOrder] = useState<ServiceOrder | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [isManualOpen, setIsManualOpen] = useState(false);
  const [folderModalState, setFolderModalState] = useState<{
    isOpen: boolean;
    pickTargetSlot: AttachmentSlotKey | null;
    onPickCallback: ((file: File) => void) | null;
  }>({ isOpen: false, pickTargetSlot: null, onPickCallback: null });
  const [viewerState, setViewerState] = useState<{
    isOpen: boolean;
    orderId: string;
    alternateOrderIds?: string[];
    rg?: string;
    meta: OrderAttachmentMeta | null;
  }>({ isOpen: false, orderId: '', alternateOrderIds: [], rg: '', meta: null });
  const [printOrders, setPrintOrders] = useState<ServiceOrder[] | null>(null);
  const [printInitialMode, setPrintInitialMode] = useState<PrintOrdersLayoutMode>('table');
  const openPrintSelected = (selected: ServiceOrder[], mode: PrintOrdersLayoutMode = 'table') => {
    setPrintInitialMode(mode);
    setPrintOrders(selected);
  };
  const [rgHistoryState, setRgHistoryState] = useState<{
    isOpen: boolean;
    rg: string;
    currentOrderId?: string;
  }>({ isOpen: false, rg: '', currentOrderId: undefined });
  const [qrLabelOrders, setQrLabelOrders] = useState<ServiceOrder[]>([]);
  const [checklistPdfOrder, setChecklistPdfOrder] = useState<ServiceOrder | null>(null);
  const [isMetalfrioBatchOpen, setIsMetalfrioBatchOpen] = useState(false);
  const [isColdReconcileOpen, setIsColdReconcileOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [pendingOrderMerge, setPendingOrderMerge] = useState<PendingOrderMerge | null>(null);
  const [isMergingOrders, setIsMergingOrders] = useState(false);
  const [isDuplicatesModalOpen, setIsDuplicatesModalOpen] = useState(false);
  const [orderConflict, setOrderConflict] = useState<{
    draftOrder: ServiceOrder;
    conflict: OrderVersionConflict;
  } | null>(null);
  const [returnTechTarget, setReturnTechTarget] = useState<ServiceOrder | null>(null);
  const [returnTechReason, setReturnTechReason] = useState('');
  const [returnTechBusy, setReturnTechBusy] = useState(false);
  const [blockModalState, setBlockModalState] = useState<{
    orders: ServiceOrder[];
    reason: string;
  } | null>(null);

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canCreateOs = isAdmin || user.permissions.includes('create_os');
  const canEditOs = isAdmin || user.permissions.includes('edit_os');
  const canConcludeOs = isAdmin || user.permissions.includes('conclude_os');
  const canReturnOsToTech = isAdmin || user.permissions.includes('return_os_to_tech');
  const canReopenOs = isAdmin || user.permissions.includes('reopen_os');
  const canDeleteOs = isAdmin || user.permissions.includes('delete_os');
  const canManageParts = isAdmin || user.permissions.includes('manage_parts');
  const canCreateParts = isAdmin || canManageParts || user.permissions.includes('create_parts');
  const canEditParts = isAdmin || canManageParts || user.permissions.includes('edit_parts');
  const canDeleteParts = isAdmin || canManageParts || user.permissions.includes('delete_parts');
  const canManageSettings = isAdmin || user.permissions.includes('manage_settings');
  const canEdit = canCreateOs || canEditOs || canConcludeOs || canReopenOs || canDeleteOs || canManageParts;
  const canManageTechRequests =
    user.role !== 'TECNICO' && (canEditOs || canCreateOs || canConcludeOs || canReturnOsToTech);

  const customOficinaTabs = useMemo<CustomOficinaTab[]>(
    () => (Array.isArray(config.customOficinaTabs) ? config.customOficinaTabs : []),
    [config.customOficinaTabs]
  );

  const activeCustomTab = useMemo<CustomOficinaTab | null>(() => {
    if (!subTab.startsWith('custom:')) return null;
    const id = subTab.slice('custom:'.length);
    return customOficinaTabs.find((t) => t.id === id) || null;
  }, [subTab, customOficinaTabs]);

  const kanbanMoveTabTargets = useMemo<
    Array<{ id: OficinaMoveTargetTab; label: string; isCustom?: boolean }>
  >(
    () => [
      { id: 'tech_bench', label: 'Bancada do Técnico' },
      { id: 'to_check', label: 'A Conferir' },
      { id: 'not_evaluated', label: 'Não Avaliados' },
      { id: 'awaiting_parts', label: 'Aguardando Peça' },
      { id: 'awaiting_os_reprocesso', label: 'Aguard. OS Reprocesso' },
      { id: 'checked', label: 'Conferidos' },
      ...customOficinaTabs.map((ct) => ({
        id: `custom:${ct.id}` as OficinaMoveTargetTab,
        label: ct.label,
        isCustom: true,
      })),
      ...(canConcludeOs
        ? [{ id: 'completed' as OficinaMoveTargetTab, label: 'Finalizados' }]
        : []),
    ],
    [customOficinaTabs, canConcludeOs]
  );

  // Se uma aba personalizada ativa for excluída nas Configurações, volta com segurança para "Conferir"
  useEffect(() => {
    if (subTab.startsWith('custom:')) {
      const id = subTab.slice('custom:'.length);
      if (!customOficinaTabs.some((t) => t.id === id)) {
        setSubTab('to_check');
      }
    }
  }, [subTab, customOficinaTabs]);

  useEffect(() => {
    const clean = normalizeRgKey(focusedRg || '');
    if (!clean) return;
    const matchedOrders = orders.filter((o) => normalizeRgKey(o.rg) === clean);
    setOnlyWithoutOs(false);
    setKpiQuickFilter(null);
    if (matchedOrders.length > 0) {
      const targetTab = getOrderOficinaTabKey(matchedOrders[0], customOficinaTabs);
      setSubTab(targetTab);
    } else if (stockMaintenance.some((eq) => normalizeRgKey(eq.rg) === clean)) {
      setSubTab('stock_maint');
    } else {
      setSubTab('not_evaluated');
    }
  }, [focusedRg, orders, stockMaintenance, customOficinaTabs]);

  const syncFromServer = useCallback(
    async (allowInitialSnapshot = false) => {
      if (pushTimerRef.current !== null || inFlightPushCountRef.current > 0) return;
      const seqBeforeFetch = localMutationSeqRef.current;
      setIsSyncing(true);
      try {
        const res = await fetchServerSyncStateWithError();
        if (!res.ok) {
          setSyncStatus('local-only');
          setSyncErrorMsg(res.error);
          return;
        }
        // Se o usuário editou algo localmente enquanto a busca no servidor estava em voo, descarta o snapshot antigo
        if (
          localMutationSeqRef.current !== seqBeforeFetch ||
          pushTimerRef.current !== null ||
          inFlightPushCountRef.current > 0
        ) {
          return;
        }
        const srv = res.data;
        setSyncStatus('connected');
        setSyncErrorMsg(null);

        // Reenvia silenciosamente anexos locais que falharam ao subir antes e limpa flags pendentes
        void retryPendingAttachmentUploadsDetailed()
          .then((retryRes) => {
            if (retryRes.syncedCount > 0) {
              const syncedMap = new Map(
                retryRes.syncedItems.map((it) => [`${it.orderId}::${it.slot}`, it])
              );
              setOrders((prev) =>
                prev.map((ord) => {
                  const hasHit = (ord.anexos || []).some((a) => syncedMap.has(`${ord.id}::${a.slot}`));
                  if (!hasHit) return ord;
                  return {
                    ...ord,
                    anexos: (ord.anexos || []).map((a) => {
                      const hit = syncedMap.get(`${ord.id}::${a.slot}`);
                      return hit
                        ? {
                            ...a,
                            fileName: hit.fileName,
                            mimeType: hit.mimeType,
                            size: hit.size,
                            uploadedAt: hit.uploadedAt,
                            pendingSync: false,
                            syncError: undefined,
                          }
                        : a;
                    }),
                  };
                })
              );
              void fetchServerAttachmentList().then((list) => {
                if (Array.isArray(list)) setServerAttachmentList(list);
              });
            }
          })
          .catch(() => undefined);

        const maintList = Array.isArray(srv.stockMaintenanceEquipments) ? srv.stockMaintenanceEquipments : [];
        setStockMaintenance(maintList);
        if (Array.isArray(srv.serverAttachmentList)) {
          setServerAttachmentList(srv.serverAttachmentList);
        }
        if (Array.isArray(srv.stockAttachmentList)) {
          setStockAttachmentList(srv.stockAttachmentList);
        }

        const workingOrders = latestStateRef.current.orders;
        const workingParts = latestStateRef.current.parts;
        let workingConfig = latestStateRef.current.config;

        if (!srv.initialized) {
          if (srv.stockCatalogHints) {
            workingConfig = mergeWithDefaultConfig({
              ...workingConfig,
              cdds: Array.from(new Set([...(workingConfig.cdds || []), ...(srv.stockCatalogHints.cdds || [])])),
              marcas: Array.from(new Set([...(workingConfig.marcas || []), ...(srv.stockCatalogHints.marcas || [])])),
              modelos: Array.from(new Set([...(workingConfig.modelos || []), ...(srv.stockCatalogHints.modelos || [])])),
            });
            isApplyingRemoteRef.current = true;
            setConfig(workingConfig);
          }

          if (
            canEdit &&
            shouldSeedUninitializedWorkshopServer(workingOrders.length, workingParts.length)
          ) {
            const pushed = await pushServerSyncState({
              orders: workingOrders,
              parts: workingParts,
              config: workingConfig,
            });
            if (pushed?.ok) {
              lastServerUpdatedAtRef.current = pushed.updatedAt;
              try {
                localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
              } catch {
                // ignore
              }
            }
          }
          initialSyncCompletedRef.current = true;
          return;
        }

        const serverOrders = Array.isArray(srv.orders) ? srv.orders : [];
        const preserveLocalOrders = shouldPreserveLocalWorkshopOrders(
          workingOrders.length,
          serverOrders.length
        );
        const isTechRole = user.role === 'TECNICO';
        const needsLocalHydration = !initialSyncCompletedRef.current || workingOrders.length === 0;
        const serverChanged =
          !preserveLocalOrders &&
          (shouldApplyServerWorkshopState(srv.updatedAt, lastServerUpdatedAtRef.current) ||
            ((allowInitialSnapshot || needsLocalHydration) && srv.initialized) ||
            (isTechRole && srv.initialized));

        if (preserveLocalOrders && canEdit) {
          const pushed = await pushServerSyncState({
            orders: workingOrders,
            parts: workingParts,
            config: workingConfig,
          });
          if (pushed?.ok) {
            lastServerUpdatedAtRef.current = pushed.updatedAt;
            try {
              localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
            } catch {
              // ignore
            }
          }
        }

        const baseOrders = serverChanged
          ? serverOrders.map((o, idx) => normalizeOrderRecord(o, idx))
          : workingOrders;
        const baseParts =
          serverChanged && Array.isArray(srv.parts) && srv.parts.length > 0 ? srv.parts : workingParts;
        let baseConfig =
          serverChanged && srv.config ? mergeWithDefaultConfig(srv.config) : workingConfig;

        if (srv.stockCatalogHints) {
          baseConfig = mergeWithDefaultConfig({
            ...baseConfig,
            cdds: Array.from(new Set([...(baseConfig.cdds || []), ...(srv.stockCatalogHints.cdds || [])])),
            marcas: Array.from(new Set([...(baseConfig.marcas || []), ...(srv.stockCatalogHints.marcas || [])])),
            modelos: Array.from(new Set([...(baseConfig.modelos || []), ...(srv.stockCatalogHints.modelos || [])])),
          });
        }

        if (serverChanged) {
          if (
            localMutationSeqRef.current !== seqBeforeFetch ||
            pushTimerRef.current !== null ||
            inFlightPushCountRef.current > 0
          ) {
            return;
          }
          isApplyingRemoteRef.current = true;
          setOrders(baseOrders);
          setParts(baseParts);
          setConfig(baseConfig);
          lastServerUpdatedAtRef.current = srv.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(srv.updatedAt));
          } catch {
            // ignore
          }
        }
        initialSyncCompletedRef.current = true;
      } catch (err) {
        setSyncStatus('local-only');
        setSyncErrorMsg(err instanceof Error ? err.message : 'Erro ao sincronizar Oficina.');
      } finally {
        setIsSyncing(false);
      }
    },
    [canEdit, user.role]
  );

  useEffect(() => {
    const forceInitialSync =
      user.role === 'TECNICO' ||
      shouldForceInitialWorkshopSync(
        initialSyncStartedRef.current,
        latestStateRef.current.orders.length
      );
    initialSyncStartedRef.current = true;
    void syncFromServer(forceInitialSync);
  }, [syncFromServer, syncTrigger, user.role]);

  // Sincronização em tempo real tanto para o Técnico quanto para o ADM (ao focar a janela ou a cada 12s)
  useEffect(() => {
    const handleWakeSync = () => {
      if (document.visibilityState === 'visible') {
        void syncFromServer(user.role === 'TECNICO');
      }
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncFromServer(user.role === 'TECNICO');
      }
    }, 12000);
    window.addEventListener('focus', handleWakeSync);
    document.addEventListener('visibilitychange', handleWakeSync);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleWakeSync);
      document.removeEventListener('visibilitychange', handleWakeSync);
    };
  }, [user.role, isMobileTechMode, syncFromServer]);

  // Persist locally & debounce push to shared server
  useEffect(() => {
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
      localStorage.setItem(PARTS_STORAGE_KEY, JSON.stringify(parts));
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
      setLastSavedAt(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
      void saveAutoBackupSnapshot(orders, parts, config);
    } catch {
      // ignore quota issues
    }

    if (isApplyingRemoteRef.current) {
      isApplyingRemoteRef.current = false;
      return;
    }

    localMutationSeqRef.current += 1;

    if (!shouldAutoPushWorkshopState(initialSyncCompletedRef.current, canEdit)) return;

    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
    }
    pushTimerRef.current = window.setTimeout(async () => {
      pushTimerRef.current = null;
      inFlightPushCountRef.current += 1;
      try {
        const pushed = await pushServerSyncState(latestStateRef.current);
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        }
      } finally {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      }
    }, 500);
  }, [orders, parts, config, canEdit]);

  // Hidrata as OS com os anexos reais do servidor (ex.: fotos enviadas pelo técnico no celular) sem gerar re-push
  const hydratedOrders = useMemo(
    () => hydrateOrdersWithServerAttachments(orders, serverAttachmentList),
    [orders, serverAttachmentList]
  );

  const duplicateGroups = useMemo(
    () => findAllOficinaDuplicateGroups(hydratedOrders),
    [hydratedOrders]
  );

  const notEvaluatedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderNotEvaluatedInOficina(o, customOficinaTabs)),
    [hydratedOrders, customOficinaTabs]
  );
  const notEvaluatedCount = notEvaluatedOrders.length;

  const techBenchOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderInTechBenchTab(o, customOficinaTabs)),
    [hydratedOrders, customOficinaTabs]
  );
  const techBenchCount = techBenchOrders.length;
  const techBenchActionCount = useMemo(
    () =>
      techBenchOrders.filter((o) => {
        const info = getTechBenchInfo(o);
        return info.state === 'FINISHED_BY_TECH' || info.state === 'SENT_TO_ADM';
      }).length,
    [techBenchOrders]
  );

  const [techAlertExpanded, setTechAlertExpanded] = useState(true);
  const seenTechSubmissionKeysRef = useRef<Set<string> | null>(null);

  const techSubmittedFeed = useMemo(() => {
    const byId = new Map<string, ServiceOrder>();
    for (const o of techBenchOrders) {
      const info = getTechBenchInfo(o);
      if (info.state === 'FINISHED_BY_TECH' || info.state === 'SENT_TO_ADM') {
        byId.set(o.id, o);
      }
    }
    for (const o of hydratedOrders) {
      if (hasReopenRequest(o) && !byId.has(o.id)) {
        byId.set(o.id, o);
      }
    }
    const list = Array.from(byId.values());
    const parsePtBrStamp = (raw?: string) => {
      const s = String(raw || '').trim();
      const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
      if (!m) return 0;
      return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0)).getTime();
    };
    return list.sort((a, b) => {
      const ia = getTechBenchInfo(a);
      const ib = getTechBenchInfo(b);
      const ta = parsePtBrStamp(ia.finishedAt || ia.sentAt || a.solicitacaoReaberturaEm || a.ultimoEnvioTecnicoEm || ia.openedAt);
      const tb = parsePtBrStamp(ib.finishedAt || ib.sentAt || b.solicitacaoReaberturaEm || b.ultimoEnvioTecnicoEm || ib.openedAt);
      return tb - ta;
    });
  }, [techBenchOrders, hydratedOrders]);

  // Alerta instantâneo (toast + som suave) para o ADM assim que qualquer envio/conclusão do técnico chegar
  useEffect(() => {
    if (user.role === 'TECNICO' || isMobileTechMode) return;
    if (!initialSyncCompletedRef.current) return;
    const makeKey = (o: ServiceOrder) =>
      [
        o.id,
        o.ultimoEnvioTecnicoEm || '',
        o.ultimoEnvioTecnicoTipo || '',
        o.aguardandoConferenciaEm || '',
        o.devolvidoAoAdmEm || '',
        o.solicitacaoAberturaEm || '',
        o.solicitacaoReaberturaEm || '',
        o.trocaPecaAprovacaoSolicitadaEm || '',
        o.trocaPecaPedidoInicialEm || '',
      ].join('|');

    const currentKeys = new Set(techSubmittedFeed.map(makeKey));
    if (seenTechSubmissionKeysRef.current === null) {
      seenTechSubmissionKeysRef.current = currentKeys;
      return;
    }

    const newlyArrived: ServiceOrder[] = [];
    for (const o of techSubmittedFeed) {
      const key = makeKey(o);
      if (!seenTechSubmissionKeysRef.current.has(key)) {
        newlyArrived.push(o);
      }
    }
    seenTechSubmissionKeysRef.current = currentKeys;

    if (newlyArrived.length > 0) {
      const latest = newlyArrived[0];
      const info = getTechBenchInfo(latest);
      const actor = info.finishedBy || info.sentBy || latest.ultimoEnvioTecnicoPor || latest.tecnicoResponsavel || 'Técnico';
      const stamp = info.finishedAt || info.sentAt || latest.solicitacaoReaberturaEm || latest.ultimoEnvioTecnicoEm || '';
      const label =
        info.state === 'FINISHED_BY_TECH'
          ? info.isInitialPartOrder
            ? 'Pedido de Peças concluído'
            : 'OS finalizada pelo técnico'
          : hasReopenRequest(latest)
          ? 'Pedido de reabertura'
          : info.sentLabel || 'Envio do técnico';
      setTechAlertExpanded(true);
      try {
        playScannerTone('valid');
      } catch {
        // ignore audio blocked
      }
      setToastMsg(
        newlyArrived.length === 1
          ? `${actor} enviou RG ${latest.rg || '—'} (${label}${stamp ? ` · ${stamp}` : ''}) — disponível em Bancada do Técnico!`
          : `${newlyArrived.length} novos envios do técnico chegaram em Bancada do Técnico!`
      );
    }
  }, [techSubmittedFeed, user.role, isMobileTechMode]);

  const awaitingOsReprocessoOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderInAwaitingOsReprocessoTab(o, customOficinaTabs)),
    [hydratedOrders, customOficinaTabs]
  );
  const awaitingOsReprocessoCount = awaitingOsReprocessoOrders.length;

  const awaitingPartsTabOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderInAwaitingPartsTab(o, customOficinaTabs)),
    [hydratedOrders, customOficinaTabs]
  );
  const awaitingPartsTabCount = awaitingPartsTabOrders.length;

  const toCheckOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderPendingAdminReview(o, customOficinaTabs)),
    [hydratedOrders, customOficinaTabs]
  );
  const toCheckCount = toCheckOrders.length;

  const customTabCountsMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of customOficinaTabs) {
      counts.set(tab.id, 0);
    }
    for (const o of hydratedOrders) {
      const matched = getOrderActiveCustomTab(o, customOficinaTabs);
      if (matched) {
        counts.set(matched.id, (counts.get(matched.id) || 0) + 1);
      }
    }
    return counts;
  }, [hydratedOrders, customOficinaTabs]);

  const checkedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderCheckedInOficina(o)),
    [hydratedOrders]
  );
  const checkedOrdersCount = checkedOrders.length;

  const segregatedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderSegregatedInOficina(o)),
    [hydratedOrders]
  );
  const segregatedOrdersCount = segregatedOrders.length;
  const blockedOrdersCount = useMemo(
    () => segregatedOrders.filter((o) => isOrderBlocked(o)).length,
    [segregatedOrders]
  );
  const metalfrioPendingCount = useMemo(
    () =>
      hydratedOrders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isLegacyEvaluationOrder(o) &&
          hasOrderBeenTouched(o) &&
          !o.enviadoMetalfrio
      ).length,
    [hydratedOrders]
  );
  const completedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderCompleted(o)),
    [hydratedOrders]
  );
  const completedOrdersCount = completedOrders.length;
  const labelsPendingCount = useMemo(
    () => completedOrders.filter((o) => !o.etiquetaImpressa).length,
    [completedOrders]
  );

  // Fila operacional completa para indicadores do Painel do Dia (inclui Não Avaliados e Conferir)
  const activeOpenKpiOrders = useMemo(
    () =>
      hydratedOrders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderSegregatedInOficina(o) &&
          !isOrderCheckedInOficina(o)
      ),
    [hydratedOrders]
  );

  // Quantidade de equipamentos/OS em aberto na Oficina que ainda NÃO possuem OS Orçamento nem OS Reprocesso
  const openWithoutOsCount = useMemo(
    () =>
      activeOpenKpiOrders.filter(
        (o) => !(o.osOrcamento || '').trim() && !(o.osReprocesso || '').trim()
      ).length,
    [activeOpenKpiOrders]
  );

  const isOrderAwaitingReturn = useCallback((o: ServiceOrder) => {
    const st = (o.statusOS || '').toUpperCase();
    const sit = (o.situacaoAtual || '').toUpperCase();
    return st.includes('RETORNO') || sit.includes('PEÇA') || sit.includes('PECA') || sit.includes('RETORNO');
  }, []);

  const awaitingReturnCount = useMemo(
    () => activeOpenKpiOrders.filter(isOrderAwaitingReturn).length,
    [activeOpenKpiOrders, isOrderAwaitingReturn]
  );

  const slaLimitDays = config.slaCriticalDays ?? config.slaWarningDays ?? 7;
  const isOrderOverdue = useCallback(
    (o: ServiceOrder) => isOrderOverdueEffective(o, slaLimitDays),
    [slaLimitDays]
  );

  const overdueOpenCount = useMemo(
    () => activeOpenKpiOrders.filter(isOrderOverdue).length,
    [activeOpenKpiOrders, isOrderOverdue]
  );

  const noTechOpenCount = useMemo(
    () => activeOpenKpiOrders.filter((o) => !(o.tecnicoResponsavel || '').trim()).length,
    [activeOpenKpiOrders]
  );

  const awaitingPartsCount = useMemo(
    () => activeOpenKpiOrders.filter((o) => isOrderAwaitingParts(o)).length,
    [activeOpenKpiOrders]
  );

  // Conta TODAS as OS não concluídas marcadas como "Terminei" / Aguardando Conferência (inclusive em reprocesso / orçamento encerrado)
  const awaitingConferenceOrders = useMemo(
    () =>
      hydratedOrders.filter(
        (o) => !isOrderCompleted(o) && !isOrderSegregatedInOficina(o) && isOrderAwaitingConference(o)
      ),
    [hydratedOrders]
  );
  const awaitingConferenceCount = awaitingConferenceOrders.length;
  const officeConferenceCount = useMemo(
    () =>
      awaitingConferenceOrders.filter((o) => getOrderConferenceOrigin(o) === 'ESCRITORIO').length,
    [awaitingConferenceOrders]
  );
  const techConferenceCount = awaitingConferenceCount - officeConferenceCount;

  const quickDrawerOrders = useMemo(() => {
    if (quickConferenceSource !== 'selection') {
      return awaitingConferenceOrders;
    }
    const orderById = new Map(hydratedOrders.map((o) => [o.id, o]));
    return quickSelectedOrderIds
      .map((id) => orderById.get(id))
      .filter((o): o is ServiceOrder => Boolean(o));
  }, [quickConferenceSource, awaitingConferenceOrders, hydratedOrders, quickSelectedOrderIds]);

  const handleOpenQuickViewForSelected = useCallback((selected: ServiceOrder[]) => {
    if (!selected || selected.length === 0) return;
    setQuickConferenceSource('selection');
    setQuickSelectedOrderIds(selected.map((o) => o.id));
    setQuickConferenceOrderId(selected[0]?.id || null);
    setQuickConferenceOpen(true);
  }, []);

  const unreadOfficeNotesOrders = useMemo(
    () => hydratedOrders.filter((o) => !isOrderCompleted(o) && getUnreadNotesCountForSide(o, 'OFFICE') > 0),
    [hydratedOrders]
  );
  const unreadOfficeNotesCount = useMemo(
    () => unreadOfficeNotesOrders.reduce((acc, o) => acc + getUnreadNotesCountForSide(o, 'OFFICE'), 0),
    [unreadOfficeNotesOrders]
  );

  const reopenRequestsOrders = useMemo(
    () => hydratedOrders.filter((o) => hasReopenRequest(o)),
    [hydratedOrders]
  );
  const reopenRequestsCount = reopenRequestsOrders.length;

  const returnedToAdmOrders = useMemo(
    () => hydratedOrders.filter((o) => !isOrderCompleted(o) && Boolean(o.devolvidoAoAdm)),
    [hydratedOrders]
  );

  const openRequestOrders = useMemo(
    () => hydratedOrders.filter((o) => !isOrderCompleted(o) && Boolean(o.solicitacaoAbertura)),
    [hydratedOrders]
  );

  const trocaPecaPendingOrders = useMemo(
    () => hydratedOrders.filter((o) => !isOrderCompleted(o) && isOrderWaitingTrocaPecaApproval(o)),
    [hydratedOrders]
  );

  const productivityMetrics = useMemo(() => {
    let higienizacao = 0;
    let teste = 0;
    let embalagem = 0;
    let parados = 0;
    let concluidos = 0;
    const byTechMap = new Map<string, { total: number; higienizacao: number; teste: number; embalagem: number }>();

    for (const o of hydratedOrders) {
      if (isOrderCompleted(o)) {
        concluidos += 1;
        continue;
      }
      const sitNorm = String(o.situacaoAtual || o.statusOS || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const isStopped =
        isOrderBlocked(o) ||
        isOrderAwaitingParts(o) ||
        sitNorm.includes('PARAD') ||
        isOrderWaitingTrocaPecaApproval(o);
      if (isStopped) parados += 1;

      const stage = resolveOrderOperationalStage(o);
      if (stage === 'HIGIENIZACAO') higienizacao += 1;
      else if (stage === 'TESTE') teste += 1;
      else if (stage === 'EMBALAGEM') embalagem += 1;

      const techName = String(o.tecnicoResponsavel || o.bancadaIniciadaPor || '').trim();
      if (techName) {
        const entry = byTechMap.get(techName) || { total: 0, higienizacao: 0, teste: 0, embalagem: 0 };
        entry.total += 1;
        if (stage === 'HIGIENIZACAO') entry.higienizacao += 1;
        else if (stage === 'TESTE') entry.teste += 1;
        else if (stage === 'EMBALAGEM') entry.embalagem += 1;
        byTechMap.set(techName, entry);
      }
    }

    const byTech = Array.from(byTechMap.entries())
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => b.total - a.total);

    return { higienizacao, teste, embalagem, parados, concluidos, byTech };
  }, [hydratedOrders]);

  const handleAuthorizeOrder = async (order: ServiceOrder, authorized: boolean) => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para alterar a autorização técnica desta OS.');
      return;
    }
    if (workflowActionBusyId === order.id) return;
    setWorkflowActionBusyId(order.id);
    try {
      const res = await authorizeOrderOnServer(order.id, {
        authorized,
        tecnicoResponsavel: order.tecnicoResponsavel || '',
        orderSnapshot: order,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao atualizar autorização da OS.');
        return;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(
        authorized
          ? `OS ${order.osOrcamento || order.rg} autorizada para execução técnica!`
          : `Autorização técnica revogada na OS ${order.osOrcamento || order.rg}.`
      );
    } finally {
      setWorkflowActionBusyId(null);
    }
  };

  const handleRespondOpenRequest = async (
    order: ServiceOrder,
    approve: boolean,
    motivoOverride?: string
  ): Promise<boolean> => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para responder pedidos de liberação.');
      return false;
    }
    if (!approve && motivoOverride === undefined) {
      setRefuseOpenTarget(order);
      setRefuseOpenReason('');
      return false;
    }
    if (workflowActionBusyId === order.id) return false;
    setWorkflowActionBusyId(order.id);
    try {
      const res = await respondOpenRequestOnServer(order.id, {
        approve,
        assignRequester: approve,
        motivo:
          motivoOverride?.trim() ||
          (approve ? 'Liberada pelo administrativo' : 'Pedido recusado pelo administrativo'),
        orderSnapshot: order,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao responder pedido de liberação.');
        return false;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(
        approve
          ? `OS ${order.osOrcamento || order.rg} liberada para o técnico iniciar!`
          : `Pedido de liberação da OS ${order.osOrcamento || order.rg} recusado com aviso ao técnico.`
      );
      return true;
    } finally {
      setWorkflowActionBusyId(null);
    }
  };

  const handleConfirmRefuseOpenRequest = async () => {
    if (!refuseOpenTarget) return;
    setRefuseOpenBusy(true);
    try {
      const ok = await handleRespondOpenRequest(
        refuseOpenTarget,
        false,
        refuseOpenReason.trim() || 'Aguarde orientação administrativa antes de iniciar esta OS.'
      );
      if (ok) {
        setRefuseOpenTarget(null);
        setRefuseOpenReason('');
      }
    } finally {
      setRefuseOpenBusy(false);
    }
  };

  const handleApprovePartSwap = async (order: ServiceOrder) => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para aprovar Troca de Peça.');
      return;
    }
    if (workflowActionBusyId === order.id) return;
    setWorkflowActionBusyId(order.id);
    try {
      const res = await approvePartSwapOnServer(order.id, {
        approve: true,
        note: 'Troca de peça aprovada pelo ADM',
        orderSnapshot: order,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao aprovar Troca de Peça.');
        return;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(`Troca de Peça aprovada na OS ${order.osOrcamento || order.rg}! Técnico liberado para continuar.`);
    } finally {
      setWorkflowActionBusyId(null);
    }
  };

  const handleRefusePartSwap = async (order: ServiceOrder, motivoOverride?: string): Promise<boolean> => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para recusar Troca de Peça.');
      return false;
    }
    if (motivoOverride === undefined) {
      setRefusePartSwapTarget(order);
      setRefusePartSwapReason('');
      return false;
    }
    if (workflowActionBusyId === order.id) return false;
    setWorkflowActionBusyId(order.id);
    try {
      const res = await approvePartSwapOnServer(order.id, {
        approve: false,
        motivo:
          motivoOverride.trim() || 'Troca de peça não autorizada pelo ADM. Revisar parecer e peças.',
        orderSnapshot: order,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao recusar Troca de Peça.');
        return false;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(`Troca de Peça recusada na OS ${order.osOrcamento || order.rg} com aviso ao técnico.`);
      return true;
    } finally {
      setWorkflowActionBusyId(null);
    }
  };

  const handleConfirmRefusePartSwap = async () => {
    if (!refusePartSwapTarget) return;
    setRefusePartSwapBusy(true);
    try {
      const ok = await handleRefusePartSwap(
        refusePartSwapTarget,
        refusePartSwapReason.trim() || 'Troca de peça não autorizada pelo ADM. Revisar parecer e peças.'
      );
      if (ok) {
        setRefusePartSwapTarget(null);
        setRefusePartSwapReason('');
      }
    } finally {
      setRefusePartSwapBusy(false);
    }
  };

  const handleResolveReturnToAdm = async (
    order: ServiceOrder,
    respostaOverride?: string
  ): Promise<boolean> => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para responder devoluções do técnico.');
      return false;
    }
    if (respostaOverride === undefined) {
      setResolveReturnTarget(order);
      setResolveReturnReply('');
      return false;
    }
    if (workflowActionBusyId === order.id) return false;
    setWorkflowActionBusyId(order.id);
    try {
      const res = await resolveReturnToAdmOnServer(
        order.id,
        respostaOverride.trim() || 'Pendência analisada e liberada pelo administrativo.',
        order
      );
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao responder devolução.');
        return false;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(`Retorno enviado ao técnico na OS ${order.osOrcamento || order.rg}!`);
      return true;
    } finally {
      setWorkflowActionBusyId(null);
    }
  };

  const handleConfirmResolveReturn = async () => {
    if (!resolveReturnTarget) return;
    setResolveReturnBusy(true);
    try {
      const ok = await handleResolveReturnToAdm(
        resolveReturnTarget,
        resolveReturnReply.trim() || 'Pendência analisada e liberada pelo administrativo.'
      );
      if (ok) {
        setResolveReturnTarget(null);
        setResolveReturnReply('');
      }
    } finally {
      setResolveReturnBusy(false);
    }
  };

  const evaluatedWithoutOsCount = useMemo(
    () =>
      hydratedOrders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isBudgetClosedInCold(o) &&
          !isLegacyEvaluationOrder(o) &&
          hasOrderBeenTouched(o) &&
          !(o.osOrcamento || '').trim() &&
          !(o.osReprocesso || '').trim()
      ).length,
    [hydratedOrders]
  );

  const weeklySummary = useMemo(
    () => getWeeklyWorkshopSummary(hydratedOrders),
    [hydratedOrders]
  );

  const pcAgendaStats = useMemo(() => {
    const scheduled = hydratedOrders.filter(
      (o) => !isOrderBlocked(o) && isPriorityOfToday(o, pcAgendaDate)
    );
    const completedCount = scheduled.filter((o) => isOrderCompleted(o)).length;
    const openTotal = scheduled.length - completedCount;
    const done = scheduled.filter(
      (o) => isOrderCompleted(o) || isOrderCheckedInOficina(o) || isOrderAwaitingConference(o)
    ).length;
    return {
      total: scheduled.length,
      openTotal,
      completedCount,
      done,
      pending: Math.max(0, scheduled.length - done),
    };
  }, [hydratedOrders, pcAgendaDate]);

  const pcScheduledDatesSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of hydratedOrders) {
      if (isOrderBlocked(o) || isOrderCompleted(o)) continue;
      const d = getNormalizedScheduledDate(o);
      if (!d) continue;
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateIso, count]) => ({
        dateIso,
        shortLabel: formatIsoDateBr(dateIso).slice(0, 5),
        count,
      }));
  }, [hydratedOrders]);

  const overdueScheduledOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderOverdueScheduled(o)),
    [hydratedOrders]
  );

  const openTableOrders = useMemo(() => {
    let base = hydratedOrders;
    if (filterByPcAgendaDate) {
      base = base.filter((o) => isPriorityOfToday(o, pcAgendaDate));
    }
    if (!kpiQuickFilter) return base;
    if (kpiQuickFilter === 'awaiting_conference') {
      return filterByPcAgendaDate
        ? awaitingConferenceOrders.filter((o) => isPriorityOfToday(o, pcAgendaDate))
        : awaitingConferenceOrders;
    }
    if (kpiQuickFilter === 'unread_notes') {
      return filterByPcAgendaDate
        ? unreadOfficeNotesOrders.filter((o) => isPriorityOfToday(o, pcAgendaDate))
        : unreadOfficeNotesOrders;
    }
    if (kpiQuickFilter === 'reopen_requests') {
      return filterByPcAgendaDate
        ? reopenRequestsOrders.filter((o) => isPriorityOfToday(o, pcAgendaDate))
        : reopenRequestsOrders;
    }
    const source = filterByPcAgendaDate
      ? activeOpenKpiOrders.filter((o) => isPriorityOfToday(o, pcAgendaDate))
      : activeOpenKpiOrders;
    return source.filter((o) => {
      if (kpiQuickFilter === 'awaiting_return') return isOrderAwaitingReturn(o);
      if (kpiQuickFilter === 'overdue') return isOrderOverdue(o);
      if (kpiQuickFilter === 'no_tech') return !(o.tecnicoResponsavel || '').trim();
      if (kpiQuickFilter === 'awaiting_parts') return isOrderAwaitingParts(o);
      return true;
    });
  }, [
    hydratedOrders,
    activeOpenKpiOrders,
    kpiQuickFilter,
    filterByPcAgendaDate,
    pcAgendaDate,
    awaitingConferenceOrders,
    unreadOfficeNotesOrders,
    reopenRequestsOrders,
    isOrderAwaitingReturn,
    isOrderOverdue,
  ]);

  const resolvedEditingOrder = useMemo(() => {
    if (!editingOrder) return null;
    return hydratedOrders.find((o) => o.id === editingOrder.id) || editingOrder;
  }, [editingOrder, hydratedOrders]);

  const resolvedSummaryOrder = useMemo(() => {
    if (!summaryOrder) return null;
    return hydratedOrders.find((o) => o.id === summaryOrder.id) || summaryOrder;
  }, [summaryOrder, hydratedOrders]);

  // RGs que já possuem ordem em aberto na Oficina (inclui Orçamento Encerrado no Cold se ainda não concluída)
  const openOrderRgsInOficina = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      if (isOrderCompleted(o)) continue;
      const k = normalizeRgKey(o.rg);
      if (k) set.add(k);
    }
    return set;
  }, [orders]);

  // Equipamentos em manutenção no Estoque que ainda NÃO possuem ordem em aberto na Oficina
  const stockMaintWithoutOs = useMemo(
    () => stockMaintenance.filter((eq) => !openOrderRgsInOficina.has(normalizeRgKey(eq.rg))),
    [stockMaintenance, openOrderRgsInOficina]
  );

  const stockMaintenanceRgs = useMemo(
    () => new Set(stockMaintenance.map((m) => normalizeRgKey(m.rg))),
    [stockMaintenance]
  );

  const deductPartsStockForOrders = (
    orderList: ServiceOrder[],
    currentConfig: AppConfig
  ): { updatedOrders: ServiceOrder[]; updatedConfig: AppConfig } => {
    if (!currentConfig.autoDeductPartsStock) {
      return { updatedOrders: orderList, updatedConfig: currentConfig };
    }
    const nextStock = { ...(currentConfig.partsStock || {}) };
    let stockTouched = false;
    const updatedOrders = orderList.map((o) => {
      if (!isOrderCompleted(o)) return o;
      const selected = o.pecasSelecionadas || [];
      const alreadyDeducted = new Set(o.estoqueBaixado || []);
      const newlyDeducted: string[] = [];

      selected.forEach((partName) => {
        if (!alreadyDeducted.has(partName) && nextStock[partName]) {
          const curQty = Number(nextStock[partName].quantity || 0);
          const requestedQty = Math.max(1, Math.floor(Number(o.pecasQuantidades?.[partName] || 1)));
          nextStock[partName] = {
            ...nextStock[partName],
            quantity: Math.max(0, curQty - requestedQty),
          };
          newlyDeducted.push(partName);
          stockTouched = true;
        }
      });

      if (newlyDeducted.length === 0) return o;
      return {
        ...o,
        estoqueBaixado: [...alreadyDeducted, ...newlyDeducted],
      };
    });

    if (!stockTouched) return { updatedOrders: orderList, updatedConfig: currentConfig };
    return {
      updatedOrders,
      updatedConfig: {
        ...currentConfig,
        partsStock: nextStock,
      },
    };
  };

  const synchronizeRenamedOrderAttachments = async (
    orderId: string,
    oldOs: string,
    newOs: string,
    rg: string
  ) => {
    const results = await Promise.allSettled([
      renameOrderAttachmentsLocally(orderId, oldOs, newOs, rg),
      updateServerOsNumber(orderId, oldOs, newOs, rg),
    ] as const);
    const errors: string[] = [];
    if (results[0].status === 'rejected') {
      errors.push(results[0].reason instanceof Error ? results[0].reason.message : 'Falha ao renomear anexos locais.');
    }
    if (results[1].status === 'rejected') {
      errors.push(results[1].reason instanceof Error ? results[1].reason.message : 'Falha ao renomear anexos no servidor.');
    } else {
      const serverResult = results[1].value;
      if (serverResult.ok === false) {
        errors.push(...(serverResult.errors || ['O servidor não confirmou a renomeação dos anexos.']));
      } else if (serverResult.errors?.length) {
        errors.push(...serverResult.errors);
      }
    }
    if (errors.length > 0) {
      setToastMsg(`OS salva, mas houve problema ao renomear anexo(s): ${errors.join(' ')}`);
    }
  };

  const handleSaveOrder = (
    order: ServiceOrder,
    opts?: { alreadySavedOnServer?: boolean; updatedAt?: number }
  ): boolean => {
    if (opts?.alreadySavedOnServer) {
      isApplyingRemoteRef.current = true;
      setOrders((prev) => {
        const has = prev.some((o) => o.id === order.id);
        return has ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
      });
      if (opts.updatedAt) {
        lastServerUpdatedAtRef.current = opts.updatedAt;
        try {
          localStorage.setItem(SYNC_TS_KEY, String(opts.updatedAt));
        } catch {
          // ignore
        }
      }
      return true;
    }

    // Garante que uma linha virtual do Estoque Manut. nunca seja gravada com ID "stock-virtual-..."
    if (order.id.startsWith('stock-virtual-')) {
      const cleanSit =
        String(order.situacaoAtual || '').trim().toUpperCase() === 'EM MANUTENÇÃO (ESTOQUE)'
          ? 'PENDENTE'
          : order.situacaoAtual || 'PENDENTE';
      const cleanStatus =
        String(order.statusOS || '').trim().toUpperCase() === 'EM MANUTENÇÃO (ESTOQUE)'
          ? 'PENDENTE'
          : order.statusOS || cleanSit;
      order = {
        ...order,
        id: `os-${Date.now()}`,
        situacaoAtual: cleanSit,
        statusOS: cleanStatus,
      };
    }

    const exists = orders.some((o) => o.id === order.id);
    if (exists && !canEditOs) return false;
    if (!exists && !canCreateOs && !(user.role === 'TECNICO' && order.stockOrigin)) return false;

    if (config.bloquearOsDuplicada) {
      const dupCheck = findOrderDuplicateCandidates(orders, order);
      if (dupCheck.candidates.length > 0) {
        setPendingOrderMerge({
          sourceOrder: order,
          candidates: dupCheck.candidates,
          reason: dupCheck.reason,
        });
        return false;
      }
    }

    const existing = orders.find((o) => o.id === order.id);
    const oldOs = (existing?.osOrcamento || '').trim();
    const newOs = (order.osOrcamento || '').trim();
    let finalOrder: ServiceOrder = { ...order };
    const stamp = getNowTimestampPtBr();
    const extraHistory: ServiceOrder['historico'] = [];

    if (newOs && newOs !== oldOs && (existing || (order.anexos && order.anexos.length > 0))) {
      void synchronizeRenamedOrderAttachments(order.id, oldOs, newOs, order.rg);
      finalOrder = {
        ...finalOrder,
        anexos: (finalOrder.anexos || []).map((a) => ({
          ...a,
          fileName: buildAttachmentFileName(finalOrder, a.slot, a.fileName),
        })),
      };

      extraHistory.push({
        at: stamp,
        action: `OS Orçamento alterada por ${user.full_name}`,
        detail: `De "${oldOs || '(sem OS)'}" para "${newOs}" · Anexos e Estoque atualizados`,
      });
    }

    // Em qualquer hipótese, reabrir uma OS que estava concluída envia automaticamente para a aba Conferir (preservando Situação/Status)
    if (existing && isOrderCompleted(existing) && !isOrderCompleted(finalOrder)) {
      const reopenPatch = buildReopenToCheckPatch(user.full_name, stamp);
      finalOrder = {
        ...finalOrder,
        ...reopenPatch,
      };
      extraHistory.push({
        at: stamp,
        action: `Reaberta por ${user.full_name}`,
        detail: 'Enviada automaticamente para a aba Conferir (Situação/Status preservados)',
      });
      setToastMsg(`OS ${finalOrder.osOrcamento || finalOrder.rg} reaberta e enviada para a aba Conferir!`);
    }

    void syncTechnicianParecerToServer({
      orderId: finalOrder.id,
      rg: finalOrder.rg,
      parecerTecnico: finalOrder.parecerTecnico,
      situacao: finalOrder.situacaoAtual,
      observacoes: finalOrder.observacoes,
      temperaturaFinal: finalOrder.temperaturaFinal,
    });

    const historyEntry = {
      at: stamp,
      action: exists ? `Editada por ${user.full_name}` : `Criada por ${user.full_name}`,
      detail: `${finalOrder.situacaoAtual || 'EM ABERTO'}${finalOrder.tecnicoResponsavel ? ` • Técnico: ${finalOrder.tecnicoResponsavel}` : ''}`,
    };
    const withHistory: ServiceOrder = {
      ...finalOrder,
      historico: [...(finalOrder.historico || []), ...extraHistory, historyEntry],
    };

    const nextList = exists
      ? orders.map((o) => (o.id === withHistory.id ? withHistory : o))
      : [withHistory, ...orders];

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    const rawTarget = updatedOrders.find((o) => o.id === withHistory.id) || withHistory;
    // Garante que anexos recém-enviados por outro aparelho para esta OS não sejam perdidos no payload
    const liveSrvForOrder = serverAttachmentList.filter((s) => s.order_id === rawTarget.id);
    const savedTarget: ServiceOrder =
      liveSrvForOrder.length > 0
        ? (() => {
            const bySlot = new Map((rawTarget.anexos || []).map((a) => [a.slot, a]));
            let mergedChanged = false;
            for (const srv of liveSrvForOrder) {
              const slotKey = srv.slot as OrderAttachmentMeta['slot'];
              const cur = bySlot.get(slotKey);
              const srvMs = srv.uploaded_at ? Date.parse(srv.uploaded_at) : 0;
              const curMs = cur?.uploadedAt ? Date.parse(cur.uploadedAt) : 0;
              if (!cur || (!cur.pendingSync && Number.isFinite(srvMs) && (!Number.isFinite(curMs) || srvMs >= curMs))) {
                bySlot.set(slotKey, {
                  ...(cur || {}),
                  slot: slotKey,
                  fileName: srv.file_name || cur?.fileName || `${rawTarget.id}_${slotKey}.jpg`,
                  originalName: cur?.originalName || srv.file_name || `${slotKey}.jpg`,
                  mimeType: srv.mime_type || cur?.mimeType || 'image/jpeg',
                  size: Number(srv.size_bytes ?? cur?.size ?? 0),
                  uploadedAt: srv.uploaded_at || cur?.uploadedAt || '',
                  pendingSync: false,
                });
                mergedChanged = true;
              }
            }
            return mergedChanged ? { ...rawTarget, anexos: Array.from(bySlot.values()) } : rawTarget;
          })()
        : rawTarget;
    setOrders(updatedOrders.map((o) => (o.id === savedTarget.id ? savedTarget : o)));
    if (updatedConfig !== config) setConfig(updatedConfig);

    // Save this single OS individually with optimistic version tracking
    inFlightPushCountRef.current += 1;
    void saveSingleOficinaOrder(savedTarget, {
      isNew: !exists,
      expectedVersion: existing?.version,
    })
      .then((res) => {
        if ('conflict' in res && res.conflict) {
          setOrderConflict({ draftOrder: savedTarget, conflict: res });
          setToastMsg(res.error);
          return;
        }
        if ('duplicateConflict' in res && res.duplicateConflict) {
          if (pushTimerRef.current !== null) {
            window.clearTimeout(pushTimerRef.current);
            pushTimerRef.current = null;
          }
          isApplyingRemoteRef.current = true;
          setOrders((prev) =>
            exists && existing
              ? prev.map((o) => (o.id === existing.id ? existing : o))
              : prev.filter((o) => o.id !== savedTarget.id)
          );
          const mappedReason: PendingOrderMerge['reason'] =
            res.code === 'DUPLICATE_OS_ORCAMENTO'
              ? 'os_orcamento'
              : res.code === 'DUPLICATE_OS_REPROCESSO'
                ? 'os_reprocesso'
                : 'open_rg';
          setPendingOrderMerge({
            sourceOrder: savedTarget,
            candidates: [res.conflictOrder],
            reason: mappedReason,
          });
          setToastMsg(res.error);
          return;
        }
        if ('ok' in res && res.ok) {
          if (pushTimerRef.current !== null && updatedConfig === config) {
            window.clearTimeout(pushTimerRef.current);
            pushTimerRef.current = null;
          }
          lastServerUpdatedAtRef.current = res.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(res.updatedAt));
          } catch {
            // ignore
          }
          isApplyingRemoteRef.current = true;
          setOrders((prev) =>
            prev.map((o) => (o.id === res.order.id ? { ...o, version: res.version } : o))
          );
        } else if ('error' in res && res.error) {
          setToastMsg(res.error);
        }
      })
      .finally(() => {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      });

    if (isOrderCompleted(withHistory) && stockMaintenanceRgs.has(normalizeRgKey(withHistory.rg))) {
      const isScrap =
        (withHistory.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
        (withHistory.situacaoAtual || '').toUpperCase().includes('SUCATA');
      enqueueStockConcludePrompts([{ rg: withHistory.rg, isScrap }]);
    }
    return true;
  };

  const handleConfirmOrderMerge = async (
    targetId: string,
    fieldChoices: Partial<Record<keyof ServiceOrder, 'primary' | 'secondary'>> = {}
  ) => {
    if (!pendingOrderMerge || isMergingOrders) return;
    if (pendingOrderMerge.sourceOrder.id === targetId) {
      setPendingOrderMerge(null);
      setIsOrderModalOpen(false);
      return;
    }
    const target =
      orders.find((order) => order.id === targetId) ||
      pendingOrderMerge.candidates.find((order) => order.id === targetId);
    if (!target || orderRgsConflict(target, pendingOrderMerge.sourceOrder)) {
      setToastMsg('A OS principal mudou ou o RG diverge; a unificação foi cancelada sem alterar registros.');
      setPendingOrderMerge(null);
      return;
    }

    setIsMergingOrders(true);
    try {
      const mergedTarget = mergeOrdersWithChoices(
        target,
        pendingOrderMerge.sourceOrder,
        fieldChoices,
        getNowTimestampPtBr(),
        user.full_name
      );
      const sourceId = pendingOrderMerge.sourceOrder.id;
      const serverRes = await mergeOficinaOrdersOnServer({
        targetId,
        sourceId,
        mergedOrder: mergedTarget,
      });
      if (!serverRes.ok) {
        setToastMsg(serverRes.error || 'Falha ao unificar chamados no servidor.');
        return;
      }

      const finalMerged = serverRes.order || mergedTarget;
      void copyOrderAttachmentsLocally(sourceId, targetId, finalMerged);

      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      if (serverRes.updatedAt) {
        lastServerUpdatedAtRef.current = serverRes.updatedAt;
        try {
          localStorage.setItem(SYNC_TS_KEY, String(serverRes.updatedAt));
        } catch {
          // ignore
        }
      }

      isApplyingRemoteRef.current = true;
      setOrders((previous) => {
        const hasTarget = previous.some((o) => o.id === targetId);
        const filtered = previous.filter((order) => order.id !== sourceId);
        return hasTarget
          ? filtered.map((order) => (order.id === targetId ? finalMerged : order))
          : [finalMerged, ...filtered];
      });
      void fetchServerAttachmentList().then((list) => {
        if (Array.isArray(list)) setServerAttachmentList(list);
      });

      const transferred = Number(serverRes.transferredAttachmentsCount || 0);
      setToastMsg(
        `Chamados unificados com sucesso na OS ${finalMerged.osOrcamento || finalMerged.rg || targetId}.` +
          (transferred > 0 ? ` ${transferred} anexo(s) transferido(s) automaticamente.` : '')
      );
      setPendingOrderMerge(null);
      setIsOrderModalOpen(false);
    } finally {
      setIsMergingOrders(false);
    }
  };

  const handleImportOrders = (
    importedOrders: ServiceOrder[],
    mode: 'append' | 'replace',
    integrations: OrderIntegrationPlan[]
  ) => {
    let nextOrders = mode === 'replace' ? [...importedOrders] : [...importedOrders, ...orders];
    let integratedCount = 0;
    let rejectedCount = 0;

    for (const integration of integrations) {
      const target = nextOrders.find((order) => order.id === integration.targetId);
      if (!target || orderRgsConflict(target, integration.incomingOrder)) {
        rejectedCount += 1;
        continue;
      }

      const mergedTarget = mergeOrdersWithChoices(
        target,
        integration.incomingOrder,
        {},
        getNowTimestampPtBr(),
        user.full_name
      );
      if (integration.incomingOrder.id && integration.incomingOrder.id !== integration.targetId) {
        void copyOrderAttachmentsLocally(integration.incomingOrder.id, integration.targetId, mergedTarget);
      }
      nextOrders = nextOrders
        .filter((order) => order.id !== integration.incomingOrder.id)
        .map((order) => (order.id === integration.targetId ? mergedTarget : order));
      integratedCount += 1;
    }

    if (mode === 'replace') {
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      isApplyingRemoteRef.current = true;
      setOrders(nextOrders);
      void pushServerSyncState({
        orders: nextOrders,
        parts,
        config,
        allowReplaceAll: true,
        allowEmptyOverwrite: nextOrders.length === 0,
      }).then((pushed) => {
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        } else {
          setToastMsg('Atenção: não foi possível concluir a substituição completa no servidor.');
        }
      });
    } else {
      setOrders(nextOrders);
    }

    setToastMsg(
      `${importedOrders.length} OS importada(s); ${integratedCount} duplicata(s) integrada(s).` +
        (mode === 'replace' ? ' Backup automático criado antes da substituição.' : '') +
        (rejectedCount ? ` ${rejectedCount} integração(ões) cancelada(s) por divergência de RG ou destino indisponível.` : '')
    );
  };

  const handleInlineUpdate = (
    orderId: string,
    field: keyof ServiceOrder,
    value: string
  ): string | null => {
    if (!canEditOs) return 'Sem permissão para editar OS.';

    // Virtual stock item (equipamento do estoque em manutenção sem OS)
    if (orderId.startsWith('stock-virtual-')) {
      const virtRg = orderId.replace('stock-virtual-', '');
      const stockEq = stockMaintenance.find((e) => e.rg === virtRg);
      if (stockEq) {
        const isTechEvalField =
          field === 'parecerTecnico' && !isPlaceholderParecer(value) && canRoleEvaluateOrder(user.role);
        const stampNow = getNowTimestampPtBr();
        const newOrd: ServiceOrder = {
          ...getStockOrderFields(stockEq),
          id: `os-${Date.now()}`,
          dataAvaliacao: stockEq.data_estoque || getTodayFormatted(),
          dataFinalizacao: '',
          osOrcamento: field === 'osOrcamento' ? value : '',
          parecerTecnico: field === 'parecerTecnico' ? value : 'AGUARDANDO AVALIAÇÃO',
          statusChecklist: 'PENDENTE',
          osReprocesso: field === 'osReprocesso' ? value : '',
          statusOS: field === 'statusOS' || field === 'situacaoAtual' ? value : 'PENDENTE',
          pecasObservacao: '',
          pecasSelecionadas: [],
          resumoPecas: '',
          situacaoAtual: field === 'situacaoAtual' || field === 'statusOS' ? value : 'PENDENTE',
          anexos: [],
          tecnicoResponsavel: field === 'tecnicoResponsavel' ? value : '',
          checklistTecnico: [],
          temperaturaFinal: '',
          avaliado: isTechEvalField,
          avaliadoPor: isTechEvalField ? user.full_name : '',
          avaliadoEm: isTechEvalField ? stampNow : '',
          avaliadoPorPerfil: isTechEvalField ? 'TECNICO' : '',
          auditadoPor: !canRoleEvaluateOrder(user.role) ? user.full_name : '',
          auditadoEm: !canRoleEvaluateOrder(user.role) ? stampNow : '',
          auditadoPorPerfil: !canRoleEvaluateOrder(user.role) ? user.role : '',
          auditadoResumo: !canRoleEvaluateOrder(user.role) ? `Criada / auditada por ${user.full_name}` : '',
          concluidoManual: false,
          enviadoMetalfrio: false,
          historico: [{ at: stampNow, action: `Criada a partir do Estoque por ${user.full_name}` }],
          estoqueBaixado: [],
        };
        if (config.bloquearOsDuplicada) {
          const dupCheck = findOrderDuplicateCandidates(orders, newOrd);
          if (dupCheck.candidates.length > 0) {
            setPendingOrderMerge({
              sourceOrder: newOrd,
              candidates: dupCheck.candidates,
              reason: dupCheck.reason,
            });
            return null;
          }
        }
        handleSaveOrder(newOrd);
        return null;
      }
    }

    if (
      config.bloquearOsDuplicada &&
      (field === 'osOrcamento' || field === 'osReprocesso' || field === 'rg')
    ) {
      const currentOrder = orders.find((o) => o.id === orderId);
      if (currentOrder) {
        const incomingOrder: ServiceOrder = { ...currentOrder, [field]: value };
        const dupCheck = findOrderDuplicateCandidates(orders, incomingOrder);
        if (dupCheck.candidates.length > 0) {
          setPendingOrderMerge({
            sourceOrder: incomingOrder,
            candidates: dupCheck.candidates,
            reason: dupCheck.reason,
          });
          return null;
        }
      }
    }

    const existingOrder = orders.find((o) => o.id === orderId);
    if (
      existingOrder &&
      (field === 'situacaoAtual' || field === 'statusOS') &&
      situationRequiresPauseReason(value) &&
      !existingOrder.motivoParada
    ) {
      setEditingOrder({
        ...existingOrder,
        situacaoAtual: value,
        statusOS: value,
        motivoParada: value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().includes('PECA')
          ? 'PECA'
          : '',
      });
      setIsOrderModalOpen(true);
      setToastMsg('Informe o motivo obrigatório de parada na ficha da OS.');
      return null;
    }
    const oldOs = (existingOrder?.osOrcamento || '').trim();
    const osRenamed = field === 'osOrcamento' && value.trim() && value.trim() !== oldOs;
    if (osRenamed) {
      void synchronizeRenamedOrderAttachments(
        orderId,
        oldOs,
        value.trim(),
        existingOrder?.rg || ''
      );
    }
    if (field === 'parecerTecnico' || field === 'situacaoAtual') {
      void syncTechnicianParecerToServer({
        orderId,
        rg: existingOrder?.rg || '',
        parecerTecnico: field === 'parecerTecnico' ? value : existingOrder?.parecerTecnico,
        situacao: field === 'situacaoAtual' ? value : existingOrder?.situacaoAtual,
        observacoes: existingOrder?.observacoes,
        temperaturaFinal: existingOrder?.temperaturaFinal,
      });
    }

    const stamp = getNowTimestampPtBr();
    let finalizedOrder: ServiceOrder | null = null;
    const isEvalChange =
      field === 'parecerTecnico' && !isPlaceholderParecer(value) && canRoleEvaluateOrder(user.role);
    const nextList = orders.map((o) => {
      if (o.id !== orderId) return o;
      // Editar Situação/Status inline NÃO retira a OS da conferência; apenas ativa conferência pelo PC se escolher explicitamente "AGUARDANDO CONFERÊNCIA"
      const enteringConference =
        (field === 'situacaoAtual' || field === 'statusOS') &&
        String(value || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .includes('CONFERENCIA') &&
        !isOrderAwaitingConference(o);
      const updated: ServiceOrder = {
        ...o,
        [field]: value,
        ...(field === 'situacaoAtual' ? { statusOS: value } : {}),
        ...(enteringConference
          ? {
              aguardandoConferenciaPor: o.aguardandoConferenciaPor || user.full_name,
              aguardandoConferenciaEm: o.aguardandoConferenciaEm || stamp,
              aguardandoConferenciaOrigem: o.aguardandoConferenciaOrigem || 'ESCRITORIO',
              conferido: false,
              conferidoEm: '',
              conferidoPor: '',
            }
          : {}),
        concluidoManual: typeof o.concluidoManual === 'boolean' ? o.concluidoManual : isOrderCompleted(o),
        ...(isEvalChange
          ? {
              avaliado: true,
              avaliadoPor: o.avaliadoPor || o.tecnicoResponsavel || user.full_name,
              avaliadoEm: o.avaliadoEm || stamp,
              avaliadoPorPerfil: 'TECNICO',
              avaliadoResumo: `Parecer: ${value}`,
            }
          : !canRoleEvaluateOrder(user.role)
          ? {
              auditadoPor: user.full_name,
              auditadoEm: stamp,
              auditadoPorPerfil: user.role,
              auditadoResumo: `Campo ${String(field)} auditado`,
            }
          : {}),
      };
      if (osRenamed && updated.anexos && updated.anexos.length > 0) {
        updated.anexos = updated.anexos.map((a) => ({
          ...a,
          fileName: buildAttachmentFileName(updated, a.slot, a.fileName),
        }));
      }
      if (isOrderCompleted(updated) && !updated.dataFinalizacao) {
        updated.dataFinalizacao = getTodayFormatted();
        finalizedOrder = updated;
      }
      updated.historico = [
        ...(o.historico || []),
        {
          at: stamp,
          action: osRenamed ? `OS Orçamento alterada por ${user.full_name}` : `Campo ${String(field)} alterado`,
          detail: osRenamed ? `De "${oldOs || '(sem OS)'}" para "${value.trim()}"` : value || '(vazio)',
        },
      ];
      return updated;
    });

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    if (finalizedOrder && stockMaintenanceRgs.has(normalizeRgKey((finalizedOrder as ServiceOrder).rg))) {
      const ord = finalizedOrder as ServiceOrder;
      const isScrap =
        (ord.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
        (ord.situacaoAtual || '').toUpperCase().includes('SUCATA');
      enqueueStockConcludePrompts([{ rg: ord.rg, isScrap }]);
    }
    return null;
  };

  const handlePatchOrder = (orderId: string, patch: Partial<ServiceOrder>) => {
    if (!canEditOs || !patch || Object.keys(patch).length === 0) return;
    const stamp = getNowTimestampPtBr();

    if (orderId.startsWith('stock-virtual-')) {
      const virtRg = orderId.replace('stock-virtual-', '');
      const stockEq = stockMaintenance.find((e) => e.rg === virtRg);
      if (stockEq) {
        const nextSit = String(patch.situacaoAtual ?? patch.statusOS ?? 'PENDENTE');
        const newOrd: ServiceOrder = {
          ...getStockOrderFields(stockEq),
          id: `os-${Date.now()}`,
          dataAvaliacao: stockEq.data_estoque || getTodayFormatted(),
          dataFinalizacao: '',
          osOrcamento: '',
          parecerTecnico: 'AGUARDANDO AVALIAÇÃO',
          statusChecklist: 'PENDENTE',
          osReprocesso: '',
          statusOS: nextSit,
          pecasObservacao: '',
          pecasSelecionadas: [],
          resumoPecas: '',
          situacaoAtual: nextSit,
          anexos: [],
          tecnicoResponsavel: '',
          checklistTecnico: [],
          temperaturaFinal: '',
          concluidoManual: false,
          enviadoMetalfrio: false,
          historico: [{ at: stamp, action: `Criada a partir do Estoque por ${user.full_name}` }],
          estoqueBaixado: [],
          ...patch,
        };
        if (config.bloquearOsDuplicada) {
          const dupCheck = findOrderDuplicateCandidates(orders, newOrd);
          if (dupCheck.candidates.length > 0) {
            setPendingOrderMerge({
              sourceOrder: newOrd,
              candidates: dupCheck.candidates,
              reason: dupCheck.reason,
            });
            return;
          }
        }
        handleSaveOrder(newOrd);
      }
      return;
    }

    const existingOrder = orders.find((o) => o.id === orderId);
    if (!existingOrder) return;

    const incomingSit = patch.situacaoAtual ?? patch.statusOS;
    if (
      incomingSit !== undefined &&
      situationRequiresPauseReason(String(incomingSit)) &&
      !patch.motivoParada &&
      !existingOrder.motivoParada
    ) {
      setEditingOrder({
        ...existingOrder,
        ...patch,
        situacaoAtual: String(incomingSit),
        statusOS: String(incomingSit),
        motivoParada: String(incomingSit)
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .includes('PECA')
          ? 'PECA'
          : '',
      });
      setIsOrderModalOpen(true);
      setToastMsg('Informe o motivo obrigatório de parada na ficha da OS.');
      return;
    }

    if (
      config.bloquearOsDuplicada &&
      (patch.osOrcamento !== undefined || patch.osReprocesso !== undefined || patch.rg !== undefined)
    ) {
      const candidate: ServiceOrder = { ...existingOrder, ...patch };
      const dupCheck = findOrderDuplicateCandidates(orders, candidate);
      if (dupCheck.candidates.length > 0) {
        setPendingOrderMerge({
          sourceOrder: candidate,
          candidates: dupCheck.candidates,
          reason: dupCheck.reason,
        });
        return;
      }
    }

    const oldOs = (existingOrder.osOrcamento || '').trim();
    const nextOs = patch.osOrcamento !== undefined ? String(patch.osOrcamento || '').trim() : oldOs;
    const osRenamed = patch.osOrcamento !== undefined && Boolean(nextOs) && nextOs !== oldOs;
    if (osRenamed) {
      void synchronizeRenamedOrderAttachments(orderId, oldOs, nextOs, existingOrder.rg || '');
    }

    const enteringConference =
      incomingSit !== undefined &&
      String(incomingSit || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .includes('CONFERENCIA') &&
      !isOrderAwaitingConference(existingOrder);

    const updatedOrder: ServiceOrder = {
      ...existingOrder,
      ...patch,
      ...(patch.situacaoAtual !== undefined && patch.statusOS === undefined
        ? { statusOS: patch.situacaoAtual }
        : {}),
      ...(patch.conferido === true
        ? { customTabId: '', pinnedTabId: 'checked' as const }
        : {}),
      ...(enteringConference
        ? {
            aguardandoConferenciaPor: existingOrder.aguardandoConferenciaPor || user.full_name,
            aguardandoConferenciaEm: existingOrder.aguardandoConferenciaEm || stamp,
            aguardandoConferenciaOrigem: existingOrder.aguardandoConferenciaOrigem || 'ESCRITORIO',
            conferido: false,
            conferidoEm: '',
            conferidoPor: '',
          }
        : {}),
      ...(patch.conferido === true
        ? {
            conferidoEm: patch.conferidoEm || stamp,
            conferidoPor: patch.conferidoPor || user.full_name,
          }
        : {}),
      ...(patch.autorizadoTecnico === true && !existingOrder.autorizadoTecnico
        ? {
            autorizadoPor: patch.autorizadoPor || user.full_name,
            autorizadoEm: patch.autorizadoEm || stamp,
          }
        : {}),
      concluidoManual:
        patch.concluidoManual !== undefined
          ? patch.concluidoManual
          : typeof existingOrder.concluidoManual === 'boolean'
          ? existingOrder.concluidoManual
          : isOrderCompleted(existingOrder),
      ...(isOrderCompleted(existingOrder) && patch.concluidoManual === false
        ? buildReopenToCheckPatch(user.full_name, stamp)
        : {}),
      ...(!canRoleEvaluateOrder(user.role)
        ? {
            auditadoPor: user.full_name,
            auditadoEm: stamp,
            auditadoPorPerfil: user.role,
            auditadoResumo: `Atualização rápida (${Object.keys(patch).join(', ')})`,
          }
        : {}),
    };

    if (osRenamed && updatedOrder.anexos && updatedOrder.anexos.length > 0) {
      updatedOrder.anexos = updatedOrder.anexos.map((a) => ({
        ...a,
        fileName: buildAttachmentFileName(updatedOrder, a.slot, a.fileName),
      }));
    }
    if (isOrderCompleted(updatedOrder) && !updatedOrder.dataFinalizacao) {
      updatedOrder.dataFinalizacao = getTodayFormatted();
    }

    const summaryDetail = Object.entries(patch)
      .filter(([, v]) => v !== '' && v !== undefined && v !== null)
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(' · ');

    updatedOrder.historico = [
      ...(existingOrder.historico || []),
      {
        at: stamp,
        action: `Atualizada por ${user.full_name}`,
        detail: summaryDetail || Object.keys(patch).join(', '),
      },
    ];

    const nextList = orders.map((o) => (o.id === orderId ? updatedOrder : o));
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    const savedTarget = updatedOrders.find((o) => o.id === orderId) || updatedOrder;

    if (pushTimerRef.current !== null && updatedConfig === config) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    void saveSingleOficinaOrder(savedTarget, {
      isNew: false,
      expectedVersion: existingOrder.version,
    }).then((res) => {
      if ('conflict' in res && res.conflict) {
        setOrderConflict({ draftOrder: savedTarget, conflict: res });
        setToastMsg(res.error);
        return;
      }
      if ('duplicateConflict' in res && res.duplicateConflict) {
        isApplyingRemoteRef.current = true;
        setOrders((prev) => prev.map((o) => (o.id === existingOrder.id ? existingOrder : o)));
        setToastMsg(res.error);
        return;
      }
      if ('ok' in res && res.ok) {
        applySingleServerOrder(res.order, res.updatedAt);
      } else if ('error' in res && res.error) {
        setToastMsg(res.error);
      }
    });
  };

  const handleConcludeOrder = (order: ServiceOrder) => {
    if (!canConcludeOs) {
      setToastMsg('Sem permissão administrativa para concluir esta OS.');
      return;
    }
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    const today = getTodayFormatted();
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      o.id === order.id
        ? {
            ...o,
            concluidoManual: true,
            concluidoEm: stamp,
            concluidoPor: user.full_name,
            aguardandoConferenciaPor: '',
            aguardandoConferenciaEm: '',
            aguardandoConferenciaObs: '',
            aguardandoConferenciaOrigem: '' as const,
            solicitacaoReabertura: false,
            solicitacaoReaberturaPor: '',
            solicitacaoReaberturaEm: '',
            solicitacaoReaberturaMotivo: '',
            customTabId: '',
            pinnedTabId: 'completed' as const,
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [
              ...(o.historico || []),
              { at: stamp, action: `Concluída por ${user.full_name}`, detail: `Finalizada em ${o.dataFinalizacao || today}` },
            ],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    const localConcluded = updatedOrders.find((o) => o.id === order.id);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    void concludeOficinaOrder(order.id, localConcluded || order).then((res) => {
      if (res.ok && res.order) {
        const mergedServerOrder: ServiceOrder =
          localConcluded?.estoqueBaixado &&
          localConcluded.estoqueBaixado.length > 0 &&
          (!res.order.estoqueBaixado || res.order.estoqueBaixado.length === 0)
            ? { ...res.order, estoqueBaixado: localConcluded.estoqueBaixado }
            : res.order;
        applySingleServerOrder(mergedServerOrder, res.updatedAt);
      } else {
        setToastMsg(res.error || 'Falha ao concluir OS no servidor.');
      }
    });

    if (stockMaintenanceRgs.has(normalizeRgKey(order.rg))) {
      const isScrap = (order.parecerTecnico || '').toUpperCase().includes('SUCATA');
      enqueueStockConcludePrompts([{ rg: order.rg, isScrap }]);
    }
  };

  const applySingleServerOrder = useCallback((updatedOrder: ServiceOrder, updatedAt?: number) => {
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    setOrders((prev) => {
      const exists = prev.some((o) => o.id === updatedOrder.id);
      return exists
        ? prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
        : [updatedOrder, ...prev];
    });
    if (updatedAt && updatedAt > lastServerUpdatedAtRef.current) {
      lastServerUpdatedAtRef.current = updatedAt;
      try {
        localStorage.setItem(SYNC_TS_KEY, String(updatedAt));
      } catch {
        // ignore
      }
    }
  }, []);

  const handleReleaseOrderPart = useCallback(
    async (order: ServiceOrder) => {
      if (!canEditOs || releasingOrderId) return;
      setReleasingOrderId(order.id);
      try {
        const res = await releaseOrderPartOnServer(order.id, {
          partName: order.motivoParadaPecaNome || '',
        });
        if (!res.ok || !res.order) {
          setToastMsg(res.error || 'Falha ao liberar peça para o técnico.');
          return;
        }
        applySingleServerOrder(res.order, res.updatedAt);
        void fetchPendingPartRequestsCount().then(setPendingPartRequestsCount);
        setToastMsg(
          `Peça liberada para RG ${order.rg} — OS voltou para EM CONSERTO e o técnico já foi avisado.`
        );
      } finally {
        setReleasingOrderId(null);
      }
    },
    [canEditOs, releasingOrderId, applySingleServerOrder]
  );

  const handleQuickReturnOrder = useCallback(
    async (order: ServiceOrder, motivo: string): Promise<boolean> => {
      if (!canReturnOsToTech) {
        setToastMsg('Sem permissão para devolver OS ao técnico.');
        return false;
      }
      const res = await returnOrderToTech(order.id, motivo, order);
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Falha ao devolver OS ao técnico.');
        return false;
      }
      applySingleServerOrder(res.order, res.updatedAt);
      setToastMsg(`OS RG ${order.rg} devolvida ao técnico com motivo registrado.`);
      return true;
    },
    [canReturnOsToTech, applySingleServerOrder]
  );

  const handleConfirmReturnToTech = async () => {
    if (!returnTechTarget || !canReturnOsToTech) return;
    const motivo = returnTechReason.trim();
    if (!motivo) return;
    setReturnTechBusy(true);
    try {
      const ok = await handleQuickReturnOrder(returnTechTarget, motivo);
      if (ok) {
        setReturnTechTarget(null);
        setReturnTechReason('');
      }
    } finally {
      setReturnTechBusy(false);
    }
  };

  const handleDismissReopenRequest = useCallback(
    async (order: ServiceOrder) => {
      if (!canManageTechRequests) {
        setToastMsg('Sem permissão administrativa para dispensar solicitação de reabertura.');
        return;
      }
      if (workflowActionBusyId === order.id) return;
      setWorkflowActionBusyId(order.id);
      try {
        const res = await dismissOrderReopen(order.id, order);
        if (!res.ok || !res.order) {
          setToastMsg(res.error || 'Falha ao dispensar solicitação de reabertura.');
          return;
        }
        applySingleServerOrder(res.order, res.updatedAt);
        setToastMsg(`Solicitação de reabertura dispensada para RG ${order.rg || order.osOrcamento}.`);
      } finally {
        setWorkflowActionBusyId(null);
      }
    },
    [canManageTechRequests, workflowActionBusyId, applySingleServerOrder]
  );

  const handleToggleConcludeManual = (order: ServiceOrder) => {
    const currentlyCompleted = isOrderCompleted(order);
    if (!currentlyCompleted && !canConcludeOs) {
      setToastMsg('Sem permissão administrativa para concluir esta OS.');
      return;
    }
    if (currentlyCompleted && !canReopenOs) {
      setToastMsg('Sem permissão para reabrir OS concluída.');
      return;
    }

    if (currentlyCompleted) {
      handleReopenOrder(order);
    } else {
      handleConcludeOrder(order);
      setToastMsg(`OS ${order.osOrcamento || order.rg} marcada como Concluída!`);
    }
  };

  const handleReopenOrder = (order: ServiceOrder) => {
    if (!canReopenOs) return;
    const stamp = getNowTimestampPtBr();
    const reopenPatch = buildReopenToCheckPatch(user.full_name, stamp);
    const nextList = orders.map((o) =>
      o.id === order.id
        ? {
            ...o,
            ...reopenPatch,
            historico: [
              ...(o.historico || []),
              {
                at: stamp,
                action: `Reaberta por ${user.full_name}`,
                detail: 'Enviada automaticamente para a aba Conferir',
              },
            ],
          }
        : o
    );
    pushOrdersImmediately(
      nextList,
      `OS ${order.osOrcamento || order.rg} reaberta e enviada para a aba Conferir!`
    );
  };

  const pushOrdersImmediately = (
    nextOrders: ServiceOrder[],
    toastMessage?: string,
    nextConfigOverride?: AppConfig
  ) => {
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    localMutationSeqRef.current += 1;
    isApplyingRemoteRef.current = true;
    setOrders(nextOrders);
    if (nextConfigOverride) {
      setConfig(nextConfigOverride);
    }
    if (toastMessage) setToastMsg(toastMessage);
    inFlightPushCountRef.current += 1;
    void pushServerSyncState({
      orders: nextOrders,
      parts,
      config: nextConfigOverride ?? config,
    })
      .then((pushed) => {
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        } else {
          setToastMsg('Atenção: alteração salva só neste navegador — falha ao sincronizar com o servidor.');
        }
      })
      .finally(() => {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      });
  };

  const handleMoveOrdersToTab = (
    orderIds: string[],
    targetTabId: OficinaMoveTargetTab
  ) => {
    const cleanIds = Array.from(
      new Set(orderIds.filter((id) => id && !id.startsWith('stock-virtual-')))
    );
    if (cleanIds.length === 0) {
      setToastMsg('Selecione ao menos uma OS real (equipamentos do Estoque Manut. precisam abrir OS primeiro).');
      return;
    }
    if (targetTabId === 'completed' && !canConcludeOs) {
      setToastMsg('Sem permissão para finalizar/concluir OS.');
      return;
    }
    if (targetTabId !== 'completed' && !canEditOs) {
      setToastMsg('Sem permissão para mover OS entre abas.');
      return;
    }

    const idSet = new Set(cleanIds);
    const stamp = getNowTimestampPtBr();
    const todayBr = getTodayFormatted();
    let movedCount = 0;
    let skippedCompletedWithoutPerm = 0;
    let targetLabel = '';
    let lastDetail = '';
    let movedToCompleted = false;

    const nextList = orders.map((order) => {
      if (!idSet.has(order.id)) return order;
      if (isOrderCompleted(order) && targetTabId !== 'completed' && !canReopenOs) {
        skippedCompletedWithoutPerm += 1;
        return order;
      }
      const res = buildOrderPatchForTargetTab(
        order,
        targetTabId,
        customOficinaTabs,
        user.full_name,
        stamp,
        todayBr
      );
      if (!res) return order;
      movedCount += 1;
      targetLabel = res.targetLabel;
      lastDetail = res.historyDetail;
      if (res.movedToCompleted) movedToCompleted = true;
      return {
        ...order,
        ...res.patch,
        historico: [
          ...(order.historico || []),
          {
            at: stamp,
            action: res.historyAction,
            detail: res.historyDetail,
          },
        ],
      };
    });

    if (movedCount === 0) {
      if (skippedCompletedWithoutPerm > 0) {
        setToastMsg('Sem permissão para reabrir OS concluída.');
      }
      return;
    }

    let finalOrders = nextList;
    let nextConfigAfterDeduct: AppConfig | undefined;
    if (movedToCompleted) {
      const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
      finalOrders = updatedOrders;
      if (updatedConfig !== config) {
        nextConfigAfterDeduct = updatedConfig;
      }
    }

    const singleOrder =
      movedCount === 1 ? orders.find((o) => idSet.has(o.id)) : null;
    const toast =
      movedCount === 1 && singleOrder
        ? `OS RG ${singleOrder.rg || singleOrder.osOrcamento} movida para "${targetLabel}" (${lastDetail}).`
        : `${movedCount} OS movidas para "${targetLabel}" com atualização automática na ficha.`;

    pushOrdersImmediately(finalOrders, toast, nextConfigAfterDeduct);

    if (movedToCompleted) {
      const matchedStockOrders = orders.filter(
        (o) => idSet.has(o.id) && stockMaintenanceRgs.has(normalizeRgKey(o.rg))
      );
      if (matchedStockOrders.length > 0) {
        enqueueStockConcludePrompts(
          matchedStockOrders.map((o) => ({
            rg: o.rg,
            isScrap: (o.parecerTecnico || '').toUpperCase().includes('SUCATA'),
          }))
        );
      }
    }
  };

  const handleBulkMarkAsConferido = (ids: string[]) => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão administrativa para marcar OS como Conferido.');
      return;
    }
    if (ids.length === 0) return;
    const idSet = new Set(ids.filter((id) => !id.startsWith('stock-virtual-')));
    if (idSet.size === 0) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      return {
        ...o,
        concluidoManual: false,
        conferido: true,
        conferidoEm: stamp,
        conferidoPor: user.full_name,
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '' as const,
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
        customTabId: '',
        pinnedTabId: 'checked' as const,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Marcada como Conferido por ${user.full_name}`,
            detail: 'Movida para a aba Conferidos (Situação/Status preservados)',
          },
        ],
      };
    });
    pushOrdersImmediately(
      nextList,
      idSet.size === 1
        ? 'OS marcada como Conferido e movida para a aba Conferidos!'
        : `${idSet.size} OS marcadas como Conferido e movidas para a aba Conferidos!`
    );
  };

  const handleMarkAsConferido = (order: ServiceOrder) => {
    handleBulkMarkAsConferido([order.id]);
  };

  const handleUnmarkConferido = (order: ServiceOrder) => {
    if (!canEditOs) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (o.id !== order.id) return o;
      return {
        ...o,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        pinnedTabId: '' as const,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Removida de Conferidos por ${user.full_name}`,
            detail: 'Retornou para a fila ativa da Oficina (Situação/Status preservados)',
          },
        ],
      };
    });
    pushOrdersImmediately(nextList, `RG ${order.rg} voltou para a fila ativa da Oficina.`);
  };

  const handleBulkSendToOfficeConference = (ids: string[]) => {
    if (!canEditOs || ids.length === 0) return;
    const idSet = new Set(ids.filter((id) => !id.startsWith('stock-virtual-')));
    if (idSet.size === 0) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      return {
        ...o,
        concluidoManual: false,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: user.full_name,
        aguardandoConferenciaEm: stamp,
        aguardandoConferenciaOrigem: 'ESCRITORIO' as const,
        customTabId: '',
        pinnedTabId: 'to_check' as const,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Enviada p/ Conferência (PC) por ${user.full_name}`,
            detail: 'Marcada para conferência pelo escritório (Situação/Status preservados)',
          },
        ],
      };
    });
    pushOrdersImmediately(
      nextList,
      idSet.size === 1
        ? 'OS enviada para Conferência (PC · cor ciano)!'
        : `${idSet.size} OS enviadas para Conferência (PC · cor ciano)!`
    );
  };

  const handleSendToOfficeConference = (order: ServiceOrder) => {
    handleBulkSendToOfficeConference([order.id]);
  };

  const handleOpenBlockModal = (targetOrders: ServiceOrder[]) => {
    if (!canEditOs) {
      setToastMsg('Sem permissão administrativa para bloquear OS.');
      return;
    }
    const valid = targetOrders.filter((o) => !o.id.startsWith('stock-virtual-') && !isOrderCompleted(o));
    if (valid.length === 0) {
      setToastMsg('Selecione ao menos uma OS cadastrada em aberto para bloquear.');
      return;
    }
    setBlockModalState({
      orders: valid,
      reason: valid.length === 1 ? valid[0].bloqueadoMotivo || '' : '',
    });
  };

  const handleConfirmBlockOrders = () => {
    if (!canEditOs || !blockModalState) return;
    const reason = blockModalState.reason.trim();
    if (!reason) return;
    const idSet = new Set(blockModalState.orders.map((o) => o.id));
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      return {
        ...o,
        bloqueado: true,
        bloqueadoMotivo: reason,
        bloqueadoPor: user.full_name,
        bloqueadoEm: stamp,
        customTabId: '',
        pinnedTabId: 'segregated' as const,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `OS Bloqueada por ${user.full_name}`,
            detail: `Motivo: ${reason}`,
          },
        ],
      };
    });
    setBlockModalState(null);
    pushOrdersImmediately(
      nextList,
      idSet.size === 1
        ? 'OS bloqueada e movida para a aba Bloqueados!'
        : `${idSet.size} OS bloqueadas e movidas para a aba Bloqueados!`
    );
  };

  const handleUnblockOrders = (targetOrders: ServiceOrder[]) => {
    if (!canEditOs) return;
    const idSet = new Set(targetOrders.filter((o) => !o.id.startsWith('stock-virtual-')).map((o) => o.id));
    if (idSet.size === 0) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      return {
        ...o,
        bloqueado: false,
        bloqueadoMotivo: '',
        bloqueadoPor: '',
        bloqueadoEm: '',
        avaliacaoAntiga: false,
        avaliacaoAntigaPor: '',
        avaliacaoAntigaEm: '',
        avaliacaoAntigaNota: '',
        pinnedTabId: '' as const,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `OS Desbloqueada / Restaurada por ${user.full_name}`,
            detail: 'Liberada novamente para a fila da Oficina e do técnico',
          },
        ],
      };
    });
    pushOrdersImmediately(
      nextList,
      idSet.size === 1
        ? 'OS desbloqueada e devolvida para a fila!'
        : `${idSet.size} OS desbloqueadas e devolvidas para a fila!`
    );
  };

  const handleDeleteOrder = (id: string) => {
    if (!canDeleteOs || id.startsWith('stock-virtual-')) return;
    setConfirmDialog({
      title: 'Excluir Ordem de Serviço',
      message: 'Deseja realmente excluir esta OS e seus anexos da Oficina?',
      confirmLabel: 'Excluir OS',
      onConfirm: () => {
        setConfirmDialog(null);
        if (pushTimerRef.current !== null) {
          window.clearTimeout(pushTimerRef.current);
          pushTimerRef.current = null;
        }
        isApplyingRemoteRef.current = true;
        setOrders((prev) => prev.filter((o) => o.id !== id));
        void deleteAllOrderAttachments(id);
        inFlightPushCountRef.current += 1;
        void deleteSingleOficinaOrder(id)
          .then((res) => {
            if (res?.ok) {
              if (res.updatedAt && res.updatedAt > lastServerUpdatedAtRef.current) {
                lastServerUpdatedAtRef.current = res.updatedAt;
                try {
                  localStorage.setItem(SYNC_TS_KEY, String(res.updatedAt));
                } catch {
                  // ignore
                }
              }
              setToastMsg('OS excluída permanentemente da Oficina.');
            } else {
              setToastMsg(res?.error || 'Falha ao excluir OS no servidor. Sincronize para conferir.');
            }
          })
          .finally(() => {
            inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
          });
      },
    });
  };

  const handleBulkUpdate = (ids: string[], updates: Partial<ServiceOrder>) => {
    if (!canEditOs || ids.length === 0) return;
    const idSet = new Set(ids);
    const stamp = getNowTimestampPtBr();
    const sitVal = updates.situacaoAtual ?? updates.statusOS;
    const enteringConference =
      sitVal !== undefined &&
      String(sitVal || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .includes('CONFERENCIA');
    const enrichedUpdates: Partial<ServiceOrder> = {
      ...updates,
      ...(updates.avaliacaoAntiga === true
        ? { customTabId: '', pinnedTabId: 'segregated' as const }
        : updates.avaliacaoAntiga === false
        ? { pinnedTabId: '' as const }
        : {}),
      // Alterar situação em massa NÃO tira a OS de conferência; só marca conferência pelo PC se escolher explicitamente "AGUARDANDO CONFERÊNCIA"
      ...(enteringConference
        ? {
            aguardandoConferenciaPor: user.full_name,
            aguardandoConferenciaEm: stamp,
            aguardandoConferenciaOrigem: 'ESCRITORIO',
            conferido: false,
            conferidoEm: '',
            conferidoPor: '',
          }
        : {}),
      ...(updates.bloqueado === false
        ? {
            bloqueadoMotivo: '',
            bloqueadoPor: '',
            bloqueadoEm: '',
          }
        : {}),
      ...(updates.avaliacaoAntiga === true
        ? {
            avaliacaoAntigaPor: updates.avaliacaoAntigaPor || user.full_name,
            avaliacaoAntigaEm: updates.avaliacaoAntigaEm || stamp,
          }
        : updates.avaliacaoAntiga === false
        ? {
            avaliacaoAntigaPor: '',
            avaliacaoAntigaEm: '',
            avaliacaoAntigaNota: '',
          }
        : {}),
    };
    const sealLabel =
      updates.prioridadeTecnico === true
        ? getTechPrioritySealMeta({
            prioridadeTecnicoSelo: updates.prioridadeTecnicoSelo,
            prioridade: updates.prioridade,
          }).label
        : '';
    const actionLabel =
      updates.prioridadeTecnico === true
        ? `Selo "${sealLabel}" enviado para ${updates.prioridadeTecnicoNome || 'Técnico'} por ${user.full_name}`
        : updates.prioridadeTecnico === false
        ? `Prioridade do técnico removida (${user.full_name})`
        : updates.prioridade !== undefined
        ? `Prioridade alterada em massa para ${updates.prioridade} (${user.full_name})`
        : updates.avaliacaoAntiga === true
        ? `Segregada (Avaliação Antiga / Outro Técnico) por ${user.full_name}`
        : updates.bloqueado === false || updates.avaliacaoAntiga === false
        ? `Restaurada de Segregados para fila ativa (${user.full_name})`
        : `Edição em massa (${user.full_name})`;

    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      const merged = {
        ...o,
        ...enrichedUpdates,
        concluidoManual:
          enrichedUpdates.concluidoManual !== undefined
            ? enrichedUpdates.concluidoManual
            : typeof o.concluidoManual === 'boolean'
            ? o.concluidoManual
            : isOrderCompleted(o),
        ...(isOrderCompleted(o) && enrichedUpdates.concluidoManual === false
          ? buildReopenToCheckPatch(user.full_name, stamp)
          : {}),
      };
      if (isOrderCompleted(merged) && !merged.dataFinalizacao) {
        merged.dataFinalizacao = getTodayFormatted();
      }
      merged.historico = [...(o.historico || []), { at: stamp, action: actionLabel }];
      return merged;
    });
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    const successToast =
      updates.prioridadeTecnico === true
        ? `${ids.length} OS enviada(s) com selo "${sealLabel}" para ${updates.prioridadeTecnicoNome || 'Técnico'}.`
        : updates.prioridadeTecnico === false
        ? `Prioridade removida de ${ids.length} OS.`
        : updates.prioridade !== undefined
        ? `Prioridade de ${ids.length} OS alterada para ${updates.prioridade}.`
        : updates.avaliacaoAntiga === true
        ? `${ids.length} OS movida(s) para a aba Segregados.`
        : updates.bloqueado === false || updates.avaliacaoAntiga === false
        ? `${ids.length} OS restaurada(s) para a fila ativa.`
        : '';

    if (successToast) {
      setToastMsg(successToast);
    }

    // Grava imediatamente no servidor (sem depender do debounce de 500ms) para chegar na hora ao Painel do Técnico
    inFlightPushCountRef.current += 1;
    void pushServerSyncState({
      orders: updatedOrders,
      parts,
      config: updatedConfig,
    })
      .then((pushed) => {
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        } else {
          setToastMsg('Atenção: alteração salva só neste navegador — falha ao sincronizar com o servidor. Clique em Sincronizar.');
        }
      })
      .finally(() => {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      });
  };

  const handleOpenPriorityDispatch = (selected: ServiceOrder[]) => {
    if (!selected || selected.length === 0) {
      setToastMsg('Selecione ao menos um equipamento ou OS para agendar.');
      return;
    }
    const first = selected[0];
    const allShareSameTechId =
      selected.length === 1 ||
      (Boolean(first.prioridadeTecnicoUserId) &&
        selected.every((o) => o.prioridadeTecnicoUserId === first.prioridadeTecnicoUserId));
    const matchedTech =
      (allShareSameTechId && first.prioridadeTecnicoUserId
        ? technicianUsers.find((u) => u.id === first.prioridadeTecnicoUserId)
        : undefined) ||
      (selected.length === 1 && first.prioridadeTecnicoUsername
        ? technicianUsers.find(
            (u) => u.username.toLowerCase() === first.prioridadeTecnicoUsername!.toLowerCase()
          )
        : undefined) ||
      (technicianUsers.length === 1 ? technicianUsers[0] : undefined);

    setPriorityDispatchUserId(matchedTech ? String(matchedTech.id) : '');
    setPriorityDispatchMode(
      selected.length === 1 && first.prioridadeTecnico
        ? getTechPrioritySealMeta(first).value
        : 'AGENDA'
    );
    setPriorityDispatchObs(selected.length === 1 ? first.prioridadeTecnicoObs || '' : '');
    const firstDay = getNormalizedScheduledDate(first);
    setPriorityDispatchDayDate(
      selected.length === 1 && firstDay ? firstDay : pcAgendaDate || getTodayIsoLocal()
    );
    setPriorityDispatchOrders(selected);
  };

  const handleConfirmPriorityDispatch = (remove = false) => {
    if (!priorityDispatchOrders || priorityDispatchOrders.length === 0) return;
    const realIds = priorityDispatchOrders
      .filter((o) => !o.id.startsWith('stock-virtual-'))
      .map((o) => o.id);
    const virtualOrders = priorityDispatchOrders.filter((o) => o.id.startsWith('stock-virtual-'));

    if (remove) {
      if (realIds.length > 0) {
        handleBulkUpdate(realIds, {
          prioridadeTecnico: false,
          prioridadeTecnicoSelo: '',
          prioridadeTecnicoUserId: null,
          prioridadeTecnicoUsername: '',
          prioridadeTecnicoNome: '',
          prioridadeTecnicoObs: '',
          prioridadeTecnicoPor: '',
          prioridadeTecnicoEm: '',
          prioridadeDiaData: '',
        });
      }
      setPriorityDispatchOrders(null);
      return;
    }

    const dayIso = priorityDispatchDayDate.trim().slice(0, 10);
    const chosenUser = technicianUsers.find((u) => String(u.id) === priorityDispatchUserId);
    const isPrioritySeal = priorityDispatchMode !== 'AGENDA';
    if (!dayIso && !chosenUser && !isPrioritySeal) {
      setToastMsg('Escolha uma data de agendamento, um técnico responsável ou um selo de prioridade.');
      return;
    }

    const sealMeta = isPrioritySeal
      ? getTechPrioritySealMeta({ prioridadeTecnicoSelo: priorityDispatchMode })
      : null;
    const stamp = getNowTimestampPtBr();
    const dateBr = formatIsoDateBr(dayIso);

    const schedulePatch: Partial<ServiceOrder> = {
      prioridadeDiaData: dayIso,
      prioridadeTecnicoObs: priorityDispatchObs.trim(),
      prioridadeTecnicoPor: user.full_name,
      prioridadeTecnicoEm: stamp,
      autorizadoTecnico: true,
      autorizadoPor: user.full_name,
      autorizadoEm: stamp,
      // Garante que a OS fique aberta, destravada e visível na agenda do técnico
      concluidoManual: false,
      bloqueado: false,
      bloqueadoMotivo: '',
      bloqueadoPor: '',
      bloqueadoEm: '',
      avaliacaoAntiga: false,
      avaliacaoAntigaPor: '',
      avaliacaoAntigaEm: '',
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
      aguardandoConferenciaPor: '',
      aguardandoConferenciaEm: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
      solicitacaoAbertura: false,
      solicitacaoAberturaPor: '',
      solicitacaoAberturaEm: '',
      solicitacaoAberturaMotivo: '',
      solicitacaoReabertura: false,
      solicitacaoReaberturaPor: '',
      solicitacaoReaberturaEm: '',
      solicitacaoReaberturaMotivo: '',
      ...(chosenUser
        ? {
            prioridadeTecnicoUserId: chosenUser.id,
            prioridadeTecnicoUsername: chosenUser.username,
            prioridadeTecnicoNome: chosenUser.full_name,
            tecnicoResponsavel: chosenUser.full_name,
          }
        : {
            prioridadeTecnicoUserId: null,
            prioridadeTecnicoUsername: '',
            prioridadeTecnicoNome: '',
          }),
      ...(isPrioritySeal && sealMeta
        ? {
            prioridade: sealMeta.defaultOrderPriority as OrderPriority,
            prioridadeTecnico: true,
            prioridadeTecnicoSelo: sealMeta.value,
          }
        : {
            prioridadeTecnico: false,
            prioridadeTecnicoSelo: '',
          }),
    };

    const actionLabel = [
      dateBr ? `Agendada para ${dateBr}` : 'Direcionada ao técnico',
      chosenUser ? `(${chosenUser.full_name})` : '(todos os técnicos)',
      isPrioritySeal && sealMeta ? `· Selo ${sealMeta.label}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const realIdSet = new Set(realIds);
    const createdFromStock: ServiceOrder[] = [];
    const baseTs = Date.now();
    virtualOrders.forEach((virt, idx) => {
      const virtRg = virt.id.replace('stock-virtual-', '');
      const normVirtRg = normalizeRgKey(virt.rg || virtRg);
      const existingOpenForRg = normVirtRg
        ? orders.find((o) => !isOrderCompleted(o) && normalizeRgKey(o.rg) === normVirtRg)
        : undefined;
      if (existingOpenForRg) {
        realIdSet.add(existingOpenForRg.id);
        return;
      }
      const stockEq = stockMaintenance.find(
        (e) => normalizeRgKey(e.rg) === normVirtRg || e.rg === virtRg
      );
      const baseFields = stockEq
        ? getStockOrderFields(stockEq)
        : {
            cdd: virt.cdd || '',
            rg: virt.rg || virtRg,
            marca: virt.marca || '',
            modelo: virt.modelo || '',
            referenciaAmbev: virt.referenciaAmbev || '',
            observacoes: virt.observacoes || '',
            stockOrigin: true,
            stockCondicao: virt.stockCondicao || 'Em manutenção',
          };
      const newOrd: ServiceOrder = {
        ...baseFields,
        id: `os-${baseTs}-${idx}`,
        dataAvaliacao: stockEq?.data_estoque || virt.dataAvaliacao || getTodayFormatted(),
        dataFinalizacao: '',
        osOrcamento: '',
        parecerTecnico: 'AGUARDANDO AVALIAÇÃO',
        statusChecklist: 'PENDENTE',
        osReprocesso: '',
        statusOS: 'PENDENTE',
        pecasObservacao: '',
        pecasSelecionadas: [],
        resumoPecas: '',
        situacaoAtual: 'PENDENTE',
        anexos: [],
        tecnicoResponsavel: chosenUser ? chosenUser.full_name : '',
        checklistTecnico: [],
        temperaturaFinal: '',
        avaliado: false,
        concluidoManual: false,
        enviadoMetalfrio: false,
        estoqueBaixado: [],
        ...schedulePatch,
        historico: [
          {
            at: stamp,
            action: `${actionLabel} a partir do Estoque Manut. por ${user.full_name}`,
          },
        ],
      };
      createdFromStock.push(newOrd);
    });

    const nextList = [
      ...createdFromStock,
      ...orders.map((o) => {
        if (!realIdSet.has(o.id)) return o;
        const shouldResetTab =
          isOrderCompleted(o) ||
          isOrderSegregatedInOficina(o, customOficinaTabs) ||
          isOrderCheckedInOficina(o, customOficinaTabs);
        return {
          ...o,
          ...schedulePatch,
          ...(shouldResetTab ? { customTabId: '', pinnedTabId: '' as const } : {}),
          historico: [...(o.historico || []), { at: stamp, action: `${actionLabel} por ${user.full_name}` }],
        };
      }),
    ];

    const totalScheduled = realIdSet.size + createdFromStock.length;
    if (totalScheduled === 0) {
      setPriorityDispatchOrders(null);
      return;
    }

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);
    if (dayIso) {
      setPcAgendaDate(dayIso);
    }

    const toastSummary =
      `${totalScheduled} OS agendada(s)` +
      (dateBr ? ` para ${dateBr}` : '') +
      (chosenUser ? ` (${chosenUser.full_name})` : ' (todos os técnicos)') +
      (createdFromStock.length > 0 ? ` · ${createdFromStock.length} criada(s) do Estoque Manut.` : '') +
      '.';
    setToastMsg(toastSummary);
    setPriorityDispatchOrders(null);

    inFlightPushCountRef.current += 1;
    void pushServerSyncState({
      orders: updatedOrders,
      parts,
      config: updatedConfig,
    })
      .then((pushed) => {
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        } else {
          setToastMsg(
            'Atenção: agendamento salvo localmente — falha ao sincronizar com o servidor. Clique em Sincronizar.'
          );
        }
      })
      .finally(() => {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      });
  };

  const handleConfirmBatchRgPriority = (payload: {
    plan: BatchRgPriorityPlan;
    intent: BatchRgIntent;
    blockReason: string;
    dayIso: string;
    mode: 'AGENDA' | TechPrioritySeal;
    technicianUserId: string;
    obs: string;
  }) => {
    if (!canManageTechRequests) {
      setToastMsg('Sem permissão para processar lote de RGs.');
      return;
    }
    const { plan, intent, blockReason, dayIso, mode, technicianUserId, obs } = payload;
    if (!plan || plan.items.length === 0) return;

    const isBlockIntent = intent === 'BLOCK';
    const chosenUser = !isBlockIntent && technicianUserId
      ? technicianUsers.find((u) => String(u.id) === String(technicianUserId)) || null
      : null;

    const { nextOrders, updatedCount, createdCount, generatedOsNumbers } =
      applyBatchRgPriorityPlan({
        existingOrders: orders,
        plan,
        intent,
        blockReason,
        dayIso,
        mode,
        chosenUser,
        obs,
        actorName: user.full_name,
        customOficinaTabs: config.customOficinaTabs,
      });

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextOrders, config);
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    localMutationSeqRef.current += 1;
    isApplyingRemoteRef.current = true;
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);
    if (isBlockIntent) {
      setSubTab('segregated');
      setKpiQuickFilter(null);
      setOnlyWithoutOs(false);
    } else if (dayIso) {
      setPcAgendaDate(dayIso);
    }

    const totalProcessed = updatedCount + createdCount;
    const dateBr = formatIsoDateBr(dayIso);
    const genRange =
      generatedOsNumbers.length === 1
        ? generatedOsNumbers[0]
        : generatedOsNumbers.length > 1
          ? `${generatedOsNumbers[0]} a ${generatedOsNumbers[generatedOsNumbers.length - 1]}`
          : '';

    const partsSummary = isBlockIntent
      ? [
          `${totalProcessed} RG(s) bloqueado(s) na aba Bloqueados`,
          createdCount > 0 ? `· ${createdCount} OS genérica(s) criada(s)` : '',
          genRange ? `(${genRange})` : '',
          updatedCount > 0 ? `· ${updatedCount} OS existente(s) preservada(s)` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : [
          `${totalProcessed} RG(s) enviado(s) para Prioridade do Técnico`,
          dateBr ? `em ${dateBr}` : '',
          chosenUser ? `(${chosenUser.full_name})` : '(todos os técnicos)',
          createdCount > 0 ? `· ${createdCount} OS genérica(s) criada(s)` : '',
          genRange ? `(${genRange})` : '',
          updatedCount > 0 ? `· ${updatedCount} OS existente(s) preservada(s)` : '',
        ]
          .filter(Boolean)
          .join(' ');

    setToastMsg(`${partsSummary}.`);
    setIsBatchRgModalOpen(false);

    inFlightPushCountRef.current += 1;
    void pushServerSyncState({
      orders: updatedOrders,
      parts,
      config: updatedConfig,
    })
      .then((pushed) => {
        if (pushed?.ok) {
          lastServerUpdatedAtRef.current = pushed.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
          } catch {
            // ignore
          }
        } else {
          setToastMsg(
            'Atenção: lote de RGs salvo localmente — falha ao sincronizar com o servidor. Clique em Sincronizar.'
          );
        }
      })
      .finally(() => {
        inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
      });
  };

  const handleRescheduleOverdue = useCallback(
    (targetIso: string) => {
      if (!canManageTechRequests) {
        setToastMsg('Sem permissão para reagendar OS para o técnico.');
        return;
      }
      if (overdueScheduledOrders.length === 0) return;
      const overdueIds = new Set(overdueScheduledOrders.map((o) => o.id));
      const stamp = getNowTimestampPtBr();
      const targetBr = formatIsoDateBr(targetIso);
      const nextList = orders.map((o) => {
        if (!overdueIds.has(o.id)) return o;
        return {
          ...o,
          prioridadeDiaData: targetIso,
          autorizadoTecnico: true,
          autorizadoPor: o.autorizadoPor || user.full_name,
          autorizadoEm: o.autorizadoEm || stamp,
          historico: [
            ...(o.historico || []),
            {
              at: stamp,
              action: `Reagendada de ${formatIsoDateBr(o.prioridadeDiaData)} para ${targetBr} por ${user.full_name}`,
            },
          ],
        };
      });

      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      isApplyingRemoteRef.current = true;
      setOrders(nextList);
      setPcAgendaDate(targetIso);
      setToastMsg(`${overdueIds.size} OS pendente(s) de dias anteriores reagendada(s) para ${targetBr}.`);

      inFlightPushCountRef.current += 1;
      void pushServerSyncState({
        orders: nextList,
        parts,
        config,
      })
        .then((pushed) => {
          if (pushed?.ok) {
            lastServerUpdatedAtRef.current = pushed.updatedAt;
            try {
              localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
            } catch {
              // ignore
            }
          } else {
            setToastMsg(
              'Atenção: reagendamento salvo localmente — falha ao sincronizar com o servidor. Clique em Sincronizar.'
            );
          }
        })
        .finally(() => {
          inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
        });
    },
    [canManageTechRequests, overdueScheduledOrders, orders, user.full_name, parts, config]
  );

  const handleBulkConclude = (ids: string[]) => {
    if (!canConcludeOs) return;
    const realIds = ids.filter((id) => id && !id.startsWith('stock-virtual-'));
    if (realIds.length === 0) {
      setToastMsg('Selecione ao menos uma OS cadastrada para concluir.');
      return;
    }
    const idSet = new Set(realIds);
    const today = getTodayFormatted();
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      idSet.has(o.id)
        ? {
            ...o,
            concluidoManual: true,
            concluidoEm: stamp,
            concluidoPor: user.full_name,
            aguardandoConferenciaPor: '',
            aguardandoConferenciaEm: '',
            aguardandoConferenciaObs: '',
            aguardandoConferenciaOrigem: '' as const,
            solicitacaoReabertura: false,
            solicitacaoReaberturaPor: '',
            solicitacaoReaberturaEm: '',
            solicitacaoReaberturaMotivo: '',
            situacaoAtual: o.situacaoAtual || 'ENCERRADO',
            statusOS: o.statusOS || 'ENCERRADO',
            customTabId: '',
            pinnedTabId: 'completed' as const,
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [...(o.historico || []), { at: stamp, action: `Conclusão em massa (${user.full_name})` }],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    pushOrdersImmediately(
      updatedOrders,
      realIds.length === 1
        ? 'OS concluída e movida para Finalizados!'
        : `${realIds.length} OS concluídas e movidas para Finalizados!`,
      updatedConfig !== config ? updatedConfig : undefined
    );
    const matchedStockOrders = orders.filter(
      (o) => idSet.has(o.id) && stockMaintenanceRgs.has(normalizeRgKey(o.rg))
    );
    if (matchedStockOrders.length > 0) {
      enqueueStockConcludePrompts(
        matchedStockOrders.map((o) => ({
          rg: o.rg,
          isScrap: (o.parecerTecnico || '').toUpperCase().includes('SUCATA'),
        }))
      );
      if (matchedStockOrders.length > 1) {
        const rgList = matchedStockOrders
          .map((o) => o.rg)
          .filter(Boolean)
          .join(', ');
        setToastMsg(
          `${realIds.length} OS concluídas! ${matchedStockOrders.length} equipamentos aguardam atualização no Estoque (${rgList}).`
        );
      }
    }
  };

  const handleBulkReopen = (ids: string[]) => {
    if (!canReopenOs || ids.length === 0) return;
    const realIds = ids.filter((id) => id && !id.startsWith('stock-virtual-'));
    if (realIds.length === 0) return;
    const idSet = new Set(realIds);
    const stamp = getNowTimestampPtBr();
    const reopenPatch = buildReopenToCheckPatch(user.full_name, stamp);
    const nextList = orders.map((o) =>
      idSet.has(o.id)
        ? {
            ...o,
            ...reopenPatch,
            historico: [
              ...(o.historico || []),
              {
                at: stamp,
                action: `Reabertura em massa (${user.full_name})`,
                detail: 'Enviada automaticamente para a aba Conferir',
              },
            ],
          }
        : o
    );
    pushOrdersImmediately(
      nextList,
      realIds.length === 1
        ? 'OS reaberta e enviada para a aba Conferir!'
        : `${realIds.length} OS reabertas e enviadas para a aba Conferir!`
    );
  };

  const handleBulkDelete = (ids: string[]) => {
    if (!canDeleteOs) return;
    const realIds = Array.from(new Set(ids.filter((id) => id && !id.startsWith('stock-virtual-'))));
    if (realIds.length === 0) {
      setToastMsg('Nenhuma OS cadastrada selecionada para exclusão.');
      return;
    }
    setConfirmDialog({
      title: 'Excluir OS Selecionadas',
      message: `Deseja excluir ${realIds.length} OS selecionada(s) permanentemente da Oficina?`,
      confirmLabel: `Excluir ${realIds.length} OS`,
      onConfirm: () => {
        setConfirmDialog(null);
        if (pushTimerRef.current !== null) {
          window.clearTimeout(pushTimerRef.current);
          pushTimerRef.current = null;
        }
        isApplyingRemoteRef.current = true;
        const idSet = new Set(realIds);
        setOrders((prev) => prev.filter((o) => !idSet.has(o.id)));
        realIds.forEach((id) => void deleteAllOrderAttachments(id));
        inFlightPushCountRef.current += 1;
        void Promise.all(realIds.map((id) => deleteSingleOficinaOrder(id)))
          .then((results) => {
            const failed = results.filter((r) => !r?.ok).length;
            const maxUpdatedAt = results.reduce(
              (acc, r) => (r?.updatedAt && r.updatedAt > acc ? r.updatedAt : acc),
              lastServerUpdatedAtRef.current
            );
            if (maxUpdatedAt > lastServerUpdatedAtRef.current) {
              lastServerUpdatedAtRef.current = maxUpdatedAt;
              try {
                localStorage.setItem(SYNC_TS_KEY, String(maxUpdatedAt));
              } catch {
                // ignore
              }
            }
            if (failed > 0) {
              setToastMsg(
                `Atenção: ${failed} de ${realIds.length} OS não puderam ser excluídas no servidor. Sincronize para conferir.`
              );
            } else {
              setToastMsg(
                realIds.length === 1
                  ? '1 OS excluída permanentemente da Oficina.'
                  : `${realIds.length} OS excluídas permanentemente da Oficina.`
              );
            }
          })
          .finally(() => {
            inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
          });
      },
    });
  };

  const handleUpdateStockAfterConclude = async (condicaoTarget: 'Liberado' | 'Sucata') => {
    if (!stockConcludePrompt) return;
    const res = await syncStockConditionFromOficina({
      rg: stockConcludePrompt.rg,
      condicao: condicaoTarget,
      status: condicaoTarget === 'Sucata' ? 'Descartado' : 'Disponível',
      obs: `OS concluída na Oficina por ${user.full_name}`,
    });
    if (res?.ok) {
      setToastMsg(`RG ${res.rg || stockConcludePrompt.rg} atualizado no Estoque para "${res.condicao || condicaoTarget}" (${res.status || ''}).`);
      onStockUpdated();
      await syncFromServer();
      dismissCurrentStockConcludePrompt();
    } else {
      setToastMsg(res?.error || `Falha ao atualizar RG ${stockConcludePrompt.rg} no Estoque.`);
    }
  };

  const handleOpenOrCreateOrderForStockEq = (eq: StockMaintenanceEquipment) => {
    const rgKey = normalizeRgKey(eq.rg);
    const existing = orders.find((o) => normalizeRgKey(o.rg) === rgKey && !isOrderCompleted(o));
    if (existing) {
      setEditingOrder(existing);
      setIsOrderModalOpen(true);
      return;
    }
    if (!canCreateOs) {
      setToastMsg('Seu perfil não possui permissão para criar novas OS na Oficina.');
      return;
    }
    const newOrd: ServiceOrder = {
      ...getStockOrderFields(eq),
      id: `os-${Date.now()}`,
      dataAvaliacao: eq.data_estoque || getTodayFormatted(),
      dataFinalizacao: '',
      parecerTecnico: 'AGUARDANDO AVALIAÇÃO',
      statusChecklist: 'PENDENTE',
      osReprocesso: '',
      statusOS: 'PENDENTE',
      pecasObservacao: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      situacaoAtual: 'PENDENTE',
      anexos: [],
      tecnicoResponsavel: '',
      checklistTecnico: [],
      temperaturaFinal: '',
      avaliado: false,
      concluidoManual: false,
      enviadoMetalfrio: false,
      historico: [{ at: getNowTimestampPtBr(), action: 'OS criada manualmente na Oficina' }],
      estoqueBaixado: [],
    };
    setEditingOrder(newOrd);
    setIsOrderModalOpen(true);
  };

  const handleToggleColdFlag = (
    order: ServiceOrder,
    field: 'encerradoColdOrcamento' | 'encerradoColdReprocesso'
  ) => {
    if (!canEditOs) return;
    const nextVal = !order[field];
    const stamp = getNowTimestampPtBr();
    const isOrc = field === 'encerradoColdOrcamento';
    const dateField = isOrc ? 'encerradoColdOrcamentoEm' : 'encerradoColdReprocessoEm';
    const byField = isOrc ? 'encerradoColdOrcamentoPor' : 'encerradoColdReprocessoPor';
    const actionLabel = isOrc
      ? nextVal
        ? `Orçamento marcado como Encerrado no Cold (${user.full_name})`
        : `Orçamento desmarcado do Cold (${user.full_name})`
      : nextVal
      ? `Reprocesso marcado como Encerrado no Cold (${user.full_name})`
      : `Reprocesso desmarcado do Cold (${user.full_name})`;

    const updated: ServiceOrder = {
      ...order,
      [field]: nextVal,
      [dateField]: nextVal ? stamp : '',
      [byField]: nextVal ? user.full_name : '',
      historico: [
        ...(order.historico || []),
        {
          at: stamp,
          action: actionLabel,
          detail: isOrc ? order.osOrcamento || '' : order.osReprocesso || '',
        },
      ],
    };

    const nextList = orders.map((o) => (o.id === order.id ? updated : o));
    if (editingOrder?.id === order.id) {
      setEditingOrder(updated);
    }
    let toast = `${actionLabel}.`;
    if (isOrc && nextVal && !isOrderCompleted(updated)) {
      if ((updated.osReprocesso || '').trim()) {
        if (isHigienizacaoOrder(updated)) {
          toast = `RG ${order.rg} atualizado: orçamento encerrado no Cold (Ag. Higienização com OS de Reprocesso).`;
        } else {
          toast = `RG ${order.rg} atualizado: orçamento encerrado no Cold (Ag. Reprocesso).`;
        }
      } else {
        toast = `RG ${order.rg} atualizado: orçamento encerrado no Cold (aguardando nº OS de Reprocesso).`;
      }
    } else if (isOrc && !nextVal) {
      if ((updated.osReprocesso || '').trim()) {
        toast = `RG ${order.rg}: encerramento no Cold desmarcado (possui OS de Reprocesso).`;
      } else {
        toast = `RG ${order.rg}: encerramento no Cold desmarcado e mantido na fila ativa.`;
      }
    }
    pushOrdersImmediately(nextList, toast);
  };

  const handleBulkSetLabelPrinted = (ids: string[], printed: boolean) => {
    if (!canEditOs || ids.length === 0) return;
    const idSet = new Set(ids.filter((id) => !id.startsWith('stock-virtual-')));
    if (idSet.size === 0) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      idSet.has(o.id)
        ? {
            ...o,
            etiquetaImpressa: printed,
            etiquetaImpressaEm: printed ? stamp : '',
            etiquetaImpressaPor: printed ? user.full_name : '',
            historico: [
              ...(o.historico || []),
              {
                at: stamp,
                action: printed
                  ? `Etiqueta marcada como Já Impressa (${user.full_name})`
                  : `Etiqueta marcada como Pendente de impressão (${user.full_name})`,
              },
            ],
          }
        : o
    );
    pushOrdersImmediately(
      nextList,
      idSet.size === 1
        ? printed
          ? 'Etiqueta marcada como Já Impressa!'
          : 'Etiqueta retornada para Pendente.'
        : printed
        ? `${idSet.size} etiquetas marcadas como Já Impressas!`
        : `${idSet.size} etiquetas retornadas para Pendente.`
    );
  };

  const handleToggleLabelPrinted = (orderId: string, printed: boolean) => {
    handleBulkSetLabelPrinted([orderId], printed);
  };

  const handleToggleMetalfrioFlag = (order: ServiceOrder) => {
    if (!canEditOs) return;
    const nextVal = !order.enviadoMetalfrio;
    const stamp = getNowTimestampPtBr();
    const actionLabel = nextVal
      ? `Enviado para Metalfrio (${user.full_name})`
      : `Envio Metalfrio desmarcado (${user.full_name})`;

    const updated: ServiceOrder = {
      ...order,
      enviadoMetalfrio: nextVal,
      enviadoMetalfrioEm: nextVal ? stamp : '',
      enviadoMetalfrioPor: nextVal ? user.full_name : '',
      historico: [
        ...(order.historico || []),
        {
          at: stamp,
          action: actionLabel,
          detail: order.osOrcamento || order.rg || '',
        },
      ],
    };

    const nextList = orders.map((o) => (o.id === order.id ? updated : o));
    if (editingOrder?.id === order.id) {
      setEditingOrder(updated);
    }
    pushOrdersImmediately(
      nextList,
      nextVal
        ? `RG ${order.rg} marcado como Enviado para Metalfrio.`
        : `RG ${order.rg} marcado como Pendente de envio à Metalfrio.`
    );
  };

  const handleBatchMarkMetalfrio = (orderIds: string[]) => {
    if (!canEditOs || orderIds.length === 0) return;
    const realIds = orderIds.filter((id) => id && !id.startsWith('stock-virtual-'));
    if (realIds.length === 0) return;
    const idSet = new Set(realIds);
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      idSet.has(o.id)
        ? {
            ...o,
            enviadoMetalfrio: true,
            enviadoMetalfrioEm: stamp,
            enviadoMetalfrioPor: user.full_name,
            historico: [
              ...(o.historico || []),
              {
                at: stamp,
                action: `Enviado em lote para Metalfrio (${user.full_name})`,
                detail: o.osOrcamento || o.rg || '',
              },
            ],
          }
        : o
    );
    pushOrdersImmediately(nextList, `${realIds.length} OS marcada(s) como Enviada para Metalfrio.`);
  };

  const handleApplyColdReconciliation = (patches: ColdReconcilePatch[]) => {
    if (!canEditOs || patches.length === 0) return;
    const patchMap = new Map(patches.map((p) => [p.orderId, p]));
    const stamp = getNowTimestampPtBr();

    const nextList = orders.map((o) => {
      const patch = patchMap.get(o.id);
      if (!patch) return o;
      const changes = patch.changes;
      return {
        ...o,
        ...changes,
        ...(changes.encerradoColdOrcamento
          ? {
              encerradoColdOrcamentoEm: o.encerradoColdOrcamentoEm || stamp,
              encerradoColdOrcamentoPor: o.encerradoColdOrcamentoPor || user.full_name,
            }
          : {}),
        ...(changes.encerradoColdReprocesso
          ? {
              encerradoColdReprocessoEm: o.encerradoColdReprocessoEm || stamp,
              encerradoColdReprocessoPor: o.encerradoColdReprocessoPor || user.full_name,
            }
          : {}),
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Conciliação Cold (${user.full_name})`,
            detail: patch.summaryLabels.join(' · '),
          },
        ],
      };
    });
    pushOrdersImmediately(nextList, `Conciliação Cold aplicada em ${patches.length} OS.`);
  };

  const handleAttachChecklistPdf = async (
    order: ServiceOrder,
    pdfBytes: Uint8Array,
    fileName: string,
    pdfData: ChecklistPdfData
  ) => {
    const blobCopy = new Uint8Array(pdfBytes);
    const pdfFile = new File([blobCopy], fileName, { type: 'application/pdf' });
    const saved = await saveAttachmentFile(order.id, 'CHECKLIST', fileName, pdfFile, order.rg);
    const nowIso = new Date().toISOString();
    const stamp = getNowTimestampPtBr();
    const meta: OrderAttachmentMeta = {
      slot: 'CHECKLIST',
      fileName: saved.fileName,
      originalName: fileName,
      mimeType: 'application/pdf',
      size: saved.size,
      uploadedAt: nowIso,
    };
    const nextAnexos = [
      ...(order.anexos || []).filter((a) => a.slot !== 'CHECKLIST'),
      meta,
    ];
    const evaluatorAllowed = canRoleEvaluateOrder(user.role);
    const updatedOrder: ServiceOrder = {
      ...order,
      anexos: nextAnexos,
      statusChecklist: 'FEITO',
      checklistPdfData: pdfData,
      ...(evaluatorAllowed
        ? {
            avaliado: true,
            avaliadoPor: order.avaliadoPor || pdfData.tecnicoAvaliador || user.full_name,
            avaliadoEm: order.avaliadoEm || stamp,
            avaliadoPorPerfil: 'TECNICO',
            lastTouchedAt: stamp,
            lastTouchedBy: user.full_name,
          }
        : {
            auditadoPor: user.full_name,
            auditadoEm: stamp,
            auditadoPorPerfil: user.role,
            auditadoResumo: 'Checklist PDF anexado / auditado',
          }),
      historico: [
        ...(order.historico || []),
        {
          at: stamp,
          action: `Checklist Ambev PDF anexado por ${user.full_name}`,
          detail: saved.fileName,
        },
      ],
    };
    setOrders((prev) => {
      const exists = prev.some((o) => o.id === order.id);
      return exists
        ? prev.map((o) => (o.id === order.id ? updatedOrder : o))
        : [updatedOrder, ...prev];
    });
    if (editingOrder?.id === order.id) {
      setEditingOrder(updatedOrder);
    }
    setToastMsg(`Checklist PDF gerado, anexado na OS RG ${order.rg} e marcado como CHECKLIST FEITO!`);
  };

  const isTechnicianRole = user.role === 'TECNICO';
  const effectiveMobileTechMode = isTechnicianRole ? true : isMobileTechMode;

  return (
    <div className="space-y-4 text-slate-900 dark:text-slate-100">
      {/* Cabeçalho guiado por etapas e ações — oculto para perfil TECNICO */}
      {!isTechnicianRole && (
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
        {/* Dica visual de arrastar e soltar quando o usuário está arrastando OS */}
        {draggingOrderIds.length > 0 && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-300 dark:border-blue-700 text-xs font-semibold text-blue-900 dark:text-blue-100">
            <span>
              Arrastando <strong className="font-mono tabular-nums">{draggingOrderIds.length}</strong> OS — solte sobre qualquer aba abaixo para mover e atualizar o status automaticamente.
            </span>
            <button
              type="button"
              onClick={() => {
                setDraggingOrderIds([]);
                setDragOverTabId(null);
              }}
              className="text-[11px] font-bold text-blue-700 dark:text-blue-300 hover:underline"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Linha 1: Abas Limpas de Status (Padrão + Personalizadas) com suporte a Arrastar e Soltar + Ações Principais */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="tablist"
            aria-label="Filas de status da Oficina"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
          >
            {(
              [
                {
                  id: 'stock_maint' as OficinaSubTab,
                  label: 'Estoque Manut.',
                  count: stockMaintWithoutOs.length,
                  title: 'Equipamentos puxados do Estoque em Manutenção que ainda não possuem OS aberta',
                  accentDot: false,
                  dotClass: '',
                  activeBg: undefined as string | undefined,
                  droppable: false,
                },
                {
                  id: 'not_evaluated' as OficinaSubTab,
                  label: 'Não Avaliados',
                  count: notEvaluatedCount,
                  title: 'OS em aberto ainda não avaliadas pelo técnico (solte OS aqui para voltar p/ Aguardando Avaliação)',
                  accentDot: false,
                  dotClass: '',
                  activeBg: undefined as string | undefined,
                  droppable: true,
                },
                {
                  id: 'tech_bench' as OficinaSubTab,
                  label: 'Bancada do Técnico',
                  count: techBenchCount,
                  title:
                    'OS iniciadas na bancada, enviadas ao ADM ou finalizadas pelo técnico — distingue abertura e finalização com data e hora',
                  accentDot: techBenchActionCount > 0,
                  dotClass: techBenchActionCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-indigo-500',
                  activeBg: '#4f46e5',
                  droppable: true,
                },
                {
                  id: 'awaiting_os_reprocesso' as OficinaSubTab,
                  label: 'Ag. OS Reprocesso',
                  count: awaitingOsReprocessoCount,
                  title: 'OS com orçamento encerrado aguardando abertura de OS Reprocesso (solte OS aqui para marcar ABRIR OS REPROCESSO)',
                  accentDot: false,
                  dotClass: 'bg-amber-500',
                  activeBg: undefined as string | undefined,
                  droppable: true,
                },
                {
                  id: 'awaiting_parts' as OficinaSubTab,
                  label: 'Ag. Peça',
                  count: awaitingPartsTabCount,
                  title: 'OS paradas aguardando chegada/liberação de peça (solte OS aqui para marcar AGUARDANDO PEÇA)',
                  accentDot: false,
                  dotClass: 'bg-orange-500',
                  activeBg: undefined as string | undefined,
                  droppable: true,
                },
                {
                  id: 'to_check' as OficinaSubTab,
                  label: 'Conferir',
                  count: toCheckCount,
                  title:
                    'OS em que o técnico avaliou, finalizou, devolveu ou enviou solicitação para conferência do ADM (solte OS aqui para enviar p/ Conferir)',
                  accentDot:
                    awaitingConferenceCount +
                      openRequestOrders.length +
                      trocaPecaPendingOrders.length +
                      returnedToAdmOrders.length +
                      reopenRequestsCount >
                    0,
                  dotClass: 'bg-purple-600 dark:bg-purple-400',
                  activeBg: undefined as string | undefined,
                  droppable: true,
                },
                ...customOficinaTabs.map((ct) => {
                  const colorMeta =
                    CUSTOM_OFICINA_TAB_COLORS.find((c) => c.value === ct.color) ||
                    CUSTOM_OFICINA_TAB_COLORS[0];
                  const autoHint = ct.linkedSituacao
                    ? `Solte ou mova OS aqui para atualizar Situação para "${ct.linkedSituacao}"`
                    : `Aba personalizada "${ct.label}" — solte OS aqui para mover`;
                  return {
                    id: `custom:${ct.id}` as OficinaSubTab,
                    label: ct.label,
                    count: customTabCountsMap.get(ct.id) || 0,
                    title: autoHint,
                    accentDot: true,
                    dotClass: colorMeta.dotClass,
                    activeBg: colorMeta.activeBg,
                    droppable: true,
                  };
                }),
                {
                  id: 'checked' as OficinaSubTab,
                  label: 'Conferidos',
                  count: checkedOrdersCount,
                  title: 'OS já conferidas pelo ADM aguardando conclusão (solte OS aqui para marcar como Conferido)',
                  accentDot: false,
                  dotClass: '',
                  activeBg: undefined as string | undefined,
                  droppable: true,
                },
                {
                  id: 'completed' as OficinaSubTab,
                  label: 'Finalizados',
                  count: completedOrdersCount,
                  title: 'OS concluídas e finalizadas (solte OS aqui para concluir)',
                  accentDot: false,
                  dotClass: '',
                  activeBg: undefined as string | undefined,
                  droppable: canConcludeOs,
                },
                {
                  id: 'segregated' as OficinaSubTab,
                  label: 'Bloqueados',
                  count: segregatedOrdersCount,
                  title:
                    'OS bloqueadas (em destaque vermelho) e segregadas da fila ativa — clique para visualizar ou desbloquear (solte OS aqui para bloquear/segregar)',
                  accentDot: blockedOrdersCount > 0,
                  dotClass: 'bg-red-600 dark:bg-red-400',
                  activeBg: '#dc2626',
                  isDangerTab: true,
                  droppable: true,
                },
              ]
            ).map((tab) => {
              const active = subTab === tab.id;
              const isDragActive = draggingOrderIds.length > 0;
              const canDropHere = tab.droppable && canEditOs && tab.id !== subTab;
              const isDropHover = dragOverTabId === tab.id && canDropHere;
              const isDangerTab = 'isDangerTab' in tab && Boolean(tab.isDangerTab);
              const highlightRedInactive = isDangerTab && !active && !isDropHover && blockedOrdersCount > 0;

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSubTab(tab.id);
                    setOnlyWithoutOs(false);
                    setKpiQuickFilter(null);
                  }}
                  onDragOver={(e) => {
                    if (!tab.droppable || !canEditOs) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverTabId !== tab.id) {
                      setDragOverTabId(tab.id);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverTabId((prev) => (prev === tab.id ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    if (!tab.droppable || !canEditOs) return;
                    e.preventDefault();
                    let droppedIds: string[] = [];
                    try {
                      const raw = e.dataTransfer.getData(OFICINA_DRAG_MIME);
                      if (raw) {
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed)) {
                          droppedIds = parsed.map(String).filter(Boolean);
                        }
                      }
                    } catch {
                      // fallback to state
                    }
                    if (droppedIds.length === 0) {
                      droppedIds = draggingOrderIds;
                    }
                    setDragOverTabId(null);
                    setDraggingOrderIds([]);
                    if (droppedIds.length > 0 && tab.id !== 'stock_maint' && tab.id !== 'labels' && tab.id !== 'catalog' && tab.id !== 'dashboard') {
                      handleMoveOrdersToTab(droppedIds, tab.id as OficinaMoveTargetTab);
                    }
                  }}
                  title={tab.title}
                  style={
                    isDropHover
                      ? undefined
                      : active
                      ? { backgroundColor: tab.activeBg || 'var(--tec-button-bg)' }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    isDropHover
                      ? 'bg-blue-600 text-white ring-2 ring-blue-400 ring-offset-1 dark:ring-offset-slate-900 scale-[1.03] shadow-sm'
                      : active
                      ? 'text-white shadow-xs'
                      : isDragActive && canDropHere
                      ? 'bg-white/95 dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-dashed border-blue-400 dark:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/40'
                      : isDragActive && !tab.droppable
                      ? 'opacity-45 text-slate-500 dark:text-slate-500 cursor-not-allowed'
                      : highlightRedInactive
                      ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-950/75 font-bold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-700/70'
                  }`}
                >
                  {isDangerTab ? (
                    <Lock className={`w-3 h-3 shrink-0 ${active || isDropHover ? 'text-white' : 'text-red-600 dark:text-red-400'}`} />
                  ) : (
                    (tab.accentDot || tab.dotClass) && !active && !isDropHover && (
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tab.dotClass || 'bg-purple-600 dark:bg-purple-400'}`} />
                    )
                  )}
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      active || isDropHover
                        ? 'text-white/90'
                        : highlightRedInactive
                        ? 'text-red-700 dark:text-red-300 font-extrabold'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    ({tab.count})
                  </span>
                </button>
              );
            })}

            {canManageSettings && (
              <button
                type="button"
                onClick={() => {
                  setSettingsFocusSection('custom_tabs');
                  setIsSettingsOpen(true);
                }}
                title="Criar ou gerenciar abas personalizadas da Oficina"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-white/90 dark:hover:bg-slate-700/70 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Aba</span>
              </button>
            )}
          </div>

          {/* Ações Principais + Menu "Mais ações" */}
          <div className="flex flex-wrap items-center gap-1.5 w-full md:w-auto">
            {canCreateOs && (
              <button
                type="button"
                onClick={() => {
                  setEditingOrder(null);
                  setIsOrderModalOpen(true);
                }}
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 min-h-[40px] md:min-h-0 px-3.5 py-2 md:px-3 md:py-1.5 rounded-lg text-xs font-semibold text-white shadow-xs hover:opacity-95 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova OS</span>
              </button>
            )}

            {canManageTechRequests && (canCreateOs || canEditOs) && (
              <button
                type="button"
                onClick={() => setIsBatchRgModalOpen(true)}
                title="Colar vários RGs (ignorando apóstrofo/crase inicial), gerar OS genérica GENxxxx e mandar em lote para Prioridade do Técnico OU Bloquear em destaque vermelho sem apagar dados"
                className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 min-h-[40px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 rounded-lg text-xs font-semibold border border-amber-300 dark:border-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 text-amber-800 dark:text-amber-200 whitespace-nowrap transition-colors"
              >
                <Flame className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Lote RGs · Priorid. / Bloq.</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsMobileTechMode((prev) => !prev)}
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                isMobileTechMode
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title="Abrir painel mobile para técnico"
            >
              <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{isMobileTechMode ? 'Voltar p/ PC' : 'Modo Técnico'}</span>
            </button>

            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[40px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
                <span>Mais ações</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
              {moreMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40 text-xs">
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Módulos da Oficina
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSubTab('labels');
                      setKpiQuickFilter(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      subTab === 'labels'
                        ? 'font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Tag className="w-4 h-4 text-emerald-600" />
                      Etiquetas de Impressão
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {labelsPendingCount}/{completedOrdersCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSubTab('catalog');
                      setKpiQuickFilter(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      subTab === 'catalog'
                        ? 'font-bold text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Package className="w-4 h-4 text-blue-600" />
                      Catálogo de Peças
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      ({parts.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSubTab('dashboard');
                      setKpiQuickFilter(null);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      subTab === 'dashboard'
                        ? 'font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <BarChart3 className="w-4 h-4 text-indigo-600" />
                    Resumo / Dashboard
                  </button>

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Integrações &amp; Lotes
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setIsMobileTechMode((prev) => !prev);
                    }}
                    className="md:hidden w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-blue-700 dark:text-blue-300 font-semibold"
                  >
                    <Smartphone className="w-4 h-4" />
                    {isMobileTechMode ? 'Voltar para Lista de OS' : 'Abrir Modo Técnico'}
                  </button>

                  {canEditOs && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsMetalfrioBatchOpen(true);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <span className="flex items-center gap-2.5">
                        <Send className="w-4 h-4 text-violet-600" />
                        Lote Metalfrio
                      </span>
                      {metalfrioPendingCount > 0 && (
                        <span className="font-mono tabular-nums font-bold text-violet-700 dark:text-violet-300">
                          ({metalfrioPendingCount})
                        </span>
                      )}
                    </button>
                  )}

                  {canEditOs && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsColdReconcileOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <RefreshCw className="w-4 h-4 text-sky-600" />
                      Conciliar Planilha Cold
                    </button>
                  )}

                  {duplicateGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsDuplicatesModalOpen(true);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-800 dark:text-amber-300 font-semibold"
                    >
                      <span className="flex items-center gap-2.5">
                        <GitMerge className="w-4 h-4 text-amber-600" />
                        Revisar Duplicidades
                      </span>
                      <span className="font-mono tabular-nums font-bold">({duplicateGroups.length})</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                  {canCreateOs && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsImportOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                      Importar Planilha de OS
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setFolderModalState({ isOpen: true, pickTargetSlot: null, onPickCallback: null });
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <FolderOpen className="w-4 h-4 text-amber-600" />
                    Galeria de Fotos &amp; Anexos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setIsBackupOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Archive className="w-4 h-4 text-sky-600" />
                    Backup .json da Oficina
                  </button>
                  {canManageSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsSettingsOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <Settings className="w-4 h-4 text-slate-500" />
                      Configurações da Oficina
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setIsManualOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <BookOpen className="w-4 h-4 text-indigo-500" />
                    Manual do Sistema
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void syncFromServer(true)}
              title={
                syncStatus === 'connected'
                  ? 'Sincronizado com servidor — clique para atualizar'
                  : 'Modo local — clique para sincronizar'
              }
              className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 px-2.5 py-2 md:px-2 md:py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isSyncing
                    ? 'animate-spin'
                    : syncStatus === 'connected'
                    ? 'text-emerald-600'
                    : 'text-amber-600'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Linha 2: Controles compactos de Visualização, Conferência Rápida e Indicadores recolhíveis */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            {(subTab === 'labels' || subTab === 'catalog' || subTab === 'dashboard') && (
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span>
                  {subTab === 'labels'
                    ? 'Etiquetas de Impressão'
                    : subTab === 'catalog'
                    ? 'Catálogo de Peças'
                    : 'Resumo / Dashboard'}
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('to_check')}
                  className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
                >
                  Voltar p/ filas
                </button>
              </div>
            )}

            {isOficinaQueueTableSubTab(subTab) && (
              <div
                role="tablist"
                aria-label="Modo de visualização da Oficina"
                className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewLayout === 'table'}
                  onClick={() => handleSelectViewLayout('table')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    viewLayout === 'table'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Tabela</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewLayout === 'kanban'}
                  onClick={() => handleSelectViewLayout('kanban')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    viewLayout === 'kanban'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Kanban</span>
                </button>
              </div>
            )}

            {awaitingConferenceCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuickConferenceSource('conference');
                  setQuickConferenceOrderId(awaitingConferenceOrders[0]?.id || null);
                  setQuickConferenceOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white shadow-xs transition-colors whitespace-nowrap"
                title="Abrir fila de Conferência Rápida com fotos, checklist e aprovar/devolver em 1 clique"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Conferência Rápida</span>
                <span className="font-mono tabular-nums font-bold">({awaitingConferenceCount})</span>
              </button>
            )}

            {duplicateGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setIsDuplicatesModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 whitespace-nowrap"
                title="Revisar e unificar RGs ou OS duplicadas na Oficina"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>Duplicidades</span>
                <span className="font-mono tabular-nums font-bold">({duplicateGroups.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
            <button
              type="button"
              onClick={() => setShowWeeklySummary((v) => !v)}
              className="py-1 text-blue-600 dark:text-blue-400 hover:underline font-semibold whitespace-nowrap"
            >
              {showWeeklySummary ? 'Ocultar resumo (7d)' : 'Resumo (7d)'}
            </button>
            <button
              type="button"
              onClick={() => setShowKpiStrip((v) => !v)}
              className="py-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-semibold whitespace-nowrap"
            >
              {showKpiStrip ? 'Ocultar indicadores' : 'Indicadores'}
            </button>
          </div>
        </div>

        {/* Barra compacta de Agenda do Dia (PC) + Alerta de Agendamentos Vencidos */}
        {(subTab === 'stock_maint' ||
          subTab === 'not_evaluated' ||
          subTab === 'awaiting_os_reprocesso' ||
          subTab === 'awaiting_parts' ||
          subTab === 'to_check' ||
          subTab === 'checked' ||
          subTab.startsWith('custom:')) && (() => {
          const todayIso = getTodayIsoLocal();
          const tomorrowIso = shiftIsoDateLocal(todayIso, 1);
          const dateTitle =
            pcAgendaDate === todayIso
              ? `Hoje (${formatIsoDateBr(pcAgendaDate)})`
              : pcAgendaDate === tomorrowIso
              ? `Amanhã (${formatIsoDateBr(pcAgendaDate)})`
              : formatIsoDateBr(pcAgendaDate);
          return (
            <div className="space-y-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Agenda do técnico:
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPcAgendaDate((d) => shiftIsoDateLocal(d, -1))}
                      className="p-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                      title="Dia anterior"
                      aria-label="Dia anterior"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="date"
                      value={pcAgendaDate}
                      onChange={(e) => setPcAgendaDate(e.target.value || todayIso)}
                      aria-label="Data da agenda do técnico"
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setPcAgendaDate((d) => shiftIsoDateLocal(d, 1))}
                      className="p-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                      title="Próximo dia"
                      aria-label="Próximo dia"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPcAgendaDate(todayIso)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-semibold transition ${
                      pcAgendaDate === todayIso
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setPcAgendaDate(tomorrowIso)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-semibold transition ${
                      pcAgendaDate === tomorrowIso
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Amanhã
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">
                    {dateTitle}: <strong className="text-slate-900 dark:text-white">{pcAgendaStats.total}</strong> agendada(s)
                    {pcAgendaStats.total > 0 && (
                      <>
                        {' · '}
                        <strong className="text-emerald-700 dark:text-emerald-400">{pcAgendaStats.done} feita(s)</strong>
                        {' · '}
                        <strong className="text-amber-700 dark:text-amber-400">{pcAgendaStats.pending} pendente(s)</strong>
                      </>
                    )}
                  </span>
                  {(pcAgendaStats.total > 0 || filterByPcAgendaDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterByPcAgendaDate((prev) => {
                          const next = !prev;
                          if (next) {
                            setKpiQuickFilter(null);
                            setOnlyWithoutOs(false);
                            setTableFilterResetKey((k) => k + 1);
                            if (subTab === 'stock_maint') {
                              setSubTab('not_evaluated');
                            }
                          }
                          return next;
                        });
                      }}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition whitespace-nowrap ${
                        filterByPcAgendaDate
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 hover:bg-blue-100'
                      }`}
                    >
                      {filterByPcAgendaDate ? 'Mostrando só este dia ✕' : 'Filtrar só este dia'}
                    </button>
                  )}
                </div>
              </div>

              {pcScheduledDatesSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold whitespace-nowrap">
                    Dias agendados:
                  </span>
                  {pcScheduledDatesSummary.map((entry) => {
                    const isSelected = entry.dateIso === pcAgendaDate && filterByPcAgendaDate;
                    const chipLabel =
                      entry.dateIso === todayIso
                        ? `Hoje (${entry.count})`
                        : entry.dateIso === tomorrowIso
                        ? `Amanhã ${entry.shortLabel} (${entry.count})`
                        : `${entry.shortLabel} (${entry.count})`;
                    return (
                      <button
                        key={entry.dateIso}
                        type="button"
                        onClick={() => {
                          setPcAgendaDate(entry.dateIso);
                          setKpiQuickFilter(null);
                          setOnlyWithoutOs(false);
                          setTableFilterResetKey((k) => k + 1);
                          if (subTab === 'stock_maint') {
                            setSubTab('not_evaluated');
                          }
                          setFilterByPcAgendaDate(true);
                        }}
                        className={`px-2 py-0.5 rounded-md border font-semibold tabular-nums transition whitespace-nowrap ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-blue-50/70 dark:bg-blue-950/35 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                        }`}
                      >
                        {chipLabel}
                      </button>
                    );
                  })}
                </div>
              )}

              {overdueScheduledOrders.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-100">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      <strong className="tabular-nums">{overdueScheduledOrders.length}</strong> equipamento(s) agendado(s) em dias anteriores ainda pendente(s) pelo técnico.
                    </span>
                  </div>
                  {canManageTechRequests && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRescheduleOverdue(todayIso)}
                        className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition whitespace-nowrap"
                      >
                        Reagendar p/ Hoje
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRescheduleOverdue(tomorrowIso)}
                        className="px-2.5 py-1 rounded-md border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-[11px] font-bold transition whitespace-nowrap"
                      >
                        Reagendar p/ Amanhã
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Alerta Global de Envios do Técnico — visível em QUALQUER aba para o ADM nunca perder um envio */}
        {techSubmittedFeed.length > 0 && (
          <div className="rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/35 shadow-xs overflow-hidden text-xs">
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-indigo-100/75 dark:bg-indigo-950/60 border-b border-indigo-200/80 dark:border-indigo-800/80">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-indigo-950 dark:text-indigo-100">
                  <BellRing className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 animate-pulse" />
                  <span>Envios do Técnico na Bancada ({techSubmittedFeed.length})</span>
                </span>
                {(() => {
                  const finCount = techSubmittedFeed.filter((o) => getTechBenchInfo(o).state === 'FINISHED_BY_TECH').length;
                  const partOrderCount = techSubmittedFeed.filter((o) => getTechBenchInfo(o).isInitialPartOrder).length;
                  const retCount = returnedToAdmOrders.length + openRequestOrders.length + trocaPecaPendingOrders.length + reopenRequestsCount;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums">
                      {finCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white">
                          {finCount} Finalizada(s)
                        </span>
                      )}
                      {partOrderCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white">
                          {partOrderCount} Pedido(s) de Peça
                        </span>
                      )}
                      {retCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white">
                          {retCount} Solicitação(ões) ADM
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {subTab !== 'tech_bench' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab('tech_bench');
                      setKpiQuickFilter(null);
                      setOnlyWithoutOs(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] transition"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Ir para Bancada do Técnico</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTechAlertExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white/90 dark:bg-slate-900 text-indigo-900 dark:text-indigo-200 font-semibold text-[11px] hover:bg-indigo-50"
                >
                  <span>{techAlertExpanded ? 'Recolher' : 'Ver envios'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${techAlertExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {techAlertExpanded && (
              <div className="p-2.5 space-y-1.5 max-h-56 overflow-y-auto">
                {techSubmittedFeed.map((ord) => {
                  const info = getTechBenchInfo(ord);
                  const isReopen = hasReopenRequest(ord);
                  const isReturned = Boolean(ord.devolvidoAoAdm);
                  const isOpenReq = Boolean(ord.solicitacaoAbertura);
                  const isPartSwapApproval = isOrderWaitingTrocaPecaApproval(ord);
                  const isFinished = info.state === 'FINISHED_BY_TECH';
                  const badgeLabel = isFinished
                    ? info.isInitialPartOrder
                      ? 'Pedido de Peças Enviado'
                      : 'Concluída pelo Técnico'
                    : isReopen
                    ? 'Pedido de Reabertura'
                    : info.sentLabel || 'Enviada pelo Técnico';
                  const badgeCls = isFinished
                    ? info.isInitialPartOrder
                      ? 'bg-amber-500 text-white'
                      : 'bg-emerald-600 text-white'
                    : isReturned || isPartSwapApproval
                    ? 'bg-rose-600 text-white'
                    : isOpenReq || isReopen
                    ? 'bg-amber-600 text-white'
                    : info.isInitialPartOrder
                    ? 'bg-amber-500 text-white'
                    : 'bg-indigo-600 text-white';
                  const eventStamp =
                    info.finishedAt ||
                    info.sentAt ||
                    ord.solicitacaoReaberturaEm ||
                    ord.ultimoEnvioTecnicoEm ||
                    '';
                  const eventActor =
                    info.finishedBy ||
                    info.sentBy ||
                    ord.solicitacaoReaberturaPor ||
                    ord.ultimoEnvioTecnicoPor ||
                    ord.tecnicoResponsavel ||
                    'Técnico';
                  const eventDetail =
                    (isReopen ? ord.solicitacaoReaberturaMotivo : '') ||
                    (isReturned ? ord.devolvidoAoAdmMotivo : '') ||
                    (isOpenReq ? ord.solicitacaoAberturaMotivo : '') ||
                    (ord.resumoPecas ? `Peças: ${ord.resumoPecas}` : '') ||
                    info.sentSummary ||
                    ord.parecerTecnico ||
                    '';

                  return (
                    <div
                      key={ord.id}
                      className="p-2 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-indigo-200/80 dark:border-indigo-800/80 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wide ${badgeCls}`}>
                            {badgeLabel}
                          </span>
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            RG {ord.rg || '—'} · {ord.osOrcamento ? `OS ${ord.osOrcamento}` : 'Sem OS'}
                          </span>
                          {ord.modelo && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                              {ord.modelo}
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-indigo-800 dark:text-indigo-300 tabular-nums">
                            · {eventActor}
                            {eventStamp ? ` · ${eventStamp}` : ''}
                          </span>
                          {info.openedAt && (
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                              (Abriu: {info.openedAt})
                            </span>
                          )}
                        </div>
                        {eventDetail && (
                          <div className="text-[11px] text-slate-700 dark:text-slate-300 truncate">
                            {eventDetail}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {isPartSwapApproval && canManageTechRequests && (
                          <>
                            <button
                              type="button"
                              disabled={workflowActionBusyId === ord.id}
                              onClick={() => void handleApprovePartSwap(ord)}
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] disabled:opacity-50"
                            >
                              {workflowActionBusyId === ord.id ? 'Aprovando...' : 'Aprovar 2ª Troca'}
                            </button>
                            <button
                              type="button"
                              disabled={workflowActionBusyId === ord.id}
                              onClick={() => void handleRefusePartSwap(ord)}
                              className="px-2 py-1 rounded border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-300 font-semibold text-[11px] hover:bg-rose-50 disabled:opacity-50"
                            >
                              Recusar
                            </button>
                          </>
                        )}
                        {isReturned && canManageTechRequests && (
                          <button
                            type="button"
                            disabled={workflowActionBusyId === ord.id}
                            onClick={() => void handleResolveReturnToAdm(ord)}
                            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[11px] disabled:opacity-50"
                          >
                            Responder e Liberar
                          </button>
                        )}
                        {isOpenReq && canManageTechRequests && (
                          <>
                            <button
                              type="button"
                              disabled={workflowActionBusyId === ord.id}
                              onClick={() => void handleRespondOpenRequest(ord, true)}
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] disabled:opacity-50"
                            >
                              {workflowActionBusyId === ord.id ? 'Liberando...' : 'Liberar OS'}
                            </button>
                            <button
                              type="button"
                              disabled={workflowActionBusyId === ord.id}
                              onClick={() => void handleRespondOpenRequest(ord, false)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-[11px] disabled:opacity-50"
                            >
                              Recusar
                            </button>
                          </>
                        )}
                        {isReopen && canReturnOsToTech && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setReturnTechTarget(ord);
                                setReturnTechReason(ord.solicitacaoReaberturaMotivo || '');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Devolver ao Técnico</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDismissReopenRequest(ord)}
                              className="px-2 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
                            >
                              Dispensar
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOrder(ord);
                            setIsOrderModalOpen(true);
                          }}
                          className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-[11px]"
                        >
                          Abrir OS
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Indicadores & Cartões de Atenção (recolhidos por padrão — 1 clique em "Indicadores") */}
        {showKpiStrip && (
          <div className="space-y-2.5 pt-1">
            {(evaluatedWithoutOsCount > 0 ||
              pendingPartRequestsCount > 0 ||
              unreadOfficeNotesCount > 0) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 rounded-lg border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/20 text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-200 shrink-0">
                  Pendências do escritório:
                </span>
                {evaluatedWithoutOsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab('to_check');
                      setKpiQuickFilter(null);
                      setOnlyWithoutOs(true);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 dark:text-blue-300 hover:underline tabular-nums"
                  >
                    <span>{evaluatedWithoutOsCount} avaliada(s) sem nº OS</span>
                  </button>
                )}
                {pendingPartRequestsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSubTab('catalog')}
                    className="inline-flex items-center gap-1 font-semibold text-orange-700 dark:text-orange-300 hover:underline tabular-nums"
                  >
                    <PackageCheck className="w-3.5 h-3.5" />
                    <span>{pendingPartRequestsCount} pedido(s) de peça</span>
                  </button>
                )}
                {unreadOfficeNotesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (unreadOfficeNotesOrders.length === 1) {
                        setEditingOrder(unreadOfficeNotesOrders[0]);
                        setIsOrderModalOpen(true);
                      } else {
                        setSubTab('to_check');
                        setOnlyWithoutOs(false);
                        setKpiQuickFilter((prev) => (prev === 'unread_notes' ? null : 'unread_notes'));
                      }
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300 hover:underline tabular-nums"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>
                      {unreadOfficeNotesCount} recado(s) do técnico ({unreadOfficeNotesOrders.length} OS)
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Em Higienização</div>
                <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-cyan-700 dark:text-cyan-400">
                  {productivityMetrics.higienizacao}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Em Teste</div>
                <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-400">
                  {productivityMetrics.teste}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Em Embalagem</div>
                <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  {productivityMetrics.embalagem}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Parados / Bloq.</div>
                <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {productivityMetrics.parados}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 col-span-2 sm:col-span-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Finalizados</div>
                <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {productivityMetrics.concluidos}
                </div>
              </div>
            </div>

            {productivityMetrics.byTech.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Por técnico (ativos):</span>
                {productivityMetrics.byTech.slice(0, 6).map((t) => (
                  <span key={t.name} className="tabular-nums">
                    <strong>{t.name}</strong>: {t.total}
                    {(t.higienizacao > 0 || t.teste > 0 || t.embalagem > 0) && (
                      <span className="text-slate-400 dark:text-slate-500 ml-1">
                        ({[
                          t.higienizacao > 0 ? `${t.higienizacao} hig.` : '',
                          t.teste > 0 ? `${t.teste} teste` : '',
                          t.embalagem > 0 ? `${t.embalagem} emb.` : '',
                        ]
                          .filter(Boolean)
                          .join(', ')})
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSubTab('not_evaluated');
                  setOnlyWithoutOs(false);
                  setKpiQuickFilter((prev) => (prev === 'overdue' ? null : 'overdue'));
                }}
                className={`text-left p-3 rounded-xl border transition-colors ${
                  kpiQuickFilter === 'overdue'
                    ? 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 ring-1 ring-rose-400'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-rose-300 dark:hover:border-rose-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Atrasadas</span>
                </div>
                <div className="mt-0.5 text-xl font-display font-bold tabular-nums text-rose-700 dark:text-rose-400">
                  {overdueOpenCount}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Prazo vencido ou {slaLimitDays}d+ em aberto
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubTab('not_evaluated');
                  setOnlyWithoutOs(false);
                  setKpiQuickFilter((prev) => (prev === 'no_tech' ? null : 'no_tech'));
                }}
                className={`text-left p-3 rounded-xl border transition-colors ${
                  kpiQuickFilter === 'no_tech'
                    ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 ring-1 ring-amber-400'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-amber-300 dark:hover:border-amber-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Sem técnico</span>
                </div>
                <div className="mt-0.5 text-xl font-display font-bold tabular-nums text-amber-700 dark:text-amber-400">
                  {noTechOpenCount}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {openWithoutOsCount} sem nº de OS · Clique p/ filtrar
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubTab('awaiting_parts');
                  setOnlyWithoutOs(false);
                  setKpiQuickFilter(null);
                }}
                className={`text-left p-3 rounded-xl border transition-colors ${
                  kpiQuickFilter === 'awaiting_parts' || subTab === 'awaiting_parts'
                    ? 'border-orange-500 bg-orange-50/80 dark:bg-orange-950/40 ring-1 ring-orange-400'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-orange-300 dark:hover:border-orange-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] font-semibold text-orange-700 dark:text-orange-400">
                  <Package className="w-3.5 h-3.5" />
                  <span>Esperando peça</span>
                </div>
                <div className="mt-0.5 text-xl font-display font-bold tabular-nums text-orange-700 dark:text-orange-400">
                  {awaitingPartsCount}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Paradas por peça · {awaitingReturnCount} ag. retorno
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubTab('to_check');
                  setOnlyWithoutOs(false);
                  setKpiQuickFilter((prev) => (prev === 'awaiting_conference' ? null : 'awaiting_conference'));
                }}
                className={`text-left p-3 rounded-xl border transition-colors ${
                  kpiQuickFilter === 'awaiting_conference' || subTab === 'to_check'
                    ? 'border-purple-600 bg-purple-50 dark:bg-purple-950/50 ring-1 ring-purple-400'
                    : awaitingConferenceCount > 0
                    ? 'border-purple-400 dark:border-purple-700 bg-purple-50/70 dark:bg-purple-950/30 hover:border-purple-500'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-purple-300 dark:hover:border-purple-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-purple-700 dark:text-purple-300">
                  <span className="inline-flex items-center gap-1">
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Aguardando conferência</span>
                  </span>
                  {awaitingConferenceCount > 0 && (
                    <span className="w-2 h-2 rounded-full bg-purple-600" />
                  )}
                </div>
                <div className="mt-0.5 text-xl font-display font-bold tabular-nums text-purple-700 dark:text-purple-300">
                  {awaitingConferenceCount}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                  {officeConferenceCount > 0 ? (
                    <>
                      <span className="font-semibold text-purple-700 dark:text-purple-300">
                        {techConferenceCount} Técnico
                      </span>
                      <span>·</span>
                      <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                        {officeConferenceCount} PC
                      </span>
                    </>
                  ) : (
                    <span>Finalizadas pelo técnico p/ conferir</span>
                  )}
                </div>
              </button>
            </div>
          </div>
        )}

        {/* Resumo Semanal recolhível (últimos 7 dias) */}
        {showWeeklySummary && (
          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/40 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-blue-600" />
                Resumo Semanal da Oficina (últimos 7 dias)
              </span>
              <span className="text-[11px] text-slate-500">Fuso America/Sao_Paulo</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Entradas (7d)</div>
                <div className="text-lg font-bold tabular-nums text-blue-700 dark:text-blue-400">
                  {weeklySummary.entradas}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Saídas / Concluídas (7d)</div>
                <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {weeklySummary.saidas}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Tempo médio</div>
                <div className="text-lg font-bold tabular-nums text-slate-800 dark:text-slate-100">
                  {weeklySummary.tempoMedioDias !== null ? `${weeklySummary.tempoMedioDias}d` : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Paradas atuais ({weeklySummary.totalParadas})</div>
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
                  <span>Peça: {weeklySummary.motivosParada.PECA}</span>
                  <span>Téc: {weeklySummary.motivosParada.TECNICO}</span>
                  <span>MTF: {weeklySummary.motivosParada.METALFRIO}</span>
                  <span>Outro: {weeklySummary.motivosParada.OUTRO}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {(kpiQuickFilter || filterByPcAgendaDate) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>Filtro rápido ativo:</span>
              {filterByPcAgendaDate && (
                <strong>
                  Agenda do dia {formatIsoDateBr(pcAgendaDate)} ({pcAgendaStats.openTotal} em aberto
                  {pcAgendaStats.completedCount > 0
                    ? ` · ${pcAgendaStats.completedCount} finalizada(s)`
                    : ''}
                  )
                </strong>
              )}
              {filterByPcAgendaDate && kpiQuickFilter && <span>·</span>}
              {kpiQuickFilter && (
                <strong>
                  {kpiQuickFilter === 'awaiting_return'
                    ? 'Aguardando Retorno / Peças'
                    : kpiQuickFilter === 'no_tech'
                    ? 'OS sem Técnico atribuído'
                    : kpiQuickFilter === 'awaiting_parts'
                    ? 'OS esperando Peça'
                    : kpiQuickFilter === 'awaiting_conference'
                    ? 'OS Aguardando Conferência'
                    : kpiQuickFilter === 'unread_notes'
                    ? 'OS com recados não lidos do técnico'
                    : kpiQuickFilter === 'reopen_requests'
                    ? 'OS com solicitação de reabertura do técnico'
                    : `Atrasadas (prazo vencido ou ${slaLimitDays}+ dias)`}
                </strong>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                setKpiQuickFilter(null);
                setFilterByPcAgendaDate(false);
              }}
              className="inline-flex items-center gap-1 font-semibold underline hover:no-underline"
            >
              <X className="w-3.5 h-3.5" />
              Limpar filtro
            </button>
          </div>
        )}
      </div>
      )}

      {syncErrorMsg && !isTechnicianRole && (
        <div className="no-print p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">Falha ao carregar dados da Oficina do servidor: {syncErrorMsg}</span>
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void syncFromServer(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold disabled:opacity-50"
          >
            {isSyncing ? 'Reconectando...' : 'Tentar novamente'}
          </button>
        </div>
      )}

      {toastMsg && (() => {
        const isToastError = /falha|erro|não |sem permissão|inválid|obrigatório|bloquead|atenção|inesperad|sem conexão|tente novamente|indisponível|method not allowed/i.test(toastMsg);
        return (
          <div
            className={`no-print fixed top-4 right-4 z-[220] max-w-md px-4 py-3 rounded-xl shadow-2xl border text-xs font-semibold flex items-center justify-between gap-3 ${
              isToastError
                ? 'bg-rose-50 dark:bg-rose-950/95 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-100'
                : 'bg-emerald-50 dark:bg-emerald-950/95 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
            }`}
          >
            <span>{toastMsg}</span>
            <button
              type="button"
              onClick={() => setToastMsg('')}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })()}

      {!isTechnicianRole && stockConcludePrompt && (
        <div className="no-print p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <strong>Equipamento RG {stockConcludePrompt.rg}</strong>
            {stockConcludeQueue.length > 1 && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-900/70 font-bold text-[10px]">
                1 de {stockConcludeQueue.length}
              </span>
            )}{' '}
            está como <em>Em manutenção</em> no Estoque. Deseja atualizar a condição dele agora?
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleUpdateStockAfterConclude('Liberado')}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              Marcar &quot;Liberado&quot; no Estoque
            </button>
            <button
              type="button"
              onClick={() => handleUpdateStockAfterConclude('Sucata')}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
            >
              Marcar &quot;Sucata&quot; no Estoque
            </button>
            <button
              type="button"
              onClick={dismissCurrentStockConcludePrompt}
              className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-medium"
            >
              Manter como está
            </button>
          </div>
        </div>
      )}

      {!isTechnicianRole && focusedRg && (
        <div className="no-print p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Filtro direto do Estoque ativo para o equipamento <strong className="font-mono">RG {focusedRg}</strong>.
          </span>
          <button
            type="button"
            onClick={() => onClearFocusedRg?.()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-blue-300 dark:border-blue-700 font-semibold hover:bg-blue-100 dark:hover:bg-slate-700"
          >
            <X className="w-3.5 h-3.5" />
            Limpar filtro de RG
          </button>
        </div>
      )}

      {/* Painel Enxuto Mobile do Técnico OU Sub-abas normais da Oficina */}
      {effectiveMobileTechMode ? (
        <div className={isTechnicianRole ? 'space-y-4' : 'fixed inset-0 z-[80] overflow-y-auto bg-slate-100 dark:bg-slate-950'}>
          <MobileTechnicianView
            orders={hydratedOrders}
            config={config}
            user={user}
            catalogs={catalogs}
            stockMaintenanceEquipments={stockMaintWithoutOs}
            serverAttachmentList={serverAttachmentList}
            stockAttachmentList={stockAttachmentList}
            onSaveOrder={handleSaveOrder}
            onRefresh={() => void syncFromServer(true)}
            syncTrigger={syncTrigger}
            onExitToFullView={isTechnicianRole ? undefined : () => setIsMobileTechMode(false)}
            browserNotifActive={browserNotifActive}
            browserNotifPrefs={browserNotifPrefs}
            onOpenBrowserNotifications={onOpenBrowserNotifications}
          />
        </div>
      ) : (
        <>
          {/* Conteúdo principal: Modo Kanban unificado OU Tabela limpa da aba ativa */}
          {viewLayout === 'kanban' && isOficinaQueueTableSubTab(subTab) && (
              <OficinaKanbanBoard
                orders={
                  activeCustomTab
                    ? (kpiQuickFilter || filterByPcAgendaDate ? openTableOrders : hydratedOrders).filter(
                        (o) => getOrderActiveCustomTab(o, customOficinaTabs)?.id === activeCustomTab.id
                      )
                    : subTab === 'tech_bench'
                    ? (kpiQuickFilter || filterByPcAgendaDate ? openTableOrders : hydratedOrders).filter((o) =>
                        isOrderInTechBenchTab(o, customOficinaTabs)
                      )
                    : kpiQuickFilter || filterByPcAgendaDate
                    ? openTableOrders
                    : hydratedOrders
                }
                config={config}
                slaLimitDays={slaLimitDays}
                canEdit={canEditOs}
                canCreate={canCreateOs}
                canConclude={canConcludeOs}
                canDelete={canDeleteOs}
                canReturnToTech={canReturnOsToTech}
                customTabs={customOficinaTabs}
                activeCustomTab={activeCustomTab}
                onClearActiveCustomTab={() => setSubTab('to_check')}
                onSelectCustomTab={(tabId) =>
                  setSubTab(tabId ? (`custom:${tabId}` as OficinaSubTab) : 'to_check')
                }
                moveTabTargets={kanbanMoveTabTargets}
                onMoveOrdersToTab={handleMoveOrdersToTab}
                onOrderDragStart={(ids) => setDraggingOrderIds(ids)}
                onOrderDragEnd={() => {
                  setDraggingOrderIds([]);
                  setDragOverTabId(null);
                }}
                technicianOptions={Array.from(
                  new Set([
                    ...(config.technicians || []),
                    ...technicianUsers.map((u) => u.full_name).filter(Boolean),
                  ])
                )}
                releasingOrderId={releasingOrderId}
                onOpenOrder={(order) => {
                  setEditingOrder(order);
                  setIsOrderModalOpen(true);
                }}
                onOpenNewOrderModal={() => {
                  setEditingOrder(null);
                  setIsOrderModalOpen(true);
                }}
                onQuickCreateOrder={(newOrder) => {
                  const created = handleSaveOrder(newOrder);
                  if (created) {
                    setToastMsg(
                      `OS ${newOrder.osOrcamento || newOrder.rg} criada diretamente no Kanban!`
                    );
                  }
                }}
                onOpenQuickConference={(order) => {
                  setQuickConferenceSource('conference');
                  setQuickConferenceOrderId(order.id);
                  setQuickConferenceOpen(true);
                }}
                onOpenQuickView={handleOpenQuickViewForSelected}
                onMarkConferido={handleMarkAsConferido}
                onBulkMarkConferido={handleBulkMarkAsConferido}
                onUnmarkConferido={handleUnmarkConferido}
                onSendToOfficeConference={handleSendToOfficeConference}
                onConclude={handleConcludeOrder}
                onBulkConclude={handleBulkConclude}
                onBulkUpdate={handleBulkUpdate}
                onDeleteOrder={handleDeleteOrder}
                onBulkDelete={handleBulkDelete}
                onPrintOrders={(selected) => openPrintSelected(selected, 'table')}
                onOpenRgHistory={(rg, currentOrderId) =>
                  setRgHistoryState({ isOpen: true, rg, currentOrderId })
                }
                onBlockOrders={handleOpenBlockModal}
                onUnblockOrders={handleUnblockOrders}
                onReturnToTech={(order) => {
                  setReturnTechTarget(order);
                  setReturnTechReason(order.solicitacaoReaberturaMotivo || '');
                }}
                onDismissReopenRequest={handleDismissReopenRequest}
                onReleasePart={(order) => void handleReleaseOrderPart(order)}
                onInlineUpdate={handlePatchOrder}
                onAuthorizeOrder={(order, auth) => void handleAuthorizeOrder(order, auth)}
                onRespondOpenRequest={(order, approve) => void handleRespondOpenRequest(order, approve)}
                onApprovePartSwap={(order) => void handleApprovePartSwap(order)}
                onRefusePartSwap={(order) => void handleRefusePartSwap(order)}
                onResolveReturnToAdm={(order) => void handleResolveReturnToAdm(order)}
                canManageTechRequests={canManageTechRequests}
                onOpenPriorityDispatch={handleOpenPriorityDispatch}
              />
            )}

          {(subTab === 'stock_maint' ||
            (viewLayout === 'table' && isOficinaQueueTableSubTab(subTab))) && (
            <TableView
              orders={kpiQuickFilter || filterByPcAgendaDate ? openTableOrders : hydratedOrders}
              config={config}
              tableMode={
                subTab === 'stock_maint' || isOficinaQueueTableSubTab(subTab)
                  ? subTab
                  : 'to_check'
              }
              kpiScopeAllOpen={Boolean(kpiQuickFilter) || filterByPcAgendaDate}
              filterResetKey={tableFilterResetKey}
              showReopenRequests={kpiQuickFilter === 'reopen_requests'}
              focusedRg={focusedRg}
              stockMaintenanceEquipments={subTab === 'stock_maint' ? stockMaintWithoutOs : []}
              onOpenOrCreateForStockEq={
                subTab === 'stock_maint' ? handleOpenOrCreateOrderForStockEq : undefined
              }
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onlyWithoutOs={subTab === 'to_check' || subTab === 'not_evaluated' ? onlyWithoutOs : false}
              onChangeOnlyWithoutOs={
                subTab === 'to_check' || subTab === 'not_evaluated' ? setOnlyWithoutOs : undefined
              }
              onEdit={(order) => {
                if (order.id.startsWith('stock-virtual-')) {
                  const stockEq = stockMaintenance.find(
                    (e) => normalizeRgKey(e.rg) === normalizeRgKey(order.rg)
                  );
                  if (stockEq) {
                    handleOpenOrCreateOrderForStockEq(stockEq);
                    return;
                  }
                }
                setEditingOrder(order);
                setIsOrderModalOpen(true);
              }}
              onDelete={handleDeleteOrder}
              onViewSummary={(order) => {
                setSummaryOrder(order);
                setIsSummaryOpen(true);
              }}
              onConclude={handleConcludeOrder}
              onReturnToTech={(order) => {
                setReturnTechTarget(order);
                setReturnTechReason(order.solicitacaoReaberturaMotivo || '');
              }}
              onDismissReopenRequest={handleDismissReopenRequest}
              onMarkConferido={subTab !== 'checked' ? handleMarkAsConferido : undefined}
              onBulkMarkConferido={subTab !== 'checked' ? handleBulkMarkAsConferido : undefined}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
              onMoveOrdersToTab={handleMoveOrdersToTab}
              onOrderDragStart={(ids) => setDraggingOrderIds(ids)}
              onOrderDragEnd={() => {
                setDraggingOrderIds([]);
                setDragOverTabId(null);
              }}
              onBlockOrders={handleOpenBlockModal}
              onUnblockOrders={handleUnblockOrders}
              onToggleConcludeManual={handleToggleConcludeManual}
              onToggleMetalfrioFlag={handleToggleMetalfrioFlag}
              onToggleColdFlag={handleToggleColdFlag}
              onOpenChecklistPdf={(order) => setChecklistPdfOrder(order)}
              onInlineUpdate={handleInlineUpdate}
              onBulkUpdate={handleBulkUpdate}
              onOpenPriorityDispatch={handleOpenPriorityDispatch}
              onBulkConclude={handleBulkConclude}
              onBulkDelete={handleBulkDelete}
              onPrintSelected={(selected, mode) => openPrintSelected(selected, mode || 'table')}
              onOpenQuickView={handleOpenQuickViewForSelected}
              tableZoom={tableZoom}
              onChangeZoom={(z) => {
                setTableZoom(z);
                setConfig((prev) => ({ ...prev, tableZoom: z }));
              }}
              onOpenRgHistory={(rg, currentOrderId) =>
                setRgHistoryState({ isOpen: true, rg, currentOrderId })
              }
              onOpenPartsTab={() => setSubTab('catalog')}
              onOpenQrLabel={(order) => setQrLabelOrders([order])}
              onOpenBatchQrLabels={(selected) => setQrLabelOrders(selected.slice(0, 10))}
              onApprovePartSwap={(order) => void handleApprovePartSwap(order)}
              onRefusePartSwap={(order) => void handleRefusePartSwap(order)}
              onRespondOpenRequest={(order, approve) => void handleRespondOpenRequest(order, approve)}
              onResolveReturnToAdm={(order) => void handleResolveReturnToAdm(order)}
            />
          )}

      {subTab === 'completed' && (
        <CompletedTableView
          orders={hydratedOrders}
          config={config}
          focusedRg={focusedRg}
          canEdit={canEditOs}
          canReopen={canReopenOs}
          canReturnToTech={canReturnOsToTech}
          canDelete={canDeleteOs}
          onEdit={(order) => {
            setEditingOrder(order);
            setIsOrderModalOpen(true);
          }}
          onDelete={handleDeleteOrder}
          onViewSummary={(order) => {
            setSummaryOrder(order);
            setIsSummaryOpen(true);
          }}
          onReopen={handleReopenOrder}
          onReturnToTech={(order) => {
            setReturnTechTarget(order);
            setReturnTechReason(order.solicitacaoReaberturaMotivo || '');
          }}
          onDismissReopenRequest={handleDismissReopenRequest}
          onToggleMetalfrioFlag={handleToggleMetalfrioFlag}
          onToggleColdFlag={handleToggleColdFlag}
          onInlineUpdate={handleInlineUpdate}
          onBulkUpdate={handleBulkUpdate}
          onBulkReopen={handleBulkReopen}
          onBulkDelete={handleBulkDelete}
          onMoveOrdersToTab={handleMoveOrdersToTab}
          onOrderDragStart={(ids) => setDraggingOrderIds(ids)}
          onOrderDragEnd={() => {
            setDraggingOrderIds([]);
            setDragOverTabId(null);
          }}
          onPrintSelected={(selected, mode) => openPrintSelected(selected, mode || 'table')}
          onOpenQuickView={handleOpenQuickViewForSelected}
          tableZoom={tableZoom}
          onChangeZoom={(z) => {
            setTableZoom(z);
            setConfig((prev) => ({ ...prev, tableZoom: z }));
          }}
          onOpenRgHistory={(rg, currentOrderId) =>
            setRgHistoryState({ isOpen: true, rg, currentOrderId })
          }
          onOpenQrLabel={(order) => setQrLabelOrders([order])}
          onOpenBatchQrLabels={(selected) => setQrLabelOrders(selected.slice(0, 10))}
        />
      )}

      {subTab === 'labels' && (
        <LabelsPrintView
          orders={completedOrders}
          config={config}
          canEdit={canEditOs}
          onToggleLabelPrinted={handleToggleLabelPrinted}
          onBulkSetLabelPrinted={handleBulkSetLabelPrinted}
          onOpenQrLabels={(selected) => setQrLabelOrders(selected.slice(0, 10))}
          onOpenQuickView={(selected) => handleOpenQuickViewForSelected(selected)}
          onViewOrder={(order) => {
            setSummaryOrder(order);
            setIsSummaryOpen(true);
          }}
          onEditOrder={(order) => {
            setEditingOrder(order);
            setIsOrderModalOpen(true);
          }}
        />
      )}

      {subTab === 'catalog' && (
        <PartsCatalogView
          parts={parts}
          config={config}
          orders={hydratedOrders}
          currentUserName={user.full_name}
          canManageParts={canManageParts}
          canCreateParts={canCreateParts}
          canEditParts={canEditParts}
          canDeleteParts={canDeleteParts}
          onAddPart={(partName) => {
            if (!canManageParts && !canCreateParts && !canEditParts) return;
            const clean = partName.trim();
            if (!clean) return;
            setWarehousePartNames((prev) =>
              prev.some((p) => p.toUpperCase() === clean.toUpperCase()) ? prev : [...prev, clean]
            );
            setParts((prev) =>
              prev.some((p) => p.toUpperCase() === clean.toUpperCase()) ? prev : [...prev, clean]
            );
          }}
          onRemovePart={(partName) => {
            if (!canManageParts) return;
            setParts((prev) => prev.filter((p) => p !== partName));
          }}
          onUpdatePartStock={(partName, info) => {
            if (!canManageParts) return;
            setConfig((prev) => ({
              ...prev,
              partsStock: {
                ...(prev.partsStock || {}),
                [partName]: info,
              },
            }));
          }}
          onOrderReleased={(releasedOrder) => {
            applySingleServerOrder(releasedOrder);
            void fetchPendingPartRequestsCount().then(setPendingPartRequestsCount);
            setToastMsg(
              `Peça atendida e OS RG ${releasedOrder.rg} destravada automaticamente para o técnico!`
            );
          }}
        />
      )}

      {subTab === 'dashboard' && <DashboardView orders={hydratedOrders} config={config} />}
        </>
      )}

      {/* Modais da Oficina */}
      <OrderModal
        isOpen={isOrderModalOpen}
        onClose={() => setIsOrderModalOpen(false)}
        onSave={handleSaveOrder}
        onRequestMerge={(sourceOrder, candidates, reason) =>
          setPendingOrderMerge({ sourceOrder, candidates, reason })
        }
        onOpenExistingOrder={(existing) => {
          setEditingOrder(existing);
          setIsOrderModalOpen(true);
        }}
        initialOrder={resolvedEditingOrder}
        existingOrders={hydratedOrders}
        partsList={unifiedPartsList}
        config={config}
        canEdit={editingOrder ? canEditOs : canCreateOs}
        canConclude={canConcludeOs}
        userRole={user.role}
        currentUserName={user.full_name}
        technicianUsers={technicianUsers}
        onOpenAttachment={(orderId, meta) => {
          const matched = hydratedOrders.find((o) => o.id === orderId) || resolvedEditingOrder;
          const altIds = (matched?.integratedSources || []).map((s) => s.id).filter(Boolean);
          setViewerState({ isOpen: true, orderId, alternateOrderIds: altIds, rg: matched?.rg || '', meta });
        }}
        onAttachmentChanged={(orderId, nextAnexos) => {
          setOrders((prev) =>
            prev.map((o) => (o.id === orderId ? { ...o, anexos: nextAnexos } : o))
          );
          void fetchServerAttachmentList().then((list) => {
            if (Array.isArray(list)) setServerAttachmentList(list);
          });
        }}
        onOpenFolderManager={() =>
          setFolderModalState({ isOpen: true, pickTargetSlot: null, onPickCallback: null })
        }
        onOpenFolderForSlot={(slot, onPicked) =>
          setFolderModalState({ isOpen: true, pickTargetSlot: slot, onPickCallback: onPicked })
        }
        onOpenRgHistory={(rg, currentOrderId) =>
          setRgHistoryState({ isOpen: true, rg, currentOrderId })
        }
        onOpenQrLabel={(order) => setQrLabelOrders([order])}
        onOpenChecklistPdf={(order) => setChecklistPdfOrder(order)}
        onOpenPartsTab={() => setSubTab('catalog')}
        onOrderUpdated={applySingleServerOrder}
        canReturnToTech={canReturnOsToTech}
      />

      <QuickConferenceDrawer
        isOpen={quickConferenceOpen}
        suppressEscape={viewerState.isOpen}
        mode={quickConferenceSource}
        orders={quickDrawerOrders}
        initialOrderId={quickConferenceOrderId}
        canEdit={canEditOs}
        canConclude={canConcludeOs}
        canReturnToTech={canReturnOsToTech}
        canManageTechRequests={canManageTechRequests}
        technicianOptions={Array.from(
          new Set([
            ...(config.technicians || []),
            ...technicianUsers.map((u) => u.full_name).filter(Boolean),
          ])
        )}
        onClose={() => setQuickConferenceOpen(false)}
        onConcludeOrder={(order) => {
          handleConcludeOrder(order);
          setToastMsg(`OS ${order.osOrcamento || order.rg} aprovada e concluída!`);
        }}
        onMarkConferido={canManageTechRequests ? handleMarkAsConferido : undefined}
        onReturnOrderToTech={handleQuickReturnOrder}
        onBlockOrder={canManageTechRequests ? (ord) => handleOpenBlockModal([ord]) : undefined}
        onDismissReopenRequest={handleDismissReopenRequest}
        onInlineUpdate={handlePatchOrder}
        onAuthorizeOrder={(order, auth) => void handleAuthorizeOrder(order, auth)}
        onApprovePartSwap={(order) => void handleApprovePartSwap(order)}
        onRefusePartSwap={(order) => void handleRefusePartSwap(order)}
        onRespondOpenRequest={(order, approve) => void handleRespondOpenRequest(order, approve)}
        onResolveReturnToAdm={(order) => void handleResolveReturnToAdm(order)}
        onOpenFullOrder={(order) => {
          setQuickConferenceOpen(false);
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
        onOpenAttachment={(orderId, meta) => {
          const matched = hydratedOrders.find((o) => o.id === orderId);
          const altIds = (matched?.integratedSources || []).map((s) => s.id).filter(Boolean);
          setViewerState({ isOpen: true, orderId, alternateOrderIds: altIds, rg: matched?.rg || '', meta });
        }}
        onOrderUpdated={applySingleServerOrder}
      />

      <ChecklistPdfModal
        isOpen={!!checklistPdfOrder}
        onClose={() => setChecklistPdfOrder(null)}
        order={checklistPdfOrder}
        config={config}
        stockMaintenanceEquipments={stockMaintenance}
        onAttachAndSaveOrder={handleAttachChecklistPdf}
      />

      <OSSummaryModal
        isOpen={isSummaryOpen}
        onClose={() => setIsSummaryOpen(false)}
        order={resolvedSummaryOrder}
        config={config}
        onOpenAttachment={(orderId, meta) => {
          const matched = hydratedOrders.find((o) => o.id === orderId) || resolvedSummaryOrder;
          const altIds = (matched?.integratedSources || []).map((s) => s.id).filter(Boolean);
          setViewerState({ isOpen: true, orderId, alternateOrderIds: altIds, rg: matched?.rg || '', meta });
        }}
        onOpenRgHistory={(rg, currentOrderId) =>
          setRgHistoryState({ isOpen: true, rg, currentOrderId })
        }
        onOpenQrLabel={(order) => setQrLabelOrders([order])}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
          setSettingsFocusSection(null);
        }}
        config={config}
        focusSection={settingsFocusSection}
        onSaveConfig={(nextCfg) => {
          const merged = mergeWithDefaultConfig(nextCfg);
          if (pushTimerRef.current !== null) {
            window.clearTimeout(pushTimerRef.current);
            pushTimerRef.current = null;
          }
          isApplyingRemoteRef.current = true;
          setConfig(merged);
          setToastMsg('Configurações e abas da Oficina salvas!');
          void pushServerSyncState({
            orders,
            parts,
            config: merged,
          }).then((pushed) => {
            if (pushed?.ok) {
              lastServerUpdatedAtRef.current = pushed.updatedAt;
              try {
                localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
              } catch {
                // ignore
              }
            }
          });
        }}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImport={handleImportOrders}
        existingOrders={orders}
        config={config}
        partsList={unifiedPartsList}
      />

      {pendingOrderMerge && (
        <OrderMergeReviewModal
          key={`${pendingOrderMerge.sourceOrder.id}-${pendingOrderMerge.candidates[0]?.id || ''}`}
          sourceOrder={pendingOrderMerge.sourceOrder}
          candidates={pendingOrderMerge.candidates.map(
            (candidate) => orders.find((order) => order.id === candidate.id) || candidate
          )}
          reason={pendingOrderMerge.reason}
          busy={isMergingOrders}
          onCancel={() => {
            if (!isMergingOrders) setPendingOrderMerge(null);
          }}
          onOpenExisting={(existing) => {
            setPendingOrderMerge(null);
            setEditingOrder(existing);
            setIsOrderModalOpen(true);
          }}
          onIntegrate={(targetId, fieldChoices) => {
            void handleConfirmOrderMerge(targetId, fieldChoices);
          }}
        />
      )}

      <DuplicatesCleanupModal
        isOpen={isDuplicatesModalOpen}
        orders={hydratedOrders}
        canMerge={canEditOs}
        onClose={() => setIsDuplicatesModalOpen(false)}
        onOpenOrder={(order) => {
          setIsDuplicatesModalOpen(false);
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
        onRequestMergePair={(primary, secondary) => {
          setIsDuplicatesModalOpen(false);
          setPendingOrderMerge({
            sourceOrder: secondary,
            candidates: [primary],
            reason: 'open_rg',
          });
        }}
      />

      {orderConflict && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-amber-300 bg-white p-5 shadow-2xl dark:border-amber-700 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Alteração simultânea detectada
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {orderConflict.conflict.error}
                </p>
                <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300 space-y-1">
                  <div>
                    <strong>OS / RG:</strong> {orderConflict.draftOrder.osOrcamento || '-'} · RG {orderConflict.draftOrder.rg || '-'}
                  </div>
                  <div>
                    <strong>Editado no servidor por:</strong> {orderConflict.conflict.updatedBy || 'Outro usuário'} (versão {orderConflict.conflict.serverVersion})
                  </div>
                  <div>
                    <strong>Situação no servidor:</strong> {orderConflict.conflict.serverOrder?.situacaoAtual || '-'} ·{' '}
                    <strong>Sua edição:</strong> {orderConflict.draftOrder.situacaoAtual || '-'}
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const draft = orderConflict.draftOrder;
                  setOrderConflict(null);
                  setEditingOrder({ ...draft, version: orderConflict.conflict.serverVersion });
                  setIsOrderModalOpen(true);
                }}
                className="min-h-[42px] rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Voltar e revisar o que digitei
              </button>
              <button
                type="button"
                onClick={() => {
                  const srv = orderConflict.conflict.serverOrder;
                  setOrderConflict(null);
                  if (srv) {
                    isApplyingRemoteRef.current = true;
                    setOrders((prev) => prev.map((o) => (o.id === srv.id ? srv : o)));
                    setToastMsg('Versão mais recente do servidor carregada.');
                  }
                }}
                className="min-h-[42px] rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200"
              >
                Usar versão do servidor
              </button>
              <button
                type="button"
                onClick={() => {
                  const draft = orderConflict.draftOrder;
                  setOrderConflict(null);
                  void saveSingleOficinaOrder(draft, {
                    isNew: false,
                    forceOverwrite: true,
                  }).then((res) => {
                    if ('ok' in res && res.ok) {
                      lastServerUpdatedAtRef.current = res.updatedAt;
                      isApplyingRemoteRef.current = true;
                      setOrders((prev) =>
                        prev.map((o) => (o.id === res.order.id ? { ...draft, version: res.version } : o))
                      );
                      setToastMsg(`Suas alterações foram salvas com sucesso (v${res.version}).`);
                    }
                  });
                }}
                className="min-h-[42px] rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700"
              >
                Manter o que digitei e salvar
              </button>
            </div>
          </div>
        </div>
      )}

      <BackupModal
        isOpen={isBackupOpen}
        onClose={() => setIsBackupOpen(false)}
        canManageBackups={isAdmin || user.permissions.includes('manage_backups')}
        orders={orders}
        parts={parts}
        config={config}
        lastSavedAt={lastSavedAt}
        onRestoreBackup={(data) => {
          setOrders(data.orders.map((o, idx) => normalizeOrderRecord(o, idx)));
          setParts(data.parts.length > 0 ? data.parts : parts);
          setConfig(mergeWithDefaultConfig(data.config));
          setToastMsg(`Backup da Oficina restaurado (${data.orders.length} OS).`);
        }}
        onBackupExported={(iso) => setConfig((prev) => ({ ...prev, lastManualBackupAt: iso }))}
      />

      <AttachmentViewerModal
        isOpen={viewerState.isOpen}
        onClose={() => setViewerState({ isOpen: false, orderId: '', alternateOrderIds: [], rg: '', meta: null })}
        orderId={viewerState.orderId}
        alternateOrderIds={viewerState.alternateOrderIds}
        rg={viewerState.rg}
        slot={viewerState.meta?.slot || null}
        fileName={viewerState.meta?.fileName || ''}
        mimeType={viewerState.meta?.mimeType || ''}
        uploadedAt={viewerState.meta?.uploadedAt}
        gallery={(() => {
          const ord = hydratedOrders.find((o) => o.id === viewerState.orderId);
          if (!ord || !Array.isArray(ord.anexos)) return [];
          return ord.anexos.map((a) => ({
            slot: a.slot,
            fileName: a.fileName,
            mimeType: a.mimeType,
            uploadedAt: a.uploadedAt,
            label: ATTACHMENT_SLOTS.find((s) => s.key === a.slot)?.label || a.fileName,
          }));
        })()}
        onSelectGalleryItem={(item) => {
          setViewerState((prev) => {
            const ord = hydratedOrders.find((o) => o.id === prev.orderId);
            const matchedMeta = ord?.anexos?.find((a) => a.slot === item.slot);
            return {
              ...prev,
              meta: matchedMeta || {
                slot: item.slot,
                fileName: item.fileName,
                originalName: item.fileName,
                mimeType: item.mimeType,
                size: 0,
                uploadedAt: item.uploadedAt || '',
              },
            };
          });
        }}
      />

      <PrintOrdersModal
        isOpen={!!printOrders}
        onClose={() => setPrintOrders(null)}
        orders={printOrders || []}
        initialMode={printInitialMode}
        config={config}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
        customLogo={company?.logoDataUrl || config.customLogo}
      />

      <SystemManualModal
        isOpen={isManualOpen}
        onClose={() => setIsManualOpen(false)}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
      />

      <AttachmentsFolderModal
        isOpen={folderModalState.isOpen}
        onClose={() =>
          setFolderModalState({ isOpen: false, pickTargetSlot: null, onPickCallback: null })
        }
        orders={hydratedOrders}
        onOpenAttachment={(orderId, meta) => {
          const matched = hydratedOrders.find((o) => o.id === orderId);
          const altIds = (matched?.integratedSources || []).map((s) => s.id).filter(Boolean);
          setViewerState({ isOpen: true, orderId, alternateOrderIds: altIds, rg: matched?.rg || '', meta });
        }}
        onEditOrder={(order) => {
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
        pickTargetSlot={folderModalState.pickTargetSlot}
        onPickFileForSlot={
          folderModalState.onPickCallback
            ? (_slot, file) => {
                folderModalState.onPickCallback?.(file);
              }
            : undefined
        }
      />

      <EquipmentHistoryModal
        isOpen={rgHistoryState.isOpen}
        onClose={() => setRgHistoryState({ isOpen: false, rg: '', currentOrderId: undefined })}
        rg={rgHistoryState.rg}
        orders={hydratedOrders}
        warrantyAlertDays={config.warrantyAlertDays ?? 90}
        currentOrderId={rgHistoryState.currentOrderId}
        onSelectOrder={(order) => {
          setRgHistoryState({ isOpen: false, rg: '', currentOrderId: undefined });
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
      />

      <QrLabelModal
        isOpen={qrLabelOrders.length > 0}
        onClose={() => setQrLabelOrders([])}
        orders={qrLabelOrders}
        config={config}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
        customLogo={company?.logoDataUrl || config.customLogo}
        onMarkAsPrinted={canEditOs ? (ids) => handleBulkSetLabelPrinted(ids, true) : undefined}
      />

      <MetalfrioBatchModal
        isOpen={isMetalfrioBatchOpen}
        onClose={() => setIsMetalfrioBatchOpen(false)}
        orders={hydratedOrders}
        onConfirmMarkSent={handleBatchMarkMetalfrio}
      />

      <ColdReconcileModal
        isOpen={isColdReconcileOpen}
        onClose={() => setIsColdReconcileOpen(false)}
        orders={hydratedOrders}
        onApplyReconciliation={handleApplyColdReconciliation}
      />

      {priorityDispatchOrders && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="bg-blue-600 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <Calendar className="w-5 h-5 text-white" />
                <div>
                  <h3 className="text-base font-bold leading-tight">
                    Agendar Dia para Técnico
                  </h3>
                  <p className="text-[11px] text-blue-100">
                    Aparece na Demanda do Dia escolhida no painel do técnico
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPriorityDispatchOrders(null)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-bold text-slate-700 dark:text-slate-200">
                  <span>
                    {priorityDispatchOrders.length === 1
                      ? '1 equipamento selecionado:'
                      : `${priorityDispatchOrders.length} equipamentos selecionados:`}
                  </span>
                  {priorityDispatchOrders.some((o) => o.id.startsWith('stock-virtual-')) && (
                    <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      Itens do Estoque criarão OS automaticamente
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {priorityDispatchOrders.map((ord) => (
                    <span
                      key={ord.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                    >
                      RG {ord.rg || '-'}
                      {ord.osOrcamento ? ` · OS ${ord.osOrcamento}` : ''}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Dia para o Técnico Olhar *
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      value={priorityDispatchDayDate}
                      onChange={(e) => setPriorityDispatchDayDate(e.target.value)}
                      className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setPriorityDispatchDayDate(getTodayIsoLocal())}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                        priorityDispatchDayDate === getTodayIsoLocal()
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Hoje
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriorityDispatchDayDate(shiftIsoDateLocal(getTodayIsoLocal(), 1))}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                        priorityDispatchDayDate === shiftIsoDateLocal(getTodayIsoLocal(), 1)
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Amanhã
                    </button>
                    {priorityDispatchDayDate && (
                      <button
                        type="button"
                        onClick={() => setPriorityDispatchDayDate('')}
                        className="px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Sem data
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Técnico Responsável (opcional)
                  </label>
                  <select
                    value={priorityDispatchUserId}
                    onChange={(e) => setPriorityDispatchUserId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Qualquer técnico (todos os técnicos veem)</option>
                    {[...technicianUsers]
                      .sort((a, b) =>
                        `${a.full_name} (@${a.username})`.localeCompare(
                          `${b.full_name} (@${b.username})`,
                          'pt-BR',
                          { sensitivity: 'base' }
                        )
                      )
                      .map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.full_name} (@{t.username})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Tipo de Envio
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => setPriorityDispatchMode('AGENDA')}
                      className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold transition text-center ${
                        priorityDispatchMode === 'AGENDA'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      Agenda do Dia
                    </button>
                    {TECH_PRIORITY_SEALS.map((seal) => {
                      const active = priorityDispatchMode === seal.value;
                      return (
                        <button
                          key={seal.value}
                          type="button"
                          onClick={() => setPriorityDispatchMode(seal.value)}
                          className={`px-2.5 py-2 rounded-xl border text-[11px] font-black uppercase tracking-wide transition text-center ${
                            active ? seal.buttonActiveClass : seal.buttonIdleClass
                          }`}
                        >
                          {seal.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Observação / Recado para o Técnico (opcional)
                </label>
                <textarea
                  rows={2}
                  value={priorityDispatchObs}
                  onChange={(e) => setPriorityDispatchObs(e.target.value)}
                  placeholder="Ex.: Avaliar primeiro pela manhã, cliente aguardando retorno..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {priorityDispatchOrders.some((o) => o.prioridadeTecnico || o.prioridadeDiaData) ? (
                  <button
                    type="button"
                    onClick={() => handleConfirmPriorityDispatch(true)}
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Remover agendamento
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPriorityDispatchOrders(null)}
                    className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      !priorityDispatchDayDate.trim() &&
                      !priorityDispatchUserId &&
                      priorityDispatchMode === 'AGENDA'
                    }
                    onClick={() => handleConfirmPriorityDispatch(false)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl disabled:opacity-40 text-white text-xs font-bold shadow-sm ${
                      priorityDispatchMode !== 'AGENDA'
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {priorityDispatchMode !== 'AGENDA' ? (
                      <Flame className="w-3.5 h-3.5" />
                    ) : (
                      <Calendar className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {priorityDispatchDayDate
                        ? `Agendar p/ ${formatIsoDateBr(priorityDispatchDayDate)}`
                        : 'Salvar Agendamento'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {returnTechTarget && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-rose-600 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <AlertTriangle className="w-5 h-5 text-white" />
                <h3 className="text-base font-bold">Devolver OS ao Técnico</h3>
              </div>
              <button
                type="button"
                onClick={() => setReturnTechTarget(null)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                OS <strong className="font-mono">{returnTechTarget.osOrcamento || 'S/N'}</strong> · RG{' '}
                <strong className="font-mono">{returnTechTarget.rg}</strong> ({returnTechTarget.marca}{' '}
                {returnTechTarget.modelo})
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Motivo da devolução (obrigatório)
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={returnTechReason}
                  onChange={(e) => setReturnTechReason(e.target.value)}
                  placeholder="Explique ao técnico o que precisa ser revisado ou corrigido..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturnTechTarget(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!returnTechReason.trim() || returnTechBusy}
                  onClick={() => void handleConfirmReturnToTech()}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold shadow disabled:opacity-40"
                >
                  {returnTechBusy ? 'Devolvendo...' : 'Devolver ao Técnico'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {blockModalState && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-rose-700 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <Lock className="w-5 h-5 text-white" />
                <div>
                  <h3 className="text-base font-bold leading-tight">Segregar / Bloquear OS na Oficina</h3>
                  <p className="text-[11px] text-rose-100">
                    Move para a aba Segregados e impede alterações pelo técnico
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBlockModalState(null)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                <div className="font-bold text-slate-700 dark:text-slate-200">
                  {blockModalState.orders.length === 1
                    ? '1 OS selecionada:'
                    : `${blockModalState.orders.length} OS selecionadas:`}
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {blockModalState.orders.map((ord) => (
                    <span
                      key={ord.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                    >
                      RG {ord.rg || '-'}
                      {ord.osOrcamento ? ` · OS ${ord.osOrcamento}` : ''}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Motivo do bloqueio (obrigatório · visível para o técnico)
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={blockModalState.reason}
                  onChange={(e) =>
                    setBlockModalState((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
                  }
                  placeholder="Ex.: Aguardando autorização da diretoria / equipamento reservado / divergência de cadastro..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBlockModalState(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!blockModalState.reason.trim()}
                  onClick={handleConfirmBlockOrders}
                  className="inline-flex items-center gap-1.5 px-5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-sm font-bold shadow disabled:opacity-40"
                >
                  <Lock className="w-4 h-4" />
                  <span>Confirmar Bloqueio</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {resolveReturnTarget && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-rose-700 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Responder Devolução do Técnico</h3>
                <p className="text-xs text-rose-100">
                  RG {resolveReturnTarget.rg || '—'} · {resolveReturnTarget.osOrcamento ? `OS ${resolveReturnTarget.osOrcamento}` : 'Sem OS'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResolveReturnTarget(null)}
                className="text-rose-100 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {resolveReturnTarget.devolvidoAoAdmMotivo && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-950 dark:text-rose-100 space-y-1">
                  <div className="font-bold">
                    Mensagem de {resolveReturnTarget.devolvidoAoAdmPor || 'Técnico'}:
                  </div>
                  <p className="break-words">{resolveReturnTarget.devolvidoAoAdmMotivo}</p>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Resposta / Orientação para o Técnico
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={resolveReturnReply}
                  onChange={(e) => setResolveReturnReply(e.target.value)}
                  placeholder="Ex.: Cadastro corrigido, pode seguir com a troca da peça / Aguarde peça nova do estoque..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={resolveReturnBusy}
                  onClick={() => setResolveReturnTarget(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={resolveReturnBusy}
                  onClick={() => void handleConfirmResolveReturn()}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold shadow disabled:opacity-50"
                >
                  {resolveReturnBusy ? 'Enviando...' : 'Enviar Retorno e Liberar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {refuseOpenTarget && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-slate-800 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Recusar Pedido de Liberação</h3>
                <p className="text-xs text-slate-300">
                  RG {refuseOpenTarget.rg || '—'} · {refuseOpenTarget.osOrcamento ? `OS ${refuseOpenTarget.osOrcamento}` : 'Sem OS'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefuseOpenTarget(null)}
                className="text-slate-300 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {refuseOpenTarget.solicitacaoAberturaMotivo && (
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-950 dark:text-indigo-100 space-y-1">
                  <div className="font-bold">
                    Pedido de {refuseOpenTarget.solicitacaoAberturaPor || 'Técnico'}:
                  </div>
                  <p className="break-words">{refuseOpenTarget.solicitacaoAberturaMotivo}</p>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Motivo da Recusa (será exibido ao técnico)
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={refuseOpenReason}
                  onChange={(e) => setRefuseOpenReason(e.target.value)}
                  placeholder="Ex.: Equipamento reservado para outro cliente / Aguarde aprovação de orçamento antes de mexer..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={refuseOpenBusy}
                  onClick={() => setRefuseOpenTarget(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={refuseOpenBusy}
                  onClick={() => void handleConfirmRefuseOpenRequest()}
                  className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-sm font-bold shadow disabled:opacity-50"
                >
                  {refuseOpenBusy ? 'Enviando...' : 'Confirmar Recusa'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {refusePartSwapTarget && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-amber-700 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Recusar Troca de Peça</h3>
                <p className="text-xs text-amber-100">
                  RG {refusePartSwapTarget.rg || '—'} · {refusePartSwapTarget.osOrcamento ? `OS ${refusePartSwapTarget.osOrcamento}` : 'Sem OS'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRefusePartSwapTarget(null)}
                className="text-amber-100 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              {refusePartSwapTarget.resumoPecas && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-100 space-y-1">
                  <div className="font-bold">Peças informadas na OS:</div>
                  <p className="break-words">{refusePartSwapTarget.resumoPecas}</p>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Motivo da Recusa (será exibido ao técnico)
                </label>
                <textarea
                  rows={3}
                  autoFocus
                  value={refusePartSwapReason}
                  onChange={(e) => setRefusePartSwapReason(e.target.value)}
                  placeholder="Ex.: Peça não autorizada para esta OS / Verificar se o reparo resolve sem troca..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={refusePartSwapBusy}
                  onClick={() => setRefusePartSwapTarget(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={refusePartSwapBusy}
                  onClick={() => void handleConfirmRefusePartSwap()}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold shadow disabled:opacity-50"
                >
                  {refusePartSwapBusy ? 'Recusando...' : 'Confirmar Recusa'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isBatchRgModalOpen && (
        <BatchRgPriorityModal
          isOpen={isBatchRgModalOpen}
          onClose={() => setIsBatchRgModalOpen(false)}
          existingOrders={orders}
          stockMaintenance={stockMaintenance}
          technicianUsers={technicianUsers}
          defaultDateIso={pcAgendaDate || getTodayIsoLocal()}
          onConfirm={handleConfirmBatchRgPriority}
        />
      )}

      {confirmDialog && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[130] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold">{confirmDialog.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="text-slate-300 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-600 dark:text-slate-300 font-medium">{confirmDialog.message}</p>
              <div className="flex items-center justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setConfirmDialog(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmDialog.onConfirm}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold shadow transition"
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
