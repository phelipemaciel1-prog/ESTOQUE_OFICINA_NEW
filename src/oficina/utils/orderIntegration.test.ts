import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getOficinaKanbanColumn,
  getOrderBallOwner,
  getOrderReadinessChecklist,
  getUnreadNotesCountForSide,
  type ServiceOrder,
} from '../types';
import {
  findAllOficinaDuplicateGroups,
  findOpenRgOrders,
  findOpenRgOsConflicts,
  findOpenRgWithoutOsCandidates,
  findOrderBudgetDuplicates,
  findOrderDuplicateCandidates,
  getWorkshopOrderRgs,
  getOrderMergeConflicts,
  isWorkshopOrderOpen,
  mergeDuplicateOrder,
  mergeOrdersWithChoices,
  normalizeOrderRgForLookup,
  orderRgsConflict,
  removeOrdersAndRestoreSources,
} from './orderIntegration';
import { getStockOrderFields } from './stockOrderFields';
import { normalizeOrderRecord } from './storageMigration';

function order(overrides: Partial<ServiceOrder> = {}): ServiceOrder {
  return {
    id: 'existing',
    dataAvaliacao: '01/12/2026',
    dataFinalizacao: '',
    cdd: 'CDD A',
    osOrcamento: 'OS-100',
    osReprocesso: '',
    rg: 'RG-1',
    marca: 'Marca antiga',
    modelo: 'Modelo',
    parecerTecnico: '',
    statusChecklist: '',
    statusOS: 'ABERTA / ENTRADA',
    pecasObservacao: '',
    referenciaAmbev: '',
    pecasSelecionadas: [],
    resumoPecas: '',
    observacoes: '',
    situacaoAtual: 'EM ABERTO',
    anexos: [],
    historico: [],
    ...overrides,
  };
}

test('matches duplicate budget numbers without matching orders by RG alone', () => {
  const sameBudgetNumber = order({ id: 'other', osOrcamento: ' os-100 ' });
  const sameRgDifferentBudget = order({ id: 'different', osOrcamento: 'OS-101' });

  assert.deepEqual(
    findOrderBudgetDuplicates([sameBudgetNumber, sameRgDifferentBudget], order()),
    [sameBudgetNumber]
  );
});

test('blocks integration only when both non-empty normalized RGs disagree', () => {
  assert.equal(orderRgsConflict(order({ rg: ' rg-1 ' }), order({ id: 'incoming', rg: 'RG-1' })), false);
  assert.equal(orderRgsConflict(order(), order({ id: 'incoming', rg: '' })), false);
  assert.equal(orderRgsConflict(order(), order({ id: 'incoming', rg: 'RG-2' })), true);
});

test('matches stock and workshop RGs when formatting separators differ', () => {
  assert.equal(normalizeOrderRgForLookup(' rg-123.45 '), normalizeOrderRgForLookup('RG 12345'));
  assert.equal(normalizeOrderRgForLookup('RG-001'), 'RG001');
  assert.equal(normalizeOrderRgForLookup(''), '');
});

test('completed workshop status always removes the stock marker, including plural labels', () => {
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUIDO', statusOS: 'EM EXECUÇÃO / REPARO' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUIDO', statusOS: 'ENCERRADA' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'EM REPARO', statusOS: 'CONCLUÍDOS NA OFICINA' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'OK', statusOS: 'AGUARDANDO PEÇAS' })), true);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'PRONTO PARA RETIRADA', statusOS: 'OK' })), true);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUÍDA' })), false);
});

test('marks RGs for active workshop orders with a budget or reprocess number', () => {
  const marked = getWorkshopOrderRgs([
    order({ id: 'budget', rg: 'RG-100', osOrcamento: 'ORC-1', osReprocesso: '' }),
    order({ id: 'reprocess', rg: 'RG.200', osOrcamento: '', osReprocesso: 'REP-2' }),
    order({ id: 'no-number', rg: 'RG-300', osOrcamento: '', osReprocesso: '' }),
    order({ id: 'completed', rg: 'RG-400', osOrcamento: 'ORC-4', situacaoAtual: 'CONCLUÍDO', statusOS: '' }),
    order({ id: 'stale-progress', rg: 'RG-500', osOrcamento: 'ORC-5', situacaoAtual: 'CONCLUÍDO', statusOS: 'EM EXECUÇÃO' }),
    order({ id: 'completed-plural', rg: 'RG-600', osOrcamento: 'ORC-6', statusOS: 'CONCLUÍDOS' }),
  ]);

  assert.deepEqual([...marked], ['RG100', 'RG200']);
});

