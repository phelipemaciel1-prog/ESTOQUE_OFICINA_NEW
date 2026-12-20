import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Lock,
  RotateCcw,
  Thermometer,
  X,
} from 'lucide-react';
import {
  type AttachmentSlotKey,
  type OrderAttachmentMeta,
  QUICK_RETURN_REASONS,
  type ServiceOrder,
  getOrderConferenceOrigin,
  getOrderReadinessChecklist,
  hasReopenRequest,
  isOrderAwaitingConference,
  isOrderBlocked,
  isOrderChecked,
  isOrderCompleted,
} from '../types';
import { getAttachmentFile } from '../utils/attachmentsDb';
import {
  fetchWorkshopPartsCatalog,
  getServerAttachmentRawUrl,
  type WorkshopPartCatalogItem,
} from '../utils/networkSync';
import {
  downloadBlobFile,
  isDesktopNativeDragAvailable,
  isImageAttachment,
  markInternalAttachmentDragEnd,
  markInternalAttachmentDragStart,
  openOrderAttachmentsInWindowsExplorer,
  prepareAttachmentDragTransfer,
  tryStartDesktopNativeAttachmentDrag,
} from '../utils/attachmentShare';
import { OrderNotesBox } from './OrderNotesBox';
import { OrderWarehousePartsPanel } from './OrderWarehousePartsPanel';
import { CopyRgButton } from '../../components/ui/CopyRgButton';
import {
  OPERATIONAL_STAGES,
  type OperationalStage,
  isOrderAuthorizedForTechnician,
  isOrderCorrectedByTechnician,
  isOrderWaitingTrocaPecaApproval,
  resolveOrderOperationalStage,
} from '../types';

interface QuickConferenceDrawerProps {
  isOpen: boolean;
  mode?: 'conference' | 'selection';
  orders: ServiceOrder[];
  initialOrderId?: string | null;
  suppressEscape?: boolean;
  canEdit?: boolean;
  canConclude: boolean;
  canReturnToTech: boolean;
  canManageTechRequests?: boolean;
  technicianOptions?: string[];
  onClose: () => void;
  onConcludeOrder: (order: ServiceOrder) => void;
  onMarkConferido?: (order: ServiceOrder) => void;
  onReturnOrderToTech: (order: ServiceOrder, motivo: string) => Promise<boolean>;
  onBlockOrder?: (order: ServiceOrder) => void;
  onDismissReopenRequest?: (order: ServiceOrder) => Promise<void> | void;
  onOpenFullOrder: (order: ServiceOrder) => void;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onOrderUpdated: (updatedOrder: ServiceOrder, updatedAt?: number) => void;
  onInlineUpdate?: (orderId: string, patch: Partial<ServiceOrder>) => void;
  onAuthorizeOrder?: (order: ServiceOrder, authorized: boolean) => void;
  onApprovePartSwap?: (order: ServiceOrder) => void;
  onRefusePartSwap?: (order: ServiceOrder) => void;
  onRespondOpenRequest?: (order: ServiceOrder, approve: boolean) => void;
  onResolveReturnToAdm?: (order: ServiceOrder) => void;
}

const CONFERENCE_SLOTS: Array<{ key: AttachmentSlotKey; label: string }> = [
  { key: 'EQUIP', label: 'Equipamento' },
  { key: 'RG', label: 'Foto / Doc. RG' },
  { key: 'EQUIP_PRONTO', label: 'Equip. Pronto' },
  { key: 'CHECKLIST', label: 'Checklist' },
];

