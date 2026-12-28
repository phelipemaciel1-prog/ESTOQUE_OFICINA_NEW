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
