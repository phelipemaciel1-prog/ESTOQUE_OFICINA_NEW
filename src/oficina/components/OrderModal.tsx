import React, { useState, useEffect, useMemo, useRef } from 'react';
import { apiFetch } from '../../lib/api';
import { CopyRgButton } from '../../components/ui/CopyRgButton';
import type { Equipment } from '../../types';
import {
  ServiceOrder,
  AppConfig,
  AttachmentSlotKey,
  ATTACHMENT_SLOTS,
  CHECKLIST_PARTS,
  DOOR_TYPES,
  CANONICAL_OFICINA_SITUATIONS,
  ORDER_PRIORITIES,
  ORDER_PAUSE_REASONS,
  OPERATIONAL_STAGES,
  TECH_PRIORITY_SEALS,
  type OperationalStage,
  type OrderPriority,
  type OrderPauseReason,
  type TechnicianUserOption,
  OrderAttachmentMeta,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  type SucataMotivo,
  buildReopenToCheckPatch,
  canRoleEvaluateOrder,
  formatPartsSummaryWithQuantities,
  getTodayFormatted,
  getTodayIsoLocal,
  getNowTimestampPtBr,
  getEffectiveFeatures,
  getTechPrioritySealMeta,
  getOrderEvaluatorName,
  getOrderOpenDays,
  getOrderOverdueDays,
  hasOrderBeenTouched,
  isChecklistDone,
  isOrderAuthorizedForTechnician,
  isOrderWaitingTrocaPecaApproval,
  isPlaceholderParecer,
  isParecerEmpty,
  parseBrDateToDate,
  isOrderCompleted,
  isOrderBlocked,
  isOrderAwaitingConference,
  isOrderChecked,
  hasReopenRequest,
  getOrderConferenceOrigin,
  resolveOrderOperationalStage,
  shiftIsoDateLocal,
  situationRequiresPauseReason,
  sortOptionsPtBr,
} from '../types';
import {
  findOpenRgOrders,
  findOrderDuplicateCandidates,
  normalizeOrderRg,
} from '../utils/orderIntegration';
import { getStockOrderFields, type StockOrderFields } from '../utils/stockOrderFields';
import {
  buildAttachmentFileName,
  saveAttachmentFile,
  deleteAttachmentFile,
  getAttachmentFile,
  isHeicAttachment,
  retryPendingAttachmentUploadsDetailed,
  extractDroppedFile,
  extractPastedFileFromClipboard,
  readClipboardApiImage,
  getLinkedLocalFolder,
} from '../utils/attachmentsDb';
import { isServerAttachmentNewer } from '../utils/attachmentHydration';
import {
  approvePartSwapOnServer,
  authorizeOrderOnServer,
  dismissOrderReopen,
  fetchWorkshopPartsCatalog,
  getServerAttachmentRawUrl,
  resolveReturnToAdmOnServer,
  respondOpenRequestOnServer,
  returnOrderToTech,
  type WorkshopPartCatalogItem,
} from '../utils/networkSync';
import {
  canNativeShareFile,
  copyOrderAttachmentImage,
  downloadBlobFile,
  isImageAttachment,
  isInternalAttachmentDragging,
  markInternalAttachmentDragEnd,
  markInternalAttachmentDragStart,
  openOrderAttachmentsInWindowsExplorer,
  prepareAttachmentDragTransfer,
  shareOrderAttachmentFile,
  tryStartDesktopNativeAttachmentDrag,
} from '../utils/attachmentShare';
import { DateInput } from './DateInput';
import { OrderNotesBox } from './OrderNotesBox';
import { OrderWarehousePartsPanel } from './OrderWarehousePartsPanel';
import {
  classifyAdminKanbanColumn,
  type AdminKanbanColumnKey,
} from './OficinaKanbanBoard';
import {
  X,
  Check,
  Search,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  AlertCircle,
  AlertTriangle,
  Paperclip,
  Eye,
  FileText,
  Trash2,
  Download,
  Upload,
  FolderOpen,
  ClipboardPaste,
  History,
  Image as ImageIcon,
  Minus,
  Plus,
  QrCode,
  Save,
  Thermometer,
  Clock,
  Copy,
  Share2,
  Wrench,
  Flame,
  FileCheck2,
  Lock,
  Unlock,
  RotateCcw,
  Send,
  CalendarDays,
  Columns3,
} from 'lucide-react';

interface OrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (order: ServiceOrder) => void;
  onRequestMerge: (
    order: ServiceOrder,
    candidates: ServiceOrder[],
    reason?: 'open_rg' | 'os_orcamento' | 'os_reprocesso' | null
  ) => void;
  onOpenExistingOrder?: (order: ServiceOrder) => void;
  initialOrder?: ServiceOrder | null;
  existingOrders: ServiceOrder[];
  partsList: string[];
  config: AppConfig;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onOpenFolderForSlot?: (
    slot: AttachmentSlotKey,
    onPicked: (file: File) => void
  ) => void;
  onOpenFolderManager?: () => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onOpenQrLabel?: (order: ServiceOrder) => void;
  onOpenChecklistPdf?: (order: ServiceOrder) => void;
  onOpenPartsTab?: () => void;
  onAttachmentChanged?: (orderId: string, nextAnexos: OrderAttachmentMeta[]) => void;
  onOrderUpdated?: (order: ServiceOrder, updatedAt?: number) => void;
  canEdit?: boolean;
  canConclude?: boolean;
  canReturnToTech?: boolean;
  userRole?: string;
  currentUserName?: string;
  technicianUsers?: TechnicianUserOption[];
}

function mergeOptions(list: string[], currentValue?: string): string[] {
  const clean = (currentValue || '').trim();
  const base = clean ? [clean, ...list] : [...list];
  return sortOptionsPtBr(base);
}

function normalizeStockLookupRg(value: string): string {
  return value.trim().replace(/[^a-z0-9]/gi, '').toUpperCase();
}

