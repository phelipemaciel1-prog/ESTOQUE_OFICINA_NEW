import type { Equipment, FiscalRecord } from '../types';

export type NfRetornoStage =
  | 'PENDENTE'
  | 'SEM_NF_ARMAZENAGEM'
  | 'ENVIADA_MTF'
  | 'RECOLHIDO';

export function normalizePtText(value?: string | null): string {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

const RETURN_KEYWORDS = [
  'SUCAT',
  'DESCART',
  'RETID',
  'HUB',
  'DEVOLU',
  'INSERV',
  'BAIXA',
  'RETORNO MTF',
  'METALFRIO',
];

export function getReturnCategoryLabel(
  eq: Pick<Equipment, 'status' | 'condicao' | 'tag_type' | 'legenda'>
): string {
  const combined = [eq.status, eq.condicao, eq.tag_type, eq.legenda]
    .map((v) => normalizePtText(v))
    .join(' | ');

  if (combined.includes('SUCAT')) return 'Sucata';
  if (combined.includes('RETID') || combined.includes('HUB')) return 'Retido no Hub';
  if (combined.includes('DESCART')) return 'Descarte';
  if (combined.includes('INSERV')) return 'Inservível';
  if (combined.includes('DEVOLU')) return 'Devolução';
  if (combined.includes('BAIXA')) return 'Baixa';
  return 'Retorno MTF';
}

/**
 * Returns true when an equipment belongs to the return-to-Metalfrio flow
 * (Sucata, Retido no Hub, Descarte, Inservível, Devolução, etc.) OR already has an NF Retorno record.
 */
export function isEligibleForNfRetorno(
  eq: Pick<
    Equipment,
    'status' | 'condicao' | 'tag_type' | 'legenda' | 'nf_retorno_status' | 'nf_retorno_num'
  >
): boolean {
  if (hasExplicitNfRetornoRecord(eq)) return true;
  if (getNfRetornoStageFromStatus(eq.nf_retorno_status) === 'SEM_NF_ARMAZENAGEM') {
    return true;
  }
  const haystacks = [eq.status, eq.condicao, eq.tag_type, eq.legenda].map((v) =>
    normalizePtText(v)
  );
  return haystacks.some((h) => h && RETURN_KEYWORDS.some((kw) => h.includes(kw)));
}

export function hasExplicitNfRetornoRecord(
  eq: Pick<Equipment, 'nf_retorno_status' | 'nf_retorno_num'>
): boolean {
  const st = normalizePtText(eq.nf_retorno_status);
  if (!st) return Boolean((eq.nf_retorno_num || '').trim());
  if (isSemNfArmazenagemStatus(st)) return false;
  return (
    st === 'RECOLHIDO' ||
    st === 'ENVIADA MTF' ||
    st === 'ENVIADA' ||
    st === 'EMITIDA' ||
    st === 'CONFERIDA' ||
    st === 'DOCUMENTO ANEXADO'
  );
}

export function isSemNfArmazenagemStatus(normalizedOrRaw?: string | null): boolean {
  const norm = normalizePtText(normalizedOrRaw);
  if (!norm) return false;
  return (
    norm === 'SEM_NF_ARMAZENAGEM' ||
    norm === 'SEM NF ARMAZENAGEM' ||
    norm === 'SEM NF DE ARMAZENAGEM' ||
    (norm.includes('SEM NF') && norm.includes('ARMAZENAG'))
  );
}

export function getNfRetornoStageFromStatus(status?: string | null): NfRetornoStage {
  const norm = normalizePtText(status);
  if (norm === 'RECOLHIDO' || norm === 'COLETADO' || norm === 'RECOLHIDO MTF') {
    return 'RECOLHIDO';
  }
  if (isSemNfArmazenagemStatus(norm)) {
    return 'SEM_NF_ARMAZENAGEM';
  }
  if (
    norm === 'ENVIADA MTF' ||
    norm === 'ENVIADA' ||
    norm === 'EMITIDA' ||
    norm === 'CONFERIDA' ||
    norm === 'DOCUMENTO ANEXADO'
  ) {
    return 'ENVIADA_MTF';
  }
  return 'PENDENTE';
}

export function getEquipmentNfRetornoStage(
  eq: Pick<Equipment, 'nf_retorno_status' | 'nf_retorno_collected_date'>
): NfRetornoStage {
  if ((eq.nf_retorno_collected_date || '').trim()) return 'RECOLHIDO';
  return getNfRetornoStageFromStatus(eq.nf_retorno_status);
}

export function getFiscalRecordRetornoStage(record?: FiscalRecord | null): NfRetornoStage {
  if (!record) return 'PENDENTE';
  if ((record.collected_date || '').trim()) return 'RECOLHIDO';
  return getNfRetornoStageFromStatus(record.status);
}

export function formatIsoDateBr(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  const m = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return val;
}

export function getNfRetornoStageLabel(stage: NfRetornoStage): string {
  if (stage === 'RECOLHIDO') return 'Recolhido';
  if (stage === 'ENVIADA_MTF') return 'NF Enviada · P/ Coleta';
  if (stage === 'SEM_NF_ARMAZENAGEM') return 'Sem NF de Armazenagem';
  return 'Aguardando NF';
}

export type FiscalPairState = 'BOTH_OK' | 'REMESSA_ONLY' | 'RETORNO_ONLY' | 'NONE';

export interface FiscalPairInfo {
  state: FiscalPairState;
  hasRemessa: boolean;
  hasRetorno: boolean;
  remessaDocs: string;
  retornoDocs: string;
  tooltip: string;
}

export function hasNfArmazenagemRecord(
  eq: Pick<
    Equipment,
    | 'nf_armazenagem_status'
    | 'nf_armazenagem_num'
    | 'nf_armazenagem_has_xml'
    | 'nf_armazenagem_has_pdf'
  >
): boolean {
  if (eq.nf_armazenagem_has_xml || eq.nf_armazenagem_has_pdf) return true;
  if (String(eq.nf_armazenagem_num || '').trim()) return true;
  const st = normalizePtText(eq.nf_armazenagem_status);
  return (
    st === 'DOCUMENTO ANEXADO' ||
    st === 'EMITIDA' ||
    st === 'CONFERIDA' ||
    st === 'ENVIADA MTF' ||
    st === 'ENVIADA'
  );
}

export function getFiscalPairStatus(
  eq: Pick<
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
  >
): FiscalPairInfo {
  const hasRemessa = hasNfArmazenagemRecord(eq);
  const hasRetorno =
    Boolean(eq.nf_retorno_has_xml || eq.nf_retorno_has_pdf) ||
    Boolean(String(eq.nf_retorno_collected_date || '').trim()) ||
    hasExplicitNfRetornoRecord(eq);

  const remessaDocs = [
    eq.nf_armazenagem_has_xml ? 'XML' : '',
    eq.nf_armazenagem_has_pdf ? 'PDF' : '',
  ]
    .filter(Boolean)
    .join('+');

  const retornoDocs = [
    eq.nf_retorno_has_xml ? 'XML' : '',
    eq.nf_retorno_has_pdf ? 'PDF' : '',
  ]
    .filter(Boolean)
    .join('+');

  const remessaSummary = hasRemessa
    ? `OK${eq.nf_armazenagem_num ? ` (#${eq.nf_armazenagem_num})` : ''}${remessaDocs ? ` [${remessaDocs}]` : ''}`
    : 'Não anexada';
  const retornoSummary = hasRetorno
    ? `OK${eq.nf_retorno_num ? ` (#${eq.nf_retorno_num})` : ''}${retornoDocs ? ` [${retornoDocs}]` : ''}`
    : 'Não anexada';

  const state: FiscalPairState =
    hasRemessa && hasRetorno
      ? 'BOTH_OK'
      : hasRemessa
        ? 'REMESSA_ONLY'
        : hasRetorno
          ? 'RETORNO_ONLY'
          : 'NONE';

  return {
    state,
    hasRemessa,
    hasRetorno,
    remessaDocs,
    retornoDocs,
    tooltip: `NF Remessa (Armazenagem): ${remessaSummary} · NF Retorno: ${retornoSummary}`,
  };
}


