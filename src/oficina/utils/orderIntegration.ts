import type { ServiceOrder } from '../types';

export interface OrderMergeConflict {
  field: keyof ServiceOrder;
  label: string;
  existingValue: string;
  incomingValue: string;
}

const mergeReviewFields: Array<{ field: keyof ServiceOrder; label: string }> = [
  { field: 'dataAvaliacao', label: 'Data da avaliação' },
  { field: 'dataFinalizacao', label: 'Data de finalização' },
  { field: 'cdd', label: 'CDD' },
  { field: 'osOrcamento', label: 'OS Orçamento' },
  { field: 'osReprocesso', label: 'OS Reprocesso' },
  { field: 'rg', label: 'RG' },
  { field: 'marca', label: 'Marca' },
  { field: 'modelo', label: 'Modelo' },
  { field: 'parecerTecnico', label: 'Parecer técnico' },
  { field: 'statusChecklist', label: 'Status do checklist' },
  { field: 'statusOS', label: 'Status da OS' },
  { field: 'pecasObservacao', label: 'Observação de peças' },
  { field: 'referenciaAmbev', label: 'Referência' },
  { field: 'pecasSelecionadas', label: 'Peças selecionadas' },
  { field: 'resumoPecas', label: 'Resumo de peças' },
  { field: 'observacoes', label: 'Observações' },
  { field: 'situacaoAtual', label: 'Situação atual' },
  { field: 'tecnicoResponsavel', label: 'Técnico responsável' },
  { field: 'checklistTecnico', label: 'Checklist técnico' },
  { field: 'temperaturaFinal', label: 'Temperatura final' },
  { field: 'estoqueBaixado', label: 'Peças baixadas do estoque' },
  { field: 'stockOrigin', label: 'Origem no estoque' },
  { field: 'stockCondicao', label: 'Condição no estoque' },
];

function formatFieldValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.join(', ') : '';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  return String(value ?? '').trim();
}

export function normalizeOrderKey(value: string | null | undefined): string {
  return String(value || '').trim().toUpperCase();
}

export function normalizeOrderRg(value: string | null | undefined): string {
  return String(value || '').trim().toUpperCase();
}

export function normalizeOrderRgForLookup(value: string | null | undefined): string {
  return normalizeOrderRg(value).replace(/[^A-Z0-9]/g, '');
}

export function isWorkshopOrderOpen(order: ServiceOrder): boolean {
  if (typeof order.concluidoManual === 'boolean') {
    return !order.concluidoManual;
  }
  const lifecycle = [order.situacaoAtual, order.statusOS]
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  return !/\bCONCLUID[OA]S?\b/.test(lifecycle);
}

export function getWorkshopOrderRgs(orders: ServiceOrder[]): Set<string> {
  const ordersWithNumber = orders.filter(
    (order) =>
      Boolean(
        String(order.osOrcamento ?? '').trim() ||
          String(order.osReprocesso ?? '').trim()
      ) &&
      isWorkshopOrderOpen(order)
  );
  return new Set(
    ordersWithNumber
      .map((order) => normalizeOrderRgForLookup(order.rg))
      .filter(Boolean)
  );
}

export function findOrderBudgetDuplicates(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  const key = normalizeOrderKey(candidate.osOrcamento);
  if (!key) return [];
  return orders.filter(
    (order) =>
      order.id !== candidate.id &&
      normalizeOrderKey(order.osOrcamento) === key
  );
}

export function findOrderReprocessDuplicates(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  const key = normalizeOrderKey(candidate.osReprocesso);
  if (!key) return [];
  return orders.filter(
    (order) =>
      order.id !== candidate.id &&
      normalizeOrderKey(order.osReprocesso) === key
  );
}

/**
 * Unified rule: 1 RG = at most 1 open order in Oficina (with or without OS number).
 * Returns ALL other open orders sharing the same normalized RG.
 */
