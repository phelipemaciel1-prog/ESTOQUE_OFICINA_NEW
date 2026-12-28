import type { Equipment } from '../types.ts';
import {
  getEquipmentNfRetornoStage,
  hasExplicitNfRetornoRecord,
  type NfRetornoStage,
} from './nfRetorno.ts';

export interface ParsedStockBatchRgEntry {
  raw: string;
  cleaned: string;
  exactKey: string;
  looseKey: string;
  strippedPrefix: boolean;
}

export interface BatchReturnNfMatchItem {
  raw: string;
  cleanedRg: string;
  strippedPrefix: boolean;
  found: boolean;
  equipment: Equipment | null;
  stage: NfRetornoStage | null;
  hasReturnNf: boolean;
}

export interface BatchReturnNfReport {
  items: BatchReturnNfMatchItem[];
  foundItems: BatchReturnNfMatchItem[];
  withNfItems: BatchReturnNfMatchItem[];
  withoutNfItems: BatchReturnNfMatchItem[];
  semNfArmazenagemItems: BatchReturnNfMatchItem[];
  notFoundItems: BatchReturnNfMatchItem[];
  enviadaMtfCount: number;
  recolhidoCount: number;
  duplicateCount: number;
  ignoredCount: number;
}

const IGNORED_HEADER_TOKENS = new Set([
  'RG',
  'RGS',
  'EQUIPAMENTO',
  'EQUIPAMENTOS',
  'SERIE',
  'PATRIMONIO',
  'ATIVO',
  'NUMERO',
]);

export function normalizeStockRgExactKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function normalizeStockRgLooseKey(val?: string | null): string {
  const exact = normalizeStockRgExactKey(val);
  if (!exact) return '';
  if (/^\d+$/.test(exact)) {
    return exact.replace(/^0+/, '') || '0';
  }
  return exact;
}

/**
 * Remove crase (`), apóstrofo ('), acento agudo (´), aspas tipográficas, caracteres invisíveis
 * e prefixo opcional "RG:" frequentemente colados do Excel/Cold.
 */
