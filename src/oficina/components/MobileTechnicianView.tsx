import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CornerUpLeft,
  Download,
  Eye,
  FileText,
  Filter,
  Flame,
  Image as ImageIcon,
  Layers,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Minus,
  Package,
  PackageCheck,
  PauseCircle,
  Play,
  Plus,
  Printer,
  QrCode as QrCodeIcon,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanBarcode,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  StopCircle,
  Thermometer,
  Trash2,
  Undo2,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  applyCameraAutoFocus,
  decodeCodeOrRgFromImageFile,
  parseScannedQrPayload,
  recognizeRgFromVideo,
} from '../../lib/ocrRg';
import {
  fetchCameraHttpsSuggestion,
  isLiveCameraSupported,
  type CameraHttpsSuggestion,
} from '../../lib/cameraAccess';
import { playScannerTone, unlockScannerAudio } from '../../lib/scannerAudio';
import {
  dispatchNativeBrowserNotification,
  type BrowserNotificationPreferences,
} from '../../lib/browserNotifications';
import type { AuthUser, CatalogItem } from '../../types';
import {
  ATTACHMENT_SLOTS,
  AppConfig,
  AttachmentSlotKey,
  CHECKLIST_PARTS,
  DOOR_TYPES,
  OPERATIONAL_STAGES,
  ORDER_PAUSE_REASONS,
  OperationalStage,
  OrderAttachmentMeta,
  OrderPauseReason,
  ServiceOrder,
  SucataMotivo,
  canRoleEvaluateOrder,
  compareOrdersByPriorityAndAge,
  formatIsoDateBr,
  formatPartsSummaryWithQuantities,
  getNormalizedScheduledDate,
  getNowTimestampPtBr,
  getOperationalStageLabel,
  getOrderEvaluatorName,
  getOrderOverdueDays,
  getOrderReadinessChecklist,
  getPauseReasonLabel,
  getTechPrioritySealMeta,
  getTodayFormatted,
  getTodayIsoLocal,
  getUnreadNotesCountForSide,
  getWorkshopActionOwner,
  hasOrderBeenTouched,
  hasReopenRequest,
  isChecklistDone,
  isLegacyEvaluationOrder,
  isOrderAssignedToTechUser,
  isOrderAuthorizedForTechnician,
  isOrderAwaitingConference,
  isOrderBlocked,
  isOrderChecked,
  isOrderCompleted,
  isOrderLockedForTechnician,
  isOrderPaused,
  isOrderScheduledForDate,
  doesOrderRequireTrocaPecaApproval,
  isOrderWaitingTrocaPecaApproval,
  isParecerEmpty,
  isParecerTrocaDePeca,
  isPriorityOfToday,
  isTechPriorityAssignedToUser,
  isTechPriorityOrder,
  resolveOrderOperationalStage,
  shiftIsoDateLocal,
  DEFAULT_TECHNICIAN_PERMISSIONS,
} from '../types';
import { CopyRgButton } from '../../components/ui/CopyRgButton';
import {
  buildAttachmentFileName,
  deleteAttachmentFile,
  fetchStockAttachmentBlob,
  getAttachmentFile,
  inferMimeTypeFromFileName,
  renameOrderAttachmentsLocally,
  retryPendingAttachmentUploadsDetailed,
  saveAttachmentFile,
} from '../utils/attachmentsDb';
import {
  ServerAttachmentListItem,
  StockAttachmentListItem,
  StockMaintenanceEquipment,
  batchUpdateOperationalStageOnServer,
  fetchServerAttachmentListBundle,
  notifyTechnicianPresence,
  requestOpenOrderOnServer,
  requestOrderReopen,
  returnOrderToAdmOnServer,
  startOrderBenchOnServer,
  syncTechnicianFullUpdate,
  techFinishOrder,
  techUndoOrder,
  updateServerOsNumber,
} from '../utils/networkSync';
import { getStockOrderFields } from '../utils/stockOrderFields';
import { resolveMergedOficinaAttachments } from '../utils/attachmentHydration';
import { AttachmentThumb } from './AttachmentThumb';
import { OrderNotesBox } from './OrderNotesBox';

interface MobileTechnicianViewProps {
  user: AuthUser;
  orders: ServiceOrder[];
  stockMaintenance?: StockMaintenanceEquipment[];
  stockMaintenanceEquipments?: StockMaintenanceEquipment[];
  serverAttachmentList?: ServerAttachmentListItem[];
  stockAttachmentList?: StockAttachmentListItem[];
  config: AppConfig;
  catalogs: CatalogItem[];
  onSaveOrder: (
    order: ServiceOrder,
    opts?: { alreadySavedOnServer?: boolean; updatedAt?: number }
  ) => void;
  onRefresh: () => void;
  syncTrigger?: number;
  onExitToFullView?: () => void;
  onLogout?: () => void;
  browserNotifActive?: boolean;
  browserNotifPrefs?: BrowserNotificationPreferences;
  onOpenBrowserNotifications?: () => void;
}

type ResolvedAttachmentMeta = OrderAttachmentMeta & {
  sourceOrderId?: string;
  slotShortLabel: string;
};

const SLOT_SHORT_LABELS: Record<AttachmentSlotKey, string> = {
  CHECKLIST: 'Checklist',
  EQUIP: 'Equipamento',
  RG: 'Foto RG',
  EQUIP_PRONTO: 'Equip. Pronto',
  OUTROS_1: 'Outros 1',
  OUTROS_2: 'Outros 2',
  OUTROS_3: 'Outros 3',
};