export function findOpenRgOrders(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  if (!isWorkshopOrderOpen(candidate)) return [];
  const cleanRg = normalizeOrderRgForLookup(candidate.rg);
  if (!cleanRg) return [];
  return orders.filter(
    (order) =>
      order.id !== candidate.id &&
      isWorkshopOrderOpen(order) &&
      normalizeOrderRgForLookup(order.rg) === cleanRg
  );
}

/**
 * Unified duplicate finder: checks OS Orçamento, OS Reprocesso, and ANY open order for the same RG.
 */
export function findOrderDuplicateCandidates(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): {
  reason: 'os_orcamento' | 'os_reprocesso' | 'open_rg' | null;
  candidates: ServiceOrder[];
} {
  const orcDups = findOrderBudgetDuplicates(orders, candidate);
  const repDups = findOrderReprocessDuplicates(orders, candidate);
  const openRgDups = findOpenRgOrders(orders, candidate);

  const byId = new Map<string, ServiceOrder>();
  for (const item of [...orcDups, ...repDups, ...openRgDups]) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  const candidates = Array.from(byId.values());
  if (candidates.length === 0) return { reason: null, candidates: [] };
  const reason =
    orcDups.length > 0 ? 'os_orcamento' : repDups.length > 0 ? 'os_reprocesso' : 'open_rg';
  return { reason, candidates };
}

export interface OficinaDuplicateGroup {
  key: string;
  reason: 'open_rg' | 'os_orcamento' | 'os_reprocesso';
  title: string;
  subtitle: string;
  orders: ServiceOrder[];
}

/**
 * Scans all existing workshop orders and groups duplicate open RGs, duplicate OS Orçamento,
 * and duplicate OS Reprocesso so users can clean up existing duplicates safely.
 */
export function findAllOficinaDuplicateGroups(orders: ServiceOrder[]): OficinaDuplicateGroup[] {
  const groups: OficinaDuplicateGroup[] = [];
  const seenOrderPairs = new Set<string>();

  const registerGroup = (
    key: string,
    reason: OficinaDuplicateGroup['reason'],
    title: string,
    subtitle: string,
    items: ServiceOrder[]
  ) => {
    if (items.length < 2) return;
    const sorted = [...items].sort((a, b) => {
      // Prefer orders with OS number, more attachments, or evaluated state first as suggested primary
      const score = (o: ServiceOrder) =>
        (String(o.osOrcamento || '').trim() ? 4 : 0) +
        (String(o.osReprocesso || '').trim() ? 2 : 0) +
        (o.anexos?.length || 0) +
        (o.avaliado ? 2 : 0) +
        (o.pecasSelecionadas?.length || 0);
      return score(b) - score(a);
    });
    const pairSig = sorted.map((o) => o.id).sort().join('|');
    if (seenOrderPairs.has(pairSig)) return;
    seenOrderPairs.add(pairSig);
    groups.push({ key, reason, title, subtitle, orders: sorted });
  };

  // 1. Open orders sharing the same normalized RG (with or without OS number)
  const openByRg = new Map<string, ServiceOrder[]>();
  for (const o of orders) {
    if (!isWorkshopOrderOpen(o)) continue;
    const rgKey = normalizeOrderRgForLookup(o.rg);
    if (!rgKey) continue;
    const list = openByRg.get(rgKey) || [];
    list.push(o);
    openByRg.set(rgKey, list);
  }
  for (const [rgKey, list] of openByRg.entries()) {
    if (list.length > 1) {
      const displayRg = list.find((o) => o.rg?.trim())?.rg?.trim() || rgKey;
      registerGroup(
        `rg:${rgKey}`,
        'open_rg',
        `RG ${displayRg}`,
        `${list.length} chamados em aberto para o mesmo equipamento`,
        list
      );
    }
  }

  // 2. Duplicate OS Orçamento
  const byOrc = new Map<string, ServiceOrder[]>();
  for (const o of orders) {
    const orcKey = normalizeOrderKey(o.osOrcamento);
    if (!orcKey) continue;
    const list = byOrc.get(orcKey) || [];
    list.push(o);
    byOrc.set(orcKey, list);
  }
  for (const [orcKey, list] of byOrc.entries()) {
    if (list.length > 1) {
      registerGroup(
        `orc:${orcKey}`,
        'os_orcamento',
        `OS Orçamento ${orcKey}`,
        `${list.length} fichas com o mesmo número de OS Orçamento`,
        list
      );
    }
  }

  // 3. Duplicate OS Reprocesso
  const byRep = new Map<string, ServiceOrder[]>();
  for (const o of orders) {
    const repKey = normalizeOrderKey(o.osReprocesso);
    if (!repKey) continue;
    const list = byRep.get(repKey) || [];
    list.push(o);
    byRep.set(repKey, list);
  }
  for (const [repKey, list] of byRep.entries()) {
    if (list.length > 1) {
      registerGroup(
        `rep:${repKey}`,
        'os_reprocesso',
        `OS Reprocesso ${repKey}`,
        `${list.length} fichas com o mesmo número de OS Reprocesso`,
        list
      );
    }
  }

  return groups;
}

