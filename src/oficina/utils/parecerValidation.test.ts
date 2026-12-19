import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CONFIG,
  formatIsoDateBr,
  getTechPrioritySealMeta,
  getWorkshopActionOwner,
  isOrderCheckedInOficina,
  isOrderCompleted,
  isOrderCorrectedByTechnician,
  isOrderNotEvaluatedInOficina,
  isOrderOverdueScheduled,
  isOrderPendingAdminReview,
  isOrderSegregatedInOficina,
  isOrderUrgentAdminAction,
  isParecerEmpty,
  isPriorityOfToday,
  isTechPriorityOrder,
  shiftIsoDateLocal,
  type ServiceOrder,
} from '../types.ts';
import { readSpreadsheetSheets } from '../../lib/excelSafe.ts';

test('isParecerEmpty blocks blank values and allows EM ANÁLISE or any filled parecer', () => {
  assert.equal(isParecerEmpty(''), true);
  assert.equal(isParecerEmpty('   '), true);
  assert.equal(isParecerEmpty(null), true);
  assert.equal(isParecerEmpty(undefined), true);
  assert.equal(isParecerEmpty('EM ANÁLISE'), false);
  assert.equal(isParecerEmpty('em analise'), false);
  assert.equal(isParecerEmpty('TROCA DE PEÇA'), false);
  assert.equal(DEFAULT_CONFIG.pareceres.includes('EM ANÁLISE'), true);
});

test('priority seals recognize URGENTE, PRIORIDADE, and ANALISE_ANTIGOS consistently', () => {
  const baseOrder = {
    id: 'os-1',
    rg: '12345',
    prioridadeTecnico: true,
    prioridadeTecnicoSelo: 'URGENTE',
    prioridade: 'URGENTE',
  } as unknown as ServiceOrder;
  assert.equal(isTechPriorityOrder(baseOrder), true);
  assert.equal(getTechPrioritySealMeta(baseOrder).value, 'URGENTE');

  const antigos = {
    ...baseOrder,
    prioridadeTecnicoSelo: 'ANALISE_ANTIGOS',
  } as unknown as ServiceOrder;
  assert.equal(isTechPriorityOrder(antigos), true);
  assert.equal(getTechPrioritySealMeta(antigos).value, 'ANALISE_ANTIGOS');
  assert.equal(getTechPrioritySealMeta(antigos).label.toUpperCase().includes('ANTIGO'), true);
});

test('excelSafe reads semicolon-delimited CSV with quoted cells cleanly', async () => {
  const csv = '\uFEFFRG;Modelo;Observação\n"12345-6";VN50R;"Troca de gaxeta; limpeza"\n';
  const buf = new TextEncoder().encode(csv).buffer;
  const sheets = await readSpreadsheetSheets(buf, 'import.csv');
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].rows.length, 2);
  assert.deepEqual(sheets[0].rows[0], ['RG', 'Modelo', 'Observação']);
  assert.deepEqual(sheets[0].rows[1], ['12345-6', 'VN50R', 'Troca de gaxeta; limpeza']);
});

