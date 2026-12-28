import React, { useState } from 'react';
import { ChevronDown, Download, FileCode2, FileText, FolderArchive, Loader2 } from 'lucide-react';
import {
  downloadFiscalBatchFiles,
  type FiscalBatchFileType,
  type FiscalBatchNfType,
} from '../lib/fiscalBatchDownload';

interface Props {
  rgs: string[];
  label?: string;
  defaultNfType?: FiscalBatchNfType;
  variant?: 'primary' | 'outline';
  align?: 'left' | 'right';
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
}

export const FiscalFilesDownloadMenu: React.FC<Props> = ({
  rgs,
  label,
  defaultNfType = 'ALL',
  variant = 'outline',
  align = 'right',
  onSuccess,
  onError,
}) => {
  const [open, setOpen] = useState(false);
  const [nfType, setNfType] = useState<FiscalBatchNfType>(defaultNfType);
  const [downloading, setDownloading] = useState<FiscalBatchFileType | null>(null);

  const uniqueCount = new Set(rgs.filter(Boolean)).size;
  if (uniqueCount === 0) return null;

  const handleDownload = async (fileTypes: FiscalBatchFileType) => {
    setDownloading(fileTypes);
    try {
      const result = await downloadFiscalBatchFiles({
        rgs,
        fileTypes,
        nfType,
        deduplicate: false,
      });
      setOpen(false);
      const summary = result.isSingleFile
        ? `Arquivo baixado: ${result.filename}`
        : `Pacote baixado: ${result.filesCount} arquivo(s) (${result.xmlCount} XML · ${result.pdfCount} PDF)`;
      onSuccess?.(summary);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível baixar os arquivos fiscais.';
      onError?.(msg);
    } finally {
      setDownloading(null);
    }
  };

  const buttonClass =
    variant === 'primary'
      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold whitespace-nowrap shadow-xs disabled:opacity-50'
      : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 text-xs font-bold hover:bg-sky-100 dark:hover:bg-sky-950/70 whitespace-nowrap disabled:opacity-50';

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={downloading !== null}
        onClick={() => setOpen((v) => !v)}
        title="Baixar XML e/ou PDF das notas anexadas com nome RG_LOGO_NUMERO_RETORNO ou REMESSA"
        className={buttonClass}
      >
        {downloading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        <span>{label || `Baixar XML/PDF (${uniqueCount})`}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-75" />
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`absolute ${
              align === 'right' ? 'right-0' : 'left-0'
            } mt-1.5 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-40 p-3 space-y-2.5 text-left`}
          >
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
                Tipo de Nota ({uniqueCount} RG{uniqueCount === 1 ? '' : 's'})
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px]">
                {(
                  [
                    { id: 'ALL', label: 'Todas' },
                    { id: 'RETORNO', label: 'Retorno' },
                    { id: 'ARMAZENAGEM', label: 'Remessa' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setNfType(opt.id)}
                    className={`px-2 py-1 rounded-md font-semibold transition ${
                      nfType === opt.id
                        ? 'bg-white dark:bg-slate-950 text-sky-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => handleDownload('ALL')}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition disabled:opacity-50"
              >
                {downloading === 'ALL' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                ) : (
                  <FolderArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                )}
                <span>Baixar XML + PDF</span>
              </button>

              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => handleDownload('XML')}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition disabled:opacity-50"
              >
                {downloading === 'XML' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span>Baixar Somente XML</span>
              </button>

              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => handleDownload('PDF')}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition disabled:opacity-50"
              >
                {downloading === 'PDF' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                )}
                <span>Baixar Somente PDF</span>
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
              Padrão: <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">RG_LOGO_NF_RETORNO</span> ou{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">REMESSA</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
