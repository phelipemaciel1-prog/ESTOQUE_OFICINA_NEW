export type FiscalNfKind = 'RETORNO' | 'ARMAZENAGEM';

function sanitizeSegment(raw: string | null | undefined, fallback: string, maxLen = 40): string {
  const normalized = String(raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!normalized) return fallback;
  return normalized.slice(0, maxLen).replace(/_+$/g, '') || fallback;
}

export function resolveFiscalTypeLabel(nfType: string | null | undefined): 'RETORNO' | 'REMESSA' {
  const norm = String(nfType || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (norm.includes('ARMAZENAGEM') || norm.includes('REMESSA')) {
    return 'REMESSA';
  }
  return 'RETORNO';
}

export function sanitizeFiscalExtension(ext: string | null | undefined): 'pdf' | 'xml' {
  const clean = String(ext || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '');
  return clean === 'xml' ? 'xml' : 'pdf';
}

/**
 * Builds the standardized fiscal download filename:
 * `{RG}_{LOGO}_{NUMERONOTA}_{RETORNO|REMESSA}.{xml|pdf}`
 *
 * Strictly strips accents, path separators, control characters, and unsafe punctuation.
 */
export function buildFiscalDownloadFilename(params: {
  rg: string | null | undefined;
  logomarca?: string | null;
  nfNumber?: string | null;
  nfType?: string | null;
  ext: 'pdf' | 'xml' | string;
}): string {
  const safeRg = sanitizeSegment(params.rg, 'SEM_RG', 32);
  const safeLogo = sanitizeSegment(params.logomarca, 'SEM_LOGO', 36);
  const safeNf = sanitizeSegment(params.nfNumber, 'SEM_NF', 24);
  const typeLabel = resolveFiscalTypeLabel(params.nfType);
  const safeExt = sanitizeFiscalExtension(params.ext);
  return `${safeRg}_${safeLogo}_${safeNf}_${typeLabel}.${safeExt}`;
}

export const FISCAL_RETURN_NATURE_TEXT =
  'RETORNO DE MERCADORIA DEPOSITADO EM DEPOSITO';

export function buildFiscalReturnReferenceText(
  nfArmazenagemNum?: string | null
): string {
  const cleanNum = String(nfArmazenagemNum || '').trim();
  const ref = cleanNum || '______';
  return `REFERENTE A NF ${ref} - DEVOLUCAO DE MERCADORIA DEPOSITADA EM DEPOSITO FECHADO (SUCATA/RECAP), CONFORME NF DE ARMAZENAGEM DE ORIGEM.`;
}

/**
 * Detects auto-generated internal DANFE mirror PDFs created from XML
 * (by `generateDanfeMirrorPdf`), so batch downloads only include real attached PDFs.
 */
export function isInternalDanfeMirrorPdf(
  originalName?: string | null,
  pdfContent?: Uint8Array | string | null
): boolean {
  const name = String(originalName || '').trim();
  if (/^DANFE_NF_[a-zA-Z0-9_-]+_(?:[0-9]{8}|XML)\.pdf$/i.test(name)) {
    return true;
  }

  if (pdfContent) {
    let rawText = '';
    if (typeof pdfContent === 'string') {
      rawText = pdfContent;
    } else {
      // Inspect raw ASCII/latin1 markers in PDF metadata and streams (fast & safe)
      const len = Math.min(pdfContent.length, 512 * 1024);
      const chunks: string[] = [];
      for (let i = 0; i < len; i += 8192) {
        const slice = pdfContent.subarray(i, Math.min(i + 8192, len));
        chunks.push(String.fromCharCode(...slice));
      }
      rawText = chunks.join('');
    }
    if (rawText.includes('TEC_ESPELHO_DANFE_INTERNO')) return true;
    if (rawText.includes('Espelho DANFE gerado localmente')) return true;
    if (
      rawText.includes('jsPDF') &&
      (rawText.includes('CONTROLE INTERNO') || /^DANFE_NF_/i.test(name))
    ) {
      return true;
    }
  }

  return false;
}

