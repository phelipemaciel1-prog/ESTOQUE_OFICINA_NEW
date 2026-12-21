import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  assertSafeWindowsBatchPath,
  authorizeAndPrepareOficinaState,
  buildSafeWindowsUpdateBat,
  filterAllowedSettingsForUser,
  findBackendOrderDuplicateConflict,
  getSafeServingMeta,
  getTechnicianLockReasonMessage,
  inspectAndValidateUpload,
  isOrderAuthorizedForTechnicianState,
  isOrderConcludedState,
  isOrderLockedForTechnicianState,
  isOrderWaitingTrocaPecaApprovalState,
  isParecerTrocaDePecaState,
  OFICINA_UPLOAD_FORMATS,
  sanitizeTechnicianOrderMutation,
  sanitizeUpdateFilename,
  SEGREGATED_UPLOAD_FORMATS,
  STOCK_UPLOAD_FORMATS,
} from './securityHelpers.ts';

describe('filterAllowedSettingsForUser', () => {
  const sampleRows = [
    { key: 'company', value_json: '{"name":"REFRIMAXX"}' },
    { key: 'theme', value_json: '{"mode":"light"}' },
    { key: 'backup_config', value_json: '{"auto":true}' },
    { key: 'admin_diarias_config', value_json: '{"limit":10}' },
    { key: 'remote_tunnel_config', value_json: '{"tunnelToken":"SECRET_TOKEN_XYZ"}' },
    { key: 'https_config', value_json: '{"privateKeyPem":"PRIVATE_KEY"}' },
  ];

  it('oculta segredos de túnel, HTTPS e configurações internas para perfil comum', () => {
    const res = filterAllowedSettingsForUser(sampleRows, 'OPERADOR', ['view_stock']);
    assert.ok('company' in res);
    assert.ok('theme' in res);
    assert.equal('backup_config' in res, false);
    assert.equal('admin_diarias_config' in res, false);
    assert.equal('remote_tunnel_config' in res, false);
    assert.equal('https_config' in res, false);
  });

  it('nunca expõe remote_tunnel_config ou https_config via /api/settings nem para ADMINISTRADOR', () => {
    const res = filterAllowedSettingsForUser(sampleRows, 'ADMINISTRADOR', []);
    assert.ok('backup_config' in res);
    assert.ok('admin_diarias_config' in res);
    assert.equal('remote_tunnel_config' in res, false);
    assert.equal('https_config' in res, false);
  });
});

describe('inspectAndValidateUpload & getSafeServingMeta', () => {
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n', 'latin1');

  it('aceita formatos autorizados com assinatura binária real na Oficina', () => {
    const pngRes = inspectAndValidateUpload(validPng, 'foto.png', 'image/png', OFICINA_UPLOAD_FORMATS);
    assert.equal(pngRes.format, 'png');
    assert.equal(pngRes.mimeType, 'image/png');

    const jpgRes = inspectAndValidateUpload(validJpg, 'foto.jpeg', 'image/jpeg', OFICINA_UPLOAD_FORMATS);
    assert.equal(jpgRes.format, 'jpg');

    const pdfRes = inspectAndValidateUpload(validPdf, 'laudo.pdf', 'application/pdf', OFICINA_UPLOAD_FORMATS);
    assert.equal(pdfRes.format, 'pdf');
  });

  it('bloqueia HTML, SVG, JS, executável PE e arquivo disfarçado com extensão de imagem', () => {
    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from('<html><script>alert(1)</script></html>'),
          'evil.html',
          'text/html',
          OFICINA_UPLOAD_FORMATS
        ),
      /Extensão|bloqueado|não permitida/i
    );
    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
          'icon.svg',
          'image/svg+xml',
          OFICINA_UPLOAD_FORMATS
        ),
      /Extensão|bloqueado/i
    );
    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from('<html><script>alert(1)</script></html>'),
          'disfarce.jpg',
          'image/jpeg',
          OFICINA_UPLOAD_FORMATS
        ),
      /Conteúdo real/i
    );
    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
          'payload.pdf',
          'application/pdf',
          OFICINA_UPLOAD_FORMATS
        ),
      /executável/i
    );
    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from('console.log(1)'),
          'run.js',
          'application/javascript',
          SEGREGATED_UPLOAD_FORMATS
        ),
      /Extensão|bloqueado/i
    );
  });

  it('valida XML seguro e bloqueia XML com stylesheet/script ativo, forçando download em anexo', () => {
    const safeXml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe /></nfeProc>', 'utf8');
    const okXml = inspectAndValidateUpload(safeXml, 'nota.xml', 'application/xml', STOCK_UPLOAD_FORMATS);
    assert.equal(okXml.format, 'xml');

    assert.throws(
      () =>
        inspectAndValidateUpload(
          Buffer.from('<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="x"?><nfe />'),
          'xss.xml',
          'application/xml',
          STOCK_UPLOAD_FORMATS
        ),
      /XML inválido/i
    );

    const serveXml = getSafeServingMeta('text/xml', 'nota.xml');
    assert.equal(serveXml.forceAttachment, true);
    assert.equal(serveXml.contentType, 'application/xml');

    const serveHtml = getSafeServingMeta('text/html', 'bad.html');
    assert.equal(serveHtml.forceAttachment, true);
    assert.equal(serveHtml.contentType, 'application/octet-stream');
  });
});

