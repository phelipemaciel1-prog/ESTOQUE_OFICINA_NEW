import React, { useEffect, useMemo, useState } from 'react';
import {
  ServiceOrder,
  AppConfig,
  formatDateDDMMYYYY,
  parseBrDateToDate,
  sortOptionsPtBr,
} from '../types';
import { getTodayIsoSp } from '../../lib/brTime';
import { exportJsonToXlsx } from '../../lib/excelSafe';
import {
  ColumnFilterPopover,
  ColumnItemFilterMap,
  applyColumnItemFilters,
  getUniqueColumnFilterItems,
} from './ColumnFilterPopover';
import {
  CheckCircle2,
  CheckSquare,
  Download,
  Edit2,
  Eye,
  Filter,
  Layers,
  Printer,
  QrCode,
  Search,
  Square,
  Tag,
  X,
} from 'lucide-react';

interface LabelsPrintViewProps {
  orders: ServiceOrder[];
  config: AppConfig;
  canEdit: boolean;
  onToggleLabelPrinted: (orderId: string, printed: boolean) => void;
  onBulkSetLabelPrinted: (orderIds: string[], printed: boolean) => void;
  onOpenQrLabels: (orders: ServiceOrder[]) => void;
  onOpenQuickView: (orders: ServiceOrder[], initialOrderId?: string) => void;
  onViewOrder: (order: ServiceOrder) => void;
  onEditOrder: (order: ServiceOrder) => void;
}

type PrintStatusFilter = 'ALL' | 'PENDING' | 'PRINTED';

