import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeWithDefaultConfig, normalizeOrderRecord } from './storageMigration';
import {
  canRoleEvaluateOrder,
  DEFAULT_CONFIG,
  getRowSituationStyle,
  hasOrderBeenTouched,
  isAwaitingHigienizacaoOrder,
  isAwaitingOsReprocessoOrder,
  isAwaitingReprocessoOrder,
  isLegacyEvaluationOrder,
  isOpenQueueOrder,
  isOrderBlocked,
  isOrderCompleted,
  isOrderLockedForTechnician,
  sortOptionsPtBr,
} from '../types';

test('normalizes legacy order field casing and separators for the stock indicator', () => {
  const normalized = normalizeOrderRecord(
    {
      RG: 'RG-123.45',
      STATUS_OS: 'AGUARDANDO PEÇAS',
      SITUACAO_ATUAL: 'EM EXECUÇÃO',
    },
    0
  );

  assert.equal(normalized.rg, 'RG-123.45');
  assert.equal(normalized.statusOS, 'AGUARDANDO PEÇAS');
  assert.equal(normalized.situacaoAtual, 'EM EXECUÇÃO');
  assert.equal(normalized.concluidoManual, false);
});

test('preserves canonical fields while filling missing legacy status values', () => {
  const normalized = normalizeOrderRecord(
    { rg: 'RG-1', situacaoAtual: 'EM ABERTO', statusOS: 'ABERTA' },
    0
  );

  assert.equal(normalized.rg, 'RG-1');
  assert.equal(normalized.situacaoAtual, 'EM ABERTO');
  assert.equal(normalized.statusOS, 'ABERTA');
});

test('migrates legacy completed orders as concluidoManual=true and keeps explicit false open even with OK status', () => {
  const legacyDone = normalizeOrderRecord(
    { rg: 'RG-10', statusOS: 'OK', situacaoAtual: 'CONCLUIDO' },
    0
  );
  assert.equal(legacyDone.concluidoManual, true);
  assert.equal(isOrderCompleted(legacyDone), true);

  const explicitOpen = normalizeOrderRecord(
    { rg: 'RG-11', statusOS: 'OK', situacaoAtual: 'CONCLUIDO', concluidoManual: false },
    1
  );
  assert.equal(explicitOpen.concluidoManual, false);
  assert.equal(isOrderCompleted(explicitOpen), false);
});

test('avoids false AVALIADO on placeholders or Cold toggles and enforces evaluator roles', () => {
  const untouched = normalizeOrderRecord(
    {
      rg: 'RG-20',
      parecerTecnico: 'AGUARDANDO DIAGNÓSTICO',
      lastTouchedBy: 'Operador',
      lastTouchedAt: '12/12/2026',
      lastTouchedSummary: 'Cold: Orçamento marcado',
    },
    0
  );
  assert.equal(hasOrderBeenTouched(untouched), false);

  const evaluated = normalizeOrderRecord(
    {
      rg: 'RG-21',
      avaliado: true,
      avaliadoPor: 'João Técnico',
      parecerTecnico: 'TROCA DE PEÇA',
    },
    1
  );
  assert.equal(hasOrderBeenTouched(evaluated), true);

  const importedWithPartsNoTech = normalizeOrderRecord(
    {
      rg: 'RG-22',
      parecerTecnico: 'TROCA DE PEÇA',
      pecasSelecionadas: ['COMPRESSOR - VN'],
      checklistTecnico: ['Motor ok'],
    },
    2
  );
  assert.equal(hasOrderBeenTouched(importedWithPartsNoTech), false);

  const legacyTechEval = normalizeOrderRecord(
    {
      rg: 'RG-23',
      tecnicoResponsavel: 'Carlos Técnico',
      pecasSelecionadas: ['COMPRESSOR - VN'],
    },
    3
  );
  assert.equal(hasOrderBeenTouched(legacyTechEval), true);

  const legacyTouchedToday = normalizeOrderRecord(
    {
      rg: 'RG-24',
      lastTouchedBy: 'Carlos Técnico',
      lastTouchedAt: '12/12/2026 10:30',
      lastTouchedSummary: 'Parecer: TROCA DE PEÇA',
    },
    4
  );
  assert.equal(hasOrderBeenTouched(legacyTouchedToday), true);

  const nonTechMarked = normalizeOrderRecord(
    {
      rg: 'RG-25',
      avaliado: true,
      avaliadoPor: 'Admin Chefe',
      avaliadoPorPerfil: 'ADMINISTRADOR',
      auditadoPor: 'Admin Chefe',
      auditadoEm: '12/12/2026 11:00',
      auditadoPorPerfil: 'ADMINISTRADOR',
    },
    5
  );
  assert.equal(hasOrderBeenTouched(nonTechMarked), false);
  assert.equal(nonTechMarked.auditadoPor, 'Admin Chefe');
  assert.equal(nonTechMarked.auditadoPorPerfil, 'ADMINISTRADOR');

  assert.equal(canRoleEvaluateOrder('TECNICO'), true);
  assert.equal(canRoleEvaluateOrder('ADMINISTRADOR'), false);
  assert.equal(canRoleEvaluateOrder('SUPERVISOR'), false);
  assert.equal(canRoleEvaluateOrder('OPERADOR'), false);
  assert.equal(canRoleEvaluateOrder('AUDITOR'), false);
});

