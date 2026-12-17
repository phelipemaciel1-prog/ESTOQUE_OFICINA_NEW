import React, { useEffect, useState } from 'react';
import { OrderAttachmentMeta, AttachmentSlotKey } from '../types';
import { getAttachmentFile, isHeicAttachment } from '../utils/attachmentsDb';
import { getServerAttachmentRawUrl } from '../utils/networkSync';
import { isImageAttachment } from '../utils/attachmentShare';
import { FileText, Image as ImageIcon } from 'lucide-react';

interface AttachmentThumbProps {
  orderId: string;
  rg?: string;
  alternateOrderIds?: string[];
  meta: OrderAttachmentMeta;
  onClick?: () => void;
  className?: string;
  compact?: boolean;
}

export const AttachmentThumb: React.FC<AttachmentThumbProps> = ({
  orderId,
  rg,
  alternateOrderIds = [],
  meta,
  onClick,
  className = 'w-full h-24',
  compact = false,
}) => {
  const isImg = isImageAttachment(meta.fileName, meta.mimeType) && !isHeicAttachment(meta.fileName, meta.mimeType);
  const directUrl = isImg
    ? getServerAttachmentRawUrl(orderId, meta.slot, false, rg || '', meta.uploadedAt || meta.fileName)
    : '';

  const [src, setSrc] = useState<string>(directUrl);
  const [fallbackTried, setFallbackTried] = useState(false);
  const [broken, setBroken] = useState(false);
  const altKey = alternateOrderIds.join('|');

  useEffect(() => {
    setSrc(directUrl);
    setFallbackTried(false);
    setBroken(false);
  }, [directUrl, orderId, meta.slot, meta.fileName, meta.uploadedAt, rg, altKey]);

  useEffect(() => {
    return () => {
      if (src.startsWith('blob:')) {
        URL.revokeObjectURL(src);
      }
    };
  }, [src]);

  const handleImgError = () => {
    if (fallbackTried) {
      setBroken(true);
      return;
    }
    setFallbackTried(true);
    void getAttachmentFile(orderId, meta.slot as AttachmentSlotKey, rg || '', alternateOrderIds, {
      expectedUploadedAt: meta.uploadedAt,
      expectedFileName: meta.fileName,
    })
      .then((rec) => {
        if (!rec?.blob) {
          setBroken(true);
          return;
        }
        const blobUrl = URL.createObjectURL(rec.blob);
        setSrc(blobUrl);
        setBroken(false);
      })
      .catch(() => {
        setBroken(true);
      });
  };

  if (!isImg) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick?.();
        }}
        className={`${className} rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center gap-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition`}
        title={`Abrir ${meta.fileName}`}
      >
        <FileText className={compact ? 'w-4 h-4 text-rose-500' : 'w-6 h-6 text-rose-500'} />
        {!compact && (
          <span className="text-[10px] font-semibold uppercase px-1 truncate max-w-full">
            {isHeicAttachment(meta.fileName, meta.mimeType) ? 'HEIC' : 'Documento'}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className={`${className} rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center group relative`}
      title={`Ampliar ${meta.fileName}`}
    >
      {src && !broken ? (
        <img
          src={src}
          alt={meta.fileName}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={handleImgError}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
          <ImageIcon className={compact ? 'w-4 h-4' : 'w-5 h-5'} />
          {!compact && <span className="text-[10px]">Abrir foto</span>}
        </div>
      )}
    </button>
  );
};
