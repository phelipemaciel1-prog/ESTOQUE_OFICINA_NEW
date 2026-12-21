import type { CSSProperties } from 'react';
import { getNowBrSp, getTodayBrSp } from '../lib/brTime';

export type AttachmentSlotKey =
  | 'CHECKLIST'
  | 'EQUIP'
  | 'RG'
  | 'EQUIP_PRONTO'
  | 'OUTROS_1'
  | 'OUTROS_2'
  | 'OUTROS_3';

export interface OrderAttachmentMeta {
  slot: AttachmentSlotKey;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  pendingSync?: boolean;
  syncError?: string;
}

export const ATTACHMENT_SLOTS: { key: AttachmentSlotKey; label: string; suffix: string }[] = [
  { key: 'CHECKLIST', label: 'Checklist (PDF / Foto)', suffix: 'CHECKLIST' },
  { key: 'EQUIP', label: 'Foto do Equipamento', suffix: 'EQUIP' },
  { key: 'RG', label: 'Foto / Doc. do RG', suffix: 'RG' },
  { key: 'EQUIP_PRONTO', label: 'Equipamento Pronto', suffix: 'EQUIP_PRONTO' },
  { key: 'OUTROS_1', label: 'Outros 1', suffix: 'OUTROS_1' },
  { key: 'OUTROS_2', label: 'Outros 2', suffix: 'OUTROS_2' },
  { key: 'OUTROS_3', label: 'Outros 3', suffix: 'OUTROS_3' },
];

export interface OrderHistoryEntry {
  at: string;
  action: string;
  detail?: string;
}

export interface OrderNote {
  id: string;
  at: string;
  createdAtIso?: string;
  authorName: string;
  authorRole: string;
  side: 'OFFICE' | 'TECH';
  text: string;
}

export const QUICK_TECH_NOTES: string[] = [
  'Peça errada / não serviu',
  'Preciso nº de OS',
  'Sem conserto (Sucata)',
  'Pronto p/ conferir',
  'Aguardando peça chegar',
];

export const QUICK_OFFICE_NOTES: string[] = [
  'Peça chegou e está separada!',
  'Nº de OS liberado',
  'Enviar foto do RG / etiqueta',
  'Enviar foto Equip. Pronto',
  'Prioridade para hoje',
];

export const QUICK_RETURN_REASONS: string[] = [
  'Faltou foto do Equipamento Pronto',
  'Faltou informar a Temperatura Final',
  'Faltou foto legível do RG',
  'Completar / corrigir o Checklist',
  'Ajustar peças usadas ou parecer técnico',
];

export interface PartStockInfo {
  quantity: number;
  minStock: number;
  location?: string;
}

export interface FeatureTogglesConfig {
  rgHistory: boolean;
  slaTracking: boolean;
  whatsappQuickShare: boolean;
  technicianAndTimeline: boolean;
  partsInventory: boolean;
  refrigerationChecklistAndQr: boolean;
  backupReminder: boolean;
}

export const DEFAULT_FEATURE_TOGGLES: FeatureTogglesConfig = {
  rgHistory: true,
  slaTracking: true,
  whatsappQuickShare: true,
  technicianAndTimeline: true,
  partsInventory: true,
  refrigerationChecklistAndQr: true,
  backupReminder: true,
};

export const DEFAULT_TECHNICIANS: string[] = [];

export const DEFAULT_REFRIGERATION_CHECKLIST: string[] = [
  'Teste de Pressão / Estanqueidade',
  'Limpeza do Condensador e Evaporador',
  'Carga / Reoperação de Gás Verificada',
  'Teste de Compressor e Relé / Protetor',
  'Teste de Controlador / Sensor / Degelo',
  'Higienização Completa e Vedação (Gaxeta)',
  'Teste Final de Temperatura Mínima (24h)',
];

export const DEFAULT_QR_LABEL_TYPES: string[] = [
  'SUCATA',
  'TROCA DE PEÇA',
  'HIGIENIZAÇÃO',
  'MANUTENÇÃO CORRETIVA',
  'MANUTENÇÃO PREVENTIVA',
  'PINTURA / ESTÉTICA',
  'REPROCESSO',
  'PRONTO / LIBERADO',
];

export type SucataMotivo = 'ESTRUTURA' | 'CARENAGEM' | 'MODELO OBSOLETO';

export interface ChecklistPdfData {
  unidadeResponsavel?: string;
  patrimonio?: string;
  fabricante?: string;
  tipoPorta?: string;
  voltagem?: string;
  staOficina?: string;
  portaOuCarenagem?: string;
  maoDeObra?: string;
  ttManual?: string;
  somaManual?: string;
  deixarTotaisEmBranco?: boolean;
  recapMarcado?: boolean;
  sucataMotivos?: SucataMotivo[];
  tecnicoAvaliador?: string;
  dataAvaliacaoPdf?: string;
  observacaoGeralLinha?: string;
}

export interface ChecklistPdfConfig {
  unidadeResponsavel: string;
  staOficinaDefault: string;
  fabricanteDefault: string;
  tipoPortaDefault: string;
  tecnicoAvaliadorDefault: string;
  deixarTotaisEmBrancoPadrao: boolean;
  portaOuCarenagemPadrao: string;
  maoDeObraPadrao: string;
  customRowLabels?: Record<string, string>;
}

export const DEFAULT_CHECKLIST_PDF_CONFIG: ChecklistPdfConfig = {
  unidadeResponsavel: 'REFRIMAXX',
  staOficinaDefault: 'REFRIMAXX',
  fabricanteDefault: '',
  tipoPortaDefault: '',
  tecnicoAvaliadorDefault: '',
  deixarTotaisEmBrancoPadrao: false,
  portaOuCarenagemPadrao: '',
  maoDeObraPadrao: '',
  customRowLabels: {},
};

export type OrderPriority = 'URGENTE' | 'ALTA' | 'NORMAL' | 'BAIXA';

export const ORDER_PRIORITIES: { value: OrderPriority; label: string; rank: number }[] = [
  { value: 'URGENTE', label: 'Urgente', rank: 0 },
  { value: 'ALTA', label: 'Alta', rank: 1 },
  { value: 'NORMAL', label: 'Normal', rank: 2 },
  { value: 'BAIXA', label: 'Baixa', rank: 3 },
];

export interface TechnicianUserOption {
  id: number;
  username: string;
  full_name: string;
  role: string;
}

export type TechPrioritySeal = 'PRIORIDADE' | 'URGENTE' | 'ANALISE_ANTIGOS';

export interface TechPrioritySealMeta {
  value: TechPrioritySeal;
  label: string;
  shortLabel: string;
  defaultOrderPriority: OrderPriority;
  badgeClass: string;
  bannerClass: string;
  titleClass: string;
  cardBorderClass: string;
  buttonActiveClass: string;
  buttonIdleClass: string;
  obsBoxClass: string;
  metaTextClass: string;
  iconClass: string;
}

export const TECH_PRIORITY_SEALS: TechPrioritySealMeta[] = [
  {
    value: 'PRIORIDADE',
    label: 'PRIORIDADE',
    shortLabel: 'PRIORIDADE',
    defaultOrderPriority: 'ALTA',
    badgeClass: 'bg-amber-600 text-white',
    bannerClass:
      'bg-amber-50 dark:bg-amber-950/60 border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-100',
    titleClass: 'text-amber-800 dark:text-amber-200',
    cardBorderClass:
      'border-amber-400 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20 ring-1 ring-amber-200 dark:ring-amber-900',
    buttonActiveClass:
      'bg-amber-600 text-white border-amber-700 shadow-sm ring-2 ring-amber-300 dark:ring-amber-800',
    buttonIdleClass:
      'bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-950/60',
    obsBoxClass: 'bg-white/80 dark:bg-slate-900/60 border-amber-200 dark:border-amber-800/80',
    metaTextClass: 'text-amber-800/85 dark:text-amber-300/85',
    iconClass: 'text-amber-600',
  },
  {
    value: 'URGENTE',
    label: 'URGENTE',
    shortLabel: 'URGENTE',
    defaultOrderPriority: 'URGENTE',
    badgeClass: 'bg-rose-600 text-white',
    bannerClass:
      'bg-rose-50 dark:bg-rose-950/60 border-rose-400 dark:border-rose-700 text-rose-950 dark:text-rose-100',
    titleClass: 'text-rose-700 dark:text-rose-300',
    cardBorderClass:
      'border-rose-400 dark:border-rose-700 bg-rose-50/35 dark:bg-rose-950/20 ring-1 ring-rose-200 dark:ring-rose-900',
    buttonActiveClass:
      'bg-rose-600 text-white border-rose-700 shadow-sm ring-2 ring-rose-300 dark:ring-rose-800',
    buttonIdleClass:
      'bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200 border-rose-300 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-950/60',
    obsBoxClass: 'bg-white/80 dark:bg-slate-900/60 border-rose-200 dark:border-rose-800/80',
    metaTextClass: 'text-rose-700/85 dark:text-rose-300/85',
    iconClass: 'text-rose-600',
  },
  {
    value: 'ANALISE_ANTIGOS',
    label: 'ANÁLISE ANTIGOS',
    shortLabel: 'ANÁLISE ANTIGOS',
    defaultOrderPriority: 'URGENTE',
    badgeClass: 'bg-violet-700 text-white',
    bannerClass:
      'bg-violet-50 dark:bg-violet-950/60 border-violet-400 dark:border-violet-700 text-violet-950 dark:text-violet-100',
    titleClass: 'text-violet-800 dark:text-violet-200',
    cardBorderClass:
      'border-violet-400 dark:border-violet-700 bg-violet-50/40 dark:bg-violet-950/20 ring-1 ring-violet-200 dark:ring-violet-900',
    buttonActiveClass:
      'bg-violet-700 text-white border-violet-800 shadow-sm ring-2 ring-violet-300 dark:ring-violet-800',
    buttonIdleClass:
      'bg-violet-50/70 dark:bg-violet-950/30 text-violet-900 dark:text-violet-200 border-violet-300 dark:border-violet-800 hover:bg-violet-100 dark:hover:bg-violet-950/60',
    obsBoxClass: 'bg-white/80 dark:bg-slate-900/60 border-violet-200 dark:border-violet-800/80',
    metaTextClass: 'text-violet-800/85 dark:text-violet-300/85',
    iconClass: 'text-violet-600',
  },
];

export function normalizeTechPrioritySeal(val?: string | null): TechPrioritySeal | '' {
  const raw = String(val || '').trim().toUpperCase();
  if (raw === 'PRIORIDADE' || raw === 'URGENTE' || raw === 'ANALISE_ANTIGOS') {
    return raw as TechPrioritySeal;
  }
  return '';
}

export function getTechPrioritySealMeta(
  order?: Pick<ServiceOrder, 'prioridadeTecnicoSelo' | 'prioridade'> | null
): TechPrioritySealMeta {
  const explicit = normalizeTechPrioritySeal(order?.prioridadeTecnicoSelo);
  const resolved: TechPrioritySeal =
    explicit || (order?.prioridade === 'URGENTE' ? 'URGENTE' : 'PRIORIDADE');
  return TECH_PRIORITY_SEALS.find((s) => s.value === resolved) || TECH_PRIORITY_SEALS[0];
}

export type OrderPauseReason = 'PECA' | 'TECNICO' | 'METALFRIO' | 'OUTRO';

export const ORDER_PAUSE_REASONS: { value: OrderPauseReason; label: string }[] = [
  { value: 'PECA', label: 'Peça (falta / aguardando peça)' },
  { value: 'TECNICO', label: 'Técnico (aguardando disponibilidade)' },
  { value: 'METALFRIO', label: 'Metalfrio (retorno / aprovação)' },
  { value: 'OUTRO', label: 'Outro motivo' },
];

export const CANONICAL_OFICINA_SITUATIONS = [
  'AGUARDANDO AVALIAÇÃO',
  'AGUARDANDO PEÇA',
  'EM CONSERTO',
  'PARADA',
  'AGUARDANDO CONFERÊNCIA',
  'CONCLUÍDA',
] as const;

export type OperationalStage = 'AVALIACAO' | 'REPARO' | 'HIGIENIZACAO' | 'TESTE' | 'EMBALAGEM';

