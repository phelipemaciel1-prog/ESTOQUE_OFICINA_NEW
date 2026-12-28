import {
  CustomOficinaTab,
  OrderPriority,
  ServiceOrder,
  TechPrioritySeal,
  TechnicianUserOption,
  formatIsoDateBr,
  getNowTimestampPtBr,
  getTechPrioritySealMeta,
  getTodayFormatted,
  isOrderCheckedInOficina,
  isOrderCompleted,
  isOrderSegregatedInOficina,
} from '../types.ts';
import type { StockMaintenanceEquipment } from './networkSync.ts';
import { normalizeOrderRgForLookup as normalizeRgKey } from './orderIntegration.ts';
import { getStockOrderFields } from './stockOrderFields.ts';

export interface ParsedBatchRgEntry {
  raw: string;
  cleaned: string;
  normKey: string;
  strippedPrefix: boolean;
}

export type BatchRgActionKind = 'UPDATE_EXISTING' | 'CREATE_FROM_STOCK' | 'CREATE_NEW';

export interface BatchRgPlanItem {
  raw: string;
  cleanedRg: string;
  normKey: string;
  strippedPrefix: boolean;
  action: BatchRgActionKind;
  existingOrderId?: string;
  assignedOs: string;
  generatedGenericOs: boolean;
  marca: string;
  modelo: string;
  cdd: string;
  stockEquipment?: StockMaintenanceEquipment;
}