const ConferenceThumbCard: React.FC<{
  order: ServiceOrder;
  slotKey: AttachmentSlotKey;
  label: string;
  meta?: OrderAttachmentMeta;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
}> = ({ order, slotKey, label, meta, onOpenAttachment }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const isImg = meta ? isImageAttachment(meta.fileName, meta.mimeType) : false;
  const cacheKey = meta ? `${meta.uploadedAt || ''}|${meta.fileName || ''}` : '';
  const rawViewUrl = meta
    ? getServerAttachmentRawUrl(order.id, slotKey, false, order.rg || '', cacheKey)
    : '';
  const rawDownloadUrl = meta
    ? getServerAttachmentRawUrl(order.id, slotKey, true, order.rg || '', cacheKey)
    : '';
  const altIdsKey = (order.integratedSources || []).map((s) => s.id).filter(Boolean).join('|');

  useEffect(() => {
    if (!meta) {
      setBlobUrl(null);
      setImgError(false);
      return;
    }
    let alive = true;
    let created: string | null = null;
    setImgError(false);
    setBlobUrl(null);

    const altIds = altIdsKey ? altIdsKey.split('|') : [];
    void getAttachmentFile(order.id, slotKey, order.rg || '', altIds, {
      expectedUploadedAt: meta.uploadedAt,
      expectedFileName: meta.fileName,
    }).then((rec) => {
      if (!alive || !rec) return;
      created = URL.createObjectURL(rec.blob);
      setBlobUrl(created);
    });

    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [order.id, order.rg, slotKey, meta?.uploadedAt, meta?.fileName, altIdsKey]);

  if (!meta) {
    return (
      <div className="group relative rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 overflow-hidden text-left">
        <div className="aspect-4/3 w-full flex items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800">
          <div className="flex flex-col items-center gap-1 text-slate-400 dark:text-slate-500 p-2">
            <ImageIcon className="w-5 h-5" />
            <span className="text-[10px]">Sem foto</span>
          </div>
        </div>
        <div className="px-2 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
          {label}
        </div>
      </div>
    );
  }

  const displayUrl = blobUrl || rawViewUrl;
  const hasVisibleImg = Boolean(isImg && displayUrl && !imgError);
  const osLabel = order.osOrcamento || order.osReprocesso || order.rg || order.id;
  const altIds = altIdsKey ? altIdsKey.split('|') : [];

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={!hasVisibleImg}
      onDragStart={(e) => {
        if (hasVisibleImg) return;
        if (
          tryStartDesktopNativeAttachmentDrag(e, {
            orderId: order.id,
            slot: slotKey,
            rg: order.rg || '',
            osLabel,
            alternateOrderIds: altIds,
          })
        ) {
          return;
        }
        prepareAttachmentDragTransfer(e, {
          fileName: meta.fileName,
          mimeType: meta.mimeType,
          objectUrl: blobUrl,
          rawUrl: rawDownloadUrl,
        });
      }}
      onDragEnd={markInternalAttachmentDragEnd}
      onClick={() => onOpenAttachment(order.id, meta)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenAttachment(order.id, meta);
        }
      }}
      className={`group relative rounded-xl border border-slate-200 dark:border-slate-700 hover:border-blue-500 bg-slate-100 dark:bg-slate-800 overflow-hidden text-left transition-colors ${
        hasVisibleImg ? '' : 'cursor-grab active:cursor-grabbing select-none'
      }`}
      title="Clique para ampliar ou arraste direto para o Chrome, LogSmart, WhatsApp ou pasta"
    >
      <div className="aspect-4/3 w-full flex items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800">
        {hasVisibleImg ? (
          <img
            ref={imgRef}
            src={displayUrl}
            alt={meta.fileName}
            title={meta.fileName}
            draggable={true}
            onDragStart={(e) => {
              e.stopPropagation();
              if (
                tryStartDesktopNativeAttachmentDrag(e, {
                  orderId: order.id,
                  slot: slotKey,
                  rg: order.rg || '',
                  osLabel,
                  alternateOrderIds: altIds,
                })
              ) {
                return;
              }
              markInternalAttachmentDragStart();
            }}
            onDragEnd={markInternalAttachmentDragEnd}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200 cursor-grab active:cursor-grabbing"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300 p-2">
            <FileText className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            <span className="text-[10px] font-semibold truncate max-w-full">
              {isImg ? 'Abrir foto' : 'PDF / Doc'}
            </span>
          </div>
        )}
      </div>
      <div className="px-2 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
        {label}
      </div>
    </div>
  );
};