export function findOpenRgOsConflicts(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  if (!isWorkshopOrderOpen(candidate)) return [];
  const cleanRg = normalizeOrderRgForLookup(candidate.rg);
  const candidateHasOs = Boolean(
    String(candidate.osOrcamento || '').trim() ||
      String(candidate.osReprocesso || '').trim()
  );
  if (!cleanRg || !candidateHasOs) return [];

  return orders.filter((order) => {
    if (order.id === candidate.id) return false;
    if (!isWorkshopOrderOpen(order)) return false;
    const orderHasOs = Boolean(
      String(order.osOrcamento || '').trim() ||
        String(order.osReprocesso || '').trim()
    );
    if (!orderHasOs) return false;
    return normalizeOrderRgForLookup(order.rg) === cleanRg;
  });
}

export function findOpenRgWithoutOsCandidates(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  if (!isWorkshopOrderOpen(candidate)) return [];
  const cleanRg = normalizeOrderRgForLookup(candidate.rg);
  const candidateHasOs = Boolean(
    String(candidate.osOrcamento || '').trim() ||
      String(candidate.osReprocesso || '').trim()
  );
  if (!cleanRg || !candidateHasOs) return [];

  return orders.filter((order) => {
    if (order.id === candidate.id) return false;
    if (!isWorkshopOrderOpen(order)) return false;
    const orderHasOs = Boolean(
      String(order.osOrcamento || '').trim() ||
        String(order.osReprocesso || '').trim()
    );
    if (orderHasOs) return false;
    return normalizeOrderRgForLookup(order.rg) === cleanRg;
  });
}

export function orderRgsConflict(
  existing: ServiceOrder,
  incoming: ServiceOrder
): boolean {
  const existingRg = normalizeOrderRgForLookup(existing.rg);
  const incomingRg = normalizeOrderRgForLookup(incoming.rg);
  return Boolean(existingRg && incomingRg && existingRg !== incomingRg);
}

export function getOrderMergeConflicts(
  existing: ServiceOrder,
  incoming: ServiceOrder
): OrderMergeConflict[] {
  return mergeReviewFields.flatMap(({ field, label }) => {
    const existingValue = formatFieldValue(existing[field]);
    const incomingValue = formatFieldValue(incoming[field]);
    return existingValue && incomingValue && existingValue !== incomingValue
      ? [{ field, label, existingValue, incomingValue }]
      : [];
  });
}

function keepExistingOrFill<T extends string | undefined>(
  existing: T,
  incoming: T
): T {
  return existing?.trim() ? existing : incoming;
}

function uniqueValues(existing: string[] | undefined, incoming: string[] | undefined): string[] {
  return [...new Set([...(existing || []), ...(incoming || [])])];
}