export interface BatchRgPriorityPlan {
  items: BatchRgPlanItem[];
  duplicateCount: number;
  ignoredCount: number;
  updateExistingCount: number;
  createFromStockCount: number;
  createNewCount: number;
  generatedOsCount: number;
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

/**
 * Remove crase (`), apóstrofo ('), acento agudo (´), aspas tipográficas e espaços
 * frequentemente colados do Excel/Cold no início ou fim de um RG.
 */
export function sanitizeBatchRgToken(rawToken: string): {
  cleaned: string;
  strippedPrefix: boolean;
} {
  const original = String(rawToken || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!original) {
    return { cleaned: '', strippedPrefix: false };
  }

  // Remove rótulo opcional "RG:" ou "RG " no início da linha
  let working = original.replace(/^RG\s*[:#-]?\s*/i, '');

  // Remove apóstrofo, crase, acento agudo e aspas no início/fim
  const withoutQuotes = working
    .replace(/^['`´‘’“”"\s]+/, '')
    .replace(/['`´‘’“”"\s]+$/, '')
    .trim();

  // Remove eventuais crases/apóstrofos residuais colados internamente antes de dígitos
  const cleaned = withoutQuotes.replace(/['`´‘’“”"]/g, '').trim();
  const strippedPrefix = cleaned !== original;

  return { cleaned, strippedPrefix };
}

/**
 * Lê múltiplos RGs colados (1 por linha, separados por vírgula, ponto e vírgula, tab ou espaço),
 * ignora crase/apóstrofo inicial e remove duplicados preservando a ordem.
 */
export function parseBatchRgInput(rawText: string): {
  entries: ParsedBatchRgEntry[];
  duplicateCount: number;
  ignoredCount: number;
} {
  const text = String(rawText || '');
  if (!text.trim()) {
    return { entries: [], duplicateCount: 0, ignoredCount: 0 };
  }

  // Separa por quebra de linha, vírgula, ponto-e-vírgula, tabulação ou pipe
  const coarseChunks = text.split(/[\r\n,;\t|]+/);
  const tokens: string[] = [];

  for (const chunk of coarseChunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    // Se a linha tiver "RG 12345" ou "RG: '12345", trata como um único token
    if (/^RG\s*[:#-]?\s*['`´‘’“”"]*[A-Za-z0-9./-]+$/i.test(trimmed)) {
      tokens.push(trimmed);
      continue;
    }
    // Caso o usuário cole vários RGs na mesma linha separados por espaços
    const spaceParts = trimmed.split(/\s+/).filter(Boolean);
    if (spaceParts.length > 1) {
      for (const p of spaceParts) tokens.push(p);
    } else {
      tokens.push(trimmed);
    }
  }

  const seen = new Set<string>();
  const entries: ParsedBatchRgEntry[] = [];
  let duplicateCount = 0;
  let ignoredCount = 0;

  for (const raw of tokens) {
    const { cleaned, strippedPrefix } = sanitizeBatchRgToken(raw);
    const normKey = normalizeRgKey(cleaned);
    if (!cleaned || !normKey) {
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
    if (seen.has(normKey)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(normKey);
    entries.push({
      raw,
      cleaned,
      normKey,
      strippedPrefix,
    });
  }

  return { entries, duplicateCount, ignoredCount };
}

/**
 * Encontra o próximo número sequencial livre para OS genérica (GEN0001, GEN0002, ...),
 * considerando TODAS as OS já existentes (abertas e concluídas) para nunca colidir.
 */
export function getNextGenericOsStartNumber(existingOrders: readonly ServiceOrder[]): number {
  let maxSeq = 0;
  for (const ord of existingOrders) {
    const osVal = String(ord.osOrcamento || '').trim();
    const match = osVal.match(/^GEN[-_\s]?(\d+)$/i);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return maxSeq + 1;
}

export function formatGenericOsNumber(seq: number): string {
  const safe = Math.max(1, Math.floor(seq));
  return `GEN${String(safe).padStart(4, '0')}`;
}

/**
 * Monta a pré-visualização segura de quais RGs serão reaproveitados (sem apagar dados)
 * e quais ganharão OS genérica GENxxxx.
 */
export function buildBatchRgPriorityPlan(params: {
  rawText: string;
  existingOrders: readonly ServiceOrder[];
  stockMaintenance: readonly StockMaintenanceEquipment[];
}): BatchRgPriorityPlan {
  const { rawText, existingOrders, stockMaintenance } = params;
  const { entries, duplicateCount, ignoredCount } = parseBatchRgInput(rawText);

  const openOrderByRg = new Map<string, ServiceOrder>();
  for (const ord of existingOrders) {
    if (isOrderCompleted(ord)) continue;
    const key = normalizeRgKey(ord.rg);
    if (key && !openOrderByRg.has(key)) {
      openOrderByRg.set(key, ord);
    }
  }

  const stockByRg = new Map<string, StockMaintenanceEquipment>();
  for (const eq of stockMaintenance) {
    const key = normalizeRgKey(eq.rg);
    if (key && !stockByRg.has(key)) {
      stockByRg.set(key, eq);
    }
  }

  let nextGenSeq = getNextGenericOsStartNumber(existingOrders);
  const items: BatchRgPlanItem[] = [];
  let updateExistingCount = 0;
  let createFromStockCount = 0;
  let createNewCount = 0;
  let generatedOsCount = 0;

  for (const entry of entries) {
    const existingOpen = openOrderByRg.get(entry.normKey);
    if (existingOpen) {
      const existingOs = String(existingOpen.osOrcamento || '').trim();
      const needsGenericOs = !existingOs;
      const assignedOs = needsGenericOs ? formatGenericOsNumber(nextGenSeq++) : existingOs;
      if (needsGenericOs) generatedOsCount += 1;
      updateExistingCount += 1;
      items.push({
        raw: entry.raw,
        cleanedRg: existingOpen.rg || entry.cleaned,
        normKey: entry.normKey,
        strippedPrefix: entry.strippedPrefix,
        action: 'UPDATE_EXISTING',
        existingOrderId: existingOpen.id,
        assignedOs,
        generatedGenericOs: needsGenericOs,
        marca: existingOpen.marca || '',
        modelo: existingOpen.modelo || '',
        cdd: existingOpen.cdd || '',
      });
      continue;
    }

    const stockEq = stockByRg.get(entry.normKey);
    const assignedOs = formatGenericOsNumber(nextGenSeq++);
    generatedOsCount += 1;

    if (stockEq) {
      createFromStockCount += 1;
      const fields = getStockOrderFields(stockEq);
      items.push({
        raw: entry.raw,
        cleanedRg: fields.rg || entry.cleaned,
        normKey: entry.normKey,
        strippedPrefix: entry.strippedPrefix,
        action: 'CREATE_FROM_STOCK',
        assignedOs,
        generatedGenericOs: true,
        marca: fields.marca || '',
        modelo: fields.modelo || '',
        cdd: fields.cdd || '',
        stockEquipment: stockEq,
      });
    } else {
      createNewCount += 1;
      items.push({
        raw: entry.raw,
        cleanedRg: entry.cleaned,
        normKey: entry.normKey,
        strippedPrefix: entry.strippedPrefix,
        action: 'CREATE_NEW',
        assignedOs,
        generatedGenericOs: true,
        marca: '',
        modelo: '',
        cdd: '',
      });
    }
  }

  return {
    items,
    duplicateCount,
    ignoredCount,
    updateExistingCount,
    createFromStockCount,
    createNewCount,
    generatedOsCount,
  };
}

export type BatchRgIntent = 'PRIORITY' | 'BLOCK';

export interface ApplyBatchRgPriorityParams {
  existingOrders: readonly ServiceOrder[];
  plan: BatchRgPriorityPlan;
  intent?: BatchRgIntent;
  blockReason?: string;
  dayIso: string;
  mode: 'AGENDA' | TechPrioritySeal;
  chosenUser?: TechnicianUserOption | null;
  obs?: string;
  actorName: string;
  customOficinaTabs?: readonly CustomOficinaTab[];
  stamp?: string;
  todayBr?: string;
  baseTimestamp?: number;
}

export interface ApplyBatchRgPriorityResult {
  nextOrders: ServiceOrder[];
  updatedCount: number;
  createdCount: number;
  generatedOsNumbers: string[];
}

/**
 * Aplica o lote de RGs (enviar para Prioridade do Técnico OU Bloquear na aba Bloqueados)
 * preservando 100% das OS existentes (nunca apaga nada nem altera Situação/Status existentes).
 */
export function applyBatchRgPriorityPlan(
  params: ApplyBatchRgPriorityParams
): ApplyBatchRgPriorityResult {
  const {
    existingOrders,
    plan,
    intent = 'PRIORITY',
    blockReason = '',
    dayIso,
    mode,
    chosenUser,
    obs = '',
    actorName,
    customOficinaTabs = [],
    stamp = getNowTimestampPtBr(),
    todayBr = getTodayFormatted(),
    baseTimestamp = Date.now(),
  } = params;

  const isBlockIntent = intent === 'BLOCK';
  const cleanBlockReason = String(blockReason || '').trim() || 'Bloqueado em lote na Oficina';
  const cleanDayIso = String(dayIso || '').trim().slice(0, 10);
  const isPrioritySeal = mode !== 'AGENDA';
  const sealMeta = isPrioritySeal
    ? getTechPrioritySealMeta({ prioridadeTecnicoSelo: mode })
    : null;
  const dateBr = formatIsoDateBr(cleanDayIso);
  const cleanObs = String(obs || '').trim();

  const patchToApply: Partial<ServiceOrder> = isBlockIntent
    ? {
        bloqueado: true,
        bloqueadoMotivo: cleanBlockReason,
        bloqueadoPor: actorName,
        bloqueadoEm: stamp,
        customTabId: '',
        pinnedTabId: 'segregated' as const,
        concluidoManual: false,
        autorizadoTecnico: false,
        prioridadeTecnico: false,
        prioridadeTecnicoSelo: '',
        prioridadeDiaData: '',
        prioridadeTecnicoObs: '',
        prioridadeTecnicoUserId: null,
        prioridadeTecnicoUsername: '',
        prioridadeTecnicoNome: '',
      }
    : {
        prioridadeDiaData: cleanDayIso,
        prioridadeTecnicoObs: cleanObs,
        prioridadeTecnicoPor: actorName,
        prioridadeTecnicoEm: stamp,
        autorizadoTecnico: true,
        autorizadoPor: actorName,
        autorizadoEm: stamp,
        // Garante que a OS fique aberta, destravada e visível na Prioridade/Agenda do Técnico
        concluidoManual: false,
        bloqueado: false,
        bloqueadoMotivo: '',
        bloqueadoPor: '',
        bloqueadoEm: '',
        avaliacaoAntiga: false,
        avaliacaoAntigaPor: '',
        avaliacaoAntigaEm: '',
        conferido: false,
        conferidoEm: '',
        conferidoPor: '',
        aguardandoConferenciaPor: '',
        aguardandoConferenciaEm: '',
        aguardandoConferenciaObs: '',
        aguardandoConferenciaOrigem: '',
        solicitacaoAbertura: false,
        solicitacaoAberturaPor: '',
        solicitacaoAberturaEm: '',
        solicitacaoAberturaMotivo: '',
        solicitacaoReabertura: false,
        solicitacaoReaberturaPor: '',
        solicitacaoReaberturaEm: '',
        solicitacaoReaberturaMotivo: '',
        ...(chosenUser
          ? {
              prioridadeTecnicoUserId: chosenUser.id,
              prioridadeTecnicoUsername: chosenUser.username,
              prioridadeTecnicoNome: chosenUser.full_name,
              tecnicoResponsavel: chosenUser.full_name,
            }
          : {
              prioridadeTecnicoUserId: null,
              prioridadeTecnicoUsername: '',
              prioridadeTecnicoNome: '',
            }),
        ...(isPrioritySeal && sealMeta
          ? {
              prioridade: sealMeta.defaultOrderPriority as OrderPriority,
              prioridadeTecnico: true,
              prioridadeTecnicoSelo: sealMeta.value,
            }
          : {
              prioridadeTecnico: false,
              prioridadeTecnicoSelo: '',
            }),
      };

  const actionLabel = isBlockIntent
    ? `OS Bloqueada em lote por ${actorName}`
    : [
        dateBr ? `Lote RG agendado para ${dateBr}` : 'Lote RG enviado ao técnico',
        chosenUser ? `(${chosenUser.full_name})` : '(todos os técnicos)',
        isPrioritySeal && sealMeta ? `· Selo ${sealMeta.label}` : '',
      ]
        .filter(Boolean)
        .join(' ');

  const updatesByOrderId = new Map<string, BatchRgPlanItem>();
  const createdOrders: ServiceOrder[] = [];
  const generatedOsNumbers: string[] = [];

  plan.items.forEach((item, idx) => {
    if (item.generatedGenericOs) {
      generatedOsNumbers.push(item.assignedOs);
    }
    if (item.action === 'UPDATE_EXISTING' && item.existingOrderId) {
      updatesByOrderId.set(item.existingOrderId, item);
      return;
    }

    const stockFields = item.stockEquipment
      ? getStockOrderFields(item.stockEquipment)
      : {
          cdd: '',
          rg: item.cleanedRg,
          marca: '',
          modelo: '',
          referenciaAmbev: '',
          observacoes: '',
          stockOrigin: false,
          stockCondicao: '',
        };

    const newOrd: ServiceOrder = {
      ...stockFields,
      rg: item.cleanedRg,
      id: `os-gen-${baseTimestamp}-${idx}`,
      dataAvaliacao: item.stockEquipment?.data_estoque || todayBr,
      dataFinalizacao: '',
      osOrcamento: item.assignedOs,
      parecerTecnico: 'AGUARDANDO AVALIAÇÃO',
      statusChecklist: 'PENDENTE',
      osReprocesso: '',
      statusOS: 'PENDENTE',
      pecasObservacao: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      situacaoAtual: 'PENDENTE',
      anexos: [],
      tecnicoResponsavel: !isBlockIntent && chosenUser ? chosenUser.full_name : '',
      checklistTecnico: [],
      temperaturaFinal: '',
      avaliado: false,
      concluidoManual: false,
      enviadoMetalfrio: false,
      estoqueBaixado: [],
      ...patchToApply,
      historico: [
        {
          at: stamp,
          action: isBlockIntent ? actionLabel : `${actionLabel} por ${actorName}`,
          detail: isBlockIntent
            ? `Motivo: ${cleanBlockReason} · OS genérica ${item.assignedOs} criada e bloqueada (RG ${item.cleanedRg})`
            : item.action === 'CREATE_FROM_STOCK'
              ? `OS genérica ${item.assignedOs} criada a partir do Estoque Manut. (RG ${item.cleanedRg})`
              : `OS genérica ${item.assignedOs} criada em lote (RG ${item.cleanedRg})`,
        },
      ],
    };

    createdOrders.push(newOrd);
  });

  let updatedCount = 0;
  const updatedExistingOrders = existingOrders.map((o) => {
    const updateItem = updatesByOrderId.get(o.id);
    if (!updateItem) return o;
    updatedCount += 1;

    const shouldResetTab =
      !isBlockIntent &&
      (isOrderCompleted(o) ||
        isOrderSegregatedInOficina(o, customOficinaTabs) ||
        isOrderCheckedInOficina(o, customOficinaTabs));

    return {
      ...o,
      ...patchToApply,
      // Preserva a OS original se já existir; só preenche GENxxxx se estava em branco
      osOrcamento: String(o.osOrcamento || '').trim() || updateItem.assignedOs,
      ...(shouldResetTab ? { customTabId: '', pinnedTabId: '' as const } : {}),
      historico: [
        ...(o.historico || []),
        {
          at: stamp,
          action: isBlockIntent ? actionLabel : `${actionLabel} por ${actorName}`,
          detail: isBlockIntent
            ? `Motivo: ${cleanBlockReason} · OS existente ${updateItem.assignedOs} bloqueada sem perda de dados`
            : updateItem.generatedGenericOs
              ? `OS existente reaproveitada sem perda de dados · OS genérica ${updateItem.assignedOs} atribuída`
              : `OS existente ${updateItem.assignedOs} reaproveitada sem perda de dados`,
        },
      ],
    };
  });

  return {
    nextOrders: [...createdOrders, ...updatedExistingOrders],
    updatedCount,
    createdCount: createdOrders.length,
    generatedOsNumbers,
  };
}