test('recognizes imported accented OS headings when scanning existing workshop orders', () => {
  const importedOrder = normalizeOrderRecord(
    { ID: 'imported', RG: 'RG-987', 'OS Orçamento': 987 },
    0
  );

  assert.equal(importedOrder.osOrcamento, '987');
  assert.deepEqual([...getWorkshopOrderRgs([importedOrder])], ['RG987']);
});

test('previews conflicts and preserves the full source record while filling empty fields', () => {
  const source = order({
    id: 'source',
    cdd: 'CDD B',
    marca: 'Marca nova',
    osReprocesso: 'RP-4',
    pecasSelecionadas: ['Compressor'],
    anexos: [{ slot: 'EQUIP', fileName: 'foto.jpg', originalName: 'foto.jpg', mimeType: 'image/jpeg', size: 12, uploadedAt: 'agora' }],
    historico: [{ at: 'ontem', action: 'Entrada na Oficina' }],
    observacoes: 'Observação da origem',
  });
  const existing = order();

  assert.deepEqual(getOrderMergeConflicts(existing, source).map((field) => field.label), [
    'CDD',
    'Marca',
  ]);
  const merged = mergeDuplicateOrder(existing, source, 'hoje', 'Operador');

  assert.equal(merged.id, existing.id);
  assert.equal(merged.cdd, 'CDD A');
  assert.equal(merged.marca, 'Marca antiga');
  assert.equal(merged.osReprocesso, 'RP-4');
  assert.equal(merged.observacoes, 'Observação da origem');
  assert.deepEqual(merged.pecasSelecionadas, ['Compressor']);
  assert.deepEqual(merged.anexos, source.anexos);
  assert.deepEqual(merged.integratedSources, [source]);
  assert.deepEqual(merged.integratedSources?.[0].historico, source.historico);
  assert.deepEqual(merged.integratedSources?.[0].anexos, source.anexos);
  assert.deepEqual(existing.historico, []);
  assert.throws(
    () => mergeDuplicateOrder(existing, order({ id: 'wrong-rg', rg: 'RG-2' }), 'hoje', 'Operador'),
    /RGs diferentes/
  );
});

test('restores integrated originals when the primary OS is removed', () => {
  const original = order({ id: 'source', anexos: [{ slot: 'RG', fileName: 'rg.pdf', originalName: 'rg.pdf', mimeType: 'application/pdf', size: 20, uploadedAt: 'agora' }] });
  const primary = order({ integratedSources: [original] });

  assert.deepEqual(removeOrdersAndRestoreSources([primary], new Set([primary.id])), [original]);
});

test('copies stock equipment details without importing its budget OS number', () => {
  const fields = getStockOrderFields({
    rg: 'RG-1',
    cdd: 'CDD A',
    logomarca: 'Marca',
    modelo: 'Modelo',
    etiqueta: 'Etiqueta-1',
    patrimonio: 'Patrimônio-1',
    tag_comment: 'Em manutenção',
    condicao: 'Em manutenção',
    os: 'ORCAMENTO-123',
  });

  assert.equal(fields.osOrcamento, '');
  assert.equal(fields.rg, 'RG-1');
  assert.equal(fields.cdd, 'CDD A');
  assert.equal(fields.marca, 'Marca');
  assert.equal(fields.modelo, 'Modelo');
  assert.equal(fields.referenciaAmbev, 'Etiqueta-1');
  assert.equal(fields.observacoes, '[Estoque] Em manutenção');
  assert.equal(fields.stockOrigin, true);
});

test('blocks duplicate open RG with budget or reprocess OS unless previous OS is concluded', () => {
  const openWithOrc = order({ id: 'open-orc', rg: 'RG-555', osOrcamento: 'ORC-1', osReprocesso: '' });
  const openWithRep = order({ id: 'open-rep', rg: 'RG-666', osOrcamento: '', osReprocesso: 'REP-2' });
  const concluded = order({
    id: 'done-orc',
    rg: 'RG-777',
    osOrcamento: 'ORC-3',
    concluidoManual: true,
    situacaoAtual: 'CONCLUIDO',
  });
  const openWithoutOs = order({ id: 'open-empty', rg: 'RG-888', osOrcamento: '', osReprocesso: '' });
  const pool = [openWithOrc, openWithRep, concluded, openWithoutOs];

  assert.deepEqual(
    findOpenRgOsConflicts(pool, order({ id: 'new-1', rg: 'RG 555', osOrcamento: 'ORC-99' })),
    [openWithOrc]
  );
  assert.deepEqual(
    findOpenRgOsConflicts(pool, order({ id: 'new-2', rg: 'rg.666', osOrcamento: '', osReprocesso: 'REP-99' })),
    [openWithRep]
  );
  assert.deepEqual(
    findOpenRgOsConflicts(pool, order({ id: 'new-3', rg: 'RG-777', osOrcamento: 'ORC-100' })),
    []
  );
  assert.deepEqual(
    findOpenRgOsConflicts(pool, order({ id: 'new-4', rg: 'RG-888', osOrcamento: 'ORC-101' })),
    []
  );
  assert.deepEqual(
    findOpenRgWithoutOsCandidates(pool, order({ id: 'new-4', rg: 'RG 888', osOrcamento: 'ORC-101' })),
    [openWithoutOs]
  );
});

