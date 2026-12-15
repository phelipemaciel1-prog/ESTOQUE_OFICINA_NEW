import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRouteContrato,
  isLabasqueRoute,
  filterAmbevOnlyRoutes,
  renderAmbevPrintPngBlob,
} from './routePrintPng.ts';
import type { LogisticsRoute } from '../types.ts';

function makeRoute(overrides: Partial<LogisticsRoute> = {}): LogisticsRoute {
  return {
    id: 1,
    previsao: '2026-12-15',
    num_chamado: 'CH-100',
    canal: 'ROTA',
    mov: 'P',
    cliente: 'BAR DO ZÉ',
    cod_pdv: '12345',
    setor: 'S1',
    prod: 'CHOPP',
    descricao: 'CHOPEIRA',
    cidade_bairro: 'SÃO PAULO',
    rg: 'RG100',
    obs_plus: '',
    nf: '',
    abertura: '',
    solicitante: '',
    data_venc: '',
    status: 'AGENDADO',
    contrato: 'AMBEV',
    is_nok: 0,
    sort_order: 1,
    created_by: 'Admin',
    updated_by: 'Admin',
    created_at: '2026-12-15T10:00:00Z',
    updated_at: '2026-12-15T10:00:00Z',
    ...overrides,
  };
}

test('normalizeRouteContrato defaults to AMBEV and recognizes LABASQUE variants', () => {
  assert.equal(normalizeRouteContrato(undefined), 'AMBEV');
  assert.equal(normalizeRouteContrato(''), 'AMBEV');
  assert.equal(normalizeRouteContrato('ambv'), 'AMBEV');
  assert.equal(normalizeRouteContrato('AMBEV'), 'AMBEV');
  assert.equal(normalizeRouteContrato('labasque'), 'LABASQUE');
  assert.equal(normalizeRouteContrato('CONTRATO LABASQUE'), 'LABASQUE');
});

test('filterAmbevOnlyRoutes always excludes LABASQUE routes while keeping AMBEV and legacy empty contracts', () => {
  const routes = [
    makeRoute({ id: 1, cliente: 'CLIENTE AMBEV 1', contrato: 'AMBEV' }),
    makeRoute({ id: 2, cliente: 'CLIENTE LABASQUE 1', contrato: 'LABASQUE' }),
    makeRoute({ id: 3, cliente: 'CLIENTE LEGADO', contrato: undefined }),
    makeRoute({ id: 4, cliente: 'CLIENTE LABASQUE 2', contrato: 'labasque' }),
  ];

  const filtered = filterAmbevOnlyRoutes(routes);
  assert.deepEqual(
    filtered.map((r) => r.id),
    [1, 3]
  );
  assert.equal(isLabasqueRoute(routes[1]), true);
  assert.equal(isLabasqueRoute(routes[2]), false);
});

test('renderAmbevPrintPngBlob rejects when only LABASQUE items are provided', async () => {
  const onlyLabasque = [makeRoute({ id: 10, contrato: 'LABASQUE' })];
  await assert.rejects(
    () => renderAmbevPrintPngBlob(onlyLabasque),
    /LABASQUE não entram no print/
  );
});