export function sanitizeStockBatchRgToken(rawToken: string): {
  cleaned: string;
  strippedPrefix: boolean;
} {
  const original = String(rawToken || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!original) {
    return { cleaned: '', strippedPrefix: false };
  }

  const working = original.replace(/^RG\s*[:#-]?\s*/i, '');
  const withoutQuotes = working
    .replace(/^['`´‘’“”"\s]+/, '')
    .replace(/['`´‘’“”"\s]+$/, '')
    .trim();

  const cleaned = withoutQuotes.replace(/['`´‘’“”"]/g, '').trim();
  return {
    cleaned,
    strippedPrefix: cleaned !== original,
  };
}

/**
 * Lê múltiplos RGs colados (1 por linha, separados por vírgula, ponto-e-vírgula, tabulação, pipe ou espaço),
 * ignora crase/apóstrofo inicial e remove duplicados preservando a ordem.
 */
export function parseStockBatchRgs(rawText: string): {
  entries: ParsedStockBatchRgEntry[];
  duplicateCount: number;
  ignoredCount: number;
} {
  const text = String(rawText || '');
  if (!text.trim()) {
    return { entries: [], duplicateCount: 0, ignoredCount: 0 };
  }

  const coarseChunks = text.split(/[\r\n,;\t|]+/);
  const tokens: string[] = [];

  for (const chunk of coarseChunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    if (/^RG\s*[:#-]?\s*['`´‘’“”"]*[A-Za-z0-9./-]+$/i.test(trimmed)) {
      tokens.push(trimmed);
      continue;
    }
    const spaceParts = trimmed.split(/\s+/).filter(Boolean);
    if (spaceParts.length > 1) {
      for (const p of spaceParts) tokens.push(p);
    } else {
      tokens.push(trimmed);
    }
  }

  const seenExact = new Set<string>();
  const entries: ParsedStockBatchRgEntry[] = [];
  let duplicateCount = 0;
  let ignoredCount = 0;

  for (const raw of tokens) {
    const { cleaned, strippedPrefix } = sanitizeStockBatchRgToken(raw);
    const exactKey = normalizeStockRgExactKey(cleaned);
    const looseKey = normalizeStockRgLooseKey(cleaned);
    if (!cleaned || !exactKey) {
      ignoredCount += 1;
      continue;
    }

    const upperNoAccent = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (IGNORED_HEADER_TOKENS.has(upperNoAccent)) {
      ignoredCount += 1;
      continue;
    }

    if (seenExact.has(exactKey)) {
      duplicateCount += 1;
      continue;
    }
    seenExact.add(exactKey);
    entries.push({
      raw,
      cleaned,
      exactKey,
      looseKey,
      strippedPrefix,
    });
  }

  return { entries, duplicateCount, ignoredCount };
}

/**
 * Cruza uma lista de RGs colados contra a base completa do Estoque e separa imediatamente
 * o que está COM NF de Retorno, SEM NF de Retorno e NÃO ENCONTRADO no Estoque.
 */
export function evaluateBatchReturnNf(
  rawText: string,
  equipments: readonly Equipment[]
): BatchReturnNfReport {
  const { entries, duplicateCount, ignoredCount } = parseStockBatchRgs(rawText);

  const byExact = new Map<string, Equipment>();
  const byLoose = new Map<string, Equipment>();
  for (const eq of equipments) {
    const exact = normalizeStockRgExactKey(eq.rg);
    if (exact && !byExact.has(exact)) {
      byExact.set(exact, eq);
    }
    const loose = normalizeStockRgLooseKey(eq.rg);
    if (loose && !byLoose.has(loose)) {
      byLoose.set(loose, eq);
    }
  }

  const items: BatchReturnNfMatchItem[] = [];
  const foundItems: BatchReturnNfMatchItem[] = [];
  const withNfItems: BatchReturnNfMatchItem[] = [];
  const withoutNfItems: BatchReturnNfMatchItem[] = [];
  const semNfArmazenagemItems: BatchReturnNfMatchItem[] = [];
  const notFoundItems: BatchReturnNfMatchItem[] = [];
  let enviadaMtfCount = 0;
  let recolhidoCount = 0;

  for (const entry of entries) {
    const eq = byExact.get(entry.exactKey) || byLoose.get(entry.looseKey) || null;
    if (!eq) {
      const notFound: BatchReturnNfMatchItem = {
        raw: entry.raw,
        cleanedRg: entry.cleaned,
        strippedPrefix: entry.strippedPrefix,
        found: false,
        equipment: null,
        stage: null,
        hasReturnNf: false,
      };
      items.push(notFound);
      notFoundItems.push(notFound);
      continue;
    }

    const stage = getEquipmentNfRetornoStage(eq);
    const isSemNfArmazenagem = stage === 'SEM_NF_ARMAZENAGEM';
    const hasReturnNf =
      !isSemNfArmazenagem &&
      (stage !== 'PENDENTE' ||
        hasExplicitNfRetornoRecord(eq) ||
        Boolean(String(eq.nf_retorno_num || '').trim()));

    const matched: BatchReturnNfMatchItem = {
      raw: entry.raw,
      cleanedRg: eq.rg || entry.cleaned,
      strippedPrefix: entry.strippedPrefix,
      found: true,
      equipment: eq,
      stage,
      hasReturnNf,
    };

    items.push(matched);
    foundItems.push(matched);

    if (isSemNfArmazenagem) {
      semNfArmazenagemItems.push(matched);
    }

    if (hasReturnNf) {
      withNfItems.push(matched);
      if (stage === 'RECOLHIDO') {
        recolhidoCount += 1;
      } else {
        enviadaMtfCount += 1;
      }
    } else {
      withoutNfItems.push(matched);
    }
  }

  return {
    items,
    foundItems,
    withNfItems,
    withoutNfItems,
    semNfArmazenagemItems,
    notFoundItems,
    enviadaMtfCount,
    recolhidoCount,
    duplicateCount,
    ignoredCount,
  };
}
