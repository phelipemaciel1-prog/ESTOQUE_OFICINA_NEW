import React from 'react';
import { AlertCircle, CheckCircle2, FileCheck2, FileX2 } from 'lucide-react';
import { getFiscalPairStatus } from '../lib/nfRetorno';
import type { Equipment } from '../types';

interface FiscalPairBadgeProps {
  equipment: Pick<
    Equipment,
    | 'nf_retorno_status'
    | 'nf_retorno_num'
    | 'nf_retorno_collected_date'
    | 'nf_retorno_has_xml'
    | 'nf_retorno_has_pdf'
    | 'nf_armazenagem_status'
    | 'nf_armazenagem_num'
    | 'nf_armazenagem_has_xml'
    | 'nf_armazenagem_has_pdf'
  >;
  className?: string;
}

export const FiscalPairBadge: React.FC<FiscalPairBadgeProps> = ({
  equipment,
  className = '',
}) => {
  const info = getFiscalPairStatus(equipment);

  if (info.state === 'BOTH_OK') {
    return (
      <span
        title={info.tooltip}
        className={`inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold leading-none text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200 whitespace-nowrap ${className}`}
      >
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        <span>Remessa + Retorno OK</span>
      </span>
    );
  }

  if (info.state === 'REMESSA_ONLY') {
    return (
      <span
        title={info.tooltip}
        className={`inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-900 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-200 whitespace-nowrap ${className}`}
      >
        <FileCheck2 className="h-3 w-3 shrink-0 text-sky-600 dark:text-sky-400" />
        <span>
          NF Remessa OK
          <span className="text-amber-700 dark:text-amber-300 font-bold"> · Falta NF Retorno</span>
        </span>
      </span>
    );
  }

  if (info.state === 'RETORNO_ONLY') {
    return (
      <span
        title={info.tooltip}
        className={`inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200 whitespace-nowrap ${className}`}
      >
        <AlertCircle className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>
          NF Retorno OK
          <span className="text-rose-700 dark:text-rose-300 font-bold"> · Falta NF Remessa</span>
        </span>
      </span>
    );
  }

  return (
    <span
      title={info.tooltip}
      className={`inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 whitespace-nowrap ${className}`}
    >
      <FileX2 className="h-3 w-3 shrink-0 text-slate-400 dark:text-slate-500" />
      <span>Sem Remessa / Retorno</span>
    </span>
  );
};
