import { AttachmentSlotKey, OrderAttachmentMeta } from '../types';
import { getAttachmentFile, inferMimeTypeFromFileName } from './attachmentsDb';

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
