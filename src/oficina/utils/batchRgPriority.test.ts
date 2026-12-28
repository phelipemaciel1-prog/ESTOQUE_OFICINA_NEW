import test from 'node:test';
import assert from 'node:assert/strict';
import type { ServiceOrder } from '../types.ts';
import type { StockMaintenanceEquipment } from './networkSync.ts';
import {
  applyBatchRgPriorityPlan,
  buildBatchRgPriorityPlan,
  formatGenericOsNumber,
  getNextGenericOsStartNumber,
  parseBatchRgInput,
  sanitizeBatchRgToken,
} from './batchRgPriority.ts';

function makeOrder(overrides: Partial<ServiceOrder> = {}): ServiceOrder {
  return {
    id: overrides.id || 'os-1',
    dataAvaliacao: '22/12/2026',
    dataFinalizacao: '',
    cdd: 'CDD SP',
    osOrcamento: '123456',
    rg: '100200',
    marca: 'METALFRIO',
    modelo: 'VN50',
    parecerTecnico: 'TROCA DE TERMOSTATO',
    statusChecklist: 'PENDENTE',
    osReprocesso: '',
    statusOS: 'EM ANDAMENTO',
    pecasObservacao: 'Manter observação original',
    pecasSelecionadas: ['TERMOSTATO'],
    resumoPecas: '1x TERMOSTATO',
    situacaoAtual: 'AGUARDANDO PEÇA',
    anexos: [],
    referenciaAmbev: '',
    observacoes: 'Observação importante do ADM',
    historico: [{ at: '20/12/2026 09:00', action: 'OS criada' }],
    ...overrides,
  };
}