test('shiftIsoDateLocal, formatIsoDateBr, and isPriorityOfToday handle date navigation cleanly', () => {
  assert.equal(shiftIsoDateLocal('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftIsoDateLocal('2026-01-01', -1), '2025-12-31');
  assert.equal(shiftIsoDateLocal('2026-03-01', -1), '2026-02-28');
  assert.equal(formatIsoDateBr('2026-12-19'), '19/12/2026');
  assert.equal(formatIsoDateBr(''), '');

  const scheduled = { id: 's1', rg: '999', prioridadeDiaData: '2026-12-20' } as unknown as ServiceOrder;
  assert.equal(isPriorityOfToday(scheduled, '2026-12-20'), true);
  assert.equal(isPriorityOfToday(scheduled, '2026-12-19'), false);
  assert.equal(isPriorityOfToday({ id: 's2', rg: '888' } as unknown as ServiceOrder, '2026-12-20'), false);
});

test('6-tab oficina queues partition every ServiceOrder into exactly one bucket', () => {
  const mk = (overrides: Partial<ServiceOrder>): ServiceOrder =>
    ({
      id: 'os-x',
      rg: '22000001',
      dataAvaliacao: '19/12/2026',
      cdd: 'CDD 1',
      osOrcamento: '',
      osReprocesso: '',
      marca: 'BRAHMA',
      modelo: 'VN50',
      parecerTecnico: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      situacaoAtual: 'PENDENTE',
      statusOS: 'EM ABERTO',
      observacoes: '',
      ...overrides,
    }) as ServiceOrder;

  const cases: Array<{ name: string; order: ServiceOrder; expected: string }> = [
    { name: 'brand new open OS', order: mk({}), expected: 'not_evaluated' },
    { name: 'touched/evaluated OS', order: mk({ avaliado: true, parecerTecnico: 'HIGIENIZAÇÃO' }), expected: 'to_check' },
    { name: 'awaiting conference', order: mk({ aguardandoConferenciaEm: '19/12/2026 10:00' }), expected: 'to_check' },
    { name: 'open release request', order: mk({ solicitacaoAbertura: true }), expected: 'to_check' },
    { name: 'part swap approval', order: mk({ trocaPecaAprovacaoStatus: 'AGUARDANDO_ADM' }), expected: 'to_check' },
    { name: 'returned to ADM', order: mk({ devolvidoAoAdm: true }), expected: 'to_check' },
    { name: 'checked by ADM', order: mk({ conferido: true }), expected: 'checked' },
    { name: 'blocked OS', order: mk({ bloqueado: true, avaliado: true }), expected: 'segregated' },
    { name: 'legacy evaluation OS', order: mk({ avaliacaoAntiga: true }), expected: 'segregated' },
    { name: 'completed OS', order: mk({ concluidoManual: true, conferido: true }), expected: 'completed' },
  ];

  for (const c of cases) {
    const matches: string[] = [];
    if (isOrderNotEvaluatedInOficina(c.order)) matches.push('not_evaluated');
    if (isOrderPendingAdminReview(c.order)) matches.push('to_check');
    if (isOrderCheckedInOficina(c.order)) matches.push('checked');
    if (isOrderSegregatedInOficina(c.order)) matches.push('segregated');
    if (isOrderCompleted(c.order)) matches.push('completed');
    assert.deepEqual(matches, [c.expected], `Failed bucket for ${c.name}`);
  }
});

test('workflow helpers distinguish urgent ADM actions, corrected returns, overdue schedules, and action owner', () => {
  const mk = (overrides: Partial<ServiceOrder>): ServiceOrder =>
    ({
      id: 'os-w',
      rg: '22000099',
      dataAvaliacao: '19/12/2026',
      cdd: 'CDD 1',
      osOrcamento: '',
      osReprocesso: '',
      marca: 'BRAHMA',
      modelo: 'VN50',
      parecerTecnico: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      situacaoAtual: 'PENDENTE',
      statusOS: 'EM ABERTO',
      observacoes: '',
      ...overrides,
    }) as ServiceOrder;

  // Urgent ADM action vs merely evaluated on bench
  assert.equal(isOrderUrgentAdminAction(mk({ avaliado: true, parecerTecnico: 'HIGIENIZAÇÃO' })), false);
  assert.equal(isOrderUrgentAdminAction(mk({ aguardandoConferenciaEm: '19/12/2026 10:00' })), true);
  assert.equal(isOrderUrgentAdminAction(mk({ solicitacaoAbertura: true })), true);
  assert.equal(isOrderUrgentAdminAction(mk({ trocaPecaAprovacaoStatus: 'AGUARDANDO_ADM' })), true);
  assert.equal(isOrderUrgentAdminAction(mk({ devolvidoAoAdm: true })), true);
  assert.equal(isOrderUrgentAdminAction(mk({ solicitacaoReabertura: true })), true);
  assert.equal(isOrderUrgentAdminAction(mk({ concluidoManual: true, solicitacaoAbertura: true })), false);
  assert.equal(isOrderUrgentAdminAction(mk({ bloqueado: true, aguardandoConferenciaEm: '19/12/2026 10:00' })), false);

  // Corrected by technician detection
  const returnedAndResubmitted = mk({
    aguardandoConferenciaEm: '19/12/2026 11:30',
    historico: [{ at: '19/12/2026 10:00', action: 'Devolvida ao técnico pelo ADM', detail: 'Faltou foto' }],
  });
  assert.equal(isOrderCorrectedByTechnician(returnedAndResubmitted), true);
  assert.equal(
    isOrderCorrectedByTechnician(mk({ aguardandoConferenciaEm: '19/12/2026 11:30', historico: [] })),
    false
  );
  assert.equal(
    isOrderCorrectedByTechnician(
      mk({
        conferido: true,
        historico: [{ at: '19/12/2026 10:00', action: 'Devolvida ao técnico pelo ADM' }],
      })
    ),
    false
  );

  // Overdue scheduled OS detection
  assert.equal(isOrderOverdueScheduled(mk({ prioridadeDiaData: '2026-12-18' }), '2026-12-19'), true);
  assert.equal(isOrderOverdueScheduled(mk({ prioridadeDiaData: '2026-12-19' }), '2026-12-19'), false);
  assert.equal(isOrderOverdueScheduled(mk({ prioridadeDiaData: '2026-12-20' }), '2026-12-19'), false);
  assert.equal(
    isOrderOverdueScheduled(
      mk({ prioridadeDiaData: '2026-12-18', aguardandoConferenciaEm: '19/12/2026 09:00' }),
      '2026-12-19'
    ),
    false
  );
  assert.equal(
    isOrderOverdueScheduled(mk({ prioridadeDiaData: '2026-12-18', concluidoManual: true }), '2026-12-19'),
    false
  );
  assert.equal(
    isOrderOverdueScheduled(mk({ prioridadeDiaData: '2026-12-18', bloqueado: true }), '2026-12-19'),
    false
  );

  // Ownership ("Com quem está a bola")
  assert.equal(getWorkshopActionOwner(returnedAndResubmitted).side, 'ADM');
  assert.equal(getWorkshopActionOwner(returnedAndResubmitted).detail, 'Corrigida p/ conferir');
  assert.equal(getWorkshopActionOwner(mk({ solicitacaoAbertura: true })).side, 'ADM');
  assert.equal(getWorkshopActionOwner(mk({ trocaPecaAprovacaoStatus: 'AGUARDANDO_ADM' })).side, 'ADM');
  assert.equal(getWorkshopActionOwner(mk({ devolvidoAoTecnicoMotivo: 'Faltou temp' })).side, 'TECNICO');
  assert.equal(getWorkshopActionOwner(mk({ motivoParada: 'PECA' })).side, 'ADM');
  assert.equal(getWorkshopActionOwner(mk({ avaliado: true, parecerTecnico: 'PINTURA' })).side, 'TECNICO');
  assert.equal(getWorkshopActionOwner(mk({ conferido: true })).side, 'ADM');
  assert.equal(getWorkshopActionOwner(mk({ concluidoManual: true })).side, 'CONCLUIDO');
  assert.equal(getWorkshopActionOwner(mk({ bloqueado: true })).side, 'SEGREGADO');
});
