import test from 'node:test';
import assert from 'node:assert/strict';
import type { Equipment } from '../types.ts';
import {
  evaluateBatchReturnNf,
  parseStockBatchRgs,
  sanitizeStockBatchRgToken,
} from './batchReturnNfLookup.ts';

function makeEq(overrides: Partial<Equipment> & { rg: string }): Equipment {
  return {
    data_estoque: '2026-12-20',
    cdd: 'CDD SP',
    etiqueta: '',
    logomarca: 'BRAHMA',
    modelo: 'VN50',
    os: '',
    status: 'SUCATA',
    condicao: 'SUCATA',
    legenda: '',
    nf_retorno_status: null,
    nf_retorno_num: null,
    nf_retorno_date: null,
    nf_retorno_collected_date: null,
    ...overrides,
  } as Equipment;
}

test('sanitizeStockBatchRgToken cleans apostrophes, crase, acute accent and RG prefix', () => {
  assert.deepEqual(sanitizeStockBatchRgToken("'2200123456"), {
    cleaned: '2200123456',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeStockBatchRgToken('`2200654321'), {
    cleaned: '2200654321',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeStockBatchRgToken("RG: '009988"), {
    cleaned: '009988',
    strippedPrefix: true,
  });
  assert.deepEqual(sanitizeStockBatchRgToken('2200999999'), {
    cleaned: '2200999999',
    strippedPrefix: false,
  });
});

test('parseStockBatchRgs splits mixed formats, skips headers and removes duplicates', () => {
  const res = parseStockBatchRgs("RG\n'1001\n`1001\n´1002; 1003, 1004\nEQUIPAMENTO");
  assert.deepEqual(
    res.entries.map((e) => e.cleaned),
    ['1001', '1002', '1003', '1004']
  );
  assert.equal(res.duplicateCount, 1);
  assert.equal(res.ignoredCount, 2);
});

test('evaluateBatchReturnNf separates Com NF (Enviada / Recolhido), Sem NF and Nao Encontrados accurately', () => {
  const equipments: Equipment[] = [
    makeEq({
      rg: '1001',
      nf_retorno_status: 'ENVIADA MTF',
      nf_retorno_num: '889900',
      nf_retorno_date: '2026-12-22',
    }),
    makeEq({
      rg: '1002',
      nf_retorno_status: 'RECOLHIDO',
      nf_retorno_num: '889901',
      nf_retorno_date: '2026-12-20',
      nf_retorno_collected_date: '2026-12-26',
    }),
    makeEq({
      rg: '001003',
      nf_retorno_status: null,
      nf_retorno_num: null,
      status: 'MANUTENÇÃO',
    }),
    makeEq({
      rg: '1004',
      nf_retorno_status: 'PENDENTE',
      nf_retorno_num: '777001', // explícito: tem número de NF preenchido
    }),
  ];

  const report = evaluateBatchReturnNf(
    "'1001\n`1002\n1003\n'1004\n999999",
    equipments
  );

  assert.equal(report.items.length, 5);
  assert.equal(report.foundItems.length, 4);
  assert.equal(report.withNfItems.length, 3); // 1001, 1002, 1004
  assert.equal(report.enviadaMtfCount, 2); // 1001 + 1004
  assert.equal(report.recolhidoCount, 1); // 1002
  assert.equal(report.withoutNfItems.length, 1); // 001003 (matched via looseKey 1003)
  assert.equal(report.withoutNfItems[0].cleanedRg, '001003');
  assert.equal(report.notFoundItems.length, 1);
  assert.equal(report.notFoundItems[0].cleanedRg, '999999');
});
