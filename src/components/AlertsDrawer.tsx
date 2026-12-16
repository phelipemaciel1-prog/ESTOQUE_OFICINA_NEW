import React from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCheck,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Package,
  RefreshCw,
  SlidersHorizontal,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { OperationalAlerts } from '../types';

interface AlertsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  alerts: OperationalAlerts | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenEquipment: (rg: string) => void;
  onOpenOficina: (rg: string) => void;
  onNavigate: (tab: 'inventario' | 'importar' | 'oficina') => void;
  browserNotifActive?: boolean;
  onOpenBrowserNotifications?: () => void;
}

export const AlertsDrawer: React.FC<AlertsDrawerProps> = ({
  isOpen,
  onClose,
  alerts,
  loading,
  onRefresh,
  onOpenEquipment,
  onOpenOficina,
  onNavigate,
  browserNotifActive,
  onOpenBrowserNotifications,
}) => {
  const [activeTab, setActiveTab] = React.useState<'pending' | 'history'>('pending');

  React.useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const techActivities = alerts?.technicianActivities || [];
  const unreadTechCount = alerts?.unreadTechnicianCount ?? techActivities.filter((a) => !a.is_read).length;
  const readTechActivities = techActivities.filter((a) => a.is_read);
  const pendingTechActivities = techActivities.filter((a) => !a.is_read);

  const markTechRead = async (payload: { id?: number; all?: boolean }) => {
    try {
      await apiFetch('/api/alerts/technician-read', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onRefresh();
    } catch {
      // ignore
    }
  };

  const deleteLogItem = async (id: number) => {
    try {
      await apiFetch(`/api/alerts/technician-log/${id}`, { method: 'DELETE' });
      onRefresh();
    } catch {}
  };

  const clearLogsMode = async (mode: 'read' | 'all') => {
    try {
      await apiFetch(`/api/alerts/technician-log?mode=${mode}`, { method: 'DELETE' });
      onRefresh();
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-sm flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-4 py-3.5 text-white flex items-center justify-between shrink-0"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-300" />
            <div>
              <h3 className="text-sm font-bold">Central de Alertas Operacionais</h3>
              <p className="text-[11px] text-white/80">
                {alerts ? `${alerts.totalAlerts} pendência(s) encontrada(s)` : 'Carregando...'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="p-1.5 rounded-lg hover:bg-white/15"
              aria-label="Atualizar alertas"
              title="Atualizar alertas"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/15"
              aria-label="Fechar alertas"
              title="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {onOpenBrowserNotifications && (
            <div
              className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 ${
                browserNotifActive
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <BellRing
                  className={`w-4 h-4 shrink-0 ${
                    browserNotifActive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-indigo-600 dark:text-indigo-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                    Notificações no Navegador
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                    {browserNotifActive
                      ? 'Ativas fora do programa · clique para escolher eventos'
                      : 'Desativadas · receba alertas direto no Windows/celular'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBrowserNotifications();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] inline-flex items-center gap-1 shrink-0"
              >
                <SlidersHorizontal className="w-3 h-3" />
                {browserNotifActive ? 'Configurar' : 'Ativar'}
              </button>
            </div>
          )}

          {!alerts && loading && (
            <div className="py-10 text-center text-slate-500">Verificando alertas do servidor...</div>
          )}

          {alerts && alerts.totalAlerts === 0 && techActivities.length === 0 && (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400 space-y-1">
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                Tudo em dia!
              </p>
              <p>Nenhum alerta operacional ativo neste momento.</p>
            </div>
          )}

          {alerts && alerts.awaitingConferenceOrders && alerts.awaitingConferenceOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-purple-700 dark:text-purple-300">
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>Aguardando Conferência ({alerts.awaitingConferenceOrders.length})</span>
              </div>
              <div className="space-y-1.5">
                {alerts.awaitingConferenceOrders.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl border border-purple-300 dark:border-purple-700 bg-purple-50/80 dark:bg-purple-950/30 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        OS {item.osOrcamento || 'S/N'} · RG {item.rg || '—'}
                      </div>
                      <div className="text-[11px] text-purple-800 dark:text-purple-200 truncate">
                        Técnico: {item.finishedBy || 'Técnico'}
                        {item.finishedAt ? ` · ${item.finishedAt}` : ''}
                      </div>
                      {(item.marca || item.modelo) && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {item.marca} {item.modelo}
                        </div>
                      )}
                      {item.obs && (
                        <div className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5 line-clamp-2">
                          Obs: {item.obs}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.rg) {
                          onOpenOficina(item.rg);
                        } else {
                          onNavigate('oficina');
                        }
                        onClose();
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold shrink-0"
                    >
                      Conferir
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {techActivities.length > 0 && (
            <div className="space-y-3">
              {/* Tab selector */}
              <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveTab('pending')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-center transition ${
                    activeTab === 'pending'
                      ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Pendentes ({pendingTechActivities.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-center transition ${
                    activeTab === 'history'
                      ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Lidas / Histórico ({readTechActivities.length})
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>
                    {activeTab === 'pending' ? 'Atividades Pendentes' : 'Histórico de Atividades (Lidas)'}
                  </span>
                </div>
                {activeTab === 'pending' && unreadTechCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void markTechRead({ all: true })}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 font-semibold text-[11px] hover:bg-indigo-200"
                  >
                    <CheckCheck className="w-3 h-3" />
                    Marcar lidas
                  </button>
                )}
                {activeTab === 'history' && readTechActivities.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void clearLogsMode('read')}
                      className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 font-semibold text-[10px] hover:bg-rose-200"
                    >
                      Limpar lidas
                    </button>
                    <button
                      type="button"
                      onClick={() => void clearLogsMode('all')}
                      className="px-2 py-0.5 rounded-lg bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 font-semibold text-[10px] hover:bg-slate-300"
                    >
                      Limpar tudo
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                {(activeTab === 'pending' ? pendingTechActivities : readTechActivities).length === 0 ? (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    {activeTab === 'pending' ? 'Nenhuma atividade pendente.' : 'Nenhum histórico de leitura encontrado.'}
                  </div>
                ) : (
                  (activeTab === 'pending' ? pendingTechActivities : readTechActivities).map((act) => (
                    <div
                      key={act.id}
                      className={`p-2.5 rounded-xl border flex items-start justify-between gap-2 ${
                        act.is_read
                          ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 opacity-85'
                          : act.action_type === 'CONFERENCIA'
                          ? 'border-purple-300 dark:border-purple-700 bg-purple-50/80 dark:bg-purple-950/30'
                          : act.action_type === 'REABERTURA'
                          ? 'border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30'
                          : 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/70 dark:bg-indigo-950/30'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              act.action_type === 'CONFERENCIA'
                                ? 'bg-purple-200 text-purple-900 dark:bg-purple-900 dark:text-purple-100'
                                : act.action_type === 'REABERTURA'
                                ? 'bg-amber-200 text-amber-950 dark:bg-amber-900 dark:text-amber-100'
                                : act.action_type === 'ENTRADA'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : act.action_type === 'ANEXO'
                                ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            }`}
                          >
                            {act.action_type === 'CONFERENCIA'
                              ? 'CONFERÊNCIA'
                              : act.action_type === 'REABERTURA'
                              ? 'REABERTURA'
                              : act.action_type}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                            {act.user_name}
                          </span>
                          {act.rg && (
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                              RG {act.rg}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                          {act.summary}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {act.created_at ? new Date(act.created_at).toLocaleString('pt-BR') : ''}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {act.rg && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!act.is_read) void markTechRead({ id: act.id });
                              onOpenOficina(act.rg);
                              onClose();
                            }}
                            className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold text-[11px]"
                          >
                            Ver OS
                          </button>
                        )}
                        {!act.is_read && (
                          <button
                            type="button"
                            onClick={() => void markTechRead({ id: act.id })}
                            className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                          >
                            Marcar lida
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteLogItem(act.id)}
                          className="text-[10px] font-semibold text-rose-600 hover:text-rose-800 dark:text-rose-400"
                          title="Apagar este registro"
                        >
                          Apagar
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {alerts && alerts.pendingReviewScans > 0 && (
            <button
              type="button"
              onClick={() => {
                onNavigate('inventario');
                onClose();
              }}
              className="w-full text-left p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between gap-2 hover:bg-amber-100/70"
            >
              <div className="flex items-center gap-2.5">
                <ClipboardCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <div className="font-bold text-amber-900 dark:text-amber-200">
                    {alerts.pendingReviewScans} leitura(s) de inventário para conferir
                  </div>
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    Clique para abrir o Inventário e revisar os RGs pendentes.
                  </div>
                </div>
              </div>
            </button>
          )}

          {alerts && alerts.pendingImportDiffs > 0 && (
            <button
              type="button"
              onClick={() => {
                onNavigate('importar');
                onClose();
              }}
              className="w-full text-left p-3 rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 flex items-center justify-between gap-2 hover:bg-blue-100/70"
            >
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <div className="font-bold text-blue-900 dark:text-blue-200">
                    {alerts.pendingImportDiffs} divergência(s) Log Smart aguardando aprovação
                  </div>
                  <div className="text-[11px] text-blue-700 dark:text-blue-300">
                    Clique para revisar as diferenças pendentes da planilha.
                  </div>
                </div>
              </div>
            </button>
          )}

          {alerts && alerts.overdueOs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                <Wrench className="w-3.5 h-3.5" />
                OS da Oficina em Alerta ({alerts.overdueOs.length})
              </div>
              <div className="space-y-1.5">
                {alerts.overdueOs.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/20 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        OS {item.osOrcamento || 'S/N'} · RG {item.rg || '—'}
                      </div>
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 truncate">
                        {item.reason} · {item.marca} {item.modelo}
                      </div>
                    </div>
                    {item.rg && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenOficina(item.rg);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold shrink-0"
                      >
                        Oficina
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {alerts && alerts.prolongedMaintenance.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                <Clock className="w-3.5 h-3.5" />
                Manutenção Prolongada &gt;= {alerts.config.maintenanceAlertDays}d ({alerts.prolongedMaintenance.length})
              </div>
              <div className="space-y-1.5">
                {alerts.prolongedMaintenance.map((eq) => (
                  <div
                    key={eq.rg}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        RG {eq.rg} · {eq.days} dias
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {eq.cdd} · {eq.logomarca} {eq.modelo}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenEquipment(eq.rg);
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
                    >
                      Ficha
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {alerts && alerts.lowParts.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                <Package className="w-3.5 h-3.5" />
                Peças com Estoque Baixo ({alerts.lowParts.length})
              </div>
              <div className="space-y-1.5">
                {alerts.lowParts.map((part, idx) => (
                  <div
                    key={`${part.name}-${idx}`}
                    className="p-2.5 rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50/50 dark:bg-orange-950/20 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {part.name}
                      </div>
                      <div className="text-[11px] text-orange-700 dark:text-orange-300">
                        {part.reason}
                        {typeof part.quantity === 'number' ? ` (Qtd: ${part.quantity})` : ''}
                      </div>
                    </div>
                    <AlertTriangle className="w-4 h-4 text-orange-500 shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