function normRgKey(rg: string): string {
  return String(rg || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

type UnifiedTechItem = {
  key: string;
  rg: string;
  etiqueta: string;
  cdd: string;
  marca: string;
  modelo: string;
  osNumber: string;
  situacao: string;
  parecer: string;
  observacoes: string;
  isStockOnly: boolean;
  order?: ServiceOrder;
  stockEq?: StockMaintenanceEquipment;
  oficinaAnexos: ResolvedAttachmentMeta[];
  stockAnexos: StockAttachmentListItem[];
  attachmentsCount: number;
  updatedAt: string;
  checklistDone: boolean;
  touched: boolean;
  lastTouchedBy?: string;
  lastTouchedAt?: string;
  pecasCount: number;
  resumoPecas: string;
  sucataMotivos: SucataMotivo[];
};

export const MobileTechnicianView: React.FC<MobileTechnicianViewProps> = ({
  user,
  orders,
  stockMaintenance = [],
  stockMaintenanceEquipments = [],
  serverAttachmentList = [],
  stockAttachmentList = [],
  config,
  catalogs,
  onSaveOrder,
  onRefresh,
  syncTrigger = 0,
  onExitToFullView,
  onLogout,
  browserNotifActive,
  browserNotifPrefs,
  onOpenBrowserNotifications,
}) => {
  const isRestrictedTech = user.role === 'TECNICO';
  const canConcludeHere =
    !isRestrictedTech &&
    (user.role === 'ADMINISTRADOR' || user.permissions.includes('conclude_os'));
  const allStockMaint = stockMaintenance.length > 0 ? stockMaintenance : stockMaintenanceEquipments;
  const [search, setSearch] = useState('');
  type TechFilterMode =
    | 'PRIORIDADES_DIA'
    | 'URGENTES'
    | 'FILA_SERVICOS'
    | 'AGUARDANDO_ADM'
    | 'ENVIADAS_HIST'
    | 'EM_ANDAMENTO'
    | 'AGUARDANDO_PECA'
    | 'DEVOLVIDAS_ADM'
    | 'FAZER_AGORA'
    | 'PARADAS_ENVIADAS'
    | 'BLOQUEADAS'
    | 'CONFERIDAS'
    | 'CONCLUIDAS'
    | 'PRIORIDADES'
    | 'MINHAS_OS'
    | 'TODOS'
    | 'AGUARDANDO_CONF'
    | 'PARADAS'
    | 'PENDENTES'
    | 'AVALIADO'
    | 'CHECKLIST_FEITO'
    | 'COM_OS'
    | 'SEM_OS';

  const [filterMode, setFilterMode] = useState<TechFilterMode>('FILA_SERVICOS');
  const [selectedDemandDate, setSelectedDemandDate] = useState<string>(() => getTodayIsoLocal());
  const [stageFilter, setStageFilter] = useState<OperationalStage | 'ALL'>('ALL');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchStageTarget, setBatchStageTarget] = useState<OperationalStage>('HIGIENIZACAO');
  const [batchBusy, setBatchBusy] = useState(false);

  // Mural de recados gerais inline para o técnico
  const [muralNotices, setMuralNotices] = useState<
    Array<{ id: number; title: string; content: string; priority?: string; author_name?: string; created_at?: string }>
  >([]);
  const [muralExpanded, setMuralExpanded] = useState(false);

  // Modais de Solicitar Abertura (OS não autorizada) e Devolver ao ADM
  const [openReqModalOpen, setOpenReqModalOpen] = useState(false);
  const [openReqReason, setOpenReqReason] = useState('');
  const [openReqBusy, setOpenReqBusy] = useState(false);

  const [returnAdmModalOpen, setReturnAdmModalOpen] = useState(false);
  const [returnAdmReason, setReturnAdmReason] = useState('');
  const [returnAdmBusy, setReturnAdmBusy] = useState(false);

  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [startingBenchId, setStartingBenchId] = useState<string | null>(null);
  const didInitTechFilterRef = useRef(false);
  const userChangedFilterRef = useRef(false);
  const selectFilterMode = useCallback((mode: TechFilterMode) => {
    userChangedFilterRef.current = true;
    if (mode === 'PRIORIDADES_DIA') {
      setStageFilter('ALL');
    }
    setFilterMode(mode);
  }, []);

  const selectAgendaDate = useCallback(
    (nextDateIso: string) => {
      const normalized = String(nextDateIso || getTodayIsoLocal()).trim().slice(0, 10);
      setSelectedDemandDate(normalized);
      setSearch('');
      selectFilterMode('PRIORIDADES_DIA');
    },
    [selectFilterMode]
  );

  const loadMuralNotices = useCallback(async () => {
    try {
      type RawMuralPost = {
        id: number;
        title?: string;
        content?: string;
        priority?: string;
        author_name?: string;
        created_at?: string;
        is_active?: number;
        is_done?: number;
      };
      const res = await apiFetch<{
        posts?: RawMuralPost[];
        items?: RawMuralPost[];
      }>('/api/mural');
      const rawList = Array.isArray(res?.posts)
        ? res.posts
        : Array.isArray(res?.items)
          ? res.items
          : [];
      const active = rawList
        .filter((n) => Number(n.is_done || 0) !== 1 && n.is_active !== 0)
        .slice(0, 8)
        .map((n) => ({
          id: n.id,
          title: String(n.title || '').trim() || 'Aviso do Mural',
          content: String(n.content || '').trim(),
          priority: n.priority,
          author_name: n.author_name,
          created_at: n.created_at,
        }));
      setMuralNotices(active);
    } catch {
      // ignore if user has no access or network offline
    }
  }, []);

  useEffect(() => {
    void loadMuralNotices();
  }, [loadMuralNotices, syncTrigger]);
  const [partSearch, setPartSearch] = useState('');
  const [showPartsSection, setShowPartsSection] = useState(true);
  const [selectedItem, setSelectedItem] = useState<{
    order?: ServiceOrder;
    stockEq?: StockMaintenanceEquipment;
  } | null>(null);

  // Etapa 5 modals: Terminei, Parado, Ver/Pedir Peças, Solicitar Reabertura
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [finishObs, setFinishObs] = useState('');
  const [finishBusy, setFinishBusy] = useState(false);
  const [finishError, setFinishError] = useState('');
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenBusy, setReopenBusy] = useState(false);
  const [parecerError, setParecerError] = useState('');
  const parecerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [pauseModalOpen, setPauseModalOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState<OrderPauseReason | ''>('');
  const [pauseDetail, setPauseDetail] = useState('');
  const [pausePartName, setPausePartName] = useState('');
  const [pauseBusy, setPauseBusy] = useState(false);
  const [partsDrawerOpen, setPartsDrawerOpen] = useState(false);
  const [partsDrawerSearch, setPartsDrawerSearch] = useState('');
  const [warehouseParts, setWarehouseParts] = useState<
    Array<{ id?: number; name: string; code?: string; quantity?: number; min_stock?: number; address_code?: string; compatible_models?: string }>
  >([]);
  const [partRequestSending, setPartRequestSending] = useState<string | null>(null);

  const [liveServerAttachments, setLiveServerAttachments] = useState<ServerAttachmentListItem[]>(serverAttachmentList);
  const [liveStockAttachments, setLiveStockAttachments] = useState<StockAttachmentListItem[]>(stockAttachmentList);
  const [slotSourceOrderIds, setSlotSourceOrderIds] = useState<Partial<Record<AttachmentSlotKey, string>>>({});

  useEffect(() => {
    if (serverAttachmentList.length > 0) {
      setLiveServerAttachments(serverAttachmentList);
    }
  }, [serverAttachmentList]);

  useEffect(() => {
    if (stockAttachmentList.length > 0) {
      setLiveStockAttachments(stockAttachmentList);
    }
  }, [stockAttachmentList]);

  const refreshAttachmentLists = useCallback(async (params?: { orderId?: string; rg?: string }) => {
    const bundle = await fetchServerAttachmentListBundle(params);
    if (!params?.orderId && !params?.rg) {
      setLiveServerAttachments(bundle.attachments);
      setLiveStockAttachments(bundle.stockAttachments);
    } else {
      if (bundle.attachments.length > 0) {
        setLiveServerAttachments((prev) => {
          const map = new Map<string, ServerAttachmentListItem>();
          for (const a of prev) map.set(`${a.order_id}::${a.slot}`, a);
          for (const a of bundle.attachments) map.set(`${a.order_id}::${a.slot}`, a);
          return Array.from(map.values());
        });
      }
      if (bundle.stockAttachments.length > 0) {
        setLiveStockAttachments((prev) => {
          const map = new Map<number, StockAttachmentListItem>();
          for (const s of prev) map.set(s.id, s);
          for (const s of bundle.stockAttachments) map.set(s.id, s);
          return Array.from(map.values());
        });
      }
    }
    return bundle;
  }, []);

  useEffect(() => {
    void refreshAttachmentLists();
  }, [refreshAttachmentLists]);

  useEffect(() => {
    if (isRestrictedTech) {
      void notifyTechnicianPresence();
    }
  }, [isRestrictedTech]);

  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string, durationMs = 3500) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMsg(msg);
    if (msg && durationMs > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        setToastMsg('');
        toastTimerRef.current = null;
      }, durationMs);
    }
  }, []);
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);
  const [uploadingSlot, setUploadingSlot] = useState<AttachmentSlotKey | null>(null);

  // Photo viewer state (supports images, PDFs, and next/prev gallery navigation)
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    fileName: string;
    label: string;
    mimeType: string;
    key?: string;
  } | null>(null);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewRotation, setPreviewRotation] = useState(0);
  const [previewImgError, setPreviewImgError] = useState(false);
  const [loadingPreviewSlot, setLoadingPreviewSlot] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const openPreviewBlob = useCallback(
    (blob: Blob, fileName: string, label: string, mimeTypeHint = '', key = '') => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      const resolvedMime = inferMimeTypeFromFileName(fileName, mimeTypeHint || blob.type);
      const normalizedBlob =
        resolvedMime && blob.type !== resolvedMime ? new Blob([blob], { type: resolvedMime }) : blob;
      const nextUrl = URL.createObjectURL(normalizedBlob);
      previewUrlRef.current = nextUrl;
      setPreviewZoom(1);
      setPreviewRotation(0);
      setPreviewImgError(false);
      setPreviewPhoto({ url: nextUrl, fileName, label, mimeType: resolvedMime, key });
    },
    []
  );

  const closePreviewPhoto = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewPhoto(null);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  // Scanner state (Camera + OCR + Manual)
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scanRgInput, setScanRgInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraErr, setCameraErr] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [httpsSuggestion, setHttpsSuggestion] = useState<Awaited<ReturnType<typeof fetchCameraHttpsSuggestion>> | null>(null);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanControlsRef = useRef<IScannerControls | null>(null);
  const scanNativePhotoRef = useRef<HTMLInputElement | null>(null);
  const liveCameraSupported = isLiveCameraSupported();

  useEffect(() => {
    if (!liveCameraSupported) {
      fetchCameraHttpsSuggestion().then(setHttpsSuggestion).catch(() => {});
    }
  }, [liveCameraSupported]);

  const [qrModalItem, setQrModalItem] = useState<UnifiedTechItem | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [newPriorityAlert, setNewPriorityAlert] = useState<{ count: number; label: string } | null>(null);
  const knownPriorityKeysRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (qrModalItem) {
      playScannerTone('valid');
      const payload = `RG:${qrModalItem.rg}|OS:${qrModalItem.osNumber || '-'}|CDD:${qrModalItem.cdd}|Marca:${qrModalItem.marca}|Modelo:${qrModalItem.modelo}`;
      QRCode.toDataURL(payload, { width: 280, margin: 2 })
        .then((url) => setQrCodeUrl(url))
        .catch(() => setQrCodeUrl(''));
    }
  }, [qrModalItem]);

  const handlePrintQrSafe = useCallback(() => {
    if (!qrModalItem || !qrCodeUrl) return;
    playScannerTone('valid');
    document.body.classList.add('printing-single-qr');
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('printing-single-qr');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 1500);
    }, 60);
  }, [qrModalItem, qrCodeUrl]);

  const stopScanCamera = useCallback(() => {
    try {
      scanControlsRef.current?.stop();
    } catch {
      // ignore
    }
    scanControlsRef.current = null;
    if (scanVideoRef.current?.srcObject) {
      const stream = scanVideoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      scanVideoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!isScannerOpen) stopScanCamera();
  }, [isScannerOpen, stopScanCamera]);

  // Form state for active modal
  const [formData, setFormData] = useState<ServiceOrder | null>(null);
  const [originalOs, setOriginalOs] = useState('');

  // Optional quick suggestions for Parecer Técnico (sempre garantindo "EM ANÁLISE")
  const parecerCatalog = useMemo(() => {
    const fromCat = catalogs
      .filter((c) => c.catalog_type === 'OFICINA_PARECER' && c.is_active)
      .map((c) => ({ name: c.name, color: c.color }));
    const base =
      fromCat.length > 0
        ? fromCat
        : (config.pareceres || [
            'EM ANÁLISE',
            'HIGIENIZAÇÃO',
            'TROCA DE PEÇA',
            'PINTURA',
            'REFRIGERAÇÃO / GÁS',
            'SUCATA',
          ]).map((name) => ({ name, color: '#3B82F6' }));
    const norm = (s: string) =>
      String(s || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
    const hasEmAnalise = base.some((p) => norm(p.name) === 'EM ANALISE');
    return hasEmAnalise ? base : [{ name: 'EM ANÁLISE', color: '#2563EB' }, ...base];
  }, [catalogs, config.pareceres]);

  const situacaoCatalog = useMemo(() => {
    const fromCat = catalogs
      .filter((c) => c.catalog_type === 'OFICINA_SITUACAO' && c.is_active)
      .map((c) => ({ name: c.name, color: c.color }));
    if (fromCat.length > 0) return fromCat;
    return (config.situacoes || [
      'PENDENTE',
      'ABRIR OS ORÇAMENTO',
      'ABRIR OS REPROCESSO',
      'NÃO INTEGROU',
      'EM ANDAMENTO',
      'ENCERRADO',
      'CANCELADO',
    ]).map((name) => ({ name, color: '#10B981' }));
  }, [catalogs, config.situacoes]);

  // Unified items in maintenance (ocultando avaliações antigas, salvo se bloqueada, em conferência, agendada para data ou marcada como Prioridade para o técnico)
  const openOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          !isOrderCompleted(o) &&
          (isOrderBlocked(o) ||
            !isLegacyEvaluationOrder(o) ||
            isOrderAwaitingConference(o) ||
            isTechPriorityOrder(o) ||
            Boolean(getNormalizedScheduledDate(o)))
      ),
    [orders]
  );

  const openOrderRgSet = useMemo(() => {
    const set = new Set<string>();
    for (const o of openOrders) {
      const k = normRgKey(o.rg || '');
      if (k) set.add(k);
    }
    return set;
  }, [openOrders]);

  const stockMaintWithoutOs = useMemo(
    () => allStockMaint.filter((eq) => !openOrderRgSet.has(normRgKey(eq.rg || ''))),
    [allStockMaint, openOrderRgSet]
  );

  const adminRgFilterSet = useMemo(() => {
    if (!isRestrictedTech || config.technicianFilterMode !== 'SELECIONADOS') return null;
    return new Set(
      (config.technicianVisibleRgs || [])
        .map((r) => String(r || '').trim().toUpperCase())
        .filter(Boolean)
    );
  }, [isRestrictedTech, config.technicianFilterMode, config.technicianVisibleRgs]);

  const resolveOficinaAttachments = useCallback(
    (
      orderId?: string,
      rg?: string,
      orderAnexos?: OrderAttachmentMeta[],
      integratedSources?: ServiceOrder[],
      serverRows: ServerAttachmentListItem[] = liveServerAttachments
    ): ResolvedAttachmentMeta[] => {
      return resolveMergedOficinaAttachments(
        orderId,
        rg,
        orderAnexos,
        integratedSources,
        serverRows
      ).map((item) => ({
        ...item,
        slotShortLabel: SLOT_SHORT_LABELS[item.slot] || item.slot,
      }));
    },
    [liveServerAttachments]
  );

  const resolveStockAttachments = useCallback(
    (rg?: string, stockRows: StockAttachmentListItem[] = liveStockAttachments): StockAttachmentListItem[] => {
      const cleanNormRg = normRgKey(rg || '');
      if (!cleanNormRg) return [];
      return stockRows.filter((s) => normRgKey(s.equipment_rg) === cleanNormRg);
    },
    [liveStockAttachments]
  );

  const completedOrders = useMemo(
    () => orders.filter((o) => isOrderCompleted(o)),
    [orders]
  );

  const mapOrderToUnifiedItem = useCallback(
    (o: ServiceOrder): UnifiedTechItem => {
      const oficinaAnexos = resolveOficinaAttachments(
        o.id,
        o.rg,
        Array.isArray(o.anexos) ? o.anexos : [],
        o.integratedSources
      );
      const stockAnexos = resolveStockAttachments(o.rg);
      return {
        key: `os-${o.id}`,
        rg: o.rg || '',
        etiqueta: o.referenciaAmbev || '',
        cdd: o.cdd || '',
        marca: o.marca || '',
        modelo: o.modelo || '',
        osNumber: o.osOrcamento || o.osReprocesso || '',
        situacao: o.situacaoAtual || 'EM ABERTO',
        parecer: o.parecerTecnico || 'AGUARDANDO DIAGNÓSTICO',
        observacoes: o.observacoes || '',
        isStockOnly: false,
        order: o,
        oficinaAnexos,
        stockAnexos,
        attachmentsCount: oficinaAnexos.length + stockAnexos.length,
        updatedAt: o.dataAvaliacao || '',
        checklistDone: isChecklistDone(o) || oficinaAnexos.some((a) => a.slot === 'CHECKLIST'),
        touched: hasOrderBeenTouched(o),
        lastTouchedBy: getOrderEvaluatorName(o),
        lastTouchedAt: o.avaliadoEm || o.lastTouchedAt,
        pecasCount: (o.pecasSelecionadas || []).length,
        resumoPecas: o.resumoPecas || '',
        sucataMotivos: Array.isArray(o.checklistPdfData?.sucataMotivos)
          ? o.checklistPdfData!.sucataMotivos!
          : [],
      };
    },
    [resolveOficinaAttachments, resolveStockAttachments]
  );

  const baseItems = useMemo<UnifiedTechItem[]>(() => {
    const list: UnifiedTechItem[] = openOrders.map(mapOrderToUnifiedItem);

    for (const eq of stockMaintWithoutOs) {
      const oficinaAnexos = resolveOficinaAttachments(undefined, eq.rg, []);
      const stockAnexos = resolveStockAttachments(eq.rg);
      list.push({
        key: `stock-${eq.rg}`,
        rg: eq.rg || '',
        etiqueta: eq.etiqueta || '',
        cdd: eq.cdd || '',
        marca: eq.logomarca || '',
        modelo: eq.modelo || '',
        osNumber: '',
        situacao: 'EM MANUTENÇÃO (ESTOQUE)',
        parecer: eq.tag_comment || 'AGUARDANDO AVALIAÇÃO TÉCNICA',
        observacoes: eq.tag_comment || '',
        isStockOnly: true,
        stockEq: eq,
        oficinaAnexos,
        stockAnexos,
        attachmentsCount: oficinaAnexos.length + stockAnexos.length,
        updatedAt: eq.updated_at || eq.data_estoque || '',
        checklistDone: oficinaAnexos.some((a) => a.slot === 'CHECKLIST'),
        touched: false,
        pecasCount: 0,
        resumoPecas: '',
        sucataMotivos: [],
      });
    }

    if (!adminRgFilterSet) return list;
    return list.filter((item) => {
      if (adminRgFilterSet.has(item.rg.trim().toUpperCase())) return true;
      if (!item.order) return false;
      if (isTechPriorityAssignedToUser(item.order, user)) return true;
      const scheduledDate = getNormalizedScheduledDate(item.order);
      if (scheduledDate && isOrderAssignedToTechUser(item.order, user)) {
        return true;
      }
      return false;
    });
  }, [openOrders, stockMaintWithoutOs, adminRgFilterSet, user, mapOrderToUnifiedItem, resolveOficinaAttachments, resolveStockAttachments]);

  const completedItems = useMemo<UnifiedTechItem[]>(() => {
    const list = completedOrders.map(mapOrderToUnifiedItem);
    if (!adminRgFilterSet) return list;
    return list.filter(
      (item) =>
        adminRgFilterSet.has(item.rg.trim().toUpperCase()) ||
        (item.order ? isTechPriorityAssignedToUser(item.order, user) : false)
    );
  }, [completedOrders, mapOrderToUnifiedItem, adminRgFilterSet, user]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewPhoto) {
        setPreviewPhoto(null);
      } else if (reopenModalOpen) {
        setReopenModalOpen(false);
      } else if (finishModalOpen) {
        setFinishModalOpen(false);
      } else if (pauseModalOpen) {
        setPauseModalOpen(false);
      } else if (partsDrawerOpen) {
        setPartsDrawerOpen(false);
      } else if (qrModalItem) {
        setQrModalItem(null);
      } else if (isScannerOpen) {
        setIsScannerOpen(false);
      } else if (selectedItem) {
        setSelectedItem(null);
        setFormData(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [previewPhoto, reopenModalOpen, finishModalOpen, pauseModalOpen, partsDrawerOpen, qrModalItem, isScannerOpen, selectedItem]);

  // Sincronização em tempo real: quando o ADM libera, recusa, aprova Troca de Peça,
  // responde uma devolução ou bloqueia/desbloqueia uma OS que já está aberta na tela do técnico,
  // atualiza automaticamente os campos de fluxo/recados sem perder edições locais do técnico.
  useEffect(() => {
    const openId = selectedItem?.order?.id;
    if (!openId) return;
    const latest = orders.find((o) => o.id === openId);
    if (!latest) return;
    setFormData((prev) => {
      if (!prev || prev.id !== openId) return prev;
      const latestVer = Number(latest.version || 0);
      const prevVer = Number(prev.version || 0);
      const workflowChanged =
        latestVer > prevVer ||
        (latest.recados?.length || 0) !== (prev.recados?.length || 0) ||
        latest.autorizadoTecnico !== prev.autorizadoTecnico ||
        latest.solicitacaoAbertura !== prev.solicitacaoAbertura ||
        latest.solicitacaoAberturaRecusadaEm !== prev.solicitacaoAberturaRecusadaEm ||
        latest.trocaPecaAprovacaoStatus !== prev.trocaPecaAprovacaoStatus ||
        latest.devolvidoAoAdm !== prev.devolvidoAoAdm ||
        latest.devolvidoAoAdmResolvidoEm !== prev.devolvidoAoAdmResolvidoEm ||
        latest.bloqueado !== prev.bloqueado ||
        latest.bloqueadoMotivo !== prev.bloqueadoMotivo ||
        latest.devolvidoAoTecnicoEm !== prev.devolvidoAoTecnicoEm ||
        latest.aguardandoConferenciaEm !== prev.aguardandoConferenciaEm ||
        latest.conferido !== prev.conferido ||
        latest.concluidoManual !== prev.concluidoManual ||
        latest.pecaLiberadaNome !== prev.pecaLiberadaNome ||
        latest.pecaLiberadaEm !== prev.pecaLiberadaEm ||
        latest.solicitacaoReabertura !== prev.solicitacaoReabertura ||
        latest.prioridade !== prev.prioridade ||
        latest.prioridadeTecnico !== prev.prioridadeTecnico ||
        latest.prioridadeTecnicoSelo !== prev.prioridadeTecnicoSelo ||
        latest.prioridadeTecnicoObs !== prev.prioridadeTecnicoObs ||
        latest.prioridadeDiaData !== prev.prioridadeDiaData ||
        latest.osOrcamento !== prev.osOrcamento ||
        latest.osReprocesso !== prev.osReprocesso ||
        latest.tecnicoResponsavel !== prev.tecnicoResponsavel;
      if (!workflowChanged) {
        return prev;
      }
      return {
        ...prev,
        version: latest.version ?? prev.version,
        osOrcamento: latest.osOrcamento ?? prev.osOrcamento,
        osReprocesso: latest.osReprocesso ?? prev.osReprocesso,
        tecnicoResponsavel: latest.tecnicoResponsavel ?? prev.tecnicoResponsavel,
        autorizadoTecnico: latest.autorizadoTecnico,
        autorizadoPor: latest.autorizadoPor,
        autorizadoEm: latest.autorizadoEm,
        solicitacaoAbertura: latest.solicitacaoAbertura,
        solicitacaoAberturaPor: latest.solicitacaoAberturaPor,
        solicitacaoAberturaEm: latest.solicitacaoAberturaEm,
        solicitacaoAberturaMotivo: latest.solicitacaoAberturaMotivo,
        solicitacaoAberturaRecusadaEm: latest.solicitacaoAberturaRecusadaEm,
        solicitacaoAberturaRecusadaPor: latest.solicitacaoAberturaRecusadaPor,
        solicitacaoAberturaRecusadaMotivo: latest.solicitacaoAberturaRecusadaMotivo,
        trocaPecaAprovacaoStatus: latest.trocaPecaAprovacaoStatus,
        trocaPecaAprovacaoSolicitadaEm: latest.trocaPecaAprovacaoSolicitadaEm,
        trocaPecaAprovacaoSolicitadaPor: latest.trocaPecaAprovacaoSolicitadaPor,
        trocaPecaAprovadoPor: latest.trocaPecaAprovadoPor,
        trocaPecaAprovadoEm: latest.trocaPecaAprovadoEm,
        trocaPecaRecusadoPor: latest.trocaPecaRecusadoPor,
        trocaPecaRecusadoEm: latest.trocaPecaRecusadoEm,
        trocaPecaRecusadoMotivo: latest.trocaPecaRecusadoMotivo,
        devolvidoAoAdm: latest.devolvidoAoAdm,
        devolvidoAoAdmMotivo: latest.devolvidoAoAdmMotivo,
        devolvidoAoAdmPor: latest.devolvidoAoAdmPor,
        devolvidoAoAdmEm: latest.devolvidoAoAdmEm,
        devolvidoAoAdmResolvidoEm: latest.devolvidoAoAdmResolvidoEm,
        devolvidoAoAdmResolvidoPor: latest.devolvidoAoAdmResolvidoPor,
        devolvidoAoAdmResposta: latest.devolvidoAoAdmResposta,
        bloqueado: latest.bloqueado,
        bloqueadoMotivo: latest.bloqueadoMotivo,
        bloqueadoPor: latest.bloqueadoPor,
        bloqueadoEm: latest.bloqueadoEm,
        devolvidoAoTecnicoEm: latest.devolvidoAoTecnicoEm,
        devolvidoAoTecnicoPor: latest.devolvidoAoTecnicoPor,
        devolvidoAoTecnicoMotivo: latest.devolvidoAoTecnicoMotivo,
        aguardandoConferenciaEm: latest.aguardandoConferenciaEm,
        aguardandoConferenciaPor: latest.aguardandoConferenciaPor,
        aguardandoConferenciaOrigem: latest.aguardandoConferenciaOrigem,
        conferido: latest.conferido,
        conferidoEm: latest.conferidoEm,
        conferidoPor: latest.conferidoPor,
        concluidoManual: latest.concluidoManual,
        dataFinalizacao: latest.dataFinalizacao ?? prev.dataFinalizacao,
        pecaLiberadaNome: latest.pecaLiberadaNome,
        pecaLiberadaPor: latest.pecaLiberadaPor,
        pecaLiberadaEm: latest.pecaLiberadaEm,
        solicitacaoReabertura: latest.solicitacaoReabertura,
        solicitacaoReaberturaPor: latest.solicitacaoReaberturaPor,
        solicitacaoReaberturaEm: latest.solicitacaoReaberturaEm,
        solicitacaoReaberturaMotivo: latest.solicitacaoReaberturaMotivo,
        prioridade: latest.prioridade,
        prioridadeTecnico: latest.prioridadeTecnico,
        prioridadeTecnicoUserId: latest.prioridadeTecnicoUserId,
        prioridadeTecnicoUsername: latest.prioridadeTecnicoUsername,
        prioridadeTecnicoNome: latest.prioridadeTecnicoNome,
        prioridadeTecnicoSelo: latest.prioridadeTecnicoSelo,
        prioridadeTecnicoObs: latest.prioridadeTecnicoObs,
        prioridadeDiaData: latest.prioridadeDiaData,
        recados: latest.recados,
        recadosLidosEscritorioEm: latest.recadosLidosEscritorioEm,
        recadosLidosTecnicoEm: latest.recadosLidosTecnicoEm,
      };
    });
  }, [orders, selectedItem?.order?.id]);

  const isPriorityForCurrentView = useCallback(
    (item: UnifiedTechItem) => {
      if (!item.order) return false;
      if (isRestrictedTech) {
        return isTechPriorityAssignedToUser(item.order, user);
      }
      return isTechPriorityOrder(item.order);
    },
    [isRestrictedTech, user]
  );

  const isAssignedToCurrentTech = useCallback(
    (item: UnifiedTechItem) => {
      if (!item.order) return false;
      if (isTechPriorityAssignedToUser(item.order, user)) return true;
      const norm = (s?: string) =>
        String(s || '')
          .trim()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase();
      const meName = norm(user.full_name);
      const meUser = norm(user.username);
      const tech = norm(item.order.tecnicoResponsavel);
      const evalBy = norm(item.order.avaliadoPor);
      const confBy = norm(item.order.aguardandoConferenciaPor);
      if (tech && (tech === meName || tech === meUser || (meName.length >= 3 && tech.includes(meName)))) return true;
      if (evalBy && (evalBy === meName || evalBy === meUser)) return true;
      if (confBy && (confBy === meName || confBy === meUser)) return true;
      return false;
    },
    [user]
  );

  const isDailyPriorityItem = useCallback(
    (item: UnifiedTechItem) => {
      if (!item.order) return false;
      if (
        isOrderBlocked(item.order) ||
        isOrderCompleted(item.order) ||
        isOrderAwaitingConference(item.order) ||
        isOrderChecked(item.order)
      ) {
        return false;
      }
      const isViewingToday = selectedDemandDate === getTodayIsoLocal();
      const returnedForAdjustment =
        isViewingToday &&
        !isOrderLockedForTechnician(item.order) &&
        Boolean(item.order.devolvidoAoTecnicoMotivo);
      if (returnedForAdjustment) return true;
      return isOrderScheduledForDate(item.order, selectedDemandDate, user, isRestrictedTech);
    },
    [selectedDemandDate, isRestrictedTech, user]
  );

  const scheduledDatesSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of baseItems) {
      const o = item.order;
      if (!o) continue;
      if (
        isOrderBlocked(o) ||
        isOrderCompleted(o) ||
        isOrderAwaitingConference(o) ||
        isOrderChecked(o)
      ) {
        continue;
      }
      const d = getNormalizedScheduledDate(o);
      if (!d || !isOrderScheduledForDate(o, d, user, isRestrictedTech)) continue;
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateIso, count]) => ({
        dateIso,
        shortLabel: formatIsoDateBr(dateIso).slice(0, 5),
        count,
      }));
  }, [baseItems, isRestrictedTech, user]);

  const isUrgentItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (
      isOrderBlocked(item.order) ||
      isOrderCompleted(item.order) ||
      isOrderAwaitingConference(item.order) ||
      isOrderChecked(item.order)
    ) {
      return false;
    }
    return item.order.prioridade === 'URGENTE' || isTechPriorityOrder(item.order);
  }, []);

  const isServiceQueueItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (isOrderBlocked(item.order) || isOrderCompleted(item.order) || isOrderAwaitingConference(item.order) || isOrderChecked(item.order)) return false;
    if (isOrderPaused(item.order)) return false;
    if (isOrderWaitingTrocaPecaApproval(item.order)) return false;
    if (Boolean(item.order.devolvidoAoAdm)) return false;
    return isOrderAuthorizedForTechnician(item.order);
  }, []);

  const isWaitingPartItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (
      isOrderBlocked(item.order) ||
      isOrderCompleted(item.order) ||
      isOrderAwaitingConference(item.order) ||
      isOrderChecked(item.order)
    ) {
      return false;
    }
    const sit = String(item.order.situacaoAtual || '').toUpperCase();
    return item.order.motivoParada === 'PECA' || sit.includes('PEÇA') || sit.includes('PECA') || isOrderWaitingTrocaPecaApproval(item.order);
  }, []);

  const isReturnedToAdmItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    return Boolean(item.order.devolvidoAoAdm);
  }, []);

  const isDoNowItem = useCallback(
    (item: UnifiedTechItem) => {
      if (!item.order) return false;
      if (isOrderBlocked(item.order)) return false;
      const locked = isOrderLockedForTechnician(item.order);
      if (isDailyPriorityItem(item) || isPriorityForCurrentView(item)) return true;
      if (!locked && Boolean(item.order.devolvidoAoTecnicoMotivo)) return true;
      if (!locked && !isOrderPaused(item.order) && Boolean(item.order.pecaLiberadaNome)) return true;
      return false;
    },
    [isDailyPriorityItem, isPriorityForCurrentView]
  );

  const isInProgressItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (isOrderBlocked(item.order) || isOrderPaused(item.order) || isOrderLockedForTechnician(item.order)) return false;
    if (!isOrderAuthorizedForTechnician(item.order)) return false;
    return Boolean(item.order.bancadaIniciadaEm || item.order.etapaOperacional || item.touched);
  }, []);

  const isPausedOrSentItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (isOrderBlocked(item.order)) return false;
    return isOrderPaused(item.order) || isOrderAwaitingConference(item.order) || isOrderChecked(item.order);
  }, []);

  const isWaitingAdmOrPartItem = useCallback((item: UnifiedTechItem) => {
    if (!item.order) return false;
    if (isOrderBlocked(item.order) || isOrderCompleted(item.order)) return false;
    const hasPendingAdmAction = Boolean(
      isOrderWaitingTrocaPecaApproval(item.order) ||
        item.order.devolvidoAoAdm ||
        item.order.solicitacaoAbertura
    );
    if (hasPendingAdmAction) return true;
    if (isOrderAwaitingConference(item.order) || isOrderChecked(item.order)) return false;
    const sit = String(item.order.situacaoAtual || '').toUpperCase();
    return Boolean(
      isOrderPaused(item.order) ||
        item.order.motivoParada === 'PECA' ||
        sit.includes('PEÇA') ||
        sit.includes('PECA')
    );
  }, []);

  const dailyPriorityCount = useMemo(() => baseItems.filter(isDailyPriorityItem).length, [baseItems, isDailyPriorityItem]);
  const urgentCount = useMemo(() => baseItems.filter(isUrgentItem).length, [baseItems, isUrgentItem]);
  const serviceQueueCount = useMemo(() => baseItems.filter(isServiceQueueItem).length, [baseItems, isServiceQueueItem]);
  const waitingAdmCount = useMemo(() => baseItems.filter(isWaitingAdmOrPartItem).length, [baseItems, isWaitingAdmOrPartItem]);
  const waitingPartCount = useMemo(() => baseItems.filter(isWaitingPartItem).length, [baseItems, isWaitingPartItem]);
  const returnedToAdmCount = useMemo(() => baseItems.filter(isReturnedToAdmItem).length, [baseItems, isReturnedToAdmItem]);

  const blockedCount = useMemo(
    () => baseItems.filter((i) => i.order && isOrderBlocked(i.order)).length,
    [baseItems]
  );
  const doNowCount = useMemo(() => baseItems.filter(isDoNowItem).length, [baseItems, isDoNowItem]);
  const inProgressCount = useMemo(
    () => baseItems.filter(isInProgressItem).length,
    [baseItems, isInProgressItem]
  );
  const pausedOrSentCount = useMemo(
    () => baseItems.filter(isPausedOrSentItem).length,
    [baseItems, isPausedOrSentItem]
  );
  const releasedPartsItems = useMemo(
    () =>
      baseItems.filter(
        (i) =>
          i.order &&
          Boolean(i.order.pecaLiberadaNome) &&
          !isOrderPaused(i.order) &&
          !isOrderAwaitingConference(i.order)
      ),
    [baseItems]
  );

  const priorityCount = useMemo(
    () => baseItems.filter(isPriorityForCurrentView).length,
    [baseItems, isPriorityForCurrentView]
  );
  const myOsCount = useMemo(() => baseItems.filter(isAssignedToCurrentTech).length, [baseItems, isAssignedToCurrentTech]);
  const awaitingConfCount = useMemo(
    () =>
      baseItems.filter(
        (i) => i.order && !isOrderBlocked(i.order) && isOrderAwaitingConference(i.order)
      ).length,
    [baseItems]
  );
  const checkedCount = useMemo(
    () =>
      baseItems.filter(
        (i) =>
          i.order &&
          !isOrderBlocked(i.order) &&
          !isOrderAwaitingConference(i.order) &&
          isOrderChecked(i.order)
      ).length,
    [baseItems]
  );
  const pausedCount = useMemo(
    () => baseItems.filter((i) => i.order && isOrderPaused(i.order)).length,
    [baseItems]
  );
  const completedCount = completedItems.length;
  const activeAllCount = useMemo(
    () =>
      baseItems.filter(
        (i) =>
          !i.order ||
          (!isOrderBlocked(i.order) &&
            !isOrderAwaitingConference(i.order) &&
            !isOrderChecked(i.order))
      ).length,
    [baseItems]
  );
  const withOsCount = useMemo(() => baseItems.filter((i) => !i.isStockOnly).length, [baseItems]);
  const stockOnlyCount = useMemo(() => baseItems.filter((i) => i.isStockOnly).length, [baseItems]);
  const touchedCount = useMemo(() => baseItems.filter((i) => i.touched).length, [baseItems]);
  const checklistDoneCount = useMemo(() => baseItems.filter((i) => i.checklistDone).length, [baseItems]);
  const pendingTouchCount = useMemo(() => baseItems.filter((i) => !i.touched).length, [baseItems]);

  useEffect(() => {
    if (!didInitTechFilterRef.current && baseItems.length > 0) {
      didInitTechFilterRef.current = true;
      if (!userChangedFilterRef.current) {
        if (dailyPriorityCount > 0) setFilterMode('PRIORIDADES_DIA');
        else if (serviceQueueCount > 0) setFilterMode('FILA_SERVICOS');
        else setFilterMode('TODOS');
      }
    }
  }, [baseItems.length, dailyPriorityCount, serviceQueueCount]);

  // Real-time visual + audio alert whenever a new Priority OR Scheduled Agenda OS is assigned to this technician
  useEffect(() => {
    const isScheduledForMe = (item: UnifiedTechItem) => {
      const o = item.order;
      if (!o) return false;
      const d = getNormalizedScheduledDate(o);
      return Boolean(d && isOrderScheduledForDate(o, d, user, isRestrictedTech));
    };
    const currentPriorityItems = baseItems.filter(
      (item) => isPriorityForCurrentView(item) || isScheduledForMe(item)
    );
    const currentKeys = new Set(
      currentPriorityItems.map(
        (i) => `${i.key}|${i.order?.prioridadeTecnicoSelo || ''}|${i.order?.prioridadeDiaData || ''}`
      )
    );
    if (knownPriorityKeysRef.current === null) {
      if (baseItems.length > 0) {
        knownPriorityKeysRef.current = currentKeys;
      }
      return;
    }
    const arrived = currentPriorityItems.filter(
      (item) =>
        !knownPriorityKeysRef.current!.has(
          `${item.key}|${item.order?.prioridadeTecnicoSelo || ''}|${item.order?.prioridadeDiaData || ''}`
        )
    );
    knownPriorityKeysRef.current = currentKeys;
    if (arrived.length > 0) {
      playScannerTone('valid');
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([120, 60, 120]);
        }
      } catch {
        // ignore vibration error
      }
      const first = arrived[0];
      const hasSeal = Boolean(first.order && isTechPriorityOrder(first.order));
      const schedBr = first.order?.prioridadeDiaData
        ? formatIsoDateBr(first.order.prioridadeDiaData)
        : '';
      const badgeLabel = hasSeal && first.order
        ? getTechPrioritySealMeta(first.order).label
        : schedBr
        ? `AGENDA ${schedBr.slice(0, 5)}`
        : 'AGENDA DO DIA';
      const label =
        arrived.length === 1
          ? `${hasSeal ? 'Nova prioridade' : 'Nova OS agendada'} (${badgeLabel}): RG ${first.rg}${first.osNumber ? ` · OS ${first.osNumber}` : ''}`
          : `${arrived.length} novas OS agendadas/prioritárias chegaram para você!`;
      setNewPriorityAlert({ count: arrived.length, label });
      if (browserNotifPrefs?.enabled && browserNotifPrefs?.events?.admin_priority_sent) {
        const orderIdTag = first.order?.id || first.rg || first.key;
        void dispatchNativeBrowserNotification({
          title:
            arrived.length === 1
              ? `${hasSeal ? 'Nova Prioridade' : 'Nova OS Agendada'} (${badgeLabel})`
              : `${arrived.length} Novas OS para Você`,
          body:
            arrived.length === 1
              ? `RG ${first.rg}${first.osNumber ? ` · OS ${first.osNumber}` : ''}${first.order?.prioridadeTecnicoObs ? ` — ${first.order.prioridadeTecnicoObs}` : ''}`
              : `RG ${first.rg} e mais ${arrived.length - 1} equipamento(s) enviados pelo ADM.`,
          tag: `priority-${orderIdTag}`,
          requireInteraction: true,
          notifyWhenVisible: browserNotifPrefs.notifyWhenVisible,
          onClick: () => {
            const scheduledDate = getNormalizedScheduledDate(first.order);
            if (!hasSeal && scheduledDate) {
              selectAgendaDate(scheduledDate);
            } else {
              selectFilterMode('URGENTES');
            }
          },
        });
      }
    }
  }, [baseItems, isPriorityForCurrentView, isRestrictedTech, user, browserNotifPrefs, selectFilterMode, selectAgendaDate]);

  useEffect(() => {
    if (!newPriorityAlert) return;
    const timer = window.setTimeout(() => setNewPriorityAlert(null), 12000);
    return () => window.clearTimeout(timer);
  }, [newPriorityAlert]);

  useEffect(() => {
    if (!partsDrawerOpen) return;
    apiFetch<{ parts?: Array<{ id?: number; name: string; code?: string; quantity?: number; min_stock?: number; address_code?: string; compatible_models?: string }> }>('/api/oficina/parts')
      .then((res) => {
        if (Array.isArray(res?.parts)) setWarehouseParts(res.parts);
      })
      .catch(() => {
        // fallback to catalog/config parts when warehouse parts table is not yet populated
      });
  }, [partsDrawerOpen]);

  const availablePartsList = useMemo(() => {
    const customCatParts = (catalogs || [])
      .filter((c) => c.catalog_type === 'OFICINA_PECAS' && c.is_active)
      .map((c) => c.name);
    const currentSelected = formData?.pecasSelecionadas || [];
    return Array.from(new Set([...CHECKLIST_PARTS, ...customCatParts, ...currentSelected]));
  }, [catalogs, formData?.pecasSelecionadas]);

  const filteredPartsForSheet = useMemo(() => {
    const q = partSearch.trim().toLowerCase();
    if (!q) return availablePartsList;
    return availablePartsList.filter((p) => p.toLowerCase().includes(q));
  }, [availablePartsList, partSearch]);

  const matchesSearchTerm = useCallback((item: UnifiedTechItem, q: string) => {
    if (!q) return true;
    const qDigits = q.replace(/\D/g, '');
    const rgDigits = item.rg.replace(/\D/g, '');
    const schedIso = String(item.order?.prioridadeDiaData || '').trim();
    const schedBr = schedIso ? formatIsoDateBr(schedIso) : '';
    return (
      item.rg.toLowerCase().includes(q) ||
      (qDigits.length >= 3 && rgDigits.includes(qDigits)) ||
      item.etiqueta.toLowerCase().includes(q) ||
      item.osNumber.toLowerCase().includes(q) ||
      (item.order?.osOrcamento || '').toLowerCase().includes(q) ||
      (item.order?.osReprocesso || '').toLowerCase().includes(q) ||
      item.cdd.toLowerCase().includes(q) ||
      item.marca.toLowerCase().includes(q) ||
      item.modelo.toLowerCase().includes(q) ||
      item.parecer.toLowerCase().includes(q) ||
      item.situacao.toLowerCase().includes(q) ||
      item.resumoPecas.toLowerCase().includes(q) ||
      item.observacoes.toLowerCase().includes(q) ||
      (item.order?.statusOS || '').toLowerCase().includes(q) ||
      (item.order?.tecnicoResponsavel || '').toLowerCase().includes(q) ||
      (item.order?.avaliadoPor || '').toLowerCase().includes(q) ||
      (item.order?.prioridadeTecnicoObs || '').toLowerCase().includes(q) ||
      (item.order?.prioridadeTecnicoNome || '').toLowerCase().includes(q) ||
      (item.order?.bloqueadoMotivo || '').toLowerCase().includes(q) ||
      (schedIso ? schedIso.toLowerCase().includes(q) : false) ||
      (schedBr ? schedBr.toLowerCase().includes(q) : false) ||
      (item.order && isTechPriorityOrder(item.order)
        ? getTechPrioritySealMeta(item.order).label.toLowerCase().includes(q)
        : false) ||
      item.oficinaAnexos.some((a) => a.fileName.toLowerCase().includes(q) || a.slotShortLabel.toLowerCase().includes(q)) ||
      item.stockAnexos.some((s) => s.original_name.toLowerCase().includes(q))
    );
  }, []);

  // Índice global de pesquisa: todas as OS (abertas, conferência, conferidas, bloqueadas, antigas e concluídas) + Estoque Manutenção sem OS aberta
  const allGlobalSearchItems = useMemo<UnifiedTechItem[]>(() => {
    const list: UnifiedTechItem[] = orders.map(mapOrderToUnifiedItem);
    const nonCompletedOrderRgs = new Set<string>();
    for (const o of orders) {
      if (isOrderCompleted(o)) continue;
      const k = normRgKey(o.rg || '');
      if (k) nonCompletedOrderRgs.add(k);
    }
    for (const eq of allStockMaint) {
      const k = normRgKey(eq.rg || '');
      if (k && nonCompletedOrderRgs.has(k)) continue;
      const oficinaAnexos = resolveOficinaAttachments(undefined, eq.rg, []);
      const stockAnexos = resolveStockAttachments(eq.rg);
      list.push({
        key: `stock-${eq.rg}`,
        rg: eq.rg || '',
        etiqueta: eq.etiqueta || '',
        cdd: eq.cdd || '',
        marca: eq.logomarca || '',
        modelo: eq.modelo || '',
        osNumber: '',
        situacao: 'EM MANUTENÇÃO (ESTOQUE)',
        parecer: eq.tag_comment || 'AGUARDANDO AVALIAÇÃO TÉCNICA',
        observacoes: eq.tag_comment || '',
        isStockOnly: true,
        stockEq: eq,
        oficinaAnexos,
        stockAnexos,
        attachmentsCount: oficinaAnexos.length + stockAnexos.length,
        updatedAt: eq.updated_at || eq.data_estoque || '',
        checklistDone: oficinaAnexos.some((a) => a.slot === 'CHECKLIST'),
        touched: false,
        pecasCount: 0,
        resumoPecas: '',
        sucataMotivos: [],
      });
    }
    return list;
  }, [orders, allStockMaint, mapOrderToUnifiedItem, resolveOficinaAttachments, resolveStockAttachments]);

  const unifiedList = useMemo<UnifiedTechItem[]>(() => {
    const q = search.trim().toLowerCase();

    // Pesquisa Global: ignora filtro/aba/data atual e busca em toda a oficina (abertas, bloqueadas, antigas, concluídas e estoque manut.)
    if (q) {
      const matches = allGlobalSearchItems.filter((item) => matchesSearchTerm(item, q));
      return [...matches].sort((a, b) => {
        const aComp = a.order && isOrderCompleted(a.order) ? 1 : 0;
        const bComp = b.order && isOrderCompleted(b.order) ? 1 : 0;
        if (aComp !== bComp) return aComp - bComp;

        const aDay = a.order && isPriorityOfToday(a.order, selectedDemandDate) ? 0 : 1;
        const bDay = b.order && isPriorityOfToday(b.order, selectedDemandDate) ? 0 : 1;
        if (aDay !== bDay) return aDay - bDay;

        if (a.order && b.order) return compareOrdersByPriorityAndAge(a.order, b.order);
        if (a.order && !b.order) return -1;
        if (!a.order && b.order) return 1;
        return a.updatedAt.localeCompare(b.updatedAt);
      });
    }

    if (filterMode === 'CONCLUIDAS') {
      return [...completedItems].sort((a, b) => {
        const aReq = a.order && hasReopenRequest(a.order) ? 0 : 1;
        const bReq = b.order && hasReopenRequest(b.order) ? 0 : 1;
        if (aReq !== bReq) return aReq - bReq;
        if (a.order && b.order) return compareOrdersByPriorityAndAge(a.order, b.order);
        return a.updatedAt.localeCompare(b.updatedAt);
      });
    }

    if (filterMode === 'ENVIADAS_HIST') {
      const techConcluded = baseItems.filter(
        (item) =>
          item.order &&
          !isOrderBlocked(item.order) &&
          (isOrderAwaitingConference(item.order) || isOrderChecked(item.order))
      );
      return [...techConcluded, ...completedItems].sort((a, b) => {
        const rank = (it: UnifiedTechItem) => {
          if (!it.order) return 3;
          if (isOrderAwaitingConference(it.order)) return 0;
          if (isOrderChecked(it.order) && !isOrderCompleted(it.order)) return 1;
          return 2;
        };
        const rDiff = rank(a) - rank(b);
        if (rDiff !== 0) return rDiff;
        if (a.order && b.order) return compareOrdersByPriorityAndAge(a.order, b.order);
        return a.updatedAt.localeCompare(b.updatedAt);
      });
    }

    const filtered = baseItems.filter((item) => {
      if (
        filterMode === 'TODOS' &&
        item.order &&
        (isOrderBlocked(item.order) ||
          isOrderAwaitingConference(item.order) ||
          isOrderChecked(item.order))
      ) {
        return false;
      }
      if (filterMode === 'PRIORIDADES_DIA' && !isDailyPriorityItem(item)) return false;
      if (filterMode === 'URGENTES' && !isUrgentItem(item)) return false;
      if (filterMode === 'FILA_SERVICOS' && !isServiceQueueItem(item)) return false;
      if (filterMode === 'AGUARDANDO_ADM' && !isWaitingAdmOrPartItem(item)) return false;
      if (filterMode === 'AGUARDANDO_PECA' && !isWaitingPartItem(item)) return false;
      if (filterMode === 'DEVOLVIDAS_ADM' && !isReturnedToAdmItem(item)) return false;
      if (filterMode === 'FAZER_AGORA' && !isDoNowItem(item)) return false;
      if (filterMode === 'EM_ANDAMENTO' && !isInProgressItem(item)) return false;
      if (filterMode === 'PARADAS_ENVIADAS' && !isPausedOrSentItem(item)) return false;
      if (filterMode === 'BLOQUEADAS' && !(item.order && isOrderBlocked(item.order))) return false;
      if (
        filterMode === 'CONFERIDAS' &&
        !(
          item.order &&
          !isOrderBlocked(item.order) &&
          !isOrderAwaitingConference(item.order) &&
          isOrderChecked(item.order)
        )
      ) {
        return false;
      }
      if (filterMode === 'PRIORIDADES' && !isPriorityForCurrentView(item)) return false;
      if (filterMode === 'MINHAS_OS' && !isAssignedToCurrentTech(item)) return false;
      if (
        filterMode === 'AGUARDANDO_CONF' &&
        !(item.order && !isOrderBlocked(item.order) && isOrderAwaitingConference(item.order))
      ) {
        return false;
      }
      if (filterMode === 'PARADAS' && !(item.order && isOrderPaused(item.order))) return false;
      if (filterMode === 'COM_OS' && item.isStockOnly) return false;
      if (filterMode === 'SEM_OS' && !item.isStockOnly) return false;
      if (filterMode === 'AVALIADO' && !item.touched) return false;
      if (filterMode === 'PENDENTES' && item.touched) return false;
      if (filterMode === 'CHECKLIST_FEITO' && !item.checklistDone) return false;
      if (stageFilter !== 'ALL') {
        if (!item.order || resolveOrderOperationalStage(item.order) !== stageFilter) return false;
      }
      return true;
    });

    // Demanda do dia selecionado, Devolvidas, Peça Liberada e Urgentes primeiro; depois idade
    return [...filtered].sort((a, b) => {
      const aDay = a.order && isPriorityOfToday(a.order, selectedDemandDate) ? 0 : 1;
      const bDay = b.order && isPriorityOfToday(b.order, selectedDemandDate) ? 0 : 1;
      if (aDay !== bDay) return aDay - bDay;

      const aReturned = a.order?.devolvidoAoTecnicoMotivo && !isOrderLockedForTechnician(a.order) ? 0 : 1;
      const bReturned = b.order?.devolvidoAoTecnicoMotivo && !isOrderLockedForTechnician(b.order) ? 0 : 1;
      if (aReturned !== bReturned) return aReturned - bReturned;

      const aPartReleased = a.order?.pecaLiberadaNome && !isOrderPaused(a.order) && !isOrderLockedForTechnician(a.order) ? 0 : 1;
      const bPartReleased = b.order?.pecaLiberadaNome && !isOrderPaused(b.order) && !isOrderLockedForTechnician(b.order) ? 0 : 1;
      if (aPartReleased !== bPartReleased) return aPartReleased - bPartReleased;

      const aTechPrio = a.order && (a.order.prioridade === 'URGENTE' || isTechPriorityOrder(a.order)) ? 0 : 1;
      const bTechPrio = b.order && (b.order.prioridade === 'URGENTE' || isTechPriorityOrder(b.order)) ? 0 : 1;
      if (aTechPrio !== bTechPrio) return aTechPrio - bTechPrio;

      if (a.order && b.order) {
        return compareOrdersByPriorityAndAge(a.order, b.order);
      }
      if (a.order && !b.order) return -1;
      if (!a.order && b.order) return 1;
      return a.updatedAt.localeCompare(b.updatedAt);
    });
  }, [
    allGlobalSearchItems,
    baseItems,
    completedItems,
    search,
    selectedDemandDate,
    filterMode,
    stageFilter,
    matchesSearchTerm,
    isDailyPriorityItem,
    isUrgentItem,
    isServiceQueueItem,
    isWaitingAdmOrPartItem,
    isWaitingPartItem,
    isReturnedToAdmItem,
    isDoNowItem,
    isInProgressItem,
    isPausedOrSentItem,
    isPriorityForCurrentView,
    isAssignedToCurrentTech,
  ]);

  const handleStartBench = useCallback(
    async (e: React.MouseEvent, order: ServiceOrder) => {
      e.stopPropagation();
      if (isRestrictedTech && isOrderLockedForTechnician(order)) {
        setToastMsg(
          isOrderBlocked(order)
            ? `OS bloqueada pela Oficina: ${order.bloqueadoMotivo || 'Sem motivo informado'}`
            : 'OS bloqueada após conclusão/conferência. Solicite reabertura se precisar ajustar.'
        );
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }
      if (startingBenchId) return;
      setStartingBenchId(order.id);
      try {
        const res = await startOrderBenchOnServer(order.id);
        if (!res.ok || !res.order) {
          setToastMsg(res.error || 'Não foi possível iniciar a bancada agora.');
          return;
        }
        onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
        setToastMsg(`Bancada iniciada no RG ${order.rg}! Escritório atualizado.`);
      } finally {
        setStartingBenchId(null);
      }
    },
    [isRestrictedTech, startingBenchId, onSaveOrder]
  );

  const handleOpenItem = (item: UnifiedTechItem) => {
    setPartSearch('');
    setParecerError('');
    setFinishError('');
    const srcMap: Partial<Record<AttachmentSlotKey, string>> = {};
    for (const a of item.oficinaAnexos) {
      if (a.sourceOrderId) srcMap[a.slot] = a.sourceOrderId;
    }
    setSlotSourceOrderIds(srcMap);

    let openedOrderId = '';
    const openedRg = item.rg;

    if (item.order) {
      openedOrderId = item.order.id;
      setFormData({
        ...item.order,
        anexos: item.oficinaAnexos.map(({ sourceOrderId: _s, slotShortLabel: _l, ...meta }) => meta),
        pecasSelecionadas: [...(item.order.pecasSelecionadas || [])],
        pecasQuantidades: { ...(item.order.pecasQuantidades || {}) },
        checklistPdfData: { ...(item.order.checklistPdfData || {}) },
      });
      setOriginalOs(item.order.osOrcamento || '');
      setSelectedItem({ order: item.order });
    } else if (item.stockEq) {
      openedOrderId = `os-${Date.now()}`;
      const newOrd: ServiceOrder = {
        ...getStockOrderFields(item.stockEq),
        id: openedOrderId,
        dataAvaliacao: item.stockEq.data_estoque || getTodayFormatted(),
        dataFinalizacao: '',
        parecerTecnico: item.stockEq.tag_comment || '',
        statusChecklist: 'PENDENTE',
        osReprocesso: '',
        statusOS: 'PENDENTE',
        pecasObservacao: '',
        pecasSelecionadas: [],
        pecasQuantidades: {},
        resumoPecas: '',
        situacaoAtual: 'PENDENTE',
        anexos: item.oficinaAnexos.map(({ sourceOrderId: _s, slotShortLabel: _l, ...meta }) => meta),
        tecnicoResponsavel: user.full_name,
        checklistTecnico: [],
        temperaturaFinal: '',
        avaliado: false,
        concluidoManual: false,
        checklistPdfData: {
          fabricante: config.checklistPdfConfig?.fabricanteDefault || '',
          tipoPorta: config.checklistPdfConfig?.tipoPortaDefault || '',
        },
        historico: [{ at: getNowTimestampPtBr(), action: `Atendido no celular por ${user.full_name}` }],
        estoqueBaixado: [],
      };
      setFormData(newOrd);
      setOriginalOs('');
      setSelectedItem({ stockEq: item.stockEq });
    }

    // Fetch freshest attachments for this order/RG from server so desktop uploads appear immediately
    void refreshAttachmentLists({ orderId: item.order?.id, rg: openedRg }).then((bundle) => {
      if (bundle.attachments.length === 0) return;
      const merged = resolveOficinaAttachments(
        item.order?.id || openedOrderId,
        openedRg,
        item.oficinaAnexos,
        item.order?.integratedSources,
        bundle.attachments
      );
      const nextSrcMap: Partial<Record<AttachmentSlotKey, string>> = {};
      for (const a of merged) {
        if (a.sourceOrderId) nextSrcMap[a.slot] = a.sourceOrderId;
      }
      setSlotSourceOrderIds((prev) => ({ ...prev, ...nextSrcMap }));
      setFormData((prev) => {
        if (!prev || normRgKey(prev.rg) !== normRgKey(openedRg)) return prev;
        return {
          ...prev,
          anexos: merged.map(({ sourceOrderId: _s, slotShortLabel: _l, ...meta }) => meta),
        };
      });
    });
  };

  const togglePartSelection = (partName: string) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const selected = prev.pecasSelecionadas || [];
      const qtyMap = { ...(prev.pecasQuantidades || {}) };
      const exists = selected.includes(partName);
      const nextSelected = exists
        ? selected.filter((p) => p !== partName)
        : [...selected, partName];
      if (exists) {
        delete qtyMap[partName];
      } else {
        qtyMap[partName] = Math.max(1, qtyMap[partName] || 1);
      }
      return {
        ...prev,
        pecasSelecionadas: nextSelected,
        pecasQuantidades: qtyMap,
        resumoPecas: formatPartsSummaryWithQuantities(nextSelected, qtyMap),
      };
    });
  };

  const changePartQuantity = (partName: string, delta: number) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const selected = prev.pecasSelecionadas || [];
      const qtyMap = { ...(prev.pecasQuantidades || {}) };
      const cur = Math.max(1, qtyMap[partName] || 1);
      const nextQty = cur + delta;
      let nextSelected = selected;
      if (nextQty <= 0) {
        nextSelected = selected.filter((p) => p !== partName);
        delete qtyMap[partName];
      } else {
        if (!selected.includes(partName)) nextSelected = [...selected, partName];
        qtyMap[partName] = nextQty;
      }
      return {
        ...prev,
        pecasSelecionadas: nextSelected,
        pecasQuantidades: qtyMap,
        resumoPecas: formatPartsSummaryWithQuantities(nextSelected, qtyMap),
      };
    });
  };

  const toggleSucataMotivo = (motivo: SucataMotivo) => {
    setFormData((prev) => {
      if (!prev) return prev;
      const curPdf = prev.checklistPdfData || {};
      const curMotivos = Array.isArray(curPdf.sucataMotivos) ? curPdf.sucataMotivos : [];
      const exists = curMotivos.includes(motivo);
      const nextMotivos = exists
        ? curMotivos.filter((m) => m !== motivo)
        : [...curMotivos, motivo];
      return {
        ...prev,
        checklistPdfData: {
          ...curPdf,
          sucataMotivos: nextMotivos,
        },
      };
    });
  };

  const applyScannedCode = useCallback(
    (rawCode: string) => {
      const parsed = parseScannedQrPayload(rawCode.trim());
      const target = (parsed.rg || rawCode.trim()).trim();
      if (!target) return;
      playScannerTone('valid');
      setSearch(target);
      stopScanCamera();
      setIsScannerOpen(false);
      setScanRgInput('');

      const targetNorm = normRgKey(target);
      const targetUpper = target.toUpperCase();
      const matchesExact = (i: UnifiedTechItem) =>
        (targetNorm.length > 0 && normRgKey(i.rg) === targetNorm) ||
        i.rg.trim().toUpperCase() === targetUpper ||
        (i.etiqueta.trim().length > 0 && i.etiqueta.trim().toUpperCase() === targetUpper);
      const exact =
        baseItems.find(matchesExact) ||
        completedItems.find(matchesExact) ||
        allGlobalSearchItems.find(matchesExact);
      if (exact) {
        if (exact.order && isOrderCompleted(exact.order)) {
          selectFilterMode('CONCLUIDAS');
        }
        handleOpenItem(exact);
      }
    },
    [baseItems, completedItems, allGlobalSearchItems, selectFilterMode, stopScanCamera]
  );

  const startScanCamera = async () => {
    unlockScannerAudio();
    stopScanCamera();
    setCameraErr('');
    if (!isLiveCameraSupported()) {
      scanNativePhotoRef.current?.click();
      return;
    }
    try {
      setCameraActive(true);
      // Wait a short tick so <video> is visible before binding the media stream
      await new Promise((r) => setTimeout(r, 40));
      const videoEl = scanVideoRef.current;
      if (!videoEl) {
        throw new Error('Elemento de vídeo não encontrado. Tente novamente.');
      }
      const hints = new Map();
      hints.set(DecodeHintType.TRY_HARDER, true);
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.ITF,
        BarcodeFormat.QR_CODE,
      ]);
      const reader = new BrowserMultiFormatReader(hints);
      const controls = await reader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        },
        videoEl,
        (result) => {
          if (!result) return;
          const txt = result.getText().trim();
          if (txt) applyScannedCode(txt);
        }
      );
      scanControlsRef.current = controls;
      await applyCameraAutoFocus(videoEl);
    } catch (err) {
      stopScanCamera();
      setCameraErr(
        err instanceof Error
          ? `${err.message} — Você também pode usar "Tirar Foto (Câmera do Celular)" abaixo.`
          : 'Não foi possível abrir a câmera ao vivo. Use "Tirar Foto (Câmera do Celular)".'
      );
    }
  };

  const handleOcrCapture = async () => {
    if (!scanVideoRef.current || !scanCanvasRef.current) return;
    unlockScannerAudio();
    setOcrBusy(true);
    setCameraErr('');
    try {
      const knownRgs = baseItems.map((i) => i.rg).filter(Boolean);
      const res = await recognizeRgFromVideo(scanVideoRef.current, scanCanvasRef.current, 1.3, knownRgs);
      if (!res.best) {
        playScannerTone('not_found');
        setCameraErr('Nenhum RG válido na faixa verde (gás/voltagem ignorados). Aproxime só do RG e tente de novo.');
      } else {
        applyScannedCode(res.best);
      }
    } catch (err) {
      playScannerTone('not_found');
      setCameraErr(err instanceof Error ? err.message : 'Falha na leitura OCR.');
    } finally {
      setOcrBusy(false);
    }
  };

  const handleScanNativePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    unlockScannerAudio();
    setOcrBusy(true);
    setCameraErr('');
    try {
      const knownRgs = baseItems.map((i) => i.rg).filter(Boolean);
      const res = await decodeCodeOrRgFromImageFile(file, { knownRgs });
      if (!res.code) {
        playScannerTone('not_found');
        setCameraErr('Não foi possível ler barras, QR ou RG na foto. Aproxime mais da etiqueta do RG.');
      } else {
        applyScannedCode(res.rawCode || res.code);
      }
    } catch (err) {
      playScannerTone('not_found');
      setCameraErr(err instanceof Error ? err.message : 'Falha ao ler a foto.');
    } finally {
      setOcrBusy(false);
    }
  };

  const isBlockedByOffice = Boolean(formData && isOrderBlocked(formData));
  const isWaitingTrocaPeca = Boolean(formData && isOrderWaitingTrocaPecaApproval(formData));
  const isUnauthorizedForTech = Boolean(
    isRestrictedTech &&
      formData &&
      !selectedItem?.stockEq &&
      !isBlockedByOffice &&
      !isOrderCompleted(formData) &&
      !isOrderAwaitingConference(formData) &&
      !isOrderChecked(formData) &&
      !isWaitingTrocaPeca &&
      !isOrderAuthorizedForTechnician(formData)
  );

  const isLockedForCurrentUser = Boolean(
    isRestrictedTech &&
      formData &&
      (isOrderLockedForTechnician(formData) || isWaitingTrocaPeca || isUnauthorizedForTech)
  );

  const ensureOrderEditable = (): boolean => {
    if (isRestrictedTech && formData && isLockedForCurrentUser) {
      const msg = isOrderBlocked(formData)
        ? `OS bloqueada pela Oficina (${formData.bloqueadoMotivo || 'Sem motivo'}). Nenhuma alteração permitida.`
        : isWaitingTrocaPeca
        ? 'OS com parecer TROCA DE PEÇA está aguardando aprovação do ADM.'
        : isUnauthorizedForTech
        ? 'OS disponível somente para consulta. Use "Pedir Liberação ao ADM" para iniciar o serviço.'
        : 'OS bloqueada após conclusão/conferência. Use "Pedir Reabertura da OS" para solicitar devolução ao ADM.';
      setToastMsg(msg);
      playScannerTone('not_found');
      setTimeout(() => setToastMsg(''), 3500);
      return false;
    }
    return true;
  };

  const handleAttachCameraOrGallery = async (slot: AttachmentSlotKey, file: File | null) => {
    if (!file || !formData || uploadingSlot) return;
    if (!ensureOrderEditable()) return;
    const techPerms = config.technicianPermissions || DEFAULT_TECHNICIAN_PERMISSIONS;
    if (!techPerms.canUploadPhotos) {
      setToastMsg('Permissão negada: Envio de fotos desativado pelo administrador.');
      setTimeout(() => setToastMsg(''), 3000);
      return;
    }
    setUploadingSlot(slot);
    try {
      const altIds = Array.from(
        new Set((formData.integratedSources || []).map((s) => s.id).filter(Boolean))
      );
      const initialFileName = buildAttachmentFileName(formData, slot, file.name);
      const saveRes = await saveAttachmentFile(
        formData.id,
        slot,
        initialFileName,
        file,
        formData.rg,
        altIds
      );

      const finalUploadedAt = saveRes.uploadedAt || new Date().toISOString();
      const newMeta: OrderAttachmentMeta = {
        slot,
        fileName: saveRes.fileName,
        originalName: file.name,
        mimeType: saveRes.mimeType || 'image/jpeg',
        size: saveRes.size,
        uploadedAt: finalUploadedAt,
        pendingSync: !saveRes.serverSynced,
        ...(saveRes.serverSynced ? {} : { syncError: saveRes.serverError || 'Sem resposta do servidor.' }),
      };

      setFormData((prev) => {
        if (!prev) return prev;
        const filtered = (prev.anexos || []).filter((a) => a.slot !== slot);
        return { ...prev, anexos: [...filtered, newMeta] };
      });

      setSlotSourceOrderIds((prev) => ({ ...prev, [slot]: formData.id }));
      if (saveRes.serverSynced) {
        setLiveServerAttachments((prev) => {
          const filtered = prev.filter(
            (item) => !(item.slot === slot && item.order_id === formData.id)
          );
          return [
            {
              order_id: formData.id,
              slot,
              file_name: saveRes.fileName,
              mime_type: saveRes.mimeType || 'image/jpeg',
              size_bytes: saveRes.size,
              uploaded_at: finalUploadedAt,
              rg: formData.rg || '',
              uploaded_by: user.full_name,
            },
            ...filtered,
          ];
        });
        void refreshAttachmentLists({ orderId: formData.id, rg: formData.rg });
        playScannerTone('valid');
        setToastMsg(`Foto "${saveRes.fileName}" salva e sincronizada (${(saveRes.size / 1024).toFixed(0)} KB)!`);
        setTimeout(() => setToastMsg(''), 3000);
      } else {
        playScannerTone('not_found');
        setToastMsg(
          `Atenção: foto NÃO foi para o servidor (${saveRes.serverError || 'sem conexão'}). Ficou salva só neste aparelho — toque em Reenviar!`
        );
        setTimeout(() => setToastMsg(''), 5500);
      }
    } catch (err) {
      playScannerTone('not_found');
      setToastMsg(err instanceof Error ? err.message : 'Erro ao comprimir e salvar foto.');
      setTimeout(() => setToastMsg(''), 4500);
    } finally {
      setUploadingSlot(null);
    }
  };

  const handlePreviewSlotPhoto = async (slot: AttachmentSlotKey, label: string, meta: OrderAttachmentMeta) => {
    if (!formData) return;
    setLoadingPreviewSlot(slot);
    try {
      const targetOrderId = slotSourceOrderIds[slot] || formData.id;
      const altIds = Array.from(
        new Set([
          formData.id,
          ...((formData.integratedSources || []).map((s) => s.id).filter(Boolean)),
        ].filter((id) => id && id !== targetOrderId))
      );
      const rec = await getAttachmentFile(targetOrderId, slot, formData.rg, altIds, {
        expectedUploadedAt: meta.uploadedAt,
        expectedFileName: meta.fileName,
      });
      if (!rec?.blob || rec.blob.size === 0) {
        setToastMsg('Imagem não encontrada no servidor nem neste aparelho.');
        setTimeout(() => setToastMsg(''), 3000);
        return;
      }
      openPreviewBlob(
        rec.blob,
        meta.fileName || rec.fileName || `${slot}.jpg`,
        label,
        meta.mimeType || rec.mimeType,
        `slot:${slot}`
      );
    } catch {
      setToastMsg('Não foi possível abrir a imagem.');
      setTimeout(() => setToastMsg(''), 3000);
    } finally {
      setLoadingPreviewSlot(null);
    }
  };

  const handlePreviewStockAttachment = async (att: StockAttachmentListItem) => {
    const loadKey = `stock-${att.id}`;
    setLoadingPreviewSlot(loadKey);
    try {
      const res = await fetchStockAttachmentBlob(att.id, att.original_name, att.mime_type);
      if (!res) {
        setToastMsg('Arquivo do estoque não encontrado no servidor.');
        setTimeout(() => setToastMsg(''), 3000);
        return;
      }
      openPreviewBlob(
        res.blob,
        res.fileName,
        `Estoque · ${att.category || 'Anexo'}`,
        res.mimeType,
        `stock:${att.id}`
      );
    } catch {
      setToastMsg('Não foi possível abrir o anexo do estoque.');
      setTimeout(() => setToastMsg(''), 3000);
    } finally {
      setLoadingPreviewSlot(null);
    }
  };

  // Lista completa de anexos da OS aberta para navegação Próxima / Anterior no visualizador
  const currentOrderGallery = useMemo(() => {
    if (!formData) return [] as Array<{ key: string; kind: 'slot' | 'stock'; label: string; slot?: AttachmentSlotKey; meta?: OrderAttachmentMeta; stockAtt?: StockAttachmentListItem }>;
    const list: Array<{ key: string; kind: 'slot' | 'stock'; label: string; slot?: AttachmentSlotKey; meta?: OrderAttachmentMeta; stockAtt?: StockAttachmentListItem }> = [];
    for (const slotDef of ATTACHMENT_SLOTS) {
      const meta = (formData.anexos || []).find((a) => a.slot === slotDef.key);
      if (meta) {
        list.push({ key: `slot:${slotDef.key}`, kind: 'slot', label: slotDef.label, slot: slotDef.key, meta });
      }
    }
    const stockAtts = resolveStockAttachments(formData.rg);
    for (const st of stockAtts) {
      list.push({ key: `stock:${st.id}`, kind: 'stock', label: `Estoque · ${st.category || 'Anexo'}`, stockAtt: st });
    }
    return list;
  }, [formData, resolveStockAttachments]);

  const previewGalleryIndex = useMemo(() => {
    if (!previewPhoto?.key) return -1;
    return currentOrderGallery.findIndex((g) => g.key === previewPhoto.key);
  }, [currentOrderGallery, previewPhoto]);

  const navigatePreviewGallery = useCallback(
    (delta: -1 | 1) => {
      if (currentOrderGallery.length <= 1 || previewGalleryIndex < 0) return;
      const nextIdx = (previewGalleryIndex + delta + currentOrderGallery.length) % currentOrderGallery.length;
      const target = currentOrderGallery[nextIdx];
      if (!target) return;
      if (target.kind === 'slot' && target.slot && target.meta) {
        void handlePreviewSlotPhoto(target.slot, target.label, target.meta);
      } else if (target.kind === 'stock' && target.stockAtt) {
        void handlePreviewStockAttachment(target.stockAtt);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentOrderGallery, previewGalleryIndex]
  );

  useEffect(() => {
    if (!previewPhoto || currentOrderGallery.length <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        navigatePreviewGallery(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        navigatePreviewGallery(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewPhoto, currentOrderGallery.length, navigatePreviewGallery]);

  const handleRemoveSlotPhoto = async (slot: AttachmentSlotKey) => {
    if (!formData || uploadingSlot) return;
    if (!ensureOrderEditable()) return;
    const techPerms = config.technicianPermissions || DEFAULT_TECHNICIAN_PERMISSIONS;
    if (!techPerms.canDeletePhotos) {
      setToastMsg('Permissão negada: Exclusão de fotos desativada pelo administrador.');
      setTimeout(() => setToastMsg(''), 3000);
      return;
    }
    try {
      const slotOwnerId = slotSourceOrderIds[slot];
      const integratedIds = Array.from(
        new Set((formData.integratedSources || []).map((s) => s.id).filter(Boolean))
      );
      if (slotOwnerId && slotOwnerId !== formData.id && !integratedIds.includes(slotOwnerId)) {
        setToastMsg('Esta foto pertence ao histórico de outra OS deste RG e não pode ser apagada por aqui. Para substituir nesta OS, envie uma nova foto.');
        setTimeout(() => setToastMsg(''), 4000);
        return;
      }
      await deleteAttachmentFile(formData.id, slot, '', integratedIds);
      setSlotSourceOrderIds((prev) => {
        const next = { ...prev };
        delete next[slot];
        return next;
      });
      setLiveServerAttachments((prev) =>
        prev.filter(
          (item) =>
            !(
              item.slot === slot &&
              (item.order_id === formData.id || integratedIds.includes(item.order_id))
            )
        )
      );
      setFormData((prev) => {
        if (!prev) return prev;
        return { ...prev, anexos: (prev.anexos || []).filter((a) => a.slot !== slot) };
      });
      setToastMsg('Foto removida.');
      setTimeout(() => setToastMsg(''), 2500);
    } catch {
      setToastMsg('Erro ao remover foto.');
      setTimeout(() => setToastMsg(''), 2500);
    }
  };

  const focusParecerInput = useCallback(() => {
    const el = parecerInputRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }, 260);
  }, []);

  const validateParecerBeforeSave = (): boolean => {
    if (!formData) return false;
    if (isParecerEmpty(formData.parecerTecnico)) {
      const msg = 'Obrigatório: marque ou digite o Parecer Técnico (pode ser "EM ANÁLISE") antes de finalizar.';
      setParecerError(msg);
      showToast(msg, 4500);
      playScannerTone('not_found');
      focusParecerInput();
      return false;
    }
    setParecerError('');
    return true;
  };

  const handleSaveModal = async (forceConclude = false) => {
    if (!formData) return;
    if (!ensureOrderEditable()) return;
    if (!forceConclude || isRestrictedTech) {
      if (!validateParecerBeforeSave()) return;
    }
    const wasReturned = Boolean(formData.devolvidoAoTecnicoMotivo);
    setSaving(true);
    try {
      const nowStamp = getNowTimestampPtBr();
      const currentOs = isRestrictedTech ? originalOs : (formData.osOrcamento || '').trim();
      const normalizedParts = formData.pecasSelecionadas || [];
      const normalizedQty = formData.pecasQuantidades || {};
      const formattedParts =
        normalizedParts.length > 0
          ? formatPartsSummaryWithQuantities(normalizedParts, normalizedQty)
          : formData.resumoPecas || '';

      const sucataMotivos = Array.isArray(formData.checklistPdfData?.sucataMotivos)
        ? formData.checklistPdfData!.sucataMotivos!
        : [];
      const isSucataFlag =
        normalizedParts.includes('SUCATA (NÃO ENVIA PEÇA)') || sucataMotivos.length > 0;

      const evaluatorAllowed = canRoleEvaluateOrder(user.role);
      const evaluatorName =
        (formData.tecnicoResponsavel || '').trim() || user.full_name;
      const touchParts = [
        formData.parecerTecnico ? `Parecer: ${formData.parecerTecnico}` : '',
        normalizedParts.length > 0 ? `${normalizedParts.length} peça(s)` : '',
        formData.checklistPdfData?.tipoPorta
          ? `Porta: ${formData.checklistPdfData.tipoPorta}`
          : '',
        formData.checklistPdfData?.fabricante
          ? `Fab: ${formData.checklistPdfData.fabricante}`
          : '',
        isSucataFlag
          ? `Sucata${sucataMotivos.length > 0 ? ` (${sucataMotivos.join(', ')})` : ''}`
          : '',
        formData.statusChecklist === 'CHECKLIST FEITO' ? 'Checklist Feito' : '',
        formData.temperaturaFinal ? `Temp: ${formData.temperaturaFinal}` : '',
      ].filter(Boolean);
      const touchSummary = touchParts.join(' · ') || 'Atualização técnica salva';

      let updatedOrder: ServiceOrder = {
        ...formData,
        osOrcamento: isRestrictedTech ? originalOs : formData.osOrcamento,
        tecnicoResponsavel: evaluatorAllowed ? evaluatorName : formData.tecnicoResponsavel || '',
        pecasSelecionadas: normalizedParts,
        pecasQuantidades: normalizedQty,
        resumoPecas: formattedParts,
        ...(isRestrictedTech || wasReturned
          ? {
              devolvidoAoTecnicoPor: '',
              devolvidoAoTecnicoEm: '',
              devolvidoAoTecnicoMotivo: '',
              solicitacaoReabertura: false,
              solicitacaoReaberturaPor: '',
              solicitacaoReaberturaEm: '',
              solicitacaoReaberturaMotivo: '',
            }
          : {}),
        checklistPdfData: evaluatorAllowed
          ? {
              ...(formData.checklistPdfData || {}),
              tecnicoAvaliador:
                (formData.checklistPdfData?.tecnicoAvaliador || '').trim() || evaluatorName,
            }
          : formData.checklistPdfData,
        ...(evaluatorAllowed
          ? {
              avaliado: true,
              avaliadoPor: user.full_name,
              avaliadoEm: nowStamp,
              avaliadoPorPerfil: 'TECNICO',
              avaliadoResumo: touchSummary,
              lastTouchedBy: user.full_name,
              lastTouchedAt: nowStamp,
              lastTouchedSummary: touchSummary,
            }
          : {
              auditadoPor: user.full_name,
              auditadoEm: nowStamp,
              auditadoPorPerfil: user.role,
              auditadoResumo: touchSummary,
            }),
      };

      if (forceConclude && !isRestrictedTech) {
        updatedOrder.situacaoAtual = 'ENCERRADO';
        updatedOrder.statusOS = 'ENCERRADO';
        updatedOrder.dataFinalizacao = updatedOrder.dataFinalizacao || getTodayFormatted();
        updatedOrder.concluidoManual = true;
        updatedOrder.concluidoEm = nowStamp;
        updatedOrder.concluidoPor = user.full_name;
        updatedOrder.customTabId = '';
        updatedOrder.pinnedTabId = 'completed';
      } else if (updatedOrder.trocaPecaAprovacaoStatus === 'AGUARDANDO_ADM' || isRestrictedTech) {
        updatedOrder.customTabId = '';
        updatedOrder.pinnedTabId = 'tech_bench';
      }

      if (!isRestrictedTech && currentOs && currentOs !== originalOs) {
        await renameOrderAttachmentsLocally(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        await updateServerOsNumber(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        updatedOrder = {
          ...updatedOrder,
          anexos: (updatedOrder.anexos || []).map((a) => ({
            ...a,
            fileName: buildAttachmentFileName(updatedOrder, a.slot, a.fileName),
          })),
          historico: [
            ...(updatedOrder.historico || []),
            {
              at: nowStamp,
              action: 'OS Orçamento alterada',
              detail: `De "${originalOs || '(sem OS)'}" para "${currentOs}" por ${user.full_name}`,
            },
          ],
        };
      }

      const historyEntry = {
        at: nowStamp,
        action:
          forceConclude && !isRestrictedTech
            ? `Concluída por ${user.full_name}`
            : evaluatorAllowed
            ? `Avaliada por ${user.full_name}`
            : `Auditada por ${user.full_name}`,
        detail: `${touchSummary}${!isRestrictedTech && updatedOrder.situacaoAtual ? ` | Situação: ${updatedOrder.situacaoAtual}` : ''}`,
      };

      updatedOrder.historico = [...(updatedOrder.historico || []), historyEntry];

      const syncRes = await syncTechnicianFullUpdate({
        orderId: updatedOrder.id,
        rg: updatedOrder.rg,
        patch: {
          ...updatedOrder,
          parecerTecnico: updatedOrder.parecerTecnico,
          observacoes: updatedOrder.observacoes,
          temperaturaFinal: updatedOrder.temperaturaFinal,
          statusChecklist: updatedOrder.statusChecklist,
          pecasSelecionadas: updatedOrder.pecasSelecionadas,
          pecasQuantidades: updatedOrder.pecasQuantidades,
          pecasObservacao: updatedOrder.pecasObservacao,
          resumoPecas: updatedOrder.resumoPecas,
          checklistTecnico: updatedOrder.checklistTecnico,
          checklistPdfData: updatedOrder.checklistPdfData,
          anexos: updatedOrder.anexos,
          situacaoAtual: updatedOrder.situacaoAtual,
          statusOS: updatedOrder.statusOS,
          dataFinalizacao: updatedOrder.dataFinalizacao,
          tecnicoResponsavel: updatedOrder.tecnicoResponsavel,
          avaliado: updatedOrder.avaliado,
          avaliadoPor: updatedOrder.avaliadoPor,
          avaliadoEm: updatedOrder.avaliadoEm,
          avaliadoPorPerfil: updatedOrder.avaliadoPorPerfil,
          avaliadoResumo: updatedOrder.avaliadoResumo,
          auditadoPor: updatedOrder.auditadoPor,
          auditadoEm: updatedOrder.auditadoEm,
          auditadoPorPerfil: updatedOrder.auditadoPorPerfil,
          auditadoResumo: updatedOrder.auditadoResumo,
          concluidoManual: updatedOrder.concluidoManual,
          concluidoEm: updatedOrder.concluidoEm,
          concluidoPor: updatedOrder.concluidoPor,
          pinnedTabId: updatedOrder.pinnedTabId,
          customTabId: updatedOrder.customTabId,
          lastTouchedBy: updatedOrder.lastTouchedBy,
          lastTouchedAt: updatedOrder.lastTouchedAt,
          lastTouchedSummary: updatedOrder.lastTouchedSummary,
        },
        summary: `RG ${updatedOrder.rg}: ${touchSummary}`,
        historyEntry,
      });

      if (!syncRes.ok) {
        const errMsg = syncRes.error || 'Erro ao salvar atualização no servidor.';
        if (errMsg.toLowerCase().includes('parecer')) {
          setParecerError(errMsg);
        }
        playScannerTone('not_found');
        setToastMsg(errMsg);
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }

      const finalSaved = syncRes.order ? { ...updatedOrder, ...syncRes.order } : updatedOrder;
      onSaveOrder(finalSaved, {
        alreadySavedOnServer: true,
        updatedAt: syncRes.updatedAt,
      });
      playScannerTone('valid');
      setToastMsg(
        isOrderWaitingTrocaPecaApproval(finalSaved)
          ? '2ª TROCA DE PEÇA salva! Enviada para "Bancada do Técnico" (aguardando aprovação ADM).'
          : isRestrictedTech && isParecerTrocaDePeca(finalSaved.parecerTecnico) && finalSaved.trocaPecaAprovacaoStatus !== 'APROVADO'
          ? 'Pedido de peças salvo e enviado para "Bancada do Técnico" (ADM) com data e hora!'
          : wasReturned && isOrderAwaitingConference(finalSaved)
          ? 'Tratativa salva! Enviada para "Bancada do Técnico" (ADM) e movida para sua aba "Concluídas".'
          : wasReturned
          ? 'Tratativa salva e enviada para "Bancada do Técnico" (ADM)!'
          : isRestrictedTech
          ? 'Andamento salvo e enviado para "Bancada do Técnico" (ADM) com data e hora!'
          : 'Parecer, peças e fotos salvos e sincronizados!'
      );
      setTimeout(() => {
        setToastMsg('');
        setSelectedItem(null);
        setFormData(null);
      }, 1100);
    } catch {
      setToastMsg('Erro ao salvar atualização.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmTechFinish = async () => {
    if (!formData) return;
    if (!ensureOrderEditable()) {
      setFinishModalOpen(false);
      return;
    }
    if (!validateParecerBeforeSave()) {
      setFinishModalOpen(false);
      return;
    }
    setFinishError('');
    setFinishBusy(true);
    try {
      const normalizedParts = formData.pecasSelecionadas || [];
      const normalizedQty = formData.pecasQuantidades || {};
      const formattedParts =
        normalizedParts.length > 0
          ? formatPartsSummaryWithQuantities(normalizedParts, normalizedQty)
          : formData.resumoPecas || '';

      const preparedOrder: ServiceOrder = {
        ...formData,
        osOrcamento: isRestrictedTech ? originalOs : formData.osOrcamento,
        tecnicoResponsavel: (formData.tecnicoResponsavel || '').trim() || user.full_name,
        pecasSelecionadas: normalizedParts,
        pecasQuantidades: normalizedQty,
        resumoPecas: formattedParts,
        concluidoManual: false,
        motivoParada: '',
        motivoParadaDetalhe: '',
        motivoParadaPecaNome: '',
        motivoParadaEm: '',
        motivoParadaPor: '',
        devolvidoAoTecnicoPor: '',
        devolvidoAoTecnicoEm: '',
        devolvidoAoTecnicoMotivo: '',
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
      };

      // Save current form edits first so parecer/fotos/peças are preserved
      const syncRes = await syncTechnicianFullUpdate({
        orderId: preparedOrder.id,
        rg: preparedOrder.rg,
        patch: preparedOrder,
        summary: `RG ${preparedOrder.rg}: Dados salvos antes de enviar para conferência`,
      });
      if (!syncRes.ok) {
        const errMsg = syncRes.error || 'Não foi possível salvar antes de finalizar.';
        setFinishError(errMsg);
        playScannerTone('not_found');
        showToast(errMsg, 4500);
        return;
      }
      const resolvedId =
        syncRes.ok && syncRes.order?.id ? String(syncRes.order.id) : preparedOrder.id;
      const targetOrder: ServiceOrder =
        syncRes.ok && syncRes.order
          ? { ...preparedOrder, ...syncRes.order, id: resolvedId }
          : { ...preparedOrder, id: resolvedId };

      const res = await techFinishOrder(resolvedId, {
        obs: finishObs.trim(),
        order: targetOrder,
      });

      if (!res.ok || !res.order) {
        const errMsg = res.error || 'Erro ao enviar OS para conferência.';
        setFinishError(errMsg);
        playScannerTone('not_found');
        showToast(errMsg, 4500);
        return;
      }

      setFormData(res.order);
      setSelectedItem({ order: res.order });
      onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      setFinishModalOpen(false);
      setFinishObs('');
      setFinishError('');
      setParecerError('');
      playScannerTone('valid');
      showToast('OS concluída! Enviada para "Bancada do Técnico" (ADM) e movida para sua aba "Concluídas".', 4000);
    } catch (err) {
      const errMsg =
        err instanceof Error && err.message
          ? err.message
          : 'Erro ao enviar OS para conferência.';
      setFinishError(errMsg);
      playScannerTone('not_found');
      showToast(errMsg, 4500);
    } finally {
      setFinishBusy(false);
    }
  };

  const handleUndoTechFinish = async () => {
    if (!formData) return;
    if (isRestrictedTech) {
      setToastMsg('Após enviar para conferência, o técnico não pode desfazer sozinho. Use "Pedir Reabertura da OS".');
      setTimeout(() => setToastMsg(''), 3500);
      return;
    }
    setFinishBusy(true);
    try {
      const res = await techUndoOrder(formData.id);
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Não foi possível desfazer.');
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }
      setFormData(res.order);
      onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      playScannerTone('valid');
      setToastMsg('Terminei desfeito! OS retornou para EM CONSERTO.');
      setTimeout(() => setToastMsg(''), 3000);
    } finally {
      setFinishBusy(false);
    }
  };

  const handleConfirmPause = async () => {
    if (!formData || !pauseReason) return;
    if (!ensureOrderEditable()) {
      setPauseModalOpen(false);
      return;
    }
    setPauseBusy(true);
    try {
      const nowStamp = getNowTimestampPtBr();
      const nextSit = pauseReason === 'PECA' ? 'AGUARDANDO PEÇA' : 'PARADA';
      const reasonLabel = getPauseReasonLabel(pauseReason);
      const detailTxt = pauseDetail.trim();
      const partTxt = pauseReason === 'PECA' ? pausePartName.trim() : '';

      const pauseHistoryEntry = {
        at: nowStamp,
        action: `OS parada por ${user.full_name}`,
        detail: `Motivo: ${reasonLabel}${partTxt ? ` · Peça: ${partTxt}` : ''}${detailTxt ? ` · ${detailTxt}` : ''}`,
      };
      const pausedOrder: ServiceOrder = {
        ...formData,
        situacaoAtual: nextSit,
        statusOS: nextSit,
        concluidoManual: false,
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        devolvidoAoTecnicoPor: '',
        devolvidoAoTecnicoEm: '',
        devolvidoAoTecnicoMotivo: '',
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
        motivoParada: pauseReason,
        motivoParadaDetalhe: detailTxt,
        motivoParadaPecaNome: partTxt,
        motivoParadaEm: nowStamp,
        motivoParadaPor: user.full_name,
        tecnicoResponsavel: (formData.tecnicoResponsavel || '').trim() || user.full_name,
        historico: [...(formData.historico || []), pauseHistoryEntry],
      };

      const syncRes = await syncTechnicianFullUpdate({
        orderId: pausedOrder.id,
        rg: pausedOrder.rg,
        patch: pausedOrder,
        summary: `RG ${pausedOrder.rg}: Parada (${reasonLabel}${partTxt ? ` - ${partTxt}` : ''})`,
        historyEntry: pauseHistoryEntry,
      });

      if (!syncRes.ok) {
        setToastMsg(syncRes.error || 'Não foi possível registrar parada da OS.');
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }

      const saved = syncRes.order ? { ...pausedOrder, ...syncRes.order } : pausedOrder;
      setFormData(saved);
      if (selectedItem?.stockEq) {
        setSelectedItem({ order: saved });
      }
      onSaveOrder(saved, { alreadySavedOnServer: true, updatedAt: syncRes.updatedAt });
      setPauseModalOpen(false);
      setPauseReason('');
      setPauseDetail('');
      setPausePartName('');
      playScannerTone('valid');
      setToastMsg(`OS marcada como ${nextSit} (${reasonLabel}).`);
      setTimeout(() => setToastMsg(''), 3000);
    } catch {
      setToastMsg('Erro ao registrar parada da OS.');
      setTimeout(() => setToastMsg(''), 3000);
    } finally {
      setPauseBusy(false);
    }
  };

  const handleSubmitReopenRequest = async () => {
    if (!formData) return;
    if (isRestrictedTech && isOrderBlocked(formData)) {
      setToastMsg(
        `OS bloqueada pela Oficina (${formData.bloqueadoMotivo || 'Sem motivo'}). Nenhuma alteração permitida.`
      );
      setTimeout(() => setToastMsg(''), 3500);
      return;
    }
    const cleanReason = reopenReason.trim();
    if (!cleanReason) {
      setToastMsg('Informe o motivo para solicitar a reabertura.');
      setTimeout(() => setToastMsg(''), 3000);
      return;
    }
    setReopenBusy(true);
    try {
      const res = await requestOrderReopen(formData.id, cleanReason);
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Não foi possível enviar a solicitação de reabertura.');
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }
      setFormData(res.order);
      onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      setReopenModalOpen(false);
      setReopenReason('');
      playScannerTone('valid');
      setToastMsg('Solicitação de reabertura enviada ao escritório!');
      setTimeout(() => setToastMsg(''), 3500);
    } catch {
      setToastMsg('Erro ao enviar solicitação de reabertura.');
      setTimeout(() => setToastMsg(''), 3500);
    } finally {
      setReopenBusy(false);
    }
  };

  const handleRequestPart = async (partName: string, partId?: number) => {
    const clean = partName.trim();
    if (!clean) return;
    if (formData && !ensureOrderEditable()) return;
    setPartRequestSending(clean);
    try {
      await apiFetch('/api/oficina/parts/requests', {
        method: 'POST',
        body: JSON.stringify({
          part_id: partId ?? null,
          part_name: clean,
          quantity: 1,
          os_id: formData?.id || '',
          os_code: formData?.osOrcamento || '',
          rg: formData?.rg || '',
          notes: `Solicitado pelo técnico ${user.full_name}`,
        }),
      });

      if (formData) {
        const selected = formData.pecasSelecionadas || [];
        const qtyMap = { ...(formData.pecasQuantidades || {}) };
        const nextSelected = selected.includes(clean) ? selected : [...selected, clean];
        qtyMap[clean] = (qtyMap[clean] || 0) + 1;
        const nextSummary = formatPartsSummaryWithQuantities(nextSelected, qtyMap);
        const nowStamp = getNowTimestampPtBr();
        const partHistoryEntry = {
          at: nowStamp,
          action: `Peça solicitada por ${user.full_name}`,
          detail: clean,
        };
        const nextOrder: ServiceOrder = {
          ...formData,
          pecasSelecionadas: nextSelected,
          pecasQuantidades: qtyMap,
          resumoPecas: nextSummary,
          historico: [...(formData.historico || []), partHistoryEntry],
        };
        setFormData(nextOrder);

        const syncRes = await syncTechnicianFullUpdate({
          orderId: nextOrder.id,
          rg: nextOrder.rg,
          patch: {
            pecasSelecionadas: nextSelected,
            pecasQuantidades: qtyMap,
            resumoPecas: nextSummary,
          },
          summary: `RG ${nextOrder.rg}: Peça solicitada (${clean})`,
          historyEntry: partHistoryEntry,
          partRequestUpdate: true,
        });

        if (syncRes.ok) {
          const saved = syncRes.order ? { ...nextOrder, ...syncRes.order } : nextOrder;
          setFormData(saved);
          if (selectedItem?.stockEq) {
            setSelectedItem({ order: saved });
          }
          onSaveOrder(saved, { alreadySavedOnServer: true, updatedAt: syncRes.updatedAt });
          playScannerTone('valid');
          setToastMsg(`Peça "${clean}" solicitada e salva na OS RG ${formData.rg}!`);
        } else {
          playScannerTone('valid');
          setToastMsg(
            `Pedido de peça "${clean}" enviado ao escritório. Clique em Salvar para gravar na OS.`
          );
        }
      } else {
        playScannerTone('valid');
        setToastMsg(`Pedido de peça "${clean}" registrado!`);
      }
      setTimeout(() => setToastMsg(''), 3500);
    } catch (err) {
      playScannerTone('not_found');
      setToastMsg(
        err instanceof Error && err.message
          ? err.message
          : `Não foi possível enviar o pedido da peça "${clean}". Tente novamente.`
      );
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setPartRequestSending(null);
    }
  };

  const handleSubmitOpenRequest = async () => {
    if (!formData) return;
    setOpenReqBusy(true);
    try {
      const res = await requestOpenOrderOnServer(formData.id, openReqReason.trim(), {
        rg: formData.rg,
        stockEquipment: selectedItem?.stockEq || null,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Não foi possível enviar pedido de liberação.');
        setTimeout(() => setToastMsg(''), 4000);
        return;
      }
      setFormData(res.order);
      setSelectedItem({ order: res.order });
      onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      setOpenReqModalOpen(false);
      setOpenReqReason('');
      playScannerTone('valid');
      setToastMsg('Pedido de liberação enviado ao ADM! Aparecerá na aba Conferir (Ação do ADM).');
      setTimeout(() => setToastMsg(''), 3800);
    } finally {
      setOpenReqBusy(false);
    }
  };

  const handleSubmitReturnToAdm = async () => {
    if (!formData) return;
    const clean = returnAdmReason.trim();
    if (!clean) {
      setToastMsg('Informe o motivo, dúvida ou problema para devolver ao ADM.');
      setTimeout(() => setToastMsg(''), 3000);
      return;
    }
    setReturnAdmBusy(true);
    try {
      const res = await returnOrderToAdmOnServer(formData.id, clean, {
        rg: formData.rg,
        stockEquipment: selectedItem?.stockEq || null,
      });
      if (!res.ok || !res.order) {
        setToastMsg(res.error || 'Não foi possível devolver a OS ao administrativo.');
        setTimeout(() => setToastMsg(''), 4000);
        return;
      }
      setFormData(res.order);
      setSelectedItem({ order: res.order });
      onSaveOrder(res.order, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      setReturnAdmModalOpen(false);
      setReturnAdmReason('');
      playScannerTone('valid');
      setToastMsg('OS devolvida ao ADM com sinalização e motivo registrado!');
      setTimeout(() => setToastMsg(''), 3500);
    } finally {
      setReturnAdmBusy(false);
    }
  };

  const toggleBatchSelection = useCallback((orderId: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  }, []);

  const handleApplyBatchStage = async () => {
    if (selectedBatchIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await batchUpdateOperationalStageOnServer(selectedBatchIds, batchStageTarget);
      if (!res.ok) {
        setToastMsg(res.error || 'Não foi possível atualizar as etapas em lote.');
        setTimeout(() => setToastMsg(''), 3500);
        return;
      }
      for (const updated of res.orders || []) {
        onSaveOrder(updated, { alreadySavedOnServer: true, updatedAt: res.updatedAt });
      }
      const updatedCount = (res.orders || []).length;
      const skippedCount = (res.skipped || []).length;
      setSelectedBatchIds([]);
      setBatchMode(false);
      playScannerTone('valid');
      setToastMsg(
        skippedCount > 0
          ? `${updatedCount} OS atualizada(s) para ${getOperationalStageLabel(batchStageTarget)}. ${skippedCount} ignorada(s) por bloqueio/autorização.`
          : `${updatedCount} OS avançada(s) para ${getOperationalStageLabel(batchStageTarget)}!`
      );
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20">
      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-bold text-xs shrink-0"
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
            >
              <Wrench className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm leading-tight truncate">Oficina do Técnico</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                <span>{user.full_name}</span>
                {adminRgFilterSet && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                    <Filter className="w-2.5 h-2.5" />
                    Filtrado ({adminRgFilterSet.size})
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenBrowserNotifications && (
              <button
                type="button"
                onClick={onOpenBrowserNotifications}
                className={`relative p-2 rounded-lg border transition-colors ${
                  browserNotifActive
                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                }`}
                title={
                  browserNotifActive
                    ? 'Notificações no navegador: ATIVAS (clique para configurar)'
                    : 'Ativar notificações no navegador'
                }
              >
                {browserNotifActive ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
                <span
                  className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-slate-900 ${
                    browserNotifActive ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => setPartsDrawerOpen(true)}
              className="p-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 inline-flex items-center gap-1 text-xs font-bold"
              title="Ver estoque de peças e pedir peças"
            >
              <Package className="w-4 h-4" />
              <span className="hidden xs:inline">Peças</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playScannerTone('valid');
                setIsScannerOpen(true);
              }}
              className="p-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
              title="Escanear RG / Código / QR via Câmera"
            >
              <ScanBarcode className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                void refreshAttachmentLists();
                void loadMuralNotices();
                onRefresh();
              }}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              title="Atualizar lista"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            {onExitToFullView && !isRestrictedTech && (
              <button
                type="button"
                onClick={onExitToFullView}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800"
                title="Voltar para visão completa"
              >
                Completo
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="p-2 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30"
                title="Sair"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Pesquisa Global */}
        <div className="mt-2.5 space-y-1.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisa global: RG, OS, etiqueta, marca, modelo, técnico..."
              className="w-full pl-9 pr-8 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 p-0.5"
                aria-label="Limpar pesquisa"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {search.trim() && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold text-blue-800 dark:text-blue-200">
              <span className="truncate">
                Pesquisa global · <strong className="tabular-nums">{unifiedList.length}</strong> resultado(s) em toda a oficina
              </span>
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-[11px] font-bold text-blue-700 dark:text-blue-300 underline shrink-0"
              >
                Limpar
              </button>
            </div>
          )}
        </div>

        {newPriorityAlert && (
          <div className="mt-2.5 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-600 text-white shadow-md">
            <div className="flex items-center gap-2 min-w-0 text-xs font-bold">
              <Flame className="w-4 h-4 shrink-0 animate-bounce" />
              <span className="truncate">{newPriorityAlert.label}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  selectFilterMode('URGENTES');
                  setNewPriorityAlert(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-white text-rose-700 text-[11px] font-extrabold hover:bg-rose-50 transition"
              >
                Ver
              </button>
              <button
                type="button"
                onClick={() => setNewPriorityAlert(null)}
                className="p-1 rounded-lg hover:bg-white/15"
                aria-label="Fechar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      </header>

      {/* Floating feedback toast (rendered above OS sheet & confirmation modals) */}
      {toastMsg && (() => {
        const lowerToast = toastMsg.toLowerCase();
        const isErrorToast =
          lowerToast.includes('erro') ||
          lowerToast.includes('obrigat') ||
          lowerToast.includes('não foi poss') ||
          lowerToast.includes('bloquead') ||
          lowerToast.includes('negad') ||
          lowerToast.includes('informe') ||
          lowerToast.includes('não encontrad');
        return (
          <div
            role="status"
            aria-live="polite"
            className={`fixed top-16 left-4 right-4 z-[130] max-w-xl mx-auto p-3 rounded-xl text-white text-xs font-semibold shadow-2xl flex items-center gap-2 border ${
              isErrorToast
                ? 'bg-rose-950/95 border-rose-500'
                : 'bg-slate-900/95 border-slate-700'
            }`}
          >
            {isErrorToast ? (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="flex-1">{toastMsg}</span>
            <button
              type="button"
              onClick={() => showToast('', 0)}
              aria-label="Fechar aviso"
              className="p-0.5 text-slate-300 hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}

      {/* List of Equipments */}
      <main className="p-3.5 space-y-3 max-w-xl mx-auto">
        {/* Mural de Recados Gerais da Oficina (inline no painel do técnico) */}
        {muralNotices.length > 0 && (
          <section className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setMuralExpanded((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 bg-indigo-50/70 dark:bg-indigo-950/40 text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Megaphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-indigo-950 dark:text-indigo-100 truncate">
                    Mural da Oficina ({muralNotices.length})
                  </div>
                  {!muralExpanded && (
                    <div className="text-[11px] text-indigo-800/80 dark:text-indigo-200/80 truncate">
                      {muralNotices[0].title}: {muralNotices[0].content}
                    </div>
                  )}
                </div>
              </div>
              <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                {muralExpanded ? 'Recolher' : 'Ler avisos'}
              </span>
            </button>
            {muralExpanded && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                {muralNotices.map((notice) => {
                  const isUrgentNotice = String(notice.priority || '').toUpperCase() === 'URGENTE';
                  return (
                    <div
                      key={notice.id}
                      className={`p-3 space-y-1 text-xs ${
                        isUrgentNotice ? 'bg-rose-50/60 dark:bg-rose-950/25' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-extrabold ${isUrgentNotice ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-slate-100'}`}>
                          {isUrgentNotice && '● '}
                          {notice.title}
                        </span>
                        {notice.author_name && (
                          <span className="text-[10px] text-slate-500 shrink-0">{notice.author_name}</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {notice.content}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Painel Inicial Operacional (Atalhos visíveis sem menus ocultos) */}
        <section aria-label="Painel operacional do técnico" className="space-y-2">
          {(() => {
            const todayIso = getTodayIsoLocal();
            const tomorrowIso = shiftIsoDateLocal(todayIso, 1);
            const selectedDateLabel =
              selectedDemandDate === todayIso
                ? `Hoje · ${formatIsoDateBr(selectedDemandDate)}`
                : selectedDemandDate === tomorrowIso
                ? `Amanhã · ${formatIsoDateBr(selectedDemandDate)}`
                : `Dia · ${formatIsoDateBr(selectedDemandDate)}`;
            return (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {/* Demanda do Dia (com seletor de data abaixo para consultar qualquer dia) */}
                  <button
                    type="button"
                    onClick={() => selectFilterMode('PRIORIDADES_DIA')}
                    className={`min-h-[60px] p-2.5 rounded-2xl border text-left transition flex flex-col justify-between ${
                      filterMode === 'PRIORIDADES_DIA'
                        ? 'bg-amber-600 text-white border-amber-700 shadow-md'
                        : dailyPriorityCount > 0
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 border-amber-300 dark:border-amber-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wide">
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        Demanda do Dia
                      </span>
                      <span className="font-mono text-base font-black tabular-nums">{dailyPriorityCount}</span>
                    </div>
                    <div className={`text-[10px] font-semibold tabular-nums ${filterMode === 'PRIORIDADES_DIA' ? 'text-amber-100' : 'text-amber-700 dark:text-amber-300'}`}>
                      {dailyPriorityCount === 0 && scheduledDatesSummary.length > 0
                        ? (() => {
                            const nextDay =
                              scheduledDatesSummary.find((e) => e.dateIso === tomorrowIso) ||
                              scheduledDatesSummary.find((e) => e.dateIso > selectedDemandDate) ||
                              scheduledDatesSummary[0];
                            const lbl = nextDay.dateIso === tomorrowIso ? 'Amanhã' : nextDay.shortLabel;
                            return `${selectedDateLabel} · ${lbl}: ${nextDay.count} OS`;
                          })()
                        : selectedDateLabel}
                    </div>
                  </button>

                  {/* Urgentes (destaque vermelho forte) */}
                  <button
                    type="button"
                    onClick={() => selectFilterMode('URGENTES')}
                    className={`min-h-[60px] p-2.5 rounded-2xl border text-left transition flex flex-col justify-between ${
                      filterMode === 'URGENTES'
                        ? 'bg-rose-600 text-white border-rose-700 shadow-md'
                        : urgentCount > 0
                        ? 'bg-rose-600/10 dark:bg-rose-950/50 text-rose-900 dark:text-rose-100 border-rose-400 dark:border-rose-700'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wide">
                        <Flame className="w-3.5 h-3.5 shrink-0" />
                        Urgentes
                      </span>
                      <span className="font-mono text-base font-black tabular-nums">{urgentCount}</span>
                    </div>
                    <div className={`text-[10px] font-semibold ${filterMode === 'URGENTES' ? 'text-rose-100' : 'text-rose-700 dark:text-rose-300'}`}>
                      Atenção imediata / ADM
                    </div>
                  </button>
                </div>

                {/* Seletor de Data da Demanda (permite ver outros dias agendados pelo ADM) */}
                <div className="p-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectAgendaDate(shiftIsoDateLocal(selectedDemandDate, -1))}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      title="Dia anterior"
                      aria-label="Dia anterior"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <input
                      type="date"
                      value={selectedDemandDate}
                      onChange={(e) => selectAgendaDate(e.target.value || getTodayIsoLocal())}
                      aria-label="Escolher data da demanda"
                      className="flex-1 min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => selectAgendaDate(shiftIsoDateLocal(selectedDemandDate, 1))}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      title="Próximo dia"
                      aria-label="Próximo dia"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => selectAgendaDate(todayIso)}
                      className={`min-h-[40px] px-2.5 rounded-xl border text-[11px] font-bold whitespace-nowrap transition ${
                        selectedDemandDate === todayIso && filterMode === 'PRIORIDADES_DIA'
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Hoje
                    </button>
                    <button
                      type="button"
                      onClick={() => selectAgendaDate(tomorrowIso)}
                      className={`min-h-[40px] px-2.5 rounded-xl border text-[11px] font-bold whitespace-nowrap transition ${
                        selectedDemandDate === tomorrowIso && filterMode === 'PRIORIDADES_DIA'
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Amanhã
                    </button>
                  </div>

                  {scheduledDatesSummary.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px] font-bold">
                      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                        Dias agendados:
                      </span>
                      {scheduledDatesSummary.map((entry) => {
                        const isSelected = entry.dateIso === selectedDemandDate && filterMode === 'PRIORIDADES_DIA';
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
                            onClick={() => selectAgendaDate(entry.dateIso)}
                            className={`px-2 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                              isSelected
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {chipLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            );
          })()}

          {/* 4 Filas Principais Limpas do Técnico */}
          {(() => {
            const isSentHistoryGroup =
              filterMode === 'ENVIADAS_HIST' ||
              filterMode === 'AGUARDANDO_CONF' ||
              filterMode === 'CONFERIDAS' ||
              filterMode === 'CONCLUIDAS' ||
              filterMode === 'BLOQUEADAS';
            const concludedTabTotal = awaitingConfCount + checkedCount + completedCount;
            return (
              <>
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    {
                      id: 'FILA_SERVICOS' as TechFilterMode,
                      label: 'Em Bancada',
                      count: serviceQueueCount,
                      active: filterMode === 'FILA_SERVICOS' || filterMode === 'EM_ANDAMENTO',
                      activeCls: 'bg-blue-600 text-white border-blue-700',
                      idleCls: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800',
                    },
                    {
                      id: 'AGUARDANDO_ADM' as TechFilterMode,
                      label: 'Ag. ADM / Peça',
                      count: waitingAdmCount,
                      active:
                        filterMode === 'AGUARDANDO_ADM' ||
                        filterMode === 'PARADAS' ||
                        filterMode === 'AGUARDANDO_PECA' ||
                        filterMode === 'DEVOLVIDAS_ADM',
                      activeCls: 'bg-violet-600 text-white border-violet-700',
                      idleCls:
                        waitingAdmCount > 0
                          ? 'bg-violet-50/70 dark:bg-violet-950/35 text-violet-900 dark:text-violet-200 border-violet-300 dark:border-violet-800'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800',
                    },
                    {
                      id: 'ENVIADAS_HIST' as TechFilterMode,
                      label: 'Concluídas',
                      count: concludedTabTotal,
                      active: isSentHistoryGroup,
                      activeCls: 'bg-emerald-600 text-white border-emerald-700',
                      idleCls:
                        concludedTabTotal > 0
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800',
                    },
                    {
                      id: 'TODOS' as TechFilterMode,
                      label: 'Todas Ativas',
                      count: activeAllCount,
                      active: filterMode === 'TODOS' || filterMode === 'MINHAS_OS' || filterMode === 'PRIORIDADES',
                      activeCls: 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900',
                      idleCls: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800',
                    },
                  ].map((tile) => (
                    <button
                      key={tile.id}
                      type="button"
                      onClick={() => selectFilterMode(tile.id)}
                      className={`min-h-[48px] px-1.5 py-1.5 rounded-xl border text-center transition flex flex-col items-center justify-center ${
                        tile.active ? `${tile.activeCls} shadow-sm` : tile.idleCls
                      }`}
                    >
                      <span className="font-mono text-sm font-black tabular-nums leading-tight">{tile.count}</span>
                      <span className="text-[10px] font-bold truncate max-w-full">{tile.label}</span>
                    </button>
                  ))}
                </div>

                {/* Sub-filtro limpo apenas quando estiver na aba Concluídas */}
                {isSentHistoryGroup && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px] font-bold">
                    {[
                      { id: 'ENVIADAS_HIST' as TechFilterMode, label: 'Todas Concluídas', count: concludedTabTotal },
                      { id: 'AGUARDANDO_CONF' as TechFilterMode, label: 'Enviadas p/ ADM', count: awaitingConfCount },
                      ...(checkedCount > 0
                        ? [{ id: 'CONFERIDAS' as TechFilterMode, label: 'Conferidas', count: checkedCount }]
                        : []),
                      { id: 'CONCLUIDAS' as TechFilterMode, label: 'Finalizadas ADM', count: completedCount },
                      ...(blockedCount > 0
                        ? [{ id: 'BLOQUEADAS' as TechFilterMode, label: 'Bloqueadas', count: blockedCount }]
                        : []),
                    ].map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => selectFilterMode(sub.id)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                          filterMode === sub.id
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {sub.label} ({sub.count})
                      </button>
                    ))}
                  </div>
                )}

                {/* Controles compactos recolhíveis: Etapas da Fila, Minhas OSs e Avançar em Lote */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedFilters((v) => !v)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 border transition ${
                      showAdvancedFilters || stageFilter !== 'ALL' || filterMode === 'MINHAS_OS' || filterMode === 'PRIORIDADES'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      {stageFilter !== 'ALL'
                        ? `Etapa: ${getOperationalStageLabel(stageFilter)}`
                        : 'Etapas / Mais filtros'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBatchMode((prev) => {
                        if (prev) setSelectedBatchIds([]);
                        return !prev;
                      });
                    }}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1.5 border transition ${
                      batchMode
                        ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>{batchMode ? `Lote ativo (${selectedBatchIds.length})` : 'Avançar em Lote'}</span>
                  </button>
                </div>

                {(showAdvancedFilters || batchMode) && (
                  <div className="p-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                    {showAdvancedFilters && (
                      <>
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px] font-bold">
                          <button
                            type="button"
                            onClick={() => selectFilterMode('MINHAS_OS')}
                            className={`px-2.5 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                              filterMode === 'MINHAS_OS'
                                ? 'bg-blue-700 text-white border-blue-800'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Minhas OSs ({myOsCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => selectFilterMode('PRIORIDADES')}
                            className={`px-2.5 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                              filterMode === 'PRIORIDADES'
                                ? 'bg-rose-600 text-white border-rose-700'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Prioridades ({priorityCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => selectFilterMode('EM_ANDAMENTO')}
                            className={`px-2.5 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                              filterMode === 'EM_ANDAMENTO'
                                ? 'bg-indigo-600 text-white border-indigo-700'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Em Andamento ({inProgressCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => selectFilterMode('DEVOLVIDAS_ADM')}
                            className={`px-2.5 py-1 rounded-lg border whitespace-nowrap tabular-nums transition ${
                              filterMode === 'DEVOLVIDAS_ADM'
                                ? 'bg-violet-600 text-white border-violet-700'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Devolvidas ao ADM ({returnedToAdmCount})
                          </button>
                        </div>

                        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px] font-bold">
                          <span className="text-[10px] font-semibold text-slate-500 mr-1 shrink-0">Etapa:</span>
                          <button
                            type="button"
                            onClick={() => setStageFilter('ALL')}
                            className={`px-2.5 py-1 rounded-lg border whitespace-nowrap transition ${
                              stageFilter === 'ALL'
                                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Todas
                          </button>
                          {OPERATIONAL_STAGES.map((st) => (
                            <button
                              key={st.value}
                              type="button"
                              onClick={() => setStageFilter(st.value)}
                              className={`px-2.5 py-1 rounded-lg border whitespace-nowrap transition ${
                                stageFilter === st.value
                                  ? 'bg-blue-600 text-white border-blue-700'
                                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {batchMode && (
                      <div className={`${showAdvancedFilters ? 'pt-2 border-t border-slate-200 dark:border-slate-800' : ''} flex flex-wrap items-center gap-2`}>
                        <select
                          value={batchStageTarget}
                          onChange={(e) => setBatchStageTarget(e.target.value as OperationalStage)}
                          className="flex-1 min-w-[140px] min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold"
                        >
                          {OPERATIONAL_STAGES.map((st) => (
                            <option key={st.value} value={st.value}>
                              Mover para: {st.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={selectedBatchIds.length === 0 || batchBusy}
                          onClick={() => void handleApplyBatchStage()}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-xs"
                        >
                          {batchBusy ? 'Aplicando...' : `Aplicar (${selectedBatchIds.length})`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </section>
        {/* Aviso verde: Peça separada / liberada pelo escritório */}
        {releasedPartsItems.length > 0 && (
          <div className="p-3 rounded-2xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-xs font-extrabold truncate">
                  {releasedPartsItems.length === 1
                    ? `Peça separada: ${releasedPartsItems[0].order?.pecaLiberadaNome}`
                    : `${releasedPartsItems.length} OS com peça separada pelo escritório`}
                </span>
              </div>
              {releasedPartsItems.length === 1 && (
                <button
                  type="button"
                  onClick={() => handleOpenItem(releasedPartsItems[0])}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0"
                >
                  Abrir RG {releasedPartsItems[0].rg}
                </button>
              )}
            </div>
            {releasedPartsItems.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {releasedPartsItems.slice(0, 4).map((rel) => (
                  <button
                    key={rel.key}
                    type="button"
                    onClick={() => handleOpenItem(rel)}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-[11px] font-bold text-emerald-800 dark:text-emerald-200"
                  >
                    RG {rel.rg} · {rel.order?.pecaLiberadaNome}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {unifiedList.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-500 text-xs space-y-3">
            <div>Nenhum equipamento em manutenção encontrado com os filtros atuais.</div>
            {(filterMode !== 'TODOS' || stageFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setStageFilter('ALL');
                  selectFilterMode('TODOS');
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold text-xs"
              >
                Ver todas as OS ativas ({activeAllCount})
              </button>
            )}
          </div>
        ) : (
          unifiedList.map((item) => {
            const dueOverdue = item.order ? getOrderOverdueDays(item.order) : 0;
            const blockedByOffice = Boolean(item.order && isOrderBlocked(item.order));
            const awaitingConf = Boolean(item.order && !blockedByOffice && isOrderAwaitingConference(item.order));
            const checked = Boolean(item.order && !blockedByOffice && isOrderChecked(item.order));
            const completed = Boolean(item.order && isOrderCompleted(item.order));
            const waitingPartSwap = Boolean(item.order && isOrderWaitingTrocaPecaApproval(item.order));
            const isAuthorized = Boolean(!item.order || isOrderAuthorizedForTechnician(item.order));
            const isConsultOnly = Boolean(
              isRestrictedTech &&
                item.order &&
                !blockedByOffice &&
                !completed &&
                !awaitingConf &&
                !checked &&
                !waitingPartSwap &&
                !isAuthorized
            );
            const isDayPrio = Boolean(item.order && isPriorityOfToday(item.order, selectedDemandDate));
            const hasOtherScheduledDate = Boolean(
              item.order?.prioridadeDiaData && !isDayPrio && !blockedByOffice && !completed
            );
            const isUrgentCard = Boolean(item.order && item.order.prioridade === 'URGENTE');
            const stageCode = item.order ? resolveOrderOperationalStage(item.order) : 'AVALIACAO';
            const stageLabel = getOperationalStageLabel(stageCode);
            const reopenReq = Boolean(item.order && !blockedByOffice && hasReopenRequest(item.order));
            const cardLocked = Boolean(
              (isRestrictedTech && item.order && (isOrderLockedForTechnician(item.order) || waitingPartSwap || isConsultOnly)) ||
                blockedByOffice
            );
            const paused = Boolean(item.order && !blockedByOffice && isOrderPaused(item.order));
            const techPriority = Boolean(item.order && isTechPriorityOrder(item.order));
            const sealMeta = techPriority && item.order ? getTechPrioritySealMeta(item.order) : null;
            const returnedMotivo =
              item.order && !isOrderLockedForTechnician(item.order) ? item.order.devolvidoAoTecnicoMotivo : '';
            const canBatchSelect = Boolean(batchMode && item.order && !cardLocked && !completed && !awaitingConf && !checked);
            const isBatchSelected = Boolean(item.order && selectedBatchIds.includes(item.order.id));
            return (
            <div
              key={item.key}
              onClick={() => {
                if (batchMode && item.order) {
                  if (canBatchSelect) toggleBatchSelection(item.order.id);
                  else setToastMsg('Esta OS não pode ser alterada em lote (bloqueada ou não autorizada).');
                  return;
                }
                handleOpenItem(item);
              }}
              className={`p-3.5 bg-white dark:bg-slate-900 rounded-2xl border active:scale-[0.99] transition shadow-sm space-y-2 cursor-pointer hover:border-blue-400 ${
                isBatchSelected
                  ? 'border-blue-600 ring-2 ring-blue-400/60 bg-blue-50/40 dark:bg-blue-950/20'
                  : blockedByOffice
                  ? 'border-rose-500 dark:border-rose-700 ring-1 ring-rose-300 dark:ring-rose-800 bg-rose-50/40 dark:bg-rose-950/20'
                  : isUrgentCard
                  ? 'border-rose-600 dark:border-rose-600 ring-2 ring-rose-500/30 bg-rose-50/35 dark:bg-rose-950/20'
                  : isDayPrio
                  ? 'border-amber-500 dark:border-amber-600 ring-1 ring-amber-300/60'
                  : reopenReq
                  ? 'border-amber-400 dark:border-amber-600 ring-1 ring-amber-300 dark:ring-amber-700'
                  : returnedMotivo
                  ? 'border-rose-400 dark:border-rose-700 ring-1 ring-rose-300 dark:ring-rose-800'
                  : awaitingConf || checked
                  ? 'border-purple-400 dark:border-purple-700 bg-purple-50/40 dark:bg-purple-950/20'
                  : completed
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/15'
                  : techPriority && sealMeta
                  ? sealMeta.cardBorderClass
                  : dueOverdue > 0
                  ? 'border-rose-300 dark:border-rose-800'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Banner vermelho forte para OS URGENTE com orientação do ADM */}
              {isUrgentCard && !blockedByOffice && (
                <div className="p-2.5 rounded-xl bg-rose-600 text-white text-xs space-y-1 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-black uppercase tracking-wide text-[11px]">
                      <Flame className="w-3.5 h-3.5 shrink-0" />
                      URGENTE
                    </span>
                    {item.order?.prioridadeDiaData && (
                      <span className="px-1.5 py-0.5 rounded bg-white/20 font-mono text-[10px] font-bold">
                        Dia: {item.order.prioridadeDiaData.split('-').reverse().join('/')}
                      </span>
                    )}
                  </div>
                  {item.order?.prioridadeTecnicoObs && (
                    <div className="text-xs font-semibold bg-black/20 rounded-lg px-2 py-1.5 whitespace-pre-wrap">
                      {item.order.prioridadeTecnicoObs}
                    </div>
                  )}
                </div>
              )}

              {/* Faixa Demanda do Dia (quando agendada para o dia selecionado) */}
              {isDayPrio && !isUrgentCard && !blockedByOffice && item.order?.prioridadeDiaData && (
                <div className="px-2.5 py-1.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-[11px] font-extrabold flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                    DEMANDA DO DIA
                  </span>
                  <span className="font-mono tabular-nums">{formatIsoDateBr(item.order.prioridadeDiaData)}</span>
                </div>
              )}

              {/* Indicação discreta quando agendada para outra data */}
              {hasOtherScheduledDate && !isUrgentCard && item.order?.prioridadeDiaData && (
                <div className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-bold flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    Agendado para
                  </span>
                  <span className="font-mono tabular-nums">{formatIsoDateBr(item.order.prioridadeDiaData)}</span>
                </div>
              )}

              {blockedByOffice && item.order && (
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-400 dark:border-rose-700 text-xs text-rose-950 dark:text-rose-100 flex items-start gap-2">
                  <Lock className="w-4 h-4 text-rose-700 dark:text-rose-300 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-black uppercase tracking-wide text-[11px] text-rose-900 dark:text-rose-200">
                      OS BLOQUEADA PELA OFICINA · SOMENTE LEITURA
                    </div>
                    <div className="text-xs font-semibold break-words">
                      <strong>Motivo:</strong> {item.order.bloqueadoMotivo || 'Não informado'}
                    </div>
                    {(item.order.bloqueadoPor || item.order.bloqueadoEm) && (
                      <div className="text-[10px] opacity-80">
                        Bloqueada por {item.order.bloqueadoPor || 'Oficina'}
                        {item.order.bloqueadoEm ? ` · ${item.order.bloqueadoEm}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {techPriority && !isUrgentCard && item.order && sealMeta && (
                <div className={`p-2.5 rounded-xl border text-xs space-y-1 ${sealMeta.bannerClass}`}>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-black uppercase tracking-wide text-[10px] ${sealMeta.badgeClass}`}>
                      <Flame className="w-3 h-3 shrink-0" />
                      {sealMeta.label}
                    </span>
                    {!isRestrictedTech && item.order.prioridadeTecnicoNome && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800/85 text-white text-[10px] font-bold">
                        Para: {item.order.prioridadeTecnicoNome}
                      </span>
                    )}
                  </div>
                  {item.order.prioridadeTecnicoObs && (
                    <div className="text-xs font-semibold whitespace-pre-wrap leading-snug">
                      {item.order.prioridadeTecnicoObs}
                    </div>
                  )}
                  {(item.order.prioridadeTecnicoPor || item.order.prioridadeTecnicoEm) && (
                    <div className={`text-[10px] ${sealMeta.metaTextClass}`}>
                      Marcado por {item.order.prioridadeTecnicoPor || 'Gestão'}
                      {item.order.prioridadeTecnicoEm ? ` · ${item.order.prioridadeTecnicoEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {item.order && !blockedByOffice && !completed && (() => {
                const owner = getWorkshopActionOwner(item.order);
                if (owner.side !== 'ADM' && owner.side !== 'TECNICO') return null;
                return (
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                    <span
                      className={
                        owner.side === 'ADM'
                          ? 'text-purple-700 dark:text-purple-300'
                          : 'text-blue-700 dark:text-blue-300'
                      }
                    >
                      {owner.side === 'ADM' ? `Aguardando ADM · ${owner.detail}` : `Com você · ${owner.detail}`}
                    </span>
                  </div>
                );
              })()}

              {returnedMotivo && (
                <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2">
                  <RotateCcw className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-extrabold">Devolvida para ajuste</div>
                    <div className="text-[11px]">{returnedMotivo}</div>
                    {item.order?.devolvidoAoTecnicoPor && (
                      <div className="text-[10px] opacity-80">
                        Por {item.order.devolvidoAoTecnicoPor}
                        {item.order.devolvidoAoTecnicoEm ? ` · ${item.order.devolvidoAoTecnicoEm}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex items-start gap-2">
                  {batchMode && (
                    <div className="pt-0.5 shrink-0">
                      {isBatchSelected ? (
                        <CheckSquare className="w-5 h-5 text-blue-600" />
                      ) : (
                        <Square className={`w-5 h-5 ${canBatchSelect ? 'text-slate-400' : 'text-slate-200 dark:text-slate-700'}`} />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {item.order?.prioridade && item.order.prioridade !== 'NORMAL' && !isUrgentCard && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${
                            item.order.prioridade === 'ALTA'
                              ? 'bg-amber-500 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {item.order.prioridade}
                        </span>
                      )}
                      <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                        {item.rg || 'SEM RG'}
                      </span>
                      {item.osNumber ? (
                        <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-mono text-[11px] font-bold">
                          OS: {item.osNumber}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 text-[10px] font-extrabold uppercase tracking-wide">
                          Sem OS
                        </span>
                      )}
                      {/* Etapa operacional atual */}
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 dark:bg-slate-700 text-white text-[10px] font-bold">
                        {stageLabel}
                      </span>
                      {isConsultOnly && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 text-[10px] font-extrabold border border-amber-300 dark:border-amber-700">
                          <ShieldAlert className="w-3 h-3" />
                          {item.order?.solicitacaoAbertura ? 'Abertura solicitada' : 'Somente consulta'}
                        </span>
                      )}
                      {waitingPartSwap && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-extrabold">
                          <Clock className="w-3 h-3" />
                          Ag. Aprovação ADM
                        </span>
                      )}
                      {item.order?.devolvidoAoAdm && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-extrabold">
                          <CornerUpLeft className="w-3 h-3" />
                          Devolvida ao ADM
                        </span>
                      )}
                      {dueOverdue > 0 && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                          <Clock className="w-3 h-3" />
                          Atrasada {dueOverdue}d
                        </span>
                      )}
                      {item.etiqueta && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]">
                          Etiq: {item.etiqueta}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 font-medium mt-0.5">
                      {item.marca || 'Marca n/d'} · {item.modelo || 'Modelo n/d'}
                      {item.cdd && <span className="text-slate-400 dark:text-slate-500"> ({item.cdd})</span>}
                      {item.order?.tecnicoResponsavel && (
                        <span className="text-slate-500 dark:text-slate-400"> · Resp: {item.order.tecnicoResponsavel}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setQrModalItem(item);
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
                    title="Ver e Imprimir QR Code"
                  >
                    <QrCodeIcon className="w-3.5 h-3.5 text-blue-600" />
                  </button>
                  <div
                    className={`flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg ${
                      item.attachmentsCount > 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        : 'text-slate-500 bg-slate-100 dark:bg-slate-800'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>
                      {item.oficinaAnexos.length}/7
                      {item.stockAnexos.length > 0 ? ` +${item.stockAnexos.length}` : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {awaitingConf && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-600 text-white font-extrabold uppercase tracking-wide">
                    <CheckCircle2 className="w-3 h-3" />
                    AGUARDANDO CONFERÊNCIA
                  </span>
                )}
                {checked && !completed && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-700 text-white font-extrabold uppercase tracking-wide">
                    <CheckCircle2 className="w-3 h-3" />
                    CONFERIDA
                  </span>
                )}
                {completed && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700 text-white font-extrabold uppercase tracking-wide">
                    <Lock className="w-3 h-3" />
                    CONCLUÍDA
                  </span>
                )}
                {reopenReq && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-white font-extrabold uppercase tracking-wide">
                    <RotateCcw className="w-3 h-3" />
                    REABERTURA SOLICITADA
                  </span>
                )}
                {paused && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-100 dark:bg-orange-950/70 text-orange-900 dark:text-orange-200 font-extrabold border border-orange-300 dark:border-orange-700">
                    <PauseCircle className="w-3 h-3" />
                    PARADA: {item.order?.motivoParada === 'PECA' && item.order?.motivoParadaPecaNome
                      ? item.order.motivoParadaPecaNome
                      : getPauseReasonLabel(item.order?.motivoParada) || 'Parada'}
                  </span>
                )}
                {item.checklistDone && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-extrabold uppercase tracking-wide border border-emerald-300 dark:border-emerald-700">
                    <ClipboardCheck className="w-3 h-3" />
                    CHECKLIST FEITO
                  </span>
                )}
                {item.touched && (
                  <span
                    title={item.lastTouchedAt ? `Avaliado em ${item.lastTouchedAt}` : 'Equipamento já avaliado'}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 font-bold"
                  >
                    AVALIADO{item.lastTouchedBy ? ` · ${item.lastTouchedBy}` : ''}
                  </span>
                )}
                {(item.order?.checklistPdfData?.tipoPorta || item.order?.checklistPdfData?.fabricante) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold">
                    {[
                      item.order?.checklistPdfData?.tipoPorta ? `Porta: ${item.order.checklistPdfData.tipoPorta}` : '',
                      item.order?.checklistPdfData?.fabricante ? `Fab: ${item.order.checklistPdfData.fabricante}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                {item.pecasCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold">
                    <Package className="w-3 h-3" />
                    {item.pecasCount} peça(s)
                  </span>
                )}
                {item.sucataMotivos.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-200 font-extrabold border border-rose-300 dark:border-rose-700">
                    <AlertTriangle className="w-3 h-3" />
                    SUCATA: {item.sucataMotivos.join(' + ')}
                  </span>
                )}
                {item.order?.pecaLiberadaNome && !paused && !awaitingConf && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 font-extrabold border border-emerald-300 dark:border-emerald-700">
                    <PackageCheck className="w-3 h-3" />
                    Peça liberada: {item.order.pecaLiberadaNome}
                  </span>
                )}
                {item.order?.bancadaIniciadaEm && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-200 font-bold border border-blue-200 dark:border-blue-800 tabular-nums">
                    <Wrench className="w-3 h-3" />
                    Abriu bancada: {item.order.bancadaIniciadaEm}
                    {item.order.bancadaIniciadaPor ? ` · ${item.order.bancadaIniciadaPor}` : ''}
                  </span>
                )}
                {item.order?.aguardandoConferenciaEm && (awaitingConf || checked || completed) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 font-bold border border-emerald-300 dark:border-emerald-700 tabular-nums">
                    <CheckCircle2 className="w-3 h-3" />
                    Concluída pelo técnico: {item.order.aguardandoConferenciaEm}
                  </span>
                )}
                {completed && (item.order?.concluidoEm || item.order?.dataFinalizacao) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-700/15 dark:bg-emerald-950/70 text-emerald-900 dark:text-emerald-200 font-bold border border-emerald-400 dark:border-emerald-700 tabular-nums">
                    <Lock className="w-3 h-3" />
                    Finalizada ADM: {item.order.concluidoEm || item.order.dataFinalizacao}
                  </span>
                )}
                {item.order?.devolvidoAoAdm && item.order?.devolvidoAoAdmEm && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-100 dark:bg-violet-950/70 text-violet-800 dark:text-violet-200 font-bold border border-violet-300 dark:border-violet-700 tabular-nums">
                    <CornerUpLeft className="w-3 h-3" />
                    Enviada ao ADM: {item.order.devolvidoAoAdmEm}
                  </span>
                )}
                {item.order && getUnreadNotesCountForSide(item.order, 'TECH') > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 text-white font-extrabold tabular-nums">
                    <MessageSquare className="w-3 h-3" />
                    {getUnreadNotesCountForSide(item.order, 'TECH')} recado(s) do escritório
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold truncate max-w-full">
                  Parecer: {item.parecer || 'Aguardando parecer'}
                </span>
              </div>

              {/* Botão 1 toque: Iniciar Bancada (quando ainda não iniciada e OS editável) */}
              {item.order &&
                !item.isStockOnly &&
                !paused &&
                !awaitingConf &&
                !cardLocked &&
                !checked &&
                !completed &&
                !item.order.bancadaIniciadaEm && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      disabled={startingBenchId === item.order.id}
                      onClick={(e) => void handleStartBench(e, item.order!)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {startingBenchId === item.order.id ? 'Iniciando...' : 'Iniciar Bancada'}
                      </span>
                    </button>
                  </div>
                )}

              {item.attachmentsCount > 0 && (
                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-100 dark:border-slate-800/80 text-[10px]">
                  <span className="font-bold text-slate-500 dark:text-slate-400 mr-0.5">Fotos anexadas:</span>
                  {item.oficinaAnexos.map((att) => (
                    <span
                      key={`${item.key}-${att.slot}`}
                      title={att.fileName}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-semibold max-w-[190px] truncate"
                    >
                      <ImageIcon className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{att.slotShortLabel}: {att.fileName}</span>
                    </span>
                  ))}
                  {item.stockAnexos.map((st) => (
                    <span
                      key={`${item.key}-st-${st.id}`}
                      title={st.original_name}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 border border-sky-200 dark:border-sky-800 font-semibold max-w-[190px] truncate"
                    >
                      <FileText className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">Estoque: {st.original_name}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
            );
          })
        )}
      </main>

      {/* Technician Action Sheet / Modal */}
      {selectedItem && formData && (
        <div
          className="fixed inset-0 z-[95] bg-slate-950/70 backdrop-blur-sm flex flex-col justify-end sm:justify-center p-0 sm:p-4"
          onClick={() => {
            setSelectedItem(null);
            setFormData(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden max-w-xl w-full mx-auto border border-slate-200 dark:border-slate-800"
          >
            {/* Sheet Header */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-800/50">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-bold text-base text-slate-900 dark:text-white">
                    RG: {formData.rg}
                  </span>
                  <CopyRgButton rg={formData.rg} compact />
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                    {formData.cdd || 'Sem CDD'}
                  </span>
                  {formData.referenciaAmbev && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                      Etiq: {formData.referenciaAmbev}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 truncate mt-0.5">
                  {formData.marca || 'Marca'} · {formData.modelo || 'Modelo'}
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar ficha"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedItem(null);
                  setFormData(null);
                }}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sheet Body */}
            <div className="p-4 overflow-y-auto space-y-4 text-xs flex-1">
              {/* Banner: Prioridade atribuída pela gestão */}
              {isTechPriorityOrder(formData) && (() => {
                const sealMeta = getTechPrioritySealMeta(formData);
                return (
                  <div className={`p-3 rounded-xl border space-y-1.5 ${sealMeta.bannerClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-black text-[11px] uppercase tracking-wide ${sealMeta.badgeClass}`}>
                        <Flame className="w-3.5 h-3.5 shrink-0" />
                        <span>{sealMeta.label}</span>
                      </div>
                      {formData.prioridadeTecnicoNome && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-800/85 text-white text-[10px] font-bold">
                          Técnico: {formData.prioridadeTecnicoNome}
                        </span>
                      )}
                    </div>
                    {formData.prioridadeTecnicoObs ? (
                      <div className={`text-xs font-semibold whitespace-pre-wrap leading-relaxed border rounded-lg p-2.5 ${sealMeta.obsBoxClass}`}>
                        {formData.prioridadeTecnicoObs}
                      </div>
                    ) : (
                      <div className="text-[11px] opacity-85">
                        OS destacada com selo <strong>{sealMeta.label}</strong> para atendimento prioritário.
                      </div>
                    )}
                    {(formData.prioridadeTecnicoPor || formData.prioridadeTecnicoEm) && (
                      <div className={`text-[11px] ${sealMeta.metaTextClass}`}>
                        Enviada por {formData.prioridadeTecnicoPor || 'Gestão'}
                        {formData.prioridadeTecnicoEm ? ` em ${formData.prioridadeTecnicoEm}` : ''}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Banner: OS devolvida ao técnico (só aparece enquanto não bloqueada/finalizada) */}
              {!isOrderLockedForTechnician(formData) && formData.devolvidoAoTecnicoMotivo && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-100 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5 text-xs">
                    <RotateCcw className="w-4 h-4 text-rose-600" />
                    <span>Devolvida ao técnico para correção</span>
                  </div>
                  <div className="text-xs font-medium">{formData.devolvidoAoTecnicoMotivo}</div>
                  {formData.devolvidoAoTecnicoPor && (
                    <div className="text-[11px] opacity-80">
                      Por {formData.devolvidoAoTecnicoPor}
                      {formData.devolvidoAoTecnicoEm ? ` em ${formData.devolvidoAoTecnicoEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: OS bloqueada pela Oficina */}
              {isBlockedByOffice && (
                <div className="p-3.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border-2 border-rose-400 dark:border-rose-700 text-rose-950 dark:text-rose-100 space-y-1.5">
                  <div className="font-black flex items-center gap-1.5 text-xs uppercase tracking-wide text-rose-900 dark:text-rose-200">
                    <Lock className="w-4 h-4 text-rose-700 dark:text-rose-300 shrink-0" />
                    <span>OS BLOQUEADA PELA OFICINA — SOMENTE LEITURA</span>
                  </div>
                  <div className="text-xs font-semibold break-words bg-white/75 dark:bg-slate-900/60 border border-rose-200 dark:border-rose-800 rounded-lg p-2.5">
                    <strong>Motivo do bloqueio:</strong> {formData.bloqueadoMotivo || 'Não informado'}
                  </div>
                  {(formData.bloqueadoPor || formData.bloqueadoEm) && (
                    <div className="text-[11px] opacity-85">
                      Bloqueada por {formData.bloqueadoPor || 'Oficina'}
                      {formData.bloqueadoEm ? ` em ${formData.bloqueadoEm}` : ''}
                    </div>
                  )}
                  <p className="text-[11px] text-rose-900/90 dark:text-rose-200/90">
                    {isRestrictedTech
                      ? 'Esta OS está bloqueada pela gestão da Oficina. Não é possível realizar alterações até que ela seja desbloqueada.'
                      : 'Bloqueio ativo para técnicos. Você pode editar ou desbloquear esta OS pelo cadastro da Oficina.'}
                  </p>
                </div>
              )}

              {/* Banner: OS URGENTE com orientação do ADM */}
              {formData.prioridade === 'URGENTE' && !isBlockedByOffice && (
                <div className="p-3 rounded-xl bg-rose-600 text-white space-y-1.5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wide text-xs">
                      <Flame className="w-4 h-4 shrink-0" />
                      ORDEM URGENTE
                    </span>
                    {formData.prioridadeDiaData && (
                      <span className="px-2 py-0.5 rounded bg-white/20 font-mono text-[11px] font-bold">
                        Prioridade do dia: {formData.prioridadeDiaData.split('-').reverse().join('/')}
                      </span>
                    )}
                  </div>
                  {formData.prioridadeTecnicoObs && (
                    <div className="text-xs font-semibold bg-black/20 rounded-lg p-2.5 whitespace-pre-wrap">
                      {formData.prioridadeTecnicoObs}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: Prioridade do dia (se não for urgente) */}
              {formData.prioridadeDiaData && formData.prioridade !== 'URGENTE' && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 flex items-center justify-between gap-2 text-xs font-extrabold">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-amber-600" />
                    Prioridade do Dia
                  </span>
                  <span className="font-mono">{formData.prioridadeDiaData.split('-').reverse().join('/')}</span>
                </div>
              )}

              {/* Banner: OS devolvida ao ADM */}
              {formData.devolvidoAoAdm && (
                <div className="p-3 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-300 dark:border-violet-700 text-violet-950 dark:text-violet-100 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5 text-xs">
                    <CornerUpLeft className="w-4 h-4 text-violet-600 shrink-0" />
                    <span>Devolvida ao ADM — aguardando análise</span>
                  </div>
                  {formData.devolvidoAoAdmMotivo && (
                    <div className="text-xs font-medium">{formData.devolvidoAoAdmMotivo}</div>
                  )}
                  {(formData.devolvidoAoAdmPor || formData.devolvidoAoAdmEm) && (
                    <div className="text-[11px] opacity-80">
                      Por {formData.devolvidoAoAdmPor || user.full_name}
                      {formData.devolvidoAoAdmEm ? ` em ${formData.devolvidoAoAdmEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: Retorno do ADM sobre devolução anterior */}
              {!formData.devolvidoAoAdm && formData.devolvidoAoAdmResposta && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Retorno do ADM sobre sua devolução</span>
                  </div>
                  <div className="text-xs font-medium break-words">{formData.devolvidoAoAdmResposta}</div>
                  {(formData.devolvidoAoAdmResolvidoPor || formData.devolvidoAoAdmResolvidoEm) && (
                    <div className="text-[11px] opacity-80">
                      Respondido por {formData.devolvidoAoAdmResolvidoPor || 'ADM'}
                      {formData.devolvidoAoAdmResolvidoEm ? ` em ${formData.devolvidoAoAdmResolvidoEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: TROCA DE PEÇA — Aguardando aprovação ADM */}
              {isWaitingTrocaPeca && (
                <div className="p-3.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 border-2 border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-100 space-y-1.5">
                  <div className="font-black flex items-center gap-1.5 text-xs uppercase tracking-wide">
                    <Clock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                    <span>Aguardando aprovação ADM — Troca de Peça</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    O parecer <strong>TROCA DE PEÇA</strong> exige liberação do administrativo antes de prosseguir ou finalizar o serviço. Você ainda pode consultar os dados e enviar recados ou devolver ao ADM.
                  </p>
                  {(formData.trocaPecaAprovacaoSolicitadaPor || formData.trocaPecaAprovacaoSolicitadaEm) && (
                    <div className="text-[10px] opacity-80">
                      Registrado por {formData.trocaPecaAprovacaoSolicitadaPor || user.full_name}
                      {formData.trocaPecaAprovacaoSolicitadaEm ? ` em ${formData.trocaPecaAprovacaoSolicitadaEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: Troca de Peça Aprovada pelo ADM */}
              {formData.trocaPecaAprovacaoStatus === 'APROVADO' && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100 flex items-center gap-2 text-xs">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <span className="font-extrabold">Troca de Peça aprovada pelo ADM</span>
                    {(formData.trocaPecaAprovadoPor || formData.trocaPecaAprovadoEm) && (
                      <span className="text-[11px] opacity-85 ml-1">
                        ({formData.trocaPecaAprovadoPor || 'ADM'}{formData.trocaPecaAprovadoEm ? ` · ${formData.trocaPecaAprovadoEm}` : ''})
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Banner: Troca de Peça Recusada pelo ADM */}
              {formData.trocaPecaAprovacaoStatus === 'RECUSADO' && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border-2 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100 space-y-1 text-xs">
                  <div className="font-extrabold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>
                      Troca de Peça recusada pelo ADM
                      {formData.trocaPecaRecusadoPor ? ` · ${formData.trocaPecaRecusadoPor}` : ''}
                      {formData.trocaPecaRecusadoEm ? ` (${formData.trocaPecaRecusadoEm})` : ''}
                    </span>
                  </div>
                  {formData.trocaPecaRecusadoMotivo && (
                    <p className="text-[11px] leading-relaxed break-words">
                      <strong>Motivo:</strong> {formData.trocaPecaRecusadoMotivo}
                    </p>
                  )}
                  <p className="text-[11px] opacity-90">
                    Revise o parecer técnico ou as peças informadas e salve novamente para reenviar.
                  </p>
                </div>
              )}

              {/* Banner: OS disponível somente para consulta (não autorizada pelo ADM) */}
              {isUnauthorizedForTech && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border-2 border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-100 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-black flex items-center gap-1.5 text-xs uppercase tracking-wide">
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>OS somente para consulta (aguardando liberação)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenReqReason(formData.solicitacaoAberturaMotivo || '');
                        setOpenReqModalOpen(true);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[11px] inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{formData.solicitacaoAbertura ? 'Atualizar Pedido' : 'Pedir Liberação ao ADM'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                    Você pode consultar todas as informações, fotos e histórico deste RG. Para iniciar ou editar o serviço, peça liberação ao administrativo.
                  </p>
                  {formData.solicitacaoAbertura && (
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-amber-300 dark:border-amber-800 text-[11px] font-semibold">
                      Pedido de liberação enviado ao ADM{formData.solicitacaoAberturaEm ? ` em ${formData.solicitacaoAberturaEm}` : ''}
                      {formData.solicitacaoAberturaMotivo ? `: "${formData.solicitacaoAberturaMotivo}"` : '.'}
                    </div>
                  )}
                  {!formData.solicitacaoAbertura && formData.solicitacaoAberturaRecusadaMotivo && (
                    <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100 text-[11px] space-y-0.5">
                      <div className="font-extrabold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>
                          Pedido de liberação recusado pelo ADM
                          {formData.solicitacaoAberturaRecusadaPor ? ` (${formData.solicitacaoAberturaRecusadaPor})` : ''}
                        </span>
                      </div>
                      <div className="font-medium break-words">
                        Motivo: {formData.solicitacaoAberturaRecusadaMotivo}
                      </div>
                      {formData.solicitacaoAberturaRecusadaEm && (
                        <div className="text-[10px] opacity-80">Em {formData.solicitacaoAberturaRecusadaEm}</div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: OS bloqueada após Terminei / Conferido / Concluída */}
              {isLockedForCurrentUser && !isBlockedByOffice && !isWaitingTrocaPeca && !isUnauthorizedForTech && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-extrabold flex items-center gap-1.5 text-xs">
                      <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>
                        {isOrderCompleted(formData)
                          ? 'OS Concluída — Edição bloqueada'
                          : isOrderChecked(formData)
                          ? 'OS Conferida — Edição bloqueada'
                          : 'Serviço enviado para conferência — Edição bloqueada'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReopenReason(formData.solicitacaoReaberturaMotivo || '');
                        setReopenModalOpen(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] inline-flex items-center gap-1 shadow-xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{hasReopenRequest(formData) ? 'Atualizar Reabertura' : 'Pedir Reabertura da OS'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Para alterar parecer, peças ou fotos novamente, peça reabertura ao ADM. Só libera edição quando o administrativo devolver a OS para ajuste.
                  </p>
                </div>
              )}

              {/* Seletor rápido de Etapa Operacional (Avaliação, Reparo, Higienização, Teste, Embalagem) */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    Etapa Operacional
                  </span>
                  <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300">
                    {getOperationalStageLabel(resolveOrderOperationalStage(formData))}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {OPERATIONAL_STAGES.map((st) => {
                    const active = resolveOrderOperationalStage(formData) === st.value;
                    return (
                      <button
                        key={st.value}
                        type="button"
                        disabled={isLockedForCurrentUser}
                        onClick={() => setFormData({ ...formData, etapaOperacional: st.value })}
                        className={`min-h-[36px] px-2 py-1 rounded-lg text-[11px] font-bold border transition disabled:opacity-50 ${
                          active
                            ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Banner: Solicitação de reabertura pendente */}
              {hasReopenRequest(formData) && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5 text-xs">
                    <RotateCcw className="w-4 h-4 text-amber-600" />
                    <span>Solicitação de reabertura enviada ao escritório</span>
                  </div>
                  <div className="text-xs font-medium">{formData.solicitacaoReaberturaMotivo}</div>
                  {(formData.solicitacaoReaberturaPor || formData.solicitacaoReaberturaEm) && (
                    <div className="text-[11px] opacity-80">
                      Por {formData.solicitacaoReaberturaPor || user.full_name}
                      {formData.solicitacaoReaberturaEm ? ` em ${formData.solicitacaoReaberturaEm}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Banner: Aguardando Conferência (Desfazer apenas para escritório/admin) */}
              {isOrderAwaitingConference(formData) && (
                <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/50 border border-purple-300 dark:border-purple-700 text-purple-900 dark:text-purple-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-extrabold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-purple-600" />
                      <span>AGUARDANDO CONFERÊNCIA</span>
                    </div>
                    <div className="text-[11px]">
                      Enviado por {formData.aguardandoConferenciaPor || user.full_name}
                      {formData.aguardandoConferenciaEm ? ` em ${formData.aguardandoConferenciaEm}` : ''}
                    </div>
                    {formData.aguardandoConferenciaObs && (
                      <div className="text-[11px] italic">Obs: {formData.aguardandoConferenciaObs}</div>
                    )}
                  </div>
                  {!isRestrictedTech && (
                    <button
                      type="button"
                      disabled={finishBusy}
                      onClick={() => void handleUndoTechFinish()}
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-purple-400 text-purple-800 dark:text-purple-200 font-bold text-xs inline-flex items-center gap-1.5 hover:bg-purple-100 disabled:opacity-50"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>{finishBusy ? 'Desfazendo...' : 'Desfazer Terminei'}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Banner: Peça liberada pelo escritório */}
              {formData.pecaLiberadaNome && !isOrderPaused(formData) && !isOrderAwaitingConference(formData) && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100 flex items-start gap-2">
                  <PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-extrabold text-xs">
                      Peça separada: {formData.pecaLiberadaNome}
                    </div>
                    {(formData.pecaLiberadaPor || formData.pecaLiberadaEm) && (
                      <div className="text-[11px] opacity-85">
                        Liberada por {formData.pecaLiberadaPor || 'Escritório'}
                        {formData.pecaLiberadaEm ? ` em ${formData.pecaLiberadaEm}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Barra de Prontidão (checklist visual antes de finalizar) */}
              {(() => {
                const readiness = getOrderReadinessChecklist(formData);
                const hasPhotos = readiness.fotosCount > 0;
                return (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        Prontidão da OS
                      </span>
                      <span className="text-[11px] font-mono font-bold tabular-nums text-slate-700 dark:text-slate-200">
                        {readiness.score}/{readiness.total} concluídos
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                          readiness.parecer
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                        }`}
                      >
                        {readiness.parecer ? <Check className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                        Parecer
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                          readiness.pecas
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {readiness.pecas ? <Check className="w-3 h-3" /> : <Package className="w-3 h-3" />}
                        Peças
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                          readiness.checklist
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                        }`}
                      >
                        {readiness.checklist ? <Check className="w-3 h-3" /> : <ClipboardCheck className="w-3 h-3" />}
                        Checklist
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border tabular-nums ${
                          hasPhotos
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                        }`}
                      >
                        <Camera className="w-3 h-3" />
                        Fotos ({readiness.fotosCount})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                          readiness.temperatura
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Thermometer className="w-3 h-3" />
                        Temp. Final
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Recados diretos da OS (Técnico <-> Escritório) */}
              {!selectedItem.stockEq && formData.id && !formData.id.startsWith('stock-virtual-') && (
                <OrderNotesBox
                  order={formData}
                  viewerSide="TECH"
                  canSend={!(isRestrictedTech && isBlockedByOffice)}
                  compact
                  onOrderUpdated={(updated, updatedAt) => {
                    setFormData((prev) =>
                      prev
                        ? {
                            ...prev,
                            recados: updated.recados,
                            recadosLidosEscritorioEm: updated.recadosLidosEscritorioEm,
                            recadosLidosTecnicoEm: updated.recadosLidosTecnicoEm,
                            version: updated.version ?? prev.version,
                          }
                        : prev
                    );
                    onSaveOrder(updated, { alreadySavedOnServer: true, updatedAt });
                  }}
                />
              )}

              {/* Status CHECKLIST FEITO & AVALIADO banner */}
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-extrabold text-[11px] ${
                      isChecklistDone(formData)
                        ? 'bg-emerald-600 text-white'
                        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    {isChecklistDone(formData) ? 'CHECKLIST FEITO' : 'Checklist Pendente'}
                  </span>
                  {hasOrderBeenTouched(formData) && getOrderEvaluatorName(formData) && (
                    <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      Avaliado por {getOrderEvaluatorName(formData)}
                      {(formData.avaliadoEm || formData.lastTouchedAt)
                        ? ` (${formData.avaliadoEm || formData.lastTouchedAt})`
                        : ''}
                    </span>
                  )}
                  {formData.auditadoPor && (
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Auditado por {formData.auditadoPor}
                      {formData.auditadoEm ? ` (${formData.auditadoEm})` : ''}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isLockedForCurrentUser}
                  onClick={() =>
                    setFormData((prev) =>
                      prev
                        ? {
                            ...prev,
                            statusChecklist:
                              prev.statusChecklist === 'CHECKLIST FEITO'
                                ? 'PENDENTE'
                                : 'CHECKLIST FEITO',
                          }
                        : prev
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border transition disabled:opacity-50 disabled:cursor-not-allowed ${
                    formData.statusChecklist === 'CHECKLIST FEITO'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                  }`}
                >
                  {formData.statusChecklist === 'CHECKLIST FEITO'
                    ? '✓ Marcado CHECKLIST FEITO'
                    : 'Marcar CHECKLIST FEITO'}
                </button>
              </div>

              {/* OS Number: strictly read-only for TECNICO */}
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Número da OS (Orçamento)
                </label>
                {isRestrictedTech ? (
                  <div className="w-full px-3 py-2 text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300">
                    {formData.osOrcamento || 'Sem OS definida (somente leitura)'}
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={formData.osOrcamento}
                      onChange={(e) => setFormData({ ...formData, osOrcamento: e.target.value })}
                      placeholder="Digite o número da OS manual..."
                      className="w-full px-3 py-2 text-sm font-mono font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {formData.osOrcamento !== originalOs && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                        Ao salvar, os anexos serão renomeados para o novo número ({formData.osOrcamento || 'OS'}) e a alteração será registrada no histórico.
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Parecer Técnico: obrigatório antes de salvar ou concluir (permite EM ANÁLISE; só não permite vazio) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase">
                    Parecer Técnico <span className="text-rose-600">*</span>
                  </label>
                  {isParecerEmpty(formData.parecerTecnico) ? (
                    <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-extrabold text-[10px] uppercase">
                      Obrigatório p/ salvar
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold text-[10px] uppercase">
                      ✓ Preenchido
                    </span>
                  )}
                </div>
                <textarea
                  ref={parecerInputRef}
                  rows={2}
                  readOnly={isLockedForCurrentUser}
                  value={formData.parecerTecnico}
                  onChange={(e) => {
                    if (isLockedForCurrentUser) return;
                    const nextVal = e.target.value;
                    setFormData({ ...formData, parecerTecnico: nextVal });
                    if (parecerError && !isParecerEmpty(nextVal)) {
                      setParecerError('');
                    }
                  }}
                  placeholder='Obrigatório: marque um atalho (ex.: EM ANÁLISE) ou digite o parecer antes de salvar...'
                  className={`w-full px-3 py-2 text-sm rounded-xl border focus:outline-none focus:ring-2 ${
                    isLockedForCurrentUser
                      ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500 border-slate-200 dark:border-slate-700'
                      : parecerError
                      ? 'bg-white dark:bg-slate-800 border-rose-500 ring-2 ring-rose-300 dark:ring-rose-800 focus:ring-rose-500'
                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                  }`}
                />
                {parecerError && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-200">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                    <span>{parecerError}</span>
                  </div>
                )}
                {parecerCatalog.length > 0 && !isLockedForCurrentUser && (
                  <div className="pt-0.5">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Atalhos rápidos:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {parecerCatalog.map((p) => {
                        const active = formData.parecerTecnico === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            onClick={() => {
                              setFormData({ ...formData, parecerTecnico: p.name });
                              setParecerError('');
                            }}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition border ${
                              active
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {!isLockedForCurrentUser && doesOrderRequireTrocaPecaApproval(formData) && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Esta OS já teve pedido anterior de peça. Ao salvar novamente com <strong>TROCA DE PEÇA</strong>, será enviada para <strong>Aguardando aprovação ADM</strong> na Bancada do Técnico.
                    </span>
                  </div>
                )}
                {!isLockedForCurrentUser &&
                  !doesOrderRequireTrocaPecaApproval(formData) &&
                  isParecerTrocaDePeca(formData.parecerTecnico) &&
                  formData.trocaPecaAprovacaoStatus !== 'APROVADO' && (
                    <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-300 dark:border-sky-700 text-[11px] font-bold text-sky-900 dark:text-sky-200 flex items-start gap-1.5">
                      <Package className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>1º Pedido de Peças (sem bloqueio):</strong> não exige aprovação do ADM. Ao salvar ou finalizar, o pedido vai direto para a <strong>Bancada do Técnico</strong> com data e hora para o ADM providenciar as peças.
                      </span>
                    </div>
                  )}
              </div>

              {/* Tipo de Porta & Fabricante (Preenche automático no PDF do Checklist) */}
              <div className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold uppercase text-indigo-900 dark:text-indigo-200 text-[11px]">
                    Dados do Gabinete (Preenche no PDF do Checklist)
                  </span>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 text-[11px]">
                    Tipo de Porta
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {DOOR_TYPES.map((tipo) => {
                      const active =
                        (formData.checklistPdfData?.tipoPorta || '').trim().toUpperCase() === tipo;
                      return (
                        <button
                          key={tipo}
                          type="button"
                          disabled={isLockedForCurrentUser}
                          onClick={() =>
                            setFormData((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    checklistPdfData: {
                                      ...(prev.checklistPdfData || {}),
                                      tipoPorta: active ? '' : tipo,
                                    },
                                  }
                                : prev
                            )
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition disabled:opacity-60 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-indigo-400'
                          }`}
                        >
                          {tipo}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 text-[11px]">
                    Fabricante (Digite ou escolha)
                  </label>
                  <input
                    type="text"
                    readOnly={isLockedForCurrentUser}
                    value={formData.checklistPdfData?.fabricante || ''}
                    onChange={(e) => {
                      if (isLockedForCurrentUser) return;
                      setFormData((prev) =>
                        prev
                          ? {
                              ...prev,
                              checklistPdfData: {
                                ...(prev.checklistPdfData || {}),
                                fabricante: e.target.value.toUpperCase(),
                              },
                            }
                          : prev
                      );
                    }}
                    placeholder="Ex: METALFRIO, IMBERA, GELOPAR, FRICON..."
                    className={`w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold uppercase ${
                      isLockedForCurrentUser ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500' : 'bg-white dark:bg-slate-900'
                    }`}
                  />
                  {!isLockedForCurrentUser && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {['METALFRIO', 'IMBERA', 'GELOPAR', 'FRICON', 'HUSSMANN'].map((fab) => {
                        const active =
                          (formData.checklistPdfData?.fabricante || '').trim().toUpperCase() === fab;
                        return (
                          <button
                            key={fab}
                            type="button"
                            onClick={() =>
                              setFormData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      checklistPdfData: {
                                        ...(prev.checklistPdfData || {}),
                                        fabricante: active ? '' : fab,
                                      },
                                    }
                                  : prev
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition ${
                              active
                                ? 'bg-indigo-600 text-white border-indigo-700'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {fab}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Peças da Oficina (Checklist Ambev / Estoque) com Quantidade + Botão Pedir Peça */}
              <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPartsSection((v) => !v)}
                    className="flex-1 flex items-center justify-between gap-2 text-left min-w-0"
                  >
                    <div className="flex items-center gap-1.5 font-bold uppercase text-amber-900 dark:text-amber-200 truncate">
                      <Package className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="truncate">
                        Peças ({(formData.pecasSelecionadas || []).length})
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                      {showPartsSection ? 'Recolher' : 'Expandir'}
                    </span>
                  </button>
                  {!isLockedForCurrentUser && (
                    <button
                      type="button"
                      onClick={() => setPartsDrawerOpen(true)}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[11px] inline-flex items-center gap-1.5 shadow-xs shrink-0"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>Pedir Peça (Almox.)</span>
                    </button>
                  )}
                </div>

                {(formData.pecasSelecionadas || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(formData.pecasSelecionadas || []).map((part) => {
                      const q = Math.max(1, formData.pecasQuantidades?.[part] || 1);
                      return (
                        <div
                          key={part}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500 text-white text-[11px] font-bold"
                        >
                          <span className="truncate max-w-[160px]">{part}</span>
                          {!isLockedForCurrentUser && (
                            <button
                              type="button"
                              onClick={() => changePartQuantity(part, -1)}
                              className="p-0.5 rounded bg-black/15 hover:bg-black/25"
                              title="Diminuir quantidade"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                          )}
                          <span className="px-1 font-mono">{q}</span>
                          {!isLockedForCurrentUser && (
                            <button
                              type="button"
                              onClick={() => changePartQuantity(part, 1)}
                              className="p-0.5 rounded bg-black/15 hover:bg-black/25"
                              title="Aumentar quantidade"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {showPartsSection && (
                  <div className="space-y-2">
                    {!isLockedForCurrentUser && (
                      <>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                          <input
                            type="text"
                            value={partSearch}
                            onChange={(e) => setPartSearch(e.target.value)}
                            placeholder="Buscar peça do checklist Ambev..."
                            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                          {filteredPartsForSheet.map((part) => {
                            const selected = (formData.pecasSelecionadas || []).includes(part);
                            const qty = Math.max(1, formData.pecasQuantidades?.[part] || 1);
                            return (
                              <div
                                key={part}
                                className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-[11px] font-semibold ${
                                  selected
                                    ? 'bg-amber-100/90 dark:bg-amber-950/60 border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-100'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => togglePartSelection(part)}
                                  className="flex items-center gap-2 flex-1 min-w-0 text-left"
                                >
                                  <span
                                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                      selected
                                        ? 'bg-amber-500 border-amber-600 text-white'
                                        : 'border-slate-300 dark:border-slate-600'
                                    }`}
                                  >
                                    {selected && <Check className="w-3 h-3" />}
                                  </span>
                                  <span className="truncate">{part}</span>
                                </button>
                                {selected && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => changePartQuantity(part, -1)}
                                      className="w-6 h-6 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 flex items-center justify-center"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="w-5 text-center font-mono font-bold">{qty}</span>
                                    <button
                                      type="button"
                                      onClick={() => changePartQuantity(part, 1)}
                                      className="w-6 h-6 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 flex items-center justify-center"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                    <input
                      type="text"
                      readOnly={isLockedForCurrentUser}
                      value={formData.pecasObservacao || ''}
                      onChange={(e) => {
                        if (isLockedForCurrentUser) return;
                        setFormData({ ...formData, pecasObservacao: e.target.value });
                      }}
                      placeholder="Detalhe / observação sobre as peças (ex: dobradiça direita quebrada)..."
                      className={`w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${
                        isLockedForCurrentUser ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500' : 'bg-white dark:bg-slate-900'
                      }`}
                    />
                  </div>
                )}
              </div>

              {/* Opções de Sucata para o Checklist (SUCATA / ESTRUTURA / CARENAGEM / MODELO OBSOLETO) */}
              <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/50 dark:bg-rose-950/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold uppercase text-rose-900 dark:text-rose-200">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    <span>Sucata / Critério Final (Checklist)</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">

                  {(['ESTRUTURA', 'CARENAGEM', 'MODELO OBSOLETO'] as SucataMotivo[]).map((motivo) => {
                    const active = (formData.checklistPdfData?.sucataMotivos || []).includes(motivo);
                    return (
                      <button
                        key={motivo}
                        type="button"
                        disabled={isLockedForCurrentUser}
                        onClick={() => toggleSucataMotivo(motivo)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition disabled:opacity-60 disabled:cursor-not-allowed ${
                          active
                            ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {active ? `[X] ${motivo}` : motivo}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-rose-700/90 dark:text-rose-300/80">
                  Ao marcar Estrutura, Carenagem ou Modelo Obsoleto, o PDF do Checklist já sai com o [X] preenchido automaticamente.
                </p>
              </div>

              {/* Situação Atual — oculto para perfil TECNICO */}
              {!isRestrictedTech && (
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase">
                    Situação Atual
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {situacaoCatalog.map((s) => {
                      const active = formData.situacaoAtual === s.name;
                      return (
                        <button
                          key={s.name}
                          type="button"
                          onClick={() => setFormData({ ...formData, situacaoAtual: s.name })}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition border ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                          }`}
                        >
                          {s.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 7 Attachment Slots with Auto-Compression & Click-to-View */}
              <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700 dark:text-slate-300 uppercase text-xs flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-blue-600" />
                    Fotos / Anexos da Oficina ({(formData.anexos || []).length}/7)
                  </label>
                  {(formData.anexos || []).some((a) => a.pendingSync) && (
                    <button
                      type="button"
                      onClick={() => {
                        void retryPendingAttachmentUploadsDetailed().then((res) => {
                          if (res.syncedCount > 0) {
                            const syncedMap = new Map(
                              res.syncedItems.map((it) => [`${it.orderId}::${it.slot}`, it])
                            );
                            setFormData((prev) => {
                              if (!prev) return prev;
                              return {
                                ...prev,
                                anexos: (prev.anexos || []).map((a) => {
                                  const hit = syncedMap.get(`${prev.id}::${a.slot}`);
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
                            });
                            void refreshAttachmentLists({ orderId: formData.id, rg: formData.rg });
                            setToastMsg(`${res.syncedCount} foto(s) pendente(s) enviada(s) ao servidor!`);
                          } else {
                            setToastMsg('Ainda não foi possível enviar as fotos pendentes ao servidor.');
                          }
                          setTimeout(() => setToastMsg(''), 3500);
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold shadow-xs"
                    >
                      Reenviar Pendentes
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {ATTACHMENT_SLOTS.map((slotDef) => {
                    const existing = (formData.anexos || []).find((a) => a.slot === slotDef.key);
                    const isUploading = uploadingSlot === slotDef.key;
                    const isLoadingPreview = loadingPreviewSlot === slotDef.key;
                    const slotOwner = slotSourceOrderIds[slotDef.key];
                    const isInheritedFromOtherOs = Boolean(
                      existing &&
                        slotOwner &&
                        slotOwner !== formData.id &&
                        !(formData.integratedSources || []).some((s) => s.id === slotOwner)
                    );

                    return (
                      <div
                        key={slotDef.key}
                        className={`p-2.5 rounded-xl border flex flex-col justify-between gap-1.5 ${
                          existing?.pendingSync
                            ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700'
                            : existing
                            ? 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-300 dark:border-blue-800'
                            : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div
                          onClick={() => {
                            if (existing && !isLoadingPreview) {
                              void handlePreviewSlotPhoto(slotDef.key, slotDef.label, existing);
                            }
                          }}
                          className={existing ? 'cursor-pointer space-y-1.5' : 'space-y-1'}
                        >
                          <div className="font-bold text-[11px] uppercase text-slate-600 dark:text-slate-300">
                            {slotDef.label}
                          </div>
                          {existing ? (
                            <>
                              <div className="w-full h-24 rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                                <AttachmentThumb
                                  orderId={slotOwner || formData.id}
                                  rg={formData.rg}
                                  alternateOrderIds={Array.from(
                                    new Set([
                                      formData.id,
                                      ...((formData.integratedSources || []).map((s) => s.id).filter(Boolean)),
                                    ])
                                  )}
                                  meta={existing}
                                  onClick={() => {
                                    if (!isLoadingPreview) {
                                      void handlePreviewSlotPhoto(slotDef.key, slotDef.label, existing);
                                    }
                                  }}
                                  className="w-full h-full"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <div
                                  className={`text-[10px] font-mono font-semibold truncate ${
                                    existing.pendingSync
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-emerald-700 dark:text-emerald-300'
                                  }`}
                                  title={existing.fileName}
                                >
                                  {existing.fileName}
                                </div>
                                {existing.pendingSync ? (
                                  <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                    Pendente neste aparelho
                                  </div>
                                ) : isInheritedFromOtherOs ? (
                                  <div className="text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                    Histórico de outra OS
                                  </div>
                                ) : null}
                              </div>
                            </>
                          ) : (
                            <div className="h-16 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-[10px] text-slate-400">
                              Sem foto
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 pt-1">
                          {!isLockedForCurrentUser && (
                            <>
                              <label
                                className={`flex-1 py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-center font-bold text-[11px] flex items-center justify-center gap-1 shadow-sm active:scale-95 transition ${
                                  uploadingSlot ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                                }`}
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>{isUploading ? 'Salvando...' : existing ? 'Trocar' : 'Foto'}</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  capture="environment"
                                  className="hidden"
                                  disabled={Boolean(uploadingSlot) || isLockedForCurrentUser}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] || null;
                                    e.target.value = '';
                                    if (f) void handleAttachCameraOrGallery(slotDef.key, f);
                                  }}
                                />
                              </label>

                              <label
                                className={`p-1.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-200 transition ${
                                  uploadingSlot ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                                }`}
                                title="Escolher da galeria"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  disabled={Boolean(uploadingSlot) || isLockedForCurrentUser}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] || null;
                                    e.target.value = '';
                                    if (f) void handleAttachCameraOrGallery(slotDef.key, f);
                                  }}
                                />
                              </label>
                            </>
                          )}

                          {existing && (
                            <button
                              type="button"
                              disabled={isLoadingPreview}
                              onClick={() => void handlePreviewSlotPhoto(slotDef.key, slotDef.label, existing)}
                              className="px-2 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] inline-flex items-center gap-1 disabled:opacity-50"
                              title="Visualizar foto/anexo"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{isLoadingPreview ? '...' : 'Ver'}</span>
                            </button>
                          )}

                          {existing && !isLockedForCurrentUser && !isInheritedFromOtherOs && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSlotPhoto(slotDef.key)}
                              className="p-1.5 bg-rose-50 dark:bg-rose-950/50 text-rose-600 rounded-lg"
                              title="Remover foto"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Stock attachments linked to this RG (viewable by technician) */}
                {(() => {
                  const stockAtts = resolveStockAttachments(formData.rg);
                  if (stockAtts.length === 0) return null;
                  return (
                    <div className="p-2.5 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/50 dark:bg-sky-950/20 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-sky-800 dark:text-sky-200 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5" />
                        <span>Fotos / Anexos do Estoque ({stockAtts.length})</span>
                      </div>
                      <div className="space-y-1">
                        {stockAtts.map((st) => {
                          const loadingSt = loadingPreviewSlot === `stock-${st.id}`;
                          return (
                            <div
                              key={st.id}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800"
                            >
                              <button
                                type="button"
                                disabled={loadingSt}
                                onClick={() => void handlePreviewStockAttachment(st)}
                                className="flex-1 min-w-0 text-left font-mono text-[11px] font-semibold text-sky-800 dark:text-sky-200 truncate underline decoration-dotted"
                                title={st.original_name}
                              >
                                {st.original_name}
                              </button>
                              <button
                                type="button"
                                disabled={loadingSt}
                                onClick={() => void handlePreviewStockAttachment(st)}
                                className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white font-bold text-[10px] inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{loadingSt ? '...' : 'Ver'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Temperatura final & Observações */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 flex items-center gap-1">
                    <Thermometer className="w-3.5 h-3.5 text-sky-600" />
                    Temp. Final
                  </label>
                  <input
                    type="text"
                    readOnly={isLockedForCurrentUser}
                    value={formData.temperaturaFinal || ''}
                    onChange={(e) => {
                      if (isLockedForCurrentUser) return;
                      setFormData({ ...formData, temperaturaFinal: e.target.value });
                    }}
                    placeholder="Ex: 3.5 °C"
                    className={`w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-mono ${
                      isLockedForCurrentUser ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500' : 'bg-white dark:bg-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Técnico Resp.
                  </label>
                  <input
                    type="text"
                    readOnly={isRestrictedTech}
                    value={formData.tecnicoResponsavel || user.full_name}
                    onChange={(e) => setFormData({ ...formData, tecnicoResponsavel: e.target.value })}
                    className={`w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${
                      isRestrictedTech
                        ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500'
                        : 'bg-white dark:bg-slate-800'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Observações do Técnico
                </label>
                <textarea
                  rows={2}
                  readOnly={isLockedForCurrentUser}
                  value={formData.observacoes || ''}
                  onChange={(e) => {
                    if (isLockedForCurrentUser) return;
                    setFormData({ ...formData, observacoes: e.target.value });
                  }}
                  placeholder="Observações extras..."
                  className={`w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${
                    isLockedForCurrentUser ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500' : 'bg-white dark:bg-slate-800'
                  }`}
                />
              </div>
            </div>

            {/* Sheet Footer: Lock + Solicitar Reabertura OR Terminei + Parado + Peças + Salvar */}
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-2">
              {parecerError && !isLockedForCurrentUser && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="leading-snug">{parecerError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={focusParecerInput}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold shrink-0"
                  >
                    Ir ao Parecer
                  </button>
                </div>
              )}
              {isLockedForCurrentUser ? (
                isBlockedByOffice ? (
                  <div className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200 font-extrabold text-xs flex items-center justify-center gap-2 text-center">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>OS bloqueada pela Oficina — Nenhuma alteração permitida</span>
                  </div>
                ) : isUnauthorizedForTech ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenReqReason(formData.solicitacaoAberturaMotivo || '');
                      setOpenReqModalOpen(true);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md active:scale-95 transition"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {formData.solicitacaoAbertura
                        ? 'Liberação já pedida · Atualizar pedido ao ADM'
                        : 'Pedir Liberação ao ADM'}
                    </span>
                  </button>
                ) : isWaitingTrocaPeca ? (
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 font-extrabold text-xs flex items-center justify-center gap-1.5 text-center">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>Aguardando aprovação ADM</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReturnAdmReason(formData.devolvidoAoAdmMotivo || '');
                        setReturnAdmModalOpen(true);
                      }}
                      className="min-h-[44px] px-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shrink-0"
                    >
                      <CornerUpLeft className="w-4 h-4" />
                      <span>Devolver ao ADM (Dúvida)</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setReopenReason(formData.solicitacaoReaberturaMotivo || '');
                      setReopenModalOpen(true);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md active:scale-95 transition"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>
                      {hasReopenRequest(formData)
                        ? 'Reabertura já pedida · Atualizar motivo'
                        : 'Pedir Reabertura da OS ao ADM'}
                    </span>
                  </button>
                )
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {isOrderAwaitingConference(formData) ? (
                      <button
                        type="button"
                        disabled={finishBusy}
                        onClick={() => void handleUndoTechFinish()}
                        className="min-h-[48px] px-3 rounded-xl bg-purple-100 dark:bg-purple-950/60 border-2 border-purple-400 text-purple-900 dark:text-purple-100 font-extrabold text-sm flex items-center justify-center gap-1.5 active:scale-95 transition disabled:opacity-50"
                      >
                        <Undo2 className="w-4 h-4" />
                        <span>Desfazer Envio</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={saving || finishBusy}
                        onClick={() => {
                          if (!validateParecerBeforeSave()) return;
                          if (doesOrderRequireTrocaPecaApproval(formData)) {
                            setToastMsg('2ª solicitação de TROCA DE PEÇA exige aprovação do ADM antes de finalizar. Clique em "Enviar p/ Aprovação ADM" abaixo.');
                            setTimeout(() => setToastMsg(''), 4000);
                            return;
                          }
                          setFinishObs('');
                          setFinishError('');
                          setFinishModalOpen(true);
                        }}
                        className="min-h-[48px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-5 h-5 shrink-0" />
                        <span>
                          {!doesOrderRequireTrocaPecaApproval(formData) &&
                          isParecerTrocaDePeca(formData.parecerTecnico) &&
                          formData.trocaPecaAprovacaoStatus !== 'APROVADO'
                            ? 'Enviar Pedido & Finalizar'
                            : 'Finalizar p/ Conferência'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={saving || pauseBusy}
                      onClick={() => {
                        setPauseReason((formData.motivoParada as OrderPauseReason) || '');
                        setPauseDetail(formData.motivoParadaDetalhe || '');
                        setPausePartName(formData.motivoParadaPecaNome || '');
                        setPauseModalOpen(true);
                      }}
                      className="min-h-[48px] px-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition disabled:opacity-50"
                    >
                      <PauseCircle className="w-5 h-5 shrink-0" />
                      <span>Pausar / Falta Peça</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {!selectedItem.stockEq && (
                      <button
                        type="button"
                        onClick={() => {
                          setReturnAdmReason(formData.devolvidoAoAdmMotivo || '');
                          setReturnAdmModalOpen(true);
                        }}
                        className="min-h-[44px] px-3 rounded-xl border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/40 text-violet-900 dark:text-violet-200 font-bold text-xs flex items-center justify-center gap-1.5"
                        title="Enviar dúvida ou problema desta OS para análise do administrativo"
                      >
                        <CornerUpLeft className="w-4 h-4 shrink-0" />
                        <span>Devolver ao ADM</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveModal(false)}
                      className="flex-1 min-h-[44px] px-4 rounded-xl text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 active:scale-95 transition"
                      style={{ backgroundColor: 'var(--tec-button-bg)' }}
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        {saving
                          ? 'Salvando...'
                          : doesOrderRequireTrocaPecaApproval(formData)
                          ? 'Enviar p/ Aprovação ADM'
                          : isParecerTrocaDePeca(formData.parecerTecnico) && formData.trocaPecaAprovacaoStatus !== 'APROVADO'
                          ? 'Enviar Pedido de Peças'
                          : formData.devolvidoAoTecnicoMotivo
                          ? 'Salvar Tratativa'
                          : 'Salvar Andamento'}
                      </span>
                    </button>

                    {canConcludeHere && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveModal(true)}
                        className="min-h-[44px] px-3 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs flex items-center justify-center gap-1 shadow-sm disabled:opacity-50"
                        title="Concluir Ordem de Serviço (Admin/Supervisor)"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Concluir OS</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação: Terminei -> Aguardando Conferência */}
      {finishModalOpen && formData && (
        <div
          className="fixed inset-0 z-[105] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (finishBusy) return;
            setFinishError('');
            setFinishModalOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-emerald-300 dark:border-emerald-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <span>Confirmar serviço terminado?</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  RG <strong className="font-mono">{formData.rg}</strong> · {formData.marca} {formData.modelo}
                </p>
              </div>
              <button
                type="button"
                disabled={finishBusy}
                onClick={() => {
                  setFinishError('');
                  setFinishModalOpen(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-xs text-purple-900 dark:text-purple-200">
              A OS será enviada para <strong>AGUARDANDO CONFERÊNCIA</strong> e o Administrador/Supervisor receberá um aviso na hora. O estoque não será alterado até a conferência final.
            </div>

            {finishError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-xs font-bold text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{finishError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Observação opcional para quem vai conferir
              </label>
              <textarea
                rows={3}
                value={finishObs}
                onChange={(e) => setFinishObs(e.target.value)}
                placeholder="Ex: Testada e higienizada, pronta para conferência..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={finishBusy}
                onClick={() => {
                  setFinishError('');
                  setFinishModalOpen(false);
                }}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200 disabled:opacity-40"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={finishBusy}
                onClick={() => void handleConfirmTechFinish()}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-md disabled:opacity-50"
              >
                {finishBusy ? 'Enviando...' : 'Sim, Terminei'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Solicitar Abertura de OS ao ADM */}
      {openReqModalOpen && formData && (
        <div
          className="fixed inset-0 z-[107] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpenReqModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-blue-300 dark:border-blue-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Send className="w-5 h-5 text-blue-600" />
                  <span>Pedir Liberação da OS ao ADM</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  RG <strong className="font-mono">{formData.rg}</strong> · {formData.marca} {formData.modelo}
                </p>
              </div>
              <button type="button" onClick={() => setOpenReqModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200">
              O administrativo será notificado e poderá liberar esta OS para você iniciar o serviço (ou informar o motivo caso ainda não possa iniciar).
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Observação / motivo (opcional)
              </label>
              <textarea
                rows={3}
                value={openReqReason}
                onChange={(e) => setOpenReqReason(e.target.value)}
                placeholder="Ex.: Equipamento já está na bancada para iniciar higienização..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOpenReqModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={openReqBusy}
                onClick={() => void handleSubmitOpenRequest()}
                className="flex-1 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs shadow-md disabled:opacity-50"
              >
                {openReqBusy ? 'Enviando...' : 'Enviar Pedido de Liberação'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Devolver OS ao ADM */}
      {returnAdmModalOpen && formData && (
        <div
          className="fixed inset-0 z-[107] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setReturnAdmModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-violet-300 dark:border-violet-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <CornerUpLeft className="w-5 h-5 text-violet-600" />
                  <span>Devolver OS ao ADM</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  RG <strong className="font-mono">{formData.rg}</strong> · {formData.marca} {formData.modelo}
                </p>
              </div>
              <button type="button" onClick={() => setReturnAdmModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-xs text-violet-900 dark:text-violet-200">
              Informe o motivo da devolução, dúvida ou problema encontrado. O painel administrativo receberá um alerta imediato.
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                'Dúvida sobre orçamento / peças',
                'Equipamento diverge do cadastro',
                'Aguardando definição do ADM',
                'Necessita nova OS / reprocesso',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReturnAdmReason(preset)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    returnAdmReason === preset
                      ? 'bg-violet-600 text-white border-violet-700'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Motivo / dúvida para o administrativo <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={3}
                value={returnAdmReason}
                onChange={(e) => setReturnAdmReason(e.target.value)}
                placeholder="Descreva o problema ou dúvida para análise administrativa..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReturnAdmModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={returnAdmBusy || !returnAdmReason.trim()}
                onClick={() => void handleSubmitReturnToAdm()}
                className="flex-1 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-extrabold text-xs shadow-md disabled:opacity-50"
              >
                {returnAdmBusy ? 'Devolvendo...' : 'Devolver ao ADM'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Solicitar Reabertura ao Escritório */}
      {reopenModalOpen && formData && (
        <div
          className="fixed inset-0 z-[106] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setReopenModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-amber-300 dark:border-amber-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-amber-600" />
                  <span>Pedir Reabertura da OS ao ADM</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  RG <strong className="font-mono">{formData.rg}</strong> · {formData.marca} {formData.modelo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReopenModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
              O escritório receberá um alerta imediato com o motivo abaixo. Assim que o responsável devolver a OS para você, a edição será liberada novamente.
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">Atalhos rápidos</div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Faltou foto / anexo',
                  'Ajustar parecer ou peças',
                  'Corrigir temperatura / checklist',
                  'Peça adicional necessária',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReopenReason(preset)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      reopenReason === preset
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Motivo da solicitação <span className="text-rose-600">*</span>
              </label>
              <textarea
                rows={3}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Descreva o que precisa ajustar nesta OS..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReopenModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={reopenBusy || !reopenReason.trim()}
                onClick={() => void handleSubmitReopenRequest()}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-sm shadow-md disabled:opacity-40"
              >
                {reopenBusy ? 'Enviando...' : 'Enviar Solicitação'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Marcar OS como Parada com motivo obrigatório */}
      {pauseModalOpen && formData && (
        <div
          className="fixed inset-0 z-[105] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPauseModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-orange-300 dark:border-orange-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <PauseCircle className="w-5 h-5 text-orange-600" />
                  <span>Marcar OS como Parada</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Escolha o motivo obrigatório para pausar RG <strong className="font-mono">{formData.rg}</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPauseModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {ORDER_PAUSE_REASONS.map((opt) => {
                const active = pauseReason === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPauseReason(opt.value)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-extrabold transition ${
                      active
                        ? 'bg-orange-600 text-white border-orange-700 shadow'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {pauseReason === 'PECA' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Qual peça está faltando?
                </label>
                <input
                  type="text"
                  value={pausePartName}
                  onChange={(e) => setPausePartName(e.target.value)}
                  placeholder="Ex: Termostato, borracha da porta, compressor..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Detalhe da parada (opcional)
              </label>
              <textarea
                rows={2}
                value={pauseDetail}
                onChange={(e) => setPauseDetail(e.target.value)}
                placeholder="Descreva rapidamente o que falta para continuar..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPauseModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!pauseReason || pauseBusy}
                onClick={() => void handleConfirmPause()}
                className="flex-1 min-h-[44px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-extrabold text-sm shadow-md disabled:opacity-40"
              >
                {pauseBusy ? 'Salvando...' : 'Confirmar Parada'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drawer: Ver e Pedir Peças */}
      {partsDrawerOpen && (
        <div
          className="fixed inset-0 z-[105] bg-slate-950/75 backdrop-blur-sm flex flex-col justify-end sm:justify-center p-0 sm:p-4"
          onClick={() => setPartsDrawerOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-h-[85vh] max-w-lg w-full mx-auto flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-amber-600" />
                  <span>Ver e Pedir Peças da Oficina</span>
                </h3>
                {formData && (
                  <p className="text-[11px] text-slate-500">
                    Pedido será vinculado à OS RG <strong className="font-mono">{formData.rg}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPartsDrawerOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={partsDrawerSearch}
                  onChange={(e) => setPartsDrawerSearch(e.target.value)}
                  placeholder="Buscar peça por nome, código ou modelo..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
              {(() => {
                const q = partsDrawerSearch.trim().toLowerCase();
                const merged: Array<{
                  key: string;
                  id?: number;
                  name: string;
                  code?: string;
                  quantity?: number;
                  min_stock?: number;
                  address_code?: string;
                  compatible_models?: string;
                }> = [];
                const seen = new Set<string>();
                for (const wp of warehouseParts) {
                  const k = wp.name.trim().toUpperCase();
                  seen.add(k);
                  merged.push({ key: `wp-${wp.id || k}`, ...wp });
                }
                for (const name of availablePartsList) {
                  const k = name.trim().toUpperCase();
                  if (seen.has(k)) continue;
                  seen.add(k);
                  const legacy = config.partsStock?.[name];
                  merged.push({
                    key: `cat-${k}`,
                    name,
                    quantity: legacy?.quantity,
                    min_stock: legacy?.minStock,
                    address_code: legacy?.location,
                  });
                }
                const filtered = q
                  ? merged.filter(
                      (p) =>
                        p.name.toLowerCase().includes(q) ||
                        (p.code || '').toLowerCase().includes(q) ||
                        (p.compatible_models || '').toLowerCase().includes(q) ||
                        (p.address_code || '').toLowerCase().includes(q)
                    )
                  : merged;

                if (filtered.length === 0) {
                  return (
                    <div className="py-8 text-center text-slate-400 space-y-2">
                      <div>Nenhuma peça encontrada com &quot;{partsDrawerSearch}&quot;.</div>
                      {partsDrawerSearch.trim() && (
                        <button
                          type="button"
                          onClick={() => void handleRequestPart(partsDrawerSearch.trim())}
                          className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold text-xs"
                        >
                          Pedir &quot;{partsDrawerSearch.trim()}&quot; mesmo assim
                        </button>
                      )}
                    </div>
                  );
                }

                return filtered.slice(0, 60).map((p) => {
                  const low =
                    typeof p.quantity === 'number' &&
                    typeof p.min_stock === 'number' &&
                    p.quantity <= p.min_stock;
                  return (
                    <div
                      key={p.key}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">{p.name}</div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-2">
                          {p.code && <span className="font-mono">Cód: {p.code}</span>}
                          {p.address_code && <span className="font-mono text-indigo-600 dark:text-indigo-400">{p.address_code}</span>}
                          {typeof p.quantity === 'number' && (
                            <span className={low ? 'text-rose-600 font-bold' : 'text-emerald-700 dark:text-emerald-400 font-semibold'}>
                              Estoque: {p.quantity}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={partRequestSending === p.name}
                        onClick={() => void handleRequestPart(p.name, p.id)}
                        className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 disabled:opacity-50"
                      >
                        {partRequestSending === p.name ? '...' : 'Pedir'}
                      </button>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image & PDF Lightbox */}
      {previewPhoto && (() => {
        const lowerName = previewPhoto.fileName.toLowerCase();
        const lowerMime = (previewPhoto.mimeType || '').toLowerCase();
        const isPdf = lowerMime.includes('pdf') || lowerName.endsWith('.pdf');
        const isImage =
          !isPdf &&
          (lowerMime.startsWith('image/') ||
            /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(lowerName) ||
            lowerMime === 'application/octet-stream' ||
            !lowerMime);

        return (
          <div
            className="fixed inset-0 z-[115] bg-slate-950/90 flex flex-col items-center justify-center p-2 sm:p-4"
            onClick={closePreviewPhoto}
          >
            <div
              className="w-full max-w-2xl bg-slate-900 rounded-2xl border border-slate-700 overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-slate-800 text-white">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs uppercase text-blue-400">{previewPhoto.label}</span>
                    {currentOrderGallery.length > 1 && previewGalleryIndex >= 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10px] font-bold tabular-nums">
                        {previewGalleryIndex + 1} / {currentOrderGallery.length}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-300 truncate">{previewPhoto.fileName}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isImage && !previewImgError && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"
                        title="Diminuir Zoom"
                      >
                        <ZoomOut className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"
                        title="Aumentar Zoom"
                      >
                        <ZoomIn className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"
                        title="Girar 90°"
                      >
                        <RotateCw className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <a
                    href={previewPhoto.url}
                    download={previewPhoto.fileName}
                    className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                    title="Baixar arquivo"
                  >
                    <Download className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={closePreviewPhoto}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="relative p-2 bg-black flex-1 flex items-center justify-center min-h-[45vh] max-h-[75vh] overflow-auto">
                {currentOrderGallery.length > 1 && previewGalleryIndex >= 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => navigatePreviewGallery(-1)}
                      aria-label="Foto anterior"
                      className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-600 flex items-center justify-center shadow-lg"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigatePreviewGallery(1)}
                      aria-label="Próxima foto"
                      className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-900/80 hover:bg-slate-800 text-white border border-slate-600 flex items-center justify-center shadow-lg"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
                {isPdf ? (
                  <iframe
                    src={previewPhoto.url}
                    title={previewPhoto.fileName}
                    className="w-full h-[70vh] rounded-lg bg-white border-0"
                  />
                ) : isImage && !previewImgError ? (
                  <img
                    src={previewPhoto.url}
                    alt={previewPhoto.fileName}
                    onError={() => setPreviewImgError(true)}
                    style={{
                      transform: `scale(${previewZoom}) rotate(${previewRotation}deg)`,
                      transition: 'transform 0.15s ease',
                    }}
                    className="max-w-full max-h-[70vh] object-contain rounded-lg"
                  />
                ) : (
                  <div className="p-6 text-center text-slate-200 space-y-3">
                    <FileText className="w-10 h-10 text-amber-400 mx-auto" />
                    <div className="text-xs font-semibold">
                      Não foi possível renderizar prévia direta ({previewPhoto.fileName}).
                    </div>
                    <a
                      href={previewPhoto.url}
                      download={previewPhoto.fileName}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                    >
                      <Download className="w-4 h-4" />
                      <span>Baixar Arquivo</span>
                    </a>
                  </div>
                )}
              </div>
              {currentOrderGallery.length > 1 && (
                <div className="px-3 py-2 bg-slate-950 border-t border-slate-800 flex items-center gap-1.5 overflow-x-auto">
                  {currentOrderGallery.map((g, idx) => (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => {
                        if (g.kind === 'slot' && g.slot && g.meta) {
                          void handlePreviewSlotPhoto(g.slot, g.label, g.meta);
                        } else if (g.kind === 'stock' && g.stockAtt) {
                          void handlePreviewStockAttachment(g.stockAtt);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border transition ${
                        idx === previewGalleryIndex
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      {idx + 1}. {g.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* QR Code Modal */}
      {qrModalItem && (
        <div
          className="fixed inset-0 z-[105] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setQrModalItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl border border-slate-200 dark:border-slate-800 text-center"
          >
            <div className="no-print flex items-center justify-between">
              <span className="font-bold text-sm text-slate-800 dark:text-slate-200">Etiqueta QR Code</span>
              <button type="button" onClick={() => setQrModalItem(null)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div id="tech-qr-print-sheet" className="space-y-3">
              <div className="bg-white p-4 rounded-xl border border-slate-200 inline-block mx-auto">
                {qrCodeUrl ? (
                  <img src={qrCodeUrl} alt={`QR Code RG ${qrModalItem.rg}`} className="w-48 h-48 object-contain mx-auto" />
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">Gerando QR...</div>
                )}
              </div>
              <div>
                <div className="font-mono font-bold text-base text-slate-900 dark:text-white">RG {qrModalItem.rg}</div>
                <div className="text-xs text-slate-500">
                  {qrModalItem.marca} · {qrModalItem.modelo} {qrModalItem.osNumber && `· OS ${qrModalItem.osNumber}`}
                </div>
              </div>
            </div>
            <div className="no-print flex gap-2">
              <button
                type="button"
                disabled={!qrCodeUrl}
                onClick={handlePrintQrSafe}
                className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scanner Modal (Câmera QR/Barras + OCR + Digitação) */}
      {isScannerOpen && (
        <div
          className="fixed inset-0 z-[105] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            stopScanCamera();
            setIsScannerOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl border border-slate-200 dark:border-slate-800"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5 text-slate-900 dark:text-white">
                <ScanBarcode className="w-4 h-4 text-blue-600" />
                Localizar por Câmera ou RG
              </span>
              <button
                type="button"
                onClick={() => {
                  stopScanCamera();
                  setIsScannerOpen(false);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              ref={scanNativePhotoRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleScanNativePhoto}
              className="hidden"
            />

            {!cameraActive && (
              <div className="space-y-2">
                {liveCameraSupported && (
                  <button
                    type="button"
                    onClick={startScanCamera}
                    className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Abrir Câmera ao Vivo (QR, Barras ou RG)</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={ocrBusy}
                  onClick={() => scanNativePhotoRef.current?.click()}
                  className={`w-full py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow disabled:opacity-60 ${
                    liveCameraSupported
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {ocrBusy
                      ? 'Lendo RG / Código...'
                      : liveCameraSupported
                      ? 'Tirar Foto com Câmera Nativa (Macro)'
                      : 'Tirar Foto com Câmera (QR, Barras ou RG)'}
                  </span>
                </button>
                {!liveCameraSupported && (httpsSuggestion?.tunnelUrl || httpsSuggestion?.httpsUrl) && (
                  <a
                    href={httpsSuggestion.tunnelUrl || httpsSuggestion.httpsUrl || '#'}
                    className="w-full py-2 px-3 rounded-xl border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-semibold text-[11px] flex items-center justify-center gap-1.5"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Ativar Câmera ao Vivo (HTTPS)</span>
                  </a>
                )}
              </div>
            )}

            {/* Always mounted so scanVideoRef.current is NEVER null on first open */}
            <div className={cameraActive ? 'space-y-2' : 'hidden'}>
              <div className="relative rounded-xl overflow-hidden bg-black">
                <video ref={scanVideoRef} className="w-full max-h-56 object-cover" muted playsInline />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-4/5 h-12 border-2 border-emerald-400 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.4)] flex items-center justify-center">
                    <span className="text-[10px] font-mono font-bold uppercase text-emerald-200 bg-black/60 px-2 py-0.5 rounded">
                      Alinhe SÓ o RG ou código
                    </span>
                  </div>
                </div>
                <canvas ref={scanCanvasRef} className="hidden" />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={ocrBusy}
                  onClick={handleOcrCapture}
                  className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{ocrBusy ? 'Lendo RG...' : 'Ler só RG (OCR)'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopScanCamera}
                  className="px-3 py-2 rounded-xl bg-slate-700 text-white font-bold text-xs flex items-center gap-1"
                >
                  <StopCircle className="w-3.5 h-3.5" />
                  <span>Parar</span>
                </button>
              </div>
            </div>

            {cameraErr && (
              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px]">
                {cameraErr}
              </div>
            )}

            <input
              type="text"
              value={scanRgInput}
              onChange={(e) => setScanRgInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && scanRgInput.trim()) {
                  applyScannedCode(scanRgInput);
                }
              }}
              placeholder="Ou digite o RG / Etiqueta..."
              className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => {
                if (scanRgInput.trim()) applyScannedCode(scanRgInput);
              }}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs shadow"
            >
              Buscar Equipamento
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
