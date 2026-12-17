import React, { useEffect, useState } from 'react';
import { AttachmentSlotKey } from '../types';
import { getAttachmentFile, inferMimeTypeFromFileName, isHeicAttachment } from '../utils/attachmentsDb';
import { getServerAttachmentRawUrl } from '../utils/networkSync';
import {
  canNativeShareFile,
  copyImageBlobToClipboard,
  isDesktopNativeDragAvailable,
  isImageAttachment,
  markInternalAttachmentDragEnd,
  markInternalAttachmentDragStart,
  openOrderAttachmentsInWindowsExplorer,
  prepareAttachmentDragTransfer,
  shareBlobWithSystem,
  tryStartDesktopNativeAttachmentDrag,
} from '../utils/attachmentShare';
import {
  X,
  Download,
  ZoomIn,
  ZoomOut,
  RotateCw,
  FileText,
  AlertCircle,
  Copy,
  Check,
  Share2,
  Move,
  GripVertical,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

export interface AttachmentGalleryItem {
  slot: AttachmentSlotKey;
  fileName: string;
  mimeType: string;
  uploadedAt?: string;
  label?: string;
}

interface AttachmentViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: string;
  rg?: string;
  alternateOrderIds?: string[];
  slot: AttachmentSlotKey | null;
  fileName: string;
  mimeType: string;
  uploadedAt?: string;
  gallery?: AttachmentGalleryItem[];
  onSelectGalleryItem?: (item: AttachmentGalleryItem) => void;
}