test('unified duplicate rule catches open RGs even without OS numbers and groups existing duplicates', () => {
  const openNoOs1 = order({ id: 'a1', rg: '2210-2073-4', osOrcamento: '', osReprocesso: '' });
  const openNoOs2 = order({ id: 'a2', rg: '221020734', osOrcamento: '', osReprocesso: '' });
  const concluded = order({ id: 'done', rg: '2210-2073-4', osOrcamento: 'OS-1', concluidoManual: true });

  assert.deepEqual(
    findOpenRgOrders([openNoOs1, concluded], openNoOs2),
    [openNoOs1]
  );

  const dupResult = findOrderDuplicateCandidates([openNoOs1, concluded], openNoOs2);
  assert.equal(dupResult.reason, 'open_rg');
  assert.deepEqual(dupResult.candidates, [openNoOs1]);

  const groups = findAllOficinaDuplicateGroups([openNoOs1, openNoOs2, concluded]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].reason, 'open_rg');
  assert.equal(groups[0].orders.length, 2);
});

test('mergeOrdersWithChoices respects field choices and removes integratedSources', () => {
  const primary = order({
    id: 'p1',
    rg: 'RG-10',
    cdd: 'CDD A',
    osOrcamento: '',
    tecnicoResponsavel: 'Carlos',
    anexos: [{ slot: 'RG', fileName: 'rg.jpg', originalName: 'rg.jpg', mimeType: 'image/jpeg', size: 10, uploadedAt: 'agora' }],
  });
  const secondary = order({
    id: 's1',
    rg: 'RG 10',
    cdd: 'CDD B',
    osOrcamento: 'OS-777',
    tecnicoResponsavel: 'João',
    anexos: [{ slot: 'EQUIP', fileName: 'eq.jpg', originalName: 'eq.jpg', mimeType: 'image/jpeg', size: 12, uploadedAt: 'agora' }],
  });

  const merged = mergeOrdersWithChoices(
    primary,
    secondary,
    { cdd: 'secondary', tecnicoResponsavel: 'primary' },
    '16/12/2026 10:00',
    'Admin'
  );

  assert.equal(merged.id, 'p1');
  assert.equal(merged.cdd, 'CDD B');
  assert.equal(merged.osOrcamento, 'OS-777');
  assert.equal(merged.tecnicoResponsavel, 'Carlos');
  assert.equal(merged.anexos?.length, 2);
  assert.equal('integratedSources' in merged, false);
});

test('Kanban columns and ball-owner map all 5 Oficina stages accurately', () => {
  const entrada = order({
    parecerTecnico: '',
    osOrcamento: '',
    situacaoAtual: 'PENDENTE',
    avaliado: false,
  });
  assert.equal(getOficinaKanbanColumn(entrada), 'ENTRADA');
  assert.equal(getOrderBallOwner(entrada), 'TECH');

  const avaliadaSemOs = order({
    parecerTecnico: 'TROCA DE COMPRESSOR',
    avaliado: true,
    osOrcamento: '',
    situacaoAtual: 'PENDENTE',
  });
  assert.equal(getOficinaKanbanColumn(avaliadaSemOs), 'AVALIADA_OS');
  assert.equal(getOrderBallOwner(avaliadaSemOs), 'OFFICE');

  const paradaPeca = order({
    osOrcamento: 'OS-321',
    situacaoAtual: 'AGUARDANDO PEÇA',
    motivoParada: 'PECA',
    motivoParadaPecaNome: 'Compressor R134a',
  });
  assert.equal(getOficinaKanbanColumn(paradaPeca), 'PARADA_PECA');
  assert.equal(getOrderBallOwner(paradaPeca), 'OFFICE');

  const emReparo = order({
    osOrcamento: 'OS-654',
    parecerTecnico: 'TROCA DE GAXETA',
    avaliado: true,
    situacaoAtual: 'EM CONSERTO',
  });
  assert.equal(getOficinaKanbanColumn(emReparo), 'EM_REPARO');
  assert.equal(getOrderBallOwner(emReparo), 'TECH');

  const conferencia = order({
    osOrcamento: 'OS-987',
    situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
    aguardandoConferenciaEm: '16/12/2026 10:00',
  });
  assert.equal(getOficinaKanbanColumn(conferencia), 'CONFERENCIA');
  assert.equal(getOrderBallOwner(conferencia), 'OFFICE');
});