export const QuickConferenceDrawer: React.FC<QuickConferenceDrawerProps> = ({
  isOpen,
  mode = 'conference',
  orders,
  initialOrderId,
  suppressEscape = false,
  canEdit = false,
  canConclude,
  canReturnToTech,
  canManageTechRequests,
  technicianOptions = [],
  onClose,
  onConcludeOrder,
  onMarkConferido,
  onReturnOrderToTech,
  onBlockOrder,
  onDismissReopenRequest,
  onOpenFullOrder,
  onOpenAttachment,
  onOrderUpdated,
  onInlineUpdate,
  onAuthorizeOrder,
  onApprovePartSwap,
  onRefusePartSwap,
  onRespondOpenRequest,
  onResolveReturnToAdm,
}) => {
  const canManageWorkflow = canManageTechRequests ?? canEdit;
  const [currentIndex, setCurrentIndex] = useState(0);
  const [returningMode, setReturningMode] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sidebarFilter, setSidebarFilter] = useState('');
  const [warehouseCatalog, setWarehouseCatalog] = useState<WorkshopPartCatalogItem[]>([]);
  const [loadingWarehouseCatalog, setLoadingWarehouseCatalog] = useState(false);

  const refreshWarehouseCatalog = async () => {
    setLoadingWarehouseCatalog(true);
    try {
      const items = await fetchWorkshopPartsCatalog();
      setWarehouseCatalog(items);
    } finally {
      setLoadingWarehouseCatalog(false);
    }
  };

  const isSelectionMode = mode === 'selection';
  const isDesktopNativeDrag = isDesktopNativeDragAvailable();

  useEffect(() => {
    if (!isOpen) return;
    setReturningMode(false);
    setReturnReason('');
    setSidebarFilter('');
    void refreshWarehouseCatalog();
    if (initialOrderId) {
      const idx = orders.findIndex((o) => o.id === initialOrderId);
      if (idx >= 0) {
        setCurrentIndex(idx);
        return;
      }
    }
    setCurrentIndex(0);
  }, [isOpen, initialOrderId, mode]);

  useEffect(() => {
    if (currentIndex >= orders.length && orders.length > 0) {
      setCurrentIndex(orders.length - 1);
    }
  }, [orders.length, currentIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (suppressEscape && e.key === 'Escape') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && orders.length > 1) {
        e.preventDefault();
        setReturningMode(false);
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight' && orders.length > 1) {
        e.preventDefault();
        setReturningMode(false);
        setCurrentIndex((i) => Math.min(orders.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, orders.length, onClose, suppressEscape]);

  const currentOrder = orders[currentIndex] || null;
  const currentCompleted = currentOrder ? isOrderCompleted(currentOrder) : false;
  const currentChecked = currentOrder ? isOrderChecked(currentOrder) : false;
  const currentAwaitingConf = currentOrder ? isOrderAwaitingConference(currentOrder) : false;
  const currentConfOrigin = currentOrder ? getOrderConferenceOrigin(currentOrder) : 'TECNICO';
  const readiness = useMemo(
    () => (currentOrder ? getOrderReadinessChecklist(currentOrder) : null),
    [currentOrder]
  );

  const visibleSlots = useMemo(() => {
    const base = [...CONFERENCE_SLOTS];
    if (!currentOrder) return base;
    const known = new Set<string>(base.map((s) => s.key));
    for (const att of currentOrder.anexos || []) {
      if (att.slot && !known.has(att.slot)) {
        known.add(att.slot);
        base.push({ key: att.slot, label: att.slot.replace(/_/g, ' ') });
      }
    }
    return base;
  }, [currentOrder]);

  if (!isOpen) return null;

  const handleConfirmReturn = async () => {
    if (!currentOrder || !returnReason.trim() || busy) return;
    setBusy(true);
    try {
      const ok = await onReturnOrderToTech(currentOrder, returnReason.trim());
      if (ok) {
        setReturningMode(false);
        setReturnReason('');
      }
    } finally {
      setBusy(false);
    }
  };

  const filteredSidebarItems = orders
    .map((order, index) => ({ order, index }))
    .filter(({ order }) => {
      const q = sidebarFilter.trim().toLocaleLowerCase('pt-BR');
      if (!q) return true;
      const haystack = [
        order.rg,
        order.osOrcamento,
        order.osReprocesso,
        order.marca,
        order.modelo,
        order.parecerTecnico,
        order.situacaoAtual,
        order.tecnicoResponsavel,
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('pt-BR');
      return haystack.includes(q);
    });

  return (
    <div
      className="no-print fixed inset-0 z-[85] bg-slate-950/70 backdrop-blur-xs p-0 sm:p-3 flex items-center justify-center"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Cabeçalho */}
        <header className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/90 dark:bg-slate-900 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              {isSelectionMode ? (
                <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              ) : (
                <FileCheck2 className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0" />
              )}
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                {isSelectionMode ? 'Modo Kanban — Selecionadas' : 'Modo Kanban — Conferência Rápida'}
              </h2>
              <span className="font-mono tabular-nums text-xs font-semibold text-purple-700 dark:text-purple-300">
                {orders.length > 0
                  ? `${currentIndex + 1} / ${orders.length}`
                  : isSelectionMode
                  ? '0 selecionadas'
                  : '0 pendentes'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isSelectionMode
                ? 'Clique em qualquer cartão à esquerda (ou use as setas ← →), revise os dados e arraste as fotos direto para o LogSmart ou WhatsApp.'
                : 'Revise fotos, checklist e temperatura antes de concluir ou devolver ao técnico.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {orders.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => {
                    setReturningMode(false);
                    setCurrentIndex((i) => Math.max(0, i - 1));
                  }}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  title="OS anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={currentIndex >= orders.length - 1}
                  onClick={() => {
                    setReturningMode(false);
                    setCurrentIndex((i) => Math.min(orders.length - 1, i + 1));
                  }}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  title="Próxima OS"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300"
              aria-label="Fechar Modo Kanban"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Corpo */}
        {!currentOrder || !readiness ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Fila de conferência zerada!
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
              Todas as OS finalizadas pelos técnicos já foram conferidas. Assim que um técnico clicar em &ldquo;Terminei&rdquo;, ela aparecerá aqui.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Coluna esquerda de cartões Kanban */}
            <div className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col shrink-0 max-h-52 lg:max-h-none">
              <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Cartões ({orders.length})
                </span>
                {orders.length > 3 && (
                  <input
                    type="text"
                    value={sidebarFilter}
                    onChange={(e) => setSidebarFilter(e.target.value)}
                    placeholder="Filtrar RG / OS..."
                    className="w-40 px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                )}
              </div>
              <div className="flex-1 overflow-y-auto p-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 content-start">
                {filteredSidebarItems.map(({ order, index }) => {
                  const active = index === currentIndex;
                  const cardReady = getOrderReadinessChecklist(order);
                  const cardCompleted = isOrderCompleted(order);
                  const cardChecked = isOrderChecked(order);
                  const cardAwaiting = isOrderAwaitingConference(order);
                  const photosCount = (order.anexos || []).length;
                  return (
                    <button
                      key={order.id}
                      type="button"
                      onClick={() => {
                        setReturningMode(false);
                        setCurrentIndex(index);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all ${
                        active
                          ? 'bg-white dark:bg-slate-900 border-indigo-600 ring-2 ring-indigo-500/30 shadow-sm'
                          : 'bg-white/80 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                          {index + 1}. RG {order.rg || 'Sem RG'}
                        </span>
                        <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                          {photosCount} {photosCount === 1 ? 'foto' : 'fotos'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                        {order.osOrcamento ? `OS ${order.osOrcamento}` : 'Sem OS'}
                        {order.osReprocesso ? ` · Rep ${order.osReprocesso}` : ''}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {[order.marca, order.modelo].filter(Boolean).join(' · ') || 'Sem equipamento'}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-1.5">
                        <span className="text-[10px] font-semibold truncate text-slate-600 dark:text-slate-300">
                          {order.parecerTecnico || order.situacaoAtual || 'Sem parecer'}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            cardCompleted
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : cardChecked
                              ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                              : cardAwaiting
                              ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {cardCompleted
                            ? 'Concluída'
                            : cardChecked
                            ? 'Conferido'
                            : cardAwaiting
                            ? 'Ag. Conf.'
                            : `${cardReady.score}/${cardReady.total}`}
                        </span>
                      </div>
                    </button>
                  );
                })}
                {filteredSidebarItems.length === 0 && (
                  <div className="p-4 text-center text-xs text-slate-400">
                    Nenhum cartão encontrado.
                  </div>
                )}
              </div>
            </div>

            {/* Painel principal da OS selecionada */}
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Resumo do Equipamento */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                      RG {currentOrder.rg || 'Sem RG'}
                    </span>
                    <CopyRgButton rg={currentOrder.rg} compact />
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      · {currentOrder.osOrcamento ? `OS ${currentOrder.osOrcamento}` : 'Sem nº OS'}
                      {currentOrder.osReprocesso ? ` / Rep ${currentOrder.osReprocesso}` : ''}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {[currentOrder.marca, currentOrder.modelo, currentOrder.cdd].filter(Boolean).join(' · ') || 'Sem detalhes do equipamento'}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {isOrderCorrectedByTechnician(currentOrder) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-[11px] font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        Corrigida pelo técnico
                      </span>
                    )}
                    {currentAwaitingConf ? (
                      currentConfOrigin === 'ESCRITORIO' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-100 dark:bg-cyan-950/60 border border-cyan-300 dark:border-cyan-700 text-cyan-900 dark:text-cyan-200 text-[11px] font-bold">
                          Conferência · Escritório (PC)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950/60 border border-purple-300 dark:border-purple-700 text-purple-900 dark:text-purple-200 text-[11px] font-bold">
                          Conferência · Técnico
                        </span>
                      )
                    ) : currentChecked ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-100 dark:bg-violet-950/60 border border-violet-300 dark:border-violet-700 text-violet-900 dark:text-violet-200 text-[11px] font-bold">
                        Conferido
                      </span>
                    ) : null}
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {currentChecked ? (
                        <>
                          Conferido por{' '}
                          <strong className="text-slate-700 dark:text-slate-200">
                            {currentOrder.conferidoPor || 'Escritório'}
                          </strong>
                          {currentOrder.conferidoEm ? ` em ${currentOrder.conferidoEm}` : ''}
                        </>
                      ) : currentConfOrigin === 'ESCRITORIO' && currentAwaitingConf ? (
                        <>
                          Enviado p/ conferência por{' '}
                          <strong className="text-slate-700 dark:text-slate-200">
                            {currentOrder.aguardandoConferenciaPor || 'Escritório'}
                          </strong>
                          {currentOrder.aguardandoConferenciaEm ? ` em ${currentOrder.aguardandoConferenciaEm}` : ''}
                        </>
                      ) : (
                        <>
                          Finalizado por{' '}
                          <strong className="text-slate-700 dark:text-slate-200">
                            {currentOrder.aguardandoConferenciaPor || currentOrder.tecnicoResponsavel || 'Técnico'}
                          </strong>
                          {currentOrder.aguardandoConferenciaEm ? ` em ${currentOrder.aguardandoConferenciaEm}` : ''}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenFullOrder(currentOrder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir ficha completa</span>
                </button>
              </div>

              {hasReopenRequest(currentOrder) && (
                <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold">
                        Solicitação de reabertura pelo técnico
                        {currentOrder.solicitacaoReaberturaPor ? ` · ${currentOrder.solicitacaoReaberturaPor}` : ''}
                        {currentOrder.solicitacaoReaberturaEm ? ` (${currentOrder.solicitacaoReaberturaEm})` : ''}
                      </div>
                      {currentOrder.solicitacaoReaberturaMotivo && (
                        <p className="text-[11px] text-amber-900 dark:text-amber-200 break-words">
                          <strong>Motivo:</strong> {currentOrder.solicitacaoReaberturaMotivo}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canReturnToTech && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setReturnReason(
                            (currentOrder.solicitacaoReaberturaMotivo || '').trim() ||
                              'Reabertura aprovada pelo escritório'
                          );
                          setReturningMode(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Devolver p/ Ajuste</span>
                      </button>
                    )}
                    {onDismissReopenRequest && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onDismissReopenRequest(currentOrder)}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50"
                      >
                        Dispensar
                      </button>
                    )}
                  </div>
                </div>
              )}

              {currentOrder.devolvidoAoAdm && (
                <div className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-950 dark:text-rose-100 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-extrabold">
                      Devolvida ao ADM pelo técnico
                      {currentOrder.devolvidoAoAdmPor ? ` · ${currentOrder.devolvidoAoAdmPor}` : ''}
                      {currentOrder.devolvidoAoAdmEm ? ` (${currentOrder.devolvidoAoAdmEm})` : ''}
                    </div>
                    {currentOrder.devolvidoAoAdmMotivo && (
                      <p className="text-[11px] text-rose-900 dark:text-rose-200 break-words">
                        <strong>Dúvida / Motivo:</strong> {currentOrder.devolvidoAoAdmMotivo}
                      </p>
                    )}
                  </div>
                  {canManageWorkflow && onResolveReturnToAdm && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onResolveReturnToAdm(currentOrder)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shrink-0 disabled:opacity-50"
                    >
                      Responder e Liberar
                    </button>
                  )}
                </div>
              )}

              {currentOrder.solicitacaoAbertura && (
                <div className="p-3.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-xs text-indigo-950 dark:text-indigo-100 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-extrabold">
                      Técnico pediu liberação da OS
                      {currentOrder.solicitacaoAberturaPor ? ` · ${currentOrder.solicitacaoAberturaPor}` : ''}
                      {currentOrder.solicitacaoAberturaEm ? ` (${currentOrder.solicitacaoAberturaEm})` : ''}
                    </div>
                    {currentOrder.solicitacaoAberturaMotivo && (
                      <p className="text-[11px] text-indigo-900 dark:text-indigo-200 break-words">
                        <strong>Motivo:</strong> {currentOrder.solicitacaoAberturaMotivo}
                      </p>
                    )}
                  </div>
                  {canManageWorkflow && onRespondOpenRequest && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRespondOpenRequest(currentOrder, true)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
                      >
                        Liberar OS
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRespondOpenRequest(currentOrder, false)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-bold disabled:opacity-50"
                      >
                        Recusar Pedido
                      </button>
                    </div>
                  )}
                </div>
              )}

              {isOrderWaitingTrocaPecaApproval(currentOrder) && (
                <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-extrabold">
                      Troca de Peça — Aguardando aprovação ADM
                      {currentOrder.trocaPecaAprovacaoSolicitadaPor
                        ? ` · ${currentOrder.trocaPecaAprovacaoSolicitadaPor}`
                        : ''}
                    </div>
                    <p className="text-[11px] text-amber-900 dark:text-amber-200">
                      A OS está travada para o técnico até aprovação administrativa da troca de peça.
                    </p>
                  </div>
                  {canManageWorkflow && (onApprovePartSwap || onRefusePartSwap) && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onApprovePartSwap && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onApprovePartSwap(currentOrder)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 disabled:opacity-50"
                        >
                          Aprovar Troca de Peça
                        </button>
                      )}
                      {onRefusePartSwap && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRefusePartSwap(currentOrder)}
                          className="px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 text-[11px] font-bold shrink-0 disabled:opacity-50"
                        >
                          Recusar Troca
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {isOrderBlocked(currentOrder) && (
                <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-950 dark:text-rose-100 flex items-start gap-2">
                  <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-extrabold">
                      OS BLOQUEADA NA OFICINA
                      {currentOrder.bloqueadoPor ? ` · ${currentOrder.bloqueadoPor}` : ''}
                      {currentOrder.bloqueadoEm ? ` (${currentOrder.bloqueadoEm})` : ''}
                    </div>
                    <p className="text-[11px] text-rose-900 dark:text-rose-200 break-words">
                      <strong>Motivo:</strong> {currentOrder.bloqueadoMotivo || 'Não informado'}
                    </p>
                  </div>
                </div>
              )}

              {/* Semáforo de Prontidão */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Parecer</div>
                  <div
                    className={`mt-1 font-semibold flex items-center gap-1 truncate ${
                      readiness.parecer
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {readiness.parecer ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{currentOrder.parecerTecnico || 'Pendente'}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Checklist</div>
                  <div
                    className={`mt-1 font-semibold flex items-center gap-1 ${
                      readiness.checklist
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {readiness.checklist ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{readiness.checklist ? 'Feito' : 'Pendente'}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Temperatura</div>
                  <div
                    className={`mt-1 font-semibold font-mono tabular-nums flex items-center gap-1 ${
                      readiness.temperatura
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <Thermometer className="w-3.5 h-3.5 shrink-0" />
                    <span>{currentOrder.temperaturaFinal || 'Não inf.'}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Fotos / Anexos</div>
                  <div
                    className={`mt-1 font-semibold tabular-nums flex items-center gap-1 ${
                      readiness.fotoEquipPronto
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {readiness.fotosCount} anexo{readiness.fotosCount === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Edição Rápida Direto no Painel */}
              {canEdit && onInlineUpdate && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 dark:text-slate-100">
                      Edição Rápida (salva automaticamente)
                    </span>
                    {onAuthorizeOrder && (
                      <button
                        type="button"
                        onClick={() =>
                          onAuthorizeOrder(currentOrder, !isOrderAuthorizedForTechnician(currentOrder))
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                          isOrderAuthorizedForTechnician(currentOrder)
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {isOrderAuthorizedForTechnician(currentOrder)
                          ? 'Liberada p/ Técnico'
                          : 'Liberar p/ Técnico'}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">OS Orçamento</label>
                      <input
                        type="text"
                        defaultValue={currentOrder.osOrcamento || ''}
                        key={`os-orc-${currentOrder.id}-${currentOrder.osOrcamento || ''}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v !== (currentOrder.osOrcamento || '').trim()) {
                            onInlineUpdate(currentOrder.id, { osOrcamento: v });
                          }
                        }}
                        placeholder="Nº OS Orç."
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">OS Reprocesso</label>
                      <input
                        type="text"
                        defaultValue={currentOrder.osReprocesso || ''}
                        key={`os-rep-${currentOrder.id}-${currentOrder.osReprocesso || ''}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v !== (currentOrder.osReprocesso || '').trim()) {
                            onInlineUpdate(currentOrder.id, { osReprocesso: v });
                          }
                        }}
                        placeholder="Nº OS Reproc."
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Etapa Operacional</label>
                      <select
                        value={resolveOrderOperationalStage(currentOrder)}
                        onChange={(e) =>
                          onInlineUpdate(currentOrder.id, {
                            etapaOperacional: e.target.value as OperationalStage,
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                      >
                        {OPERATIONAL_STAGES.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Técnico</label>
                      <select
                        value={currentOrder.tecnicoResponsavel || ''}
                        onChange={(e) =>
                          onInlineUpdate(currentOrder.id, {
                            tecnicoResponsavel: e.target.value,
                            ...(e.target.value && currentOrder.autorizadoTecnico === undefined
                              ? { autorizadoTecnico: true }
                              : {}),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                      >
                        <option value="">Sem técnico</option>
                        {technicianOptions.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Grade de Fotos lado a lado */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {isDesktopNativeDrag
                      ? 'Fotos e documentos (arraste direto para o Chrome / LogSmart ou clique para ampliar)'
                      : 'Fotos e documentos anexados (clique para ampliar ou arraste)'}
                  </div>
                  {(currentOrder.anexos || []).length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isDesktopNativeDrag && (currentOrder.anexos || []).length > 1 && (
                        <div
                          draggable={true}
                          onDragStart={(e) => {
                            const altIds = (currentOrder.integratedSources || [])
                              .map((s) => s.id)
                              .filter(Boolean);
                            tryStartDesktopNativeAttachmentDrag(e, {
                              orderId: currentOrder.id,
                              slot: '',
                              rg: currentOrder.rg || '',
                              osLabel:
                                currentOrder.osOrcamento ||
                                currentOrder.osReprocesso ||
                                currentOrder.rg ||
                                currentOrder.id,
                              alternateOrderIds: altIds,
                            });
                          }}
                          onDragEnd={markInternalAttachmentDragEnd}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-bold cursor-grab active:cursor-grabbing select-none transition"
                          title="Segure e arraste para enviar TODAS as fotos desta OS de uma vez no LogSmart ou WhatsApp"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                          <span>Arrastar todas ({(currentOrder.anexos || []).length})</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          const altIds = (currentOrder.integratedSources || [])
                            .map((s) => s.id)
                            .filter(Boolean);
                          const res = await openOrderAttachmentsInWindowsExplorer({
                            orderId: currentOrder.id,
                            rg: currentOrder.rg || '',
                            osLabel:
                              currentOrder.osOrcamento ||
                              currentOrder.osReprocesso ||
                              currentOrder.rg ||
                              currentOrder.id,
                            alternateOrderIds: altIds,
                          });
                          if (!res.ok && !res.supported) {
                            for (const att of currentOrder.anexos || []) {
                              const rec = await getAttachmentFile(
                                currentOrder.id,
                                att.slot,
                                currentOrder.rg || '',
                                altIds,
                                {
                                  expectedUploadedAt: att.uploadedAt,
                                  expectedFileName: att.fileName,
                                }
                              );
                              if (rec) downloadBlobFile(rec.blob, rec.fileName || att.fileName);
                            }
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition"
                        title="Abrir pasta no Windows com as fotos desta OS para arrastar no LogSmart ou WhatsApp"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Abrir no Windows</span>
                      </button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {visibleSlots.map((slot) => {
                    const meta = (currentOrder.anexos || []).find((a) => a.slot === slot.key);
                    return (
                      <ConferenceThumbCard
                        key={`${currentOrder.id}-${slot.key}`}
                        order={currentOrder}
                        slotKey={slot.key}
                        label={slot.label}
                        meta={meta}
                        onOpenAttachment={onOpenAttachment}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Peças e Observações do Técnico */}
              <div className="space-y-2 text-xs">
                {(currentOrder.resumoPecas || (currentOrder.pecasSelecionadas || []).length > 0) && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Peças registradas
                    </div>
                    <div className="mt-1 text-slate-800 dark:text-slate-100">
                      {currentOrder.resumoPecas || currentOrder.pecasSelecionadas.join(', ')}
                    </div>
                  </div>
                )}

                {(currentOrder.aguardandoConferenciaObs || currentOrder.observacoes) && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Observação do técnico
                    </div>
                    {currentOrder.aguardandoConferenciaObs && (
                      <p className="text-slate-900 dark:text-white font-medium">
                        {currentOrder.aguardandoConferenciaObs}
                      </p>
                    )}
                    {currentOrder.observacoes && (
                      <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                        {currentOrder.observacoes}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Peças do Estoque Físico vinculadas à OS (Código · Nome · Qtd · AMB/OAMB) */}
              <OrderWarehousePartsPanel
                orderId={currentOrder.id}
                isPersistedOrder={true}
                canEdit={canEdit}
                isAdminMode={true}
                appliedParts={currentOrder.pecasEstoqueAplicadas || []}
                techSelectedParts={currentOrder.pecasSelecionadas || []}
                techPartsQuantities={currentOrder.pecasQuantidades || {}}
                techPartsNotes={currentOrder.pecasObservacao || ''}
                techChecklist={currentOrder.checklistTecnico || []}
                catalogParts={warehouseCatalog}
                loadingCatalog={loadingWarehouseCatalog}
                onRefreshCatalog={refreshWarehouseCatalog}
                onChangeAppliedParts={(nextApplied) =>
                  onInlineUpdate?.(currentOrder.id, { pecasEstoqueAplicadas: nextApplied })
                }
                onServerOrderSynced={(updatedOrder, updatedAt) => {
                  onOrderUpdated(updatedOrder, updatedAt);
                }}
              />

              {/* Recados da OS */}
              <OrderNotesBox
                order={currentOrder}
                viewerSide="OFFICE"
                compact
                onOrderUpdated={onOrderUpdated}
              />

              {/* Caixa inline de Devolução ao Técnico */}
              {returningMode && (
                <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-rose-800 dark:text-rose-200">
                    Motivo para devolver ao técnico
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_RETURN_REASONS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setReturnReason(preset)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                          returnReason === preset
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white dark:bg-slate-900 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/60'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Descreva o que o técnico precisa corrigir..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setReturningMode(false);
                        setReturnReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={busy || !returnReason.trim()}
                      onClick={() => void handleConfirmReturn()}
                      className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
                    >
                      {busy ? 'Devolvendo...' : 'Confirmar devolução'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Rodapé fixo com ações contextuais e navegação rápida */}
            <footer className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {(!currentCompleted || hasReopenRequest(currentOrder)) && canReturnToTech && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!returnReason.trim() && hasReopenRequest(currentOrder)) {
                        setReturnReason(
                          (currentOrder.solicitacaoReaberturaMotivo || '').trim() ||
                            'Reabertura aprovada pelo escritório'
                        );
                      }
                      setReturningMode((v) => !v);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-200 text-xs font-bold transition-colors disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Devolver p/ Ajuste (Técnico)</span>
                  </button>
                )}
                {!currentCompleted && !isOrderBlocked(currentOrder) && onBlockOrder && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onBlockOrder(currentOrder)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:border-rose-300 text-slate-700 dark:text-slate-200 hover:text-rose-700 dark:hover:text-rose-300 text-xs font-bold transition-colors disabled:opacity-50"
                    title="Segregar / Bloquear OS (move para a aba Segregados)"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Segregar</span>
                  </button>
                )}
                {!currentCompleted && !currentChecked && onMarkConferido && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onMarkConferido(currentOrder);
                      setReturningMode(false);
                      setReturnReason('');
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
                    title="Marcar como Conferido e mover para a aba Conferidos (você decide depois se conclui)"
                  >
                    <FileCheck2 className="w-4 h-4" />
                    <span>Marcar Conferido</span>
                  </button>
                )}
                {!currentCompleted && canConclude && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onConcludeOrder(currentOrder);
                      setReturningMode(false);
                      setReturnReason('');
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Concluir OS</span>
                  </button>
                )}
                {currentChecked && !currentCompleted && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 text-xs font-bold">
                    <FileCheck2 className="w-4 h-4" />
                    <span>Na aba Conferidos</span>
                  </span>
                )}
                {currentCompleted && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>OS Concluída</span>
                  </span>
                )}
              </div>

              {orders.length > 1 && (
                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => {
                      setReturningMode(false);
                      setCurrentIndex((i) => Math.max(0, i - 1));
                    }}
                    className="inline-flex items-center gap-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Anterior</span>
                  </button>
                  <button
                    type="button"
                    disabled={currentIndex >= orders.length - 1}
                    onClick={() => {
                      setReturningMode(false);
                      setCurrentIndex((i) => Math.min(orders.length - 1, i + 1));
                    }}
                    className="inline-flex items-center gap-1 min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-40"
                  >
                    <span>Próxima</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </footer>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