describe('authorizeAndPrepareOficinaState', () => {
  const baseOrder = { id: 'os-1', rg: 'RG100', statusOS: 'ABERTA', situacao: 'EM ANÁLISE', tecnicoResponsavel: 'Técnico 1' };
  const baseConfig = { slaDays: 5, partsStock: { COMPRESSOR: { qty: 2 } } };

  it('impede criação/conclusão/exclusão de OS e alteração de catálogo/regras sem permissão', () => {
    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [baseOrder],
          nextOrders: [baseOrder, { id: 'os-2', rg: 'RG200', statusOS: 'ABERTA' }],
          prevParts: ['COMPRESSOR'],
          nextParts: ['COMPRESSOR'],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /criar novas ordens/i
    );

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [baseOrder],
          nextOrders: [{ ...baseOrder, statusOS: 'CONCLUIDA', concluidoManual: true }],
          prevParts: ['COMPRESSOR'],
          nextParts: ['COMPRESSOR'],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /concluir ordem/i
    );

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [baseOrder],
          nextOrders: [baseOrder],
          prevParts: ['COMPRESSOR'],
          nextParts: ['COMPRESSOR', 'TERMOSTATO'],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /catálogo global/i
    );

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [baseOrder],
          nextOrders: [baseOrder],
          prevParts: ['COMPRESSOR'],
          nextParts: ['COMPRESSOR'],
          prevConfig: baseConfig,
          nextConfig: { ...baseConfig, slaDays: 99 },
        }),
      /regras e configurações/i
    );

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'OPERADOR',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [baseOrder],
          nextOrders: [],
          prevParts: ['COMPRESSOR'],
          nextParts: ['COMPRESSOR'],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
          allowEmptyOverwrite: true,
        }),
      /excluir ordens/i
    );
  });

  it('permite edição legítima e protege regras mesmo quando outra operação ocorre em conjunto', () => {
    const res = authorizeAndPrepareOficinaState({
      role: 'TECNICO',
      permissions: ['view_oficina', 'edit_os'],
      prevOrders: [baseOrder],
      nextOrders: [{ ...baseOrder, situacao: 'AGUARDANDO PEÇA' }],
      prevParts: ['COMPRESSOR'],
      nextParts: ['COMPRESSOR'],
      prevConfig: baseConfig,
      nextConfig: { slaDays: 999, partsStock: { COMPRESSOR: { qty: 1 } } },
    });
    assert.equal(res.effectiveOrders[0].situacao, 'AGUARDANDO PEÇA');
    assert.equal(res.effectiveConfig?.slaDays, 5);
    assert.deepEqual(res.effectiveConfig?.partsStock, { COMPRESSOR: { qty: 1 } });
  });

  it('preserva ordens ausentes em snapshot defasado (merge-safe) e só remove com allowReplaceAll explícito', () => {
    const orderA = { id: 'os-a', rg: 'RG-100', situacaoAtual: 'EM ABERTO' };
    const orderB = { id: 'os-b', rg: 'RG-200', situacaoAtual: 'EM ABERTO' };

    const mergeSafe = authorizeAndPrepareOficinaState({
      role: 'OPERADOR',
      permissions: ['view_oficina', 'edit_os'],
      prevOrders: [orderA, orderB],
      nextOrders: [{ ...orderA, situacaoAtual: 'EM ANÁLISE' }],
      prevParts: ['COMPRESSOR'],
      nextParts: ['COMPRESSOR'],
      prevConfig: baseConfig,
      nextConfig: baseConfig,
    });
    assert.equal(mergeSafe.effectiveOrders.length, 2);
    assert.deepEqual(mergeSafe.removedOrderIds, []);
    assert.ok(mergeSafe.effectiveOrders.some((o) => o.id === 'os-b'));

    const replaceRes = authorizeAndPrepareOficinaState({
      role: 'ADMINISTRADOR',
      permissions: ['delete_os', 'edit_os'],
      prevOrders: [orderA, orderB],
      nextOrders: [orderA],
      prevParts: ['COMPRESSOR'],
      nextParts: ['COMPRESSOR'],
      prevConfig: baseConfig,
      nextConfig: baseConfig,
      allowReplaceAll: true,
    });
    assert.equal(replaceRes.effectiveOrders.length, 1);
    assert.deepEqual(replaceRes.removedOrderIds, ['os-b']);
  });

  it('detecta conclusão por situacaoAtual e dataFinalizacao e bloqueia RG/OS duplicados no backend', () => {
    assert.equal(isOrderConcludedState({ id: '1', situacaoAtual: 'CONCLUÍDO' }), true);
    assert.equal(isOrderConcludedState({ id: '2', dataFinalizacao: '15/12/2026' }), true);
    assert.equal(isOrderConcludedState({ id: '3', situacaoAtual: 'EM ANÁLISE' }), false);

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [{ id: 'os-1', rg: 'RG-1', situacaoAtual: 'EM ANÁLISE', autorizadoTecnico: true }],
          nextOrders: [{ id: 'os-1', rg: 'RG-1', situacaoAtual: 'CONCLUÍDO', autorizadoTecnico: true }],
          prevParts: [],
          nextParts: [],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /concluir ordem/i
    );

    const existing = [
      { id: 'open-no-os', rg: '2210-2073-4', osOrcamento: '', situacaoAtual: 'EM ABERTO' },
      { id: 'done-1', rg: '9999-1', osOrcamento: 'OS-900', concluidoManual: true, situacaoAtual: 'CONCLUÍDO' },
    ];
    const dupRg = findBackendOrderDuplicateConflict(existing, {
      id: 'new-1',
      rg: '221020734',
      osOrcamento: '',
      situacaoAtual: 'PENDENTE',
    });
    assert.equal(dupRg?.code, 'DUPLICATE_OPEN_RG');

    const allowedAfterDone = findBackendOrderDuplicateConflict(existing, {
      id: 'new-2',
      rg: '99991',
      osOrcamento: 'OS-901',
      situacaoAtual: 'PENDENTE',
    });
    assert.equal(allowedAfterDone, null);

    const dupOrc = findBackendOrderDuplicateConflict(existing, {
      id: 'new-3',
      rg: '77777',
      osOrcamento: 'os-900',
      situacaoAtual: 'PENDENTE',
    });
    assert.equal(dupOrc?.code, 'DUPLICATE_OS_ORCAMENTO');
  });

  it('bloqueia alteração por TÉCNICO quando OS está aguardando conferência, conferida, concluída ou sem autorização', () => {
    assert.equal(isOrderLockedForTechnicianState({ id: '1', situacaoAtual: 'AGUARDANDO CONFERÊNCIA', autorizadoTecnico: true }), true);
    assert.equal(isOrderLockedForTechnicianState({ id: '2', conferido: true, situacaoAtual: 'CONFERIDO', autorizadoTecnico: true }), true);
    assert.equal(isOrderLockedForTechnicianState({ id: '3', concluidoManual: true, situacaoAtual: 'CONCLUÍDA', autorizadoTecnico: true }), true);
    assert.equal(isOrderLockedForTechnicianState({ id: '4', situacaoAtual: 'EM CONSERTO', autorizadoTecnico: true }), false);
    assert.equal(isOrderLockedForTechnicianState({ id: '4b', situacaoAtual: 'EM CONSERTO', tecnicoResponsavel: 'Carlos' }), false);
    assert.equal(isOrderLockedForTechnicianState({ id: '4c', situacaoAtual: 'EM CONSERTO' }), true);
    assert.equal(
      isOrderLockedForTechnicianState({
        id: '5',
        concluidoManual: false,
        dataFinalizacao: '15/12/2026',
        situacaoAtual: 'EM CONSERTO',
        autorizadoTecnico: true,
      }),
      false
    );

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [{ id: 'os-locked', rg: 'RG-9', situacaoAtual: 'AGUARDANDO CONFERÊNCIA' }],
          nextOrders: [{ id: 'os-locked', rg: 'RG-9', situacaoAtual: 'EM CONSERTO' }],
          prevParts: [],
          nextParts: [],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /bloqueada para edição pelo técnico/i
    );
  });

  it('bloqueia alterações por TÉCNICO em OS bloqueada pela Oficina com motivo e permite desbloqueio por OPERADOR', () => {
    const blockedOrder = {
      id: 'blk-1',
      rg: 'RG-BLK',
      situacaoAtual: 'EM CONSERTO',
      bloqueado: true,
      bloqueadoMotivo: 'Aguardando diretoria',
    };
    assert.equal(isOrderLockedForTechnicianState(blockedOrder), true);

    const lockMessage = getTechnicianLockReasonMessage(blockedOrder);
    assert.match(lockMessage, /bloqueada pela Oficina/i);
    assert.match(lockMessage, /Aguardando diretoria/);

    assert.throws(
      () =>
        authorizeAndPrepareOficinaState({
          role: 'TECNICO',
          permissions: ['view_oficina', 'edit_os'],
          prevOrders: [blockedOrder],
          nextOrders: [{ ...blockedOrder, situacaoAtual: 'TESTES' }],
          prevParts: [],
          nextParts: [],
          prevConfig: baseConfig,
          nextConfig: baseConfig,
        }),
      /Aguardando diretoria/
    );

    const unblockedRes = authorizeAndPrepareOficinaState({
      role: 'OPERADOR',
      permissions: ['view_oficina', 'edit_os'],
      prevOrders: [blockedOrder],
      nextOrders: [{ ...blockedOrder, bloqueado: false, bloqueadoMotivo: '' }],
      prevParts: [],
      nextParts: [],
      prevConfig: baseConfig,
      nextConfig: baseConfig,
    });
    assert.equal(unblockedRes.effectiveOrders[0].bloqueado, false);
  });

  it('aplica regra de autorização explícita/legada e bloqueio de TROCA DE PEÇA aguardando aprovação ADM', () => {
    // Regra de autorização: explícita ou legada já atribuída; nunca libera OS sem atribuição
    assert.equal(isOrderAuthorizedForTechnicianState({ id: 'a1', autorizadoTecnico: true }), true);
    assert.equal(isOrderAuthorizedForTechnicianState({ id: 'a2', autorizadoTecnico: false, tecnicoResponsavel: 'João' }), false);
    assert.equal(isOrderAuthorizedForTechnicianState({ id: 'a3', tecnicoResponsavel: 'João' }), true);
    assert.equal(isOrderAuthorizedForTechnicianState({ id: 'a4' }), false);

    // Mensagem de bloqueio para OS não autorizada instrui Solicitar abertura
    assert.match(getTechnicianLockReasonMessage({ id: 'a4', situacaoAtual: 'PENDENTE' }), /Solicitar abertura/i);

    // Regra de parecer TROCA DE PEÇA (exclusiva, sem Metalfrio — apenas AGUARDANDO_ADM)
    assert.equal(isParecerTrocaDePecaState('TROCA DE PEÇA'), true);
    assert.equal(isParecerTrocaDePecaState('Troca de Peca'), true);
    assert.equal(isParecerTrocaDePecaState('HIGIENIZAÇÃO'), false);

    const prevAuthorized = {
      id: 'tp-1',
      rg: 'RG-TP1',
      situacaoAtual: 'EM CONSERTO',
      autorizadoTecnico: true,
      parecerTecnico: 'EM ANÁLISE',
    };

    // 1ª vez que o técnico marca TROCA DE PEÇA = pedido inicial de peças (NÃO exige aprovação ADM nem trava, mas técnico não pode se auto-aprovar nem alterar autorização)
    const firstPartRequest = sanitizeTechnicianOrderMutation(
      prevAuthorized,
      {
        ...prevAuthorized,
        parecerTecnico: 'TROCA DE PEÇA',
        trocaPecaAprovacaoStatus: 'APROVADO',
        autorizadoTecnico: false,
      },
      'Técnico João',
      '17/12/2026 09:50'
    );
    assert.equal(firstPartRequest.trocaPecaAprovacaoStatus, '');
    assert.equal(firstPartRequest.trocaPecaPedidoInicialEm, '17/12/2026 09:50');
    assert.equal(firstPartRequest.trocaPecaPedidoInicialPor, 'Técnico João');
    assert.equal(firstPartRequest.autorizadoTecnico, true); // técnico não pode alterar flag de autorização
    assert.equal(isOrderWaitingTrocaPecaApprovalState(firstPartRequest), false);
    assert.equal(isOrderLockedForTechnicianState(firstPartRequest), false);

    // 2ª vez marcando TROCA DE PEÇA (após pedido inicial já concluído/enviado) -> servidor força AGUARDANDO_ADM e impede auto-aprovação
    const prevAfterInitialSent = {
      ...firstPartRequest,
      trocaPecaPedidoInicialEnviado: true,
    };
    const sanitized = sanitizeTechnicianOrderMutation(
      prevAfterInitialSent,
      {
        ...prevAfterInitialSent,
        parecerTecnico: 'TROCA DE PEÇA',
        trocaPecaAprovacaoStatus: 'APROVADO',
        autorizadoTecnico: false,
      },
      'Técnico João',
      '17/12/2026 10:00'
    );
    assert.equal(sanitized.trocaPecaAprovacaoStatus, 'AGUARDANDO_ADM');
    assert.equal(sanitized.autorizadoTecnico, true);
    assert.equal(isOrderWaitingTrocaPecaApprovalState(sanitized), true);
    assert.equal(isOrderLockedForTechnicianState(sanitized), true);
    assert.match(getTechnicianLockReasonMessage(sanitized), /aguardando aprovação do ADM/i);

    // Quando ADM recusa, status fica RECUSADO (não trava em AGUARDANDO_ADM) e técnico não pode adulterar trocaPecaRecusado*
    const refusedByAdm = {
      ...sanitized,
      trocaPecaAprovacaoStatus: 'RECUSADO',
      trocaPecaRecusadoPor: 'Admin',
      trocaPecaRecusadoEm: '17/12/2026 10:02',
      trocaPecaRecusadoMotivo: 'Peça não autorizada',
    };
    assert.equal(isOrderWaitingTrocaPecaApprovalState(refusedByAdm), false);
    assert.equal(isOrderLockedForTechnicianState(refusedByAdm), false);

    // Ao revisar e salvar novamente TROCA DE PEÇA após recusa, volta para AGUARDANDO_ADM e mantém dados somente leitura protegidos
    const resubmittedByTech = sanitizeTechnicianOrderMutation(
      refusedByAdm,
      {
        ...refusedByAdm,
        parecerTecnico: 'TROCA DE PEÇA',
        resumoPecas: 'TERMOSTATO',
        trocaPecaRecusadoMotivo: 'Adulterado',
      },
      'Técnico João',
      '17/12/2026 10:03'
    );
    assert.equal(resubmittedByTech.trocaPecaAprovacaoStatus, 'AGUARDANDO_ADM');
    assert.equal(resubmittedByTech.trocaPecaRecusadoMotivo, '');

    // Quando ADM aprova, técnico pode prosseguir normalmente
    const approvedByAdm = { ...sanitized, trocaPecaAprovacaoStatus: 'APROVADO', trocaPecaAprovadoPor: 'Admin' };
    assert.equal(isOrderWaitingTrocaPecaApprovalState(approvedByAdm), false);
    assert.equal(isOrderLockedForTechnicianState(approvedByAdm), false);

    // Outros pareceres não ativam bloqueio de aprovação
    const sanitizedOther = sanitizeTechnicianOrderMutation(
      prevAuthorized,
      { ...prevAuthorized, parecerTecnico: 'HIGIENIZAÇÃO' },
      'Técnico João',
      '17/12/2026 10:05'
    );
    assert.equal(isOrderWaitingTrocaPecaApprovalState(sanitizedOther), false);
  });
});