export const AttachmentViewerModal: React.FC<AttachmentViewerModalProps> = ({
  isOpen,
  onClose,
  orderId,
  rg,
  alternateOrderIds,
  slot,
  fileName,
  mimeType,
  uploadedAt,
  gallery = [],
  onSelectGalleryItem,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [loadedBlob, setLoadedBlob] = useState<Blob | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>(mimeType);
  const [resolvedName, setResolvedName] = useState<string>(fileName);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [imgLoadFailed, setImgLoadFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [copiedImg, setCopiedImg] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const altIdsKey = (alternateOrderIds || []).join('|');

  useEffect(() => {
    let activeUrl = '';
    let cancelled = false;

    if (!isOpen || !orderId || !slot) {
      setObjectUrl('');
      setLoadedBlob(null);
      setImgLoadFailed(false);
      return;
    }

    setLoading(true);
    setError('');
    setImgLoadFailed(false);
    setZoom(1);
    setRotation(0);
    setCopiedImg(false);
    setShareNote('');

    getAttachmentFile(orderId, slot, rg || '', alternateOrderIds || [], {
      expectedUploadedAt: uploadedAt,
      expectedFileName: fileName,
    })
      .then((record) => {
        if (cancelled) return;
        if (!record) {
          setError(
            'Arquivo não encontrado no servidor nem no cache deste aparelho. Se a foto foi anexada sem conexão em outro dispositivo, abra o sistema nele para reenviar automaticamente.'
          );
          setLoading(false);
          return;
        }
        const finalName = record.fileName || fileName || 'anexo';
        const safeMime = inferMimeTypeFromFileName(
          finalName,
          record.mimeType || mimeType || record.blob.type || 'application/octet-stream'
        );

        activeUrl = URL.createObjectURL(record.blob);
        setObjectUrl(activeUrl);
        setLoadedBlob(record.blob);
        setResolvedMime(safeMime);
        setResolvedName(finalName);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Erro ao carregar o anexo.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [isOpen, orderId, rg, altIdsKey, slot, fileName, mimeType, uploadedAt]);

  const activeIndex = gallery.length > 0 && slot
    ? gallery.findIndex((item) => item.slot === slot)
    : -1;
  const hasGalleryNav = gallery.length > 1 && activeIndex >= 0 && Boolean(onSelectGalleryItem);

  const handlePrev = () => {
    if (!hasGalleryNav || !onSelectGalleryItem) return;
    const prevIdx = (activeIndex - 1 + gallery.length) % gallery.length;
    onSelectGalleryItem(gallery[prevIdx]);
  };

  const handleNext = () => {
    if (!hasGalleryNav || !onSelectGalleryItem) return;
    const nextIdx = (activeIndex + 1) % gallery.length;
    onSelectGalleryItem(gallery[nextIdx]);
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowLeft' && hasGalleryNav && onSelectGalleryItem) {
        e.preventDefault();
        const prevIdx = (activeIndex - 1 + gallery.length) % gallery.length;
        onSelectGalleryItem(gallery[prevIdx]);
      } else if (e.key === 'ArrowRight' && hasGalleryNav && onSelectGalleryItem) {
        e.preventDefault();
        const nextIdx = (activeIndex + 1) % gallery.length;
        onSelectGalleryItem(gallery[nextIdx]);
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isOpen, onClose, hasGalleryNav, activeIndex, gallery, onSelectGalleryItem]);

  if (!isOpen || !slot) return null;

  const isPdf =
    resolvedMime.toLowerCase().includes('pdf') || resolvedName.toLowerCase().endsWith('.pdf');
  const isImage = isImageAttachment(resolvedName, resolvedMime);
  const canShare = canNativeShareFile(resolvedName, resolvedMime);
  const rawFallbackUrl = getServerAttachmentRawUrl(
    orderId,
    slot,
    true,
    rg || '',
    uploadedAt || resolvedName
  );

  const handleDownload = () => {
    if (!objectUrl) return;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = resolvedName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenInWindows = async () => {
    if (!slot) return;
    setShareNote('');
    const res = await openOrderAttachmentsInWindowsExplorer({
      orderId,
      slot,
      rg: rg || '',
      osLabel: resolvedName.replace(/\.[^.]+$/, ''),
      alternateOrderIds: alternateOrderIds || [],
    });
    if (res.ok) {
      setShareNote('Pasta aberta no Windows com o arquivo selecionado — arraste direto para o LogSmart ou WhatsApp!');
      window.setTimeout(() => setShareNote(''), 4500);
    } else if (!res.supported) {
      handleDownload();
      setShareNote('Arquivo baixado — arraste direto da barra de Downloads do Chrome para o LogSmart ou WhatsApp!');
      window.setTimeout(() => setShareNote(''), 4500);
    } else {
      setShareNote(res.message || 'Não foi possível abrir a pasta local.');
    }
  };

  const handleCopyImage = async () => {
    if (!loadedBlob) return;
    setShareNote('');
    const result = await copyImageBlobToClipboard(loadedBlob, resolvedMime);
    if (result === 'copied') {
      setCopiedImg(true);
      setShareNote('Imagem copiada! Cole com Ctrl+V no WhatsApp ou em qualquer site.');
      window.setTimeout(() => setCopiedImg(false), 3000);
    } else {
      setShareNote('Não foi possível copiar direto neste navegador — arraste a imagem ou use Baixar.');
    }
  };

  const handleNativeShare = async () => {
    if (!loadedBlob) return;
    setShareNote('');
    const result = await shareBlobWithSystem(loadedBlob, resolvedName, resolvedMime, resolvedName);
    if (result === 'unsupported' || result === 'error') {
      setShareNote('Compartilhamento nativo indisponível aqui — arraste a imagem ou use Baixar.');
    }
  };

  const isDesktopNativeDrag = isDesktopNativeDragAvailable();

  const handleAttachmentDragStart = (e: React.DragEvent<HTMLElement>) => {
    if (
      tryStartDesktopNativeAttachmentDrag(e, {
        orderId,
        slot: slot || '',
        rg: rg || '',
        osLabel: resolvedName.replace(/\.[^.]+$/, ''),
        alternateOrderIds: alternateOrderIds || [],
      })
    ) {
      return;
    }
    prepareAttachmentDragTransfer(e, {
      fileName: resolvedName,
      mimeType: resolvedMime,
      objectUrl,
      rawUrl: rawFallbackUrl,
    });
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[110] flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center space-x-2.5 min-w-0">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold truncate">{resolvedName}</h3>
                {hasGalleryNav && (
                  <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-white/15 text-white shrink-0">
                    {activeIndex + 1} / {gallery.length}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-amber-200 uppercase font-semibold">
                Visualizador Interno ({isPdf ? 'Documento PDF' : isImage ? 'Imagem' : 'Arquivo'})
                {hasGalleryNav && gallery[activeIndex]?.label ? ` · ${gallery[activeIndex].label}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {isImage && objectUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Diminuir Zoom"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-bold px-1.5">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Aumentar Zoom"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation(r => (r + 90) % 360)}
                  className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition"
                  title="Girar 90°"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                {loadedBlob && (
                  <button
                    type="button"
                    onClick={() => void handleCopyImage()}
                    className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition ${
                      copiedImg
                        ? 'bg-emerald-500 text-white'
                        : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                    }`}
                    title="Copiar imagem para colar no WhatsApp ou outros sites (Ctrl+V)"
                  >
                    {copiedImg ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedImg ? 'Copiada!' : 'Copiar Imagem'}</span>
                  </button>
                )}
              </>
            )}

            {loadedBlob && canShare && (
              <button
                type="button"
                onClick={() => void handleNativeShare()}
                className="px-3 py-2 bg-sky-600 hover:bg-sky-700 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition"
                title="Compartilhar arquivo com outros aplicativos"
              >
                <Share2 className="w-4 h-4" />
                <span className="hidden sm:inline">Compartilhar</span>
              </button>
            )}

            {objectUrl && (
              <>
                <button
                  type="button"
                  onClick={() => void handleOpenInWindows()}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition"
                  title="Abrir este arquivo selecionado no Windows Explorer para arrastar para o LogSmart ou WhatsApp"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span className="hidden sm:inline">Abrir no Windows</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition"
                >
                  <Download className="w-4 h-4" />
                  <span className="hidden sm:inline">Baixar</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10 transition"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {!loading && !error && objectUrl && (
          <div className="bg-slate-800 border-b border-slate-700 text-amber-100 text-xs font-semibold px-4 py-2 flex flex-wrap items-center justify-center gap-2 shrink-0 text-center">
            {isImage ? (
              <>
                <Move className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  {isDesktopNativeDrag ? (
                    <>
                      Arraste a imagem direto daqui para o <strong>LogSmart</strong>, <strong>WhatsApp Web</strong> ou qualquer pasta do Windows.
                    </>
                  ) : (
                    <>
                      Para anexar no <strong>LogSmart</strong> ou <strong>WhatsApp Web</strong>: clique em <strong>Abrir no Windows</strong> e arraste o arquivo, ou use <strong>Copiar Imagem</strong> + <strong>Ctrl+V</strong>.
                    </>
                  )}
                </span>
              </>
            ) : (
              <div
                draggable
                onDragStart={handleAttachmentDragStart}
                onDragEnd={markInternalAttachmentDragEnd}
                className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 border border-amber-400/40 text-amber-100 cursor-grab active:cursor-grabbing select-none transition"
                title="Segure e arraste este arquivo direto para o Chrome, LogSmart, WhatsApp ou pasta do Windows"
              >
                <GripVertical className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  Arraste aqui para enviar <strong>{resolvedName}</strong> direto para o {isDesktopNativeDrag ? 'LogSmart, WhatsApp ou pasta do PC' : 'WhatsApp Desktop ou pasta do PC'}
                </span>
              </div>
            )}
          </div>
        )}

        {shareNote && (
          <div className="bg-emerald-600 text-white text-xs font-bold px-4 py-2 text-center shrink-0">
            {shareNote}
          </div>
        )}

        {/* Viewer Body */}
        <div className="relative flex-1 bg-slate-900/95 overflow-auto flex items-center justify-center p-4">
          {hasGalleryNav && (
            <>
              <button
                type="button"
                onClick={handlePrev}
                className="fixed sm:absolute left-3 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-slate-900/85 hover:bg-slate-800 border border-white/20 text-white flex items-center justify-center shadow-lg transition"
                title="Imagem anterior (Seta Esquerda)"
                aria-label="Imagem anterior"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                className="fixed sm:absolute right-3 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-slate-900/85 hover:bg-slate-800 border border-white/20 text-white flex items-center justify-center shadow-lg transition"
                title="Próxima imagem (Seta Direita)"
                aria-label="Próxima imagem"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}
          {loading ? (
            <div className="text-white text-sm font-semibold">Carregando arquivo...</div>
          ) : error ? (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-5 py-4 rounded-xl flex items-center space-x-2 text-sm font-semibold">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          ) : isPdf && objectUrl ? (
            <iframe
              src={objectUrl}
              title={resolvedName}
              className="w-full h-full rounded-xl bg-white border-0"
            />
          ) : isImage && !isHeicAttachment(resolvedName, resolvedMime) && !imgLoadFailed && objectUrl ? (
            <div className="flex items-center justify-center min-h-full min-w-full">
              <img
                src={objectUrl}
                alt={resolvedName}
                referrerPolicy="no-referrer"
                draggable={true}
                onDragStart={(e) => {
                  if (
                    tryStartDesktopNativeAttachmentDrag(e, {
                      orderId,
                      slot: slot || '',
                      rg: rg || '',
                      osLabel: resolvedName.replace(/\.[^.]+$/, ''),
                      alternateOrderIds: alternateOrderIds || [],
                    })
                  ) {
                    return;
                  }
                  markInternalAttachmentDragStart();
                }}
                onDragEnd={markInternalAttachmentDragEnd}
                onError={() => setImgLoadFailed(true)}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 0.15s ease',
                }}
                className="max-w-full max-h-[76vh] object-contain rounded-lg shadow-2xl cursor-grab active:cursor-grabbing"
                title={resolvedName}
              />
            </div>
          ) : objectUrl ? (
            <div
              draggable
              onDragStart={handleAttachmentDragStart}
              onDragEnd={markInternalAttachmentDragEnd}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl text-center space-y-3 max-w-md cursor-grab active:cursor-grabbing"
              title="Arraste este arquivo para o WhatsApp Desktop ou pasta do PC"
            >
              <FileText className="w-12 h-12 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{resolvedName}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isHeicAttachment(resolvedName, resolvedMime)
                  ? 'Esta foto foi enviada em formato HEIC (iPhone), que navegadores no Windows não exibem diretamente. Arraste este cartão ou clique abaixo para baixar.'
                  : imgLoadFailed
                  ? 'Não foi possível renderizar esta imagem diretamente no navegador. Arraste este cartão ou clique abaixo para baixar.'
                  : 'Pré-visualização direta indisponível para este formato. Arraste este cartão ou clique abaixo para baixar o arquivo.'}
              </p>
              <button
                type="button"
                onClick={handleDownload}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Baixar Arquivo</span>
              </button>
            </div>
          ) : null}
        </div>

        {hasGalleryNav && onSelectGalleryItem && (
          <div className="bg-slate-950 border-t border-slate-800 px-3 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {gallery.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={`${item.slot}-${idx}`}
                  type="button"
                  onClick={() => onSelectGalleryItem(item)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition border ${
                    active
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  <span className="font-mono mr-1.5 opacity-75">{idx + 1}.</span>
                  {item.label || item.fileName}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