test('getUnreadNotesCountForSide counts only unread notes from the opposite side', () => {
  const base = order({
    recados: [
      { id: 'n1', at: '16/12/2026 10:00', createdAtIso: '2026-12-16T10:00:00.000Z', authorName: 'Joao', authorRole: 'TECNICO', side: 'TECH', text: 'Preciso da gaxeta' },
      { id: 'n2', at: '16/12/2026 10:05', createdAtIso: '2026-12-16T10:05:00.000Z', authorName: 'Maria', authorRole: 'ADMINISTRADOR', side: 'OFFICE', text: 'Já separei' },
      { id: 'n3', at: '16/12/2026 10:10', createdAtIso: '2026-12-16T10:10:00.000Z', authorName: 'Joao', authorRole: 'TECNICO', side: 'TECH', text: 'Recebido!' },
    ],
    recadosLidosEscritorioEm: '2026-12-16T10:02:00.000Z',
    recadosLidosTecnicoEm: '',
  });
  assert.equal(getUnreadNotesCountForSide(base, 'OFFICE'), 1);
  assert.equal(getUnreadNotesCountForSide(base, 'TECH'), 1);

  const legacyWithoutNotes = order();
  assert.equal(getUnreadNotesCountForSide(legacyWithoutNotes, 'OFFICE'), 0);
  assert.equal(getUnreadNotesCountForSide(legacyWithoutNotes, 'TECH'), 0);
});

test('getOrderReadinessChecklist and normalizeOrderRecord preserve legacy & new workflow fields safely', () => {
  const readyOrder = order({
    parecerTecnico: 'TROCA DE TERMOSTATO',
    pecasSelecionadas: ['TERMOSTATO'],
    statusChecklist: 'CHECKLIST FEITO',
    temperaturaFinal: '-4°C',
    anexos: [
      { slot: 'EQUIP', fileName: 'eq.jpg', originalName: 'eq.jpg', mimeType: 'image/jpeg', size: 100, uploadedAt: '2026-12-16T10:00:00Z' },
      { slot: 'EQUIP_PRONTO', fileName: 'pronto.jpg', originalName: 'pronto.jpg', mimeType: 'image/jpeg', size: 100, uploadedAt: '2026-12-16T10:05:00Z' },
    ],
  });
  const readiness = getOrderReadinessChecklist(readyOrder);
  assert.equal(readiness.parecer, true);
  assert.equal(readiness.pecas, true);
  assert.equal(readiness.checklist, true);
  assert.equal(readiness.fotosCount, 2);
  assert.equal(readiness.temperatura, true);
  assert.equal(readiness.score, 5);

  // Legacy record without any new workflow fields normalizes with zero data loss
  const normalizedLegacy = normalizeOrderRecord({ id: 'legacy-1', rg: '7777-8888', osOrcamento: 'OS-100' }, 0);
  assert.equal(normalizedLegacy.id, 'legacy-1');
  assert.equal(normalizedLegacy.rg, '7777-8888');
  assert.deepEqual(normalizedLegacy.recados, []);
  assert.equal(normalizedLegacy.bancadaIniciadaEm, '');
  assert.equal(normalizedLegacy.pecaLiberadaNome, '');

  // New record with workflow fields preserves all of them intact
  const normalizedNew = normalizeOrderRecord(
    {
      id: 'new-1',
      rg: '9999-0000',
      recados: [{ id: 'r1', at: '16/12/2026 11:00', createdAtIso: '2026-12-16T11:00:00Z', authorName: 'Ana', authorRole: 'ADMINISTRADOR', side: 'OFFICE', text: 'Prioridade' }],
      bancadaIniciadaEm: '16/12/2026 11:05',
      bancadaIniciadaPor: 'Carlos',
      pecaLiberadaNome: 'Compressor',
      pecaLiberadaPor: 'Ana',
      pecaLiberadaEm: '16/12/2026 11:10',
    },
    0
  );
  assert.equal(normalizedNew.recados?.length, 1);
  assert.equal(normalizedNew.bancadaIniciadaPor, 'Carlos');
  assert.equal(normalizedNew.pecaLiberadaNome, 'Compressor');
});


