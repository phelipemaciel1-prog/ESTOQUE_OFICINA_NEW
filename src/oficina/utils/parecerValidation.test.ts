import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CONFIG,
  buildOrderPatchForTargetTab,
  buildReopenToCheckPatch,
  doesOrderRequireTrocaPecaApproval,
  formatIsoDateBr,
  getNormalizedScheduledDate,
  getOrderActiveCustomTab,
  getOrderOficinaTabKey,
  getTechBenchInfo,
  getTechPrioritySealMeta,
  getWorkshopActionOwner,
  isOrderAssignedToTechUser,
  isOrderCheckedInOficina,
  isOrderCompleted,
  isOrderCorrectedByTechnician,
  isOrderInAwaitingOsReprocessoTab,
  isOrderInAwaitingPartsTab,
  isOrderInTechBenchTab,
  isOrderNotEvaluatedInOficina,
  isOrderOverdueScheduled,
  isOrderPendingAdminReview,
  isOrderScheduledForDate,
  isOrderSegregatedInOficina,
  isOrderUrgentAdminAction,
  isParecerEmpty,
  isPriorityOfToday,
  isTechPriorityOrder,
  shiftIsoDateLocal,
  type CustomOficinaTab,
  type OficinaMoveTargetTab,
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

test('oficina built-in + custom tabs partition every ServiceOrder into exactly one bucket', () => {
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

  const customTabs: CustomOficinaTab[] = [
    {
      id: 'tab-pintura',
      label: 'Pintura Externa',
      color: 'cyan',
      linkedSituacao: 'EM PINTURA EXTERNA',
      linkedEtapa: 'REPARO',
    },
    {
      id: 'tab-terceiro',
      label: 'Terceirizado',
      color: 'amber',
      linkedSituacao: 'TERCEIRIZADO',
      linkedMotivoParada: 'OUTRO',
    },
  ];

  const cases: Array<{ name: string; order: ServiceOrder; expected: OficinaMoveTargetTab }> = [
    { name: 'brand new open OS', order: mk({}), expected: 'not_evaluated' },
    { name: 'awaiting OS reprocesso (Cold budget closed)', order: mk({ encerradoColdOrcamento: true, osReprocesso: '' }), expected: 'awaiting_os_reprocesso' },
    { name: 'awaiting OS reprocesso (status)', order: mk({ situacaoAtual: 'ABRIR OS REPROCESSO' }), expected: 'awaiting_os_reprocesso' },
    { name: 'awaiting parts (motivoParada)', order: mk({ motivoParada: 'PECA', avaliado: true }), expected: 'awaiting_parts' },
    { name: 'awaiting parts (situacao)', order: mk({ situacaoAtual: 'AGUARDANDO PEÇA' }), expected: 'awaiting_parts' },
    { name: 'touched/evaluated OS', order: mk({ avaliado: true, parecerTecnico: 'HIGIENIZAÇÃO' }), expected: 'to_check' },
    { name: 'office conference stays in to_check', order: mk({ aguardandoConferenciaEm: '19/12/2026 10:00', aguardandoConferenciaOrigem: 'ESCRITORIO' }), expected: 'to_check' },
    { name: 'reopen request stays in to_check', order: mk({ solicitacaoReabertura: true }), expected: 'to_check' },
    { name: 'tech started bench routes to tech_bench', order: mk({ bancadaIniciadaEm: '19/12/2026 08:30', bancadaIniciadaPor: 'João' }), expected: 'tech_bench' },
    { name: 'tech finish overrides parts pause and routes to tech_bench', order: mk({ aguardandoConferenciaEm: '19/12/2026 10:00', motivoParada: 'PECA' }), expected: 'tech_bench' },
    { name: 'open release request routes to tech_bench', order: mk({ solicitacaoAbertura: true }), expected: 'tech_bench' },
    { name: 'part swap approval routes to tech_bench', order: mk({ trocaPecaAprovacaoStatus: 'AGUARDANDO_ADM' }), expected: 'tech_bench' },
    { name: 'returned to ADM routes to tech_bench', order: mk({ devolvidoAoAdm: true }), expected: 'tech_bench' },
    { name: 'custom tab by explicit customTabId', order: mk({ customTabId: 'tab-pintura' }), expected: 'custom:tab-pintura' },
    { name: 'custom tab by linkedSituacao auto-match', order: mk({ situacaoAtual: 'TERCEIRIZADO' }), expected: 'custom:tab-terceiro' },
    { name: 'deleted custom tab falls back cleanly to built-in queue', order: mk({ customTabId: 'tab-removed', avaliado: true }), expected: 'to_check' },
    { name: 'checked by ADM', order: mk({ conferido: true }), expected: 'checked' },
    { name: 'blocked OS', order: mk({ bloqueado: true, avaliado: true }), expected: 'segregated' },
    { name: 'legacy evaluation OS', order: mk({ avaliacaoAntiga: true }), expected: 'segregated' },
    { name: 'completed OS', order: mk({ concluidoManual: true, conferido: true }), expected: 'completed' },
  ];

  for (const c of cases) {
    const matches: string[] = [];
    if (isOrderNotEvaluatedInOficina(c.order, customTabs)) matches.push('not_evaluated');
    if (isOrderInAwaitingOsReprocessoTab(c.order, customTabs)) matches.push('awaiting_os_reprocesso');
    if (isOrderInAwaitingPartsTab(c.order, customTabs)) matches.push('awaiting_parts');
    if (isOrderPendingAdminReview(c.order, customTabs)) matches.push('to_check');
    if (isOrderInTechBenchTab(c.order, customTabs)) matches.push('tech_bench');
    const custom = getOrderActiveCustomTab(c.order, customTabs);
    if (custom) matches.push(`custom:${custom.id}`);
    if (isOrderCheckedInOficina(c.order, customTabs)) matches.push('checked');
    if (isOrderSegregatedInOficina(c.order, customTabs)) matches.push('segregated');
    if (isOrderCompleted(c.order)) matches.push('completed');
    assert.deepEqual(matches, [c.expected], `Failed bucket for ${c.name}`);
    assert.equal(getOrderOficinaTabKey(c.order, customTabs), c.expected);
  }
});