export function mergeOrdersWithChoices(
  primary: ServiceOrder,
  secondary: ServiceOrder,
  fieldChoices: Partial<Record<keyof ServiceOrder, 'primary' | 'secondary'>>,
  at: string,
  userName: string
): ServiceOrder {
  if (orderRgsConflict(primary, secondary)) {
    throw new Error('Não é possível unificar OS com RGs diferentes.');
  }

  const pickStr = <K extends keyof ServiceOrder>(field: K): string => {
    const choice = fieldChoices[field];
    const pVal = String(primary[field] ?? '').trim();
    const sVal = String(secondary[field] ?? '').trim();
    if (choice === 'secondary' && sVal) return sVal;
    if (choice === 'primary' && pVal) return pVal;
    return pVal || sVal;
  };

  const mergedParts = uniqueValues(primary.pecasSelecionadas, secondary.pecasSelecionadas);
  const mergedQuantities: Record<string, number> = {
    ...(secondary.pecasQuantidades || {}),
    ...(primary.pecasQuantidades || {}),
  };
  const mergedAnexosMap = new Map<string, NonNullable<ServiceOrder['anexos']>[number]>();
  const parseTs = (iso?: string) => {
    const ms = iso ? Date.parse(iso) : 0;
    return Number.isFinite(ms) ? ms : 0;
  };
  for (const a of secondary.anexos || []) mergedAnexosMap.set(a.slot, a);
  for (const a of primary.anexos || []) {
    const prev = mergedAnexosMap.get(a.slot);
    if (!prev || parseTs(a.uploadedAt) >= parseTs(prev.uploadedAt)) {
      mergedAnexosMap.set(a.slot, a);
    }
  }

  const combinedHistory = [
    ...(primary.historico || []),
    ...(secondary.historico || []).map((h) => ({
      ...h,
      detail: h.detail ? `[Origem unificada] ${h.detail}` : '[Origem unificada]',
    })),
    {
      at,
      action: `Chamados unificados por ${userName}`,
      detail: `Duplicata ${secondary.osOrcamento || secondary.rg || secondary.id} incorporada nesta OS.`,
    },
  ];

  const merged: ServiceOrder = {
    ...secondary,
    ...primary,
    id: primary.id,
    dataAvaliacao: pickStr('dataAvaliacao'),
    dataFinalizacao: pickStr('dataFinalizacao'),
    cdd: pickStr('cdd'),
    osOrcamento: pickStr('osOrcamento'),
    osReprocesso: pickStr('osReprocesso'),
    rg: pickStr('rg'),
    marca: pickStr('marca'),
    modelo: pickStr('modelo'),
    parecerTecnico: pickStr('parecerTecnico'),
    statusChecklist: pickStr('statusChecklist'),
    statusOS: pickStr('statusOS'),
    pecasObservacao: pickStr('pecasObservacao'),
    referenciaAmbev: pickStr('referenciaAmbev'),
    pecasSelecionadas: mergedParts,
    pecasQuantidades: mergedQuantities,
    resumoPecas: pickStr('resumoPecas'),
    observacoes: pickStr('observacoes'),
    situacaoAtual: pickStr('situacaoAtual'),
    tecnicoResponsavel: pickStr('tecnicoResponsavel'),
    checklistTecnico: uniqueValues(primary.checklistTecnico, secondary.checklistTecnico),
    temperaturaFinal: pickStr('temperaturaFinal'),
    estoqueBaixado: uniqueValues(primary.estoqueBaixado, secondary.estoqueBaixado),
    stockOrigin: primary.stockOrigin ?? secondary.stockOrigin,
    stockCondicao: pickStr('stockCondicao'),
    avaliado: Boolean(primary.avaliado || secondary.avaliado),
    avaliadoPor: keepExistingOrFill(primary.avaliadoPor, secondary.avaliadoPor),
    avaliadoEm: keepExistingOrFill(primary.avaliadoEm, secondary.avaliadoEm),
    anexos: Array.from(mergedAnexosMap.values()),
    historico: combinedHistory,
  };
  delete merged.integratedSources;
  return merged;
}