test('unifies legacy menus while preserving custom user-created items and styling unified statuses', () => {
  const migrated = mergeWithDefaultConfig({
    pareceres: ['AGUARDANDO DIAGNÓSTICO', 'PINTURA', 'MEU PARECER ESPECIAL'],
    statusChecklistList: ['PENDENTE', 'CHECKLIST FEITO', 'MEU CHECKLIST'],
    statusList: ['ABERTA / ENTRADA', 'ENCERRADA', 'AGUARDANDO CLIENTE VIP'],
    situacoes: ['EM ABERTO', 'EM REPROCESSO', 'MINHA SITUAÇÃO PROPRIA'],
  });

  assert.equal(migrated.menusUnifiedV1Migrated, true);
  assert.deepEqual(migrated.pareceres, [...DEFAULT_CONFIG.pareceres, 'MEU PARECER ESPECIAL']);
  assert.deepEqual(migrated.statusChecklistList, [
    ...DEFAULT_CONFIG.statusChecklistList,
    'MEU CHECKLIST',
  ]);
  assert.ok(migrated.situacoes.includes('MINHA SITUAÇÃO PROPRIA'));
  assert.ok(migrated.situacoes.includes('AGUARDANDO CLIENTE VIP'));
  assert.ok(!migrated.situacoes.includes('EM ABERTO'));
  assert.equal(migrated.oficinaColumns?.find((c) => c.key === 'statusOS')?.visible, false);

  const styleNaoIntegrou = getRowSituationStyle(
    normalizeOrderRecord({ situacaoAtual: 'NÃO INTEGROU' }, 0)
  );
  assert.equal(styleNaoIntegrou.key, 'naoIntegrou');

  const styleAbrirOrc = getRowSituationStyle(
    normalizeOrderRecord({ situacaoAtual: 'ABRIR OS ORÇAMENTO' }, 0)
  );
  assert.equal(styleAbrirOrc.key, 'analise');

  const pinturaMigrated = mergeWithDefaultConfig({
    menusUnifiedV1Migrated: true,
    pareceres: ['AGUARDANDO AVALIAÇÃO', 'PINTURA / FUNILARIA', 'MEU PARECER CUSTOM'],
  });
  assert.equal(pinturaMigrated.menusPinturaV2Migrated, true);
  assert.deepEqual(pinturaMigrated.pareceres, [
    'AGUARDANDO AVALIAÇÃO',
    'PINTURA',
    'MEU PARECER CUSTOM',
  ]);
});