export const LabelsPrintView: React.FC<LabelsPrintViewProps> = ({
  orders,
  config,
  canEdit,
  onToggleLabelPrinted,
  onBulkSetLabelPrinted,
  onOpenQrLabels,
  onOpenQuickView,
  onViewOrder,
  onEditOrder,
}) => {
  const [printStatusFilter, setPrintStatusFilter] = useState<PrintStatusFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [cddFilter, setCddFilter] = useState('');
  const [marcaFilter, setMarcaFilter] = useState('');
  const [parecerFilter, setParecerFilter] = useState('');
  const [techFilter, setTechFilter] = useState('');
  const [columnItemFilters, setColumnItemFilters] = useState<ColumnItemFilterMap>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(config.itensPorPaginaPadrao || 25);

  const uniqueCdds = useMemo(
    () => sortOptionsPtBr(orders.map((o) => o.cdd || '')),
    [orders]
  );
  const uniqueMarcas = useMemo(
    () => sortOptionsPtBr(orders.map((o) => o.marca || '')),
    [orders]
  );
  const uniquePareceres = useMemo(
    () => sortOptionsPtBr(orders.map((o) => o.parecerTecnico || '')),
    [orders]
  );
  const uniqueTechs = useMemo(
    () => sortOptionsPtBr(orders.map((o) => o.tecnicoResponsavel || '')),
    [orders]
  );

  const counts = useMemo(() => {
    let printed = 0;
    let pending = 0;
    for (const o of orders) {
      if (o.etiquetaImpressa) printed += 1;
      else pending += 1;
    }
    return { total: orders.length, printed, pending };
  }, [orders]);

  const baseFiltered = useMemo(() => {
    const q = searchTerm.trim().toLocaleLowerCase('pt-BR');
    return orders.filter((o) => {
      if (printStatusFilter === 'PENDING' && o.etiquetaImpressa) return false;
      if (printStatusFilter === 'PRINTED' && !o.etiquetaImpressa) return false;
      if (cddFilter && (o.cdd || '') !== cddFilter) return false;
      if (marcaFilter && (o.marca || '') !== marcaFilter) return false;
      if (parecerFilter && (o.parecerTecnico || '') !== parecerFilter) return false;
      if (techFilter && (o.tecnicoResponsavel || '') !== techFilter) return false;
      if (q) {
        const hay = [
          o.rg,
          o.osOrcamento,
          o.osReprocesso,
          o.cdd,
          o.marca,
          o.modelo,
          o.parecerTecnico,
          o.tecnicoResponsavel,
          o.resumoPecas,
          o.observacoes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase('pt-BR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, printStatusFilter, cddFilter, marcaFilter, parecerFilter, techFilter, searchTerm]);

  const columnGetters = useMemo<Record<string, (o: ServiceOrder) => string>>(
    () => ({
      etiquetaImpressa: (o) => (o.etiquetaImpressa ? 'Já Impressa' : 'Pendente'),
      dataFinalizacao: (o) =>
        formatDateDDMMYYYY(o.dataFinalizacao || (o.concluidoEm || '').split(' ')[0] || ''),
      cdd: (o) => o.cdd || '',
      osOrcamento: (o) => o.osOrcamento || '',
      osReprocesso: (o) => o.osReprocesso || '',
      rg: (o) => o.rg || '',
      marca: (o) => o.marca || '',
      modelo: (o) => o.modelo || '',
      parecerTecnico: (o) => o.parecerTecnico || '',
      tecnicoResponsavel: (o) => o.tecnicoResponsavel || '',
      resumoPecas: (o) =>
        o.resumoPecas || (o.pecasSelecionadas || []).join(', ') || '',
      temperaturaFinal: (o) => o.temperaturaFinal || '',
      observacoes: (o) => o.observacoes || '',
    }),
    []
  );

  const filtered = useMemo(() => {
    const afterCol = applyColumnItemFilters(baseFiltered, columnItemFilters, columnGetters);
    return [...afterCol].sort((a, b) => {
      // Pendentes de impressão primeiro, depois mais recentemente concluídas
      const ap = a.etiquetaImpressa ? 1 : 0;
      const bp = b.etiquetaImpressa ? 1 : 0;
      if (ap !== bp) return ap - bp;
      const ad =
        parseBrDateToDate(a.dataFinalizacao || (a.concluidoEm || '').split(' ')[0] || '')?.getTime() ||
        0;
      const bd =
        parseBrDateToDate(b.dataFinalizacao || (b.concluidoEm || '').split(' ')[0] || '')?.getTime() ||
        0;
      if (ad !== bd) return bd - ad;
      return (a.rg || '').localeCompare(b.rg || '', 'pt-BR', { numeric: true });
    });
  }, [baseFiltered, columnItemFilters, columnGetters]);

  useEffect(() => {
    setCurrentPage(1);
  }, [printStatusFilter, searchTerm, cddFilter, marcaFilter, parecerFilter, techFilter, columnItemFilters]);

  useEffect(() => {
    const validIds = new Set(orders.map((o) => o.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [orders]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * itemsPerPage;
    return filtered.slice(start, start + itemsPerPage);
  }, [filtered, safePage, itemsPerPage]);

  const selectedOrders = useMemo(
    () => orders.filter((o) => selectedIds.has(o.id)),
    [orders, selectedIds]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    const pageIds = paginated.map((o) => o.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        pageIds.forEach((id) => next.delete(id));
      } else {
        pageIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleSelectNextTenPending = () => {
    const pendingBatch = filtered.filter((o) => !o.etiquetaImpressa).slice(0, 10);
    if (pendingBatch.length === 0) return;
    setSelectedIds(new Set(pendingBatch.map((o) => o.id)));
  };

  const activeColFilterCount = Object.values(columnItemFilters).filter(
    (arr) => Array.isArray(arr) && arr.length > 0
  ).length;
  const hasAnyFilter =
    printStatusFilter !== 'ALL' ||
    Boolean(searchTerm.trim()) ||
    Boolean(cddFilter) ||
    Boolean(marcaFilter) ||
    Boolean(parecerFilter) ||
    Boolean(techFilter) ||
    activeColFilterCount > 0;

  const clearAllFilters = () => {
    setPrintStatusFilter('ALL');
    setSearchTerm('');
    setCddFilter('');
    setMarcaFilter('');
    setParecerFilter('');
    setTechFilter('');
    setColumnItemFilters({});
  };

  const renderHeaderWithFilter = (colKey: string, title: string) => {
    const { values, hasEmpty } = getUniqueColumnFilterItems(
      baseFiltered,
      columnGetters[colKey],
      columnItemFilters,
      colKey,
      columnGetters
    );
    return (
      <div className="inline-flex items-center gap-1">
        <span>{title}</span>
        <ColumnFilterPopover
          label={title}
          items={values}
          hasEmpty={hasEmpty}
          selected={columnItemFilters[colKey] || []}
          onChange={(next) =>
            setColumnItemFilters((prev) => ({ ...prev, [colKey]: next }))
          }
        />
      </div>
    );
  };

  const allPageSelected =
    paginated.length > 0 && paginated.every((o) => selectedIds.has(o.id));
  const zoomFactor = (config.tableZoom || 100) / 100;

  return (
    <div className="space-y-3">
      {/* Cabeçalho e contadores */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Etiquetas das OS Concluídas
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Todas as OS concluídas aparecem aqui para impressão em Pimaco 4083 e controle de etiquetas já impressas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectNextTenPending}
              disabled={counts.pending === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-200 text-xs font-bold disabled:opacity-40 transition"
              title="Selecionar até 10 OS pendentes para imprimir uma folha Pimaco 4083"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Selecionar 10 pendentes</span>
            </button>

            <button
              type="button"
              disabled={counts.pending === 0}
              onClick={() => {
                const batch = filtered.filter((o) => !o.etiquetaImpressa).slice(0, 10);
                if (batch.length > 0) onOpenQrLabels(batch);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold disabled:opacity-40 transition shadow-xs"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir Próximas Pendentes ({Math.min(10, counts.pending)})</span>
            </button>
          </div>
        </div>

        {/* Filtros rápidos de status de impressão + dropdowns alfabéticos */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPrintStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                printStatusFilter === 'ALL'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              Todas ({counts.total})
            </button>
            <button
              type="button"
              onClick={() => setPrintStatusFilter('PENDING')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
                printStatusFilter === 'PENDING'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 hover:bg-amber-100'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span>Pendentes de Impressão ({counts.pending})</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintStatusFilter('PRINTED')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
                printStatusFilter === 'PRINTED'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Já Impressas ({counts.printed})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar RG, OS, CDD, modelo..."
                className="pl-8 pr-3 py-1.5 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <select
              value={cddFilter}
              onChange={(e) => setCddFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
            >
              <option value="">Todos os CDDs</option>
              {uniqueCdds.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={marcaFilter}
              onChange={(e) => setMarcaFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
            >
              <option value="">Todas as Logos</option>
              {uniqueMarcas.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={parecerFilter}
              onChange={(e) => setParecerFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
            >
              <option value="">Todos os Pareceres</option>
              {uniquePareceres.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
            >
              <option value="">Todos os Técnicos</option>
              {uniqueTechs.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-semibold hover:bg-rose-100"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Barra de ações para selecionadas */}
      {selectedOrders.length > 0 && (
        <div className="bg-indigo-950 text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-bold">
            <CheckSquare className="w-4 h-4 text-amber-400" />
            <span>
              {selectedOrders.length}{' '}
              {selectedOrders.length === 1 ? 'OS selecionada' : 'OS selecionadas'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenQuickView(selectedOrders, selectedOrders[0]?.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Modo Kanban ({selectedOrders.length})</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenQrLabels(selectedOrders)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>
                Imprimir Etiquetas ({Math.min(10, selectedOrders.length)}
                {selectedOrders.length > 10 ? '/10' : ''})
              </span>
            </button>

            <button
              type="button"
              onClick={() => onBulkSetLabelPrinted(selectedOrders.map((o) => o.id), true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Marcar Já Impressa</span>
            </button>

            <button
              type="button"
              onClick={() => onBulkSetLabelPrinted(selectedOrders.map((o) => o.id), false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Desmarcar Impressa</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const rows = selectedOrders.map((o) => ({
                  Etiqueta: o.etiquetaImpressa ? 'JÁ IMPRESSA' : 'PENDENTE',
                  'Impressa Em': o.etiquetaImpressaEm || '',
                  'Finalizada Em': formatDateDDMMYYYY(
                    o.dataFinalizacao || (o.concluidoEm || '').split(' ')[0] || ''
                  ),
                  CDD: o.cdd || '',
                  'OS Orçamento': o.osOrcamento || '',
                  'OS Reprocesso': o.osReprocesso || '',
                  RG: o.rg || '',
                  Marca: o.marca || '',
                  Modelo: o.modelo || '',
                  Parecer: o.parecerTecnico || '',
                  Técnico: o.tecnicoResponsavel || '',
                  Peças: o.resumoPecas || (o.pecasSelecionadas || []).join(', ') || '',
                  Temperatura: o.temperaturaFinal || '',
                  Observações: o.observacoes || '',
                }));
                void exportJsonToXlsx(
                  rows,
                  'Etiquetas_Concluidas',
                  `Etiquetas_Concluidas_${getTodayIsoSp()}.xlsx`
                );
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2.5 py-1.5 rounded-xl text-xs text-slate-300 hover:text-white hover:bg-white/10 font-semibold"
            >
              Limpar
            </button>
          </div>
        </div>
      )}

      {/* Tabela */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div
          className="overflow-x-auto"
          style={zoomFactor !== 1 ? { fontSize: `${Math.round(zoomFactor * 100)}%` } : undefined}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold uppercase text-[11px]">
                <th className="p-2.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectPage}
                    className="w-4 h-4 accent-amber-600 cursor-pointer"
                    title="Selecionar todos desta página"
                  />
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('etiquetaImpressa', 'Já Impressa')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('dataFinalizacao', 'Dt. Conclusão')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('cdd', 'CDD')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('osOrcamento', 'OS Orçam.')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('osReprocesso', 'OS Reproc.')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('rg', 'RG')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('marca', 'Logo')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('modelo', 'Modelo')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('parecerTecnico', 'Parecer')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('tecnicoResponsavel', 'Técnico')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('resumoPecas', 'Resumo Peças')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('temperaturaFinal', 'Temp.')}
                </th>
                <th className="p-2.5 whitespace-nowrap">
                  {renderHeaderWithFilter('observacoes', 'Obs.')}
                </th>
                <th className="p-2.5 text-right whitespace-nowrap">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={15} className="p-8 text-center text-slate-500 dark:text-slate-400">
                    <div className="flex flex-col items-center gap-2">
                      <Filter className="w-7 h-7 text-slate-300 dark:text-slate-600" />
                      <span className="font-semibold">
                        {orders.length === 0
                          ? 'Nenhuma OS concluída ainda.'
                          : 'Nenhuma etiqueta corresponde aos filtros aplicados.'}
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((order) => {
                  const selected = selectedIds.has(order.id);
                  const printed = Boolean(order.etiquetaImpressa);
                  const dtConc = formatDateDDMMYYYY(
                    order.dataFinalizacao || (order.concluidoEm || '').split(' ')[0] || ''
                  );
                  return (
                    <tr
                      key={order.id}
                      className={`transition-colors ${
                        printed
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/15 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/30'
                          : 'bg-white dark:bg-slate-900 hover:bg-amber-50/40 dark:hover:bg-slate-800/60'
                      } ${selected ? 'ring-1 ring-inset ring-indigo-400' : ''}`}
                    >
                      <td className="p-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleSelect(order.id)}
                          className="w-4 h-4 accent-amber-600 cursor-pointer"
                        />
                      </td>
                      <td className="p-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onToggleLabelPrinted(order.id, !printed)}
                          title={
                            printed
                              ? `Marcada como impressa${order.etiquetaImpressaPor ? ` por ${order.etiquetaImpressaPor}` : ''}${order.etiquetaImpressaEm ? ` em ${order.etiquetaImpressaEm}` : ''}. Clique para desmarcar.`
                              : 'Clique para marcar que a etiqueta já foi impressa'
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                            printed
                              ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700 hover:bg-amber-100'
                          }`}
                        >
                          {printed ? (
                            <CheckSquare className="w-3.5 h-3.5" />
                          ) : (
                            <Square className="w-3.5 h-3.5" />
                          )}
                          <span>{printed ? 'Já Impressa' : 'Pendente'}</span>
                        </button>
                      </td>
                      <td className="p-2.5 font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {dtConc || '-'}
                      </td>
                      <td className="p-2.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                        {order.cdd || '-'}
                      </td>
                      <td className="p-2.5 font-mono font-bold whitespace-nowrap text-slate-900 dark:text-white">
                        {order.osOrcamento || '-'}
                      </td>
                      <td className="p-2.5 font-mono whitespace-nowrap text-indigo-700 dark:text-indigo-300 font-semibold">
                        {order.osReprocesso || '-'}
                      </td>
                      <td className="p-2.5 font-mono font-bold whitespace-nowrap text-slate-900 dark:text-white">
                        {order.rg || '-'}
                      </td>
                      <td className="p-2.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                        {order.marca || '-'}
                      </td>
                      <td className="p-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300 max-w-[140px] truncate" title={order.modelo}>
                        {order.modelo || '-'}
                      </td>
                      <td className="p-2.5 whitespace-nowrap font-semibold text-slate-700 dark:text-slate-200">
                        {order.parecerTecnico || '-'}
                      </td>
                      <td className="p-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {order.tecnicoResponsavel || '-'}
                      </td>
                      <td
                        className="p-2.5 text-slate-600 dark:text-slate-300 max-w-[180px] truncate"
                        title={order.resumoPecas || (order.pecasSelecionadas || []).join(', ')}
                      >
                        {order.resumoPecas || (order.pecasSelecionadas || []).join(', ') || '-'}
                      </td>
                      <td className="p-2.5 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {order.temperaturaFinal || '-'}
                      </td>
                      <td
                        className="p-2.5 text-slate-600 dark:text-slate-300 max-w-[160px] truncate"
                        title={order.observacoes}
                      >
                        {order.observacoes || '-'}
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenQrLabels([order])}
                            className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 transition"
                            title="Gerar / Imprimir Etiqueta QR"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenQuickView([order], order.id)}
                            className="p-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 transition"
                            title="Abrir no Modo Kanban"
                          >
                            <Layers className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onViewOrder(order)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                            title="Visualizar detalhes"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onEditOrder(order)}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
                              title="Editar OS"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Paginação */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <span>
              Mostrando{' '}
              <strong className="font-mono tabular-nums">{filtered.length}</strong>{' '}
              etiqueta{filtered.length === 1 ? '' : 's'}
            </span>
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <option value={15}>15 / pág.</option>
              <option value={25}>25 / pág.</option>
              <option value={50}>50 / pág.</option>
              <option value={100}>100 / pág.</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold disabled:opacity-40"
            >
              Anterior
            </button>
            <span className="font-mono tabular-nums px-2">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold disabled:opacity-40"
            >
              Próxima
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
