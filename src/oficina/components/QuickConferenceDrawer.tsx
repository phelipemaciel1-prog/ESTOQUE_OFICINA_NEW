import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  RotateCcw,
  Thermometer,
  X,
} from 'lucide-react';
import {
  type AttachmentSlotKey,
  type OrderAttachmentMeta,
  QUICK_RETURN_REASONS,
  type ServiceOrder,
  getOrderReadinessChecklist,
} from '../types';
import { getAttachmentFile } from '../utils/attachmentsDb';
import { getServerAttachmentRawUrl } from '../utils/networkSync';
import {
  isImageAttachment,
  markInternalAttachmentDragEnd,
  prepareAttachmentDragTransfer,
} from '../utils/attachmentShare';
import { OrderNotesBox } from './OrderNotesBox';

interface QuickConferenceDrawerProps {
  isOpen: boolean;
  orders: ServiceOrder[];
  initialOrderId?: string | null;
  canConclude: boolean;
  canReturnToTech: boolean;
  onClose: () => void;
  onConcludeOrder: (order: ServiceOrder) => void;
  onReturnOrderToTech: (order: ServiceOrder, motivo: string) => Promise<boolean>;
  onOpenFullOrder: (order: ServiceOrder) => void;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onOrderUpdated: (updatedOrder: ServiceOrder, updatedAt?: number) => void;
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

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => {
        prepareAttachmentDragTransfer(e, {
          fileName: meta.fileName,
          mimeType: meta.mimeType,
          objectUrl: blobUrl,
          rawUrl: rawDownloadUrl,
          dragPreviewEl: imgRef.current,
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
      className="group relative rounded-xl border border-slate-200 dark:border-slate-700 hover:border-blue-500 bg-slate-100 dark:bg-slate-800 overflow-hidden text-left transition-colors cursor-grab active:cursor-grabbing select-none"
      title="Clique para ampliar ou arraste direto para o WhatsApp Desktop / pasta"
    >
      <div className="aspect-4/3 w-full flex items-center justify-center overflow-hidden bg-slate-100 dark:bg-slate-800">
        {isImg && displayUrl && !imgError ? (
          <img
            ref={imgRef}
            src={displayUrl}
            alt={`${label} - RG ${order.rg}`}
            draggable={false}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200 pointer-events-none"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300 p-2 pointer-events-none">
            <FileText className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            <span className="text-[10px] font-semibold truncate max-w-full">
              {isImg ? 'Abrir foto' : 'PDF / Doc'}
            </span>
          </div>
        )}
      </div>
      <div className="px-2 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate pointer-events-none">
        {label}
      </div>
    </div>
  );
};

export const QuickConferenceDrawer: React.FC<QuickConferenceDrawerProps> = ({
  isOpen,
  orders,
  initialOrderId,
  canConclude,
  canReturnToTech,
  onClose,
  onConcludeOrder,
  onReturnOrderToTech,
  onOpenFullOrder,
  onOpenAttachment,
  onOrderUpdated,
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [returningMode, setReturningMode] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setReturningMode(false);
    setReturnReason('');
    if (initialOrderId) {
      const idx = orders.findIndex((o) => o.id === initialOrderId);
      if (idx >= 0) {
        setCurrentIndex(idx);
        return;
      }
    }
    setCurrentIndex(0);
  }, [isOpen, initialOrderId]);

  useEffect(() => {
    if (currentIndex >= orders.length && orders.length > 0) {
      setCurrentIndex(orders.length - 1);
    }
  }, [orders.length, currentIndex]);

  const currentOrder = orders[currentIndex] || null;
  const readiness = useMemo(
    () => (currentOrder ? getOrderReadinessChecklist(currentOrder) : null),
    [currentOrder]
  );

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

  return (
    <div
      className="no-print fixed inset-0 z-[85] bg-slate-950/55 backdrop-blur-xs flex justify-end"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
      >
        {/* Cabeçalho da Mesa de Conferência */}
        <header className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-900">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                Conferência Rápida
              </h2>
              <span className="font-mono tabular-nums text-xs font-semibold text-purple-700 dark:text-purple-300">
                {orders.length > 0 ? `${currentIndex + 1} / ${orders.length}` : '0 pendentes'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Revise fotos, checklist e temperatura antes de concluir ou devolver ao técnico.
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
              aria-label="Fechar conferência rápida"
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
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Resumo do Equipamento */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-lg font-bold text-slate-900 dark:text-white">
                      RG {currentOrder.rg || 'Sem RG'}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      · {currentOrder.osOrcamento ? `OS ${currentOrder.osOrcamento}` : 'Sem nº OS'}
                      {currentOrder.osReprocesso ? ` / Rep ${currentOrder.osReprocesso}` : ''}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {[currentOrder.marca, currentOrder.modelo, currentOrder.cdd].filter(Boolean).join(' · ') || 'Sem detalhes do equipamento'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Finalizado por{' '}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {currentOrder.aguardandoConferenciaPor || currentOrder.tecnicoResponsavel || 'Técnico'}
                    </strong>
                    {currentOrder.aguardandoConferenciaEm ? ` em ${currentOrder.aguardandoConferenciaEm}` : ''}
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

              {/* Grade de Fotos lado a lado */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  Fotos e documentos anexados (clique para ampliar ou arraste)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {CONFERENCE_SLOTS.map((slot) => {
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

            {/* Rodapé fixo com 2 ações principais */}
            <footer className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2.5">
              {canReturnToTech && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setReturningMode((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-200 text-xs font-bold transition-colors disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Devolver ao Técnico</span>
                </button>
              )}
              {canConclude && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    onConcludeOrder(currentOrder);
                    setReturningMode(false);
                    setReturnReason('');
                  }}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 min-h-[42px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Aprovar e Concluir OS</span>
                </button>
              )}
            </footer>
          </>
        )}
      </aside>
    </div>
  );
};