describe('Windows .bat & ExcelJS/unzipper compatibility', () => {
  it('rejeita metacaracteres de shell em caminhos e sanitiza nome de arquivo', () => {
    assert.throws(() => assertSafeWindowsBatchPath('C:\\TEC&calc.exe', 'appDir'), /inválido/i);
    assert.throws(() => assertSafeWindowsBatchPath('C:\\TEC\ncalc', 'tecRoot'), /inválido/i);
    assert.equal(sanitizeUpdateFilename('..\\..\\evil&cmd.zip'), 'evil_cmd.zip');

    const bat = buildSafeWindowsUpdateBat({
      pid: 1234,
      appDir: 'C:\\Program Files\\ControleEstoqueTEC',
      stagedAppDir: 'C:\\TEC\\updates\\staged',
      setupExeTarget: null,
      tecRoot: 'C:\\TEC',
      rollbackHint: 'C:\\TEC\\backups\\pre_update',
    });
    assert.ok(bat.includes('DisableDelayedExpansion'));
    assert.ok(bat.includes('$env:TEC_APP_DIR'));
  });

  it('gera e lê planilha XLSX via ExcelJS usando unzipper atualizado', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Teste');
    ws.addRow(['RG', 'Modelo']);
    ws.addRow(['100200', 'VRS16']);
    const buf = await wb.xlsx.writeBuffer();

    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(buf as unknown as Parameters<typeof wb2.xlsx.load>[0]);
    const readRow = wb2.getWorksheet('Teste')?.getRow(2).values as Array<unknown>;
    assert.equal(readRow[1], '100200');
    assert.equal(readRow[2], 'VRS16');
  });
});
