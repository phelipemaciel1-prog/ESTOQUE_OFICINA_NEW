import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FISCAL_RETURN_NATURE_TEXT,
  buildFiscalDownloadFilename,
  buildFiscalReturnReferenceText,
  isInternalDanfeMirrorPdf,
  resolveFiscalTypeLabel,
} from './fiscalFilename.ts';
import { getFiscalPairStatus, getNfRetornoStageFromStatus } from './nfRetorno.ts';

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

test('getFiscalPairStatus distinguishes REMESSA_ONLY, BOTH_OK, RETORNO_ONLY, and NONE', () => {
  const onlyRemessa = getFiscalPairStatus({
    nf_armazenagem_has_xml: 1,
    nf_armazenagem_num: '5511',
    nf_retorno_status: 'Pendente',
  });
  assert.equal(onlyRemessa.state, 'REMESSA_ONLY');
  assert.equal(onlyRemessa.hasRemessa, true);
  assert.equal(onlyRemessa.hasRetorno, false);

  const bothOk = getFiscalPairStatus({
    nf_armazenagem_has_xml: 1,
    nf_armazenagem_num: '5511',
    nf_retorno_has_xml: 1,
    nf_retorno_num: '9922',
    nf_retorno_status: 'Enviada MTF',
  });
  assert.equal(bothOk.state, 'BOTH_OK');

  const onlyRetorno = getFiscalPairStatus({
    nf_retorno_status: 'Enviada MTF',
    nf_retorno_num: '9922',
  });
  assert.equal(onlyRetorno.state, 'RETORNO_ONLY');

  const none = getFiscalPairStatus({
    nf_retorno_status: 'Sem NF Armazenagem',
  });
  assert.equal(none.state, 'NONE');
  assert.equal(none.hasRemessa, false);
  assert.equal(none.hasRetorno, false);
});

test('getNfRetornoStageFromStatus only treats explicit Enviada MTF as ENVIADA_MTF', () => {
  assert.equal(getNfRetornoStageFromStatus('Documento anexado'), 'PENDENTE');
  assert.equal(getNfRetornoStageFromStatus('Emitida'), 'PENDENTE');
  assert.equal(getNfRetornoStageFromStatus('Conferida'), 'PENDENTE');
  assert.equal(getNfRetornoStageFromStatus('Pendente'), 'PENDENTE');
  assert.equal(getNfRetornoStageFromStatus('Enviada MTF'), 'ENVIADA_MTF');
  assert.equal(getNfRetornoStageFromStatus('Enviada'), 'ENVIADA_MTF');
  assert.equal(getNfRetornoStageFromStatus('Recolhido'), 'RECOLHIDO');
  assert.equal(getNfRetornoStageFromStatus('Sem NF Armazenagem'), 'SEM_NF_ARMAZENAGEM');
});

test('isInternalDanfeMirrorPdf identifies internal mirror PDFs and allows real attached PDFs', () => {
  assert.equal(isInternalDanfeMirrorPdf('DANFE_NF_12345_87654321.pdf'), true);
  assert.equal(isInternalDanfeMirrorPdf('DANFE_NF_SN_XML.pdf'), true);
  assert.equal(
    isInternalDanfeMirrorPdf('nota.pdf', '%PDF-1.3 /Subject (TEC_ESPELHO_DANFE_INTERNO)'),
    true
  );
  assert.equal(
    isInternalDanfeMirrorPdf('nota.pdf', '%PDF-1.3 Espelho DANFE gerado localmente'),
    true
  );
  assert.equal(
    isInternalDanfeMirrorPdf('NF_12345_METALFRIO.pdf', '%PDF-1.4 /Producer (NFePHP)'),
    false
  );
  assert.equal(
    isInternalDanfeMirrorPdf('DANFE_12345.pdf', '%PDF-1.4 /Producer (ACBrNFe)'),
    false
  );
});

test('fiscal copyable return texts format natureza and NF armazenagem reference accurately', () => {
  assert.equal(
    FISCAL_RETURN_NATURE_TEXT,
    'RETORNO DE MERCADORIA DEPOSITADO EM DEPOSITO'
  );
  assert.equal(
    buildFiscalReturnReferenceText('123456'),
    'REFERENTE A NF 123456 - DEVOLUCAO DE MERCADORIA DEPOSITADA EM DEPOSITO FECHADO (SUCATA/RECAP), CONFORME NF DE ARMAZENAGEM DE ORIGEM.'
  );
  assert.equal(
    buildFiscalReturnReferenceText(''),
    'REFERENTE A NF ______ - DEVOLUCAO DE MERCADORIA DEPOSITADA EM DEPOSITO FECHADO (SUCATA/RECAP), CONFORME NF DE ARMAZENAGEM DE ORIGEM.'
  );
});


