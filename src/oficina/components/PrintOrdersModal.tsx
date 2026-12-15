import { getTodayIsoSp } from '../../lib/brTime';
import React, { useRef, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ServiceOrder, getOrderUnifiedStatus } from '../types';
import {
  printPrintableElement,
  downloadPrintableHtmlFile,
  isEmbeddedIframe,
} from '../utils/printHelper';
import { computeSafePdfColumnStyles, type ReportColumn } from '../../lib/reportExports';
import { X, Printer, LayoutList, FileText, FileDown, AlertCircle, Download } from 'lucide-react';

interface PrintOrdersModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  systemTitle: string;
  customLogo?: string;
}

function detectLogoFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes('image/jpeg') || lower.includes('image/jpg')) return 'JPEG';
  if (lower.includes('image/webp')) return 'WEBP';
  return 'PNG';
}

export const PrintOrdersModal: React.FC<PrintOrdersModalProps> = ({
  isOpen,
  onClose,
  orders,
  systemTitle,
  customLogo,
}) => {
  const [layoutMode, setLayoutMode] = useState<'table' | 'cards'>('table');
  const [iframePrintHint, setIframePrintHint] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const printableRef = useRef<HTMLDivElement | null>(null);

  if (!isOpen) return null;

  const handlePrint = async () => {
    const res = await printPrintableElement(printableRef.current, {
      title: `Relatório de OS (${orders.length}) — ${systemTitle}`,
      pageCss: 'size: A4 landscape; margin: 8mm;',
    });
    if (res.inIframe || isEmbeddedIframe()) {
      setIframePrintHint(true);
    }
  };

  const handleDownloadPrintableHtml = () => {
    downloadPrintableHtmlFile(printableRef.current, {
      title: `Relatório de OS (${orders.length}) — ${systemTitle}`,
      fileName: `impressao_os_${getTodayIsoSp()}.html`,
      pageCss: 'size: A4 landscape; margin: 8mm;',
    });
  };

  const handleDownloadDirectPdf = () => {
    setExportingPdf(true);
    try {
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const marginX = 8;
      const printableW = pageWidth - marginX * 2;
      const nowStr = new Date().toLocaleString('pt-BR');

      let textLeft = marginX;
      if (customLogo) {
        try {
          doc.addImage(customLogo, detectLogoFormat(customLogo), marginX, 7, 13, 13);
          textLeft = marginX + 16;
        } catch {
          // ignore invalid logo
        }
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      doc.text(systemTitle || 'CONTROLE DE OFICINA', textLeft, 11.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Relatório de Ordens de Serviço Selecionadas (${orders.length} registros)`,
        textLeft,
        16.2
      );

      const dateText = `Emitido em: ${nowStr}`;
      doc.text(dateText, pageWidth - marginX - doc.getTextWidth(dateText), 11.5);

      doc.setDrawColor(30, 41, 59);
      doc.setLineWidth(0.45);
      doc.line(marginX, 21.5, pageWidth - marginX, 21.5);

      const pdfColumns: ReportColumn[] = [
        { key: 'dataAvaliacao', label: 'Data', noWrap: true, align: 'center' },
        { key: 'dataFinalizacao', label: 'Finaliz.', noWrap: true, align: 'center' },
        { key: 'cdd', label: 'CDD', noWrap: false, pdfWeight: 10 },
        { key: 'osOrcamento', label: 'OS Orç.', noWrap: true, align: 'left' },
        { key: 'osReprocesso', label: 'OS Reproc.', noWrap: true, align: 'left' },
        { key: 'rg', label: 'RG', noWrap: true, align: 'left' },
        { key: 'logoModelo', label: 'Logo / Modelo', noWrap: false, pdfWeight: 16 },
        { key: 'parecerTecnico', label: 'Parecer', noWrap: false, pdfWeight: 16 },
        { key: 'situacao', label: 'Situação / Status', noWrap: false, pdfWeight: 15 },
        { key: 'pecasObs', label: 'Peças / Obs', noWrap: false, pdfWeight: 22 },
      ];

      const pdfRows = orders.map((o) => {
        const orcStatus =
          o.osOrcamento || o.encerradoColdOrcamento
            ? `\n${o.encerradoColdOrcamento ? '[X] Encerrada' : '[ ] Em aberto'}`
            : '';
        const repStatus =
          o.osReprocesso || o.encerradoColdReprocesso
            ? `\n${o.encerradoColdReprocesso ? '[X] Encerrada' : '[ ] Em aberto'}`
            : '';
        return {
          dataAvaliacao: o.dataAvaliacao || '-',
          dataFinalizacao: o.dataFinalizacao || '-',
          cdd: o.cdd || '-',
          osOrcamento: `${o.osOrcamento || '-'}${orcStatus}`,
          osReprocesso: `${o.osReprocesso || '-'}${repStatus}`,
          rg: o.rg || '-',
          logoModelo: `${o.marca || '-'}${o.modelo ? ` (${o.modelo})` : ''}`,
          parecerTecnico: o.parecerTecnico || '-',
          situacao: getOrderUnifiedStatus(o),
          pecasObs: [o.resumoPecas, o.observacoes].filter(Boolean).join(' | ') || '-',
        };
      });

      const fontSize = 7.4;
      const padH = 1.1;
      const columnStyles = computeSafePdfColumnStyles(
        doc,
        pdfColumns,
        pdfRows,
        printableW,
        fontSize,
        padH
      );

      autoTable(doc, {
        startY: 24,
        margin: { left: marginX, right: marginX, top: 8, bottom: 10 },
        tableWidth: printableW,
        head: [pdfColumns.map((c) => c.label)],
        body: pdfRows.map((r) => pdfColumns.map((c) => r[c.key as keyof typeof r] ?? '')),
        styles: {
          font: 'helvetica',
          fontSize,
          cellPadding: { top: 1.3, right: padH, bottom: 1.3, left: padH },
          textColor: [15, 23, 42],
          lineWidth: 0.1,
          lineColor: [203, 213, 225],
          valign: 'middle',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [30, 58, 138],
          textColor: 255,
          fontStyle: 'bold',
          halign: 'left',
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles,
      });

      const totalPages = doc.getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(`${systemTitle} · OS Selecionadas (${orders.length})`, marginX, pageHeight - 4);
        const pageStr = `Página ${p} de ${totalPages}`;
        doc.text(pageStr, pageWidth - marginX - doc.getTextWidth(pageStr), pageHeight - 4);
      }

      doc.save(`Oficina_OS_Selecionadas_${getTodayIsoSp()}.pdf`);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-only-root">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800 print-only-root">
        {/* Non-print Modal Toolbar */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="no-print text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <h3 className="text-base sm:text-lg font-bold">
              Imprimir / PDF das Linhas Selecionadas ({orders.length} OS)
            </h3>
            <p className="text-xs text-amber-300">
              Baixe o PDF pronto com colunas ajustadas (sem quebra de dígitos) ou imprima direto
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-slate-800 rounded-lg p-1 flex items-center space-x-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLayoutMode('table')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition whitespace-nowrap shrink-0 ${
                  layoutMode === 'table' ? 'bg-amber-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>Tabela</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('cards')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition whitespace-nowrap shrink-0 ${
                  layoutMode === 'cards' ? 'bg-amber-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Fichas</span>
              </button>
            </div>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleDownloadDirectPdf}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow whitespace-nowrap shrink-0"
              title="Gerar e baixar arquivo PDF direto com largura segura para RG, OS e datas"
            >
              <Download className="w-4 h-4" />
              <span>{exportingPdf ? 'Gerando PDF...' : 'Baixar PDF'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPrintableHtml}
              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow whitespace-nowrap shrink-0"
              title="Baixar página pronta para abrir e imprimir no Chrome/Edge"
            >
              <FileDown className="w-4 h-4" />
              <span>Baixar p/ Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-1.5 shadow whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Agora</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {iframePrintHint && (
          <div className="no-print mx-5 mt-3 flex items-center justify-between gap-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-xl px-3.5 py-2">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Se a janela de impressão não abriu dentro desta pré-visualização, clique em{' '}
                <strong>"Baixar PDF"</strong> ou <strong>"Baixar p/ Imprimir"</strong> acima.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIframePrintHint(false)}
              className="text-amber-700 hover:text-amber-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Printable Content */}
        <div ref={printableRef} className="p-5 sm:p-6 overflow-auto flex-1 bg-white text-slate-900 print-only-root">
          <div className="border-b-2 border-slate-800 pb-3 mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center space-x-3">
              {customLogo && (
                <img src={customLogo} alt="Logo" className="h-10 w-auto object-contain" />
              )}
              <div>
                <h1 className="text-lg font-black uppercase">{systemTitle}</h1>
                <p className="text-xs text-slate-600">
                  Relatório de Ordens de Serviço Selecionadas ({orders.length} registros)
                </p>
              </div>
            </div>
            <div className="text-right text-xs text-slate-600 tabular-nums whitespace-nowrap">
              Impresso em: {new Date().toLocaleString('pt-BR')}
            </div>
          </div>

          {layoutMode === 'table' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse border border-slate-300 text-[10.5px]">
                <thead>
                  <tr className="bg-slate-100 font-bold text-slate-800">
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">Data</th>
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">Finaliz.</th>
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">CDD</th>
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">OS Orç.</th>
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">OS Reproc.</th>
                    <th className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">RG</th>
                    <th className="border border-slate-300 px-2 py-1.5">Logo / Modelo</th>
                    <th className="border border-slate-300 px-2 py-1.5">Parecer</th>
                    <th className="border border-slate-300 px-2 py-1.5">Situação / Status</th>
                    <th className="border border-slate-300 px-2 py-1.5">Peças / Obs</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map(o => (
                    <tr key={o.id} className="break-inside-avoid even:bg-slate-50/70">
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap tabular-nums">
                        {o.dataAvaliacao || '-'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap tabular-nums">
                        {o.dataFinalizacao || '-'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-semibold whitespace-nowrap">
                        {o.cdd || '-'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-mono whitespace-nowrap tabular-nums">
                        <div className="font-bold whitespace-nowrap">{o.osOrcamento || '-'}</div>
                        {(o.osOrcamento || o.encerradoColdOrcamento) && (
                          <div className={`text-[9px] font-sans font-bold whitespace-nowrap ${o.encerradoColdOrcamento ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {o.encerradoColdOrcamento ? '[X] Encerrada' : '[ ] Em aberto'}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-mono whitespace-nowrap tabular-nums">
                        <div className="font-bold whitespace-nowrap">{o.osReprocesso || '-'}</div>
                        {(o.osReprocesso || o.encerradoColdReprocesso) && (
                          <div className={`text-[9px] font-sans font-bold whitespace-nowrap ${o.encerradoColdReprocesso ? 'text-emerald-700' : 'text-indigo-700'}`}>
                            {o.encerradoColdReprocesso ? '[X] Encerrada' : '[ ] Em aberto'}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-mono font-semibold whitespace-nowrap tabular-nums">
                        {o.rg || '-'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 break-words">
                        <strong>{o.marca || '-'}</strong> {o.modelo ? `(${o.modelo})` : ''}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 break-words">
                        {o.parecerTecnico || '-'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 font-semibold break-words">
                        {getOrderUnifiedStatus(o)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 break-words">
                        {[o.resumoPecas, o.observacoes].filter(Boolean).join(' | ') || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {orders.map(o => (
                <div
                  key={o.id}
                  className="border border-slate-300 rounded-xl p-3.5 text-xs space-y-2 break-inside-avoid"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 gap-2">
                    <div className="font-mono font-black text-sm space-y-0.5 tabular-nums">
                      <div className="whitespace-nowrap">
                        OS Orç: {o.osOrcamento || '-'}{' '}
                        {(o.osOrcamento || o.encerradoColdOrcamento) && (
                          <span className="text-[11px] font-sans font-bold">
                            ({o.encerradoColdOrcamento ? 'Encerrada' : 'Em aberto'})
                          </span>
                        )}
                      </div>
                      {(o.osReprocesso || o.encerradoColdReprocesso) && (
                        <div className="whitespace-nowrap">
                          OS Reproc: {o.osReprocesso || '-'}{' '}
                          <span className="text-[11px] font-sans font-bold">
                            ({o.encerradoColdReprocesso ? 'Encerrada' : 'Em aberto'})
                          </span>
                        </div>
                      )}
                    </div>
                    <span className="font-bold px-2 py-0.5 bg-slate-100 rounded shrink-0 whitespace-nowrap">{o.cdd}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="whitespace-nowrap tabular-nums"><strong>RG:</strong> {o.rg || '-'}</div>
                    <div className="whitespace-nowrap tabular-nums"><strong>Data:</strong> {o.dataAvaliacao || '-'} {o.dataFinalizacao ? `/ Fim: ${o.dataFinalizacao}` : ''}</div>
                    <div><strong>Logo:</strong> {o.marca || '-'}</div>
                    <div><strong>Modelo:</strong> {o.modelo || '-'}</div>
                    <div><strong>Parecer:</strong> {o.parecerTecnico || '-'}</div>
                    <div><strong>Checklist:</strong> {o.statusChecklist || '-'}</div>
                    <div className="col-span-2"><strong>Situação / Status:</strong> {getOrderUnifiedStatus(o)}</div>
                  </div>
                  {(o.resumoPecas || o.observacoes) && (
                    <div className="pt-1.5 border-t border-slate-100">
                      {o.resumoPecas && <div><strong>Peças:</strong> {o.resumoPecas}</div>}
                      {o.observacoes && <div><strong>Obs:</strong> {o.observacoes}</div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
