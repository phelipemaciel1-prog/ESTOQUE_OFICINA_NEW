import { getAuthToken } from './api';
import { getTodayIsoSp } from './brTime';

export type FiscalBatchFileType = 'ALL' | 'XML' | 'PDF';
export type FiscalBatchNfType = 'ALL' | 'RETORNO' | 'ARMAZENAGEM';

export interface FiscalBatchDownloadResult {
  filename: string;
  filesCount: number;
  xmlCount: number;
  pdfCount: number;
  isSingleFile: boolean;
}

export async function downloadFiscalBatchFiles(params: {
  rgs: string[];
  fileTypes: FiscalBatchFileType;
  nfType: FiscalBatchNfType;
  deduplicate?: boolean;
}): Promise<FiscalBatchDownloadResult> {
  const uniqueRgs = Array.from(
    new Set(params.rgs.map((r) => String(r || '').trim()).filter(Boolean))
  );
  if (uniqueRgs.length === 0) {
    throw new Error('Nenhum equipamento selecionado para baixar os arquivos.');
  }

  const token = getAuthToken();
  const res = await fetch('/api/fiscal/download-batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      rgs: uniqueRgs,
      fileTypes: params.fileTypes,
      nfType: params.nfType,
      deduplicate: params.deduplicate === true,
    }),
  });

  if (!res.ok) {
    let errMsg = `Erro ao baixar arquivos fiscais (HTTP ${res.status}).`;
    try {
      const errData = (await res.json()) as { error?: string; detail?: string };
      if (errData.error || errData.detail) {
        errMsg = String(errData.error || errData.detail);
      }
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const nameMatch = cd.match(/filename="?([^";]+)"?/i);
  const fallbackStamp = getTodayIsoSp();
  const fallbackName = `NF_${params.nfType}_${params.fileTypes}_${fallbackStamp}.zip`;
  const filename = nameMatch?.[1] ? decodeURIComponent(nameMatch[1]) : fallbackName;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

  const filesCount = Number(res.headers.get('x-files-count') || '0');
  const xmlCount = Number(res.headers.get('x-xml-count') || '0');
  const pdfCount = Number(res.headers.get('x-pdf-count') || '0');
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isSingleFile = !contentType.includes('zip') && !filename.toLowerCase().endsWith('.zip');

  return {
    filename,
    filesCount: filesCount || 1,
    xmlCount,
    pdfCount,
    isSingleFile,
  };
}