export const OPERATIONAL_STAGES: Array<{
  value: OperationalStage;
  label: string;
  shortLabel: string;
}> = [
  { value: 'AVALIACAO', label: 'Avaliação', shortLabel: 'Avaliação' },
  { value: 'REPARO', label: 'Reparo', shortLabel: 'Reparo' },
  { value: 'HIGIENIZACAO', label: 'Higienização', shortLabel: 'Higienização' },
  { value: 'TESTE', label: 'Teste', shortLabel: 'Teste' },
  { value: 'EMBALAGEM', label: 'Embalagem', shortLabel: 'Embalagem' },
];

export type TrocaPecaAprovacaoStatus = '' | 'AGUARDANDO_ADM' | 'APROVADO' | 'RECUSADO';

export type PartReferenceType = string;

export interface AppliedWarehousePart {
  id: string;
  partId?: number | null;
  code: string;
  name: string;
  quantity: number;
  referenceType?: PartReferenceType;
  invoiceNumber?: string;
  stockDeducted?: boolean;
  stockDeductedAt?: string;
  stockDeductedBy?: string;
}

export interface ServiceOrder {
  id: string;
  version?: number;
  dataAvaliacao: string;
  dataPrevista?: string;
  dataFinalizacao?: string;
  prioridade?: OrderPriority;
  cdd: string;
  osOrcamento: string;
  rg: string;
  marca: string;
  modelo: string;
  parecerTecnico: string;
  statusChecklist: string;
  osReprocesso: string;
  statusOS: string;
  pecasObservacao: string;
  referenciaAmbev: string;
  pecasSelecionadas: string[];
  pecasQuantidades?: Record<string, number>;
  pecasObservacoesMapa?: Record<string, string>;
  pecasEstoqueAplicadas?: AppliedWarehousePart[];
  resumoPecas: string;
  observacoes: string;
  situacaoAtual: string;
  motivoParada?: OrderPauseReason | '';
  motivoParadaDetalhe?: string;
  motivoParadaPecaNome?: string;
  motivoParadaEm?: string;
  motivoParadaPor?: string;
  aguardandoConferenciaPor?: string;
  aguardandoConferenciaEm?: string;
  aguardandoConferenciaObs?: string;
  aguardandoConferenciaOrigem?: 'TECNICO' | 'ESCRITORIO' | '';
  conferido?: boolean;
  conferidoEm?: string;
  conferidoPor?: string;
  devolvidoAoTecnicoPor?: string;
  devolvidoAoTecnicoEm?: string;
  devolvidoAoTecnicoMotivo?: string;
  solicitacaoReabertura?: boolean;
  solicitacaoReaberturaPor?: string;
  solicitacaoReaberturaEm?: string;
  solicitacaoReaberturaMotivo?: string;
  anexos?: OrderAttachmentMeta[];
  tecnicoResponsavel?: string;
  checklistTecnico?: string[];
  temperaturaFinal?: string;
  historico?: OrderHistoryEntry[];
  estoqueBaixado?: string[];
  stockOrigin?: boolean;
  stockCondicao?: string;
  integratedSources?: ServiceOrder[];
  encerradoColdOrcamento?: boolean;
  encerradoColdOrcamentoEm?: string;
  encerradoColdOrcamentoPor?: string;
  encerradoColdReprocesso?: boolean;
  encerradoColdReprocessoEm?: string;
  encerradoColdReprocessoPor?: string;
  lastTouchedBy?: string;
  lastTouchedAt?: string;
  lastTouchedSummary?: string;
  avaliado?: boolean;
  avaliadoPor?: string;
  avaliadoEm?: string;
  avaliadoPorPerfil?: string;
  avaliadoResumo?: string;
  auditadoPor?: string;
  auditadoEm?: string;
  auditadoPorPerfil?: string;
  auditadoResumo?: string;
  enviadoMetalfrio?: boolean;
  enviadoMetalfrioEm?: string;
  enviadoMetalfrioPor?: string;
  concluidoManual?: boolean;
  concluidoEm?: string;
  concluidoPor?: string;
  etiquetaImpressa?: boolean;
  etiquetaImpressaEm?: string;
  etiquetaImpressaPor?: string;
  avaliacaoAntiga?: boolean;
  avaliacaoAntigaPor?: string;
  avaliacaoAntigaEm?: string;
  avaliacaoAntigaNota?: string;
  prioridadeTecnico?: boolean;
  prioridadeTecnicoSelo?: TechPrioritySeal | '';
  prioridadeTecnicoUserId?: number | null;
  prioridadeTecnicoUsername?: string;
  prioridadeTecnicoNome?: string;
  prioridadeTecnicoObs?: string;
  prioridadeTecnicoPor?: string;
  prioridadeTecnicoEm?: string;
  checklistPdfData?: ChecklistPdfData;
  recados?: OrderNote[];
  recadosLidosEscritorioEm?: string;
  recadosLidosTecnicoEm?: string;
  bancadaIniciadaEm?: string;
  bancadaIniciadaPor?: string;
  pecaLiberadaEm?: string;
  pecaLiberadaPor?: string;
  pecaLiberadaNome?: string;
  bloqueado?: boolean;
  bloqueadoMotivo?: string;
  bloqueadoPor?: string;
  bloqueadoEm?: string;
  prioridadeDiaData?: string;
  etapaOperacional?: OperationalStage | '';
  autorizadoTecnico?: boolean;
  autorizadoPor?: string;
  autorizadoEm?: string;
  solicitacaoAbertura?: boolean;
  solicitacaoAberturaPor?: string;
  solicitacaoAberturaEm?: string;
  solicitacaoAberturaMotivo?: string;
  solicitacaoAberturaRecusadaEm?: string;
  solicitacaoAberturaRecusadaPor?: string;
  solicitacaoAberturaRecusadaMotivo?: string;
  trocaPecaAprovacaoStatus?: TrocaPecaAprovacaoStatus;
  trocaPecaAprovacaoSolicitadaEm?: string;
  trocaPecaAprovacaoSolicitadaPor?: string;
  trocaPecaAprovadoPor?: string;
  trocaPecaAprovadoEm?: string;
  trocaPecaRecusadoPor?: string;
  trocaPecaRecusadoEm?: string;
  trocaPecaRecusadoMotivo?: string;
  /** 1ª vez que o técnico marcou TROCA DE PEÇA = pedido inicial de peças (não exige aprovação ADM) */
  trocaPecaPedidoInicialEnviado?: boolean;
  trocaPecaPedidoInicialEm?: string;
  trocaPecaPedidoInicialPor?: string;
  /** Registro unificado do último envio/ação do técnico com data e hora para exibição imediata ao ADM */
  ultimoEnvioTecnicoEm?: string;
  ultimoEnvioTecnicoPor?: string;
  ultimoEnvioTecnicoTipo?: string;
  ultimoEnvioTecnicoResumo?: string;
  devolvidoAoAdm?: boolean;
  devolvidoAoAdmMotivo?: string;
  devolvidoAoAdmPor?: string;
  devolvidoAoAdmEm?: string;
  devolvidoAoAdmResolvidoEm?: string;
  devolvidoAoAdmResolvidoPor?: string;
  devolvidoAoAdmResposta?: string;
  /** ID de aba personalizada da Oficina (criada pelo ADM nas Configurações) à qual a OS está vinculada */
  customTabId?: string;
  /** Aba fixada manualmente (padrão ou personalizada): ao alterar status/situação, a OS permanece nesta aba até ser movida explicitamente */
  pinnedTabId?: OficinaMoveTargetTab | '';
}

export type CustomOficinaTabColor =
  | 'blue'
  | 'amber'
  | 'orange'
  | 'purple'
  | 'emerald'
  | 'rose'
  | 'cyan'
  | 'slate';

export interface CustomOficinaTab {
  id: string;
  label: string;
  color?: CustomOficinaTabColor;
  /** Situação / Status vinculado: ao mover ou arrastar OS para esta aba, atualiza situacaoAtual e statusOS automaticamente (e OS com essa situação aparecem nesta aba). */
  linkedSituacao?: string;
  /** Etapa operacional opcional aplicada automaticamente ao mover a OS para esta aba. */
  linkedEtapa?: OperationalStage | '';
  /** Motivo de parada opcional aplicado automaticamente ao mover a OS para esta aba. */
  linkedMotivoParada?: OrderPauseReason | '';
}

