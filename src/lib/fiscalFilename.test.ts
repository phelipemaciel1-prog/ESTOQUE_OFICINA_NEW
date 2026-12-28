import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFiscalDownloadFilename, resolveFiscalTypeLabel } from './fiscalFilename.ts';

test('buildFiscalDownloadFilename formats RETORNO PDF and XML correctly', () => {
  assert.equal(
    buildFiscalDownloadFilename({
      rg: '2200123456',
      logomarca: 'BRAHMA',
      nfNumber: '00123456',
      nfType: 'RETORNO',
      ext: 'pdf',
    }),
    '2200123456_BRAHMA_00123456_RETORNO.pdf'
  );

  assert.equal(
    buildFiscalDownloadFilename({
      rg: '2200123456',
      logomarca: 'Stella Artois',
      nfNumber: '#98765',
      nfType: 'RETORNO',
      ext: 'xml',
    }),
    '2200123456_STELLA_ARTOIS_98765_RETORNO.xml'
  );
});

test('buildFiscalDownloadFilename maps ARMAZENAGEM to REMESSA', () => {
  assert.equal(resolveFiscalTypeLabel('ARMAZENAGEM'), 'REMESSA');
  assert.equal(resolveFiscalTypeLabel('REMESSA'), 'REMESSA');
  assert.equal(resolveFiscalTypeLabel('RETORNO'), 'RETORNO');

  assert.equal(
    buildFiscalDownloadFilename({
      rg: '99887766',
      logomarca: 'Guaraná Antarctica',
      nfNumber: '554433',
      nfType: 'ARMAZENAGEM',
      ext: 'xml',
    }),
    '99887766_GUARANA_ANTARCTICA_554433_REMESSA.xml'
  );

  assert.equal(
    buildFiscalDownloadFilename({
      rg: '99887766',
      logomarca: 'SKOL',
      nfNumber: '554433',
      nfType: 'ARMAZENAGEM',
      ext: 'pdf',
    }),
    '99887766_SKOL_554433_REMESSA.pdf'
  );
});

test('buildFiscalDownloadFilename uses safe fallbacks and prevents traversal or header injection', () => {
  assert.equal(
    buildFiscalDownloadFilename({
      rg: '12345',
      logomarca: '',
      nfNumber: null,
      nfType: 'RETORNO',
      ext: 'pdf',
    }),
    '12345_SEM_LOGO_SEM_NF_RETORNO.pdf'
  );

  const dangerous = buildFiscalDownloadFilename({
    rg: '../12345\r\nEvil',
    logomarca: 'Logo/../../Secret',
    nfNumber: 'NF: 42; drop',
    nfType: 'ARMAZENAGEM',
    ext: '.XML',
  });
  assert.ok(!dangerous.includes('/'));
  assert.ok(!dangerous.includes('\\'));
  assert.ok(!dangerous.includes('..'));
  assert.ok(!dangerous.includes('\r'));
  assert.ok(!dangerous.includes('\n'));
  assert.equal(dangerous, '12345_EVIL_LOGO_SECRET_NF_42_DROP_REMESSA.xml');
});
