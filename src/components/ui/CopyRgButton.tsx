import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyRgButtonProps {
  rg?: string | null;
  label?: string;
  compact?: boolean;
  className?: string;
}

export async function copyTextSafe(text: string): Promise<boolean> {
  const clean = String(text || '').trim();
  if (!clean) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(clean);
      return true;
    }
  } catch {
    // Fallback below for HTTP LAN or restricted contexts
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = clean;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, clean.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const CopyRgButton: React.FC<CopyRgButtonProps> = ({
  rg,
  label = 'Copiar RG',
  compact = false,
  className = '',
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const cleanRg = String(rg || '').trim();

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.preventDefault();
      if (!cleanRg) return;
      const ok = await copyTextSafe(cleanRg);
      if (ok) {
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1800);
      }
    },
    [cleanRg]
  );

  if (!cleanRg) return null;

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      title={copied ? `RG ${cleanRg} copiado!` : `Copiar RG ${cleanRg}`}
      aria-label={copied ? `RG ${cleanRg} copiado` : `Copiar RG ${cleanRg}`}
      className={`inline-flex items-center gap-1 rounded-lg border font-semibold transition-colors whitespace-nowrap shrink-0 ${
        compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-[11px]'
      } ${
        copied
          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white'
      } ${className}`}
    >
      {copied ? <Check className="w-3 h-3 shrink-0" /> : <Copy className="w-3 h-3 shrink-0" />}
      <span>{copied ? 'Copiado!' : label}</span>
    </button>
  );
};
