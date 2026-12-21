import {
  ServiceOrder,
  AppConfig,
  ChecklistPdfData,
  OrderPriority,
  OrderPauseReason,
  DEFAULT_CHECKLIST_PDF_CONFIG,
  DEFAULT_CONFIG,
  INITIAL_PARTS,
  DEFAULT_FEATURE_TOGGLES,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  DEFAULT_QR_LABEL_TYPES,
  DEFAULT_OFICINA_COLUMNS,
  DEFAULT_TECHNICIAN_PERMISSIONS,
  OficinaColumnConfig,
  CustomOficinaTab,
  CustomOficinaTabColor,
  OperationalStage,
  isLegacyOrderCompleted,
  normalizeTechPrioritySeal,
} from '../types';

export const ORDERS_STORAGE_KEY = 'c_oficina_orders_v9';
export const PARTS_STORAGE_KEY = 'c_oficina_parts_v9';
export const CONFIG_STORAGE_KEY = 'c_oficina_config_v3';

const LEGACY_ORDER_KEYS = [
  'c_oficina_orders_v9',
  'c_oficina_orders_v8',
  'c_oficina_orders_v7',
  'c_oficina_orders_v6',
  'c_oficina_orders_v5',
  'c_oficina_orders_v4',
  'c_oficina_orders_v3',
  'c_oficina_orders_v2',
  'c_oficina_orders_v1',
  'c_oficina_orders',
];

const LEGACY_PARTS_KEYS = [
  'c_oficina_parts_v9',
  'c_oficina_parts_v8',
  'c_oficina_parts_v7',
  'c_oficina_parts_v6',
  'c_oficina_parts_v5',
  'c_oficina_parts_v4',
  'c_oficina_parts_v3',
  'c_oficina_parts_v2',
  'c_oficina_parts_v1',
  'c_oficina_parts',
];

const LEGACY_CONFIG_KEYS = [
  'c_oficina_config_v3',
  'c_oficina_config_v2',
  'c_oficina_config_v1',
  'c_oficina_config',
];