export function mergeDuplicateOrder(
  existing: ServiceOrder,
  incoming: ServiceOrder,
  at: string,
  userName: string
): ServiceOrder {
  if (orderRgsConflict(existing, incoming)) {
    throw new Error('Não é possível integrar OS com RGs diferentes.');
  }

  const merged: ServiceOrder = {
    ...incoming,
    ...existing,
    dataAvaliacao: keepExistingOrFill(existing.dataAvaliacao, incoming.dataAvaliacao),
    dataFinalizacao: keepExistingOrFill(existing.dataFinalizacao, incoming.dataFinalizacao),
    cdd: keepExistingOrFill(existing.cdd, incoming.cdd),
    osOrcamento: keepExistingOrFill(existing.osOrcamento, incoming.osOrcamento),
    osReprocesso: keepExistingOrFill(existing.osReprocesso, incoming.osReprocesso),
    rg: keepExistingOrFill(existing.rg, incoming.rg),
    marca: keepExistingOrFill(existing.marca, incoming.marca),
    modelo: keepExistingOrFill(existing.modelo, incoming.modelo),
    parecerTecnico: keepExistingOrFill(existing.parecerTecnico, incoming.parecerTecnico),
    statusChecklist: keepExistingOrFill(existing.statusChecklist, incoming.statusChecklist),
    statusOS: keepExistingOrFill(existing.statusOS, incoming.statusOS),
    pecasObservacao: keepExistingOrFill(existing.pecasObservacao, incoming.pecasObservacao),
    referenciaAmbev: keepExistingOrFill(existing.referenciaAmbev, incoming.referenciaAmbev),
    pecasSelecionadas: uniqueValues(existing.pecasSelecionadas, incoming.pecasSelecionadas),
    resumoPecas: keepExistingOrFill(existing.resumoPecas, incoming.resumoPecas),
    observacoes: keepExistingOrFill(existing.observacoes, incoming.observacoes),
    situacaoAtual: keepExistingOrFill(existing.situacaoAtual, incoming.situacaoAtual),
    tecnicoResponsavel: keepExistingOrFill(existing.tecnicoResponsavel, incoming.tecnicoResponsavel),
    checklistTecnico: uniqueValues(existing.checklistTecnico, incoming.checklistTecnico),
    temperaturaFinal: keepExistingOrFill(existing.temperaturaFinal, incoming.temperaturaFinal),
    estoqueBaixado: uniqueValues(existing.estoqueBaixado, incoming.estoqueBaixado),
    stockOrigin: existing.stockOrigin ?? incoming.stockOrigin,
    stockCondicao: keepExistingOrFill(existing.stockCondicao, incoming.stockCondicao),
    anexos: (() => {
      const map = new Map<string, any>();
      for (const a of incoming.anexos || []) map.set(a.slot, a);
      for (const a of existing.anexos || []) map.set(a.slot, a);
      return Array.from(map.values());
    })(),
    historico: [
      ...(existing.historico || []),
      { at, action: `OS duplicada integrada por ${userName}`, detail: `Registro de origem ${incoming.id} preservado.` },
    ],
    integratedSources: [...(existing.integratedSources || []), incoming],
  };

  return merged;
}

export function removeOrdersAndRestoreSources(
  orders: ServiceOrder[],
  orderIds: Set<string>
): ServiceOrder[] {
  const removedOrders = orders.filter((order) => orderIds.has(order.id));
  const remainingOrders = orders.filter((order) => !orderIds.has(order.id));
  const remainingIds = new Set(remainingOrders.map((order) => order.id));
  const restoredSources = removedOrders
    .flatMap((order) => order.integratedSources || [])
    .filter((source) => {
      if (remainingIds.has(source.id)) return false;
      remainingIds.add(source.id);
      return true;
    });

  return [...remainingOrders, ...restoredSources];
}
