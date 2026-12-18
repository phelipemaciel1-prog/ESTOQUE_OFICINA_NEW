import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  Flame,
  FolderOpen,
  GitMerge,
  KeyRound,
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
  Search,
  Send,
  Settings,
  Smartphone,
  Tag,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import type { AuthUser, CatalogItem, CompanySettings } from '../types';
import {
  type AppConfig,
  type AttachmentSlotKey,
  type ChecklistPdfData,
  DEFAULT_CONFIG,
  TECH_PRIORITY_SEALS,
  canRoleEvaluateOrder,
  getNowTimestampPtBr,
  ATTACHMENT_SLOTS,
  getOrderConferenceOrigin,
  getOrderOpenDays,
  getTechPrioritySealMeta,
  getTodayFormatted,
  getUnreadNotesCountForSide,
  getWeeklyWorkshopSummary,
  hasOrderBeenTouched,
  hasReopenRequest,
  isAwaitingHigienizacaoOrder,
  isAwaitingOsReprocessoOrder,
  isAwaitingReprocessoOrder,
  isBudgetClosedInCold,
  isHigienizacaoOrder,
  isLegacyEvaluationOrder,
  isOpenQueueOrder,
  isOrderAuthorizedForTechnician,
  isOrderAwaitingConference,
  isOrderAwaitingParts,
  isOrderBlocked,
  isOrderChecked,
  isOrderCompleted,
  isOrderOverdueEffective,
  isOrderWaitingTrocaPecaApproval,
  isPlaceholderParecer,
  resolveOrderOperationalStage,
  situationRequiresPauseReason,
  sortOptionsPtBr,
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
  | 'awaiting_conference'
  | 'open_requests'
  | 'checked'
  | 'awaiting_os_reprocesso'
  | 'awaiting_reprocesso'
  | 'awaiting_higienizacao'
  | 'open'
  | 'evaluated'
  | 'completed'
  | 'labels'
  | 'legacy_eval'
  | 'blocked'
  | 'catalog'
  | 'dashboard';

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
  const [subTab, setSubTab] = useState<OficinaSubTab>('awaiting_conference');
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
  const [showMaintBannerList, setShowMaintBannerList] = useState(false);
  const [maintOnlyWithoutOs, setMaintOnlyWithoutOs] = useState(true);
  const [maintSearch, setMaintSearch] = useState('');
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
  const [showKpiStrip, setShowKpiStrip] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [showWeeklySummary, setShowWeeklySummary] = useState(false);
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
  const [priorityDispatchSeal, setPriorityDispatchSeal] = useState<TechPrioritySeal>('PRIORIDADE');
  const [priorityDispatchObs, setPriorityDispatchObs] = useState<string>('');
  const [priorityDispatchDayDate, setPriorityDispatchDayDate] = useState<string>('');
  const [stockConcludePrompt, setStockConcludePrompt] = useState<{
    rg: string;
    isScrap: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchOficinaTechnicianUsers().then((list) => {
      if (active) setTechnicianUsers(list);
    });
    void fetchPendingPartRequestsCount().then((count) => {
      if (active) setPendingPartRequestsCount(count);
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

  useEffect(() => {
    const clean = normalizeRgKey(focusedRg || '');
    if (!clean) return;
    const matchedOrders = orders.filter((o) => normalizeRgKey(o.rg) === clean);
    setOnlyWithoutOs(false);
    setKpiQuickFilter(null);
    if (matchedOrders.some((o) => isOrderBlocked(o))) {
      setSubTab('blocked');
    } else if (matchedOrders.some((o) => !isOrderCompleted(o) && isOrderAwaitingConference(o))) {
      setSubTab('awaiting_conference');
    } else if (matchedOrders.some((o) => !isOrderCompleted(o) && Boolean(o.solicitacaoAbertura))) {
      setSubTab('open_requests');
    } else if (matchedOrders.some((o) => isOrderChecked(o))) {
      setSubTab('checked');
    } else if (matchedOrders.some((o) => isAwaitingOsReprocessoOrder(o))) {
      setSubTab('awaiting_os_reprocesso');
    } else if (matchedOrders.some((o) => isAwaitingReprocessoOrder(o))) {
      setSubTab('awaiting_reprocesso');
    } else if (matchedOrders.some((o) => isAwaitingHigienizacaoOrder(o))) {
      setSubTab('awaiting_higienizacao');
    } else if (matchedOrders.some((o) => isOpenQueueOrder(o))) {
      setSubTab('open');
    } else if (matchedOrders.some((o) => isLegacyEvaluationOrder(o))) {
      setSubTab('legacy_eval');
    } else if (matchedOrders.some((o) => isOrderCompleted(o))) {
      setSubTab('completed');
    } else {
      setSubTab('open');
    }
  }, [focusedRg, orders]);

  const syncFromServer = useCallback(
    async (allowInitialSnapshot = false) => {
      if (pushTimerRef.current !== null) return;
      setIsSyncing(true);
      try {
        const res = await fetchServerSyncStateWithError();
        if (!res.ok) {
          setSyncStatus('local-only');
          setSyncErrorMsg(res.error);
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

  // Garante que o Painel do Técnico (inclusive em celulares com WebSocket dormindo) puxe prioridades novas ao focar a aba ou periodicamente
  useEffect(() => {
    if (user.role !== 'TECNICO' && !isMobileTechMode) return;
    const handleWakeSync = () => {
      if (document.visibilityState === 'visible') {
        void syncFromServer(true);
      }
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncFromServer(user.role === 'TECNICO');
      }
    }, 15000);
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

    if (!shouldAutoPushWorkshopState(initialSyncCompletedRef.current, canEdit)) return;

    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
    }
    pushTimerRef.current = window.setTimeout(async () => {
      pushTimerRef.current = null;
      const pushed = await pushServerSyncState(latestStateRef.current);
      if (pushed?.ok) {
        lastServerUpdatedAtRef.current = pushed.updatedAt;
        try {
          localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
        } catch {
          // ignore
        }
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

  const legacyEvalOrders = useMemo(
    () => hydratedOrders.filter((o) => isLegacyEvaluationOrder(o)),
    [hydratedOrders]
  );
  const legacyEvalCount = legacyEvalOrders.length;

  const openOrders = useMemo(
    () => hydratedOrders.filter((o) => isOpenQueueOrder(o)),
    [hydratedOrders]
  );
  const openOrdersCount = openOrders.length;
  const checkedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderChecked(o)),
    [hydratedOrders]
  );
  const checkedOrdersCount = checkedOrders.length;
  const awaitingOsReprocessoOrders = useMemo(
    () => hydratedOrders.filter((o) => isAwaitingOsReprocessoOrder(o)),
    [hydratedOrders]
  );
  const awaitingOsReprocessoCount = awaitingOsReprocessoOrders.length;
  const awaitingReprocessoOrders = useMemo(
    () => hydratedOrders.filter((o) => isAwaitingReprocessoOrder(o)),
    [hydratedOrders]
  );
  const awaitingReprocessoCount = awaitingReprocessoOrders.length;
  const awaitingHigienizacaoOrders = useMemo(
    () => hydratedOrders.filter((o) => isAwaitingHigienizacaoOrder(o)),
    [hydratedOrders]
  );
  const awaitingHigienizacaoCount = awaitingHigienizacaoOrders.length;
  const blockedOrders = useMemo(
    () => hydratedOrders.filter((o) => isOrderBlocked(o)),
    [hydratedOrders]
  );
  const blockedOrdersCount = blockedOrders.length;
  const evaluatedOrdersCount = useMemo(
    () =>
      hydratedOrders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isLegacyEvaluationOrder(o) &&
          hasOrderBeenTouched(o)
      ).length,
    [hydratedOrders]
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

  // Fila operacional completa para indicadores do Painel do Dia (inclui Em Aberto, Ag. OS Reprocesso, Ag. Reprocesso e Ag. Higienização)
  const activeOpenKpiOrders = useMemo(
    () =>
      hydratedOrders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          !isOrderBlocked(o) &&
          !isOrderChecked(o) &&
          !isLegacyEvaluationOrder(o)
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
        (o) => !isOrderCompleted(o) && !isOrderBlocked(o) && isOrderAwaitingConference(o)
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

  const openTableOrders = useMemo(() => {
    if (!kpiQuickFilter) return hydratedOrders;
    if (kpiQuickFilter === 'awaiting_conference') return awaitingConferenceOrders;
    if (kpiQuickFilter === 'unread_notes') return unreadOfficeNotesOrders;
    if (kpiQuickFilter === 'reopen_requests') return reopenRequestsOrders;
    return activeOpenKpiOrders.filter((o) => {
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

  const displayedMaintList = useMemo(() => {
    const base = maintOnlyWithoutOs ? stockMaintWithoutOs : stockMaintenance;
    const q = maintSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (eq) =>
        (eq.rg || '').toLowerCase().includes(q) ||
        (eq.cdd || '').toLowerCase().includes(q) ||
        (eq.logomarca || '').toLowerCase().includes(q) ||
        (eq.modelo || '').toLowerCase().includes(q)
    );
  }, [maintOnlyWithoutOs, stockMaintWithoutOs, stockMaintenance, maintSearch]);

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
          nextStock[partName] = {
            ...nextStock[partName],
            quantity: Math.max(0, curQty - 1),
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
  ) => {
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
      return;
    }

    const exists = orders.some((o) => o.id === order.id);
    if (exists && !canEditOs) return;
    if (!exists && !canCreateOs && !(user.role === 'TECNICO' && order.stockOrigin)) return;

    if (config.bloquearOsDuplicada) {
      const dupCheck = findOrderDuplicateCandidates(orders, order);
      if (dupCheck.candidates.length > 0) {
        setPendingOrderMerge({
          sourceOrder: order,
          candidates: dupCheck.candidates,
          reason: dupCheck.reason,
        });
        return;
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
    void saveSingleOficinaOrder(savedTarget, {
      isNew: !exists,
      expectedVersion: existing?.version,
    }).then((res) => {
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
    });

    if (isOrderCompleted(withHistory) && stockMaintenanceRgs.has(normalizeRgKey(withHistory.rg))) {
      const isScrap =
        (withHistory.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
        (withHistory.situacaoAtual || '').toUpperCase().includes('SUCATA');
      setStockConcludePrompt({ rg: withHistory.rg, isScrap });
    }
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
      setStockConcludePrompt({ rg: ord.rg, isScrap });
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
            situacaoAtual: 'CONCLUÍDA',
            statusOS: 'CONCLUÍDA',
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [
              ...(o.historico || []),
              { at: stamp, action: `Concluída por ${user.full_name}`, detail: `Finalizada em ${o.dataFinalizacao || today}` },
            ],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    void concludeOficinaOrder(order.id, order).then((res) => {
      if (res.ok && res.order) {
        applySingleServerOrder(res.order, res.updatedAt);
      } else {
        setToastMsg(res.error || 'Falha ao concluir OS no servidor.');
      }
    });

    if (stockMaintenanceRgs.has(normalizeRgKey(order.rg))) {
      const isScrap = (order.parecerTecnico || '').toUpperCase().includes('SUCATA');
      setStockConcludePrompt({ rg: order.rg, isScrap });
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
    if (!currentlyCompleted && !canConcludeOs) return;
    if (currentlyCompleted && !canReopenOs && !canEditOs) return;

    if (currentlyCompleted) {
      handleReopenOrder(order);
      setToastMsg(`OS ${order.osOrcamento || order.rg} desmarcada de Concluída.`);
    } else {
      handleConcludeOrder(order);
      setToastMsg(`OS ${order.osOrcamento || order.rg} marcada como Concluída!`);
    }
  };

  const handleReopenOrder = (order: ServiceOrder) => {
    if (!canReopenOs) return;
    const stamp = getNowTimestampPtBr();
    setOrders((prev) =>
      prev.map((o) =>
        o.id === order.id
          ? {
              ...o,
              concluidoManual: false,
              concluidoEm: '',
              concluidoPor: '',
              dataFinalizacao: '',
              dataConclusao: '',
              conferido: false,
              conferidoEm: '',
              conferidoPor: '',
              solicitacaoReabertura: false,
              solicitacaoReaberturaPor: '',
              solicitacaoReaberturaEm: '',
              solicitacaoReaberturaMotivo: '',
              situacaoAtual: 'PENDENTE',
              statusOS: 'PENDENTE',
              historico: [...(o.historico || []), { at: stamp, action: `Reaberta por ${user.full_name}` }],
            }
          : o
      )
    );
  };

  const pushOrdersImmediately = (nextOrders: ServiceOrder[], toastMessage?: string) => {
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
    isApplyingRemoteRef.current = true;
    setOrders(nextOrders);
    if (toastMessage) setToastMsg(toastMessage);
    void pushServerSyncState({
      orders: nextOrders,
      parts,
      config,
    }).then((pushed) => {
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
    });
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
      const normSit = (o.situacaoAtual || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const nextSit = !o.situacaoAtual || normSit.includes('CONFERENCIA') ? 'CONFERIDO' : o.situacaoAtual;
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
        situacaoAtual: nextSit,
        statusOS: nextSit,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Marcada como Conferido por ${user.full_name}`,
            detail: 'Movida para a aba Conferidos (aguardando decisão de conclusão)',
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
      const normSit = (o.situacaoAtual || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const nextSit = normSit === 'CONFERIDO' ? 'PENDENTE' : o.situacaoAtual || 'PENDENTE';
      return {
        ...o,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        situacaoAtual: nextSit,
        statusOS: nextSit,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Removida de Conferidos por ${user.full_name}`,
            detail: 'Retornou para a fila Em Aberto',
          },
        ],
      };
    });
    pushOrdersImmediately(nextList, `RG ${order.rg} voltou para a aba Em Aberto.`);
  };

  const handleBulkSendToOfficeConference = (ids: string[]) => {
    if (!canEditOs || ids.length === 0) return;
    const idSet = new Set(ids.filter((id) => !id.startsWith('stock-virtual-')));
    if (idSet.size === 0) return;
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      const normSit = (o.situacaoAtual || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const nextSit =
        !o.situacaoAtual || normSit === 'PENDENTE' || normSit === 'CONFERIDO'
          ? 'AGUARDANDO CONFERÊNCIA'
          : o.situacaoAtual;
      return {
        ...o,
        concluidoManual: false,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: user.full_name,
        aguardandoConferenciaEm: stamp,
        aguardandoConferenciaOrigem: 'ESCRITORIO' as const,
        situacaoAtual: nextSit,
        statusOS: nextSit,
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `Enviada p/ Conferência (PC) por ${user.full_name}`,
            detail: 'Marcada para conferência pelo escritório (cor ciano)',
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
        ? 'OS bloqueada e movida para a aba Bloqueado!'
        : `${idSet.size} OS bloqueadas e movidas para a aba Bloqueado!`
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
        historico: [
          ...(o.historico || []),
          {
            at: stamp,
            action: `OS Desbloqueada por ${user.full_name}`,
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
    if (!canDeleteOs) return;
    setConfirmDialog({
      title: 'Excluir Ordem de Serviço',
      message: 'Deseja realmente excluir esta OS e seus anexos da Oficina?',
      confirmLabel: 'Excluir OS',
      onConfirm: () => {
        setConfirmDialog(null);
        setOrders((prev) => prev.filter((o) => o.id !== id));
        void deleteSingleOficinaOrder(id);
        void deleteAllOrderAttachments(id);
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
        ? `Marcada como Avaliação Antiga / Outro Técnico (${user.full_name})`
        : updates.avaliacaoAntiga === false
        ? `Restaurada para fila ativa (${user.full_name})`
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
        ? `${ids.length} OS movida(s) para "Antigas / Outro Téc.".`
        : updates.avaliacaoAntiga === false
        ? `${ids.length} OS restaurada(s) para a fila ativa.`
        : '';

    if (successToast) {
      setToastMsg(successToast);
    }

    // Grava imediatamente no servidor (sem depender do debounce de 500ms) para chegar na hora ao Painel do Técnico
    void pushServerSyncState({
      orders: updatedOrders,
      parts,
      config: updatedConfig,
    }).then((pushed) => {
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
    });
  };

  const handleOpenPriorityDispatch = (selected: ServiceOrder[]) => {
    const valid = selected.filter((o) => !o.id.startsWith('stock-virtual-'));
    if (valid.length === 0) {
      setToastMsg('Selecione ao menos uma OS cadastrada para enviar como prioridade.');
      return;
    }
    const first = valid[0];
    const matchedTech =
      (first.prioridadeTecnicoUserId
        ? technicianUsers.find((u) => u.id === first.prioridadeTecnicoUserId)
        : undefined) ||
      (first.prioridadeTecnicoUsername
        ? technicianUsers.find(
            (u) => u.username.toLowerCase() === first.prioridadeTecnicoUsername!.toLowerCase()
          )
        : undefined) ||
      (technicianUsers.length === 1 ? technicianUsers[0] : undefined);

    setPriorityDispatchUserId(matchedTech ? String(matchedTech.id) : '');
    setPriorityDispatchSeal(
      first.prioridadeTecnico
        ? getTechPrioritySealMeta(first).value
        : first.avaliacaoAntiga
        ? 'ANALISE_ANTIGOS'
        : 'PRIORIDADE'
    );
    setPriorityDispatchObs(valid.length === 1 ? first.prioridadeTecnicoObs || '' : '');
    setPriorityDispatchDayDate(valid.length === 1 ? first.prioridadeDiaData || '' : '');
    setPriorityDispatchOrders(valid);
  };

  const handleConfirmPriorityDispatch = (remove = false) => {
    if (!priorityDispatchOrders || priorityDispatchOrders.length === 0) return;
    const ids = priorityDispatchOrders.map((o) => o.id);
    if (remove) {
      handleBulkUpdate(ids, {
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
      setPriorityDispatchOrders(null);
      return;
    }

    const chosenUser = technicianUsers.find((u) => String(u.id) === priorityDispatchUserId);
    if (!chosenUser) {
      setToastMsg('Selecione qual usuário técnico receberá essa prioridade.');
      return;
    }

    const sealMeta = getTechPrioritySealMeta({ prioridadeTecnicoSelo: priorityDispatchSeal });
    const stamp = getNowTimestampPtBr();
    handleBulkUpdate(ids, {
      prioridade: sealMeta.defaultOrderPriority as OrderPriority,
      prioridadeTecnico: true,
      prioridadeTecnicoSelo: sealMeta.value,
      prioridadeTecnicoUserId: chosenUser.id,
      prioridadeTecnicoUsername: chosenUser.username,
      prioridadeTecnicoNome: chosenUser.full_name,
      prioridadeTecnicoObs: priorityDispatchObs.trim(),
      prioridadeTecnicoPor: user.full_name,
      prioridadeTecnicoEm: stamp,
      prioridadeDiaData: priorityDispatchDayDate.trim(),
      tecnicoResponsavel: chosenUser.full_name,
      autorizadoTecnico: true,
      autorizadoPor: user.full_name,
      autorizadoEm: stamp,
    });
    setPriorityDispatchOrders(null);
  };

  const handleBulkConclude = (ids: string[]) => {
    if (!canConcludeOs) return;
    const idSet = new Set(ids);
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
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [...(o.historico || []), { at: stamp, action: `Conclusão em massa (${user.full_name})` }],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);
  };

  const handleBulkReopen = (ids: string[]) => {
    if (!canReopenOs) return;
    const idSet = new Set(ids);
    const stamp = getNowTimestampPtBr();
    setOrders((prev) =>
      prev.map((o) =>
        idSet.has(o.id)
          ? {
              ...o,
              concluidoManual: false,
              concluidoEm: '',
              concluidoPor: '',
              dataFinalizacao: '',
              dataConclusao: '',
              conferido: false,
              conferidoEm: '',
              conferidoPor: '',
              solicitacaoReabertura: false,
              solicitacaoReaberturaPor: '',
              solicitacaoReaberturaEm: '',
              solicitacaoReaberturaMotivo: '',
              situacaoAtual: 'PENDENTE',
              statusOS: 'PENDENTE',
              historico: [...(o.historico || []), { at: stamp, action: `Reabertura em massa (${user.full_name})` }],
            }
          : o
      )
    );
  };

  const handleBulkDelete = (ids: string[]) => {
    if (!canDeleteOs) return;
    setConfirmDialog({
      title: 'Excluir OS Selecionadas',
      message: `Deseja excluir ${ids.length} OS selecionada(s) permanentemente da Oficina?`,
      confirmLabel: `Excluir ${ids.length} OS`,
      onConfirm: () => {
        setConfirmDialog(null);
        const idSet = new Set(ids);
        setOrders((prev) => prev.filter((o) => !idSet.has(o.id)));
        ids.forEach((id) => void deleteAllOrderAttachments(id));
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
      setToastMsg(`RG ${res.rg} atualizado no Estoque para "${res.condicao}" (${res.status}).`);
      onStockUpdated();
      await syncFromServer();
    }
    setStockConcludePrompt(null);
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

    setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
    if (editingOrder?.id === order.id) {
      setEditingOrder(updated);
    }
    if (isOrc && nextVal && !isOrderCompleted(updated)) {
      if ((updated.osReprocesso || '').trim()) {
        if (isHigienizacaoOrder(updated)) {
          setToastMsg(`RG ${order.rg} direcionado para "Ag. Higienização" (OS de Reprocesso informada).`);
        } else {
          setToastMsg(`RG ${order.rg} movido para a aba "Ag. Reprocesso".`);
        }
      } else {
        setToastMsg(`RG ${order.rg} movido para a aba "Ag. OS Reprocesso".`);
      }
    } else if (isOrc && !nextVal) {
      if ((updated.osReprocesso || '').trim()) {
        if (isHigienizacaoOrder(updated)) {
          setToastMsg(`RG ${order.rg} permanece em "Ag. Higienização" (possui OS de Reprocesso).`);
        } else {
          setToastMsg(`RG ${order.rg} permanece em "Ag. Reprocesso" (possui OS de Reprocesso).`);
        }
      } else {
        setToastMsg(`RG ${order.rg} retornou para "Em Aberto".`);
      }
    } else {
      setToastMsg(`${actionLabel}.`);
    }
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

    setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
    if (editingOrder?.id === order.id) {
      setEditingOrder(updated);
    }
    setToastMsg(
      nextVal
        ? `RG ${order.rg} marcado como Enviado para Metalfrio.`
        : `RG ${order.rg} marcado como Pendente de envio à Metalfrio.`
    );
  };

  const handleBatchMarkMetalfrio = (orderIds: string[]) => {
    if (!canEditOs || orderIds.length === 0) return;
    const idSet = new Set(orderIds);
    const stamp = getNowTimestampPtBr();
    setOrders((prev) =>
      prev.map((o) =>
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
      )
    );
    setToastMsg(`${orderIds.length} OS marcada(s) como Enviada para Metalfrio.`);
  };

  const handleApplyColdReconciliation = (patches: ColdReconcilePatch[]) => {
    if (!canEditOs || patches.length === 0) return;
    const patchMap = new Map(patches.map((p) => [p.orderId, p]));
    const stamp = getNowTimestampPtBr();

    setOrders((prev) =>
      prev.map((o) => {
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
      })
    );
    setToastMsg(`Conciliação Cold aplicada em ${patches.length} OS.`);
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
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Esteira Guiada do Fluxo da Oficina + Peças / Resumo */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSubTab('awaiting_conference');
                setOnlyWithoutOs(false);
                setKpiQuickFilter(null);
              }}
              title="Equipamentos finalizados pelo técnico ou enviados do PC aguardando conferência"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'awaiting_conference'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : awaitingConferenceCount > 0
                  ? 'border border-purple-300 dark:border-purple-700 bg-purple-50/90 dark:bg-purple-950/30 text-purple-900 dark:text-purple-200 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span className="text-[10px] font-mono opacity-75">1.</span>
              <span>Aguardando Conferência</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({awaitingConferenceCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('open_requests');
                setOnlyWithoutOs(false);
                setKpiQuickFilter(null);
              }}
              title="Pedidos enviados pelos técnicos solicitando liberação de OS para iniciar o atendimento"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'open_requests'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : openRequestOrders.length > 0
                  ? 'border border-indigo-300 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Pedidos de Liberação</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({openRequestOrders.length})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('checked');
                setKpiQuickFilter(null);
              }}
              title="Equipamentos já conferidos aguardando sua decisão final de concluir ou não"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'checked'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : checkedOrdersCount > 0
                  ? 'border border-purple-300 dark:border-purple-700 bg-purple-50/90 dark:bg-purple-950/30 text-purple-900 dark:text-purple-200 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span className="text-[10px] font-mono opacity-75">2.</span>
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>Conferidos</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({checkedOrdersCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('awaiting_os_reprocesso');
                setKpiQuickFilter(null);
              }}
              style={subTab === 'awaiting_os_reprocesso' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              title="Orçamento encerrado no Cold, aguardando informar a OS de Reprocesso"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'awaiting_os_reprocesso'
                  ? 'text-white shadow-sm'
                  : awaitingOsReprocessoCount > 0
                  ? 'border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span className="text-[10px] font-mono opacity-75">3.</span>
              <span>Ag. OS Reprocesso</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({awaitingOsReprocessoCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('awaiting_reprocesso');
                setKpiQuickFilter(null);
              }}
              style={subTab === 'awaiting_reprocesso' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              title="OS de Reprocesso informada, aguardando execução do reprocesso"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'awaiting_reprocesso'
                  ? 'text-white shadow-sm'
                  : awaitingReprocessoCount > 0
                  ? 'border border-cyan-300 dark:border-cyan-700 bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-900 dark:text-cyan-200 hover:bg-cyan-100'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span className="text-[10px] font-mono opacity-75">4.</span>
              <span>Ag. Reprocesso</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({awaitingReprocessoCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('awaiting_higienizacao');
                setKpiQuickFilter(null);
              }}
              style={subTab === 'awaiting_higienizacao' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              title="Apenas equipamentos de Higienização que já possuem OS de Reprocesso informada"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'awaiting_higienizacao'
                  ? 'text-white shadow-sm'
                  : awaitingHigienizacaoCount > 0
                  ? 'border border-teal-300 dark:border-teal-700 bg-teal-50/80 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200 hover:bg-teal-100'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span className="text-[10px] font-mono opacity-75">5.</span>
              <span>Ag. Higienização</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({awaitingHigienizacaoCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('open');
                setOnlyWithoutOs(false);
                setKpiQuickFilter(null);
              }}
              style={subTab === 'open' && !onlyWithoutOs && !kpiQuickFilter ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'open' && !onlyWithoutOs && !kpiQuickFilter
                  ? 'text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span>Em Aberto</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({openOrdersCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('evaluated');
                setKpiQuickFilter(null);
              }}
              style={subTab === 'evaluated' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              title="Equipamentos já avaliados por Técnico, Admin ou Supervisor"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'evaluated'
                  ? 'text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span>Avaliadas</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({evaluatedOrdersCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('completed');
                setKpiQuickFilter(null);
              }}
              style={subTab === 'completed' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'completed'
                  ? 'text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <span>Concluídas</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({completedOrdersCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('labels');
                setKpiQuickFilter(null);
              }}
              title="Fila dedicada de impressão de etiquetas dos equipamentos concluídos (com controle de Já Impressa)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'labels'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : labelsPendingCount > 0
                  ? 'border border-emerald-300 dark:border-emerald-700 bg-emerald-50/90 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span>Etiquetas</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">
                ({labelsPendingCount}/{completedOrdersCount})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('legacy_eval');
                setKpiQuickFilter(null);
              }}
              title="Avaliações antigas ou feitas por outro técnico, separadas da fila ativa"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'legacy_eval'
                  ? 'bg-amber-700 text-white shadow-sm'
                  : legacyEvalCount > 0
                  ? 'border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Antigas / Outro Téc.</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({legacyEvalCount})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('blocked');
                setKpiQuickFilter(null);
              }}
              title="OS bloqueadas pela Oficina com motivo visível ao técnico (somente leitura para o técnico)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'blocked'
                  ? 'bg-rose-700 text-white shadow-sm'
                  : blockedOrdersCount > 0
                  ? 'border border-rose-300 dark:border-rose-700 bg-rose-50/90 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Bloqueado</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({blockedOrdersCount})</span>
            </button>

            <span className="hidden sm:inline-block h-5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={() => setSubTab('catalog')}
              style={subTab === 'catalog' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'catalog'
                  ? 'text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Peças</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">({parts.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('dashboard')}
              style={subTab === 'dashboard' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'dashboard'
                  ? 'text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Resumo</span>
            </button>
          </div>

          {/* Ações Principais + Menu "Mais ações" (No celular: Nova OS em destaque e demais ações em "Mais ações") */}
          <div className="flex flex-wrap items-center gap-2 md:gap-1.5 w-full md:w-auto">
            {canCreateOs && (
              <button
                type="button"
                onClick={() => {
                  setEditingOrder(null);
                  setIsOrderModalOpen(true);
                }}
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 min-h-[44px] md:min-h-0 px-4 py-2.5 md:px-3 md:py-1.5 rounded-xl md:rounded-lg text-sm md:text-xs font-bold md:font-semibold text-white shadow-sm hover:opacity-95"
              >
                <Plus className="w-4 h-4 md:w-3.5 md:h-3.5" />
                Nova OS
              </button>
            )}
            {canEditOs && (
              <button
                type="button"
                onClick={() => setIsMetalfrioBatchOpen(true)}
                title="Gerar planilha ou resumo dos equipamentos avaliados e marcar envio Metalfrio em lote"
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  metalfrioPendingCount > 0
                    ? 'bg-violet-600 hover:bg-violet-700 text-white shadow-sm'
                    : 'border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300 hover:bg-violet-100'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Lote Metalfrio</span>
                {metalfrioPendingCount > 0 && (
                  <span className="font-mono tabular-nums text-xs font-bold">({metalfrioPendingCount})</span>
                )}
              </button>
            )}
            {canEditOs && (
              <button
                type="button"
                onClick={() => setIsColdReconcileOpen(true)}
                title="Cruzar planilha do Cold para preencher OS, marcar Não Integrou ou Encerrado"
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/30 hover:bg-sky-100 dark:hover:bg-sky-900/40 text-sky-800 dark:text-sky-200"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Conciliar Cold</span>
              </button>
            )}
            {stockMaintenance.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowMaintBannerList((prev) => !prev);
                  setMaintOnlyWithoutOs(true);
                }}
                title={`Equipamentos em manutenção no Estoque (${stockMaintWithoutOs.length} sem OS)`}
                className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  showMaintBannerList
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                }`}
              >
                <span>Estoque Manut.</span>
                {stockMaintWithoutOs.length > 0 && (
                  <span className="font-mono tabular-nums text-xs font-bold">({stockMaintWithoutOs.length})</span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsMobileTechMode((prev) => !prev)}
              className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                isMobileTechMode
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40'
              }`}
              title="Abrir painel mobile para técnico"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{isMobileTechMode ? 'Tabela' : 'Modo Técnico'}</span>
            </button>

            {duplicateGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setIsDuplicatesModalOpen(true)}
                className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 rounded-xl md:rounded-lg text-xs font-semibold border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
                title="Revisar e unificar RGs ou OS duplicadas na Oficina"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>Duplicidades</span>
                <span className="font-mono tabular-nums font-bold">({duplicateGroups.length})</span>
              </button>
            )}

            {/* Menu agrupado "Mais ações" para utilitários secundários (no celular agrupa tudo além de Nova OS) */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-0 px-3.5 py-2.5 md:px-2.5 md:py-1.5 rounded-xl md:rounded-lg text-xs font-semibold md:font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
              >
                <MoreHorizontal className="w-4 h-4 md:w-3.5 md:h-3.5" />
                <span>Mais ações</span>
                <ChevronDown className="w-3.5 h-3.5 md:w-3 md:h-3 opacity-70" />
              </button>
              {moreMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40 text-xs">
                  {/* Ações extras acessíveis no celular dentro de "Mais ações" */}
                  <div className="md:hidden">
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsMobileTechMode((prev) => !prev);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-blue-700 dark:text-blue-300 font-semibold"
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
                        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-violet-700 dark:text-violet-300 font-medium"
                      >
                        <span className="flex items-center gap-2.5">
                          <Send className="w-4 h-4" />
                          Lote Metalfrio
                        </span>
                        {metalfrioPendingCount > 0 && (
                          <span className="font-mono font-bold">({metalfrioPendingCount})</span>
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
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-sky-700 dark:text-sky-300 font-medium"
                      >
                        <RefreshCw className="w-4 h-4" />
                        Conciliar Planilha Cold
                      </button>
                    )}
                    {stockMaintenance.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setShowMaintBannerList((prev) => !prev);
                          setMaintOnlyWithoutOs(true);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-700 dark:text-amber-300 font-medium"
                      >
                        <span>Estoque em Manutenção</span>
                        <span className="font-mono font-bold">({stockMaintWithoutOs.length})</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  </div>

                  {canCreateOs && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setIsImportOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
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
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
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
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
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
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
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
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <BookOpen className="w-4 h-4 text-indigo-500" />
                    Manual do Sistema
                  </button>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setShowKpiStrip((v) => !v);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 md:py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  >
                    <BarChart3 className="w-4 h-4 text-blue-600" />
                    {showKpiStrip ? 'Ocultar cartões de atenção' : 'Mostrar cartões de atenção'}
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void syncFromServer(true)}
              title={syncStatus === 'connected' ? 'Sincronizado com servidor — clique para atualizar' : 'Modo local — clique para sincronizar'}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 px-2.5 py-2 md:px-2 md:py-1.5 rounded-xl md:rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 md:w-3.5 md:h-3.5 ${isSyncing ? 'animate-spin' : syncStatus === 'connected' ? 'text-emerald-600' : 'text-amber-600'}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          {/* Esquerda: Alternador Tabela | Kanban + Botão Conferência Rápida */}
          <div className="flex flex-wrap items-center gap-2">
            {(subTab === 'awaiting_conference' ||
              subTab === 'checked' ||
              subTab === 'awaiting_os_reprocesso' ||
              subTab === 'awaiting_reprocesso' ||
              subTab === 'awaiting_higienizacao' ||
              subTab === 'blocked' ||
              subTab === 'open' ||
              subTab === 'evaluated') && (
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
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white shadow-xs transition-colors"
                title="Abrir fila de Conferência Rápida com fotos, checklist e aprovar/devolver em 1 clique"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Conferência Rápida</span>
                <span className="font-mono tabular-nums font-bold">({awaitingConferenceCount})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
            <button
              type="button"
              onClick={() => setShowWeeklySummary((v) => !v)}
              className="py-1 text-blue-600 dark:text-blue-400 hover:underline font-semibold"
            >
              {showWeeklySummary ? 'Ocultar resumo semanal' : 'Resumo semanal (7d)'}
            </button>
            <button
              type="button"
              onClick={() => setShowKpiStrip((v) => !v)}
              className="py-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-semibold"
            >
              {showKpiStrip ? 'Recolher indicadores' : 'Mostrar indicadores'}
            </button>
          </div>
        </div>

        {/* Barra compacta "Depende de mim agora" (Ações imediatas do Escritório) */}
        {(subTab === 'awaiting_conference' ||
          subTab === 'checked' ||
          subTab === 'awaiting_os_reprocesso' ||
          subTab === 'awaiting_reprocesso' ||
          subTab === 'awaiting_higienizacao' ||
          subTab === 'open' ||
          subTab === 'evaluated') &&
          (evaluatedWithoutOsCount > 0 ||
            awaitingConferenceCount > 0 ||
            pendingPartRequestsCount > 0 ||
            unreadOfficeNotesCount > 0 ||
            reopenRequestsCount > 0) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 rounded-lg border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/20 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200 shrink-0">
                Depende do escritório agora:
              </span>
              {reopenRequestsCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('open');
                    handleSelectViewLayout('table');
                    setOnlyWithoutOs(false);
                    setKpiQuickFilter((prev) => (prev === 'reopen_requests' ? null : 'reopen_requests'));
                  }}
                  className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300 hover:underline tabular-nums"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{reopenRequestsCount} solicitação(ões) de reabertura</span>
                </button>
              )}
              {evaluatedWithoutOsCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('open');
                    setKpiQuickFilter(null);
                    setOnlyWithoutOs(true);
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 dark:text-blue-300 hover:underline tabular-nums"
                >
                  <span>{evaluatedWithoutOsCount} avaliada(s) sem nº OS</span>
                </button>
              )}
              {awaitingConferenceCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickConferenceOrderId(awaitingConferenceOrders[0]?.id || null);
                    setQuickConferenceOpen(true);
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-purple-700 dark:text-purple-300 hover:underline tabular-nums"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>{awaitingConferenceCount} p/ conferir</span>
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
                      setSubTab('open');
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

        {reopenRequestsCount > 0 && (
          <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/30 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Solicitações de Reabertura do Técnico ({reopenRequestsCount})</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSubTab('open');
                  handleSelectViewLayout('table');
                  setOnlyWithoutOs(false);
                  setKpiQuickFilter((prev) => (prev === 'reopen_requests' ? null : 'reopen_requests'));
                }}
                className="text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:underline"
              >
                {kpiQuickFilter === 'reopen_requests' ? 'Mostrar todas as OS' : 'Filtrar na tabela'}
              </button>
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {reopenRequestsOrders.map((reqOrder) => (
                <div
                  key={reqOrder.id}
                  className="p-2.5 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                      RG {reqOrder.rg || '—'} ·{' '}
                      {reqOrder.osOrcamento ? `OS ${reqOrder.osOrcamento}` : 'Sem OS'}
                      {reqOrder.solicitacaoReaberturaPor ? (
                        <span className="font-sans font-semibold text-amber-800 dark:text-amber-300 ml-1.5">
                          · {reqOrder.solicitacaoReaberturaPor}
                        </span>
                      ) : null}
                    </div>
                    {reqOrder.solicitacaoReaberturaMotivo && (
                      <div className="text-[11px] text-slate-700 dark:text-slate-300 break-words">
                        <strong>Motivo:</strong> {reqOrder.solicitacaoReaberturaMotivo}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canReturnOsToTech && (
                      <button
                        type="button"
                        onClick={() => {
                          setReturnTechTarget(reqOrder);
                          setReturnTechReason(reqOrder.solicitacaoReaberturaMotivo || '');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Devolver ao Técnico</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingOrder(reqOrder);
                        setIsOrderModalOpen(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold hover:bg-slate-50"
                    >
                      Abrir OS
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDismissReopenRequest(reqOrder)}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
                    >
                      Dispensar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Alertas Administrativos: Devolvidas ao ADM, Solicitações de Abertura e Aprovação Troca de Peça */}
        {(returnedToAdmOrders.length > 0 || (openRequestOrders.length > 0 && subTab !== 'open_requests') || trocaPecaPendingOrders.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 text-xs">
            {returnedToAdmOrders.length > 0 && (
              <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50/90 dark:bg-rose-950/30 space-y-2">
                <div className="font-bold text-rose-900 dark:text-rose-200 flex items-center justify-between gap-2">
                  <span>Devolvidas ao ADM ({returnedToAdmOrders.length})</span>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {returnedToAdmOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-2 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-rose-200 dark:border-rose-800 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          RG {ord.rg || '—'} · {ord.osOrcamento ? `OS ${ord.osOrcamento}` : 'Sem OS'}
                        </span>
                        <span className="text-[10px] text-rose-700 dark:text-rose-300 shrink-0">
                          {ord.devolvidoAoAdmPor || 'Técnico'}
                        </span>
                      </div>
                      {ord.devolvidoAoAdmMotivo && (
                        <p className="text-[11px] text-slate-700 dark:text-slate-300 break-words">
                          {ord.devolvidoAoAdmMotivo}
                        </p>
                      )}
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOrder(ord);
                            setIsOrderModalOpen(true);
                          }}
                          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-[11px]"
                        >
                          Abrir OS
                        </button>
                        {canManageTechRequests && (
                          <button
                            type="button"
                            disabled={workflowActionBusyId === ord.id}
                            onClick={() => void handleResolveReturnToAdm(ord)}
                            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[11px] disabled:opacity-50"
                          >
                            Responder e Liberar
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {openRequestOrders.length > 0 && subTab !== 'open_requests' && (
              <div className="p-3 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/30 space-y-2">
                <div className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center justify-between gap-2">
                  <span>Pedidos de Liberação de OS ({openRequestOrders.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab('open_requests');
                      setKpiQuickFilter(null);
                    }}
                    className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold shrink-0"
                  >
                    Abrir aba
                  </button>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {openRequestOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-2 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-indigo-200 dark:border-indigo-800 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          RG {ord.rg || '—'} · {ord.osOrcamento ? `OS ${ord.osOrcamento}` : 'Sem OS'}
                        </span>
                        <span className="text-[10px] text-indigo-700 dark:text-indigo-300 shrink-0">
                          {ord.solicitacaoAberturaPor || 'Técnico'}
                        </span>
                      </div>
                      {ord.solicitacaoAberturaMotivo && (
                        <p className="text-[11px] text-slate-700 dark:text-slate-300 break-words">
                          {ord.solicitacaoAberturaMotivo}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {canManageTechRequests && (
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
                              Recusar Pedido
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOrder(ord);
                            setIsOrderModalOpen(true);
                          }}
                          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-[11px]"
                        >
                          Abrir OS
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {trocaPecaPendingOrders.length > 0 && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/30 space-y-2">
                <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                  <span>Troca de Peça — Ag. Aprovação ADM ({trocaPecaPendingOrders.length})</span>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {trocaPecaPendingOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-2 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-amber-200 dark:border-amber-800 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          RG {ord.rg || '—'} · {ord.osOrcamento ? `OS ${ord.osOrcamento}` : 'Sem OS'}
                        </span>
                        <span className="text-[10px] text-amber-700 dark:text-amber-300 shrink-0">
                          {ord.trocaPecaAprovacaoSolicitadaPor || ord.tecnicoResponsavel || 'Técnico'}
                        </span>
                      </div>
                      {ord.resumoPecas && (
                        <p className="text-[11px] text-slate-700 dark:text-slate-300 line-clamp-2">
                          Peças: {ord.resumoPecas}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {canManageTechRequests && (
                          <>
                            <button
                              type="button"
                              disabled={workflowActionBusyId === ord.id}
                              onClick={() => void handleApprovePartSwap(ord)}
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] disabled:opacity-50"
                            >
                              {workflowActionBusyId === ord.id ? 'Aprovando...' : 'Aprovar Troca de Peça'}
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
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOrder(ord);
                            setIsOrderModalOpen(true);
                          }}
                          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-[11px]"
                        >
                          Abrir OS
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Indicadores de Produtividade & Etapas da Oficina (dados reais) */}
        {(subTab === 'awaiting_conference' ||
          subTab === 'checked' ||
          subTab === 'awaiting_os_reprocesso' ||
          subTab === 'awaiting_reprocesso' ||
          subTab === 'awaiting_higienizacao' ||
          subTab === 'blocked' ||
          subTab === 'open' ||
          subTab === 'evaluated') && (
          <div className="space-y-2">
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
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Concluídos</div>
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
          </div>
        )}

        {/* Painel do Dia: Atrasadas, Sem técnico, Esperando peça e Aguardando conferência */}
        {showKpiStrip &&
          (subTab === 'awaiting_conference' ||
            subTab === 'checked' ||
            subTab === 'awaiting_os_reprocesso' ||
            subTab === 'awaiting_reprocesso' ||
            subTab === 'awaiting_higienizacao' ||
            subTab === 'open' ||
            subTab === 'evaluated') && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setSubTab('open');
                setOnlyWithoutOs(false);
                setKpiQuickFilter((prev) => (prev === 'overdue' ? null : 'overdue'));
              }}
              className={`text-left p-3 rounded-xl border transition-colors ${
                subTab === 'open' && kpiQuickFilter === 'overdue'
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
                setSubTab('open');
                setOnlyWithoutOs(false);
                setKpiQuickFilter((prev) => (prev === 'no_tech' ? null : 'no_tech'));
              }}
              className={`text-left p-3 rounded-xl border transition-colors ${
                subTab === 'open' && kpiQuickFilter === 'no_tech'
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
                setSubTab('open');
                setOnlyWithoutOs(false);
                setKpiQuickFilter((prev) => (prev === 'awaiting_parts' ? null : 'awaiting_parts'));
              }}
              className={`text-left p-3 rounded-xl border transition-colors ${
                subTab === 'open' && kpiQuickFilter === 'awaiting_parts'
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
                setSubTab('awaiting_conference');
                setOnlyWithoutOs(false);
                setKpiQuickFilter(null);
              }}
              className={`text-left p-3 rounded-xl border transition-colors ${
                subTab === 'awaiting_conference'
                  ? 'border-purple-600 bg-purple-50 dark:bg-purple-950/50 ring-2 ring-purple-400'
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
                  <span className="w-2 h-2 rounded-full bg-purple-600 animate-pulse" />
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

        {kpiQuickFilter && subTab === 'open' && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200">
            <span>
              Filtro do Painel do Dia ativo:{' '}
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
            </span>
            <button
              type="button"
              onClick={() => setKpiQuickFilter(null)}
              className="inline-flex items-center gap-1 font-semibold underline hover:no-underline"
            >
              <X className="w-3.5 h-3.5" />
              Limpar filtro
            </button>
          </div>
        )}

        {showMaintBannerList && stockMaintenance.length > 0 && (
          <div className="border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMaintOnlyWithoutOs(true)}
                  className={`px-2.5 py-1 rounded-lg font-medium border ${
                    maintOnlyWithoutOs
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  Sem OS na Oficina ({stockMaintWithoutOs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMaintOnlyWithoutOs(false)}
                  className={`px-2.5 py-1 rounded-lg font-medium border ${
                    !maintOnlyWithoutOs
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  Todos em manutenção ({stockMaintenance.length})
                </button>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={maintSearch}
                  onChange={(e) => setMaintSearch(e.target.value)}
                  placeholder="Filtrar RG, CDD, marca..."
                  className="w-full pl-8 pr-3 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            {displayedMaintList.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                {maintOnlyWithoutOs
                  ? 'Todos os equipamentos em manutenção do Estoque já possuem OS de Orçamento ou Reprocesso na Oficina.'
                  : 'Nenhum equipamento encontrado para este filtro.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto">
                {displayedMaintList.map((eq) => {
                  const rgKey = normalizeRgKey(eq.rg);
                  const matchingOs = orders.find((o) => normalizeRgKey(o.rg) === rgKey && !isOrderCompleted(o));
                  const hasOsNum = Boolean(
                    matchingOs && ((matchingOs.osOrcamento || '').trim() || (matchingOs.osReprocesso || '').trim())
                  );
                  return (
                    <div
                      key={eq.rg}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          RG {eq.rg}{' '}
                          <span className="font-sans font-normal text-slate-500 dark:text-slate-400">
                            · {eq.cdd || '-'} · {eq.logomarca || '-'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {eq.modelo || '-'} ·{' '}
                          {hasOsNum ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              OS {matchingOs?.osOrcamento || matchingOs?.osReprocesso}
                            </span>
                          ) : matchingOs ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Na fila sem nº de OS
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Sem OS na Oficina
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenOrCreateOrderForStockEq(eq)}
                          style={{ backgroundColor: 'var(--tec-button-bg)' }}
                          className="px-2 py-1 rounded text-white font-medium hover:opacity-90"
                        >
                          {matchingOs ? 'Abrir' : 'Criar OS'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEquipmentInStock(eq.rg)}
                          className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Abrir ficha completa no Estoque"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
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
            <strong>Equipamento RG {stockConcludePrompt.rg}</strong> está como <em>Em manutenção</em> no Estoque. Deseja atualizar a condição dele agora?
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
              onClick={() => setStockConcludePrompt(null)}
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
          {/* Conteúdo principal: Modo Kanban unificado em todas as abas operacionais OU Tabela da aba */}
          {viewLayout === 'kanban' &&
            (subTab === 'awaiting_conference' ||
              subTab === 'checked' ||
              subTab === 'awaiting_os_reprocesso' ||
              subTab === 'awaiting_reprocesso' ||
              subTab === 'awaiting_higienizacao' ||
              subTab === 'blocked' ||
              subTab === 'open' ||
              subTab === 'evaluated') && (
              <OficinaKanbanBoard
                orders={subTab === 'evaluated' ? hydratedOrders.filter((o) => hasOrderBeenTouched(o)) : hydratedOrders}
                slaLimitDays={slaLimitDays}
                canEdit={canEditOs}
                canConclude={canConcludeOs}
                canReturnToTech={canReturnOsToTech}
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
                onOpenQuickConference={(order) => {
                  setQuickConferenceSource('conference');
                  setQuickConferenceOrderId(order.id);
                  setQuickConferenceOpen(true);
                }}
                onOpenQuickView={handleOpenQuickViewForSelected}
                onMarkConferido={handleMarkAsConferido}
                onUnmarkConferido={handleUnmarkConferido}
                onConclude={handleConcludeOrder}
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

          {subTab === 'awaiting_conference' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="awaiting_conference"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'open_requests' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="open_requests"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'open' && viewLayout === 'table' && (
            <TableView
              orders={openTableOrders}
              config={config}
              tableMode={kpiQuickFilter === 'awaiting_conference' ? 'awaiting_conference' : 'open'}
              kpiScopeAllOpen={Boolean(kpiQuickFilter)}
              showReopenRequests={kpiQuickFilter === 'reopen_requests'}
              focusedRg={focusedRg}
              stockMaintenanceEquipments={
                kpiQuickFilter === 'awaiting_conference' ||
                kpiQuickFilter === 'unread_notes' ||
                kpiQuickFilter === 'reopen_requests'
                  ? []
                  : stockMaintWithoutOs
              }
              onOpenOrCreateForStockEq={handleOpenOrCreateOrderForStockEq}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onlyWithoutOs={onlyWithoutOs}
              onChangeOnlyWithoutOs={setOnlyWithoutOs}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'evaluated' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="evaluated"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'awaiting_os_reprocesso' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="awaiting_os_reprocesso"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'awaiting_reprocesso' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="awaiting_reprocesso"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'awaiting_higienizacao' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="awaiting_higienizacao"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'checked' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="checked"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onUnmarkConferido={handleUnmarkConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'legacy_eval' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="legacy_eval"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
              onMarkConferido={handleMarkAsConferido}
              onBulkMarkConferido={handleBulkMarkAsConferido}
              onSendToOfficeConference={handleSendToOfficeConference}
              onBulkSendToOfficeConference={handleBulkSendToOfficeConference}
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

          {subTab === 'blocked' && viewLayout === 'table' && (
            <TableView
              orders={hydratedOrders}
              config={config}
              tableMode="blocked"
              focusedRg={focusedRg}
              stockMaintenanceEquipments={[]}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canReturnToTech={canReturnOsToTech}
              canDelete={canDeleteOs}
              canManageTechRequests={canManageTechRequests}
              onEdit={(order) => {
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
            if (!canManageParts) return;
            const clean = partName.trim();
            if (!clean || parts.includes(clean)) return;
            setParts((prev) => [...prev, clean]);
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
        partsList={parts}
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
        onClose={() => setIsSettingsOpen(false)}
        config={config}
        onSaveConfig={(nextCfg) => setConfig(mergeWithDefaultConfig(nextCfg))}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImport={handleImportOrders}
        existingOrders={orders}
        config={config}
        partsList={parts}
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
          const ord = orders.find((o) => o.id === viewerState.orderId);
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
            const ord = orders.find((o) => o.id === prev.orderId);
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
            <div className="bg-rose-600 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <Flame className="w-5 h-5 text-white" />
                <div>
                  <h3 className="text-base font-bold leading-tight">
                    Marcar Prioridade para Técnico
                  </h3>
                  <p className="text-[11px] text-rose-100">
                    Aparece na aba Prioridades do painel do técnico escolhido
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
                <div className="font-bold text-slate-700 dark:text-slate-200">
                  {priorityDispatchOrders.length === 1
                    ? '1 OS selecionada:'
                    : `${priorityDispatchOrders.length} OS selecionadas:`}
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
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Selo de Destaque *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {TECH_PRIORITY_SEALS.map((seal) => {
                      const active = priorityDispatchSeal === seal.value;
                      return (
                        <button
                          key={seal.value}
                          type="button"
                          onClick={() => setPriorityDispatchSeal(seal.value)}
                          className={`px-2.5 py-2.5 rounded-xl border text-[11px] font-black uppercase tracking-wide transition text-center ${
                            active ? seal.buttonActiveClass : seal.buttonIdleClass
                          }`}
                        >
                          {seal.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Usuário Técnico *
                  </label>
                  {technicianUsers.length === 0 ? (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[11px] text-amber-900 dark:text-amber-200">
                      Nenhum usuário ativo com perfil <strong>Técnico</strong> encontrado. Cadastre um usuário com perfil Técnico em Usuários.
                    </div>
                  ) : (
                    <select
                      value={priorityDispatchUserId}
                      onChange={(e) => setPriorityDispatchUserId(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                    >
                      <option value="">Selecione o técnico...</option>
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
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Prioridade do Dia (Data opcional)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={priorityDispatchDayDate}
                      onChange={(e) => setPriorityDispatchDayDate(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const d = new Date();
                        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                        setPriorityDispatchDayDate(iso);
                      }}
                      className="px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-bold hover:bg-amber-100"
                    >
                      Hoje
                    </button>
                    {priorityDispatchDayDate && (
                      <button
                        type="button"
                        onClick={() => setPriorityDispatchDayDate('')}
                        className="px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Observação / Recado para o Técnico
                </label>
                <textarea
                  rows={3}
                  value={priorityDispatchObs}
                  onChange={(e) => setPriorityDispatchObs(e.target.value)}
                  placeholder="Ex.: BO antigo — cliente cobrando retorno, priorizar diagnóstico e trocar peça hoje..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {priorityDispatchOrders.some((o) => o.prioridadeTecnico) ? (
                  <button
                    type="button"
                    onClick={() => handleConfirmPriorityDispatch(true)}
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Remover prioridade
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
                    disabled={!priorityDispatchUserId || technicianUsers.length === 0}
                    onClick={() => handleConfirmPriorityDispatch(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-bold shadow-sm"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Enviar p/ Prioridades</span>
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
                  <h3 className="text-base font-bold leading-tight">Bloquear OS na Oficina</h3>
                  <p className="text-[11px] text-rose-100">
                    Move para a aba Bloqueado e impede alterações pelo técnico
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
