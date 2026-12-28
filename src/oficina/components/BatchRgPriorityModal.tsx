import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Flame,
  Lock,
  Package,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ServiceOrder,
  TECH_PRIORITY_SEALS,
  TechPrioritySeal,
  TechnicianUserOption,
  formatIsoDateBr,
  getTodayIsoLocal,
  shiftIsoDateLocal,
} from '../types';
import type { StockMaintenanceEquipment } from '../utils/networkSync';
import {
  BatchRgIntent,
  BatchRgPriorityPlan,
  buildBatchRgPriorityPlan,
} from '../utils/batchRgPriority';

interface BatchRgPriorityModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingOrders: ServiceOrder[];
  stockMaintenance: StockMaintenanceEquipment[];
  technicianUsers: TechnicianUserOption[];
  defaultDateIso?: string;
  onConfirm: (payload: {
    plan: BatchRgPriorityPlan;
    intent: BatchRgIntent;
    blockReason: string;
    dayIso: string;
    mode: 'AGENDA' | TechPrioritySeal;
    technicianUserId: string;
    obs: string;
  }) => void;
}

const BLOCK_REASON_SUGGESTIONS = [
  'Equipamento retido / aguardando liberação',
  'Divergência de RG ou cadastro',
  'Aguardando autorização da diretoria',
  'Reservado — não mexer na Oficina',
];