test('sanitizeBatchRgToken removes leading apostrophe, crase, acute accent, smart quotes and RG prefix', () => {
  assert.deepEqual(sanitizeBatchRgToken("'123456"), {
    cleaned: '123456',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeBatchRgToken('`987654'), {
    cleaned: '987654',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeBatchRgToken('´004567'), {
    cleaned: '004567',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeBatchRgToken("RG: '555666"), {
    cleaned: '555666',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeBatchRgToken('‘777888’'), {
    cleaned: '777888',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeBatchRgToken('333444'), {
    cleaned: '333444',
    strippedPrefix: false,
  });
});

test('parseBatchRgInput splits multi-format lists, strips prefixes, ignores headers, and deduplicates', () => {
  const input = [
    'RG',
    "'100200",
    '`100200',
    '´200300; 300400, "400500"',
    "RG: '500600",
    'EQUIPAMENTO',
    '  ',
  ].join('\n');

  const parsed = parseBatchRgInput(input);
  assert.deepEqual(
    parsed.entries.map((e) => e.cleaned),
    ['100200', '200300', '300400', '400500', '500600']
  );
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.ignoredCount, 2); // RG + EQUIPAMENTO
  assert.equal(parsed.entries[0].strippedPrefix, true);
  assert.equal(parsed.entries[2].strippedPrefix, false);
});

test('getNextGenericOsStartNumber inspects both open and completed orders to avoid GEN collisions', () => {
  assert.equal(getNextGenericOsStartNumber([]), 1);
  assert.equal(formatGenericOsNumber(1), 'GEN0001');

  const existing = [
    makeOrder({ id: 'o1', osOrcamento: 'GEN0004', concluidoManual: false }),
    makeOrder({ id: 'o2', osOrcamento: 'GEN0012', concluidoManual: true, situacaoAtual: 'CONCLUÍDO' }),
    makeOrder({ id: 'o3', osOrcamento: '998877' }),
  ];
  assert.equal(getNextGenericOsStartNumber(existing), 13);
  assert.equal(formatGenericOsNumber(13), 'GEN0013');
});

test('buildBatchRgPriorityPlan and applyBatchRgPriorityPlan preserve existing orders without data loss and generate sequential GENxxxx', () => {
  const existingOpenWithOs = makeOrder({
    id: 'os-existing-1',
    rg: '100200',
    osOrcamento: 'OS-REAL-99',
    situacaoAtual: 'AGUARDANDO PEÇA',
    statusOS: 'EM ANDAMENTO',
    parecerTecnico: 'DIAGNOSTICO PRESERVADO',
    observacoes: 'NAO APAGAR',
  });
  const existingOpenWithoutOs = makeOrder({
    id: 'os-existing-2',
    rg: '100201',
    osOrcamento: '',
    situacaoAtual: 'EM ANÁLISE',
    statusOS: 'ABERTA',
    parecerTecnico: 'PARECER EXISTENTE',
  });
  const unrelatedCompleted = makeOrder({
    id: 'os-done-1',
    rg: '999999',
    osOrcamento: 'GEN0007',
    concluidoManual: true,
    situacaoAtual: 'CONCLUÍDO',
  });

  const stockMaintenance: StockMaintenanceEquipment[] = [
    {
      rg: '200300',
      modelo: 'VR19',
      cdd: 'CDD GUARULHOS',
      logomarca: 'BRAHMA',
      etiqueta: 'ETQ-1',
      status: 'MANUTENÇÃO',
      condicao: 'MANUTENÇÃO',
      os: '',
      data_estoque: '18/12/2026',
    },
  ];

  const existingOrders = [existingOpenWithOs, existingOpenWithoutOs, unrelatedCompleted];

  const plan = buildBatchRgPriorityPlan({
    rawText: "'100200\n`100201\n´200300\n'300400",
    existingOrders,
    stockMaintenance,
  });

  assert.equal(plan.items.length, 4);
  assert.equal(plan.updateExistingCount, 2);
  assert.equal(plan.createFromStockCount, 1);
  assert.equal(plan.createNewCount, 1);
  assert.equal(plan.generatedOsCount, 3); // 100201 (blank OS), 200300 (stock), 300400 (new)

  assert.equal(plan.items[0].assignedOs, 'OS-REAL-99');
  assert.equal(plan.items[0].generatedGenericOs, false);
  assert.equal(plan.items[1].assignedOs, 'GEN0008');
  assert.equal(plan.items[2].assignedOs, 'GEN0009');
  assert.equal(plan.items[3].assignedOs, 'GEN0010');

  const applied = applyBatchRgPriorityPlan({
    existingOrders,
    plan,
    dayIso: '2026-12-22',
    mode: 'PRIORIDADE',
    chosenUser: {
      id: 7,
      username: 'carlos',
      full_name: 'Carlos Técnico',
      role: 'TECNICO',
    },
    obs: 'Urgente para expedição',
    actorName: 'ADM Master',
    stamp: '22/12/2026 10:15',
    todayBr: '22/12/2026',
    baseTimestamp: 1700000000000,
  });

  assert.equal(applied.updatedCount, 2);
  assert.equal(applied.createdCount, 2);
  assert.deepEqual(applied.generatedOsNumbers, ['GEN0008', 'GEN0009', 'GEN0010']);
  // Zero deletions: 3 existing + 2 newly created = 5 total
  assert.equal(applied.nextOrders.length, 5);

  // Verify unrelated completed order is 100% untouched
  const keptDone = applied.nextOrders.find((o) => o.id === 'os-done-1');
  assert.ok(keptDone);
  assert.equal(keptDone.concluidoManual, true);
  assert.equal(keptDone.osOrcamento, 'GEN0007');

  // Verify existing open OS kept its original OS number, situacaoAtual, statusOS, parecerTecnico, observacoes
  const updated1 = applied.nextOrders.find((o) => o.id === 'os-existing-1');
  assert.ok(updated1);
  assert.equal(updated1.osOrcamento, 'OS-REAL-99');
  assert.equal(updated1.situacaoAtual, 'AGUARDANDO PEÇA');
  assert.equal(updated1.statusOS, 'EM ANDAMENTO');
  assert.equal(updated1.parecerTecnico, 'DIAGNOSTICO PRESERVADO');
  assert.equal(updated1.observacoes, 'NAO APAGAR');
  assert.equal(updated1.prioridadeDiaData, '2026-12-22');
  assert.equal(updated1.prioridadeTecnico, true);
  assert.equal(updated1.prioridadeTecnicoSelo, 'PRIORIDADE');
  assert.equal(updated1.prioridadeTecnicoNome, 'Carlos Técnico');
  assert.equal(updated1.autorizadoTecnico, true);
  assert.equal(updated1.prioridadeTecnicoObs, 'Urgente para expedição');

  // Verify existing open OS with blank OS got GEN0008 without losing situacaoAtual/statusOS
  const updated2 = applied.nextOrders.find((o) => o.id === 'os-existing-2');
  assert.ok(updated2);
  assert.equal(updated2.osOrcamento, 'GEN0008');
  assert.equal(updated2.situacaoAtual, 'EM ANÁLISE');
  assert.equal(updated2.statusOS, 'ABERTA');
  assert.equal(updated2.parecerTecnico, 'PARECER EXISTENTE');

  // Verify created from stock got stock details + GEN0009
  const createdStock = applied.nextOrders.find((o) => o.rg === '200300');
  assert.ok(createdStock);
  assert.equal(createdStock.osOrcamento, 'GEN0009');
  assert.equal(createdStock.marca, 'BRAHMA');
  assert.equal(createdStock.modelo, 'VR19');
  assert.equal(createdStock.cdd, 'CDD GUARULHOS');
  assert.equal(createdStock.prioridadeDiaData, '2026-12-22');
  assert.equal(createdStock.prioridadeTecnico, true);
  assert.equal(createdStock.autorizadoTecnico, true);

  // Verify brand-new RG created clean OS with GEN0010
  const createdNew = applied.nextOrders.find((o) => o.rg === '300400');
  assert.ok(createdNew);
  assert.equal(createdNew.osOrcamento, 'GEN0010');
  assert.equal(createdNew.prioridadeDiaData, '2026-12-22');
  assert.equal(createdNew.prioridadeTecnico, true);
  assert.equal(createdNew.autorizadoTecnico, true);
});

test('applyBatchRgPriorityPlan with intent BLOCK blocks existing and new RGs into Bloqueados tab without losing existing fields', () => {
  const existingOpen = makeOrder({
    id: 'os-open-block-1',
    rg: '777888',
    osOrcamento: 'OS-777',
    situacaoAtual: 'EM ANÁLISE',
    statusOS: 'EM ANDAMENTO',
    parecerTecnico: 'MANTER PARECER',
    observacoes: 'NAO APAGAR OBS',
    prioridadeTecnico: true,
    prioridadeDiaData: '2026-12-28',
    autorizadoTecnico: true,
  });

  const plan = buildBatchRgPriorityPlan({
    rawText: "'777888\n`999111",
    existingOrders: [existingOpen],
    stockMaintenance: [],
  });

  const blockedResult = applyBatchRgPriorityPlan({
    existingOrders: [existingOpen],
    plan,
    intent: 'BLOCK',
    blockReason: 'Equipamento retido pela diretoria',
    dayIso: '',
    mode: 'AGENDA',
    actorName: 'ADM Master',
    stamp: '28/12/2026 09:30',
    todayBr: '28/12/2026',
    baseTimestamp: 1700000100000,
  });

  assert.equal(blockedResult.updatedCount, 1);
  assert.equal(blockedResult.createdCount, 1);
  assert.equal(blockedResult.nextOrders.length, 2);
  assert.deepEqual(blockedResult.generatedOsNumbers, ['GEN0001']);

  const blockedExisting = blockedResult.nextOrders.find((o) => o.id === 'os-open-block-1');
  assert.ok(blockedExisting);
  assert.equal(blockedExisting.bloqueado, true);
  assert.equal(blockedExisting.bloqueadoMotivo, 'Equipamento retido pela diretoria');
  assert.equal(blockedExisting.bloqueadoPor, 'ADM Master');
  assert.equal(blockedExisting.pinnedTabId, 'segregated');
  assert.equal(blockedExisting.autorizadoTecnico, false);
  assert.equal(blockedExisting.prioridadeTecnico, false);
  assert.equal(blockedExisting.prioridadeDiaData, '');
  // Preserved existing fields untouched
  assert.equal(blockedExisting.osOrcamento, 'OS-777');
  assert.equal(blockedExisting.situacaoAtual, 'EM ANÁLISE');
  assert.equal(blockedExisting.statusOS, 'EM ANDAMENTO');
  assert.equal(blockedExisting.parecerTecnico, 'MANTER PARECER');
  assert.equal(blockedExisting.observacoes, 'NAO APAGAR OBS');

  const blockedNew = blockedResult.nextOrders.find((o) => o.rg === '999111');
  assert.ok(blockedNew);
  assert.equal(blockedNew.osOrcamento, 'GEN0001');
  assert.equal(blockedNew.bloqueado, true);
  assert.equal(blockedNew.bloqueadoMotivo, 'Equipamento retido pela diretoria');
  assert.equal(blockedNew.pinnedTabId, 'segregated');
  assert.equal(blockedNew.autorizadoTecnico, false);
});