test('buildOrderPatchForTargetTab mutates real OS fields so moved/dropped OS always lands in target tab', () => {
  const customTabs: CustomOficinaTab[] = [
    {
      id: 'tab-pintura',
      label: 'Pintura Externa',
      color: 'cyan',
      linkedSituacao: 'EM PINTURA EXTERNA',
      linkedEtapa: 'REPARO',
      linkedMotivoParada: 'OUTRO',
    },
  ];

  const startOrder = {
    id: 'os-move-1',
    rg: '551122',
    dataAvaliacao: '19/12/2026',
    cdd: 'CDD 1',
    osOrcamento: '1001',
    osReprocesso: '',
    marca: 'BRAHMA',
    modelo: 'VN50',
    parecerTecnico: 'TROCA DE PEÇA',
    pecasSelecionadas: ['GAXETA'],
    resumoPecas: 'GAXETA',
    situacaoAtual: 'PENDENTE',
    statusOS: 'PENDENTE',
    observacoes: '',
    avaliado: true,
  } as ServiceOrder;

  const targets: OficinaMoveTargetTab[] = [
    'not_evaluated',
    'awaiting_os_reprocesso',
    'awaiting_parts',
    'to_check',
    'tech_bench',
    'custom:tab-pintura',
    'checked',
    'completed',
    'segregated',
  ];

  let current = startOrder;
  for (const target of targets) {
    const moveRes = buildOrderPatchForTargetTab(
      current,
      target,
      customTabs,
      'Wenes ADM',
      '19/12/2026 14:00',
      '19/12/2026'
    );
    assert.ok(moveRes, `Expected valid move result for ${target}`);
    const updated: ServiceOrder = { ...current, ...moveRes.patch };
    assert.equal(
      getOrderOficinaTabKey(updated, customTabs),
      target,
      `Order did not land in target tab ${target}`
    );

    if (target === 'awaiting_parts') {
      assert.equal(updated.motivoParada, 'PECA');
      assert.equal(updated.situacaoAtual, 'AGUARDANDO PEÇA');
    } else if (target === 'awaiting_os_reprocesso') {
      assert.equal(updated.encerradoColdOrcamento, true);
      assert.equal(updated.situacaoAtual, 'ABRIR OS REPROCESSO');
    } else if (target === 'custom:tab-pintura') {
      assert.equal(updated.customTabId, 'tab-pintura');
      assert.equal(updated.situacaoAtual, 'EM PINTURA EXTERNA');
      assert.equal(updated.statusOS, 'EM PINTURA EXTERNA');
      assert.equal(updated.etapaOperacional, 'REPARO');
      assert.equal(updated.motivoParada, 'OUTRO');
    } else if (target === 'checked') {
      assert.equal(updated.conferido, true);
      assert.equal(updated.situacaoAtual, 'CONFERIDO');
    } else if (target === 'completed') {
      assert.equal(updated.concluidoManual, true);
      assert.equal(updated.situacaoAtual, 'CONCLUÍDA');
      assert.equal(moveRes.movedToCompleted, true);
    } else if (target === 'not_evaluated') {
      assert.equal(updated.avaliado, false);
      assert.equal(updated.situacaoAtual, 'AGUARDANDO AVALIAÇÃO');
    }

    assert.equal(updated.pinnedTabId, target, `Expected pinnedTabId to be pinned to ${target}`);

    // Chain moves to ensure moving OUT of any state (including completed/segregated/custom) works cleanly
    current = updated;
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

test('technician bench actions route to Bancada do Técnico even if order had customTabId set', () => {
  const customTabs: CustomOficinaTab[] = [
    {
      id: 'tab-pintura',
      label: 'Pintura',
      linkedSituacao: 'EM PINTURA',
      color: 'purple',
    },
  ];

  const baseInCustom = {
    id: 'os-custom-urgent',
    rg: '77777',
    osOrcamento: 'OS-777',
    dataAvaliacao: '19/12/2026',
    situacaoAtual: 'EM PINTURA',
    statusOS: 'EM PINTURA',
    customTabId: 'tab-pintura',
    avaliado: true,
    concluidoManual: false,
    conferido: false,
    bloqueado: false,
  } as ServiceOrder;

  assert.equal(getOrderOficinaTabKey(baseInCustom, customTabs), 'custom:tab-pintura');

  // Technician clicks "Terminei / Conferir"
  const finishedByTech: ServiceOrder = {
    ...baseInCustom,
    bancadaIniciadaEm: '19/12/2026 08:15',
    bancadaIniciadaPor: 'João',
    aguardandoConferenciaEm: '19/12/2026 10:00',
    aguardandoConferenciaPor: 'João',
    aguardandoConferenciaOrigem: 'TECNICO',
  };
  assert.equal(getOrderActiveCustomTab(finishedByTech, customTabs), null);
  assert.equal(getOrderOficinaTabKey(finishedByTech, customTabs), 'tech_bench');
  const finishInfo = getTechBenchInfo(finishedByTech);
  assert.equal(finishInfo.state, 'FINISHED_BY_TECH');
  assert.equal(finishInfo.openedAt, '19/12/2026 08:15');
  assert.equal(finishInfo.finishedAt, '19/12/2026 10:00');

  // Technician returns to ADM
  const returnedToAdm: ServiceOrder = {
    ...baseInCustom,
    devolvidoAoAdm: true,
    devolvidoAoAdmEm: '19/12/2026 10:20',
    devolvidoAoAdmMotivo: 'Falta autorização',
  };
  assert.equal(getOrderActiveCustomTab(returnedToAdm, customTabs), null);
  assert.equal(getOrderOficinaTabKey(returnedToAdm, customTabs), 'tech_bench');
  assert.equal(getTechBenchInfo(returnedToAdm).state, 'SENT_TO_ADM');

  // Technician requests part swap approval
  const partSwapPending: ServiceOrder = {
    ...baseInCustom,
    trocaPecaAprovacaoStatus: 'AGUARDANDO_ADM',
    trocaPecaAprovacaoSolicitadaEm: '19/12/2026 10:35',
  };
  assert.equal(getOrderActiveCustomTab(partSwapPending, customTabs), null);
  assert.equal(getOrderOficinaTabKey(partSwapPending, customTabs), 'tech_bench');
  assert.equal(getTechBenchInfo(partSwapPending).state, 'SENT_TO_ADM');

  // Moving a finalized OS back to a custom tab reopens it cleanly and pins it
  const finalizedOrder: ServiceOrder = {
    ...baseInCustom,
    concluidoManual: true,
    dataFinalizacao: '19/12/2026',
    situacaoAtual: 'CONCLUÍDA',
    statusOS: 'CONCLUÍDA',
    customTabId: '',
  };
  const moveRes = buildOrderPatchForTargetTab(
    finalizedOrder,
    'custom:tab-pintura' as OficinaMoveTargetTab,
    customTabs,
    'Admin',
    '19/12/2026 11:00',
    '19/12/2026'
  );
  assert.ok(moveRes);
  const movedOrder: ServiceOrder = { ...finalizedOrder, ...moveRes.patch };
  assert.equal(isOrderCompleted(movedOrder), false);
  assert.equal(movedOrder.situacaoAtual, 'EM PINTURA');
  assert.equal(movedOrder.customTabId, 'tab-pintura');
  assert.equal(movedOrder.pinnedTabId, 'custom:tab-pintura');
  assert.equal(getOrderOficinaTabKey(movedOrder, customTabs), 'custom:tab-pintura');
});

test('pinnedTabId prevents OS from auto-moving when status or flags are changed', () => {
  const customTabs: CustomOficinaTab[] = [
    { id: 'tab-pintura', label: 'Pintura Externa', linkedSituacao: 'EM PINTURA', color: 'cyan' },
  ];

  const baseOrder = {
    id: 'os-pin-1',
    rg: '88888',
    dataAvaliacao: '19/12/2026',
    cdd: 'CDD 1',
    osOrcamento: '8001',
    osReprocesso: '',
    marca: 'BRAHMA',
    modelo: 'VN50',
    parecerTecnico: '',
    pecasSelecionadas: [],
    resumoPecas: '',
    situacaoAtual: 'PENDENTE',
    statusOS: 'PENDENTE',
    observacoes: '',
  } as unknown as ServiceOrder;

  // Move to Aguardando Peça -> pinnedTabId = 'awaiting_parts'
  const movedParts = buildOrderPatchForTargetTab(
    baseOrder,
    'awaiting_parts',
    customTabs,
    'ADM',
    '19/12/2026 12:00',
    '19/12/2026'
  );
  assert.ok(movedParts);
  const inParts: ServiceOrder = { ...baseOrder, ...movedParts.patch };
  assert.equal(getOrderOficinaTabKey(inParts, customTabs), 'awaiting_parts');

  // Changing situacaoAtual/statusOS/encerradoColdOrcamento/motivoParada MUST NOT move it out!
  const statusChanged: ServiceOrder = {
    ...inParts,
    situacaoAtual: 'EM PINTURA',
    statusOS: 'EM CONSERTO',
    motivoParada: '',
    encerradoColdOrcamento: true,
    avaliado: true,
  };
  assert.equal(getOrderOficinaTabKey(statusChanged, customTabs), 'awaiting_parts');
  assert.equal(isOrderInAwaitingPartsTab(statusChanged, customTabs), true);
  assert.equal(isOrderInAwaitingOsReprocessoTab(statusChanged, customTabs), false);
  assert.equal(getOrderActiveCustomTab(statusChanged, customTabs), null);

  // Move to custom tab -> changing status to AGUARDANDO PEÇA MUST NOT move it out of custom tab!
  const movedCustom = buildOrderPatchForTargetTab(
    statusChanged,
    'custom:tab-pintura',
    customTabs,
    'ADM',
    '19/12/2026 12:05',
    '19/12/2026'
  );
  assert.ok(movedCustom);
  const inCustom: ServiceOrder = { ...statusChanged, ...movedCustom.patch };
  const customStatusChanged: ServiceOrder = {
    ...inCustom,
    situacaoAtual: 'AGUARDANDO PEÇA',
    statusOS: 'AGUARDANDO PEÇA',
    motivoParada: 'PECA',
  };
  assert.equal(getOrderOficinaTabKey(customStatusChanged, customTabs), 'custom:tab-pintura');
  assert.equal(getOrderActiveCustomTab(customStatusChanged, customTabs)?.id, 'tab-pintura');
  assert.equal(isOrderInAwaitingPartsTab(customStatusChanged, customTabs), false);
});

test('reopening any concluded OS always routes straight to Conferir regardless of previous flags', () => {
  const customTabs: CustomOficinaTab[] = [
    { id: 'tab-pintura', label: 'Pintura', linkedSituacao: 'EM PINTURA', color: 'purple' },
  ];
  const reopenPatch = buildReopenToCheckPatch('Phelipe', '19/12/2026 09:20');

  const edgeConcludedOrders: ServiceOrder[] = [
    // Never evaluated
    {
      id: 'c1',
      rg: '1001',
      concluidoManual: true,
      avaliado: false,
      situacaoAtual: 'CONCLUÍDA',
      statusOS: 'CONCLUÍDA',
    } as ServiceOrder,
    // Had waiting parts + custom tab + blocked + legacy flags before concluding
    {
      id: 'c2',
      rg: '1002',
      concluidoManual: true,
      avaliado: false,
      bloqueado: true,
      avaliacaoAntiga: true,
      conferido: true,
      motivoParada: 'PECA',
      customTabId: 'tab-pintura',
      encerradoColdOrcamento: true,
      osReprocesso: '',
      situacaoAtual: 'EM PINTURA',
      statusOS: 'EM PINTURA',
    } as ServiceOrder,
    // Cold budget closed without reprocesso OS
    {
      id: 'c3',
      rg: '1003',
      concluidoManual: true,
      avaliado: true,
      encerradoColdOrcamento: true,
      osReprocesso: '',
      situacaoAtual: 'ENCERRADO',
      statusOS: 'ENCERRADO',
    } as ServiceOrder,
  ];

  for (const order of edgeConcludedOrders) {
    const reopened: ServiceOrder = { ...order, ...reopenPatch };
    assert.equal(isOrderCompleted(reopened), false);
    assert.equal(getOrderOficinaTabKey(reopened, customTabs), 'to_check');
  }
});

test('isOrderAssignedToTechUser matches Agenda do Dia orders without priority seal for the target technician', () => {
  const techJoao = { id: 7, username: 'joao', full_name: 'João Silva' };
  const techMaria = { id: 8, username: 'maria', full_name: 'Maria Souza' };

  const agendaForJoao = {
    id: 'os-ag-1',
    rg: '5551',
    concluidoManual: false,
    prioridadeDiaData: '2026-12-20',
    prioridadeTecnico: false,
    prioridadeTecnicoSelo: '',
    prioridadeTecnicoUserId: 7,
    prioridadeTecnicoUsername: 'joao',
    prioridadeTecnicoNome: 'João Silva',
    tecnicoResponsavel: 'João Silva',
  } as ServiceOrder;

  const agendaForAll = {
    id: 'os-ag-2',
    rg: '5552',
    concluidoManual: false,
    prioridadeDiaData: '2026-12-20',
    prioridadeTecnico: false,
    prioridadeTecnicoUserId: null,
    prioridadeTecnicoUsername: '',
    prioridadeTecnicoNome: '',
    tecnicoResponsavel: '',
  } as ServiceOrder;

  assert.equal(isOrderAssignedToTechUser(agendaForJoao, techJoao), true);
  assert.equal(isOrderAssignedToTechUser(agendaForJoao, techMaria), false);
  assert.equal(isOrderAssignedToTechUser(agendaForAll, techJoao), true);
  assert.equal(isOrderAssignedToTechUser(agendaForAll, techMaria), true);
});

test('all 5 OS scheduled for tomorrow with Qualquer técnico appear for every technician even if legacy tecnicoResponsavel had another name', () => {
  const tomorrow = '2026-12-21';
  const techJoao = { id: 7, username: 'joao', full_name: 'João Silva' };
  const techMaria = { id: 8, username: 'maria', full_name: 'Maria Souza' };

  const fiveScheduledOrders: ServiceOrder[] = [
    {
      id: 'os-1',
      rg: '10001',
      prioridadeDiaData: tomorrow,
      prioridadeTecnicoUserId: null,
      prioridadeTecnicoUsername: '',
      prioridadeTecnicoNome: '',
      tecnicoResponsavel: 'Carlos Antigo',
      concluidoManual: false,
      bloqueado: false,
    } as ServiceOrder,
    {
      id: 'os-2',
      rg: '10002',
      prioridadeDiaData: `${tomorrow}T09:00:00Z`,
      prioridadeTecnicoUserId: null,
      prioridadeTecnicoUsername: '',
      prioridadeTecnicoNome: '',
      tecnicoResponsavel: 'Pedro Outro',
      concluidoManual: false,
      bloqueado: false,
    } as ServiceOrder,
    {
      id: 'os-3',
      rg: '10003',
      prioridadeDiaData: tomorrow,
      prioridadeTecnicoUserId: null,
      prioridadeTecnicoUsername: '',
      prioridadeTecnicoNome: '',
      tecnicoResponsavel: 'Maria Souza',
      concluidoManual: false,
      bloqueado: false,
    } as ServiceOrder,
    {
      id: 'os-4',
      rg: '10004',
      prioridadeDiaData: tomorrow,
      prioridadeTecnicoUserId: null,
      prioridadeTecnicoUsername: '',
      prioridadeTecnicoNome: '',
      tecnicoResponsavel: '',
      concluidoManual: false,
      bloqueado: false,
    } as ServiceOrder,
    {
      id: 'os-5',
      rg: '10005',
      prioridadeDiaData: ` ${tomorrow} `,
      prioridadeTecnicoUserId: null,
      prioridadeTecnicoUsername: '',
      prioridadeTecnicoNome: '',
      tecnicoResponsavel: 'João Silva',
      concluidoManual: false,
      bloqueado: false,
    } as ServiceOrder,
  ];

  for (const ord of fiveScheduledOrders) {
    assert.equal(getNormalizedScheduledDate(ord), tomorrow);
    assert.equal(isOrderAssignedToTechUser(ord, techJoao), true, `João should see ${ord.id}`);
    assert.equal(isOrderAssignedToTechUser(ord, techMaria), true, `Maria should see ${ord.id}`);
  }

  assert.equal(
    fiveScheduledOrders.filter((o) => isOrderScheduledForDate(o, tomorrow, techJoao, true)).length,
    5
  );
  assert.equal(
    fiveScheduledOrders.filter((o) => isOrderScheduledForDate(o, tomorrow, techMaria, true)).length,
    5
  );
  assert.equal(
    fiveScheduledOrders.filter((o) => isOrderScheduledForDate(o, tomorrow, undefined, false)).length,
    5
  );
  // Different day returns 0
  assert.equal(
    fiveScheduledOrders.filter((o) => isOrderScheduledForDate(o, '2026-12-20', techJoao, true)).length,
    0
  );
});

test('1st-time TROCA DE PEÇA does not require ADM approval, 2nd-time does, and all tech sends route to tech_bench with timestamp', () => {
  const baseOrder: ServiceOrder = {
    id: 'os-troca-1',
    rg: '77001',
    marca: 'METALFRIO',
    modelo: 'VN50',
    situacaoAtual: 'EM CONSERTO',
    statusOS: 'EM CONSERTO',
    parecerTecnico: 'TROCA DE PEÇA',
    resumoPecas: '1x TERMOSTATO',
    autorizadoTecnico: true,
    bancadaIniciadaEm: '21/12/2026 08:10',
    bancadaIniciadaPor: 'João',
  } as ServiceOrder;

  // 1ª vez: não exige aprovação ADM
  assert.equal(doesOrderRequireTrocaPecaApproval(baseOrder), false);

  // Envio do 1º pedido de peças pelo técnico vai para Bancada do Técnico com selo Pedido de Peças e data/hora
  const sentInitialPartOrder: ServiceOrder = {
    ...baseOrder,
    trocaPecaPedidoInicialEm: '21/12/2026 08:30',
    trocaPecaPedidoInicialPor: 'João',
    ultimoEnvioTecnicoEm: '21/12/2026 08:30',
    ultimoEnvioTecnicoPor: 'João',
    ultimoEnvioTecnicoTipo: 'PEDIDO_PECA',
    ultimoEnvioTecnicoResumo: '1x TERMOSTATO',
    pinnedTabId: 'tech_bench',
  };
  const infoInitial = getTechBenchInfo(sentInitialPartOrder);
  assert.equal(infoInitial.state, 'SENT_TO_ADM');
  assert.equal(infoInitial.isInitialPartOrder, true);
  assert.equal(infoInitial.sentLabel, 'Pedido de Peças');
  assert.equal(infoInitial.sentAt, '21/12/2026 08:30');
  assert.equal(getOrderOficinaTabKey(sentInitialPartOrder), 'tech_bench');

  // 2ª vez (após pedido inicial já concluído ou com OS Reprocesso): exige aprovação ADM
  assert.equal(
    doesOrderRequireTrocaPecaApproval({ ...baseOrder, trocaPecaPedidoInicialEnviado: true }),
    true
  );
  assert.equal(
    doesOrderRequireTrocaPecaApproval({ ...baseOrder, osReprocesso: 'REP-999' }),
    true
  );
  assert.equal(
    doesOrderRequireTrocaPecaApproval({
      ...baseOrder,
      trocaPecaPedidoInicialEnviado: true,
      trocaPecaAprovacaoStatus: 'APROVADO',
    }),
    false
  );
});