const SlotThumbnail: React.FC<{
  orderId: string;
  alternateOrderIds?: string[];
  rg?: string;
  meta: OrderAttachmentMeta;
  onClick: () => void;
}> = ({ orderId, alternateOrderIds, rg, meta, onClick }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [dragBlobUrl, setDragBlobUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const isImg = isImageAttachment(meta.fileName, meta.mimeType) && !isHeicAttachment(meta.fileName, meta.mimeType);

  const altIdsKey = (alternateOrderIds || []).join('|');
  const cacheKey = `${meta.uploadedAt || ''}|${meta.fileName || ''}|${meta.size || 0}`;
  const rawDownloadUrl = getServerAttachmentRawUrl(orderId, meta.slot, true, rg || '', cacheKey);

  useEffect(() => {
    let alive = true;
    let createdBlobUrl: string | null = null;
    setBroken(false);
    setDragBlobUrl(null);

    if (isImg) {
      const rawUrl = getServerAttachmentRawUrl(orderId, meta.slot, false, rg, cacheKey);
      if (rawUrl) {
        setSrc(rawUrl);
      } else {
        setSrc(null);
      }
    } else {
      setSrc(null);
    }

    // Preload in-memory blob URL so dragging from the thumbnail is instant and reliable
    void getAttachmentFile(orderId, meta.slot, rg || '', alternateOrderIds, {
      expectedUploadedAt: meta.uploadedAt,
      expectedFileName: meta.fileName,
    }).then((rec) => {
      if (!alive || !rec) return;
      createdBlobUrl = URL.createObjectURL(rec.blob);
      setDragBlobUrl(createdBlobUrl);
      if (isImg) {
        setSrc((prev) => prev || createdBlobUrl);
      }
    });

    return () => {
      alive = false;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [orderId, rg, meta.slot, meta.fileName, meta.uploadedAt, meta.size, isImg, altIdsKey, cacheKey]);

  const handleImgError = () => {
    if (dragBlobUrl && src !== dragBlobUrl) {
      setSrc(dragBlobUrl);
      return;
    }
    if (src && !src.startsWith('blob:')) {
      void getAttachmentFile(orderId, meta.slot, rg || '', alternateOrderIds, {
        expectedUploadedAt: meta.uploadedAt,
        expectedFileName: meta.fileName,
      }).then((rec) => {
        if (rec) {
          const nextUrl = URL.createObjectURL(rec.blob);
          setDragBlobUrl(nextUrl);
          setSrc(nextUrl);
        } else {
          setBroken(true);
        }
      });
    } else {
      setBroken(true);
    }
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (
      tryStartDesktopNativeAttachmentDrag(e, {
        orderId,
        slot: meta.slot,
        rg: rg || '',
        osLabel: rg || orderId,
        alternateOrderIds,
      })
    ) {
      return;
    }
    prepareAttachmentDragTransfer(e, {
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      objectUrl: dragBlobUrl,
      rawUrl: rawDownloadUrl,
      dragPreviewEl: imgRef.current,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    }
  };

  if (!isImg) {
    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={handleDragStart}
        onDragEnd={markInternalAttachmentDragEnd}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        onKeyDown={handleKeyDown}
        className="w-full h-24 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center gap-1 text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition cursor-grab active:cursor-grabbing select-none"
        title="Clique para abrir ou arraste direto para o WhatsApp Desktop / pasta"
      >
        <FileText className="w-6 h-6 text-rose-500 pointer-events-none" />
        <span className="text-[10px] font-semibold uppercase pointer-events-none">
          {isHeicAttachment(meta.fileName, meta.mimeType) ? 'HEIC (iPhone)' : 'Documento'}
        </span>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={handleKeyDown}
      className="w-full h-24 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center group relative"
      title="Clique para ampliar ou arraste direto para o WhatsApp / pasta"
    >
      {src && !broken ? (
        <img
          ref={imgRef}
          src={src}
          alt={meta.fileName}
          title={meta.fileName}
          draggable={true}
          onDragStart={(e) => {
            e.stopPropagation();
            if (
              tryStartDesktopNativeAttachmentDrag(e, {
                orderId,
                slot: meta.slot,
                rg: rg || '',
                osLabel: rg || orderId,
                alternateOrderIds,
              })
            ) {
              return;
            }
            markInternalAttachmentDragStart();
          }}
          onDragEnd={markInternalAttachmentDragEnd}
          referrerPolicy="no-referrer"
          onError={handleImgError}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform cursor-grab active:cursor-grabbing"
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
          <ImageIcon className="w-5 h-5" />
          <span className="text-[10px]">Abrir foto</span>
        </div>
      )}
    </div>
  );
};

export const OrderModal: React.FC<OrderModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onRequestMerge,
  initialOrder,
  existingOrders,
  partsList,
  config,
  onOpenAttachment,
  onOpenFolderForSlot,
  onOpenFolderManager,
  onOpenRgHistory,
  onOpenQrLabel,
  onOpenChecklistPdf,
  canEdit: rawCanEdit = true,
  canConclude = true,
  canReturnToTech = false,
  userRole,
  currentUserName,
  technicianUsers = [],
  onOpenPartsTab,
  onAttachmentChanged,
  onOrderUpdated,
  onOpenExistingOrder,
}) => {
  const [admReturnReply, setAdmReturnReply] = useState('');
  const [openRefuseReason, setOpenRefuseReason] = useState('');
  const [partSwapNote, setPartSwapNote] = useState('');
  const [workflowActionBusy, setWorkflowActionBusy] = useState(false);
  const evaluatorAllowed = canRoleEvaluateOrder(userRole);
  const canManageTechRequests = userRole !== 'TECNICO' && (rawCanEdit || canConclude || canReturnToTech);

  const createEmptyOrder = (): ServiceOrder => ({
    id: `os-${Date.now()}`,
    dataAvaliacao: getTodayFormatted(),
    dataPrevista: '',
    dataFinalizacao: '',
    prioridade: 'NORMAL',
    motivoParada: '',
    motivoParadaDetalhe: '',
    motivoParadaPecaNome: '',
    cdd: '',
    osOrcamento: '',
    rg: '',
    marca: '',
    modelo: '',
    parecerTecnico: '',
    statusChecklist: '',
    osReprocesso: '',
    statusOS: '',
    pecasObservacao: '',
    referenciaAmbev: '',
    pecasSelecionadas: [],
    pecasQuantidades: {},
    pecasEstoqueAplicadas: [],
    resumoPecas: '',
    observacoes: '',
    situacaoAtual: '',
    anexos: [],
    tecnicoResponsavel: '',
    checklistTecnico: [],
    temperaturaFinal: '',
    historico: [],
    estoqueBaixado: [],
    encerradoColdOrcamento: false,
    encerradoColdReprocesso: false,
    avaliado: false,
    enviadoMetalfrio: false,
    concluidoManual: false,
    avaliacaoAntiga: false,
    avaliacaoAntigaNota: '',
    prioridadeTecnico: false,
    prioridadeTecnicoUserId: null,
    prioridadeTecnicoUsername: '',
    prioridadeTecnicoNome: '',
    prioridadeTecnicoObs: '',
    bloqueado: false,
    bloqueadoMotivo: '',
    bloqueadoPor: '',
    bloqueadoEm: '',
    checklistPdfData: {
      fabricante: config.checklistPdfConfig?.fabricanteDefault || '',
      tipoPorta: config.checklistPdfConfig?.tipoPortaDefault || '',
    },
  });

  const [formData, setFormData] = useState<ServiceOrder>(createEmptyOrder);
  const canEdit =
    rawCanEdit &&
    !(String(userRole || '').trim().toUpperCase() === 'TECNICO' && Boolean(formData.bloqueado));
  const [modalTab, setModalTab] = useState<'dados' | 'avaliacao' | 'anexos' | 'historico'>('dados');
  const [partSearch, setPartSearch] = useState('');
  const [warehouseCatalog, setWarehouseCatalog] = useState<WorkshopPartCatalogItem[]>([]);
  const [loadingWarehouseCatalog, setLoadingWarehouseCatalog] = useState(false);
  const [reopenBannerBusy, setReopenBannerBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [attachNotice, setAttachNotice] = useState('');
  const [uploadingSlot, setUploadingSlot] = useState<AttachmentSlotKey | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<AttachmentSlotKey | 'ZONE' | null>(null);
  const [targetPasteSlot, setTargetPasteSlot] = useState<AttachmentSlotKey>('EQUIP');
  const [linkedFolderName, setLinkedFolderName] = useState<string>('');

  const refreshWarehouseCatalog = async () => {
    setLoadingWarehouseCatalog(true);
    try {
      const items = await fetchWorkshopPartsCatalog();
      setWarehouseCatalog(items);
    } finally {
      setLoadingWarehouseCatalog(false);
    }
  };
  const [stockLookupStatus, setStockLookupStatus] = useState<{
    rg: string;
    state: 'idle' | 'loading' | 'found' | 'not-found' | 'error';
    message?: string;
  }>({ rg: '', state: 'idle' });
  const stockLookupSequenceRef = useRef(0);
  const [stockAutoFill, setStockAutoFill] = useState<{
    rg: string;
    values: Partial<
      Pick<
        StockOrderFields,
        'cdd' | 'marca' | 'modelo' | 'referenciaAmbev' | 'observacoes' | 'stockOrigin' | 'stockCondicao'
      >
    >;
  } | null>(null);

  const openedSessionKeyRef = useRef<string>('');
  const removedSlotsInSessionRef = useRef<Set<AttachmentSlotKey>>(new Set());

  useEffect(() => {
    if (!isOpen) {
      openedSessionKeyRef.current = '';
      removedSlotsInSessionRef.current.clear();
      return;
    }
    const sessionKey = initialOrder ? `edit::${initialOrder.id}` : 'new';
    const isNewOpen = openedSessionKeyRef.current !== sessionKey;
    if (!isNewOpen) {
      // Same order already open: sync incoming server attachment changes without clobbering typed fields
      if (initialOrder && Array.isArray(initialOrder.anexos)) {
        setFormData((prev) => {
          if (prev.id !== initialOrder.id) return prev;
          const prevList = Array.isArray(prev.anexos) ? prev.anexos : [];
          const bySlot = new Map(prevList.map((a) => [a.slot, a]));
          let changed = false;
          for (const srvMeta of initialOrder.anexos || []) {
            if (!srvMeta?.slot || removedSlotsInSessionRef.current.has(srvMeta.slot)) continue;
            const cur = bySlot.get(srvMeta.slot);
            if (!cur) {
              bySlot.set(srvMeta.slot, srvMeta);
              changed = true;
            } else if (cur.pendingSync) {
              if (!srvMeta.pendingSync && !isServerAttachmentNewer(cur.uploadedAt, srvMeta.uploadedAt, cur.fileName, srvMeta.fileName, cur.size, srvMeta.size)) {
                bySlot.set(srvMeta.slot, srvMeta);
                changed = true;
              }
            } else if (
              isServerAttachmentNewer(
                srvMeta.uploadedAt,
                cur.uploadedAt,
                srvMeta.fileName,
                cur.fileName,
                srvMeta.size,
                cur.size
              )
            ) {
              bySlot.set(srvMeta.slot, srvMeta);
              changed = true;
            }
          }
          if (!changed) return prev;
          return { ...prev, anexos: Array.from(bySlot.values()) };
        });
      }
      return;
    }
    openedSessionKeyRef.current = sessionKey;
    removedSlotsInSessionRef.current.clear();
    stockLookupSequenceRef.current += 1;
    setModalTab('dados');
    setStockAutoFill(null);
    setStockLookupStatus({ rg: '', state: 'idle' });
    setPartSearch('');
    setAdmReturnReply('');
    setOpenRefuseReason('');
    setPartSwapNote('');
    setErrorMsg('');
    setAttachNotice('');
    setUploadingSlot(null);
    setDragOverSlot(null);
    void refreshWarehouseCatalog();
    getLinkedLocalFolder()
      .then(h => setLinkedFolderName(h?.name || ''))
      .catch(() => setLinkedFolderName(''));
    if (initialOrder) {
      if (!existingOrders.some((order) => order.id === initialOrder.id) && initialOrder.stockOrigin) {
        setStockAutoFill({
          rg: normalizeOrderRg(initialOrder.rg),
          values: {
            cdd: initialOrder.cdd,
            marca: initialOrder.marca,
            modelo: initialOrder.modelo,
            referenciaAmbev: initialOrder.referenciaAmbev,
            observacoes: initialOrder.observacoes,
            stockOrigin: initialOrder.stockOrigin,
            stockCondicao: initialOrder.stockCondicao,
          },
        });
      }
      const parsedParts =
        initialOrder.pecasSelecionadas && initialOrder.pecasSelecionadas.length > 0
          ? initialOrder.pecasSelecionadas
          : initialOrder.resumoPecas
          ? initialOrder.resumoPecas
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : [];
      setFormData({
        ...initialOrder,
        pecasSelecionadas: parsedParts,
        pecasQuantidades: { ...(initialOrder.pecasQuantidades || {}) },
        pecasEstoqueAplicadas: Array.isArray(initialOrder.pecasEstoqueAplicadas)
          ? initialOrder.pecasEstoqueAplicadas
          : [],
        dataFinalizacao: initialOrder.dataFinalizacao || '',
        osReprocesso: initialOrder.osReprocesso || '',
        pecasObservacao: initialOrder.pecasObservacao || '',
        referenciaAmbev: initialOrder.referenciaAmbev || '',
        observacoes: initialOrder.observacoes || '',
        statusChecklist: initialOrder.statusChecklist || '',
        situacaoAtual: initialOrder.situacaoAtual || '',
        anexos: initialOrder.anexos || [],
        tecnicoResponsavel: initialOrder.tecnicoResponsavel || '',
        checklistTecnico: initialOrder.checklistTecnico || [],
        temperaturaFinal: initialOrder.temperaturaFinal || '',
        historico: initialOrder.historico || [],
        estoqueBaixado: initialOrder.estoqueBaixado || [],
        encerradoColdOrcamento: Boolean(initialOrder.encerradoColdOrcamento),
        encerradoColdReprocesso: Boolean(initialOrder.encerradoColdReprocesso),
        avaliado: hasOrderBeenTouched(initialOrder),
        enviadoMetalfrio: Boolean(initialOrder.enviadoMetalfrio),
        concluidoManual: isOrderCompleted(initialOrder),
        bloqueado: Boolean(initialOrder.bloqueado),
        bloqueadoMotivo: initialOrder.bloqueadoMotivo || '',
        bloqueadoPor: initialOrder.bloqueadoPor || '',
        bloqueadoEm: initialOrder.bloqueadoEm || '',
        customTabId: initialOrder.customTabId || '',
        checklistPdfData: { ...(initialOrder.checklistPdfData || {}) },
      });
    } else {
      setFormData(createEmptyOrder());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrder, isOpen]);

  const cddOptions = useMemo(() => mergeOptions(config.cdds, formData.cdd), [config.cdds, formData.cdd]);
  const marcaOptions = useMemo(() => mergeOptions(config.marcas, formData.marca), [config.marcas, formData.marca]);
  const parecerOptions = useMemo(() => {
    const merged = mergeOptions(config.pareceres, formData.parecerTecnico);
    const hasEmAnalise = merged.some(
      (item) =>
        item
          .trim()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase() === 'EM ANALISE'
    );
    return hasEmAnalise ? merged : sortOptionsPtBr(['EM ANÁLISE', ...merged]);
  }, [config.pareceres, formData.parecerTecnico]);
  const checklistOptions = useMemo(
    () => mergeOptions(config.statusChecklistList, formData.statusChecklist),
    [config.statusChecklistList, formData.statusChecklist]
  );
  const statusOSOptions = useMemo(
    () => mergeOptions(config.statusList, formData.statusOS),
    [config.statusList, formData.statusOS]
  );
  const situacaoOptions = useMemo(
    () => mergeOptions(config.situacoes, formData.situacaoAtual),
    [config.situacoes, formData.situacaoAtual]
  );
  const technicianOptions = useMemo(
    () => mergeOptions(config.technicians || DEFAULT_TECHNICIANS, formData.tecnicoResponsavel),
    [config.technicians, formData.tecnicoResponsavel]
  );

  const features = useMemo(() => getEffectiveFeatures(config), [config]);

  const openRgMatch = useMemo(() => {
    if (!config.bloquearOsDuplicada) return null;
    if (formData.rg.trim().length < 3) return null;
    const matches = findOpenRgOrders(existingOrders, formData);
    return matches[0] || null;
  }, [config.bloquearOsDuplicada, existingOrders, formData]);

  const handleRgChange = (rg: string) => {
    stockLookupSequenceRef.current += 1;
    setStockLookupStatus({ rg: '', state: 'idle' });
    const previousAutoFill = stockAutoFill;
    if (previousAutoFill && normalizeOrderRg(rg) !== previousAutoFill.rg) {
      setStockAutoFill(null);
    }
    setFormData((current) => {
      const next = { ...current, rg };
      if (previousAutoFill && normalizeOrderRg(rg) !== previousAutoFill.rg) {
        const values = previousAutoFill.values;
        if (values.cdd && next.cdd === values.cdd) next.cdd = '';
        if (values.marca && next.marca === values.marca) next.marca = '';
        if (values.modelo && next.modelo === values.modelo) next.modelo = '';
        if (values.referenciaAmbev && next.referenciaAmbev === values.referenciaAmbev) {
          next.referenciaAmbev = '';
        }
        if (values.observacoes && next.observacoes === values.observacoes) next.observacoes = '';
        if (values.stockCondicao && next.stockCondicao === values.stockCondicao) next.stockCondicao = '';
        if (values.stockOrigin && next.stockOrigin === values.stockOrigin) next.stockOrigin = undefined;
      }
      return next;
    });
  };

  const handleRgBlur = async () => {
    const rg = formData.rg.trim();
    const normalizedRg = normalizeOrderRg(rg);
    if (
      !normalizedRg ||
      existingOrders.some((order) => order.id === formData.id) ||
      (stockLookupStatus.state === 'found' && normalizeOrderRg(stockLookupStatus.rg) === normalizedRg)
    ) {
      return;
    }

    const requestId = ++stockLookupSequenceRef.current;
    setStockLookupStatus({ rg, state: 'loading' });
    try {
      const response = await apiFetch<{ found: boolean; equipment: Equipment | null }>(
        `/api/scanner/lookup?code=${encodeURIComponent(rg)}`
      );
      if (requestId !== stockLookupSequenceRef.current) return;
      if (
        !response.found ||
        !response.equipment ||
        normalizeStockLookupRg(response.equipment.rg) !== normalizeStockLookupRg(rg)
      ) {
        setStockLookupStatus({
          rg,
          state: 'not-found',
          message: 'RG não localizado no estoque. A OS de orçamento continua sem preenchimento.',
        });
        return;
      }

      const stockFields = getStockOrderFields(response.equipment);
      const autoFilledValues: Partial<
        Pick<
          StockOrderFields,
          'cdd' | 'marca' | 'modelo' | 'referenciaAmbev' | 'observacoes' | 'stockOrigin' | 'stockCondicao'
        >
      > = {};
      if (!formData.cdd.trim() && stockFields.cdd) autoFilledValues.cdd = stockFields.cdd;
      if (!formData.marca.trim() && stockFields.marca) autoFilledValues.marca = stockFields.marca;
      if (!formData.modelo.trim() && stockFields.modelo) autoFilledValues.modelo = stockFields.modelo;
      if (!formData.referenciaAmbev.trim() && stockFields.referenciaAmbev) {
        autoFilledValues.referenciaAmbev = stockFields.referenciaAmbev;
      }
      if (!formData.observacoes.trim() && stockFields.observacoes) {
        autoFilledValues.observacoes = stockFields.observacoes;
      }
      if (!formData.stockCondicao?.trim() && stockFields.stockCondicao) {
        autoFilledValues.stockCondicao = stockFields.stockCondicao;
      }
      if (!formData.stockOrigin) autoFilledValues.stockOrigin = true;
      setFormData((current) => {
        if (normalizeOrderRg(current.rg) !== normalizedRg) return current;
        const next = { ...current };
        if (!next.cdd.trim() && stockFields.cdd) {
          next.cdd = stockFields.cdd;
        }
        if (!next.marca.trim() && stockFields.marca) {
          next.marca = stockFields.marca;
        }
        if (!next.modelo.trim() && stockFields.modelo) {
          next.modelo = stockFields.modelo;
        }
        if (!next.referenciaAmbev.trim() && stockFields.referenciaAmbev) {
          next.referenciaAmbev = stockFields.referenciaAmbev;
        }
        if (!next.observacoes.trim() && stockFields.observacoes) {
          next.observacoes = stockFields.observacoes;
        }
        if (!next.stockCondicao?.trim() && stockFields.stockCondicao) {
          next.stockCondicao = stockFields.stockCondicao;
        }
        if (!next.stockOrigin) {
          next.stockOrigin = true;
        }
        return next;
      });
      setStockAutoFill({ rg: normalizedRg, values: autoFilledValues });
      setStockLookupStatus({
        rg,
        state: 'found',
        message:
          'Dados cadastrais do estoque carregados pelo RG. A OS de orçamento deve ser informada manualmente ou importada.',
      });
    } catch (error) {
      if (requestId !== stockLookupSequenceRef.current) return;
      setStockLookupStatus({
        rg,
        state: 'error',
        message: error instanceof Error ? error.message : 'Falha ao consultar o estoque.',
      });
    }
  };

  const rgHistoryInfo = useMemo(() => {
    const cleanRg = (formData.rg || '').trim().toUpperCase();
    if (!cleanRg || cleanRg.length < 4 || !features.rgHistory) {
      return { count: 0, warrantyDaysAgo: null as number | null, lastOrder: null as ServiceOrder | null };
    }
    const matches = existingOrders
      .filter(o => o.id !== formData.id && (o.rg || '').trim().toUpperCase() === cleanRg)
      .sort((a, b) => {
        const da = parseBrDateToDate(a.dataFinalizacao || a.dataAvaliacao || '')?.getTime() || 0;
        const db = parseBrDateToDate(b.dataFinalizacao || b.dataAvaliacao || '')?.getTime() || 0;
        return db - da;
      });
    if (matches.length === 0) {
      return { count: 0, warrantyDaysAgo: null as number | null, lastOrder: null as ServiceOrder | null };
    }
    const latest = matches[0];
    const days = getOrderOpenDays(latest.dataFinalizacao || latest.dataAvaliacao || '');
    const warrantyLimit = config.warrantyAlertDays ?? 90;
    return {
      count: matches.length,
      warrantyDaysAgo: days !== null && days <= warrantyLimit ? days : null,
      lastOrder: latest,
    };
  }, [existingOrders, formData.rg, formData.id, features.rgHistory, config.warrantyAlertDays]);

  const allModalParts = useMemo(
    () => Array.from(new Set([...CHECKLIST_PARTS, ...partsList, ...(formData.pecasSelecionadas || [])])),
    [partsList, formData.pecasSelecionadas]
  );

  if (!isOpen) return null;

  const handleSituacaoChange = (newSit: string) => {
    const needsPause = situationRequiresPauseReason(newSit);
    const normNewSit = newSit.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const isPartsSit = normNewSit.includes('PECA');
    const isConfSit = normNewSit.includes('CONFERENCIA');
    setFormData(prev => {
      return {
        ...prev,
        situacaoAtual: newSit,
        statusOS: newSit,
        // Alterar situação/status NUNCA move a OS de aba sozinha (preserva customTabId e pinnedTabId)
        // Mantém a OS em Conferência ao editar qualquer campo/situação (só sai ao clicar em Conferido, Devolver ou Concluir)
        ...(isConfSit && !isOrderAwaitingConference(prev)
          ? {
              aguardandoConferenciaPor: prev.aguardandoConferenciaPor || currentUserName || 'Escritório',
              aguardandoConferenciaEm: prev.aguardandoConferenciaEm || getNowTimestampPtBr(),
              aguardandoConferenciaOrigem: prev.aguardandoConferenciaOrigem || 'ESCRITORIO',
              conferido: false,
              conferidoEm: '',
              conferidoPor: '',
            }
          : {}),
        ...(needsPause
          ? {
              motivoParada: prev.motivoParada || (isPartsSit ? 'PECA' : ''),
              motivoParadaEm: prev.motivoParadaEm || getNowTimestampPtBr(),
              motivoParadaPor: prev.motivoParadaPor || currentUserName || '',
            }
          : {}),
      };
    });
  };

  const markEvaluatedIfPermitted = (draft: ServiceOrder): ServiceOrder => {
    if (!evaluatorAllowed) return draft;
    const stamp = getNowTimestampPtBr();
    const who = (draft.tecnicoResponsavel || currentUserName || '').trim();
    return {
      ...draft,
      avaliado: true,
      avaliadoPor: draft.avaliadoPor || who,
      avaliadoEm: draft.avaliadoEm || stamp,
      avaliadoPorPerfil: draft.avaliadoPorPerfil || userRole,
      tecnicoResponsavel: draft.tecnicoResponsavel || who,
    };
  };

  const handlePartToggle = (part: string) => {
    const exists = formData.pecasSelecionadas.includes(part);
    const qtyMap = { ...(formData.pecasQuantidades || {}) };
    const updated = exists
      ? formData.pecasSelecionadas.filter(p => p !== part)
      : [...formData.pecasSelecionadas, part];
    if (exists) {
      delete qtyMap[part];
    } else {
      qtyMap[part] = Math.max(1, qtyMap[part] || 1);
    }
    const nextDraft: ServiceOrder = {
      ...formData,
      pecasSelecionadas: updated,
      pecasQuantidades: qtyMap,
      resumoPecas: formatPartsSummaryWithQuantities(updated, qtyMap),
    };
    setFormData(updated.length > 0 ? markEvaluatedIfPermitted(nextDraft) : nextDraft);
  };

  const handlePartQtyDelta = (part: string, delta: number) => {
    const qtyMap = { ...(formData.pecasQuantidades || {}) };
    const currentQty = Math.max(1, qtyMap[part] || 1);
    const nextQty = currentQty + delta;
    let updated = [...formData.pecasSelecionadas];
    if (nextQty <= 0) {
      updated = updated.filter(p => p !== part);
      delete qtyMap[part];
    } else {
      if (!updated.includes(part)) updated.push(part);
      qtyMap[part] = nextQty;
    }
    const nextDraft: ServiceOrder = {
      ...formData,
      pecasSelecionadas: updated,
      pecasQuantidades: qtyMap,
      resumoPecas: formatPartsSummaryWithQuantities(updated, qtyMap),
    };
    setFormData(updated.length > 0 ? markEvaluatedIfPermitted(nextDraft) : nextDraft);
  };


  const buildFinalOrder = (
    mode: 'save' | 'conclude' | 'conferido' | 'office_conference' = 'save'
  ): ServiceOrder => {
    const nowStamp = getNowTimestampPtBr();
    const forceConclude = mode === 'conclude';
    const shouldConclude = forceConclude || (mode === 'save' && Boolean(formData.concluidoManual));
    const normCurSit = (formData.situacaoAtual || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();

    let base: ServiceOrder;
    if (shouldConclude) {
      base = {
        ...formData,
        concluidoManual: true,
        concluidoEm: formData.concluidoEm || nowStamp,
        concluidoPor: formData.concluidoPor || currentUserName || 'Usuário',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
        situacaoAtual: formData.situacaoAtual || 'ENCERRADO',
        statusOS: formData.statusOS || formData.situacaoAtual || 'ENCERRADO',
        dataFinalizacao: formData.dataFinalizacao || getTodayFormatted(),
        customTabId: '',
      };
    } else if (mode === 'conferido') {
      const nextSit =
        !formData.situacaoAtual || normCurSit.includes('CONFERENCIA')
          ? 'CONFERIDO'
          : formData.situacaoAtual;
      base = {
        ...formData,
        concluidoManual: false,
        conferido: true,
        conferidoEm: nowStamp,
        conferidoPor: currentUserName || 'Usuário',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
        situacaoAtual: nextSit,
        statusOS: nextSit,
        customTabId: '',
      };
    } else if (mode === 'office_conference') {
      const nextSit =
        !formData.situacaoAtual || normCurSit === 'PENDENTE' || normCurSit === 'CONFERIDO'
          ? 'AGUARDANDO CONFERÊNCIA'
          : formData.situacaoAtual;
      base = {
        ...formData,
        concluidoManual: false,
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: currentUserName || 'Escritório',
        aguardandoConferenciaEm: nowStamp,
        aguardandoConferenciaOrigem: 'ESCRITORIO',
        situacaoAtual: nextSit,
        statusOS: nextSit,
        customTabId: '',
      };
    } else {
      base = {
        ...formData,
        concluidoManual: false,
        statusOS: formData.statusOS || formData.situacaoAtual || 'PENDENTE',
        situacaoAtual: formData.situacaoAtual || 'PENDENTE',
      };
    }

    if (base.bloqueado) {
      base.bloqueado = true;
      base.bloqueadoMotivo = (base.bloqueadoMotivo || '').trim();
      base.bloqueadoPor = base.bloqueadoPor || currentUserName || 'Usuário';
      base.bloqueadoEm = base.bloqueadoEm || nowStamp;
      base.customTabId = '';
    } else {
      base.bloqueado = false;
      base.bloqueadoMotivo = '';
      base.bloqueadoPor = '';
      base.bloqueadoEm = '';
    }

    if (evaluatorAllowed) {
      if (base.avaliado) {
        const who = (base.avaliadoPor || base.tecnicoResponsavel || currentUserName || '').trim();
        base.avaliadoPor = who;
        base.avaliadoEm = base.avaliadoEm || nowStamp;
        base.avaliadoPorPerfil = 'TECNICO';
        base.tecnicoResponsavel = base.tecnicoResponsavel || who;
        if (base.checklistPdfData || who) {
          base.checklistPdfData = {
            ...(base.checklistPdfData || {}),
            tecnicoAvaliador: (base.checklistPdfData?.tecnicoAvaliador || '').trim() || who,
          };
        }
      } else {
        base.avaliado = false;
      }
    } else {
      // Non-technician users perform audit/management only — preserve any existing Technician evaluation
      base.avaliado = Boolean(initialOrder && hasOrderBeenTouched(initialOrder));
      base.avaliadoPor = initialOrder?.avaliadoPor || '';
      base.avaliadoEm = initialOrder?.avaliadoEm || '';
      base.avaliadoPorPerfil = initialOrder?.avaliadoPorPerfil || '';
      base.avaliadoResumo = initialOrder?.avaliadoResumo || '';
      if (currentUserName) {
        base.auditadoPor = currentUserName;
        base.auditadoEm = nowStamp;
        base.auditadoPorPerfil = userRole || '';
        base.auditadoResumo =
          mode === 'conclude'
            ? 'Ficha concluída / auditada'
            : mode === 'conferido'
            ? 'OS conferida (aguardando decisão de conclusão)'
            : mode === 'office_conference'
            ? 'Enviada para conferência pelo escritório (PC)'
            : 'Ficha auditada / revisada';
      }
    }

    if (features.technicianAndTimeline) {
      const prevHist = Array.isArray(base.historico) ? base.historico : [];
      if (!initialOrder) {
        base.historico = [
          {
            at: getNowTimestampPtBr(),
            action: 'OS Cadastrada',
            detail: [base.statusOS, base.situacaoAtual, base.tecnicoResponsavel]
              .filter(Boolean)
              .join(' • '),
          },
          ...prevHist,
        ];
      } else {
        const changes: string[] = [];
        if ((initialOrder.statusOS || '') !== (base.statusOS || '')) {
          changes.push(`Status: ${base.statusOS || '-'}`);
        }
        if ((initialOrder.situacaoAtual || '') !== (base.situacaoAtual || '')) {
          changes.push(`Situação: ${base.situacaoAtual || '-'}`);
        }
        if ((initialOrder.parecerTecnico || '') !== (base.parecerTecnico || '')) {
          changes.push(`Parecer: ${base.parecerTecnico || '-'}`);
        }
        if ((initialOrder.tecnicoResponsavel || '') !== (base.tecnicoResponsavel || '')) {
          changes.push(`Técnico: ${base.tecnicoResponsavel || '-'}`);
        }
        const blockChanged = Boolean(initialOrder.bloqueado) !== Boolean(base.bloqueado);
        if (blockChanged) {
          changes.push(
            base.bloqueado
              ? `Bloqueada: ${base.bloqueadoMotivo || 'Sem motivo'}`
              : 'Desbloqueada para fluxo normal'
          );
        }
        const actionLabel =
          mode === 'conclude'
            ? 'OS Concluída'
            : mode === 'conferido'
            ? 'OS Conferida'
            : mode === 'office_conference'
            ? 'Enviada p/ Conferência (PC)'
            : blockChanged
            ? base.bloqueado
              ? 'OS Bloqueada'
              : 'OS Desbloqueada'
            : 'OS Atualizada';
        base.historico = [
          {
            at: getNowTimestampPtBr(),
            action: actionLabel,
            detail:
              changes.length > 0
                ? changes.join(' | ')
                : mode === 'conferido'
                ? `Movida para Conferidos por ${currentUserName || 'Usuário'}`
                : mode === 'office_conference'
                ? `Marcada para conferência no PC por ${currentUserName || 'Escritório'}`
                : 'Edição salva pelo usuário',
          },
          ...prevHist,
        ];
      }
    }

    return base;
  };

  const commitOrderWithMode = (mode: 'save' | 'conclude' | 'conferido' | 'office_conference') => {
    if (!formData.osOrcamento.trim()) {
      setModalTab('dados');
      setErrorMsg('Informe o número da OS Orçamento na aba "1. Dados & Status" antes de salvar.');
      return;
    }
    if (!formData.rg.trim()) {
      setModalTab('dados');
      setErrorMsg('Informe o RG do equipamento na aba "1. Dados & Status" antes de salvar.');
      return;
    }
    if (formData.bloqueado && !(formData.bloqueadoMotivo || '').trim()) {
      setModalTab('dados');
      setErrorMsg('Informe o motivo do bloqueio antes de salvar uma OS bloqueada.');
      return;
    }
    if (mode === 'save') {
      const activeSituation = formData.situacaoAtual || formData.statusOS;
      if (situationRequiresPauseReason(activeSituation) && !formData.motivoParada) {
        setModalTab('dados');
        setErrorMsg('Quando a OS estiver parada ou aguardando peça, selecione o motivo obrigatório de parada antes de salvar.');
        return;
      }
      if (canRoleEvaluateOrder(userRole) && isParecerEmpty(formData.parecerTecnico)) {
        setModalTab('avaliacao');
        setErrorMsg('Obrigatório: selecione o Parecer Técnico (pode ser "EM ANÁLISE") na aba "2. Avaliação & Peças" antes de salvar.');
        return;
      }
    }
    const order = buildFinalOrder(mode);
    if (config.bloquearOsDuplicada) {
      const dupCheck = findOrderDuplicateCandidates(existingOrders, order);
      if (dupCheck.candidates.length > 0) {
        onRequestMerge(order, dupCheck.candidates, dupCheck.reason);
        return;
      }
    }
    onSave(order);
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    commitOrderWithMode('save');
  };

  const handleSaveAndConclude = () => {
    commitOrderWithMode('conclude');
  };

  const handleSaveAsConferido = () => {
    commitOrderWithMode('conferido');
  };

  const handleSaveAndSendOfficeConference = () => {
    commitOrderWithMode('office_conference');
  };

  const getNextAvailableSlot = (preferred?: AttachmentSlotKey): AttachmentSlotKey => {
    if (preferred) return preferred;
    const used = new Set((formData.anexos || []).map(a => a.slot));
    const firstEmpty = ATTACHMENT_SLOTS.find(s => !used.has(s.key));
    return firstEmpty ? firstEmpty.key : targetPasteSlot;
  };

  const handleAttachFile = async (slot: AttachmentSlotKey, file: File | undefined) => {
    if (!file || !canEdit || uploadingSlot) return;
    setUploadingSlot(slot);
    setErrorMsg('');
    setAttachNotice('');
    try {
      const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
      const initialFileName = buildAttachmentFileName(formData, slot, file.name);
      const saveRes = await saveAttachmentFile(
        formData.id,
        slot,
        initialFileName,
        file,
        formData.rg,
        altIds
      );
      removedSlotsInSessionRef.current.delete(slot);
      const newMeta: OrderAttachmentMeta = {
        slot,
        fileName: saveRes.fileName,
        originalName: file.name,
        mimeType: saveRes.mimeType || 'application/octet-stream',
        size: saveRes.size,
        uploadedAt: saveRes.uploadedAt || new Date().toISOString(),
        pendingSync: !saveRes.serverSynced,
        ...(saveRes.serverSynced ? {} : { syncError: saveRes.serverError || 'Sem resposta do servidor.' }),
      };
      const updatedAnexos = [...(formData.anexos || []).filter(a => a.slot !== slot), newMeta];
      setFormData(prev => {
        const filtered = (prev.anexos || []).filter(a => a.slot !== slot);
        return { ...prev, anexos: [...filtered, newMeta] };
      });
      onAttachmentChanged?.(formData.id, updatedAnexos);
      if (!saveRes.serverSynced) {
        setErrorMsg(
          `Atenção: anexo salvo apenas neste computador, NÃO foi enviado ao servidor: ${saveRes.serverError || 'verifique a conexão com o servidor.'}`
        );
      } else {
        setAttachNotice(
          linkedFolderName
            ? `Arquivo "${saveRes.fileName}" anexado, sincronizado no servidor e salvo na pasta "${linkedFolderName}"!`
            : `Arquivo "${saveRes.fileName}" anexado e sincronizado no servidor com sucesso!`
        );
      }
    } catch (err) {
      console.error(err);
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao preparar e salvar o anexo.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleDropOnSlot = async (
    e: React.DragEvent,
    slot?: AttachmentSlotKey
  ) => {
    const hasExternalFiles = Boolean(e.dataTransfer?.files && e.dataTransfer.files.length > 0);
    if (isInternalAttachmentDragging() && !hasExternalFiles) {
      setDragOverSlot(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setDragOverSlot(null);
    if (uploadingSlot) return;
    const chosenSlot = slot || getNextAvailableSlot();
    const result = await extractDroppedFile(e.dataTransfer);
    if (result.ok) {
      await handleAttachFile(chosenSlot, result.file);
    } else {
      setErrorMsg(result.message);
    }
  };

  const handleModalPaste = async (e: React.ClipboardEvent) => {
    if (uploadingSlot) return;
    const pastedFile = extractPastedFileFromClipboard(e.clipboardData);
    if (!pastedFile) return;
    e.preventDefault();
    const chosenSlot = getNextAvailableSlot(targetPasteSlot);
    await handleAttachFile(chosenSlot, pastedFile);
  };

  const handlePasteButtonClick = async (slot: AttachmentSlotKey) => {
    if (uploadingSlot) return;
    setErrorMsg('');
    const file = await readClipboardApiImage();
    if (file) {
      await handleAttachFile(slot, file);
    } else {
      setTargetPasteSlot(slot);
      setAttachNotice(
        `Slot "${slot}" selecionado! Copie a imagem ("Copiar imagem") e pressione Ctrl+V agora.`
      );
    }
  };

  const handleRemoveAttachment = async (slot: AttachmentSlotKey) => {
    if (!canEdit || uploadingSlot) return;
    try {
      removedSlotsInSessionRef.current.add(slot);
      const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
      await deleteAttachmentFile(formData.id, slot, '', altIds);
      const updatedAnexos = (formData.anexos || []).filter(a => a.slot !== slot);
      setFormData(prev => ({
        ...prev,
        anexos: (prev.anexos || []).filter(a => a.slot !== slot),
      }));
      onAttachmentChanged?.(formData.id, updatedAnexos);
      setAttachNotice('Anexo removido com sucesso.');
    } catch (err) {
      console.error(err);
    }
  };

  const handleOpenOsFolderInWindows = async () => {
    const anexosList = formData.anexos || [];
    if (anexosList.length === 0) return;
    const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
    const osLabel = formData.osOrcamento || formData.osReprocesso || formData.rg || formData.id;
    const res = await openOrderAttachmentsInWindowsExplorer({
      orderId: formData.id,
      rg: formData.rg || '',
      osLabel,
      alternateOrderIds: altIds,
    });
    if (res.ok) {
      setAttachNotice(
        `Pasta da OS aberta no Windows com ${res.count || anexosList.length} arquivo(s) — arraste direto para o LogSmart ou WhatsApp!`
      );
      return;
    }
    if (!res.supported) {
      for (const att of anexosList) {
        const rec = await getAttachmentFile(formData.id, att.slot, formData.rg || '', altIds, {
          expectedUploadedAt: att.uploadedAt,
          expectedFileName: att.fileName,
        });
        if (rec) downloadBlobFile(rec.blob, rec.fileName || att.fileName);
      }
      setAttachNotice(
        'Arquivos baixados no Chrome — arraste direto da barra de Downloads para o LogSmart ou WhatsApp!'
      );
      return;
    }
    setErrorMsg(res.message || 'Não foi possível abrir a pasta de anexos no Windows.');
  };

  const handleDownloadAttachment = async (meta: OrderAttachmentMeta) => {
    const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
    const rec = await getAttachmentFile(formData.id, meta.slot, formData.rg || '', altIds, {
      expectedUploadedAt: meta.uploadedAt,
      expectedFileName: meta.fileName,
    });
    if (!rec) return;
    const url = URL.createObjectURL(rec.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = meta.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyAttachmentImage = async (meta: OrderAttachmentMeta) => {
    setErrorMsg('');
    const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
    const res = await copyOrderAttachmentImage(
      formData.id,
      meta.slot,
      formData.rg || '',
      altIds,
      meta.uploadedAt,
      meta.fileName
    );
    if (res === 'copied') {
      setAttachNotice(`Foto "${meta.fileName}" copiada! Cole com Ctrl+V em outros sites.`);
    } else {
      setAttachNotice('Não foi possível copiar esta imagem — tente Baixar ou Abrir para copiar/arrastar.');
    }
  };

  const handleShareAttachment = async (meta: OrderAttachmentMeta) => {
    const altIds = (formData.integratedSources || []).map((s) => s.id).filter(Boolean);
    const res = await shareOrderAttachmentFile(
      formData.id,
      meta,
      formData.rg || '',
      `OS ${formData.osOrcamento || formData.rg}`,
      '',
      altIds
    );
    if (res === 'unsupported' || res === 'error') {
      setAttachNotice('Compartilhamento direto indisponível aqui — use Copiar Foto ou Baixar.');
    }
  };

  const canShareAttachments = canNativeShareFile();

  const filteredPartsForModal = allModalParts.filter(p =>
    p.toLowerCase().includes(partSearch.toLowerCase())
  );

  const willMoveToCompleted = isOrderCompleted(formData);

  const slaDays =
    features.slaTracking && initialOrder
      ? getOrderOpenDays(
          formData.dataAvaliacao,
          willMoveToCompleted ? formData.dataFinalizacao : undefined
        )
      : null;

  const headerTitle = formData.rg.trim()
    ? `RG ${formData.rg.trim()}`
    : formData.osOrcamento.trim()
    ? `OS ${formData.osOrcamento.trim()}`
    : !canEdit
    ? 'Visualizar Ficha Técnica'
    : 'Nova Ficha Técnica';

  const headerMetaParts = [formData.cdd, formData.marca, formData.modelo].filter(Boolean);
  const historyCount = (formData.historico || []).length + (formData.integratedSources || []).length;

  const currentKanbanCol: AdminKanbanColumnKey = classifyAdminKanbanColumn(formData);
  const canSwitchKanbanStage = canEdit && !willMoveToCompleted && userRole !== 'TECNICO';

  const KANBAN_STAGE_OPTIONS: Array<{
    key: AdminKanbanColumnKey;
    shortLabel: string;
    activeClass: string;
    dotClass: string;
  }> = [
    {
      key: 'ENTRADA',
      shortLabel: '1. Entrada',
      activeClass: 'border-b-slate-500 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white',
      dotClass: 'bg-slate-400',
    },
    {
      key: 'AVALIADA_OS',
      shortLabel: '2. Análise / OS',
      activeClass: 'border-b-amber-500 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200',
      dotClass: 'bg-amber-500',
    },
    {
      key: 'PARADA_PECA',
      shortLabel: '3. Parada / Peça',
      activeClass: 'border-b-orange-500 bg-orange-50 dark:bg-orange-950/50 text-orange-900 dark:text-orange-200',
      dotClass: 'bg-orange-500',
    },
    {
      key: 'EM_REPARO',
      shortLabel: '4. Em Execução',
      activeClass: 'border-b-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200',
      dotClass: 'bg-blue-500',
    },
    {
      key: 'CONFERENCIA',
      shortLabel: '5. Conferência',
      activeClass: 'border-b-purple-500 bg-purple-50 dark:bg-purple-950/50 text-purple-900 dark:text-purple-200',
      dotClass: 'bg-purple-500',
    },
    {
      key: 'CONFERIDO',
      shortLabel: '6. Conferido',
      activeClass: 'border-b-violet-500 bg-violet-50 dark:bg-violet-950/50 text-violet-900 dark:text-violet-200',
      dotClass: 'bg-violet-500',
    },
    {
      key: 'BLOQUEADO',
      shortLabel: '7. Bloqueada',
      activeClass: 'border-b-rose-500 bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200',
      dotClass: 'bg-rose-500',
    },
  ];

  const handleSelectKanbanStage = (stage: AdminKanbanColumnKey) => {
    if (!canSwitchKanbanStage) return;
    const now = getNowTimestampPtBr();
    const actor = currentUserName || 'ADM';
    const clearBlock: Partial<ServiceOrder> = {
      bloqueado: false,
      bloqueadoMotivo: '',
      bloqueadoPor: '',
      bloqueadoEm: '',
      avaliacaoAntiga: false,
      avaliacaoAntigaPor: '',
      avaliacaoAntigaEm: '',
      avaliacaoAntigaNota: '',
    };
    const clearConference: Partial<ServiceOrder> = {
      aguardandoConferenciaEm: '',
      aguardandoConferenciaPor: '',
      aguardandoConferenciaObs: '',
      aguardandoConferenciaOrigem: '',
    };
    const clearConferido: Partial<ServiceOrder> = {
      conferido: false,
      conferidoEm: '',
      conferidoPor: '',
    };
    const clearPause: Partial<ServiceOrder> = {
      motivoParada: '',
      motivoParadaDetalhe: '',
      motivoParadaPecaNome: '',
    };

    setFormData((prev) => {
      if (stage === 'ENTRADA') {
        const hasRealParecer = !isPlaceholderParecer(prev.parecerTecnico);
        const nextSit = hasRealParecer ? 'AGUARDANDO REAVALIAÇÃO' : 'AGUARDANDO AVALIAÇÃO';
        return {
          ...prev,
          ...clearBlock,
          ...clearConference,
          ...clearConferido,
          ...clearPause,
          etapaOperacional: 'AVALIACAO',
          situacaoAtual: nextSit,
          statusOS: nextSit,
        };
      }
      if (stage === 'AVALIADA_OS') {
        return {
          ...prev,
          ...clearBlock,
          ...clearConference,
          ...clearConferido,
          ...clearPause,
          etapaOperacional: 'AVALIACAO',
          situacaoAtual: 'AGUARDANDO OS DE REPROCESSO',
          statusOS: 'AGUARDANDO OS DE REPROCESSO',
        };
      }
      if (stage === 'PARADA_PECA') {
        return {
          ...prev,
          ...clearBlock,
          ...clearConference,
          ...clearConferido,
          etapaOperacional: 'REPARO',
          situacaoAtual: 'AGUARDANDO PEÇA',
          statusOS: 'AGUARDANDO PEÇA',
          motivoParada: prev.motivoParada || 'PECA',
          motivoParadaEm: prev.motivoParadaEm || now,
          motivoParadaPor: prev.motivoParadaPor || actor,
        };
      }
      if (stage === 'EM_REPARO') {
        return {
          ...prev,
          ...clearBlock,
          ...clearConference,
          ...clearConferido,
          ...clearPause,
          autorizadoTecnico: true,
          autorizadoPor: prev.autorizadoPor || actor,
          autorizadoEm: prev.autorizadoEm || now,
          etapaOperacional: 'REPARO',
          situacaoAtual: 'EM CONSERTO',
          statusOS: 'EM CONSERTO',
        };
      }
      if (stage === 'CONFERENCIA') {
        return {
          ...prev,
          ...clearBlock,
          ...clearConferido,
          ...clearPause,
          situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
          statusOS: 'AGUARDANDO CONFERÊNCIA',
          aguardandoConferenciaOrigem: prev.aguardandoConferenciaOrigem || 'ESCRITORIO',
          aguardandoConferenciaEm: prev.aguardandoConferenciaEm || now,
          aguardandoConferenciaPor: prev.aguardandoConferenciaPor || actor,
          etapaOperacional: 'TESTE',
        };
      }
      if (stage === 'CONFERIDO') {
        return {
          ...prev,
          ...clearBlock,
          ...clearConference,
          ...clearPause,
          situacaoAtual: 'CONFERIDO',
          statusOS: 'CONFERIDO',
          conferido: true,
          conferidoEm: prev.conferidoEm || now,
          conferidoPor: prev.conferidoPor || actor,
          etapaOperacional: 'EMBALAGEM',
        };
      }
      return {
        ...prev,
        bloqueado: true,
        bloqueadoPor: prev.bloqueadoPor || actor,
        bloqueadoEm: prev.bloqueadoEm || now,
      };
    });
    if (errorMsg) setErrorMsg('');
  };

  return (
    <div
      onPaste={handleModalPaste}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-1.5 sm:p-3"
    >
      <div className="w-full max-w-6xl max-h-[96dvh] sm:max-h-[94vh] flex flex-col bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header — Identidade de Ficha no Estilo Kanban */}
        <div className="shrink-0 px-3.5 py-3 sm:px-5 sm:py-3.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <span className="font-mono text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  {headerTitle}
                </span>
                {formData.rg.trim() && <CopyRgButton rg={formData.rg} compact />}
                {headerMetaParts.length > 0 && (
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate max-w-full">
                    · {headerMetaParts.join(' · ')}
                  </span>
                )}
                {slaDays !== null && (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border tabular-nums ${
                      willMoveToCompleted
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {willMoveToCompleted ? `Concluída em ${slaDays}d` : `${slaDays}d em aberto`}
                  </span>
                )}
                {isChecklistDone(formData) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
                    <ClipboardCheck className="w-3 h-3" />
                    Checklist Feito
                  </span>
                )}
                {hasOrderBeenTouched(formData) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800">
                    Avaliado{getOrderEvaluatorName(formData) ? ` · ${getOrderEvaluatorName(formData)}` : ''}
                  </span>
                )}
                {formData.auditadoPor && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                    Auditado por {formData.auditadoPor}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="sm:hidden p-1.5 -mr-1 -mt-1 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
                aria-label="Fechar ficha técnica"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-1 tabular-nums leading-snug">
              OS Orç.: <span className="font-mono">{formData.osOrcamento || '—'}</span>
              {' · '}OS Reproc.: <span className="font-mono">{formData.osReprocesso || '—'}</span>
              {' · '}Avaliação: {formData.dataAvaliacao || '—'}
              {formData.tecnicoResponsavel ? ` · Técnico: ${formData.tecnicoResponsavel}` : ''}
              {!canEdit ? ' · Somente visualização' : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0 no-print">
            {features.refrigerationChecklistAndQr && onOpenQrLabel && (formData.osOrcamento || formData.rg) && (
              <button
                type="button"
                onClick={() => onOpenQrLabel(formData)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-950/50 whitespace-nowrap"
                title="Gerar Etiqueta QR Code"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR Code</span>
              </button>
            )}
            {onOpenChecklistPdf && (
              <button
                type="button"
                onClick={() => onOpenChecklistPdf(formData)}
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-white rounded-lg whitespace-nowrap"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                title="Gerar / Preencher Checklist Ambev CO (PDF)"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Checklist PDF</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:inline-flex p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
              aria-label="Fechar ficha técnica"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Barra de Colunas do Kanban — Clique na etapa para mover esta OS */}
        <div className="shrink-0 px-3 sm:px-5 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0 mr-1">
              <Columns3 className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </span>
            {willMoveToCompleted ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Concluída (desmarque Concluído para mover de etapa)
              </span>
            ) : (
              KANBAN_STAGE_OPTIONS.map((stage) => {
                const isActive = currentKanbanCol === stage.key;
                return (
                  <button
                    key={stage.key}
                    type="button"
                    disabled={!canSwitchKanbanStage}
                    onClick={() => handleSelectKanbanStage(stage.key)}
                    title={
                      canSwitchKanbanStage
                        ? `Mover esta OS para a coluna "${stage.shortLabel}" do Kanban`
                        : stage.shortLabel
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-t-md border border-b-2 text-[11px] font-bold whitespace-nowrap transition shrink-0 ${
                      isActive
                        ? `${stage.activeClass} border-slate-200 dark:border-slate-700 shadow-xs`
                        : 'border-transparent border-b-transparent bg-white/80 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:hover:bg-white/80 disabled:cursor-default'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${stage.dotClass}`} />
                    <span>{stage.shortLabel}</span>
                    {isActive && <Check className="w-3 h-3 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="shrink-0 px-2.5 py-2 sm:px-5 sm:py-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 sm:gap-1">
            {[
              { id: 'dados' as const, label: 'Ficha Técnica', icon: ClipboardList },
              {
                id: 'avaliacao' as const,
                label: `Avaliação & Peças (${formData.pecasSelecionadas.length})`,
                icon: Wrench,
              },
              {
                id: 'anexos' as const,
                label: `Fotos & Anexos (${(formData.anexos || []).length}/7)`,
                icon: Paperclip,
              },
              {
                id: 'historico' as const,
                label: `Histórico (${historyCount})`,
                icon: History,
              },
            ].map((t) => {
              const Icon = t.icon;
              const active = modalTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setModalTab(t.id)}
                  className={`inline-flex items-center justify-center sm:justify-start gap-1.5 px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-[11px] sm:text-xs font-medium rounded-lg sm:rounded-none border sm:border-0 sm:border-b-2 transition-colors min-w-0 ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 sm:bg-transparent sm:border-blue-600 sm:text-blue-700 sm:dark:text-blue-400 shadow-sm sm:shadow-none'
                      : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 sm:bg-transparent sm:border-transparent sm:text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Form wrapper with scrollable Kanban canvas body + pinned footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-3 sm:p-4 overflow-y-auto flex-1 space-y-3 bg-slate-100/90 dark:bg-slate-950 text-slate-700 dark:text-slate-200">
            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {willMoveToCompleted && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Opção <strong>Concluído</strong> marcada — esta OS ficará registrada na aba <strong>OS Concluídas</strong>.
                </span>
              </div>
            )}

            {Boolean(formData.bloqueado) && !willMoveToCompleted && (
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700 text-xs text-rose-950 dark:text-rose-100 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="font-extrabold">
                    OS BLOQUEADA NA OFICINA
                    {formData.bloqueadoPor ? ` · Por ${formData.bloqueadoPor}` : ''}
                    {formData.bloqueadoEm ? ` (${formData.bloqueadoEm})` : ''}
                  </div>
                  <div className="text-[11px] text-rose-900 dark:text-rose-200 break-words">
                    <strong>Motivo:</strong> {(formData.bloqueadoMotivo || '').trim() || 'Informe o motivo abaixo'}
                  </div>
                  <div className="text-[11px] text-rose-700 dark:text-rose-300">
                    Fica na aba <strong>Bloqueado</strong> e aparece como somente leitura no Painel do Técnico (sem permitir alterações).
                  </div>
                </div>
              </div>
            )}

            {hasReopenRequest(formData) && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold">
                      Técnico solicitou reabertura desta OS
                      {formData.solicitacaoReaberturaPor ? ` · ${formData.solicitacaoReaberturaPor}` : ''}
                      {formData.solicitacaoReaberturaEm ? ` (${formData.solicitacaoReaberturaEm})` : ''}
                    </div>
                    {formData.solicitacaoReaberturaMotivo && (
                      <div className="text-[11px] text-amber-900 dark:text-amber-200 break-words">
                        <strong>Motivo:</strong> {formData.solicitacaoReaberturaMotivo}
                      </div>
                    )}
                  </div>
                </div>
                {userRole !== 'TECNICO' && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canReturnToTech && (
                      <button
                        type="button"
                        disabled={reopenBannerBusy}
                        onClick={async () => {
                          setReopenBannerBusy(true);
                          try {
                            const motivo =
                              (formData.solicitacaoReaberturaMotivo || '').trim() ||
                              'Reabertura aprovada pelo escritório';
                            const res = await returnOrderToTech(formData.id, motivo, formData);
                            if (res.ok && res.order) {
                              setFormData(res.order);
                              onOrderUpdated?.(res.order, res.updatedAt);
                              setErrorMsg('');
                            } else {
                              setErrorMsg(res.error || 'Não foi possível devolver a OS ao técnico.');
                            }
                          } finally {
                            setReopenBannerBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{reopenBannerBusy ? 'Devolvendo...' : 'Devolver ao Técnico'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={reopenBannerBusy}
                      onClick={async () => {
                        setReopenBannerBusy(true);
                        try {
                          const res = await dismissOrderReopen(formData.id, formData);
                          if (res.ok && res.order) {
                            setFormData(res.order);
                            onOrderUpdated?.(res.order, res.updatedAt);
                          } else {
                            setErrorMsg(res.error || 'Falha ao dispensar solicitação.');
                          }
                        } finally {
                          setReopenBannerBusy(false);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50"
                    >
                      Dispensar
                    </button>
                  </div>
                )}
              </div>
            )}

            {modalTab === 'dados' && (
              <div className="space-y-4">
                {openRgMatch && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700 text-xs text-rose-950 dark:text-rose-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-bold">
                          Já existe um chamado em aberto para o RG {openRgMatch.rg || formData.rg}!
                        </div>
                        <div className="text-[11px] text-rose-800 dark:text-rose-200 mt-0.5">
                          OS Orç: <strong>{openRgMatch.osOrcamento || '(sem número)'}</strong>
                          {openRgMatch.osReprocesso ? ` · OS Rep: ${openRgMatch.osReprocesso}` : ''}
                          {openRgMatch.situacaoAtual ? ` · Situação: ${openRgMatch.situacaoAtual}` : ''}
                          {openRgMatch.tecnicoResponsavel ? ` · Téc: ${openRgMatch.tecnicoResponsavel}` : ''}
                        </div>
                        <div className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                          Para evitar duplicidade, abra o chamado existente ou clique em Salvar para unificar os dados.
                        </div>
                      </div>
                    </div>
                    {onOpenExistingOrder && (
                      <button
                        type="button"
                        onClick={() => onOpenExistingOrder(openRgMatch)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0"
                      >
                        Abrir chamado existente
                      </button>
                    )}
                  </div>
                )}

                {features.rgHistory && rgHistoryInfo.count > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-bold">
                          Atenção: máquina retornou à oficina! ({rgHistoryInfo.count} OS anterior{rgHistoryInfo.count > 1 ? 'es' : ''} para este RG)
                        </div>
                        <div className="text-[11px] text-amber-800 dark:text-amber-200 mt-0.5">
                          Última passagem: {rgHistoryInfo.lastOrder?.dataFinalizacao || rgHistoryInfo.lastOrder?.dataAvaliacao || '—'}
                          {rgHistoryInfo.lastOrder?.parecerTecnico ? ` · Parecer: ${rgHistoryInfo.lastOrder.parecerTecnico}` : ''}
                          {rgHistoryInfo.warrantyDaysAgo !== null ? ` · Retorno em ${rgHistoryInfo.warrantyDaysAgo}d` : ''}
                        </div>
                      </div>
                    </div>
                    {onOpenRgHistory && (
                      <button
                        type="button"
                        onClick={() => onOpenRgHistory(formData.rg, formData.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0"
                      >
                        Ver histórico do RG
                      </button>
                    )}
                  </div>
                )}

                {/* Quadro Kanban da Ficha Técnica — 3 colunas */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-start">
                  {/* COLUNA 1: Identificação & Equipamento */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-slate-400 dark:border-b-slate-600 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        1. Identificação &amp; Equipamento
                      </span>
                      {formData.cdd && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate max-w-[110px]">
                          {formData.cdd}
                        </span>
                      )}
                    </div>

                    <div className="p-2.5 space-y-2.5 text-sm">
                      {/* Card: Números & Equipamento */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">RG (Equipamento) *</label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={formData.rg}
                            onChange={e => handleRgChange(e.target.value)}
                            onBlur={handleRgBlur}
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs disabled:opacity-70"
                            placeholder="Ex: 2210207360091-4"
                          />
                          {stockLookupStatus.state !== 'idle' &&
                            normalizeOrderRg(stockLookupStatus.rg) === normalizeOrderRg(formData.rg) && (
                              <p
                                className={`mt-1 text-[11px] ${
                                  stockLookupStatus.state === 'error'
                                    ? 'text-red-600 dark:text-red-400'
                                    : stockLookupStatus.state === 'not-found'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : stockLookupStatus.state === 'loading'
                                        ? 'text-blue-700 dark:text-blue-300'
                                        : 'text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {stockLookupStatus.state === 'loading'
                                  ? 'Buscando dados do estoque pelo RG...'
                                  : stockLookupStatus.message}
                              </p>
                            )}
                          {features.rgHistory && rgHistoryInfo.count > 0 && (
                            <div
                              className={`mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center justify-between gap-2 ${
                                rgHistoryInfo.warrantyDaysAgo !== null
                                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <span className="flex items-center gap-1 min-w-0">
                                {rgHistoryInfo.warrantyDaysAgo !== null ? (
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                ) : (
                                  <History className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                )}
                                <span className="truncate">
                                  {rgHistoryInfo.warrantyDaysAgo !== null
                                    ? `Reincidência (${rgHistoryInfo.warrantyDaysAgo}d) · ${rgHistoryInfo.count} OS`
                                    : `Histórico: ${rgHistoryInfo.count} passagem(ns)`}
                                </span>
                              </span>
                              {onOpenRgHistory && (
                                <button
                                  type="button"
                                  onClick={() => onOpenRgHistory(formData.rg, formData.id)}
                                  className="text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                                >
                                  Ver Prontuário
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">OS Orçamento *</label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={formData.osOrcamento}
                              onChange={e => {
                                setFormData({ ...formData, osOrcamento: e.target.value });
                                if (errorMsg) setErrorMsg('');
                              }}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs disabled:opacity-70"
                              placeholder="Ex: 13831147"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">OS Reprocesso</label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={formData.osReprocesso}
                              onChange={e => {
                                setFormData({ ...formData, osReprocesso: e.target.value });
                                if (errorMsg) setErrorMsg('');
                              }}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs disabled:opacity-70"
                              placeholder="Ex: 14163926"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">CDD</label>
                            <select
                              disabled={!canEdit}
                              value={formData.cdd}
                              onChange={e => setFormData({ ...formData, cdd: e.target.value })}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                            >
                              <option value="">Não informado</option>
                              {cddOptions.map((c, idx) => (
                                <option key={idx} value={c}>{c}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Logomarca</label>
                            <select
                              disabled={!canEdit}
                              value={formData.marca}
                              onChange={e => setFormData({ ...formData, marca: e.target.value })}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                            >
                              <option value="">Não informada</option>
                              {marcaOptions.map((m, idx) => (
                                <option key={idx} value={m}>{m}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Modelo</label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              list="modelos-sugestoes"
                              value={formData.modelo}
                              onChange={e => setFormData({ ...formData, modelo: e.target.value })}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                              placeholder="Ex: VN28RCD064"
                            />
                            <datalist id="modelos-sugestoes">
                              {(config.modelos || []).map((mod, idx) => (
                                <option key={idx} value={mod} />
                              ))}
                            </datalist>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Ref. / Código Interno</label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={formData.referenciaAmbev}
                              onChange={e => setFormData({ ...formData, referenciaAmbev: e.target.value })}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs disabled:opacity-70"
                              placeholder="Código interno..."
                            />
                          </div>
                        </div>
                      </div>

                      {/* Card: Datas & Prazos */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Datas &amp; Prazos
                          </span>
                          {getOrderOverdueDays(formData) > 0 && (
                            <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                              Atrasada há {getOrderOverdueDays(formData)}d
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Data Avaliação</label>
                            <DateInput
                              value={formData.dataAvaliacao}
                              onChange={val => canEdit && setFormData({ ...formData, dataAvaliacao: val })}
                              placeholder="DD/MM/AAAA"
                              className="w-full px-2.5 py-2 pr-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Data Prevista</label>
                            <DateInput
                              value={formData.dataPrevista || ''}
                              onChange={val => canEdit && setFormData({ ...formData, dataPrevista: val })}
                              placeholder="DD/MM/AAAA"
                              className={`w-full px-2.5 py-2 pr-8 rounded-lg border text-xs font-mono focus:outline-none ${
                                getOrderOverdueDays(formData) > 0
                                  ? 'border-rose-500 bg-rose-50/50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 focus:border-rose-600'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-blue-500'
                              }`}
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Data Finalização</label>
                          <DateInput
                            value={formData.dataFinalizacao || ''}
                            onChange={val => canEdit && setFormData({ ...formData, dataFinalizacao: val })}
                            placeholder="DD/MM/AAAA"
                            className="w-full px-2.5 py-2 pr-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>

                      {/* Card: Observações Gerais */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                          Observações Gerais
                        </label>
                        <textarea
                          rows={3}
                          disabled={!canEdit}
                          value={formData.observacoes}
                          onChange={e => setFormData({ ...formData, observacoes: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                          placeholder="Observações adicionais sobre o equipamento ou atendimento..."
                        />
                      </div>
                    </div>
                  </div>

                  {/* COLUNA 2: Fluxo, Status & Operação */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-blue-500 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        2. Fluxo, Status &amp; Operação
                      </span>
                      {(formData.situacaoAtual || formData.statusOS) && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-[10px] font-bold text-blue-700 dark:text-blue-300 truncate max-w-[130px]">
                          {formData.situacaoAtual || formData.statusOS}
                        </span>
                      )}
                    </div>

                    <div className="p-2.5 space-y-2.5 text-sm">
                      {/* Card: Situação, Técnico e Prioridade */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Situação / Status</label>
                          <select
                            disabled={!canEdit}
                            value={formData.situacaoAtual || formData.statusOS}
                            onChange={e => handleSituacaoChange(e.target.value)}
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium disabled:opacity-70"
                          >
                            <option value="">Não informado</option>
                            {sortOptionsPtBr([
                              ...CANONICAL_OFICINA_SITUATIONS,
                              ...situacaoOptions,
                              ...statusOSOptions,
                            ]).map((sit, idx) => (
                              <option key={idx} value={sit}>{sit}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Aba da Oficina (Fixa — não muda ao alterar status)
                          </label>
                          <select
                            disabled={!canEdit}
                            value={
                              formData.pinnedTabId ||
                              (formData.customTabId ? `custom:${formData.customTabId}` : '')
                            }
                            onChange={(e) => {
                              const nextVal = e.target.value as ServiceOrder['pinnedTabId'];
                              setFormData((prev) => {
                                if (!nextVal) {
                                  return { ...prev, pinnedTabId: '', customTabId: '' };
                                }
                                if (nextVal.startsWith('custom:')) {
                                  const cid = nextVal.slice('custom:'.length);
                                  const matchedTab = (config.customOficinaTabs || []).find(
                                    (t) => t.id === cid
                                  );
                                  const nextSit = (matchedTab?.linkedSituacao || '').trim();
                                  return {
                                    ...prev,
                                    pinnedTabId: nextVal,
                                    customTabId: cid,
                                    ...(nextSit ? { situacaoAtual: nextSit, statusOS: nextSit } : {}),
                                    ...(matchedTab?.linkedEtapa
                                      ? { etapaOperacional: matchedTab.linkedEtapa }
                                      : {}),
                                    ...(matchedTab?.linkedMotivoParada
                                      ? {
                                          motivoParada: matchedTab.linkedMotivoParada,
                                          motivoParadaEm: prev.motivoParadaEm || getNowTimestampPtBr(),
                                          motivoParadaPor: prev.motivoParadaPor || currentUserName || '',
                                        }
                                      : {}),
                                  };
                                }
                                return {
                                  ...prev,
                                  pinnedTabId: nextVal,
                                  customTabId: '',
                                };
                              });
                            }}
                            className="w-full px-2.5 py-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50/40 dark:bg-blue-950/20 text-xs disabled:opacity-70"
                          >
                            <option value="">Automático (seguir fluxo padrão)</option>
                            <option value="not_evaluated">Não Avaliados</option>
                            <option value="tech_bench">Bancada do Técnico</option>
                            <option value="awaiting_os_reprocesso">Ag. OS Reprocesso</option>
                            <option value="awaiting_parts">Ag. Peça</option>
                            <option value="to_check">Conferir</option>
                            <option value="checked">Conferidos</option>
                            <option value="segregated">Segregados</option>
                            {(config.customOficinaTabs || []).map((tab) => (
                              <option key={tab.id} value={`custom:${tab.id}`}>
                                {tab.label}
                                {tab.linkedSituacao ? ` (${tab.linkedSituacao})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Prioridade da Fila</label>
                            <select
                              disabled={!canEdit}
                              value={formData.prioridade || 'NORMAL'}
                              onChange={e => setFormData({ ...formData, prioridade: e.target.value as OrderPriority })}
                              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                            >
                              {[...ORDER_PRIORITIES]
                                .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
                                .map(p => (
                                  <option key={p.value} value={p.value}>{p.label}</option>
                                ))}
                            </select>
                          </div>

                          {features.technicianAndTimeline && (
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Técnico Responsável</label>
                              <select
                                disabled={!canEdit}
                                value={formData.tecnicoResponsavel || ''}
                                onChange={e => setFormData({ ...formData, tecnicoResponsavel: e.target.value })}
                                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                              >
                                <option value="">Sem técnico</option>
                                {technicianOptions.map((tech, idx) => (
                                  <option key={idx} value={tech}>{tech}</option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card condicional: Motivo de Parada */}
                      {situationRequiresPauseReason(formData.situacaoAtual || formData.statusOS) && (
                        <div className="p-3 rounded-lg bg-orange-50/90 dark:bg-orange-950/30 border border-orange-300 dark:border-orange-800 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="text-xs font-bold text-orange-900 dark:text-orange-200 flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                              <span>Motivo obrigatório de parada *</span>
                            </div>
                            {formData.motivoParada === 'PECA' && onOpenPartsTab && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenPartsTab();
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-semibold"
                              >
                                <Wrench className="w-3 h-3" />
                                Peças
                              </button>
                            )}
                          </div>
                          <div className="space-y-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-orange-900 dark:text-orange-200 mb-1">
                                Motivo *
                              </label>
                              <select
                                disabled={!canEdit}
                                value={formData.motivoParada || ''}
                                onChange={e =>
                                  setFormData({
                                    ...formData,
                                    motivoParada: e.target.value as OrderPauseReason | '',
                                    motivoParadaEm: formData.motivoParadaEm || getNowTimestampPtBr(),
                                    motivoParadaPor: formData.motivoParadaPor || currentUserName || '',
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                              >
                                <option value="">Selecione o motivo...</option>
                                {[...ORDER_PAUSE_REASONS]
                                  .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
                                  .map(r => (
                                    <option key={r.value} value={r.value}>{r.label}</option>
                                  ))}
                              </select>
                            </div>
                            {formData.motivoParada === 'PECA' && (
                              <div>
                                <label className="block text-[11px] font-semibold text-orange-900 dark:text-orange-200 mb-1">
                                  Peça aguardada (catálogo)
                                </label>
                                <input
                                  type="text"
                                  disabled={!canEdit}
                                  list="pecas-parada-sugestoes"
                                  value={formData.motivoParadaPecaNome || ''}
                                  onChange={e =>
                                    setFormData({ ...formData, motivoParadaPecaNome: e.target.value })
                                  }
                                  placeholder="Ex: COMPRESSOR, CONTROLADOR..."
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-xs"
                                />
                                <datalist id="pecas-parada-sugestoes">
                                  {allModalParts.map(p => (
                                    <option key={p} value={p} />
                                  ))}
                                </datalist>
                              </div>
                            )}
                            <div>
                              <label className="block text-[11px] font-semibold text-orange-900 dark:text-orange-200 mb-1">
                                Detalhe da parada (opcional)
                              </label>
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={formData.motivoParadaDetalhe || ''}
                                onChange={e =>
                                  setFormData({ ...formData, motivoParadaDetalhe: e.target.value })
                                }
                                placeholder="Ex: Aguardando entrega do fornecedor ou aprovação MTF..."
                                className="w-full px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Card condicional: Bloqueio ADM */}
                      {userRole !== 'TECNICO' && !willMoveToCompleted && (
                        <div
                          className={`p-3 rounded-lg border space-y-2 ${
                            formData.bloqueado
                              ? 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-800 dark:text-slate-100">
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={Boolean(formData.bloqueado)}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setFormData((prev) => ({
                                    ...prev,
                                    bloqueado: checked,
                                    bloqueadoPor: checked ? prev.bloqueadoPor || currentUserName || 'Usuário' : '',
                                    bloqueadoEm: checked ? prev.bloqueadoEm || getNowTimestampPtBr() : '',
                                  }));
                                  if (errorMsg) setErrorMsg('');
                                }}
                                className="accent-rose-600 w-4 h-4 cursor-pointer shrink-0"
                              />
                              <Lock className={`w-3.5 h-3.5 shrink-0 ${formData.bloqueado ? 'text-rose-600' : 'text-slate-500'}`} />
                              <span>Bloquear OS na Oficina</span>
                            </label>
                            {formData.bloqueado && canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  setFormData((prev) => ({
                                    ...prev,
                                    bloqueado: false,
                                    bloqueadoMotivo: '',
                                    bloqueadoPor: '',
                                    bloqueadoEm: '',
                                  }))
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 text-[11px] font-bold hover:bg-rose-100"
                              >
                                <Unlock className="w-3 h-3" />
                                Desbloquear
                              </button>
                            )}
                          </div>
                          {formData.bloqueado && (
                            <div>
                              <label className="block text-[11px] font-bold text-rose-900 dark:text-rose-200 mb-1">
                                Motivo do bloqueio *
                              </label>
                              <textarea
                                rows={2}
                                disabled={!canEdit}
                                value={formData.bloqueadoMotivo || ''}
                                onChange={(e) => {
                                  setFormData((prev) => ({ ...prev, bloqueadoMotivo: e.target.value }));
                                  if (errorMsg) setErrorMsg('');
                                }}
                                placeholder="Descreva o motivo do bloqueio..."
                                className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Card: Status Operacional (Checkboxes) */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                            <ClipboardCheck className="w-3.5 h-3.5 text-blue-600" />
                            <span>Status Operacional</span>
                          </div>
                          {hasOrderBeenTouched(formData) && (formData.avaliadoEm || formData.lastTouchedAt) && (
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formData.avaliadoEm || formData.lastTouchedAt}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 text-xs">
                          <label
                            className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                              formData.concluidoManual
                                ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/25'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                            } ${canEdit && canConclude ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                          >
                            <input
                              type="checkbox"
                              disabled={!canEdit || !canConclude}
                              checked={Boolean(formData.concluidoManual)}
                              onChange={e => {
                                if (e.target.checked) {
                                  setFormData({
                                    ...formData,
                                    concluidoManual: true,
                                    concluidoEm: formData.concluidoEm || getNowTimestampPtBr(),
                                    concluidoPor: formData.concluidoPor || currentUserName || '',
                                    dataFinalizacao: formData.dataFinalizacao || getTodayFormatted(),
                                  });
                                } else {
                                  const wasAlreadyCompleted =
                                    Boolean(initialOrder && isOrderCompleted(initialOrder)) ||
                                    Boolean(formData.concluidoManual);
                                  setFormData({
                                    ...formData,
                                    ...(wasAlreadyCompleted
                                      ? buildReopenToCheckPatch(
                                          currentUserName || 'Usuário',
                                          getNowTimestampPtBr()
                                        )
                                      : {
                                          concluidoManual: false,
                                          concluidoEm: '',
                                          concluidoPor: '',
                                        }),
                                  });
                                }
                              }}
                              className="mt-0.5 accent-emerald-600 w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">
                                Concluído (Mover p/ Concluídas)
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {formData.concluidoManual
                                  ? 'Desmarcar reabre direto para a aba Conferir.'
                                  : 'Só sai da fila aberta quando marcado.'}
                              </div>
                            </div>
                          </label>

                          <label
                            className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                              formData.enviadoMetalfrio
                                ? 'border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/25'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                            } ${canEdit ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                          >
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={Boolean(formData.enviadoMetalfrio)}
                              onChange={e =>
                                setFormData({
                                  ...formData,
                                  enviadoMetalfrio: e.target.checked,
                                  enviadoMetalfrioEm: e.target.checked
                                    ? formData.enviadoMetalfrioEm || getNowTimestampPtBr()
                                    : '',
                                  enviadoMetalfrioPor: e.target.checked
                                    ? formData.enviadoMetalfrioPor || currentUserName || ''
                                    : '',
                                })
                              }
                              className="mt-0.5 accent-blue-600 w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">
                                Enviado para Metalfrio
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {formData.enviadoMetalfrio
                                  ? `Enviado${formData.enviadoMetalfrioEm ? ` em ${formData.enviadoMetalfrioEm}` : ''}`
                                  : 'Marque após enviar os dados à Metalfrio.'}
                              </div>
                            </div>
                          </label>

                          <label
                            className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                              formData.avaliado
                                ? 'border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/25'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                            } ${evaluatorAllowed && canEdit ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                          >
                            <input
                              type="checkbox"
                              disabled={!canEdit || !evaluatorAllowed}
                              checked={Boolean(formData.avaliado)}
                              onChange={e =>
                                setFormData({
                                  ...formData,
                                  avaliado: e.target.checked,
                                  avaliadoPor: e.target.checked
                                    ? formData.avaliadoPor || formData.tecnicoResponsavel || currentUserName || ''
                                    : '',
                                  avaliadoEm: e.target.checked ? formData.avaliadoEm || getNowTimestampPtBr() : '',
                                  avaliadoPorPerfil: e.target.checked ? userRole || formData.avaliadoPorPerfil : '',
                                })
                              }
                              className="mt-0.5 accent-blue-600 w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">
                                Avaliado (Somente Técnico)
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {evaluatorAllowed
                                  ? formData.avaliado
                                    ? `Por ${getOrderEvaluatorName(formData) || currentUserName || 'Técnico'}`
                                    : 'Marque após avaliação técnica.'
                                  : 'Somente Técnico avalia. Suas edições auditam.'}
                              </div>
                            </div>
                          </label>

                          <div className="grid grid-cols-2 gap-2">
                            <label
                              className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                                formData.encerradoColdOrcamento
                                  ? 'border-slate-400 dark:border-slate-500 bg-slate-100/70 dark:bg-slate-800'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                              } ${canEdit ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                            >
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={Boolean(formData.encerradoColdOrcamento)}
                                onChange={e =>
                                  setFormData({
                                    ...formData,
                                    encerradoColdOrcamento: e.target.checked,
                                    encerradoColdOrcamentoEm: e.target.checked
                                      ? formData.encerradoColdOrcamentoEm || getNowTimestampPtBr()
                                      : '',
                                  })
                                }
                                className="mt-0.5 accent-blue-600 w-4 h-4 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-[11px] text-slate-800 dark:text-slate-100 leading-tight">
                                  Cold (Orç.)
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  Orç. encerrado
                                </div>
                              </div>
                            </label>

                            <label
                              className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                                formData.encerradoColdReprocesso
                                  ? 'border-slate-400 dark:border-slate-500 bg-slate-100/70 dark:bg-slate-800'
                                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                              } ${canEdit ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                            >
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={Boolean(formData.encerradoColdReprocesso)}
                                onChange={e =>
                                  setFormData({
                                    ...formData,
                                    encerradoColdReprocesso: e.target.checked,
                                    encerradoColdReprocessoEm: e.target.checked
                                      ? formData.encerradoColdReprocessoEm || getNowTimestampPtBr()
                                      : '',
                                  })
                                }
                                className="mt-0.5 accent-blue-600 w-4 h-4 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-[11px] text-slate-800 dark:text-slate-100 leading-tight">
                                  Cold (Repr.)
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  Repr. baixado
                                </div>
                              </div>
                            </label>
                          </div>

                          <div
                            className={`p-2 rounded-lg border transition-colors ${
                              formData.avaliacaoAntiga
                                ? 'border-amber-500 dark:border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                            } ${!canEdit ? 'opacity-70' : ''}`}
                          >
                            <label className={`flex items-start gap-2 ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed'}`}>
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={Boolean(formData.avaliacaoAntiga)}
                                onChange={e =>
                                  setFormData({
                                    ...formData,
                                    avaliacaoAntiga: e.target.checked,
                                    avaliacaoAntigaPor: e.target.checked
                                      ? formData.avaliacaoAntigaPor || currentUserName || ''
                                      : '',
                                    avaliacaoAntigaEm: e.target.checked
                                      ? formData.avaliacaoAntigaEm || getNowTimestampPtBr()
                                      : '',
                                    avaliacaoAntigaNota: e.target.checked
                                      ? formData.avaliacaoAntigaNota || ''
                                      : '',
                                  })
                                }
                                className="mt-0.5 accent-amber-700 w-4 h-4 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-amber-950 dark:text-amber-200">
                                  Avaliação Antiga / Outro Téc.
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  Move para aba Antigas / Outro Téc.
                                </div>
                              </div>
                            </label>
                            {formData.avaliacaoAntiga && (
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={formData.avaliacaoAntigaNota || ''}
                                onChange={e =>
                                  setFormData({ ...formData, avaliacaoAntigaNota: e.target.value })
                                }
                                placeholder="Etiqueta opcional (ex: Outro técnico)"
                                className="mt-1.5 w-full px-2 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 text-[11px] text-amber-950 dark:text-amber-100 focus:outline-none"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* COLUNA 3: Agenda, Autorização & Recados */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-amber-500 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        3. Agenda, Autorização &amp; Recados
                      </span>
                      {formData.prioridadeDiaData && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-[10px] font-bold text-blue-700 dark:text-blue-300 font-mono tabular-nums">
                          <CalendarDays className="w-3 h-3" />
                          {formData.prioridadeDiaData.split('-').reverse().join('/')}
                        </span>
                      )}
                    </div>

                    <div className="p-2.5 space-y-2.5 text-xs">
                      {/* Card: Agenda do Dia & Prioridade do Técnico */}
                      <div
                        className={`p-3 rounded-lg border transition-colors space-y-2.5 ${
                          formData.prioridadeTecnico
                            ? 'border-rose-300 dark:border-rose-700 bg-rose-50/60 dark:bg-rose-950/25'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                        } ${!canEdit ? 'opacity-70' : ''}`}
                      >
                        <div className="space-y-2">
                          <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            <CalendarDays className="w-3.5 h-3.5 text-blue-600" />
                            <span>Agenda do Dia (Demanda do Técnico)</span>
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="date"
                              disabled={!canEdit}
                              value={formData.prioridadeDiaData || ''}
                              onChange={e => {
                                const nextDate = e.target.value;
                                setFormData({
                                  ...formData,
                                  prioridadeDiaData: nextDate,
                                  ...(nextDate ? { autorizadoTecnico: true } : {}),
                                });
                              }}
                              className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() =>
                                setFormData({
                                  ...formData,
                                  prioridadeDiaData: getTodayIsoLocal(),
                                  autorizadoTecnico: true,
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold disabled:opacity-50"
                            >
                              Hoje
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() =>
                                setFormData({
                                  ...formData,
                                  prioridadeDiaData: shiftIsoDateLocal(getTodayIsoLocal(), 1),
                                  autorizadoTecnico: true,
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 hover:bg-blue-100 text-[11px] font-bold disabled:opacity-50"
                            >
                              Amanhã
                            </button>
                            {formData.prioridadeDiaData && (
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => setFormData({ ...formData, prioridadeDiaData: '' })}
                                className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                              >
                                Limpar
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
                          <label className={`flex items-start gap-2 ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed'}`}>
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={Boolean(formData.prioridadeTecnico)}
                              onChange={e => {
                                const checked = e.target.checked;
                                const defaultTech =
                                  (formData.prioridadeTecnicoUserId
                                    ? technicianUsers.find(u => u.id === formData.prioridadeTecnicoUserId)
                                    : undefined) ||
                                  (technicianUsers.length === 1 ? technicianUsers[0] : undefined);
                                const defaultSeal =
                                  formData.prioridadeTecnicoSelo ||
                                  (formData.avaliacaoAntiga ? 'ANALISE_ANTIGOS' : 'PRIORIDADE');
                                const defaultSealMeta = getTechPrioritySealMeta({
                                  prioridadeTecnicoSelo: defaultSeal,
                                  prioridade: formData.prioridade,
                                });
                                setFormData({
                                  ...formData,
                                  prioridadeTecnico: checked,
                                  prioridadeTecnicoSelo: checked ? defaultSealMeta.value : '',
                                  prioridade: checked
                                    ? defaultSealMeta.defaultOrderPriority
                                    : formData.prioridade,
                                  prioridadeTecnicoUserId: checked ? defaultTech?.id ?? formData.prioridadeTecnicoUserId ?? null : null,
                                  prioridadeTecnicoUsername: checked ? defaultTech?.username ?? formData.prioridadeTecnicoUsername ?? '' : '',
                                  prioridadeTecnicoNome: checked ? defaultTech?.full_name ?? formData.prioridadeTecnicoNome ?? '' : '',
                                  prioridadeTecnicoPor: checked ? formData.prioridadeTecnicoPor || currentUserName || '' : '',
                                  prioridadeTecnicoEm: checked ? formData.prioridadeTecnicoEm || getNowTimestampPtBr() : '',
                                  ...(checked && defaultTech ? { tecnicoResponsavel: defaultTech.full_name } : {}),
                                  ...(!checked ? { prioridadeTecnicoObs: '' } : {}),
                                });
                              }}
                              className="mt-0.5 accent-rose-600 w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1 font-semibold text-xs text-rose-900 dark:text-rose-200">
                                <Flame className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span>Destacar em Prioridades do Técnico</span>
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Envia com selo e recado para a aba Prioridades do técnico.
                              </div>
                            </div>
                          </label>

                          {formData.prioridadeTecnico && (
                            <div className="mt-2.5 space-y-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-rose-900 dark:text-rose-200 mb-1">
                                  Selo de Destaque *
                                </label>
                                <div className="grid grid-cols-3 gap-1">
                                  {TECH_PRIORITY_SEALS.map((seal) => {
                                    const active = getTechPrioritySealMeta(formData).value === seal.value;
                                    return (
                                      <button
                                        key={seal.value}
                                        type="button"
                                        disabled={!canEdit}
                                        onClick={() =>
                                          setFormData({
                                            ...formData,
                                            prioridadeTecnicoSelo: seal.value,
                                            prioridade: seal.defaultOrderPriority,
                                          })
                                        }
                                        className={`px-1.5 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-wide transition text-center disabled:opacity-60 ${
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
                                <label className="block text-[11px] font-semibold text-rose-900 dark:text-rose-200 mb-1">
                                  Usuário Técnico
                                </label>
                                <select
                                  disabled={!canEdit}
                                  value={formData.prioridadeTecnicoUserId ? String(formData.prioridadeTecnicoUserId) : ''}
                                  onChange={e => {
                                    const picked = technicianUsers.find(u => String(u.id) === e.target.value);
                                    setFormData({
                                      ...formData,
                                      prioridadeTecnicoUserId: picked ? picked.id : null,
                                      prioridadeTecnicoUsername: picked ? picked.username : '',
                                      prioridadeTecnicoNome: picked ? picked.full_name : '',
                                      ...(picked ? { tecnicoResponsavel: picked.full_name } : {}),
                                    });
                                  }}
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
                                >
                                  <option value="">Qualquer técnico (todos veem)</option>
                                  {[...technicianUsers]
                                    .sort((a, b) =>
                                      (a.full_name || a.username).localeCompare(
                                        b.full_name || b.username,
                                        'pt-BR',
                                        { sensitivity: 'base' }
                                      )
                                    )
                                    .map(t => (
                                      <option key={t.id} value={String(t.id)}>
                                        {t.full_name} (@{t.username})
                                      </option>
                                    ))}
                                  {formData.prioridadeTecnicoUserId &&
                                    !technicianUsers.some(t => t.id === formData.prioridadeTecnicoUserId) && (
                                      <option value={String(formData.prioridadeTecnicoUserId)}>
                                        {formData.prioridadeTecnicoNome || formData.prioridadeTecnicoUsername || 'Técnico selecionado'}
                                      </option>
                                    )}
                                </select>
                              </div>

                              <div>
                                <label className="block text-[11px] font-semibold text-rose-900 dark:text-rose-200 mb-1">
                                  Recado de Prioridade
                                </label>
                                <textarea
                                  rows={2}
                                  disabled={!canEdit}
                                  value={formData.prioridadeTecnicoObs || ''}
                                  onChange={e =>
                                    setFormData({ ...formData, prioridadeTecnicoObs: e.target.value })
                                  }
                                  placeholder="Ex.: BO antigo — priorizar avaliação hoje..."
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card: Autorização Técnica, Etapa Operacional e Aprovações ADM */}
                      {userRole !== 'TECNICO' && (
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                                Autorização para o Técnico
                              </span>
                              <span
                                className={`text-[10px] font-bold uppercase ${
                                  isOrderAuthorizedForTechnician(formData)
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isOrderAuthorizedForTechnician(formData) ? 'Autorizada' : 'Somente Consulta'}
                              </span>
                            </div>
                            {formData.autorizadoPor && isOrderAuthorizedForTechnician(formData) && (
                              <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">
                                Por {formData.autorizadoPor}
                                {formData.autorizadoEm ? ` em ${formData.autorizadoEm}` : ''}
                              </p>
                            )}
                            <button
                              type="button"
                              disabled={!canManageTechRequests || workflowActionBusy}
                              onClick={async () => {
                                const nextAuth = !isOrderAuthorizedForTechnician(formData);
                                if (initialOrder && !initialOrder.id.startsWith('stock-virtual-')) {
                                  setWorkflowActionBusy(true);
                                  try {
                                    const res = await authorizeOrderOnServer(formData.id, {
                                      authorized: nextAuth,
                                      tecnicoResponsavel: formData.tecnicoResponsavel || '',
                                      orderSnapshot: formData,
                                    });
                                    if (res.ok && res.order) {
                                      setErrorMsg('');
                                      setFormData((prev) => ({ ...prev, ...res.order }));
                                      onOrderUpdated?.(res.order, res.updatedAt);
                                    } else {
                                      setErrorMsg(res.error || 'Falha ao atualizar autorização técnica desta OS.');
                                    }
                                  } finally {
                                    setWorkflowActionBusy(false);
                                  }
                                  return;
                                }
                                setFormData((prev) => ({
                                  ...prev,
                                  autorizadoTecnico: nextAuth,
                                  autorizadoPor: nextAuth ? currentUserName || 'ADM' : '',
                                  autorizadoEm: nextAuth ? getNowTimestampPtBr() : '',
                                }));
                              }}
                              className={`w-full px-3 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-50 ${
                                isOrderAuthorizedForTechnician(formData)
                                  ? 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              {isOrderAuthorizedForTechnician(formData)
                                ? 'Voltar p/ Somente Consulta'
                                : 'Liberar Execução Técnica'}
                            </button>
                          </div>

                          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1">
                            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-200">
                              Etapa Operacional Atual
                            </label>
                            <select
                              disabled={!canEdit}
                              value={resolveOrderOperationalStage(formData)}
                              onChange={(e) =>
                                setFormData({
                                  ...formData,
                                  etapaOperacional: e.target.value as OperationalStage,
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-slate-100"
                            >
                              {OPERATIONAL_STAGES.map((st) => (
                                <option key={st.value} value={st.value}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {isOrderWaitingTrocaPecaApproval(formData) && (
                            <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 space-y-2 text-xs">
                              <div className="text-amber-950 dark:text-amber-100">
                                <strong>Aprovação ADM — Troca de Peça:</strong> O técnico registrou TROCA DE PEÇA e aguarda decisão.
                              </div>
                              {canManageTechRequests && initialOrder && !initialOrder.id.startsWith('stock-virtual-') && (
                                <div className="space-y-1.5">
                                  <input
                                    type="text"
                                    value={partSwapNote}
                                    onChange={(e) => setPartSwapNote(e.target.value)}
                                    placeholder="Observação ou motivo caso recuse..."
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={workflowActionBusy}
                                      onClick={async () => {
                                        setWorkflowActionBusy(true);
                                        try {
                                          const res = await approvePartSwapOnServer(formData.id, {
                                            approve: true,
                                            note: partSwapNote.trim() || 'Troca de peça aprovada pelo ADM',
                                            orderSnapshot: formData,
                                          });
                                          if (res.ok && res.order) {
                                            setPartSwapNote('');
                                            setErrorMsg('');
                                            setFormData((prev) => ({ ...prev, ...res.order }));
                                            onOrderUpdated?.(res.order, res.updatedAt);
                                          } else {
                                            setErrorMsg(res.error || 'Falha ao aprovar Troca de Peça.');
                                          }
                                        } finally {
                                          setWorkflowActionBusy(false);
                                        }
                                      }}
                                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                                    >
                                      Aprovar Troca
                                    </button>
                                    <button
                                      type="button"
                                      disabled={workflowActionBusy}
                                      onClick={async () => {
                                        setWorkflowActionBusy(true);
                                        try {
                                          const res = await approvePartSwapOnServer(formData.id, {
                                            approve: false,
                                            motivo:
                                              partSwapNote.trim() ||
                                              'Troca de peça não autorizada pelo ADM. Revisar parecer e peças.',
                                            orderSnapshot: formData,
                                          });
                                          if (res.ok && res.order) {
                                            setPartSwapNote('');
                                            setErrorMsg('');
                                            setFormData((prev) => ({ ...prev, ...res.order }));
                                            onOrderUpdated?.(res.order, res.updatedAt);
                                          } else {
                                            setErrorMsg(res.error || 'Falha ao recusar Troca de Peça.');
                                          }
                                        } finally {
                                          setWorkflowActionBusy(false);
                                        }
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-300 font-bold disabled:opacity-50"
                                    >
                                      Recusar
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {formData.devolvidoAoAdm && (
                            <div className="p-2.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 space-y-2 text-xs">
                              <div className="text-rose-950 dark:text-rose-100">
                                <strong>Devolvida ao ADM ({formData.devolvidoAoAdmPor || 'Técnico'}):</strong>{' '}
                                {formData.devolvidoAoAdmMotivo || 'Sem motivo detalhado'}
                              </div>
                              {canManageTechRequests && initialOrder && !initialOrder.id.startsWith('stock-virtual-') && (
                                <div className="space-y-1.5">
                                  <input
                                    type="text"
                                    value={admReturnReply}
                                    onChange={(e) => setAdmReturnReply(e.target.value)}
                                    placeholder="Resposta ou orientação para o técnico..."
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                  <button
                                    type="button"
                                    disabled={workflowActionBusy}
                                    onClick={async () => {
                                      setWorkflowActionBusy(true);
                                      try {
                                        const res = await resolveReturnToAdmOnServer(
                                          formData.id,
                                          admReturnReply.trim() || 'Pendência analisada e liberada pelo administrativo.',
                                          formData
                                        );
                                        if (res.ok && res.order) {
                                          setAdmReturnReply('');
                                          setErrorMsg('');
                                          setFormData((prev) => ({ ...prev, ...res.order }));
                                          onOrderUpdated?.(res.order, res.updatedAt);
                                        } else {
                                          setErrorMsg(res.error || 'Falha ao enviar retorno ao técnico.');
                                        }
                                      } finally {
                                        setWorkflowActionBusy(false);
                                      }
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-50"
                                  >
                                    Responder e Liberar
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {formData.solicitacaoAbertura && (
                            <div className="p-2.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 space-y-2 text-xs">
                              <div className="text-indigo-950 dark:text-indigo-100">
                                <strong>Pedido de liberação ({formData.solicitacaoAberturaPor || 'Técnico'}):</strong>{' '}
                                {formData.solicitacaoAberturaMotivo || 'Técnico pediu liberação para iniciar'}
                              </div>
                              {canManageTechRequests && initialOrder && !initialOrder.id.startsWith('stock-virtual-') && (
                                <div className="space-y-1.5">
                                  <input
                                    type="text"
                                    value={openRefuseReason}
                                    onChange={(e) => setOpenRefuseReason(e.target.value)}
                                    placeholder="Observação ou motivo caso recuse..."
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={workflowActionBusy}
                                      onClick={async () => {
                                        setWorkflowActionBusy(true);
                                        try {
                                          const res = await respondOpenRequestOnServer(formData.id, {
                                            approve: true,
                                            assignRequester: true,
                                            motivo: openRefuseReason.trim() || 'Liberada pelo administrativo',
                                            orderSnapshot: formData,
                                          });
                                          if (res.ok && res.order) {
                                            setOpenRefuseReason('');
                                            setErrorMsg('');
                                            setFormData((prev) => ({ ...prev, ...res.order }));
                                            onOrderUpdated?.(res.order, res.updatedAt);
                                          } else {
                                            setErrorMsg(res.error || 'Falha ao liberar OS para o técnico.');
                                          }
                                        } finally {
                                          setWorkflowActionBusy(false);
                                        }
                                      }}
                                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                                    >
                                      Liberar OS
                                    </button>
                                    <button
                                      type="button"
                                      disabled={workflowActionBusy}
                                      onClick={async () => {
                                        setWorkflowActionBusy(true);
                                        try {
                                          const res = await respondOpenRequestOnServer(formData.id, {
                                            approve: false,
                                            motivo:
                                              openRefuseReason.trim() ||
                                              'Aguarde orientação administrativa antes de iniciar esta OS.',
                                            orderSnapshot: formData,
                                          });
                                          if (res.ok && res.order) {
                                            setOpenRefuseReason('');
                                            setErrorMsg('');
                                            setFormData((prev) => ({ ...prev, ...res.order }));
                                            onOrderUpdated?.(res.order, res.updatedAt);
                                          } else {
                                            setErrorMsg(res.error || 'Falha ao recusar pedido de liberação.');
                                          }
                                        } finally {
                                          setWorkflowActionBusy(false);
                                        }
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-50"
                                    >
                                      Recusar
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Card: Recados diretos da OS (Escritório <-> Técnico) */}
                      {initialOrder && !initialOrder.id.startsWith('stock-virtual-') && (
                        <OrderNotesBox
                          order={formData}
                          viewerSide={userRole === 'TECNICO' ? 'TECH' : 'OFFICE'}
                          onOrderUpdated={(updated, updatedAt) => {
                            setFormData((prev) => ({
                              ...prev,
                              recados: updated.recados,
                              recadosLidosEscritorioEm: updated.recadosLidosEscritorioEm,
                              recadosLidosTecnicoEm: updated.recadosLidosTecnicoEm,
                              version: updated.version ?? prev.version,
                            }));
                            onOrderUpdated?.(updated, updatedAt);
                          }}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {modalTab === 'avaliacao' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
                {/* COLUNA ESQUERDA: Diagnóstico, Parecer & Gabinete */}
                <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2.5 border-b-2 border-b-blue-500 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                      Diagnóstico &amp; Gabinete
                    </span>
                    {formData.parecerTecnico && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-[10px] font-bold text-blue-700 dark:text-blue-300 truncate max-w-[140px]">
                        {formData.parecerTecnico}
                      </span>
                    )}
                  </div>

                  <div className="p-2.5 space-y-2.5 text-sm">
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">Parecer Técnico</label>
                        <select
                          disabled={!canEdit}
                          value={formData.parecerTecnico}
                          onChange={e => {
                            const val = e.target.value;
                            const nextDraft = { ...formData, parecerTecnico: val };
                            setFormData(!isPlaceholderParecer(val) ? markEvaluatedIfPermitted(nextDraft) : nextDraft);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                        >
                          <option value="">Selecione o parecer...</option>
                          {parecerOptions.map((p, idx) => (
                            <option key={idx} value={p}>{p}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">Status Checklist</label>
                        <select
                          disabled={!canEdit}
                          value={formData.statusChecklist}
                          onChange={e => setFormData({ ...formData, statusChecklist: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                        >
                          <option value="">Selecione o checklist...</option>
                          {checklistOptions.map((sc, idx) => (
                            <option key={idx} value={sc}>{sc}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">Fabricante (Checklist PDF)</label>
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={formData.checklistPdfData?.fabricante || ''}
                          onChange={e =>
                            setFormData(prev => ({
                              ...prev,
                              checklistPdfData: {
                                ...(prev.checklistPdfData || {}),
                                fabricante: e.target.value.toUpperCase(),
                              },
                            }))
                          }
                          placeholder="Ex: METALFRIO, IMBERA, GELOPAR..."
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs uppercase disabled:opacity-70"
                        />
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                        Tipo de Porta (Checklist PDF)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {DOOR_TYPES.map(tipo => {
                          const active = (formData.checklistPdfData?.tipoPorta || '').trim().toUpperCase() === tipo;
                          return (
                            <button
                              key={tipo}
                              type="button"
                              disabled={!canEdit}
                              onClick={() =>
                                setFormData(prev => ({
                                  ...prev,
                                  checklistPdfData: {
                                    ...(prev.checklistPdfData || {}),
                                    tipoPorta: active ? '' : tipo,
                                  },
                                }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                                active
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-blue-400'
                              }`}
                            >
                              {tipo}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                          Critério de Sucata (Checklist PDF)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(['ESTRUTURA', 'CARENAGEM', 'MODELO OBSOLETO'] as SucataMotivo[]).map((motivo) => {
                            const checked = (formData.checklistPdfData?.sucataMotivos || []).includes(motivo);
                            return (
                              <button
                                key={motivo}
                                type="button"
                                disabled={!canEdit}
                                onClick={() => {
                                  const curPdf = formData.checklistPdfData || {};
                                  const curList = Array.isArray(curPdf.sucataMotivos) ? curPdf.sucataMotivos : [];
                                  const nextList = checked
                                    ? curList.filter((m) => m !== motivo)
                                    : [...curList, motivo];
                                  setFormData({
                                    ...formData,
                                    checklistPdfData: {
                                      ...curPdf,
                                      sucataMotivos: nextList,
                                    },
                                  });
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                                  checked
                                    ? 'bg-red-600 text-white border-red-600'
                                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {checked ? `[X] ${motivo}` : motivo}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Resumo das Peças</label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={formData.resumoPecas}
                            onChange={e => setFormData({ ...formData, resumoPecas: e.target.value })}
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                            placeholder="Gerado automaticamente ao marcar peças..."
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Peças / Detalhamento (Obs.)
                          </label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={formData.pecasObservacao}
                            onChange={e => setFormData({ ...formData, pecasObservacao: e.target.value })}
                            className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs disabled:opacity-70"
                            placeholder="Ex: 2 dobradiças, 1 gaxeta..."
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* COLUNA DIREITA: Peças Aplicadas & Checklist Técnico */}
                <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2.5 border-b-2 border-b-emerald-500 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                      Peças Aplicadas &amp; Checklist Técnico
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] font-bold">
                      {(formData.pecasEstoqueAplicadas?.length || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300">
                          {formData.pecasEstoqueAplicadas?.length} estoque
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                        {formData.pecasSelecionadas.length} checklist
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 space-y-2.5">
                    {/* Card: Peças do Estoque Físico (Admin vincula código, nome, qtd, AMB/OAMB e dá baixa) */}
                    <OrderWarehousePartsPanel
                      orderId={formData.id}
                      isPersistedOrder={Boolean(
                        initialOrder && existingOrders.some((o) => o.id === initialOrder.id)
                      )}
                      canEdit={canEdit}
                      isAdminMode={String(userRole || '').trim().toUpperCase() !== 'TECNICO'}
                      appliedParts={formData.pecasEstoqueAplicadas || []}
                      techSelectedParts={formData.pecasSelecionadas || []}
                      techPartsQuantities={formData.pecasQuantidades || {}}
                      techPartsNotes={formData.pecasObservacao || ''}
                      techChecklist={formData.checklistTecnico || []}
                      catalogParts={warehouseCatalog}
                      loadingCatalog={loadingWarehouseCatalog}
                      onRefreshCatalog={refreshWarehouseCatalog}
                      onChangeAppliedParts={(nextApplied) =>
                        setFormData((prev) => ({ ...prev, pecasEstoqueAplicadas: nextApplied }))
                      }
                      onServerOrderSynced={(updatedOrder, updatedAt) => {
                        setFormData((prev) => ({
                          ...prev,
                          pecasEstoqueAplicadas: updatedOrder.pecasEstoqueAplicadas || [],
                          historico: updatedOrder.historico || prev.historico,
                        }));
                        onOrderUpdated?.(updatedOrder, updatedAt);
                      }}
                    />

                    {/* Card: Catálogo de Peças (Checklist) */}
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Checklist de Peças (Seleção Rápida)
                      </div>
                      <div className="relative">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          placeholder="Filtrar peças do checklist..."
                          value={partSearch}
                          onChange={e => setPartSearch(e.target.value)}
                          className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                      </div>

                      <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {filteredPartsForModal.map((part, idx) => {
                          const selected = formData.pecasSelecionadas.includes(part);
                          const qty = Math.max(1, formData.pecasQuantidades?.[part] || 1);
                          return (
                            <div
                              key={idx}
                              className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg text-left text-xs font-medium transition border ${
                                selected
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-slate-50/70 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                              }`}
                            >
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => handlePartToggle(part)}
                                className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                              >
                                {selected && <Check className="w-3.5 h-3.5 shrink-0 text-white" />}
                                <span className="truncate">{part}</span>
                              </button>
                              {selected && canEdit && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handlePartQtyDelta(part, -1)}
                                    className="p-0.5 rounded bg-black/20 hover:bg-black/30 text-white"
                                    title="Diminuir"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="font-mono text-[11px] px-1 tabular-nums">{qty}</span>
                                  <button
                                    type="button"
                                    onClick={() => handlePartQtyDelta(part, 1)}
                                    className="p-0.5 rounded bg-black/20 hover:bg-black/30 text-white"
                                    title="Aumentar"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Card: Checklist Técnico de Refrigeração & Teste Final */}
                    {features.refrigerationChecklistAndQr && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                            <Thermometer className="w-4 h-4 text-blue-600" />
                            <span>Checklist de Refrigeração &amp; Teste Final</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="text-[11px] font-semibold text-slate-500">Temp. Final:</label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={formData.temperaturaFinal || ''}
                              onChange={e => setFormData({ ...formData, temperaturaFinal: e.target.value })}
                              placeholder="Ex: -5,2°C"
                              className="w-28 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-70"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {(config.refrigerationChecklistItems || DEFAULT_REFRIGERATION_CHECKLIST).map((item, idx) => {
                            const currentList = formData.checklistTecnico || [];
                            const checked = currentList.includes(item);
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={!canEdit}
                                onClick={() => {
                                  const next = checked
                                    ? currentList.filter(x => x !== item)
                                    : [...currentList, item];
                                  setFormData({ ...formData, checklistTecnico: next });
                                }}
                                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs font-medium border transition ${
                                  checked
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-slate-50/70 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                                }`}
                              >
                                <span className="pr-2">{item}</span>
                                {checked && <Check className="w-3.5 h-3.5 shrink-0 text-white" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {modalTab === 'anexos' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b-2 border-b-indigo-500 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Fotos &amp; Anexos da OS (7 Slots — Arrastar, Colar Ctrl+V ou Procurar)</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Salvos com o número da OS (ex: <code className="font-mono">{(formData.osOrcamento || 'OS')}_EQUIP.jpg</code>)
                        {linkedFolderName ? (
                          <span className="ml-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                            · Pasta vinculada: &quot;{linkedFolderName}&quot;
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(formData.anexos || []).some((a) => a.pendingSync) && (
                        <button
                          type="button"
                          onClick={() => {
                            void retryPendingAttachmentUploadsDetailed().then((res) => {
                              if (res.syncedCount > 0) {
                                const syncedMap = new Map(
                                  res.syncedItems.map((it) => [`${it.orderId}::${it.slot}`, it])
                                );
                                const nextAnexos = (formData.anexos || []).map((a) => {
                                  const hit = syncedMap.get(`${formData.id}::${a.slot}`);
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
                                });
                                setFormData((prev) => ({ ...prev, anexos: nextAnexos }));
                                onAttachmentChanged?.(formData.id, nextAnexos);
                                setErrorMsg('');
                                setAttachNotice(`${res.syncedCount} anexo(s) pendente(s) enviado(s) ao servidor!`);
                              } else {
                                setErrorMsg('Não foi possível reenviar os anexos pendentes ao servidor.');
                              }
                            });
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white shadow-xs transition"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Reenviar Pendentes</span>
                        </button>
                      )}
                      {(formData.anexos || []).length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleOpenOsFolderInWindows()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition"
                          title="Abre uma pasta limpa no Windows com todas as fotos desta OS para arrastar direto no LogSmart ou WhatsApp"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Abrir Fotos no Windows</span>
                        </button>
                      )}
                      {onOpenFolderManager && (
                        <button
                          type="button"
                          onClick={onOpenFolderManager}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                          <span>{linkedFolderName ? `Pasta: ${linkedFolderName}` : 'Vincular / Abrir Pasta'}</span>
                        </button>
                      )}
                      <span className="font-mono tabular-nums text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                        {(formData.anexos || []).length} / 7
                      </span>
                    </div>
                  </div>
                <div className="p-3 space-y-3">

                  {attachNotice && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-center justify-between gap-2">
                      <span>{attachNotice}</span>
                      <button
                        type="button"
                        onClick={() => setAttachNotice('')}
                        className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {canEdit && (
                    <div
                      onDragOver={e => {
                        const hasExternalFiles = Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files'));
                        if (isInternalAttachmentDragging() && !hasExternalFiles) return;
                        e.preventDefault();
                        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
                        setDragOverSlot('ZONE');
                      }}
                      onDragLeave={() => setDragOverSlot(null)}
                      onDrop={e => handleDropOnSlot(e)}
                      className={`rounded-lg border border-dashed px-3.5 py-2.5 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        dragOverSlot === 'ZONE'
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        <strong className="text-slate-900 dark:text-slate-100">Arraste uma imagem/PDF aqui</strong> ou cole com{' '}
                        <kbd className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded text-[11px] font-mono">
                          Ctrl+V
                        </kbd>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs shrink-0">
                        <span className="text-slate-500 dark:text-slate-400">Destino Ctrl+V:</span>
                        <select
                          value={targetPasteSlot}
                          onChange={e => setTargetPasteSlot(e.target.value as AttachmentSlotKey)}
                          className="px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                        >
                          {[...ATTACHMENT_SLOTS]
                            .sort((a, b) => a.suffix.localeCompare(b.suffix, 'pt-BR'))
                            .map(s => (
                              <option key={s.key} value={s.key}>
                                {s.suffix}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {ATTACHMENT_SLOTS.map(slotDef => {
                      const existing = (formData.anexos || []).find(a => a.slot === slotDef.key);
                      const isUploading = uploadingSlot === slotDef.key;
                      const isDraggingHere = dragOverSlot === slotDef.key;

                      return (
                        <div
                          key={slotDef.key}
                          onDragOver={e => {
                            if (!canEdit) return;
                            const hasExternalFiles = Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files'));
                            if (isInternalAttachmentDragging() && !hasExternalFiles) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
                            setDragOverSlot(slotDef.key);
                          }}
                          onDragLeave={e => {
                            e.stopPropagation();
                            setDragOverSlot(null);
                          }}
                          onDrop={e => canEdit && handleDropOnSlot(e, slotDef.key)}
                          onClick={() => setTargetPasteSlot(slotDef.key)}
                          className={`rounded-xl border p-2.5 flex flex-col justify-between gap-2 transition ${
                            isDraggingHere
                              ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-500 ring-1 ring-blue-500'
                              : existing?.pendingSync
                              ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-400 dark:border-amber-700'
                              : existing
                              ? 'bg-white dark:bg-slate-900 border-blue-300 dark:border-blue-800'
                              : targetPasteSlot === slotDef.key
                              ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                              : 'bg-white/70 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                                {slotDef.label}
                              </span>
                              {canEdit && targetPasteSlot === slotDef.key && !existing && (
                                <span className="text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded">
                                  Ctrl+V
                                </span>
                              )}
                            </div>
                            {existing ? (
                              <>
                                <SlotThumbnail
                                  key={`${slotDef.key}-${existing.uploadedAt || ''}-${existing.fileName || ''}`}
                                  orderId={formData.id}
                                  alternateOrderIds={(formData.integratedSources || []).map((s) => s.id).filter(Boolean)}
                                  rg={formData.rg}
                                  meta={existing}
                                  onClick={() => onOpenAttachment(formData.id, existing)}
                                />
                                {existing.pendingSync && (
                                  <div
                                    className="text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-900/40 px-1.5 py-0.5 rounded"
                                    title={existing.syncError || 'Salvo apenas neste computador'}
                                  >
                                    Pendente (não está no servidor)
                                  </div>
                                )}
                                <p
                                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 truncate"
                                  title={existing.fileName}
                                >
                                  {existing.fileName}
                                </p>
                              </>
                            ) : (
                              <div className="h-24 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center px-2 text-center">
                                <p className="text-[11px] font-mono text-slate-400">
                                  {isDraggingHere
                                    ? 'Solte o arquivo aqui'
                                    : `${formData.osOrcamento || 'OS'}_${slotDef.suffix}`}
                                </p>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1 pt-1">
                            {canEdit && (
                              <>
                                <label
                                  onClick={e => e.stopPropagation()}
                                  className={`flex-1 min-w-[74px] text-center px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium transition flex items-center justify-center gap-1 ${
                                    uploadingSlot ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                                  }`}
                                >
                                  <Upload className="w-3 h-3" />
                                  <span>{isUploading ? 'Salvando...' : existing ? 'Trocar' : 'Enviar'}</span>
                                  <input
                                    type="file"
                                    accept="image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp"
                                    className="hidden"
                                    disabled={Boolean(uploadingSlot)}
                                    onChange={e => {
                                      const f = e.target.files?.[0];
                                      e.target.value = '';
                                      if (f) void handleAttachFile(slotDef.key, f);
                                    }}
                                  />
                                </label>

                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handlePasteButtonClick(slotDef.key);
                                  }}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                                  title="Colar imagem copiada (Ctrl+V / Print)"
                                >
                                  <ClipboardPaste className="w-3.5 h-3.5" />
                                </button>

                                {onOpenFolderForSlot && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      onOpenFolderForSlot(slotDef.key, file => {
                                        handleAttachFile(slotDef.key, file);
                                      });
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-amber-600 dark:text-amber-400 transition"
                                    title="Procurar na Pasta de Anexos / Pasta do PC"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}

                            {existing && (
                              <>
                                {isImageAttachment(existing.fileName, existing.mimeType) && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      void handleCopyAttachmentImage(existing);
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                                    title="Copiar foto para colar em outros sites (Ctrl+V)"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canShareAttachments && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      void handleShareAttachment(existing);
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                                    title="Compartilhar arquivo"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    onOpenAttachment(formData.id, existing);
                                  }}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 transition"
                                  title="Visualizar"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleDownloadAttachment(existing);
                                  }}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600 dark:text-emerald-400 transition"
                                  title="Baixar Arquivo"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      handleRemoveAttachment(slotDef.key);
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600 dark:text-red-400 transition"
                                    title="Remover Anexo"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {modalTab === 'historico' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
                {(hasOrderBeenTouched(formData) || Boolean(formData.auditadoPor)) && (
                  <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-slate-400 dark:border-b-slate-600 bg-white dark:bg-slate-900">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        Resumo de Auditoria
                      </span>
                    </div>
                    <div className="p-2.5 space-y-2 text-xs">
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                        <div className="text-[11px] font-medium text-slate-500">Avaliação Técnica</div>
                        <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                          {hasOrderBeenTouched(formData)
                            ? `${getOrderEvaluatorName(formData) || 'Técnico'}${formData.avaliadoEm || formData.lastTouchedAt ? ` · ${formData.avaliadoEm || formData.lastTouchedAt}` : ''}`
                            : 'Ainda não avaliado por Técnico'}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                        <div className="text-[11px] font-medium text-slate-500">Última Auditoria</div>
                        <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                          {formData.auditadoPor
                            ? `${formData.auditadoPor}${formData.auditadoEm ? ` · ${formData.auditadoEm}` : ''}`
                            : 'Sem registro de auditoria'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className={`${hasOrderBeenTouched(formData) || Boolean(formData.auditadoPor) ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-3`}>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-blue-500 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        <Clock className="w-3.5 h-3.5 text-blue-600" />
                        <span>Linha do Tempo da OS</span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {(formData.historico || []).length}
                      </span>
                    </div>
                    <div className="p-2.5">
                  {(formData.historico || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                      Nenhuma movimentação registrada ainda nesta OS.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(formData.historico || []).map((entry, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{entry.action}</span>
                            {entry.detail && (
                              <span className="text-slate-500 dark:text-slate-400 ml-2">— {entry.detail}</span>
                            )}
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">{entry.at}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                </div>

                {(formData.integratedSources || []).length > 0 && (
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b-2 border-b-purple-500 bg-white dark:bg-slate-900">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                        Registros de origem integrados ({formData.integratedSources?.length})
                      </h4>
                    </div>
                    <div className="p-2.5 space-y-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Os dados originais continuam guardados. Anexos permanecem associados ao ID da OS de origem.
                    </p>
                    {formData.integratedSources?.map((source) => (
                      <details key={source.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                        <summary className="cursor-pointer text-xs font-semibold">
                          OS {source.osOrcamento || '-'} · RG {source.rg || '-'} · {source.cdd || '-'}
                        </summary>
                        <div className="mt-3 space-y-3">
                          {(source.anexos || []).length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {source.anexos?.map((attachment) => (
                                <button
                                  key={`${source.id}-${attachment.slot}-${attachment.fileName}`}
                                  type="button"
                                  onClick={() => onOpenAttachment(source.id, attachment)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                >
                                  <Eye className="h-3 w-3" />
                                  {attachment.fileName}
                                </button>
                              ))}
                            </div>
                          )}
                          <details>
                            <summary className="cursor-pointer text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              Ver todos os campos e histórico originais
                            </summary>
                            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-100 p-2 text-[10px] dark:bg-slate-800">
                              {JSON.stringify(source, null, 2)}
                            </pre>
                          </details>
                        </div>
                      </details>
                    ))}
                    </div>
                  </section>
                )}
                </div>
              </div>
            )}
          </div>

          {/* Sticky Footer — Mesmo padrão do Estoque */}
          <div className="shrink-0 px-3.5 py-3 sm:px-5 sm:py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && !willMoveToCompleted && formData.osOrcamento.trim() && isOrderAwaitingConference(formData) && (
                <button
                  type="button"
                  onClick={handleSaveAsConferido}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold shadow-sm transition"
                  title="Salvar e mover esta OS para a aba Conferidos (você decide depois se conclui)"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Conferido</span>
                </button>
              )}
              {canEdit && !willMoveToCompleted && formData.osOrcamento.trim() && !isOrderAwaitingConference(formData) && (
                <button
                  type="button"
                  onClick={handleSaveAndSendOfficeConference}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-cyan-600 hover:bg-cyan-700 text-white rounded-lg text-xs font-semibold transition"
                  title="Salvar e enviar esta OS para a fila de Conferência (marcada em ciano como Escritório/PC)"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar p/ Conferência</span>
                </button>
              )}
              {canEdit && canConclude && !willMoveToCompleted && formData.osOrcamento.trim() && (
                <button
                  type="button"
                  onClick={handleSaveAndConclude}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-medium transition"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Salvar e Concluir OS</span>
                </button>
              )}
              {isOrderAwaitingConference(formData) && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border ${
                    getOrderConferenceOrigin(formData) === 'ESCRITORIO'
                      ? 'bg-cyan-50 dark:bg-cyan-950/40 border-cyan-300 dark:border-cyan-700 text-cyan-800 dark:text-cyan-200'
                      : 'bg-purple-50 dark:bg-purple-950/40 border-purple-300 dark:border-purple-700 text-purple-800 dark:text-purple-200'
                  }`}
                >
                  {getOrderConferenceOrigin(formData) === 'ESCRITORIO'
                    ? 'Em Conferência (PC) · permanece ao salvar'
                    : 'Em Conferência (Técnico) · permanece ao salvar'}
                </span>
              )}
              {isOrderChecked(formData) && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border bg-violet-50 dark:bg-violet-950/40 border-violet-300 dark:border-violet-700 text-violet-800 dark:text-violet-200">
                  Conferido{formData.conferidoPor ? ` por ${formData.conferidoPor}` : ''}
                </span>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                {canEdit ? 'Cancelar' : 'Fechar'}
              </button>
              {canEdit && (
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg transition"
                  style={{ backgroundColor: 'var(--tec-button-bg)' }}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar Ficha Técnica</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
