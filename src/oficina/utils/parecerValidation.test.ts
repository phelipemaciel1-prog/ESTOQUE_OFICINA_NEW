import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CONFIG,
  getTechPrioritySealMeta,
  isParecerEmpty,
  isTechPriorityOrder,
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
