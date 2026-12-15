import React, { useCallback, useEffect, useState } from 'react';
import { History, RotateCcw, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, ExitRecord } from '../types';

interface ExitsViewProps {
  user: AuthUser;
  syncTrigger: number;
  onOpenEquipment: (rg: string) => void;
}

export const ExitsView: React.FC<ExitsViewProps> = ({ user, syncTrigger, onOpenEquipment }) => {
  const [exits, setExits] = useState<ExitRecord[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [exitPage, setExitPage] = useState(1);
  const EXIT_PAGE_SIZE = 30;

  const canRestore = user.role === 'ADMINISTRADOR' || user.permissions.includes('record_exit');

  const loadExits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ exits: ExitRecord[] }>(`/api/exits?q=${encodeURIComponent(q)}`);
      setExits(res.exits);
      setExitPage(1);
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    loadExits();
  }, [loadExits, syncTrigger]);

  const handleRestore = async (id: number) => {
    await apiFetch(`/api/exits/${id}/restore`, { method: 'POST' });
    await loadExits();
  };

  const totalPages = Math.max(1, Math.ceil(exits.length / EXIT_PAGE_SIZE));
  const safePage = Math.min(exitPage, totalPages);
  const visibleExits = exits.slice((safePage - 1) * EXIT_PAGE_SIZE, safePage * EXIT_PAGE_SIZE);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base flex items-center gap-2">
            <History className="w-5 h-5 text-blue-600" />
            HISTÓRICO DE SAÍDAS
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Equipamentos retirados do estoque ativo com preservação integral dos dados, fotos e notas fiscais.
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar RG, modelo, responsável ou motivo..."
            className="w-full pl-9 pr-3 py-2.5 sm:py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
          {loading ? (
            <div className="p-6 text-center text-sm text-slate-500">Carregando histórico de saídas...</div>
          ) : visibleExits.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Nenhuma saída registrada até o momento.</div>
          ) : (
            visibleExits.map((ex) => (
              <div key={ex.id} className="p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenEquipment(ex.equipment_rg)}
                    className="font-mono font-bold text-sm text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    RG {ex.equipment_rg}
                  </button>
                  <span className="font-mono text-xs text-slate-500">{ex.exit_date}</span>
                </div>
                <div className="text-xs text-slate-700 dark:text-slate-200 font-medium">
                  {ex.cdd} · {ex.logomarca} · {ex.modelo}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">Motivo:</span> {ex.reason}
                  {ex.observations && <div className="text-slate-500 mt-0.5">{ex.observations}</div>}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-slate-500">Resp.: {ex.responsible || '—'}</span>
                  {canRestore && (
                    <button
                      type="button"
                      onClick={() => handleRestore(ex.id)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reativar
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs uppercase text-slate-500">
                <th className="px-3 py-2.5">Data Saída</th>
                <th className="px-3 py-2.5">RG</th>
                <th className="px-3 py-2.5">CDD / Marca / Modelo</th>
                <th className="px-3 py-2.5">Responsável</th>
                <th className="px-3 py-2.5">Motivo</th>
                <th className="px-3 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Carregando histórico de saídas...
                  </td>
                </tr>
              ) : visibleExits.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Nenhuma saída registrada até o momento.
                  </td>
                </tr>
              ) : (
                visibleExits.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs">{ex.exit_date}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenEquipment(ex.equipment_rg)}
                        className="font-mono font-medium text-blue-600 hover:underline"
                      >
                        {ex.equipment_rg}
                      </button>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                      {ex.cdd} · {ex.logomarca} · {ex.modelo}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs">{ex.responsible}</td>
                    <td className="px-3 py-2.5 text-xs">
                      <div>{ex.reason}</div>
                      {ex.observations && <div className="text-slate-500">{ex.observations}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {canRestore && (
                        <button
                          type="button"
                          onClick={() => handleRestore(ex.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reativar
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {exits.length > 0 && (
          <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span className="tabular-nums">
              Exibindo {visibleExits.length} de {exits.length} saída(s) · Página {safePage} de {totalPages}
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setExitPage((p) => Math.max(1, p - 1))}
                  className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-xs disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setExitPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-xs disabled:opacity-40"
                >
                  Próxima
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
