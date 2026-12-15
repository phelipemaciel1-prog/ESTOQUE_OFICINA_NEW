import React, { useEffect, useState } from 'react';
import { AttachmentSlotKey } from '../types';
import { getAttachmentFile, inferMimeTypeFromFileName, isHeicAttachment } from '../utils/attachmentsDb';
import {
  canNativeShareFile,
  copyImageBlobToClipboard,
  isImageAttachment,
  shareBlobWithSystem,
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
} from 'lucide-react';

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
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => reject(new Error('Falha ao ler imagem.'));
    reader.readAsDataURL(blob);
  });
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
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [dataUrl, setDataUrl] = useState<string>('');
  const [dragFile, setDragFile] = useState<File | null>(null);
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
      setDataUrl('');
      setDragFile(null);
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
    setDataUrl('');
    setDragFile(null);

    getAttachmentFile(orderId, slot, rg || '', alternateOrderIds || [], {
      expectedUploadedAt: uploadedAt,
      expectedFileName: fileName,
    })
      .then(async record => {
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

        try {
          setDragFile(new File([record.blob], finalName, { type: safeMime }));
        } catch {
          setDragFile(null);
        }

        if (isImageAttachment(finalName, safeMime) && !isHeicAttachment(finalName, safeMime)) {
          try {
            const inlineUrl = await readBlobAsDataUrl(record.blob);
            if (!cancelled && inlineUrl) {
              setDataUrl(inlineUrl);
            }
          } catch {
            // fallback para objectUrl caso FileReader falhe
          }
        }

        if (!cancelled) {
          setLoading(false);
        }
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

  if (!isOpen || !slot) return null;

  const isPdf =
    resolvedMime.toLowerCase().includes('pdf') || resolvedName.toLowerCase().endsWith('.pdf');
  const isImage = isImageAttachment(resolvedName, resolvedMime);
  const canShare = canNativeShareFile(resolvedName, resolvedMime);

  const handleDownload = () => {
    if (!objectUrl) return;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = resolvedName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyImage = async () => {
    if (!loadedBlob) return;
    setShareNote('');
    const result = await copyImageBlobToClipboard(loadedBlob, resolvedMime);
    if (result === 'copied') {
      setCopiedImg(true);
      setShareNote('Imagem copiada! Cole com Ctrl+V em qualquer site.');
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

  const handleImageDragStart = (e: React.DragEvent<HTMLImageElement>) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    dt.effectAllowed = 'copy';

    const safeMime = inferMimeTypeFromFileName(resolvedName, resolvedMime || 'image/jpeg');

    // 1. Anexa o arquivo real (File) para campos de upload / dropzones de outros sites
    if (dragFile && dt.items) {
      try {
        dt.items.add(dragFile);
      } catch {
        // segue para fallbacks
      }
    }

    // 2. Suporte para arrastar diretamente para pastas / Área de Trabalho no Windows
    if (objectUrl) {
      try {
        dt.setData('DownloadURL', `${safeMime}:${resolvedName}:${objectUrl}`);
      } catch {
        // ignora
      }
    }

    // 3. Data URI (não bloqueada por CORS entre sites) para editores e campos web
    const uriPayload = dataUrl || objectUrl;
    if (uriPayload) {
      try {
        dt.setData('text/uri-list', uriPayload);
      } catch {
        // ignora
      }
      try {
        const escapedAlt = resolvedName.replace(/"/g, '&quot;');
        dt.setData('text/html', `<img src="${uriPayload}" alt="${escapedAlt}" />`);
      } catch {
        // ignora
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[70] flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center space-x-2.5 min-w-0">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">{resolvedName}</h3>
              <p className="text-[11px] text-amber-200 uppercase font-semibold">
                Visualizador Interno ({isPdf ? 'Documento PDF' : isImage ? 'Imagem' : 'Arquivo'})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {isImage && (dataUrl || objectUrl) && (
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
                    title="Copiar imagem para colar em outros sites (Ctrl+V)"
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
              <button
                type="button"
                onClick={handleDownload}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Baixar</span>
              </button>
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

        {isImage && !loading && !error && (dataUrl || objectUrl) && (
          <div className="bg-slate-800 border-b border-slate-700 text-amber-100 text-xs font-semibold px-4 py-2 flex items-center justify-center gap-2 shrink-0 text-center">
            <Move className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              Arraste a foto abaixo direto para outro site, aba ou pasta do PC — ou clique em <strong>Copiar Imagem</strong> e use <strong>Ctrl+V</strong>.
            </span>
          </div>
        )}

        {shareNote && (
          <div className="bg-emerald-600 text-white text-xs font-bold px-4 py-2 text-center shrink-0">
            {shareNote}
          </div>
        )}

        {/* Viewer Body */}
        <div className="flex-1 bg-slate-900/95 overflow-auto flex items-center justify-center p-4">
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
          ) : isImage && !isHeicAttachment(resolvedName, resolvedMime) && !imgLoadFailed && (dataUrl || objectUrl) ? (
            <div className="flex items-center justify-center min-h-full min-w-full">
              <img
                src={dataUrl || objectUrl}
                alt={resolvedName}
                referrerPolicy="no-referrer"
                draggable
                onDragStart={handleImageDragStart}
                onError={() => setImgLoadFailed(true)}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transition: 'transform 0.15s ease',
                }}
                className="max-w-full max-h-[76vh] object-contain rounded-lg shadow-2xl cursor-grab active:cursor-grabbing select-none"
                title="Arraste esta imagem para outro site ou pasta"
              />
            </div>
          ) : objectUrl ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 rounded-2xl text-center space-y-3 max-w-md">
              <FileText className="w-12 h-12 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{resolvedName}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isHeicAttachment(resolvedName, resolvedMime)
                  ? 'Esta foto foi enviada em formato HEIC (iPhone), que navegadores no Windows não exibem diretamente. Clique abaixo para baixar ou peça ao técnico para salvar em JPG.'
                  : imgLoadFailed
                  ? 'Não foi possível renderizar esta imagem diretamente no navegador. Clique abaixo para baixar e abrir no seu computador.'
                  : 'Pré-visualização direta indisponível para este formato. Clique abaixo para baixar o arquivo.'}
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
      </div>
    </div>
  );
};