export const CUSTOM_OFICINA_TAB_COLORS: Array<{
  value: CustomOficinaTabColor;
  label: string;
  dotClass: string;
  activeBg: string;
  badgeClass: string;
}> = [
  { value: 'blue', label: 'Azul', dotClass: 'bg-blue-500', activeBg: '#2563eb', badgeClass: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200 border-blue-300 dark:border-blue-800' },
  { value: 'amber', label: 'Âmbar', dotClass: 'bg-amber-500', activeBg: '#d97706', badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 border-amber-300 dark:border-amber-800' },
  { value: 'orange', label: 'Laranja', dotClass: 'bg-orange-500', activeBg: '#ea580c', badgeClass: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200 border-orange-300 dark:border-orange-800' },
  { value: 'purple', label: 'Roxo', dotClass: 'bg-purple-500', activeBg: '#7c3aed', badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-200 border-purple-300 dark:border-purple-800' },
  { value: 'emerald', label: 'Verde', dotClass: 'bg-emerald-500', activeBg: '#059669', badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800' },
  { value: 'rose', label: 'Vermelho', dotClass: 'bg-rose-500', activeBg: '#e11d48', badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 border-rose-300 dark:border-rose-800' },
  { value: 'cyan', label: 'Ciano', dotClass: 'bg-cyan-500', activeBg: '#0891b2', badgeClass: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-200 border-cyan-300 dark:border-cyan-800' },
  { value: 'slate', label: 'Cinza', dotClass: 'bg-slate-500', activeBg: '#475569', badgeClass: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700' },
];

export type OficinaMoveTargetTab =
  | 'not_evaluated'
  | 'tech_bench'
  | 'awaiting_os_reprocesso'
  | 'awaiting_parts'
  | 'to_check'
  | 'checked'
  | 'completed'
  | 'segregated'
  | `custom:${string}`;

function normalizeTextSimple(val?: string | null): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

export function isParecerTrocaDePeca(parecer?: string | null): boolean {
  const norm = normalizeTextSimple(parecer);
  return norm === 'TROCA DE PECA' || norm.includes('TROCA DE PECA');
}

export function isOrderWaitingTrocaPecaApproval(order?: Partial<ServiceOrder> | null): boolean {
  if (!order) return false;
  if (order.trocaPecaAprovacaoStatus === 'AGUARDANDO_ADM') return true;
  if (order.trocaPecaAprovacaoStatus === 'APROVADO') return false;
  return false;
}

/**
 * Na 1ª vez que o técnico marca "TROCA DE PEÇA" em um chamado, trata-se do pedido inicial de peças
 * (não exige aprovação ADM nem trava a OS). A aprovação ADM só é exigida a partir da 2ª vez
 * (após um pedido inicial já enviado/finalizado, ou em OS já com Reprocesso/aprovação prévia).
 */
export function doesOrderRequireTrocaPecaApproval(order?: Partial<ServiceOrder> | null): boolean {
  if (!order) return false;
  if (!isParecerTrocaDePeca(order.parecerTecnico)) return false;
  if (order.trocaPecaAprovacaoStatus === 'APROVADO') return false;
  if (order.trocaPecaAprovacaoStatus === 'AGUARDANDO_ADM' || order.trocaPecaAprovacaoStatus === 'RECUSADO') {
    return true;
  }
  if (Boolean(order.trocaPecaPedidoInicialEnviado)) return true;
  if (Boolean(String(order.osReprocesso || '').trim())) return true;
  return false;
}

export function getTechSendTypeLabel(tipo?: string | null): string {
  switch (String(tipo || '').trim().toUpperCase()) {
    case 'PEDIDO_PECA':
      return 'Pedido de Peças';
    case 'PEDIDO_PECA_CONCLUIDO':
      return 'Pedido de Peças Enviado';
    case 'CONCLUIDA':
      return 'Concluída pelo Técnico';
    case 'TRATATIVA':
      return 'Tratativa Enviada';
    case 'DEVOLVIDA_ADM':
      return 'Devolvida ao ADM';
    case 'SOLICITACAO_ABERTURA':
      return 'Pedido de Liberação';
    case 'SOLICITACAO_REABERTURA':
      return 'Pedido de Reabertura';
    case 'APROVACAO_TROCA_PECA':
      return 'Aprovação 2ª Troca de Peça';
    case 'PAUSADA':
      return 'Pausada pelo Técnico';
    case 'INICIO_BANCADA':
      return 'Iniciou Bancada';
    case 'ATUALIZACAO':
      return 'Enviada pelo Técnico';
    default:
      return '';
  }
}

export function isOrderAuthorizedForTechnician(order?: Partial<ServiceOrder> | null): boolean {
  if (!order) return false;
  if (order.autorizadoTecnico === true) return true;
  if (order.autorizadoTecnico === false) return false;
  // Existing/legacy OSs without explicit flag: authorized automatically ONLY if already assigned to a technician
  return Boolean(
    String(order.tecnicoResponsavel || '').trim() ||
      String(order.bancadaIniciadaPor || '').trim() ||
      (order.prioridadeTecnicoUserId !== null && order.prioridadeTecnicoUserId !== undefined) ||
      String(order.prioridadeTecnicoUsername || '').trim() ||
      String(order.prioridadeTecnicoNome || '').trim()
  );
}

export function normalizeOperationalStage(raw?: string | null): OperationalStage | '' {
  const norm = normalizeTextSimple(raw);
  if (norm === 'AVALIACAO') return 'AVALIACAO';
  if (norm === 'REPARO' || norm === 'BANCADA') return 'REPARO';
  if (norm === 'HIGIENIZACAO') return 'HIGIENIZACAO';
  if (norm === 'TESTE' || norm === 'EM TESTE') return 'TESTE';
  if (norm === 'EMBALAGEM' || norm === 'EM EMBALAGEM') return 'EMBALAGEM';
  return '';
}

export function resolveOrderOperationalStage(order?: Partial<ServiceOrder> | null): OperationalStage | '' {
  if (!order) return '';
  const explicit = normalizeOperationalStage(order.etapaOperacional);
  if (explicit) return explicit;
  const situacao = normalizeTextSimple(order.situacaoAtual || order.statusOS);
  const parecer = normalizeTextSimple(order.parecerTecnico);
  if (situacao.includes('EMBALAGEM')) return 'EMBALAGEM';
  if (situacao.includes('TESTE')) return 'TESTE';
  if (situacao.includes('HIGIENIZ') || parecer.includes('HIGIENIZ')) return 'HIGIENIZACAO';
  if (situacao.includes('CONSERTO') || situacao.includes('REPARO') || situacao.includes('REPROCESSO')) {
    return 'REPARO';
  }
  if (situacao.includes('AVALIAC') || situacao.includes('ANALISE') || !parecer) return 'AVALIACAO';
  return 'REPARO';
}

export function getOperationalStageLabel(stage?: OperationalStage | '' | null): string {
  const found = OPERATIONAL_STAGES.find((s) => s.value === stage);
  return found ? found.label : 'Não definida';
}

export function getTodayIsoLocal(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function shiftIsoDateLocal(isoDate: string, deltaDays: number): string {
  const clean = String(isoDate || '').trim().slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  base.setDate(base.getDate() + deltaDays);
  const yyyy = base.getFullYear();
  const mm = String(base.getMonth() + 1).padStart(2, '0');
  const dd = String(base.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatIsoDateBr(isoDate?: string | null): string {
  const clean = String(isoDate || '').trim().slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function getNormalizedScheduledDate(order?: Partial<ServiceOrder> | null): string {
  if (!order) return '';
  const clean = String(order.prioridadeDiaData || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : '';
}

export function isPriorityOfToday(order?: Partial<ServiceOrder> | null, todayIso?: string): boolean {
  if (!order) return false;
  const ref = String(todayIso || getTodayIsoLocal()).trim().slice(0, 10);
  const explicitDate = getNormalizedScheduledDate(order);
  if (explicitDate) return explicitDate === ref;
  return false;
}

export const DOOR_TYPES = ['CARENADO', 'VIDRO', 'CEGA', 'SLIM VIDRO', 'VISOR'] as const;
export type DoorTypeOption = (typeof DOOR_TYPES)[number];

export const ALLOWED_EVALUATOR_ROLES = ['TECNICO'] as const;

export function canRoleEvaluateOrder(role?: string | null): boolean {
  const normalized = String(role || '').trim().toUpperCase();
  return (ALLOWED_EVALUATOR_ROLES as readonly string[]).includes(normalized);
}

export interface ThemeColors {
  headerBg: string;
  accentColor: string;
  pageBg: string;
}

export interface SituationColorPair {
  bg: string;
  border: string;
  text: string;
}

export interface SituationColorsConfig {
  aberto: SituationColorPair;
  analise?: SituationColorPair;
  retorno: SituationColorPair;
  pecas: SituationColorPair;
  naoIntegrou?: SituationColorPair;
  andamento: SituationColorPair;
  reprocesso: SituationColorPair;
  teste?: SituationColorPair;
  conferencia?: SituationColorPair;
  conferenciaEscritorio?: SituationColorPair;
  conferido?: SituationColorPair;
  antiga?: SituationColorPair;
  concluido: SituationColorPair;
  sucata: SituationColorPair;
  bloqueado?: SituationColorPair;
}

export interface AppConfig {
  cdds: string[];
  pareceres: string[];
  statusList: string[];
  statusChecklistList: string[];
  situacoes: string[];
  marcas: string[];
  modelos: string[];
  bloquearOsDuplicada: boolean;
  itensPorPaginaPadrao: number;
  tituloSistema: string;
  subtituloSistema: string;
  customLogo?: string;
  themeColors?: ThemeColors;
  situationColors?: SituationColorsConfig;
  tableZoom?: number;
  features?: FeatureTogglesConfig;
  slaWarningDays?: number;
  slaCriticalDays?: number;
  warrantyAlertDays?: number;
  technicians?: string[];
  refrigerationChecklistItems?: string[];
  qrLabelTypes?: string[];
  partsStock?: Record<string, PartStockInfo>;
  autoDeductPartsStock?: boolean;
  backupReminderDays?: number;
  whatsappIncludeExtraDetails?: boolean;
  whatsappCleanFormatMigrated?: boolean;
  menusUnifiedV1Migrated?: boolean;
  menusPinturaV2Migrated?: boolean;
  lastManualBackupAt?: string;
  technicianFilterMode?: 'TODOS' | 'SELECIONADOS';
  technicianVisibleRgs?: string[];
  technicianPermissions?: TechnicianPermissionsConfig;
  oficinaColumns?: OficinaColumnConfig[];
  checklistPdfConfig?: ChecklistPdfConfig;
  customOficinaTabs?: CustomOficinaTab[];
}

export type OficinaColumnKey =
  | 'dataAvaliacao'
  | 'dataFinalizacao'
  | 'cdd'
  | 'osOrcamento'
  | 'osReprocesso'
  | 'rg'
  | 'marca'
  | 'modelo'
  | 'parecerTecnico'
  | 'statusChecklist'
  | 'statusOS'
  | 'situacaoAtual'
  | 'tecnicoResponsavel'
  | 'resumoPecas'
  | 'observacoes'
  | 'temperaturaFinal';

export interface OficinaColumnConfig {
  key: OficinaColumnKey;
  label: string;
  visible: boolean;
}

export const DEFAULT_OFICINA_COLUMNS: OficinaColumnConfig[] = [
  { key: 'dataAvaliacao', label: 'Data', visible: true },
  { key: 'dataFinalizacao', label: 'Dt. Finaliz.', visible: true },
  { key: 'cdd', label: 'CDD', visible: true },
  { key: 'osOrcamento', label: 'OS Orçamento', visible: true },
  { key: 'osReprocesso', label: 'OS Reprocesso', visible: true },
  { key: 'rg', label: 'RG', visible: true },
  { key: 'marca', label: 'Logo', visible: true },
  { key: 'modelo', label: 'Modelo', visible: true },
  { key: 'parecerTecnico', label: 'Parecer', visible: true },
  { key: 'statusChecklist', label: 'Checklist', visible: true },
  { key: 'statusOS', label: 'Status OS', visible: false },
  { key: 'situacaoAtual', label: 'Situação / Status', visible: true },
  { key: 'tecnicoResponsavel', label: 'Técnico', visible: true },
  { key: 'resumoPecas', label: 'Resumo Peças', visible: true },
  { key: 'observacoes', label: 'Observações', visible: false },
  { key: 'temperaturaFinal', label: 'Temp. Final', visible: false },
];

export function getEffectiveFeatures(config?: Partial<AppConfig>): FeatureTogglesConfig {
  return {
    ...DEFAULT_FEATURE_TOGGLES,
    ...(config?.features || {}),
  };
}

export const DEFAULT_THEME_COLORS: ThemeColors = {
  headerBg: '#1e3a5f',
  accentColor: '#f59e0b',
  pageBg: '#f1f5f9',
};

export const DEFAULT_SITUATION_COLORS: SituationColorsConfig = {
  aberto: { bg: '#ffffff', border: '#94a3b8', text: '#334155' },
  analise: { bg: '#f5f3ff', border: '#8b5cf6', text: '#5b21b6' },
  retorno: { bg: '#fef3c7', border: '#f59e0b', text: '#92400e' },
  pecas: { bg: '#ffedd5', border: '#f97316', text: '#9a3412' },
  naoIntegrou: { bg: '#fff7ed', border: '#ea580c', text: '#9a3412' },
  andamento: { bg: '#e0f2fe', border: '#0284c7', text: '#075985' },
  reprocesso: { bg: '#e0e7ff', border: '#4f46e5', text: '#3730a3' },
  teste: { bg: '#ccfbf1', border: '#0d9488', text: '#115e59' },
  conferencia: { bg: '#f3e8ff', border: '#9333ea', text: '#6b21a8' },
  conferenciaEscritorio: { bg: '#cffafe', border: '#0891b2', text: '#155e75' },
  conferido: { bg: '#ede9fe', border: '#7c3aed', text: '#5b21b6' },
  antiga: { bg: '#f5efe2', border: '#b45309', text: '#78350f' },
  concluido: { bg: '#d1fae5', border: '#10b981', text: '#065f46' },
  sucata: { bg: '#ffe4e6', border: '#f43f5e', text: '#9f1239' },
  bloqueado: { bg: '#fff1f2', border: '#e11d48', text: '#881337' },
};

export function isLegacyOrderCompleted(order: Pick<ServiceOrder, 'situacaoAtual' | 'statusOS'>): boolean {
  const sit = (order.situacaoAtual || '').trim().toUpperCase();
  const st = (order.statusOS || '').trim().toUpperCase();
  return (
    sit === 'CONCLUIDO' ||
    sit === 'CONCLUÍDO' ||
    sit === 'CONCLUIDA' ||
    sit === 'CONCLUÍDA' ||
    sit === 'PRONTO PARA RETIRADA' ||
    st === 'ENCERRADA' ||
    st === 'OK' ||
    st === 'CONCLUIDO' ||
    st === 'CONCLUÍDO' ||
    st === 'CONCLUIDOS' ||
    st === 'CONCLUÍDOS'
  );
}

export function isOrderCompleted(order: ServiceOrder): boolean {
  if (typeof order.concluidoManual === 'boolean') {
    return order.concluidoManual;
  }
  return isLegacyOrderCompleted(order);
}

export function isOrderBlocked(
  order: Pick<ServiceOrder, 'bloqueado' | 'concluidoManual' | 'situacaoAtual' | 'statusOS'>
): boolean {
  if (!order.bloqueado) return false;
  return !isOrderCompleted(order as ServiceOrder);
}

export function isBudgetClosedInCold(order: ServiceOrder): boolean {
  return Boolean(order.encerradoColdOrcamento) && !isOrderCompleted(order);
}

export function isLegacyEvaluationOrder(order: ServiceOrder): boolean {
  return Boolean(order.avaliacaoAntiga) && !isOrderCompleted(order) && !isOrderBlocked(order);
}

export function isTechPriorityOrder(order: ServiceOrder): boolean {
  return Boolean(order.prioridadeTecnico) && !isOrderCompleted(order);
}

/**
 * Verifica se uma OS agendada ou atribuída pelo ADM pertence ao técnico logado
 * (funciona tanto para Agenda do Dia sem selo quanto para OS com selo de prioridade).
 */
export function isOrderAssignedToTechUser(
  order: ServiceOrder,
  user: { id?: number | null; username?: string | null; full_name?: string | null }
): boolean {
  if (isOrderCompleted(order)) return false;
  const targetId = order.prioridadeTecnicoUserId;
  const targetUser = normOficinaText(order.prioridadeTecnicoUsername);
  const explicitTargetName = normOficinaText(order.prioridadeTecnicoNome);
  const hasExplicitScheduleOrPriority = Boolean(
    getNormalizedScheduledDate(order) || order.prioridadeTecnico
  );

  // Se foi agendada ou priorizada explicitamente sem usuário específico ("Qualquer técnico"),
  // TODOS os técnicos devem ver a OS — mesmo que tecnicoResponsavel antigo tenha outro nome.
  if (hasExplicitScheduleOrPriority && !targetId && !targetUser && !explicitTargetName) {
    return true;
  }

  const targetName = explicitTargetName || normOficinaText(order.tecnicoResponsavel);
  if (!targetId && !targetUser && !targetName) return true;

  if (targetId && user.id && Number(targetId) === Number(user.id)) return true;
  const meUser = normOficinaText(user.username);
  const meName = normOficinaText(user.full_name);
  if (targetUser && meUser && targetUser === meUser) return true;
  if (targetName && meName) {
    if (targetName === meName) return true;
    if (meName.length >= 3 && targetName.includes(meName)) return true;
    if (targetName.length >= 3 && meName.includes(targetName)) return true;
  }
  if (targetName && meUser && targetName === meUser) return true;
  return false;
}

/**
 * Regra única e unificada para verificar se uma OS pertence à Agenda de um dia específico
 * (usada no Painel do Técnico e no PC para evitar divergência de contagem ou filtros).
 */
export function isOrderScheduledForDate(
  order: ServiceOrder | null | undefined,
  dateIso: string,
  user?: { id?: number | null; username?: string | null; full_name?: string | null },
  isRestrictedTech = false
): boolean {
  if (!order || isOrderBlocked(order) || isOrderCompleted(order)) return false;
  const scheduledDate = getNormalizedScheduledDate(order);
  const targetDate = String(dateIso || '').trim().slice(0, 10);
  if (!scheduledDate || !targetDate || scheduledDate !== targetDate) return false;
  if (isRestrictedTech && user) {
    return isOrderAssignedToTechUser(order, user);
  }
  return true;
}

export function isTechPriorityAssignedToUser(
  order: ServiceOrder,
  user: { id?: number | null; username?: string | null; full_name?: string | null }
): boolean {
  if (!isTechPriorityOrder(order)) return false;
  return isOrderAssignedToTechUser(order, user);
}

export function getOrderUnifiedStatus(
  order: Pick<ServiceOrder, 'situacaoAtual' | 'statusOS'>
): string {
  return (order.situacaoAtual || '').trim() || (order.statusOS || '').trim() || 'PENDENTE';
}

export function isChecklistDone(order: ServiceOrder): boolean {
  const st = (order.statusChecklist || '').trim().toUpperCase();
  if (st === 'FEITO' || st === 'CHECKLIST FEITO' || st === 'OK') return true;
  return Boolean(order.anexos?.some((a) => a.slot === 'CHECKLIST'));
}

export function isPlaceholderParecer(val?: string | null): boolean {
  const norm = String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (!norm) return true;
  return (
    norm.startsWith('AGUARDANDO') ||
    norm === 'PENDENTE' ||
    norm === 'EM MANUTENCAO' ||
    norm === 'ABERTA / ENTRADA'
  );
}

/**
 * Valida se o Parecer Técnico está vazio (nada preenchido/marcado).
 * Permite explicitamente "EM ANÁLISE" e qualquer outro parecer escolhido pelo técnico.
 */
export function isParecerEmpty(val?: string | null): boolean {
  return !String(val || '').trim();
}

export function getOrderEvaluatorName(order: ServiceOrder): string {
  if (order.avaliadoPorPerfil && !canRoleEvaluateOrder(order.avaliadoPorPerfil)) {
    return '';
  }
  return (
    (order.avaliadoPor || '').trim() ||
    (order.tecnicoResponsavel || '').trim() ||
    (order.lastTouchedBy || '').trim()
  );
}

export function getOrderAuditorName(order: ServiceOrder): string {
  return (order.auditadoPor || '').trim();
}

export function hasOrderBeenTouched(order: ServiceOrder): boolean {
  if (order.avaliadoPorPerfil && !canRoleEvaluateOrder(order.avaliadoPorPerfil)) {
    return false;
  }
  if (typeof order.avaliado === 'boolean') {
    return order.avaliado;
  }
  const touchedSummary = (order.lastTouchedSummary || '').trim();
  const isColdOnlyTouch = touchedSummary.startsWith('Cold:');
  const hasExplicitTechTouch =
    Boolean((order.lastTouchedBy || '').trim() && (order.lastTouchedAt || '').trim()) &&
    !isColdOnlyTouch;
  if (hasExplicitTechTouch) return true;

  const hasTechActor = Boolean(
    (order.avaliadoPor || '').trim() ||
      (order.lastTouchedBy || '').trim() ||
      (order.tecnicoResponsavel || '').trim()
  );
  if (!hasTechActor) return false;

  const hasRealParecer = !isPlaceholderParecer(order.parecerTecnico);
  const hasParts = Boolean(order.pecasSelecionadas && order.pecasSelecionadas.length > 0);
  const hasChecklist = Boolean(order.checklistTecnico && order.checklistTecnico.length > 0);

  return Boolean(hasParts || hasChecklist || hasRealParecer);
}

export function formatPartsSummaryWithQuantities(
  parts: string[],
  qtyMap?: Record<string, number>
): string {
  return (parts || [])
    .map((p) => {
      const q = qtyMap?.[p] ?? 1;
      return q > 1 ? `${q}x ${p}` : p;
    })
    .join(', ');
}

export function getTodayFormatted(): string {
  return getTodayBrSp();
}

export function getNowTimestampPtBr(): string {
  return getNowBrSp();
}

export function formatDateDDMMYYYY(val: string): string {
  const clean = (val || '').trim();
  if (!clean) return '';

  // YYYY-MM-DD
  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}/${iso[1]}`;
  }

  // DD/MM/YYYY or DD/MM/YY
  const brFull = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (brFull) {
    const year = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
    return `${brFull[1].padStart(2, '0')}/${brFull[2].padStart(2, '0')}/${year}`;
  }

  // DD/MM without year
  const brShort = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (brShort) {
    return `${brShort[1].padStart(2, '0')}/${brShort[2].padStart(2, '0')}/${new Date().getFullYear()}`;
  }

  return clean;
}

export function parseBrDateToDate(val: string): Date | null {
  const clean = (val || '').trim();
  if (!clean) return null;

  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const brFull = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (brFull) {
    const yr = brFull[3].length === 2 ? Number(`20${brFull[3]}`) : Number(brFull[3]);
    const d = new Date(yr, Number(brFull[2]) - 1, Number(brFull[1]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const brShort = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (brShort) {
    const today = new Date();
    let yr = today.getFullYear();
    let d = new Date(yr, Number(brShort[2]) - 1, Number(brShort[1]));
    if (d.getTime() - today.getTime() > 7 * 86400000) {
      yr -= 1;
      d = new Date(yr, Number(brShort[2]) - 1, Number(brShort[1]));
    }
    return Number.isNaN(d.getTime()) ? null : d;
  }

  return null;
}

export function getOrderOpenDays(startDateStr: string, endDateStr?: string): number | null {
  const start = parseBrDateToDate(startDateStr);
  if (!start) return null;
  const end = endDateStr ? parseBrDateToDate(endDateStr) : parseBrDateToDate(getTodayBrSp());
  if (!end) return null;

  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const diff = Math.floor((endUtc - startUtc) / 86400000);
  return diff < 0 ? 0 : diff;
}

function normOficinaText(val?: string | null): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function sortOptionsPtBr(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of items) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLocaleLowerCase('pt-BR');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
  }
  return unique.sort((a, b) =>
    a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })
  );
}

export function isOrderAwaitingConference(
  order: Pick<
    ServiceOrder,
    'situacaoAtual' | 'statusOS' | 'concluidoManual' | 'aguardandoConferenciaEm' | 'conferido' | 'bloqueado'
  >
): boolean {
  if (order.concluidoManual || order.conferido || isOrderBlocked(order)) return false;
  const sit = normOficinaText(order.situacaoAtual);
  const st = normOficinaText(order.statusOS);
  return (
    sit.includes('CONFERENCIA') ||
    st.includes('CONFERENCIA') ||
    Boolean((order.aguardandoConferenciaEm || '').trim())
  );
}

export function getOrderConferenceOrigin(
  order: Pick<ServiceOrder, 'aguardandoConferenciaOrigem'>
): 'TECNICO' | 'ESCRITORIO' {
  return order.aguardandoConferenciaOrigem === 'ESCRITORIO' ? 'ESCRITORIO' : 'TECNICO';
}

export function isOrderChecked(order: ServiceOrder): boolean {
  return !isOrderCompleted(order) && !isOrderBlocked(order) && Boolean(order.conferido);
}

export function isHigienizacaoOrder(
  order: Pick<ServiceOrder, 'parecerTecnico' | 'situacaoAtual' | 'statusOS'>
): boolean {
  return (
    normOficinaText(order.parecerTecnico).includes('HIGIENIZA') ||
    normOficinaText(order.situacaoAtual).includes('HIGIENIZA') ||
    normOficinaText(order.statusOS).includes('HIGIENIZA')
  );
}

export function isAwaitingOsReprocessoOrder(order: ServiceOrder): boolean {
  if (
    isOrderCompleted(order) ||
    isOrderBlocked(order) ||
    isOrderChecked(order) ||
    isOrderAwaitingConference(order) ||
    isLegacyEvaluationOrder(order)
  ) {
    return false;
  }
  return isBudgetClosedInCold(order) && !(order.osReprocesso || '').trim();
}

export function isAwaitingHigienizacaoOrder(order: ServiceOrder): boolean {
  if (
    isOrderCompleted(order) ||
    isOrderBlocked(order) ||
    isOrderChecked(order) ||
    isOrderAwaitingConference(order) ||
    isLegacyEvaluationOrder(order)
  ) {
    return false;
  }
  return Boolean((order.osReprocesso || '').trim()) && isHigienizacaoOrder(order);
}

export function isAwaitingReprocessoOrder(order: ServiceOrder): boolean {
  if (
    isOrderCompleted(order) ||
    isOrderBlocked(order) ||
    isOrderChecked(order) ||
    isOrderAwaitingConference(order) ||
    isLegacyEvaluationOrder(order)
  ) {
    return false;
  }
  return Boolean((order.osReprocesso || '').trim()) && !isHigienizacaoOrder(order);
}

export function isOpenQueueOrder(order: ServiceOrder): boolean {
  return (
    !isOrderCompleted(order) &&
    !isOrderBlocked(order) &&
    !isOrderChecked(order) &&
    !isOrderAwaitingConference(order) &&
    !isLegacyEvaluationOrder(order) &&
    !isAwaitingReprocessoOrder(order) &&
    !isAwaitingOsReprocessoOrder(order) &&
    !isAwaitingHigienizacaoOrder(order)
  );
}

export function isOrderLockedForTechnician(order: ServiceOrder): boolean {
  return (
    isOrderCompleted(order) ||
    isOrderBlocked(order) ||
    isOrderChecked(order) ||
    isOrderAwaitingConference(order)
  );
}

export function hasReopenRequest(order: Pick<ServiceOrder, 'solicitacaoReabertura'>): boolean {
  return Boolean(order.solicitacaoReabertura);
}

export type TechBenchActivityState = 'FINISHED_BY_TECH' | 'SENT_TO_ADM' | 'OPEN_IN_BENCH' | null;

export interface TechBenchInfo {
  state: TechBenchActivityState;
  openedAt: string;
  openedBy: string;
  finishedAt: string;
  finishedBy: string;
  sentAt: string;
  sentBy: string;
  sentLabel: string;
  sentSummary: string;
  isInitialPartOrder: boolean;
}

export function getTechBenchInfo(order: ServiceOrder): TechBenchInfo {
  const openedAt = String(order.bancadaIniciadaEm || '').trim();
  const openedBy = String(order.bancadaIniciadaPor || order.tecnicoResponsavel || '').trim();
  const isTechFinished =
    isOrderAwaitingConference(order) && getOrderConferenceOrigin(order) === 'TECNICO';
  const finishedAt = isTechFinished ? String(order.aguardandoConferenciaEm || '').trim() : '';
  const finishedBy = isTechFinished
    ? String(order.aguardandoConferenciaPor || order.tecnicoResponsavel || '').trim()
    : '';
  const isInitialPartOrder = Boolean(
    isParecerTrocaDePeca(order.parecerTecnico) &&
      !isOrderWaitingTrocaPecaApproval(order) &&
      (order.trocaPecaPedidoInicialEm || order.trocaPecaPedidoInicialEnviado || order.ultimoEnvioTecnicoTipo === 'PEDIDO_PECA' || order.ultimoEnvioTecnicoTipo === 'PEDIDO_PECA_CONCLUIDO')
  );

  let sentAt = '';
  let sentBy = '';
  let sentLabel = '';
  let sentSummary = String(order.ultimoEnvioTecnicoResumo || '').trim();

  if (order.devolvidoAoAdm) {
    sentLabel = 'Devolvida ao ADM';
    sentAt = String(order.devolvidoAoAdmEm || order.ultimoEnvioTecnicoEm || '').trim();
    sentBy = String(order.devolvidoAoAdmPor || order.tecnicoResponsavel || '').trim();
    sentSummary = String(order.devolvidoAoAdmMotivo || sentSummary).trim();
  } else if (order.solicitacaoAbertura) {
    sentLabel = 'Pedido de liberação';
    sentAt = String(order.solicitacaoAberturaEm || order.ultimoEnvioTecnicoEm || '').trim();
    sentBy = String(order.solicitacaoAberturaPor || order.tecnicoResponsavel || '').trim();
    sentSummary = String(order.solicitacaoAberturaMotivo || sentSummary).trim();
  } else if (isOrderWaitingTrocaPecaApproval(order)) {
    sentLabel = 'Aprovação 2ª troca de peça';
    sentAt = String(order.trocaPecaAprovacaoSolicitadaEm || order.ultimoEnvioTecnicoEm || '').trim();
    sentBy = String(order.trocaPecaAprovacaoSolicitadaPor || order.tecnicoResponsavel || '').trim();
    sentSummary = String(order.resumoPecas || sentSummary).trim();
  } else if (order.ultimoEnvioTecnicoEm && String(order.ultimoEnvioTecnicoTipo || '').trim().toUpperCase() !== 'INICIO_BANCADA') {
    sentLabel = getTechSendTypeLabel(order.ultimoEnvioTecnicoTipo) || 'Enviada pelo Técnico';
    sentAt = String(order.ultimoEnvioTecnicoEm || '').trim();
    sentBy = String(order.ultimoEnvioTecnicoPor || order.tecnicoResponsavel || '').trim();
  } else if (order.trocaPecaPedidoInicialEm && isParecerTrocaDePeca(order.parecerTecnico)) {
    sentLabel = 'Pedido de Peças';
    sentAt = String(order.trocaPecaPedidoInicialEm || '').trim();
    sentBy = String(order.trocaPecaPedidoInicialPor || order.tecnicoResponsavel || '').trim();
    sentSummary = String(order.resumoPecas || sentSummary).trim();
  }

  let state: TechBenchActivityState = null;
  if (!isOrderCompleted(order) && !isOrderSegregatedInOficinaRaw(order) && !isOrderCheckedRaw(order)) {
    if (isTechFinished) {
      state = 'FINISHED_BY_TECH';
    } else if (sentLabel) {
      state = 'SENT_TO_ADM';
    } else if (openedAt) {
      state = 'OPEN_IN_BENCH';
    }
  }

  return {
    state,
    openedAt,
    openedBy,
    finishedAt,
    finishedBy,
    sentAt,
    sentBy,
    sentLabel,
    sentSummary,
    isInitialPartOrder,
  };
}

const VALID_BUILTIN_OFICINA_TABS = new Set<string>([
  'not_evaluated',
  'tech_bench',
  'awaiting_os_reprocesso',
  'awaiting_parts',
  'to_check',
  'checked',
  'completed',
  'segregated',
]);

export function resolveValidPinnedTab(
  order: Pick<ServiceOrder, 'pinnedTabId'>,
  customTabs?: readonly CustomOficinaTab[] | null
): OficinaMoveTargetTab | null {
  const raw = String(order.pinnedTabId || '').trim();
  if (!raw) return null;
  if (VALID_BUILTIN_OFICINA_TABS.has(raw)) {
    return raw as OficinaMoveTargetTab;
  }
  if (raw.startsWith('custom:')) {
    const cid = raw.slice('custom:'.length);
    if (customTabs && customTabs.some((t) => t.id === cid)) {
      return raw as OficinaMoveTargetTab;
    }
  }
  return null;
}

function isOrderSegregatedInOficinaRaw(order: ServiceOrder): boolean {
  if (isOrderCompleted(order)) return false;
  return isOrderBlocked(order) || isLegacyEvaluationOrder(order);
}

function isOrderCheckedRaw(order: ServiceOrder): boolean {
  return !isOrderCompleted(order) && !isOrderSegregatedInOficinaRaw(order) && Boolean(order.conferido);
}

function getOrderMatchedCustomTabRaw(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): CustomOficinaTab | null {
  if (!customTabs || customTabs.length === 0) return null;
  if (
    isOrderCompleted(order) ||
    isOrderSegregatedInOficinaRaw(order) ||
    isOrderCheckedRaw(order) ||
    isOrderUrgentAdminAction(order)
  ) {
    return null;
  }
  const explicitId = (order.customTabId || '').trim();
  if (explicitId) {
    const byId = customTabs.find((t) => t.id === explicitId);
    if (byId) return byId;
  }
  const normSit = normOficinaText(order.situacaoAtual);
  const normSt = normOficinaText(order.statusOS);
  if (!normSit && !normSt) return null;
  for (const tab of customTabs) {
    const linked = normOficinaText(tab.linkedSituacao);
    if (!linked) continue;
    if (normSit === linked || normSt === linked) {
      return tab;
    }
  }
  return null;
}

function isOrderAwaitingOsReprocessoRaw(order: ServiceOrder): boolean {
  if (isAwaitingOsReprocessoOrder(order)) return true;
  const sit = normOficinaText(order.situacaoAtual);
  const st = normOficinaText(order.statusOS);
  return (
    sit.includes('ABRIR OS REPROCESSO') ||
    sit.includes('AG. OS REPROCESSO') ||
    sit.includes('AGUARDANDO OS REPROCESSO') ||
    st.includes('ABRIR OS REPROCESSO') ||
    st.includes('AG. OS REPROCESSO') ||
    st.includes('AGUARDANDO OS REPROCESSO')
  );
}

export function getOrderOficinaTabKey(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): OficinaMoveTargetTab {
  // 1. Aba fixada manualmente pelo ADM ou direcionada pelo Técnico (nunca muda sozinha ao editar status/situação)
  const pinned = resolveValidPinnedTab(order, customTabs);
  if (pinned) return pinned;

  // 2. Roteamento automático padrão para OS sem aba fixada
  if (isOrderCompleted(order)) return 'completed';
  if (isOrderSegregatedInOficinaRaw(order)) return 'segregated';
  if (isOrderCheckedRaw(order)) return 'checked';

  // Atividades diretas do técnico (iniciou bancada, finalizou ou enviou/devolveu ao ADM) -> Bancada do Técnico
  const benchInfo = getTechBenchInfo(order);
  if (benchInfo.state !== null) return 'tech_bench';

  const custom = getOrderMatchedCustomTabRaw(order, customTabs);
  if (custom) return `custom:${custom.id}`;
  if (isOrderAwaitingParts(order) && !isOrderUrgentAdminAction(order)) return 'awaiting_parts';
  if (isOrderAwaitingOsReprocessoRaw(order) && !isOrderUrgentAdminAction(order)) return 'awaiting_os_reprocesso';
  if (
    isOrderAwaitingConference(order) ||
    order.solicitacaoAbertura ||
    isOrderWaitingTrocaPecaApproval(order) ||
    order.devolvidoAoAdm ||
    hasReopenRequest(order) ||
    hasOrderBeenTouched(order)
  ) {
    return 'to_check';
  }
  return 'not_evaluated';
}

export function isOrderSegregatedInOficina(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'segregated';
}

export function isOrderCheckedInOficina(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'checked';
}

export function isOrderInTechBenchTab(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'tech_bench';
}

export function getOrderActiveCustomTab(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): CustomOficinaTab | null {
  if (!customTabs || customTabs.length === 0) return null;
  const key = getOrderOficinaTabKey(order, customTabs);
  if (!key.startsWith('custom:')) return null;
  const cid = key.slice('custom:'.length);
  return customTabs.find((t) => t.id === cid) || null;
}

export function isOrderInCustomTab(
  order: ServiceOrder,
  tabId: string,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === `custom:${tabId}`;
}

export function isOrderInAwaitingPartsTab(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'awaiting_parts';
}

export function isOrderInAwaitingOsReprocessoTab(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'awaiting_os_reprocesso';
}

export function isOrderPendingAdminReview(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'to_check';
}

export function isOrderNotEvaluatedInOficina(
  order: ServiceOrder,
  customTabs?: readonly CustomOficinaTab[] | null
): boolean {
  return getOrderOficinaTabKey(order, customTabs) === 'not_evaluated';
}

/**
 * Patch canônico ao reabrir qualquer OS concluída: limpa estado terminal/segregado/pausas/aba personalizada
 * e envia a OS obrigatoriamente para a aba "Conferir" (to_check) em qualquer hipótese.
 */
export function buildReopenToCheckPatch(
  actorName: string,
  stamp = getNowTimestampPtBr()
): Partial<ServiceOrder> {
  const actor = (actorName || '').trim() || 'ADM';
  return {
    concluidoManual: false,
    concluidoEm: '',
    concluidoPor: '',
    dataFinalizacao: '',
    conferido: false,
    conferidoEm: '',
    conferidoPor: '',
    bloqueado: false,
    bloqueadoMotivo: '',
    bloqueadoPor: '',
    bloqueadoEm: '',
    avaliacaoAntiga: false,
    avaliacaoAntigaPor: '',
    avaliacaoAntigaEm: '',
    avaliacaoAntigaNota: '',
    customTabId: '',
    pinnedTabId: 'to_check',
    motivoParada: '',
    motivoParadaDetalhe: '',
    motivoParadaPecaNome: '',
    solicitacaoReabertura: false,
    solicitacaoReaberturaPor: '',
    solicitacaoReaberturaEm: '',
    solicitacaoReaberturaMotivo: '',
    aguardandoConferenciaPor: actor,
    aguardandoConferenciaEm: stamp,
    aguardandoConferenciaOrigem: 'ESCRITORIO',
    situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
    statusOS: 'AGUARDANDO CONFERÊNCIA',
  };
}

export interface OrderTabMoveResult {
  patch: Partial<ServiceOrder>;
  targetLabel: string;
  historyAction: string;
  historyDetail: string;
  movedToCompleted: boolean;
}

/**
 * Gera automaticamente as alterações reais na OS ao mover ou arrastar a OS para qualquer aba da Oficina
 * (seja uma aba padrão ou uma aba personalizada criada nas Configurações).
 * Sempre fixa `pinnedTabId` para que mudanças futuras de status/situação não movam a OS sozinha.
 */
export function buildOrderPatchForTargetTab(
  order: ServiceOrder,
  targetTabId: OficinaMoveTargetTab,
  customTabs: readonly CustomOficinaTab[] | null | undefined,
  actorName: string,
  stamp = getNowTimestampPtBr(),
  todayBr = getTodayFormatted()
): OrderTabMoveResult | null {
  const actor = (actorName || '').trim() || 'ADM';

  const clearTerminalAndSegregated: Partial<ServiceOrder> = {
    customTabId: '',
    pinnedTabId: targetTabId,
    concluidoManual: false,
    concluidoEm: '',
    concluidoPor: '',
    dataFinalizacao: '',
    conferido: false,
    conferidoEm: '',
    conferidoPor: '',
    bloqueado: false,
    bloqueadoMotivo: '',
    bloqueadoPor: '',
    bloqueadoEm: '',
    avaliacaoAntiga: false,
    avaliacaoAntigaPor: '',
    avaliacaoAntigaEm: '',
  };

  const clearAdminPings: Partial<ServiceOrder> = {
    aguardandoConferenciaPor: '',
    aguardandoConferenciaEm: '',
    aguardandoConferenciaObs: '',
    aguardandoConferenciaOrigem: '',
    solicitacaoAbertura: false,
    devolvidoAoAdm: false,
    solicitacaoReabertura: false,
    solicitacaoReaberturaPor: '',
    solicitacaoReaberturaEm: '',
    solicitacaoReaberturaMotivo: '',
    trocaPecaAprovacaoStatus: '',
  };

  const clearPause: Partial<ServiceOrder> = {
    motivoParada: '',
    motivoParadaDetalhe: '',
    motivoParadaPecaNome: '',
  };

  if (targetTabId === 'not_evaluated') {
    return {
      targetLabel: 'Não Avaliados',
      historyAction: `Movida para "Não Avaliados" por ${actor}`,
      historyDetail: 'Situação: AGUARDANDO AVALIAÇÃO · Aba fixada',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        ...clearPause,
        encerradoColdOrcamento: false,
        avaliado: false,
        avaliadoPor: '',
        avaliadoEm: '',
        avaliadoResumo: '',
        etapaOperacional: 'AVALIACAO',
        situacaoAtual: 'AGUARDANDO AVALIAÇÃO',
        statusOS: 'AGUARDANDO AVALIAÇÃO',
      },
    };
  }

  if (targetTabId === 'tech_bench') {
    return {
      targetLabel: 'Bancada do Técnico',
      historyAction: `Movida para "Bancada do Técnico" por ${actor}`,
      historyDetail: 'Fixada na Bancada do Técnico · Status em conserto/atendimento',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearPause,
        bancadaIniciadaEm: order.bancadaIniciadaEm || stamp,
        bancadaIniciadaPor: order.bancadaIniciadaPor || order.tecnicoResponsavel || actor,
        situacaoAtual:
          isOrderCompleted(order) || isOrderChecked(order) || isOrderSegregatedInOficinaRaw(order)
            ? 'EM CONSERTO'
            : order.situacaoAtual || 'EM CONSERTO',
        statusOS:
          isOrderCompleted(order) || isOrderChecked(order) || isOrderSegregatedInOficinaRaw(order)
            ? 'EM CONSERTO'
            : order.statusOS || order.situacaoAtual || 'EM CONSERTO',
      },
    };
  }

  if (targetTabId === 'awaiting_os_reprocesso') {
    return {
      targetLabel: 'Ag. OS Reprocesso',
      historyAction: `Movida para "Ag. OS Reprocesso" por ${actor}`,
      historyDetail: 'Situação: ABRIR OS REPROCESSO · Aba fixada',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        ...clearPause,
        encerradoColdOrcamento: true,
        encerradoColdOrcamentoEm: order.encerradoColdOrcamentoEm || stamp,
        encerradoColdOrcamentoPor: order.encerradoColdOrcamentoPor || actor,
        situacaoAtual: 'ABRIR OS REPROCESSO',
        statusOS: 'ABRIR OS REPROCESSO',
      },
    };
  }

  if (targetTabId === 'awaiting_parts') {
    return {
      targetLabel: 'Ag. Peça',
      historyAction: `Movida para "Ag. Peça" por ${actor}`,
      historyDetail: 'Situação: AGUARDANDO PEÇA · Aba fixada',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        motivoParada: 'PECA',
        motivoParadaEm: order.motivoParadaEm || stamp,
        motivoParadaPor: order.motivoParadaPor || actor,
        situacaoAtual: 'AGUARDANDO PEÇA',
        statusOS: 'AGUARDANDO PEÇA',
      },
    };
  }

  if (targetTabId === 'to_check') {
    return {
      targetLabel: 'Conferir',
      historyAction: `Enviada para "Conferir" por ${actor}`,
      historyDetail: 'Situação: AGUARDANDO CONFERÊNCIA (Escritório) · Aba fixada',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearPause,
        solicitacaoReabertura: false,
        aguardandoConferenciaPor: actor,
        aguardandoConferenciaEm: stamp,
        aguardandoConferenciaOrigem: 'ESCRITORIO',
        situacaoAtual: 'AGUARDANDO CONFERÊNCIA',
        statusOS: 'AGUARDANDO CONFERÊNCIA',
      },
    };
  }

  if (targetTabId === 'checked') {
    return {
      targetLabel: 'Conferidos',
      historyAction: `Marcada como "Conferido" por ${actor}`,
      historyDetail: 'Situação: CONFERIDO · Aba fixada',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        ...clearPause,
        conferido: true,
        conferidoEm: stamp,
        conferidoPor: actor,
        situacaoAtual: 'CONFERIDO',
        statusOS: 'CONFERIDO',
      },
    };
  }

  if (targetTabId === 'completed') {
    return {
      targetLabel: 'Finalizados',
      historyAction: `Finalizada por ${actor}`,
      historyDetail: `Situação: CONCLUÍDA · Finalizada em ${order.dataFinalizacao || todayBr}`,
      movedToCompleted: true,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        ...clearPause,
        concluidoManual: true,
        concluidoEm: stamp,
        concluidoPor: actor,
        dataFinalizacao: order.dataFinalizacao || todayBr,
        situacaoAtual: 'CONCLUÍDA',
        statusOS: 'CONCLUÍDA',
      },
    };
  }

  if (targetTabId === 'segregated') {
    return {
      targetLabel: 'Segregados',
      historyAction: `Movida para "Segregados" por ${actor}`,
      historyDetail: order.bloqueado
        ? `Mantida bloqueada (${order.bloqueadoMotivo || 'Segregada'})`
        : 'Separada da fila ativa (Segregada / Antiga)',
      movedToCompleted: false,
      patch: {
        ...clearTerminalAndSegregated,
        ...clearAdminPings,
        ...(order.bloqueado
          ? {
              bloqueado: true,
              bloqueadoMotivo: order.bloqueadoMotivo || 'Segregada',
              bloqueadoPor: order.bloqueadoPor || actor,
              bloqueadoEm: order.bloqueadoEm || stamp,
            }
          : {
              avaliacaoAntiga: true,
              avaliacaoAntigaPor: actor,
              avaliacaoAntigaEm: stamp,
              avaliacaoAntigaNota: order.avaliacaoAntigaNota || 'Segregada pelo ADM',
            }),
      },
    };
  }

  if (targetTabId.startsWith('custom:')) {
    const customId = targetTabId.slice('custom:'.length);
    const customTab = (customTabs || []).find((t) => t.id === customId);
    if (!customTab) return null;

    const linkedSit = (customTab.linkedSituacao || '').trim();
    const linkedEtapa = customTab.linkedEtapa || '';
    const linkedPause = customTab.linkedMotivoParada || '';
    const detailParts: string[] = [];

    const patch: Partial<ServiceOrder> = {
      ...clearTerminalAndSegregated,
      ...clearAdminPings,
      customTabId: customTab.id,
      pinnedTabId: targetTabId,
    };

    if (linkedSit) {
      patch.situacaoAtual = linkedSit;
      patch.statusOS = linkedSit;
      detailParts.push(`Situação: ${linkedSit}`);
    } else if (
      isOrderCompleted(order) ||
      isOrderChecked(order) ||
      isOrderAwaitingConference(order) ||
      isOrderSegregatedInOficinaRaw(order)
    ) {
      patch.situacaoAtual = customTab.label.toUpperCase();
      patch.statusOS = customTab.label.toUpperCase();
      detailParts.push(`Situação: ${customTab.label.toUpperCase()}`);
    }

    if (linkedEtapa) {
      patch.etapaOperacional = linkedEtapa;
      const stageMeta = OPERATIONAL_STAGES.find((s) => s.value === linkedEtapa);
      detailParts.push(`Etapa: ${stageMeta?.label || linkedEtapa}`);
    }

    if (linkedPause) {
      patch.motivoParada = linkedPause;
      patch.motivoParadaEm = stamp;
      patch.motivoParadaPor = actor;
      detailParts.push(`Parada: ${getPauseReasonLabel(linkedPause)}`);
    } else if (!situationRequiresPauseReason(patch.situacaoAtual || order.situacaoAtual)) {
      patch.motivoParada = '';
      patch.motivoParadaDetalhe = '';
      patch.motivoParadaPecaNome = '';
    }

    return {
      targetLabel: customTab.label,
      historyAction: `Movida para aba "${customTab.label}" por ${actor}`,
      historyDetail: detailParts.join(' · ') || `Fixada na aba personalizada "${customTab.label}"`,
      movedToCompleted: false,
      patch,
    };
  }

  return null;
}

export function isOrderUrgentAdminAction(order: ServiceOrder): boolean {
  if (isOrderCompleted(order) || isOrderSegregatedInOficinaRaw(order)) {
    return false;
  }
  return Boolean(
    isOrderAwaitingConference(order) ||
      order.solicitacaoAbertura ||
      isOrderWaitingTrocaPecaApproval(order) ||
      order.devolvidoAoAdm ||
      hasReopenRequest(order)
  );
}

export function isOrderCorrectedByTechnician(order: ServiceOrder): boolean {
  if (!isOrderAwaitingConference(order)) return false;
  const hist = Array.isArray(order.historico) ? order.historico : [];
  return hist.some((h) => /devolvida ao t[eé]cnico/i.test(String(h?.action || '')));
}

export function isOrderOverdueScheduled(order: ServiceOrder, todayIso?: string): boolean {
  if (
    isOrderCompleted(order) ||
    isOrderBlocked(order) ||
    isOrderChecked(order) ||
    isOrderAwaitingConference(order)
  ) {
    return false;
  }
  const ref = String(todayIso || getTodayIsoLocal()).trim().slice(0, 10);
  const sched = getNormalizedScheduledDate(order);
  if (!sched) return false;
  return sched < ref;
}

export interface WorkshopActionOwner {
  side: 'ADM' | 'TECNICO' | 'CONCLUIDO' | 'SEGREGADO';
  label: string;
  detail: string;
}

export function getWorkshopActionOwner(order: ServiceOrder): WorkshopActionOwner {
  if (isOrderCompleted(order)) {
    return { side: 'CONCLUIDO', label: 'Finalizada', detail: 'OS concluída' };
  }
  if (isOrderSegregatedInOficina(order)) {
    return {
      side: 'SEGREGADO',
      label: isOrderBlocked(order) ? 'Bloqueada' : 'Segregada',
      detail: order.bloqueadoMotivo || 'Antiga / Outro técnico',
    };
  }
  if (order.solicitacaoAbertura) {
    return { side: 'ADM', label: 'Aguardando ADM', detail: 'Liberar OS' };
  }
  if (isOrderWaitingTrocaPecaApproval(order)) {
    return { side: 'ADM', label: 'Aguardando ADM', detail: 'Aprovar troca de peça' };
  }
  if (order.devolvidoAoAdm) {
    return { side: 'ADM', label: 'Aguardando ADM', detail: 'Responder devolução' };
  }
  if (hasReopenRequest(order)) {
    return { side: 'ADM', label: 'Aguardando ADM', detail: 'Pedido de reabertura' };
  }
  if (isOrderAwaitingConference(order)) {
    return {
      side: 'ADM',
      label: 'Aguardando ADM',
      detail: isOrderCorrectedByTechnician(order) ? 'Corrigida p/ conferir' : 'Conferir serviço',
    };
  }
  if (isOrderCheckedInOficina(order)) {
    return { side: 'ADM', label: 'Com o ADM', detail: 'Conferida · pronta p/ finalizar' };
  }
  if (order.devolvidoAoTecnicoMotivo) {
    return { side: 'TECNICO', label: 'Com o Técnico', detail: 'Devolvida p/ ajuste' };
  }
  if (isOrderPaused(order)) {
    const waitingOffice = order.motivoParada === 'PECA' || order.motivoParada === 'METALFRIO';
    return {
      side: waitingOffice ? 'ADM' : 'TECNICO',
      label: waitingOffice ? 'Aguardando ADM' : 'Com o Técnico',
      detail: getPauseReasonLabel(order.motivoParada),
    };
  }
  if (order.prioridadeDiaData) {
    return {
      side: 'TECNICO',
      label: 'Com o Técnico',
      detail: `Agendada ${formatIsoDateBr(order.prioridadeDiaData)}`,
    };
  }
  if (hasOrderBeenTouched(order)) {
    return { side: 'TECNICO', label: 'Com o Técnico', detail: 'Em bancada / avaliada' };
  }
  return { side: 'TECNICO', label: 'Não avaliada', detail: 'Aguardando avaliação' };
}

export function isOrderAwaitingParts(order: Pick<ServiceOrder, 'situacaoAtual' | 'statusOS' | 'motivoParada'>): boolean {
  const sit = normOficinaText(order.situacaoAtual);
  const st = normOficinaText(order.statusOS);
  return sit.includes('PECA') || st.includes('PECA') || order.motivoParada === 'PECA';
}

export function situationRequiresPauseReason(sitOrStatus?: string | null): boolean {
  const norm = normOficinaText(sitOrStatus);
  return norm.includes('PECA') || norm.includes('PARAD');
}

export function isOrderPaused(order: Pick<ServiceOrder, 'situacaoAtual' | 'statusOS' | 'motivoParada'>): boolean {
  return (
    situationRequiresPauseReason(order.situacaoAtual) ||
    situationRequiresPauseReason(order.statusOS) ||
    Boolean(order.motivoParada)
  );
}

export function getPauseReasonLabel(reason?: OrderPauseReason | ''): string {
  if (!reason) return '';
  const found = ORDER_PAUSE_REASONS.find((r) => r.value === reason);
  return found ? found.label : reason;
}

export function getOrderPriorityRank(priority?: OrderPriority): number {
  switch (priority) {
    case 'URGENTE':
      return 0;
    case 'ALTA':
      return 1;
    case 'BAIXA':
      return 3;
    case 'NORMAL':
    default:
      return 2;
  }
}

export function getOrderOverdueDays(order: Pick<ServiceOrder, 'dataPrevista' | 'concluidoManual' | 'situacaoAtual' | 'statusOS'>): number {
  if (order.concluidoManual) return 0;
  const due = parseBrDateToDate(order.dataPrevista || '');
  if (!due) return 0;
  const today = parseBrDateToDate(getTodayBrSp());
  if (!today) return 0;
  const dueUtc = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.floor((todayUtc - dueUtc) / 86400000);
  return diff > 0 ? diff : 0;
}

export function isOrderOverdueEffective(order: ServiceOrder, slaLimitDays = 7): boolean {
  if (isOrderCompleted(order)) return false;
  if (getOrderOverdueDays(order) > 0) return true;
  const openDays = getOrderOpenDays(order.dataAvaliacao);
  return openDays !== null && openDays >= slaLimitDays;
}

export function compareOrdersByPriorityAndAge(a: ServiceOrder, b: ServiceOrder): number {
  const pa = getOrderPriorityRank(a.prioridade);
  const pb = getOrderPriorityRank(b.prioridade);
  if (pa !== pb) return pa - pb;

  const oa = getOrderOverdueDays(a);
  const ob = getOrderOverdueDays(b);
  if (oa > 0 !== ob > 0) return oa > 0 ? -1 : 1;
  if (oa !== ob) return ob - oa;

  const da = parseBrDateToDate(a.dataAvaliacao || '')?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const db = parseBrDateToDate(b.dataAvaliacao || '')?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (da !== db) return da - db; // Mais antiga primeiro

  return (a.osOrcamento || a.rg || '').localeCompare(b.osOrcamento || b.rg || '', 'pt-BR', { numeric: true });
}

export interface WeeklyWorkshopSummary {
  entradas: number;
  saidas: number;
  tempoMedioDias: number | null;
  motivosParada: Record<OrderPauseReason, number>;
  totalParadas: number;
}

export function getWeeklyWorkshopSummary(orders: ServiceOrder[]): WeeklyWorkshopSummary {
  const today = parseBrDateToDate(getTodayBrSp());
  const todayUtc = today
    ? Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
    : Date.now();
  const sevenDaysMs = 7 * 86400000;

  let entradas = 0;
  let saidas = 0;
  const durations: number[] = [];
  const motivosParada: Record<OrderPauseReason, number> = {
    PECA: 0,
    TECNICO: 0,
    METALFRIO: 0,
    OUTRO: 0,
  };
  let totalParadas = 0;

  for (const o of orders) {
    const start = parseBrDateToDate(o.dataAvaliacao || '');
    if (start) {
      const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
      const age = todayUtc - startUtc;
      if (age >= 0 && age <= sevenDaysMs) {
        entradas += 1;
      }
    }

    if (isOrderCompleted(o)) {
      const end = parseBrDateToDate(o.dataFinalizacao || (o.concluidoEm || '').split(' ')[0] || '');
      if (end) {
        const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
        const age = todayUtc - endUtc;
        if (age >= 0 && age <= sevenDaysMs) {
          saidas += 1;
          const d = getOrderOpenDays(o.dataAvaliacao, o.dataFinalizacao || (o.concluidoEm || '').split(' ')[0]);
          if (d !== null) durations.push(d);
        }
      }
    } else if (isOrderPaused(o)) {
      totalParadas += 1;
      const reason: OrderPauseReason =
        o.motivoParada && ['PECA', 'TECNICO', 'METALFRIO', 'OUTRO'].includes(o.motivoParada)
          ? (o.motivoParada as OrderPauseReason)
          : isOrderAwaitingParts(o)
          ? 'PECA'
          : 'OUTRO';
      motivosParada[reason] += 1;
    }
  }

  const tempoMedioDias =
    durations.length > 0
      ? Number((durations.reduce((acc, v) => acc + v, 0) / durations.length).toFixed(1))
      : null;

  return { entradas, saidas, tempoMedioDias, motivosParada, totalParadas };
}

export function buildWhatsAppOrderMessage(
  order: ServiceOrder,
  includeExtraDetails = false
): string {
  const lines: string[] = [
    `*OS Orçamento:* ${order.osOrcamento || '-'}`,
    `*RG:* ${order.rg || '-'}`,
    `*Logo:* ${order.marca || '-'}`,
  ];

  if ((order.osReprocesso || '').trim()) {
    lines.push(`*OS Reprocesso:* ${order.osReprocesso.trim()}`);
  }
  if ((order.statusOS || '').trim()) {
    lines.push(`*Status:* ${order.statusOS.trim()}`);
  }

  if (includeExtraDetails) {
    const extras: string[] = [];
    if ((order.modelo || '').trim()) {
      extras.push(`Modelo: ${order.modelo.trim()}`);
    }
    if ((order.situacaoAtual || '').trim()) {
      extras.push(`Situação: ${order.situacaoAtual.trim()}`);
    }
    if ((order.cdd || '').trim()) {
      extras.push(`CDD: ${order.cdd.trim()}`);
    }
    if ((order.parecerTecnico || '').trim()) {
      extras.push(`Parecer: ${order.parecerTecnico.trim()}`);
    }
    if ((order.tecnicoResponsavel || '').trim()) {
      extras.push(`Técnico: ${order.tecnicoResponsavel!.trim()}`);
    }
    if ((order.resumoPecas || '').trim()) {
      extras.push(`Peças: ${order.resumoPecas.trim()}`);
    }
    if ((order.temperaturaFinal || '').trim()) {
      extras.push(`Temp. Final: ${order.temperaturaFinal!.trim()}`);
    }
    if ((order.observacoes || '').trim()) {
      extras.push(`Obs.: ${order.observacoes.trim()}`);
    }
    if (extras.length > 0) {
      lines.push('');
      lines.push(...extras);
    }
  }

  return lines.join('\n');
}

export interface RowColorStyle {
  key: keyof SituationColorsConfig;
  rowStyle: CSSProperties;
  cardStyle: CSSProperties;
  badgeStyle: CSSProperties;
  label: string;
}

export function getRowSituationStyle(
  order: ServiceOrder,
  customColors?: SituationColorsConfig
): RowColorStyle {
  const colors = customColors || DEFAULT_SITUATION_COLORS;
  const sit = (order.situacaoAtual || '').trim().toUpperCase();
  const st = (order.statusOS || '').trim().toUpperCase();
  const par = (order.parecerTecnico || '').trim().toUpperCase();

  const normSit = sit.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const normSt = st.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  let key: keyof SituationColorsConfig = 'aberto';
  let label = 'Pendente / Em Aberto';

  if (isOrderBlocked(order)) {
    key = 'bloqueado';
    label = 'Bloqueada';
  } else if (
    normSit.includes('CANCEL') ||
    normSt.includes('CANCEL') ||
    normSit.includes('SUCATA') ||
    normSt.includes('SUCATA') ||
    par.includes('SUCATA')
  ) {
    key = 'sucata';
    label = 'Cancelado / Sucata';
  } else if (
    normSit.includes('NAO INTEGROU') ||
    normSt.includes('NAO INTEGROU') ||
    normSit.includes('ERRO INTEGR') ||
    normSt.includes('ERRO INTEGR')
  ) {
    key = 'naoIntegrou';
    label = 'Não Integrou';
  } else if (isOrderAwaitingConference(order)) {
    if (getOrderConferenceOrigin(order) === 'ESCRITORIO') {
      key = 'conferenciaEscritorio';
      label = 'Conferência (Escritório)';
    } else {
      key = 'conferencia';
      label = 'Aguardando Conferência (Técnico)';
    }
  } else if (isOrderChecked(order)) {
    key = 'conferido';
    label = 'Conferido';
  } else if (
    isLegacyEvaluationOrder(order)
  ) {
    key = 'antiga';
    label = (order.avaliacaoAntigaNota || '').trim() || 'Antiga / Outro Técnico';
  } else if (
    isOrderCompleted(order) ||
    isLegacyOrderCompleted(order) ||
    normSit.includes('ENCERRAD') ||
    normSt.includes('ENCERRAD')
  ) {
    key = 'concluido';
    label = isOrderCompleted(order) ? 'Concluído' : 'Encerrado (Ag. Concluir)';
  } else if (normSit.includes('REPROCESSO') || normSt.includes('REPROCESSO')) {
    key = 'reprocesso';
    label = normSit.includes('ABRIR') ? 'Abrir OS Reprocesso' : 'Em Reprocesso';
  } else if (
    (normSit.includes('ABRIR') && normSit.includes('ORCAMENTO')) ||
    (normSt.includes('ABRIR') && normSt.includes('ORCAMENTO'))
  ) {
    key = 'analise';
    label = 'Abrir OS Orçamento';
  } else if (normSit.includes('TESTE') || normSt.includes('TESTE')) {
    key = 'teste';
    label = 'Em Testes Finais';
  } else if (normSit.includes('PECA') || normSt.includes('PECA') || normSit.includes('PARAD')) {
    key = 'pecas';
    label = normSit.includes('PARAD') ? 'Parada' : 'Aguardando Peça';
  } else if (
    normSt.includes('APROVADO') ||
    normSt.includes('EXECU') ||
    normSt.includes('REPAR') ||
    normSt.includes('CONSERTO') ||
    normSt.includes('HIGIEN') ||
    normSt.includes('PINTURA') ||
    normSit.includes('ANDAMENTO') ||
    normSit.includes('CONSERTO') ||
    normSit.includes('MANUTEN') ||
    normSit.includes('APROVADO')
  ) {
    key = 'andamento';
    label = 'Em Conserto / Andamento';
  } else if (
    normSit.includes('RETORNO') ||
    normSit.includes('APROVA') ||
    normSt.includes('RETORNO') ||
    normSt.includes('APROVA')
  ) {
    key = 'retorno';
    label = 'Ag. Retorno MTF / Aprovação';
  } else if (
    normSt.includes('ANALISE') ||
    normSt.includes('CHECKLIST') ||
    normSit.includes('ANALISE') ||
    normSit.includes('AVALIACAO') ||
    normSit.includes('CHECKLIST')
  ) {
    key = 'analise';
    label = 'Aguardando Avaliação';
  }

  const pair = colors[key] || DEFAULT_SITUATION_COLORS[key] || DEFAULT_SITUATION_COLORS.aberto;

  return {
    key,
    label,
    rowStyle: {
      backgroundColor: pair.bg,
      borderLeft: `5px solid ${pair.border}`,
    },
    cardStyle: {
      backgroundColor: pair.bg,
      borderColor: pair.border,
      borderLeftWidth: '5px',
      borderLeftColor: pair.border,
    },
    badgeStyle: {
      backgroundColor: pair.bg,
      borderColor: pair.border,
      color: pair.text,
      borderWidth: '1px',
      borderStyle: 'solid',
    },
  };
}

export interface TechnicianPermissionsConfig {
  canCreateOs: boolean;
  canEditOs: boolean;
  canChangeStatus: boolean;
  canSelectParts: boolean;
  canUploadPhotos: boolean;
  canDeletePhotos: boolean;
  canCloseOs: boolean;
}

export const DEFAULT_TECHNICIAN_PERMISSIONS: TechnicianPermissionsConfig = {
  canCreateOs: true,
  canEditOs: true,
  canChangeStatus: true,
  canSelectParts: true,
  canUploadPhotos: true,
  canDeletePhotos: true,
  canCloseOs: true,
};

export const DEFAULT_CONFIG: AppConfig = {
  cdds: [],
  technicianPermissions: DEFAULT_TECHNICIAN_PERMISSIONS,
  pareceres: [
    'EM ANÁLISE',
    'AGUARDANDO AVALIAÇÃO',
    'HIGIENIZAÇÃO',
    'TROCA DE PEÇA',
    'PINTURA',
    'REFRIGERAÇÃO / GÁS',
    'SUCATA',
  ],
  statusList: [
    'AGUARDANDO AVALIAÇÃO',
    'AGUARDANDO PEÇA',
    'EM CONSERTO',
    'PARADA',
    'AGUARDANDO CONFERÊNCIA',
    'CONCLUÍDA',
    'PENDENTE',
    'ABRIR OS ORÇAMENTO',
    'ABRIR OS REPROCESSO',
    'NÃO INTEGROU',
    'EM ANDAMENTO',
    'ENCERRADO',
    'CANCELADO',
  ],
  statusChecklistList: [
    'PENDENTE',
    'FEITO',
    'NÃO FAZER',
  ],
  situacoes: [
    'AGUARDANDO AVALIAÇÃO',
    'AGUARDANDO PEÇA',
    'EM CONSERTO',
    'PARADA',
    'AGUARDANDO CONFERÊNCIA',
    'CONCLUÍDA',
    'PENDENTE',
    'ABRIR OS ORÇAMENTO',
    'ABRIR OS REPROCESSO',
    'NÃO INTEGROU',
    'EM ANDAMENTO',
    'ENCERRADO',
    'CANCELADO',
  ],
  marcas: [],
  modelos: [],
  bloquearOsDuplicada: true,
  itensPorPaginaPadrao: 15,
  tituloSistema: 'CONTROLE DE OFICINA TEC. MOV.',
  subtituloSistema: 'Gestão de Ordens de Serviço & Catálogo de Peças',
  customLogo: '',
  themeColors: DEFAULT_THEME_COLORS,
  situationColors: DEFAULT_SITUATION_COLORS,
  tableZoom: 100,
  features: DEFAULT_FEATURE_TOGGLES,
  slaWarningDays: 5,
  slaCriticalDays: 10,
  warrantyAlertDays: 90,
  technicians: DEFAULT_TECHNICIANS,
  refrigerationChecklistItems: DEFAULT_REFRIGERATION_CHECKLIST,
  qrLabelTypes: DEFAULT_QR_LABEL_TYPES,
  partsStock: {},
  autoDeductPartsStock: true,
  backupReminderDays: 7,
  whatsappIncludeExtraDetails: false,
  whatsappCleanFormatMigrated: true,
  menusUnifiedV1Migrated: true,
  menusPinturaV2Migrated: true,
  lastManualBackupAt: '',
  oficinaColumns: DEFAULT_OFICINA_COLUMNS,
  checklistPdfConfig: DEFAULT_CHECKLIST_PDF_CONFIG,
};

export const CHECKLIST_PARTS: string[] = [
  'ADESIVOS / LOGOMARCA',
  'BACKLIGTH / TESTEIRA (POR ITEM) - MTF',
  'BANDEJA',
  'BARRA DE TORÇÃO / MOLA DA PORTA - MTF',
  'CAPACITOR / ELÉTRICOS DO COMPRESSOR',
  'CHICOTE DO GABINETE / SENSOR',
  'COLETOR',
  'COMPRESSOR - VB',
  'COMPRESSOR - VN',
  'CONDENSADOR',
  'CONTROLADOR',
  'DISPLAY - MTF',
  'DOBRADIÇA (Por item)',
  'EVAPORADOR',
  'FILTRO SECADOR E REOPERAÇÃO (GÁS)',
  'FONTE',
  'GAXETA',
  'GRADES (POR UNIDADE)',
  'HELICE',
  'HIGIENIZAÇÃO SEM TROCA DE PEÇAS',
  'ILUMINAÇÃO / LED (POR ITEM)',
  'INTERRUPTOR DE PORTA',
  'LINHA DE SUCÇÃO',
  'MANGUEIRA',
  'MICROMOTOR (MECANICO)',
  'MODULO DO CONTROLADOR',
  'MOLDURA VISOR (Por item)',
  'PÉ NIVELADOR DO GABINETE (Por item)',
  'PINTURA DO GABINETE',
  'PINTURA DO TANQUE',
  'PLAST PLUGUE / CABO DE FORÇA',
  'PROTETOR DO MICRO DA BANDEJA - MTF',
  'PUXADOR',
  'RELE PROTETOR DO COMPRESSOR',
  'RESISTÊNCIA',
  'SENSOR (Por item)',
  'SERPENTINA',
  'SUPORTE (Por item)',
  'TAMPA CANALETA',
  'TAMPA DA PORTA (Por item) - MTF',
  'TAMPA DO BACKLIGHT - MTF (Por item)',
  'TAMPA DO BACKLIGHT OUTRAS MARCAS (Por item)',
  'TERMOSTATO',
  'TUBO',
  'VALVULA SCHRADER',
  'VENEZIANA - MTF (Por Item)',
  'VENEZIANA - OUTRAS MARCAS (Por item)',
  'SUCATA (NÃO ENVIA PEÇA)',
];

export const INITIAL_PARTS: string[] = [];

export type OficinaKanbanColumnKey =
  | 'ENTRADA'
  | 'AVALIADA_OS'
  | 'PARADA_PECA'
  | 'EM_REPARO'
  | 'CONFERENCIA';

export function getUnreadNotesCountForSide(
  order: Pick<ServiceOrder, 'recados' | 'recadosLidosEscritorioEm' | 'recadosLidosTecnicoEm'>,
  viewerSide: 'OFFICE' | 'TECH'
): number {
  const notes = Array.isArray(order.recados) ? order.recados : [];
  if (notes.length === 0) return 0;
  const lastReadIso =
    viewerSide === 'OFFICE'
      ? String(order.recadosLidosEscritorioEm || '').trim()
      : String(order.recadosLidosTecnicoEm || '').trim();
  const lastReadMs = lastReadIso ? Date.parse(lastReadIso) : 0;
  let count = 0;
  for (const n of notes) {
    if (!n || n.side === viewerSide) continue;
    if (!lastReadMs || Number.isNaN(lastReadMs)) {
      count += 1;
      continue;
    }
    const noteMs = n.createdAtIso ? Date.parse(n.createdAtIso) : 0;
    if (!noteMs || Number.isNaN(noteMs) || noteMs > lastReadMs) {
      count += 1;
    }
  }
  return count;
}

export interface OrderReadinessSummary {
  parecer: boolean;
  pecas: boolean;
  checklist: boolean;
  fotosCount: number;
  fotoEquip: boolean;
  fotoRg: boolean;
  fotoEquipPronto: boolean;
  temperatura: boolean;
  score: number;
  total: number;
  missing: string[];
}

export function getOrderReadinessChecklist(order: ServiceOrder): OrderReadinessSummary {
  const parecerText = String(order.parecerTecnico || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const parecer =
    Boolean(parecerText) &&
    !parecerText.startsWith('AGUARDANDO');
  const isSucata = parecerText.includes('SUCATA');
  const pecas =
    (Array.isArray(order.pecasSelecionadas) && order.pecasSelecionadas.length > 0) ||
    Boolean(String(order.resumoPecas || '').trim()) ||
    parecerText.includes('HIGIENIZ') ||
    isSucata;
  const checklist =
    String(order.statusChecklist || '')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .includes('FEITO') ||
    (Array.isArray(order.checklistTecnico) && order.checklistTecnico.length > 0) ||
    (Array.isArray(order.anexos) && order.anexos.some((a) => a.slot === 'CHECKLIST'));

  const anexos = Array.isArray(order.anexos) ? order.anexos : [];
  const fotoEquip = anexos.some((a) => a.slot === 'EQUIP');
  const fotoRg = anexos.some((a) => a.slot === 'RG');
  const fotoEquipPronto = anexos.some((a) => a.slot === 'EQUIP_PRONTO');
  const fotosCount = anexos.length;
  const temperatura = Boolean(String(order.temperaturaFinal || '').trim()) || isSucata;

  const missing: string[] = [];
  if (!parecer) missing.push('Parecer técnico');
  if (!checklist) missing.push('Checklist');
  if (!fotoEquip && !fotoRg) missing.push('Foto do equipamento ou RG');
  if (!fotoEquipPronto && !isSucata) missing.push('Foto Equip. Pronto');
  if (!temperatura) missing.push('Temperatura final');

  const checks = [parecer, pecas, checklist, fotosCount >= 2 || fotoEquipPronto, temperatura];
  const score = checks.filter(Boolean).length;
  return {
    parecer,
    pecas,
    checklist,
    fotosCount,
    fotoEquip,
    fotoRg,
    fotoEquipPronto,
    temperatura,
    score,
    total: checks.length,
    missing,
  };
}

export function getOficinaKanbanColumn(order: ServiceOrder): OficinaKanbanColumnKey {
  const sit = String(order.situacaoAtual || order.statusOS || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (isOrderAwaitingConference(order)) {
    return 'CONFERENCIA';
  }
  if (
    Boolean(order.motivoParada) ||
    sit.includes('PARAD') ||
    sit.includes('PECA') ||
    sit.includes('AGUARDANDO PECA')
  ) {
    return 'PARADA_PECA';
  }
  const hasOs = Boolean(String(order.osOrcamento || '').trim() || String(order.osReprocesso || '').trim());
  const evaluated =
    Boolean(order.avaliado) ||
    (Boolean(String(order.parecerTecnico || '').trim()) &&
      !String(order.parecerTecnico || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .startsWith('AGUARDANDO'));

  if (
    Boolean(order.bancadaIniciadaEm) ||
    Boolean(order.pecaLiberadaEm) ||
    Boolean(order.devolvidoAoTecnicoMotivo) ||
    sit.includes('CONSERTO') ||
    sit.includes('REPARO') ||
    sit.includes('REPROCESSO') ||
    sit.includes('TESTE') ||
    sit.includes('ANDAMENTO')
  ) {
    return 'EM_REPARO';
  }
  if (evaluated && (!hasOs || !order.enviadoMetalfrio)) {
    return 'AVALIADA_OS';
  }
  if (evaluated && hasOs) {
    return 'EM_REPARO';
  }
  return 'ENTRADA';
}

export function getOrderBallOwner(order: ServiceOrder): 'OFFICE' | 'TECH' {
  const col = getOficinaKanbanColumn(order);
  if (col === 'CONFERENCIA' || col === 'AVALIADA_OS' || col === 'PARADA_PECA') {
    return 'OFFICE';
  }
  return 'TECH';
}