test('routes reprocesso, higienizacao, open queue and preserves printed label metadata', () => {
  const awaitingOsRep = normalizeOrderRecord(
    { rg: 'RG-100', encerradoColdOrcamento: true, osReprocesso: '' },
    0
  );
  assert.equal(isAwaitingOsReprocessoOrder(awaitingOsRep), true);
  assert.equal(isAwaitingReprocessoOrder(awaitingOsRep), false);
  assert.equal(isAwaitingHigienizacaoOrder(awaitingOsRep), false);
  assert.equal(isOpenQueueOrder(awaitingOsRep), false);

  const awaitingRep = normalizeOrderRecord(
    { rg: 'RG-101', encerradoColdOrcamento: true, osReprocesso: '998877', parecerTecnico: 'TROCA DE PEÇA' },
    1
  );
  assert.equal(isAwaitingOsReprocessoOrder(awaitingRep), false);
  assert.equal(isAwaitingReprocessoOrder(awaitingRep), true);
  assert.equal(isAwaitingHigienizacaoOrder(awaitingRep), false);
  assert.equal(isOpenQueueOrder(awaitingRep), false);

  const repWithoutCold = normalizeOrderRecord(
    { rg: 'RG-102', encerradoColdOrcamento: false, osReprocesso: '998878', parecerTecnico: 'TROCA DE PEÇA' },
    2
  );
  assert.equal(isAwaitingReprocessoOrder(repWithoutCold), true);
  assert.equal(isAwaitingHigienizacaoOrder(repWithoutCold), false);
  assert.equal(isOpenQueueOrder(repWithoutCold), false);

  // Higienização SEM OS de reprocesso e SEM orçamento encerrado fica em Em Aberto
  const higienizacaoSemOs = normalizeOrderRecord(
    { rg: 'RG-103', parecerTecnico: 'HIGIENIZAÇÃO', situacaoAtual: 'PENDENTE', osReprocesso: '' },
    3
  );
  assert.equal(isAwaitingHigienizacaoOrder(higienizacaoSemOs), false);
  assert.equal(isAwaitingOsReprocessoOrder(higienizacaoSemOs), false);
  assert.equal(isOpenQueueOrder(higienizacaoSemOs), true);

  // Higienização SEM OS de reprocesso e COM orçamento encerrado vai para Ag. OS Reprocesso
  const higienizacaoOrcEncerradoSemOs = normalizeOrderRecord(
    { rg: 'RG-103B', parecerTecnico: 'HIGIENIZAÇÃO', encerradoColdOrcamento: true, osReprocesso: '' },
    3
  );
  assert.equal(isAwaitingOsReprocessoOrder(higienizacaoOrcEncerradoSemOs), true);
  assert.equal(isAwaitingHigienizacaoOrder(higienizacaoOrcEncerradoSemOs), false);
  assert.equal(isOpenQueueOrder(higienizacaoOrcEncerradoSemOs), false);

  // Apenas Higienização QUE JÁ TEM OS de Reprocesso vai para Ag. Higienização (e não Ag. Reprocesso)
  const higienizacaoComOs = normalizeOrderRecord(
    { rg: 'RG-103C', parecerTecnico: 'HIGIENIZAÇÃO', encerradoColdOrcamento: true, osReprocesso: '999001' },
    3
  );
  assert.equal(isAwaitingHigienizacaoOrder(higienizacaoComOs), true);
  assert.equal(isAwaitingReprocessoOrder(higienizacaoComOs), false);
  assert.equal(isAwaitingOsReprocessoOrder(higienizacaoComOs), false);
  assert.equal(isOpenQueueOrder(higienizacaoComOs), false);

  const regularOpen = normalizeOrderRecord(
    { rg: 'RG-104', parecerTecnico: 'TROCA DE PEÇA', situacaoAtual: 'EM REPARO' },
    4
  );
  assert.equal(isOpenQueueOrder(regularOpen), true);

  const printedDone = normalizeOrderRecord(
    {
      rg: 'RG-105',
      concluidoManual: true,
      etiquetaImpressa: true,
      etiquetaImpressaEm: '16/12/2026 14:00',
      etiquetaImpressaPor: 'Operador',
    },
    5
  );
  assert.equal(printedDone.etiquetaImpressa, true);
  assert.equal(printedDone.etiquetaImpressaEm, '16/12/2026 14:00');
  assert.equal(printedDone.etiquetaImpressaPor, 'Operador');

  assert.deepEqual(
    sortOptionsPtBr(['Zebra', 'Água', 'Bola', 'Abacaxi']),
    ['Abacaxi', 'Água', 'Bola', 'Zebra']
  );
});

test('bloqueia OS com motivo, isola das filas ativas, trava técnico e restaura fila ao desbloquear', () => {
  const blocked = normalizeOrderRecord(
    {
      rg: 'RG-200',
      situacaoAtual: 'EM CONSERTO',
      parecerTecnico: 'TROCA DE PEÇA',
      osReprocesso: '998899',
      encerradoColdOrcamento: true,
      bloqueado: true,
      bloqueadoMotivo: 'Aguardando definição do cliente',
      bloqueadoPor: 'Supervisor Oficina',
      bloqueadoEm: '16/12/2026 16:00',
    },
    0
  );

  assert.equal(blocked.bloqueado, true);
  assert.equal(blocked.bloqueadoMotivo, 'Aguardando definição do cliente');
  assert.equal(blocked.bloqueadoPor, 'Supervisor Oficina');
  assert.equal(blocked.bloqueadoEm, '16/12/2026 16:00');
  assert.equal(isOrderBlocked(blocked), true);
  assert.equal(isOrderLockedForTechnician(blocked), true);
  assert.equal(getRowSituationStyle(blocked).key, 'bloqueado');
  assert.equal(isOpenQueueOrder(blocked), false);
  assert.equal(isAwaitingOsReprocessoOrder(blocked), false);
  assert.equal(isAwaitingReprocessoOrder(blocked), false);
  assert.equal(isAwaitingHigienizacaoOrder(blocked), false);
  assert.equal(isLegacyEvaluationOrder(blocked), false);

  const unblocked = {
    ...blocked,
    bloqueado: false,
    bloqueadoMotivo: '',
    bloqueadoPor: '',
    bloqueadoEm: '',
  };
  assert.equal(isOrderBlocked(unblocked), false);
  assert.equal(isOrderLockedForTechnician(unblocked), false);
  assert.equal(isAwaitingReprocessoOrder(unblocked), true);

  const completedWithFlag = {
    ...blocked,
    concluidoManual: true,
  };
  assert.equal(isOrderBlocked(completedWithFlag), false);
});