export function normalizeOrderRecord(
  raw: Partial<ServiceOrder> | Record<string, unknown>,
  idx: number
): ServiceOrder {
  const record: Record<string, unknown> = { ...raw };
  const normalizeKey = (key: string) =>
    key
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  const normalizedKeys = new Map(
    Object.keys(record).map(
      (key) => [normalizeKey(key), key] as const
    )
  );
  const value = (key: string): unknown => {
    if (record[key] !== undefined) return record[key];
    const actualKey = normalizedKeys.get(normalizeKey(key));
    return actualKey === undefined ? undefined : record[actualKey];
  };
  const text = (key: string, fallback = ''): string => {
    const result = value(key);
    return result === undefined || result === null || result === '' ? fallback : String(result);
  };
  const array = <T,>(key: string): T[] => {
    const result = value(key);
    return Array.isArray(result) ? result as T[] : [];
  };

  const situacaoAtual = text('situacaoAtual', 'EM ABERTO');
  const statusOS = text('statusOS');
  const rawConcluidoManual = value('concluidoManual');
  const concluidoManual =
    typeof rawConcluidoManual === 'boolean'
      ? rawConcluidoManual
      : isLegacyOrderCompleted({ situacaoAtual, statusOS });
  const rawAvaliado = value('avaliado');
  const avaliado = typeof rawAvaliado === 'boolean' ? rawAvaliado : undefined;
  const rawVersion = value('version');
  const version =
    typeof rawVersion === 'number' && Number.isFinite(rawVersion) && rawVersion >= 1
      ? Math.floor(rawVersion)
      : undefined;
  const rawPriority = text('prioridade').trim().toUpperCase();
  const prioridade: OrderPriority | undefined =
    rawPriority === 'URGENTE' || rawPriority === 'ALTA' || rawPriority === 'NORMAL' || rawPriority === 'BAIXA'
      ? (rawPriority as OrderPriority)
      : undefined;
  const rawPause = text('motivoParada').trim().toUpperCase();
  const motivoParada: OrderPauseReason | '' =
    rawPause === 'PECA' || rawPause === 'TECNICO' || rawPause === 'METALFRIO' || rawPause === 'OUTRO'
      ? (rawPause as OrderPauseReason)
      : '';

  return {
    id: text('id') || `migrated-${Date.now()}-${idx}`,
    ...(version !== undefined ? { version } : {}),
    dataAvaliacao: text('dataAvaliacao'),
    dataPrevista: text('dataPrevista'),
    dataFinalizacao: text('dataFinalizacao'),
    ...(prioridade ? { prioridade } : {}),
    cdd: text('cdd'),
    osOrcamento: text('osOrcamento'),
    rg: text('rg'),
    marca: text('marca'),
    modelo: text('modelo'),
    parecerTecnico: text('parecerTecnico'),
    statusChecklist: text('statusChecklist'),
    osReprocesso: text('osReprocesso'),
    statusOS,
    pecasObservacao: text('pecasObservacao'),
    referenciaAmbev: text('referenciaAmbev'),
    pecasSelecionadas: array<string>('pecasSelecionadas'),
    resumoPecas: text('resumoPecas'),
    observacoes: text('observacoes'),
    situacaoAtual,
    motivoParada,
    motivoParadaDetalhe: text('motivoParadaDetalhe'),
    motivoParadaPecaNome: text('motivoParadaPecaNome'),
    motivoParadaEm: text('motivoParadaEm'),
    motivoParadaPor: text('motivoParadaPor'),
    aguardandoConferenciaPor: text('aguardandoConferenciaPor'),
    aguardandoConferenciaEm: text('aguardandoConferenciaEm'),
    aguardandoConferenciaObs: text('aguardandoConferenciaObs'),
    aguardandoConferenciaOrigem:
      text('aguardandoConferenciaOrigem') === 'ESCRITORIO'
        ? 'ESCRITORIO'
        : text('aguardandoConferenciaOrigem') === 'TECNICO'
        ? 'TECNICO'
        : '',
    conferido: Boolean(value('conferido')),
    conferidoEm: text('conferidoEm'),
    conferidoPor: text('conferidoPor'),
    devolvidoAoTecnicoPor: text('devolvidoAoTecnicoPor'),
    devolvidoAoTecnicoEm: text('devolvidoAoTecnicoEm'),
    devolvidoAoTecnicoMotivo: text('devolvidoAoTecnicoMotivo'),
    solicitacaoReabertura: Boolean(value('solicitacaoReabertura')),
    solicitacaoReaberturaPor: text('solicitacaoReaberturaPor'),
    solicitacaoReaberturaEm: text('solicitacaoReaberturaEm'),
    solicitacaoReaberturaMotivo: text('solicitacaoReaberturaMotivo'),
    anexos: array<NonNullable<ServiceOrder['anexos']>[number]>('anexos'),
    tecnicoResponsavel: text('tecnicoResponsavel'),
    checklistTecnico: array<string>('checklistTecnico'),
    temperaturaFinal: text('temperaturaFinal'),
    historico: array<NonNullable<ServiceOrder['historico']>[number]>('historico'),
    estoqueBaixado: array<string>('estoqueBaixado'),
    stockOrigin: Boolean(value('stockOrigin')),
    stockCondicao: text('stockCondicao'),
    integratedSources: Array.isArray(value('integratedSources'))
      ? array<Record<string, unknown>>('integratedSources').map((source, sourceIdx) =>
          normalizeOrderRecord(source, sourceIdx)
        )
      : undefined,
    pecasQuantidades:
      value('pecasQuantidades') && typeof value('pecasQuantidades') === 'object' && !Array.isArray(value('pecasQuantidades'))
        ? (value('pecasQuantidades') as Record<string, number>)
        : undefined,
    pecasObservacoesMapa:
      value('pecasObservacoesMapa') && typeof value('pecasObservacoesMapa') === 'object' && !Array.isArray(value('pecasObservacoesMapa'))
        ? (value('pecasObservacoesMapa') as Record<string, string>)
        : undefined,
    pecasEstoqueAplicadas: Array.isArray(value('pecasEstoqueAplicadas'))
      ? array<Record<string, unknown>>('pecasEstoqueAplicadas')
          .map((item, itemIdx) => {
            const refRaw = String(item?.referenceType || '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 60);
            const referenceType = refRaw === 'AMBEV' ? 'AMB' : refRaw;
            return {
              id: String(item?.id || `ap-${itemIdx}-${Date.now()}`),
              partId: Number(item?.partId || 0) > 0 ? Number(item.partId) : null,
              code: String(item?.code || '').trim().toUpperCase(),
              name: String(item?.name || '').trim(),
              quantity: Math.max(1, Math.floor(Number(item?.quantity || 1))),
              referenceType,
              invoiceNumber: String(item?.invoiceNumber || '').trim(),
              stockDeducted: Boolean(item?.stockDeducted),
              stockDeductedAt: String(item?.stockDeductedAt || ''),
              stockDeductedBy: String(item?.stockDeductedBy || ''),
            };
          })
          .filter((item) => item.name || item.code)
      : undefined,
    encerradoColdOrcamento: Boolean(value('encerradoColdOrcamento')),
    encerradoColdOrcamentoEm: text('encerradoColdOrcamentoEm'),
    encerradoColdOrcamentoPor: text('encerradoColdOrcamentoPor'),
    encerradoColdReprocesso: Boolean(value('encerradoColdReprocesso')),
    encerradoColdReprocessoEm: text('encerradoColdReprocessoEm'),
    encerradoColdReprocessoPor: text('encerradoColdReprocessoPor'),
    lastTouchedBy: text('lastTouchedBy'),
    lastTouchedAt: text('lastTouchedAt'),
    lastTouchedSummary: text('lastTouchedSummary'),
    avaliado,
    avaliadoPor: text('avaliadoPor'),
    avaliadoEm: text('avaliadoEm'),
    avaliadoPorPerfil: text('avaliadoPorPerfil'),
    avaliadoResumo: text('avaliadoResumo'),
    auditadoPor: text('auditadoPor'),
    auditadoEm: text('auditadoEm'),
    auditadoPorPerfil: text('auditadoPorPerfil'),
    auditadoResumo: text('auditadoResumo'),
    enviadoMetalfrio: Boolean(value('enviadoMetalfrio')),
    enviadoMetalfrioEm: text('enviadoMetalfrioEm'),
    enviadoMetalfrioPor: text('enviadoMetalfrioPor'),
    concluidoManual,
    concluidoEm: text('concluidoEm'),
    concluidoPor: text('concluidoPor'),
    etiquetaImpressa: Boolean(value('etiquetaImpressa')),
    etiquetaImpressaEm: text('etiquetaImpressaEm'),
    etiquetaImpressaPor: text('etiquetaImpressaPor'),
    avaliacaoAntiga: Boolean(value('avaliacaoAntiga')),
    avaliacaoAntigaPor: text('avaliacaoAntigaPor'),
    avaliacaoAntigaEm: text('avaliacaoAntigaEm'),
    avaliacaoAntigaNota: text('avaliacaoAntigaNota'),
    prioridadeTecnico: Boolean(value('prioridadeTecnico')),
    prioridadeTecnicoSelo: normalizeTechPrioritySeal(text('prioridadeTecnicoSelo')),
    prioridadeTecnicoUserId:
      typeof value('prioridadeTecnicoUserId') === 'number' && Number.isFinite(value('prioridadeTecnicoUserId') as number)
        ? Number(value('prioridadeTecnicoUserId'))
        : null,
    prioridadeTecnicoUsername: text('prioridadeTecnicoUsername'),
    prioridadeTecnicoNome: text('prioridadeTecnicoNome'),
    prioridadeTecnicoObs: text('prioridadeTecnicoObs'),
    prioridadeTecnicoPor: text('prioridadeTecnicoPor'),
    prioridadeTecnicoEm: text('prioridadeTecnicoEm'),
    checklistPdfData:
      value('checklistPdfData') && typeof value('checklistPdfData') === 'object'
        ? (value('checklistPdfData') as ChecklistPdfData)
        : undefined,
    recados: array<NonNullable<ServiceOrder['recados']>[number]>('recados'),
    recadosLidosEscritorioEm: text('recadosLidosEscritorioEm'),
    recadosLidosTecnicoEm: text('recadosLidosTecnicoEm'),
    bancadaIniciadaEm: text('bancadaIniciadaEm'),
    bancadaIniciadaPor: text('bancadaIniciadaPor'),
    bloqueado: Boolean(value('bloqueado')),
    bloqueadoMotivo: text('bloqueadoMotivo'),
    bloqueadoPor: text('bloqueadoPor'),
    bloqueadoEm: text('bloqueadoEm'),
    pecaLiberadaEm: text('pecaLiberadaEm'),
    pecaLiberadaPor: text('pecaLiberadaPor'),
    pecaLiberadaNome: text('pecaLiberadaNome'),
    prioridadeDiaData: text('prioridadeDiaData'),
    etapaOperacional: (() => {
      const rawStage = text('etapaOperacional').trim().toUpperCase();
      if (
        rawStage === 'AVALIACAO' ||
        rawStage === 'REPARO' ||
        rawStage === 'HIGIENIZACAO' ||
        rawStage === 'TESTE' ||
        rawStage === 'EMBALAGEM'
      ) {
        return rawStage;
      }
      return '';
    })(),
    ...(typeof value('autorizadoTecnico') === 'boolean'
      ? { autorizadoTecnico: value('autorizadoTecnico') as boolean }
      : {}),
    autorizadoPor: text('autorizadoPor'),
    autorizadoEm: text('autorizadoEm'),
    solicitacaoAbertura: Boolean(value('solicitacaoAbertura')),
    solicitacaoAberturaPor: text('solicitacaoAberturaPor'),
    solicitacaoAberturaEm: text('solicitacaoAberturaEm'),
    solicitacaoAberturaMotivo: text('solicitacaoAberturaMotivo'),
    solicitacaoAberturaRecusadaEm: text('solicitacaoAberturaRecusadaEm'),
    solicitacaoAberturaRecusadaPor: text('solicitacaoAberturaRecusadaPor'),
    solicitacaoAberturaRecusadaMotivo: text('solicitacaoAberturaRecusadaMotivo'),
    trocaPecaAprovacaoStatus: (() => {
      const rawTroca = text('trocaPecaAprovacaoStatus').trim().toUpperCase();
      if (rawTroca === 'AGUARDANDO_ADM' || rawTroca === 'APROVADO' || rawTroca === 'RECUSADO') {
        return rawTroca;
      }
      return '';
    })(),
    trocaPecaAprovacaoSolicitadaEm: text('trocaPecaAprovacaoSolicitadaEm'),
    trocaPecaAprovacaoSolicitadaPor: text('trocaPecaAprovacaoSolicitadaPor'),
    trocaPecaAprovadoPor: text('trocaPecaAprovadoPor'),
    trocaPecaAprovadoEm: text('trocaPecaAprovadoEm'),
    trocaPecaRecusadoPor: text('trocaPecaRecusadoPor'),
    trocaPecaRecusadoEm: text('trocaPecaRecusadoEm'),
    trocaPecaRecusadoMotivo: text('trocaPecaRecusadoMotivo'),
    trocaPecaPedidoInicialEnviado: Boolean(value('trocaPecaPedidoInicialEnviado')),
    trocaPecaPedidoInicialEm: text('trocaPecaPedidoInicialEm'),
    trocaPecaPedidoInicialPor: text('trocaPecaPedidoInicialPor'),
    ultimoEnvioTecnicoEm: text('ultimoEnvioTecnicoEm'),
    ultimoEnvioTecnicoPor: text('ultimoEnvioTecnicoPor'),
    ultimoEnvioTecnicoTipo: text('ultimoEnvioTecnicoTipo'),
    ultimoEnvioTecnicoResumo: text('ultimoEnvioTecnicoResumo'),
    devolvidoAoAdm: Boolean(value('devolvidoAoAdm')),
    devolvidoAoAdmMotivo: text('devolvidoAoAdmMotivo'),
    devolvidoAoAdmPor: text('devolvidoAoAdmPor'),
    devolvidoAoAdmEm: text('devolvidoAoAdmEm'),
    devolvidoAoAdmResolvidoEm: text('devolvidoAoAdmResolvidoEm'),
    devolvidoAoAdmResolvidoPor: text('devolvidoAoAdmResolvidoPor'),
    devolvidoAoAdmResposta: text('devolvidoAoAdmResposta'),
    customTabId: text('customTabId'),
    pinnedTabId: text('pinnedTabId') as ServiceOrder['pinnedTabId'],
  };
}

function normalizeMenuToken(val: string): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

const KNOWN_LEGACY_PARECERES = new Set([
  'AGUARDANDO DIAGNOSTICO',
  'AGUARDANDO AVALIACAO',
  'HIGIENIZACAO',
  'PINTURA',
  'TROCA DE PECA',
  'PINTURA/PECA',
  'PINTURA / FUNILARIA',
  'HIGIENIZACAO + PINTURA',
  'HIGIENIZACAO + TROCA DE PECA',
  'REOPERACAO DE GAS / REFRIGERACAO',
  'REFRIGERACAO / GAS',
  'REVISAO ELETRICA',
  'MANUTENCAO PREVENTIVA',
  'MANUTENCAO CORRETIVA',
  'REPARO CONCLUIDO',
  'AGUARDANDO PECAS',
  'TESTE FINALIZADO (OK)',
  'CONDENADO / SUCATA',
  'SUCATA',
]);

const KNOWN_LEGACY_CHECKLISTS = new Set([
  'PENDENTE',
  'AG. CHECKLIST',
  'DADOS INCOMPLETOS',
  'CHECKLIST FEITO',
  'FEITO',
  'OK',
  'NAO FAZER',
]);

const KNOWN_LEGACY_STATUS_AND_SITUACOES = new Set([
  'ABERTA / ENTRADA',
  'EM ANALISE TECNICA',
  'AG. CHECKLIST',
  'AG. RETORNO MTF',
  'AGUARDANDO APROVACAO',
  'ORCAMENTO APROVADO',
  'EM EXECUCAO / REPARO',
  'EM TESTES FINAIS',
  'ENCERRADA',
  'ENCERRADO',
  'OK',
  'CANCELADA',
  'CANCELADO',
  'EM ABERTO',
  'AGUARDANDO CHECKLIST',
  'AGUARDANDO RETORNO MTF',
  'AGUARDANDO PECAS',
  'AGUARDANDO PECA',
  'EM ANDAMENTO',
  'EM REPROCESSO',
  'EM TESTE FINAL',
  'CONCLUIDO',
  'CONCLUIDA',
  'PRONTO PARA RETIRADA',
  'CANCELADO / SUCATA',
  'PENDENTE',
  'ABRIR OS ORCAMENTO',
  'ABRIR OS REPROCESSO',
  'NAO INTEGROU',
]);

function migrateMenuPreservingCustom(
  existingLists: Array<string[] | undefined | null>,
  knownLegacyTokens: Set<string>,
  newDefaults: string[]
): string[] {
  const result = [...newDefaults];
  const seen = new Set(result.map(normalizeMenuToken));

  for (const list of existingLists) {
    if (!Array.isArray(list)) continue;
    for (const rawItem of list) {
      const trimmed = String(rawItem || '').trim();
      if (!trimmed) continue;
      const token = normalizeMenuToken(trimmed);
      if (knownLegacyTokens.has(token) || seen.has(token)) continue;
      seen.add(token);
      result.push(trimmed);
    }
  }
  return result;
}

export function mergeWithDefaultConfig(raw: Partial<AppConfig> | null | undefined): AppConfig {
  if (!raw) return DEFAULT_CONFIG;
  const shouldUnifyMenus = !raw.menusUnifiedV1Migrated;
  const shouldMigratePintura = !raw.menusPinturaV2Migrated;

  let pareceres = shouldUnifyMenus
    ? migrateMenuPreservingCustom([raw.pareceres], KNOWN_LEGACY_PARECERES, DEFAULT_CONFIG.pareceres)
    : Array.isArray(raw.pareceres) && raw.pareceres.length > 0
      ? raw.pareceres
      : DEFAULT_CONFIG.pareceres;

  if (shouldMigratePintura) {
    const seen = new Set<string>();
    const nextPareceres: string[] = [];
    for (const item of pareceres) {
      const trimmed = String(item || '').trim();
      if (!trimmed) continue;
      const mapped = normalizeMenuToken(trimmed) === 'PINTURA / FUNILARIA' ? 'PINTURA' : trimmed;
      const token = normalizeMenuToken(mapped);
      if (seen.has(token)) continue;
      seen.add(token);
      nextPareceres.push(mapped);
    }
    pareceres = nextPareceres;
  }

  const statusChecklistList = shouldUnifyMenus
    ? migrateMenuPreservingCustom(
        [raw.statusChecklistList],
        KNOWN_LEGACY_CHECKLISTS,
        DEFAULT_CONFIG.statusChecklistList
      )
    : Array.isArray(raw.statusChecklistList) && raw.statusChecklistList.length > 0
      ? raw.statusChecklistList
      : DEFAULT_CONFIG.statusChecklistList;

  const situacoes = shouldUnifyMenus
    ? migrateMenuPreservingCustom(
        [raw.situacoes, raw.statusList],
        KNOWN_LEGACY_STATUS_AND_SITUACOES,
        DEFAULT_CONFIG.situacoes
      )
    : Array.isArray(raw.situacoes) && raw.situacoes.length > 0
      ? raw.situacoes
      : DEFAULT_CONFIG.situacoes;

  const statusList = shouldUnifyMenus
    ? migrateMenuPreservingCustom(
        [raw.statusList, raw.situacoes],
        KNOWN_LEGACY_STATUS_AND_SITUACOES,
        DEFAULT_CONFIG.statusList
      )
    : Array.isArray(raw.statusList) && raw.statusList.length > 0
      ? raw.statusList
      : DEFAULT_CONFIG.statusList;

  const mergedColumns = mergeOficinaColumns(raw.oficinaColumns).map((col) => {
    if (!shouldUnifyMenus) return col;
    if (col.key === 'statusOS') {
      return { ...col, visible: false };
    }
    if (col.key === 'situacaoAtual' && col.label.trim().toLowerCase() === 'situação') {
      return { ...col, label: 'Situação / Status' };
    }
    return col;
  });

  return {
    ...DEFAULT_CONFIG,
    ...raw,
    cdds: Array.isArray(raw.cdds) && raw.cdds.length > 0 ? raw.cdds : DEFAULT_CONFIG.cdds,
    pareceres,
    statusList,
    statusChecklistList,
    situacoes,
    marcas: Array.isArray(raw.marcas) && raw.marcas.length > 0 ? raw.marcas : DEFAULT_CONFIG.marcas,
    modelos:
      Array.isArray(raw.modelos) && raw.modelos.length > 0 ? raw.modelos : DEFAULT_CONFIG.modelos,
    tituloSistema: raw.tituloSistema || DEFAULT_CONFIG.tituloSistema,
    subtituloSistema:
      !raw.subtituloSistema ||
      raw.subtituloSistema === 'Gestão de Ordens de Serviço & Catálogo de Peças Ambev'
        ? DEFAULT_CONFIG.subtituloSistema
        : raw.subtituloSistema,
    bloquearOsDuplicada:
      typeof raw.bloquearOsDuplicada === 'boolean'
        ? raw.bloquearOsDuplicada
        : DEFAULT_CONFIG.bloquearOsDuplicada,
    itensPorPaginaPadrao: raw.itensPorPaginaPadrao || DEFAULT_CONFIG.itensPorPaginaPadrao,
    customLogo: raw.customLogo || '',
    themeColors: {
      ...DEFAULT_CONFIG.themeColors!,
      ...(raw.themeColors || {}),
    },
    situationColors: {
      ...DEFAULT_CONFIG.situationColors!,
      ...(raw.situationColors || {}),
    },
    tableZoom:
      typeof raw.tableZoom === 'number' && raw.tableZoom >= 60 && raw.tableZoom <= 150
        ? raw.tableZoom
        : DEFAULT_CONFIG.tableZoom,
    features: {
      ...DEFAULT_FEATURE_TOGGLES,
      ...(raw.features || {}),
    },
    slaWarningDays:
      typeof raw.slaWarningDays === 'number' && raw.slaWarningDays >= 1
        ? raw.slaWarningDays
        : DEFAULT_CONFIG.slaWarningDays,
    slaCriticalDays:
      typeof raw.slaCriticalDays === 'number' && raw.slaCriticalDays >= 1
        ? raw.slaCriticalDays
        : DEFAULT_CONFIG.slaCriticalDays,
    warrantyAlertDays:
      typeof raw.warrantyAlertDays === 'number' && raw.warrantyAlertDays >= 1
        ? raw.warrantyAlertDays
        : DEFAULT_CONFIG.warrantyAlertDays,
    technicians:
      Array.isArray(raw.technicians) && raw.technicians.length > 0
        ? raw.technicians
        : DEFAULT_TECHNICIANS,
    refrigerationChecklistItems:
      Array.isArray(raw.refrigerationChecklistItems) && raw.refrigerationChecklistItems.length > 0
        ? raw.refrigerationChecklistItems
        : DEFAULT_REFRIGERATION_CHECKLIST,
    qrLabelTypes:
      Array.isArray(raw.qrLabelTypes) && raw.qrLabelTypes.length > 0
        ? raw.qrLabelTypes
        : DEFAULT_QR_LABEL_TYPES,
    partsStock:
      raw.partsStock && typeof raw.partsStock === 'object' ? raw.partsStock : {},
    autoDeductPartsStock:
      typeof raw.autoDeductPartsStock === 'boolean'
        ? raw.autoDeductPartsStock
        : DEFAULT_CONFIG.autoDeductPartsStock,
    backupReminderDays:
      typeof raw.backupReminderDays === 'number' && raw.backupReminderDays >= 1
        ? raw.backupReminderDays
        : DEFAULT_CONFIG.backupReminderDays,
    whatsappIncludeExtraDetails:
      raw.whatsappCleanFormatMigrated && typeof raw.whatsappIncludeExtraDetails === 'boolean'
        ? raw.whatsappIncludeExtraDetails
        : false,
    whatsappCleanFormatMigrated: true,
    menusUnifiedV1Migrated: true,
    menusPinturaV2Migrated: true,
    lastManualBackupAt: raw.lastManualBackupAt || '',
    technicianFilterMode:
      raw.technicianFilterMode === 'SELECIONADOS' ? 'SELECIONADOS' : 'TODOS',
    technicianVisibleRgs: Array.isArray(raw.technicianVisibleRgs)
      ? raw.technicianVisibleRgs.map((r) => String(r || '').trim().toUpperCase()).filter(Boolean)
      : [],
    technicianPermissions: {
      ...DEFAULT_TECHNICIAN_PERMISSIONS,
      ...(raw.technicianPermissions || {}),
    },
    oficinaColumns: mergedColumns,
    checklistPdfConfig: {
      ...DEFAULT_CHECKLIST_PDF_CONFIG,
      ...(raw.checklistPdfConfig || {}),
      unidadeResponsavel:
        raw.checklistPdfConfig?.unidadeResponsavel?.trim() ||
        DEFAULT_CHECKLIST_PDF_CONFIG.unidadeResponsavel,
      staOficinaDefault:
        raw.checklistPdfConfig?.staOficinaDefault?.trim() ||
        DEFAULT_CHECKLIST_PDF_CONFIG.staOficinaDefault,
    },
    customOficinaTabs: Array.isArray(raw.customOficinaTabs)
      ? raw.customOficinaTabs
          .filter((t): t is CustomOficinaTab => Boolean(t && typeof t === 'object' && String(t.id || '').trim() && String(t.label || '').trim()))
          .map((t) => {
            const validColors: CustomOficinaTabColor[] = ['blue', 'amber', 'orange', 'purple', 'emerald', 'rose', 'cyan', 'slate'];
            const color = validColors.includes(t.color as CustomOficinaTabColor)
              ? (t.color as CustomOficinaTabColor)
              : 'blue';
            const rawStage = String(t.linkedEtapa || '').trim().toUpperCase();
            const linkedEtapa: OperationalStage | '' =
              rawStage === 'AVALIACAO' ||
              rawStage === 'REPARO' ||
              rawStage === 'HIGIENIZACAO' ||
              rawStage === 'TESTE' ||
              rawStage === 'EMBALAGEM'
                ? (rawStage as OperationalStage)
                : '';
            const rawPause = String(t.linkedMotivoParada || '').trim().toUpperCase();
            const linkedMotivoParada: OrderPauseReason | '' =
              rawPause === 'PECA' ||
              rawPause === 'TECNICO' ||
              rawPause === 'METALFRIO' ||
              rawPause === 'OUTRO'
                ? (rawPause as OrderPauseReason)
                : '';
            return {
              id: String(t.id).trim(),
              label: String(t.label).trim(),
              color,
              linkedSituacao: String(t.linkedSituacao || '').trim(),
              linkedEtapa,
              linkedMotivoParada,
            };
          })
      : [],
  };
}

export function mergeOficinaColumns(
  rawCols: OficinaColumnConfig[] | undefined | null
): OficinaColumnConfig[] {
  if (!Array.isArray(rawCols) || rawCols.length === 0) {
    return DEFAULT_OFICINA_COLUMNS.map((c) => ({ ...c }));
  }
  const byKey = new Map(DEFAULT_OFICINA_COLUMNS.map((c) => [c.key, c]));
  const result: OficinaColumnConfig[] = [];
  const seen = new Set<string>();
  for (const col of rawCols) {
    if (!col || !byKey.has(col.key) || seen.has(col.key)) continue;
    seen.add(col.key);
    const def = byKey.get(col.key)!;
    result.push({
      key: def.key,
      label: String(col.label || def.label).trim() || def.label,
      visible: typeof col.visible === 'boolean' ? col.visible : def.visible,
    });
  }
  for (const def of DEFAULT_OFICINA_COLUMNS) {
    if (!seen.has(def.key)) result.push({ ...def });
  }
  return result;
}

export function loadOrdersWithMigration(fallbackOrders: ServiceOrder[]): ServiceOrder[] {
  for (const key of LEGACY_ORDER_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item, idx) => normalizeOrderRecord(item, idx));
      }
    } catch {
      // continue scanning
    }
  }
  return fallbackOrders;
}

export function loadPartsWithMigration(): string[] {
  for (const key of LEGACY_PARTS_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // continue scanning
    }
  }
  return INITIAL_PARTS;
}

export function loadConfigWithMigration(): AppConfig {
  for (const key of LEGACY_CONFIG_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        return mergeWithDefaultConfig(parsed);
      }
    } catch {
      // continue scanning
    }
  }
  return DEFAULT_CONFIG;
}

export interface LegacySnapshotFound {
  sourceKey: string;
  orders: ServiceOrder[];
}

export function scanAllLegacyOrdersInStorage(): LegacySnapshotFound[] {
  const found: LegacySnapshotFound[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.includes('order') && key !== ORDERS_STORAGE_KEY) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            found.push({
              sourceKey: key,
              orders: parsed.map((o, idx) => normalizeOrderRecord(o, idx)),
            });
          }
        } catch {
          // skip
        }
      }
    }
  } catch {
    // ignore
  }
  return found;
}
