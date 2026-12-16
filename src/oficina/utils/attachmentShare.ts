import type React from 'react';
import { AttachmentSlotKey, OrderAttachmentMeta } from '../types';
import { getAttachmentFile, inferMimeTypeFromFileName } from './attachmentsDb';

let internalAttachmentDragging = false;
let internalDragResetTimer: number | null = null;
let windowDragListenersBound = false;

export function markInternalAttachmentDragEnd(): void {
  internalAttachmentDragging = false;
  if (internalDragResetTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(internalDragResetTimer);
    internalDragResetTimer = null;
  }
}

export function markInternalAttachmentDragStart(): void {
  internalAttachmentDragging = true;
  if (typeof window !== 'undefined') {
    if (internalDragResetTimer !== null) {
      window.clearTimeout(internalDragResetTimer);
    }
    internalDragResetTimer = window.setTimeout(() => {
      internalAttachmentDragging = false;
      internalDragResetTimer = null;
    }, 15000);

    if (!windowDragListenersBound) {
      windowDragListenersBound = true;
      window.addEventListener('dragend', markInternalAttachmentDragEnd, true);
      window.addEventListener('drop', markInternalAttachmentDragEnd, true);
    }
  }
}

export function isInternalAttachmentDragging(): boolean {
  return internalAttachmentDragging;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
};

export function sanitizeDragFileName(fileName: string, mimeType = ''): string {
  const cleaned = String(fileName || 'anexo')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[:/\\*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || 'anexo';
  if (/\.[a-z0-9]{2,5}$/i.test(base)) {
    return base;
  }
  const ext = MIME_TO_EXT[(mimeType || '').toLowerCase()] || '';
  return ext ? `${base}${ext}` : base;
}

export function resolveAbsoluteDownloadUrl(rawUrl?: string | null): string {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  if (value.startsWith('blob:') || value.startsWith('data:')) {
    return value;
  }
  if (typeof window === 'undefined') return value;
  try {
    const resolved = new URL(value, window.location.origin);
    if (
      resolved.pathname.includes('/api/oficina/attachments/') &&
      resolved.pathname.endsWith('/raw') &&
      !resolved.searchParams.has('download')
    ) {
      resolved.searchParams.set('download', '1');
    }
    return resolved.href;
  } catch {
    return value;
  }
}

export interface AttachmentDragTransferOptions {
  fileName: string;
  mimeType?: string;
  objectUrl?: string | null;
  rawUrl?: string | null;
  dragPreviewEl?: HTMLElement | null;
}

/**
 * Configures DataTransfer for dragging an attachment out of the browser into
 * external desktop apps (WhatsApp Desktop, Windows Explorer, Desktop, Outlook, etc.).
 * Uses Chromium's clean DownloadURL payload without conflicting File/data-URI entries.
 */
export function prepareAttachmentDragTransfer(
  e: React.DragEvent,
  options: AttachmentDragTransferOptions
): boolean {
  const dt = e.dataTransfer;
  if (!dt) return false;

  const targetUrl =
    (options.objectUrl && options.objectUrl.trim()) ||
    resolveAbsoluteDownloadUrl(options.rawUrl);
  if (!targetUrl) return false;

  const safeMime = inferMimeTypeFromFileName(
    options.fileName || 'anexo',
    options.mimeType || 'application/octet-stream'
  );
  const safeName = sanitizeDragFileName(options.fileName || 'anexo', safeMime);

  markInternalAttachmentDragStart();

  try {
    dt.clearData();
  } catch {
    // alguns navegadores ignoram clearData em determinados contextos
  }

  dt.effectAllowed = 'copy';

  try {
    dt.setData('DownloadURL', `${safeMime}:${safeName}:${targetUrl}`);
  } catch {
    return false;
  }

  if (options.dragPreviewEl && typeof dt.setDragImage === 'function') {
    try {
      const rect = options.dragPreviewEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const offsetX = Math.min(Math.round(rect.width / 2), 64);
        const offsetY = Math.min(Math.round(rect.height / 2), 64);
        dt.setDragImage(options.dragPreviewEl, offsetX, offsetY);
      }
    } catch {
      // ignora caso o elemento não suporte setDragImage
    }
  }

  return true;
}

export function isImageAttachment(fileName: string, mimeType = ''): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(fileName || '');
}

async function convertBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao carregar imagem.'));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, w);
    canvas.height = Math.max(1, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('Falha ao converter para PNG.');
    return png;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function copyImageBlobToClipboard(
  blob: Blob,
  mimeType = ''
): Promise<'copied' | 'unsupported' | 'error'> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return 'unsupported';
  }
  try {
    const resolvedMime = (mimeType || blob.type || '').toLowerCase();
    const pngBlob =
      resolvedMime === 'image/png' ? blob : await convertBlobToPng(blob);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return 'copied';
  } catch (err) {
    console.warn('Falha ao copiar imagem para área de transferência:', err);
    return 'error';
  }
}

export function canNativeShareFile(fileName = 'foto.jpg', mimeType = 'image/jpeg'): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare !== 'function') {
    return true;
  }
  try {
    const testFile = new File([new Uint8Array([1])], fileName, {
      type: mimeType || 'image/jpeg',
    });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

export async function shareBlobWithSystem(
  blob: Blob,
  fileName: string,
  mimeType: string,
  title = '',
  text = ''
): Promise<'shared' | 'aborted' | 'unsupported' | 'error'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const safeMime = inferMimeTypeFromFileName(fileName, mimeType || blob.type);
  const file = new File([blob], fileName || 'arquivo', { type: safeMime });
  try {
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({
      files: [file],
      ...(title ? { title } : {}),
      ...(text ? { text } : {}),
    });
    return 'shared';
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      return 'aborted';
    }
    return 'error';
  }
}

export function downloadBlobFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'arquivo';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyOrderAttachmentImage(
  orderId: string,
  slot: AttachmentSlotKey,
  rgFallback = '',
  alternateOrderIds: string[] = [],
  expectedUploadedAt?: string,
  expectedFileName?: string
): Promise<'copied' | 'not-found' | 'not-image' | 'unsupported' | 'error'> {
  const rec = await getAttachmentFile(orderId, slot, rgFallback, alternateOrderIds, {
    expectedUploadedAt,
    expectedFileName,
  });
  if (!rec) return 'not-found';
  if (!isImageAttachment(rec.fileName, rec.mimeType)) return 'not-image';
  return copyImageBlobToClipboard(rec.blob, rec.mimeType);
}

export async function shareOrderAttachmentFile(
  orderId: string,
  meta: Pick<OrderAttachmentMeta, 'slot' | 'fileName' | 'mimeType' | 'uploadedAt'>,
  rgFallback = '',
  title = '',
  text = '',
  alternateOrderIds: string[] = []
): Promise<'shared' | 'aborted' | 'not-found' | 'unsupported' | 'error'> {
  const rec = await getAttachmentFile(orderId, meta.slot, rgFallback, alternateOrderIds, {
    expectedUploadedAt: meta.uploadedAt,
    expectedFileName: meta.fileName,
  });
  if (!rec) return 'not-found';
  return shareBlobWithSystem(
    rec.blob,
    rec.fileName || meta.fileName,
    rec.mimeType || meta.mimeType,
    title,
    text
  );
}