export const BatchRgPriorityModal: React.FC<BatchRgPriorityModalProps> = ({
  isOpen,
  onClose,
  existingOrders,
  stockMaintenance,
  technicianUsers,
  defaultDateIso,
  onConfirm,
}) => {
  const todayIso = getTodayIsoLocal();
  const tomorrowIso = shiftIsoDateLocal(todayIso, 1);

  const [intent, setIntent] = useState<BatchRgIntent>('PRIORITY');
  const [rawText, setRawText] = useState('');
  const [dayIso, setDayIso] = useState(defaultDateIso || todayIso);
  const [mode, setMode] = useState<'AGENDA' | TechPrioritySeal>('PRIORIDADE');
  const [technicianUserId, setTechnicianUserId] = useState('');
  const [obs, setObs] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const isBlock = intent === 'BLOCK';

  const plan = useMemo(
    () =>
      buildBatchRgPriorityPlan({
        rawText,
        existingOrders,
        stockMaintenance,
      }),
    [rawText, existingOrders, stockMaintenance]
  );

  if (!isOpen) return null;

  const handleSubmit = () => {
    if (plan.items.length === 0) {
      setErrorMsg(
        isBlock
          ? 'Cole ou digite pelo menos 1 RG válido para bloquear.'
          : 'Cole ou digite pelo menos 1 RG válido para enviar ao técnico.'
      );
      return;
    }
    if (isBlock) {
      if (!blockReason.trim()) {
        setErrorMsg('Informe o motivo do bloqueio (aparecerá em destaque vermelho na aba Bloqueados).');
        return;
      }
    } else if (!dayIso.trim() && mode === 'AGENDA' && !technicianUserId) {
      setErrorMsg('Escolha uma data, um técnico ou um selo de prioridade.');
      return;
    }
    setErrorMsg('');
    onConfirm({
      plan,
      intent,
      blockReason: blockReason.trim(),
      dayIso: dayIso.trim().slice(0, 10),
      mode,
      technicianUserId,
      obs: obs.trim(),
    });
    setRawText('');
    setObs('');
    setBlockReason('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-4xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden">
        {/* Cabeçalho */}
        <div
          className={`px-4 py-3.5 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 ${
            isBlock
              ? 'bg-gradient-to-r from-red-50 via-white to-rose-50 dark:from-red-950/50 dark:via-slate-900 dark:to-slate-800'
              : 'bg-gradient-to-r from-amber-50 via-white to-blue-50 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 shadow-sm ${
                isBlock ? 'bg-red-600' : 'bg-amber-500'
              }`}
            >
              {isBlock ? <Lock className="w-5 h-5" /> : <ClipboardList className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-tight">
                {isBlock
                  ? 'Bloquear Vários RGs em Lote → Aba Bloqueados'
                  : 'Enviar Vários RGs em Lote → Prioridade do Técnico'}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                Ignora crase (<code className="font-mono font-bold">`</code>) e apóstrofo (<code className="font-mono font-bold">&apos;</code>) no início · Gera OS genérica <strong className="font-mono">GENxxxx</strong> · Não apaga nenhum dado existente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Seletor de Ação: Prioridade vs Bloquear */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIntent('PRIORITY');
                setErrorMsg('');
              }}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border-2 text-left transition ${
                !isBlock
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  !isBlock
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                <Flame className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                  Enviar p/ Prioridade do Técnico
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Agenda do dia / selo de prioridade na tela do técnico
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setIntent('BLOCK');
                setErrorMsg('');
              }}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border-2 text-left transition ${
                isBlock
                  ? 'border-red-600 bg-red-50 dark:bg-red-950/45 shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-red-50/40 dark:hover:bg-red-950/20'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  isBlock
                    ? 'bg-red-600 text-white'
                    : 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                }`}
              >
                <Lock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-red-900 dark:text-red-200">
                  Bloquear RGs (Destaque Vermelho)
                </div>
                <div className="text-[11px] text-red-700/90 dark:text-red-300/85">
                  Move p/ aba Bloqueados e trava o técnico até desbloquear
                </div>
              </div>
            </button>
          </div>

          {/* Garantia de segurança */}
          <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <strong>Modo 100% seguro:</strong> se o RG já tiver uma OS aberta na Oficina, todos os dados dela (OS real, parecer, fotos, peças e status) são mantidos intactos. Para RGs novos (ou sem número de OS), o sistema gera automaticamente uma OS genérica sequencial (<span className="font-mono font-bold">GEN0001</span>, <span className="font-mono font-bold">GEN0002</span>...).
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Coluna Esquerda: Entrada de RGs */}
            <div className="lg:col-span-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide">
                  Cole ou digite os RGs (1 por linha ou separados por vírgula)
                </label>
                {rawText.trim() && (
                  <button
                    type="button"
                    onClick={() => setRawText('')}
                    className="text-[11px] font-bold text-slate-500 hover:text-rose-600"
                  >
                    Limpar lista
                  </button>
                )}
              </div>
              <textarea
                rows={8}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder={"Exemplo (pode colar direto do Excel/Cold):\n'2200123456\n`2200654321\n2200987654-1\n'2200445566"}
                className={`w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 resize-y ${
                  isBlock ? 'focus:ring-red-500' : 'focus:ring-amber-500'
                }`}
              />
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-bold">
                  Válidos: <strong className="font-mono text-slate-900 dark:text-white">{plan.items.length}</strong>
                </span>
                {plan.updateExistingCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 font-bold">
                    OS já aberta: {plan.updateExistingCount}
                  </span>
                )}
                {plan.createFromStockCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 font-bold">
                    Do Estoque: {plan.createFromStockCount}
                  </span>
                )}
                {plan.createNewCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 font-bold">
                    Novos c/ GEN: {plan.createNewCount}
                  </span>
                )}
                {plan.duplicateCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold">
                    Duplicados na cola ignorados: {plan.duplicateCount}
                  </span>
                )}
              </div>
            </div>

            {/* Coluna Direita: Configuração da Prioridade OU Bloqueio */}
            {isBlock ? (
              <div className="lg:col-span-6 space-y-3 bg-red-50/70 dark:bg-red-950/30 rounded-xl p-3.5 border border-red-200 dark:border-red-800/80">
                <div className="flex items-start gap-2 text-xs text-red-900 dark:text-red-200">
                  <Lock className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-extrabold">Bloqueio em destaque vermelho</div>
                    <p className="text-[11px] text-red-800/90 dark:text-red-300/90 mt-0.5">
                      Todos os RGs da lista serão movidos para a aba <strong>Bloqueados</strong> em destaque vermelho e travados para alteração do técnico. Você poderá desbloquear um por um ou vários de uma vez quando quiser.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-red-900 dark:text-red-200 uppercase mb-1.5">
                    Motivo do Bloqueio (obrigatório · visível na aba Bloqueados)
                  </label>
                  <textarea
                    rows={3}
                    value={blockReason}
                    onChange={(e) => {
                      setBlockReason(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Ex.: Equipamento retido / aguardando autorização / divergência de RG..."
                    className="w-full px-3 py-2 rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wide text-red-800/80 dark:text-red-300/80 mb-1.5">
                    Motivos rápidos (clique para preencher)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {BLOCK_REASON_SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setBlockReason(suggestion);
                          if (errorMsg) setErrorMsg('');
                        }}
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/50 transition"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="lg:col-span-6 space-y-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl p-3.5 border border-slate-200 dark:border-slate-700/80">
                {/* Data */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase mb-1.5">
                    <Calendar className="w-3.5 h-3.5 text-blue-600" />
                    Data da Prioridade / Agenda do Dia
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="date"
                      value={dayIso}
                      onChange={(e) => setDayIso(e.target.value)}
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setDayIso(todayIso)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${
                        dayIso === todayIso
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Hoje ({formatIsoDateBr(todayIso).slice(0, 5)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDayIso(tomorrowIso)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${
                        dayIso === tomorrowIso
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Amanhã ({formatIsoDateBr(tomorrowIso).slice(0, 5)})
                    </button>
                  </div>
                </div>

                {/* Selo / Modo */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase mb-1.5">
                    <Flame className="w-3.5 h-3.5 text-rose-500" />
                    Selo / Nível na Tela do Técnico
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMode('AGENDA')}
                      className={`px-2.5 py-2 rounded-lg text-left text-xs font-bold border transition ${
                        mode === 'AGENDA'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Agenda do Dia
                      <span className={`block text-[10px] font-normal ${mode === 'AGENDA' ? 'text-blue-100' : 'text-slate-500'}`}>
                        Sem selo extra
                      </span>
                    </button>
                    {TECH_PRIORITY_SEALS.map((seal) => {
                      const active = mode === seal.value;
                      return (
                        <button
                          key={seal.value}
                          type="button"
                          onClick={() => setMode(seal.value)}
                          className={`px-2.5 py-2 rounded-lg text-left text-xs font-bold border transition ${
                            active
                              ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {seal.label}
                          <span className={`block text-[10px] font-normal ${active ? 'text-rose-100' : 'text-slate-500'}`}>
                            Destaque p/ técnico
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Técnico destino */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase mb-1">
                    <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                    Técnico Responsável
                  </label>
                  <select
                    value={technicianUserId}
                    onChange={(e) => setTechnicianUserId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100"
                  >
                    <option value="">Qualquer técnico (todos veem na Agenda/Prioridade)</option>
                    {technicianUsers.map((t) => (
                      <option key={t.id} value={String(t.id)}>
                        {t.full_name} ({t.username})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Observação */}
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase mb-1">
                    Recado / Observação do Lote (opcional)
                  </label>
                  <input
                    type="text"
                    value={obs}
                    onChange={(e) => setObs(e.target.value)}
                    placeholder="Ex.: Prioridade carga da tarde / avaliar primeiro"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Pré-visualização ao vivo */}
          {plan.items.length > 0 && (
            <div
              className={`rounded-xl border overflow-hidden ${
                isBlock
                  ? 'border-red-300 dark:border-red-800'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <div
                className={`px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
                  isBlock
                    ? 'bg-red-100/80 dark:bg-red-950/60 border-red-200 dark:border-red-800'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                }`}
              >
                <span
                  className={`font-extrabold flex items-center gap-1.5 ${
                    isBlock
                      ? 'text-red-900 dark:text-red-200'
                      : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {isBlock ? (
                    <Lock className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  )}
                  {isBlock
                    ? `Conferência antes de bloquear (${plan.items.length} RG${plan.items.length > 1 ? 's' : ''})`
                    : `Conferência antes de enviar (${plan.items.length} RG${plan.items.length > 1 ? 's' : ''})`}
                </span>
                {plan.generatedOsCount > 0 && (
                  <span
                    className={`text-[11px] font-bold ${
                      isBlock
                        ? 'text-red-800 dark:text-red-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {plan.generatedOsCount} OS genérica(s) GEN será(ão) gerada(s)
                  </span>
                )}
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {plan.items.map((item) => (
                  <div
                    key={item.normKey}
                    className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      isBlock
                        ? 'bg-red-50/45 dark:bg-red-950/25 hover:bg-red-50 dark:hover:bg-red-950/40'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={`font-mono font-extrabold ${
                          isBlock
                            ? 'text-red-800 dark:text-red-200'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {item.cleanedRg}
                      </span>
                      {item.strippedPrefix && (
                        <span
                          title={`Texto original colado: ${item.raw}`}
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                        >
                          limpo de <code className="font-mono">{item.raw}</code>
                        </span>
                      )}
                      <span
                        className={`font-mono text-[11px] font-extrabold px-2 py-0.5 rounded border ${
                          item.generatedGenericOs
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        OS: {item.assignedOs}
                      </span>
                      {(item.marca || item.modelo || item.cdd) && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[240px]">
                          {[item.cdd, item.marca, item.modelo].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isBlock && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded bg-red-600 text-white">
                          <Lock className="w-3 h-3" />
                          BLOQUEAR
                        </span>
                      )}
                      {item.action === 'UPDATE_EXISTING' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200">
                          <CheckCircle2 className="w-3 h-3" />
                          OS aberta (mantém dados)
                        </span>
                      ) : item.action === 'CREATE_FROM_STOCK' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200">
                          <Package className="w-3 h-3" />
                          Puxa do Estoque + GEN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200">
                          <Sparkles className="w-3 h-3" />
                          Cria OS genérica GEN
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-4 py-3 sm:px-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Todas as suas OS atuais permanecem intactas.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={plan.items.length === 0}
              onClick={handleSubmit}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-extrabold text-white shadow-sm disabled:opacity-45 disabled:cursor-not-allowed transition ${
                isBlock
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-amber-500 hover:bg-amber-600'
              }`}
            >
              {isBlock ? <Lock className="w-4 h-4" /> : <Flame className="w-4 h-4" />}
              <span>
                {isBlock
                  ? `Bloquear ${plan.items.length > 0 ? `${plan.items.length} RG${plan.items.length > 1 ? 's' : ''}` : 'Lote'}`
                  : `Enviar ${plan.items.length > 0 ? `${plan.items.length} RG${plan.items.length > 1 ? 's' : ''}` : 'Lote'} p/ Prioridade`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
