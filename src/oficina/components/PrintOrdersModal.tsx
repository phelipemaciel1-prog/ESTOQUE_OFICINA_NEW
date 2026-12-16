import { getTodayIsoSp } from '../../lib/brTime';
import React, { useEffect, useRef, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  type AppConfig,
  ServiceOrder,
  getEffectiveFeatures,
  getOrderOpenDays,
  getOrderUnifiedStatus,
  isOrderCompleted,
} from '../types';
import {
  printPrintableElement,
  downloadPrintableHtmlFile,
  isEmbeddedIframe,
} from '../utils/printHelper';
import { computeSafePdfColumnStyles, type ReportColumn } from '../../lib/reportExports';
import {
  X,
  Printer,
  LayoutList,
  FileText,
  FileDown,
  AlertCircle,
  Download,
  BookOpen,
  Calendar,
  Wrench,
  CheckCircle2,
  Package,
  Paperclip,
  Clock,
  Thermometer,
  UserCheck,
  Check,
} from 'lucide-react';

export type PrintOrdersLayoutMode = 'table' | 'cards' | 'summary';

interface PrintOrdersModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  systemTitle: string;
  customLogo?: string;
  initialMode?: PrintOrdersLayoutMode;
  config?: AppConfig;
}

function detectLogoFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes('image/jpeg') || lower.includes('image/jpg')) return 'JPEG';
  if (lower.includes('image/webp')) return 'WEBP';
  return 'PNG';
}

function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/\u2192/g, '->')
    .replace(/\u2194/g, '<->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2713|\u2714|\u2705/g, '[OK]')
    .replace(/\u2717|\u2718|\u274C/g, '[X]')
    .replace(/\u2026/g, '...')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, '');
}

function extractOrderParts(order: ServiceOrder): string[] {
  if (order.pecasSelecionadas && order.pecasSelecionadas.length > 0) {
    return order.pecasSelecionadas;
  }
  if (order.resumoPecas) {
    return order.resumoPecas
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export const PrintOrdersModal: React.FC<PrintOrdersModalProps> = ({
  isOpen,
  onClose,
  orders,
  systemTitle,
  customLogo,
  initialMode = 'table',
  config,
}) => {
  const [layoutMode, setLayoutMode] = useState<PrintOrdersLayoutMode>(initialMode);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [includeTimeline, setIncludeTimeline] = useState(false);
  const [includeSignatures, setIncludeSignatures] = useState(true);
  const [iframePrintHint, setIframePrintHint] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const printableRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLayoutMode(initialMode || 'table');
      setIframePrintHint(false);
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const features = config ? getEffectiveFeatures(config) : null;
  const slaWarn = config?.slaWarningDays ?? 5;
  const slaCrit = config?.slaCriticalDays ?? 10;

  const isSummaryMode = layoutMode === 'summary';
  const pageCss = isSummaryMode
    ? 'size: A4 portrait; margin: 10mm;'
    : 'size: A4 landscape; margin: 8mm;';

  const handlePrint = async () => {
    const res = await printPrintableElement(printableRef.current, {
      title: isSummaryMode
        ? `Resumos de OS em Lote (${orders.length} páginas) — ${systemTitle}`
        : `Relatório de OS (${orders.length}) — ${systemTitle}`,
      pageCss,
    });
    if (res.inIframe || isEmbeddedIframe()) {
      setIframePrintHint(true);
    }
  };

  const handleDownloadPrintableHtml = () => {
    downloadPrintableHtmlFile(printableRef.current, {
      title: isSummaryMode
        ? `Resumos de OS em Lote (${orders.length}) — ${systemTitle}`
        : `Relatório de OS (${orders.length}) — ${systemTitle}`,
      fileName: isSummaryMode
        ? `resumos_os_lote_${orders.length}os_${getTodayIsoSp()}.html`
        : `impressao_os_${getTodayIsoSp()}.html`,
      pageCss,
    });
  };

  const generateBatchSummaryPdf = () => {
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 12;
    const contentW = pageW - marginX * 2;
    const nowStr = new Date().toLocaleString('pt-BR');
    const bottomLimit = pageH - 18;

    orders.forEach((order, idx) => {
      if (idx > 0) doc.addPage();

      const completed = isOrderCompleted(order);
      const openDays = getOrderOpenDays(order.dataAvaliacao, completed ? order.dataFinalizacao : undefined);
      const partsList = extractOrderParts(order);
      const anexos = order.anexos || [];
      const techChecklist = order.checklistTecnico || [];
      const timeline = order.historico || [];

      let y = 11;

      // Top Navy Header Band
      doc.setFillColor(15, 39, 68);
      doc.roundedRect(marginX, y, contentW, 20, 2.5, 2.5, 'F');
      let headerTextX = marginX + 4;
      if (customLogo) {
        try {
          doc.setFillColor(255, 255, 255);
          doc.roundedRect(marginX + 3, y + 3, 22, 14, 1.5, 1.5, 'F');
          doc.addImage(customLogo, detectLogoFormat(customLogo), marginX + 4, y + 4, 20, 12);
          headerTextX = marginX + 28;
        } catch {
          // ignore invalid logo
        }
      }

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(sanitizePdfText('RESUMO DA ORDEM DE SERVIÇO'), headerTextX, y + 8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(203, 213, 225);
      doc.text(
        sanitizePdfText(`${systemTitle || 'REFRIMAXX GERENCIADOR'}  |  Emitido em ${nowStr}`),
        headerTextX,
        y + 13.5
      );

      // Order counter pill on top right
      const counterStr = `OS ${idx + 1} de ${orders.length}`;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(253, 224, 71);
      doc.text(counterStr, pageW - marginX - 4, y + 8, { align: 'right' });

      if (openDays !== null) {
        const slaLabel = completed ? `Concluída em ${openDays}d` : `${openDays}d em aberto`;
        doc.setFontSize(7.8);
        doc.setTextColor(226, 232, 240);
        doc.text(sanitizePdfText(slaLabel), pageW - marginX - 4, y + 13.5, { align: 'right' });
      }

      y += 24;

      // Identification Grid via autoTable (clean 4-column structured sheet)
      const orcCold =
        order.osOrcamento || order.encerradoColdOrcamento
          ? ` (${order.encerradoColdOrcamento ? 'Encerrada Cold' : 'Em aberto'})`
          : '';
      const repCold =
        order.osReprocesso || order.encerradoColdReprocesso
          ? ` (${order.encerradoColdReprocesso ? 'Encerrada Cold' : 'Em aberto'})`
          : '';

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 8.3,
          cellPadding: 2.3,
          textColor: [15, 23, 42],
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
        },
        body: [
          [
            { content: 'OS ORÇAMENTO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105], cellWidth: 32 } },
            { content: sanitizePdfText(`${order.osOrcamento || '-'}${orcCold}`), styles: { fontStyle: 'bold', textColor: [180, 83, 9], cellWidth: 61 } },
            { content: 'OS REPROCESSO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105], cellWidth: 32 } },
            { content: sanitizePdfText(order.osReprocesso ? `${order.osReprocesso}${repCold}` : 'N/A'), styles: { fontStyle: 'bold', textColor: [67, 56, 202] } },
          ],
          [
            { content: 'RG / PATRIMÔNIO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.rg || '-'), styles: { fontStyle: 'bold', fontSize: 9.2 } },
            { content: 'CDD / UNIDADE', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.cdd || '-'), styles: { fontStyle: 'bold' } },
          ],
          [
            { content: 'DATA AVALIAÇÃO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.dataAvaliacao || '-') },
            { content: 'DATA FINALIZAÇÃO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.dataFinalizacao || (completed ? 'Concluído' : '-')), styles: { fontStyle: completed ? 'bold' : 'normal', textColor: completed ? [5, 150, 105] : [15, 23, 42] } },
          ],
          [
            { content: 'LOGO / MARCA', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.marca || '-'), styles: { fontStyle: 'bold' } },
            { content: 'MODELO', styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: [71, 85, 105] } },
            { content: sanitizePdfText(order.modelo || '-') },
          ],
          ...(order.tecnicoResponsavel
            ? [
                [
                  { content: 'TÉCNICO RESP.', styles: { fontStyle: 'bold' as const, fillColor: [241, 245, 249] as [number, number, number], textColor: [71, 85, 105] as [number, number, number] } },
                  { content: sanitizePdfText(order.tecnicoResponsavel), colSpan: 3, styles: { fontStyle: 'bold' as const } },
                ],
              ]
            : []),
        ],
      });

      y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 36) + 4;

      // Two Side-by-Side Boxes: Parecer Técnico & Status da OS
      const boxGap = 4;
      const halfW = (contentW - boxGap) / 2;
      const parecerLines = doc.splitTextToSize(sanitizePdfText(order.parecerTecnico || '-'), halfW - 8);
      const statusLines = doc.splitTextToSize(sanitizePdfText(order.statusOS || getOrderUnifiedStatus(order) || '-'), halfW - 8);
      const sitLine = sanitizePdfText(`Situação: ${(order.situacaoAtual || getOrderUnifiedStatus(order) || 'EM ABERTO').toUpperCase()}`);
      const chkLine = order.statusChecklist ? sanitizePdfText(`Checklist: ${order.statusChecklist}`) : '';
      const boxH = Math.max(
        21,
        9 + Math.max(parecerLines.length, statusLines.length) * 4.5 + 7
      );

      // Left Box: Parecer Técnico
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(251, 191, 36);
      doc.setLineWidth(0.3);
      doc.roundedRect(marginX, y, halfW, boxH, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(146, 64, 14);
      doc.text('PARECER TÉCNICO', marginX + 4, y + 5.2);
      doc.setFontSize(9.5);
      doc.setTextColor(120, 53, 15);
      doc.text(parecerLines, marginX + 4, y + 10.5);
      if (chkLine) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.text(chkLine, marginX + 4, y + boxH - 3.2);
      }

      // Right Box: Status & Situação
      const rx = marginX + halfW + boxGap;
      if (completed) {
        doc.setFillColor(236, 253, 245);
        doc.setDrawColor(52, 211, 153);
      } else {
        doc.setFillColor(240, 249, 255);
        doc.setDrawColor(56, 189, 248);
      }
      doc.roundedRect(rx, y, halfW, boxH, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(completed ? 6 : 7, completed ? 95 : 89, completed ? 70 : 133);
      doc.text('STATUS DA OS & SITUAÇÃO ATUAL', rx + 4, y + 5.2);
      doc.setFontSize(9.5);
      doc.setTextColor(completed ? 6 : 12, completed ? 78 : 74, completed ? 59 : 110);
      doc.text(statusLines, rx + 4, y + 10.5);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(51, 65, 85);
      doc.text(sitLine, rx + 4, y + boxH - 3.2);

      y += boxH + 4.5;

      // Helper for bordered info sections
      const drawSectionBox = (heading: string, bodyLines: string[], accentRgb: [number, number, number] = [30, 58, 138]) => {
        if (bodyLines.length === 0) return;
        const neededH = 8 + bodyLines.length * 4.3 + 3;
        if (y + neededH > bottomLimit) {
          doc.addPage();
          y = 14;
        }
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.roundedRect(marginX, y, contentW, neededH, 2, 2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(...accentRgb);
        doc.text(sanitizePdfText(heading.toUpperCase()), marginX + 4, y + 5.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 23, 42);
        doc.text(bodyLines, marginX + 4, y + 10.2);

        y += neededH + 3.5;
      };

      // Technical Refrigeration Checklist + Temp
      if (techChecklist.length > 0 || order.temperaturaFinal) {
        const lines: string[] = [];
        if (order.temperaturaFinal) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Temperatura Final: ${order.temperaturaFinal}`), contentW - 8));
        }
        if (techChecklist.length > 0) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Itens verificados: ${techChecklist.join('  |  ')}`), contentW - 8));
        }
        drawSectionBox('Checklist Técnico de Refrigeração', lines, [3, 105, 161]);
      }

      // Peças Aplicadas / Selecionadas
      {
        const lines: string[] = [];
        if (partsList.length > 0) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(partsList.join('  ·  ')), contentW - 8));
        } else {
          lines.push('Nenhuma peça selecionada (Higienização padrão ou aguardando levantamento).');
        }
        if (order.resumoPecas && order.resumoPecas.trim() !== partsList.join(', ').trim()) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Resumo: ${order.resumoPecas}`), contentW - 8));
        }
        drawSectionBox(`Peças Aplicadas / Selecionadas (${partsList.length})`, lines, [180, 83, 9]);
      }

      // Extras & Observações
      if (order.pecasObservacao || order.referenciaAmbev || order.observacoes) {
        const lines: string[] = [];
        if (order.pecasObservacao) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Detalhamento de Peças: ${order.pecasObservacao}`), contentW - 8));
        }
        if (order.referenciaAmbev) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Referência / Código Interno: ${order.referenciaAmbev}`), contentW - 8));
        }
        if (order.observacoes) {
          lines.push(...doc.splitTextToSize(sanitizePdfText(`Observações Gerais: ${order.observacoes}`), contentW - 8));
        }
        drawSectionBox('Detalhamento & Observações', lines, [51, 65, 85]);
      }

      // Anexos list (if enabled)
      if (includeAttachments) {
        const lines: string[] =
          anexos.length === 0
            ? ['Nenhum arquivo anexado nesta OS.']
            : anexos.flatMap((a) =>
                doc.splitTextToSize(sanitizePdfText(`[${a.slot}] ${a.fileName}`), contentW - 8)
              );
        drawSectionBox(`Arquivos Anexados (${anexos.length})`, lines, [67, 56, 202]);
      }

      // Timeline (if enabled)
      if (includeTimeline && timeline.length > 0) {
        const recent = timeline.slice(0, 8);
        const lines = recent.flatMap((entry) =>
          doc.splitTextToSize(
            sanitizePdfText(`${entry.at || ''} - ${entry.action}${entry.detail ? `: ${entry.detail}` : ''}`),
            contentW - 8
          )
        );
        drawSectionBox(`Linha do Tempo da OS (${timeline.length})`, lines, [30, 58, 138]);
      }

      // Signatures area at bottom of page (if enabled)
      if (includeSignatures) {
        if (y + 22 > bottomLimit) {
          doc.addPage();
          y = 20;
        }
        const sigY = Math.max(y + 12, pageH - 30);
        const lineW = (contentW - 14) / 2;
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(0.3);
        doc.line(marginX, sigY, marginX + lineW, sigY);
        doc.line(marginX + lineW + 14, sigY, pageW - marginX, sigY);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(71, 85, 105);
        doc.text(
          sanitizePdfText(`Técnico Responsável${order.tecnicoResponsavel ? `: ${order.tecnicoResponsavel}` : ''}`),
          marginX + lineW / 2,
          sigY + 4.2,
          { align: 'center' }
        );
        doc.text('Conferência Escritório / Supervisão', marginX + lineW + 14 + lineW / 2, sigY + 4.2, {
          align: 'center',
        });
      }
    });

    // Page footers across entire document
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.line(marginX, pageH - 11, pageW - marginX, pageH - 11);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        sanitizePdfText(`${systemTitle} · Resumos de OS em Lote (${orders.length} selecionadas)`),
        marginX,
        pageH - 6.5
      );
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 39, 68);
      doc.text(`Página ${p} de ${totalPages}`, pageW - marginX, pageH - 6.5, { align: 'right' });
    }

    doc.save(`Resumos_OS_Lote_${orders.length}os_${getTodayIsoSp()}.pdf`);
  };

  const handleDownloadDirectPdf = () => {
    setExportingPdf(true);
    try {
      if (layoutMode === 'summary') {
        generateBatchSummaryPdf();
        return;
      }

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
              {isSummaryMode
                ? `Resumos de OS em Lote — 1 por Página (${orders.length} OS)`
                : `Imprimir / PDF das Linhas Selecionadas (${orders.length} OS)`}
            </h3>
            <p className="text-xs text-amber-300">
              {isSummaryMode
                ? 'Cada Ordem de Serviço selecionada sai em sua própria página A4 retrato pronta para impressão ou PDF'
                : 'Baixe o PDF pronto com colunas ajustadas (sem quebra de dígitos) ou imprima direto'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-slate-800 rounded-lg p-1 flex items-center space-x-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLayoutMode('summary')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition whitespace-nowrap shrink-0 ${
                  layoutMode === 'summary' ? 'bg-amber-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
                title="Imprimir Resumo Completo de cada OS selecionada (1 OS por página A4)"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Resumo (1/pág)</span>
              </button>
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
              title={
                isSummaryMode
                  ? 'Gerar e baixar PDF A4 retrato com 1 Resumo Completo de OS por página'
                  : 'Gerar e baixar arquivo PDF direto com largura segura para RG, OS e datas'
              }
            >
              <Download className="w-4 h-4" />
              <span>{exportingPdf ? 'Gerando PDF...' : isSummaryMode ? 'Baixar PDF (1/pág)' : 'Baixar PDF'}</span>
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

        {/* Summary Mode Options Bar */}
        {isSummaryMode && (
          <div className="no-print bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-slate-700 dark:text-slate-200 font-medium">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeAttachments}
                  onChange={(e) => setIncludeAttachments(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Incluir lista de anexos</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeTimeline}
                  onChange={(e) => setIncludeTimeline(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Incluir linha do tempo</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeSignatures}
                  onChange={(e) => setIncludeSignatures(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Campo de assinatura (Técnico / Conferente)</span>
              </label>
            </div>
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {orders.length} página(s) A4 retrato · 1 OS por folha
            </span>
          </div>
        )}

        {iframePrintHint && (
          <div className="no-print mx-5 mt-3 flex items-center justify-between gap-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-xl px-3.5 py-2">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Se a janela de impressão não abriu dentro desta pré-visualização, clique em{' '}
                <strong>"{isSummaryMode ? 'Baixar PDF (1/pág)' : 'Baixar PDF'}"</strong> ou{' '}
                <strong>"Baixar p/ Imprimir"</strong> acima.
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
        <div ref={printableRef} className="p-5 sm:p-6 overflow-auto flex-1 bg-slate-100/70 text-slate-900 print-only-root">
          <style>{`
            .os-summary-page {
              page-break-after: always;
              break-after: page;
            }
            .os-summary-page:last-child {
              page-break-after: auto;
              break-after: auto;
            }
            @media print {
              .os-summary-page {
                box-shadow: none !important;
                border: none !important;
                margin: 0 !important;
                padding: 0 !important;
              }
            }
          `}</style>

          {layoutMode === 'summary' ? (
            <div className="space-y-6 max-w-4xl mx-auto">
              {orders.map((order, idx) => {
                const completed = isOrderCompleted(order);
                const openDays =
                  !features || features.slaTracking
                    ? getOrderOpenDays(order.dataAvaliacao, completed ? order.dataFinalizacao : undefined)
                    : null;
                const partsList = extractOrderParts(order);
                const anexos = order.anexos || [];
                const techChecklist = order.checklistTecnico || [];
                const timeline = order.historico || [];

                return (
                  <article
                    key={order.id}
                    className="os-summary-page bg-white rounded-xl border border-slate-200 shadow-sm p-5 sm:p-7 space-y-4 text-slate-700"
                  >
                    {/* Page Header */}
                    <div className="border-b-2 border-slate-800 pb-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {customLogo && (
                          <img src={customLogo} alt="Logo" className="h-10 w-auto object-contain shrink-0" />
                        )}
                        <div className="min-w-0">
                          <h1 className="text-base sm:text-lg font-black uppercase text-slate-900 truncate">
                            Resumo da Ordem de Serviço
                          </h1>
                          <p className="text-xs text-slate-600 truncate">
                            {systemTitle} · Emitido em {new Date().toLocaleString('pt-BR')}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold text-indigo-700 tabular-nums">
                          OS {idx + 1} de {orders.length}
                        </div>
                        {openDays !== null && (
                          <div
                            className={`text-[11px] font-bold tabular-nums ${
                              completed
                                ? 'text-emerald-700'
                                : openDays >= slaCrit
                                ? 'text-rose-700'
                                : openDays >= slaWarn
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {completed ? `Concluída em ${openDays}d` : `${openDays}d em aberto`}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Top Info Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">OS Orçamento</span>
                        <span className="text-sm font-mono font-black text-amber-700 tabular-nums">
                          {order.osOrcamento || '-'}
                        </span>
                        {(order.osOrcamento || order.encerradoColdOrcamento) && (
                          <span className="block text-[10px] font-semibold text-slate-500">
                            {order.encerradoColdOrcamento ? 'Encerrada Cold' : 'Em aberto'}
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">OS Reprocesso</span>
                        <span className="text-sm font-mono font-black text-indigo-700 tabular-nums">
                          {order.osReprocesso || 'N/A'}
                        </span>
                        {(order.osReprocesso || order.encerradoColdReprocesso) && (
                          <span className="block text-[10px] font-semibold text-slate-500">
                            {order.encerradoColdReprocesso ? 'Encerrada Cold' : 'Em aberto'}
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">RG / Equipamento</span>
                        <span className="text-sm font-mono font-bold text-slate-900 tabular-nums break-all">
                          {order.rg || '-'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">CDD</span>
                        <span className="text-sm font-bold text-indigo-700">{order.cdd || '-'}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">Data Avaliação</span>
                        <span className="text-sm font-bold text-slate-800 inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {order.dataAvaliacao || '-'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">Data Finalização</span>
                        <span className="text-sm font-bold text-emerald-700 tabular-nums">
                          {order.dataFinalizacao || (completed ? 'Concluído' : '-')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">Logo</span>
                        <span className="text-sm font-bold text-slate-800">{order.marca || '-'}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase">Modelo</span>
                        <span className="text-sm font-semibold text-slate-700">{order.modelo || '-'}</span>
                      </div>
                      {order.tecnicoResponsavel && (
                        <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-200 flex items-center gap-2 text-xs">
                          <UserCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                          <span className="font-bold text-slate-500 uppercase">Técnico Responsável:</span>
                          <span className="font-black text-slate-900">{order.tecnicoResponsavel}</span>
                        </div>
                      )}
                    </div>

                    {/* Parecer Técnico & Status */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="bg-amber-50/70 border border-amber-200 p-3.5 rounded-xl">
                        <div className="flex items-center gap-1.5 text-amber-800 font-bold text-xs uppercase mb-1">
                          <Wrench className="w-3.5 h-3.5 text-amber-600" />
                          <span>Parecer Técnico</span>
                        </div>
                        <div className="text-sm font-black text-amber-950">{order.parecerTecnico || '-'}</div>
                        {order.statusChecklist && (
                          <div className="text-xs font-semibold text-amber-800 mt-1.5">
                            Checklist: <span className="font-bold">{order.statusChecklist}</span>
                          </div>
                        )}
                      </div>

                      <div
                        className={`border p-3.5 rounded-xl ${
                          completed ? 'bg-emerald-50/70 border-emerald-200' : 'bg-sky-50/70 border-sky-200'
                        }`}
                      >
                        <div
                          className={`flex items-center gap-1.5 font-bold text-xs uppercase mb-1 ${
                            completed ? 'text-emerald-800' : 'text-sky-800'
                          }`}
                        >
                          <CheckCircle2 className={`w-3.5 h-3.5 ${completed ? 'text-emerald-600' : 'text-sky-600'}`} />
                          <span>Status da OS &amp; Situação Atual</span>
                        </div>
                        <div className={`text-sm font-black ${completed ? 'text-emerald-950' : 'text-sky-950'}`}>
                          {order.statusOS || getOrderUnifiedStatus(order) || '-'}
                        </div>
                        <div className="text-xs font-bold mt-1.5 text-slate-700">
                          Situação: <span className="uppercase">{order.situacaoAtual || getOrderUnifiedStatus(order) || 'EM ABERTO'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Technical Refrigeration Checklist */}
                    {(techChecklist.length > 0 || order.temperaturaFinal) && (
                      <div className="border border-sky-200 rounded-xl p-3.5 bg-sky-50/40 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-sky-900 font-bold text-xs uppercase">
                            <Thermometer className="w-3.5 h-3.5 text-sky-600" />
                            <span>Checklist Técnico de Refrigeração</span>
                          </div>
                          {order.temperaturaFinal && (
                            <span className="text-xs font-black text-sky-900 tabular-nums">
                              Temperatura Final: {order.temperaturaFinal}
                            </span>
                          )}
                        </div>
                        {techChecklist.length > 0 && (
                          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-sky-950">
                            {techChecklist.map((item, cIdx) => (
                              <span key={cIdx} className="inline-flex items-center gap-1 font-medium">
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>{item}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Peças Aplicadas */}
                    <div className="border border-slate-200 rounded-xl p-3.5 bg-white">
                      <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase mb-2">
                        <Package className="w-3.5 h-3.5 text-amber-600" />
                        <span>Peças Aplicadas / Selecionadas ({partsList.length})</span>
                      </div>
                      {partsList.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">
                          Nenhuma peça selecionada (Higienização padrão ou aguardando levantamento).
                        </p>
                      ) : (
                        <p className="text-xs font-semibold text-slate-800 leading-relaxed">
                          {partsList.join(' · ')}
                        </p>
                      )}
                      {order.resumoPecas && (
                        <div className="mt-2.5 pt-2 border-t border-slate-100">
                          <span className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">
                            Resumo das Peças
                          </span>
                          <p className="text-xs font-mono text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                            {order.resumoPecas}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Extras & Observações */}
                    {(order.pecasObservacao || order.referenciaAmbev || order.observacoes) && (
                      <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2 text-xs">
                        {order.pecasObservacao && (
                          <div>
                            <span className="font-bold text-slate-500 uppercase">Peças (Detalhamento): </span>
                            <span className="text-slate-800 font-medium">{order.pecasObservacao}</span>
                          </div>
                        )}
                        {order.referenciaAmbev && (
                          <div>
                            <span className="font-bold text-slate-500 uppercase">Referência / Código Interno: </span>
                            <span className="text-slate-800 font-medium">{order.referenciaAmbev}</span>
                          </div>
                        )}
                        {order.observacoes && (
                          <div>
                            <span className="font-bold text-slate-500 uppercase">Observações Gerais: </span>
                            <span className="text-slate-800 font-medium">{order.observacoes}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Attachments List */}
                    {includeAttachments && (
                      <div className="border border-slate-200 rounded-xl p-3.5 bg-white">
                        <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase mb-2">
                          <Paperclip className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Arquivos Anexados ({anexos.length})</span>
                        </div>
                        {anexos.length === 0 ? (
                          <p className="text-xs text-slate-500 italic">Nenhum arquivo anexado nesta OS.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                            {anexos.map((att) => (
                              <div
                                key={att.slot}
                                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 truncate"
                              >
                                <span className="font-bold text-slate-500 uppercase">{att.slot}: </span>
                                <span className="font-semibold text-indigo-800">{att.fileName}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Timeline */}
                    {includeTimeline && timeline.length > 0 && (
                      <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1.5">
                        <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase">
                          <Clock className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Linha do Tempo da OS ({timeline.length})</span>
                        </div>
                        <div className="space-y-1">
                          {timeline.slice(0, 8).map((entry, tIdx) => (
                            <div
                              key={tIdx}
                              className="flex items-start justify-between gap-2 text-xs bg-slate-50 px-2.5 py-1.5 rounded border border-slate-100"
                            >
                              <div>
                                <span className="font-bold text-slate-800">{entry.action}</span>
                                {entry.detail && <span className="text-slate-600"> — {entry.detail}</span>}
                              </div>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                                {entry.at}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Signature lines */}
                    {includeSignatures && (
                      <div className="pt-8 grid grid-cols-2 gap-10 text-center text-xs text-slate-600">
                        <div>
                          <div className="border-t border-slate-400 pt-1.5 font-medium">
                            Técnico Responsável{order.tecnicoResponsavel ? `: ${order.tecnicoResponsavel}` : ''}
                          </div>
                        </div>
                        <div>
                          <div className="border-t border-slate-400 pt-1.5 font-medium">
                            Conferência Escritório / Supervisão
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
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
                      {orders.map((o) => (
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
                              <div
                                className={`text-[9px] font-sans font-bold whitespace-nowrap ${
                                  o.encerradoColdOrcamento ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {o.encerradoColdOrcamento ? '[X] Encerrada' : '[ ] Em aberto'}
                              </div>
                            )}
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5 font-mono whitespace-nowrap tabular-nums">
                            <div className="font-bold whitespace-nowrap">{o.osReprocesso || '-'}</div>
                            {(o.osReprocesso || o.encerradoColdReprocesso) && (
                              <div
                                className={`text-[9px] font-sans font-bold whitespace-nowrap ${
                                  o.encerradoColdReprocesso ? 'text-emerald-700' : 'text-indigo-700'
                                }`}
                              >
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
                  {orders.map((o) => (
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
                        <span className="font-bold px-2 py-0.5 bg-slate-100 rounded shrink-0 whitespace-nowrap">
                          {o.cdd}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="whitespace-nowrap tabular-nums">
                          <strong>RG:</strong> {o.rg || '-'}
                        </div>
                        <div className="whitespace-nowrap tabular-nums">
                          <strong>Data:</strong> {o.dataAvaliacao || '-'}{' '}
                          {o.dataFinalizacao ? `/ Fim: ${o.dataFinalizacao}` : ''}
                        </div>
                        <div>
                          <strong>Logo:</strong> {o.marca || '-'}
                        </div>
                        <div>
                          <strong>Modelo:</strong> {o.modelo || '-'}
                        </div>
                        <div>
                          <strong>Parecer:</strong> {o.parecerTecnico || '-'}
                        </div>
                        <div>
                          <strong>Checklist:</strong> {o.statusChecklist || '-'}
                        </div>
                        <div className="col-span-2">
                          <strong>Situação / Status:</strong> {getOrderUnifiedStatus(o)}
                        </div>
                      </div>
                      {(o.resumoPecas || o.observacoes) && (
                        <div className="pt-1.5 border-t border-slate-100">
                          {o.resumoPecas && (
                            <div>
                              <strong>Peças:</strong> {o.resumoPecas}
                            </div>
                          )}
                          {o.observacoes && (
                            <div>
                              <strong>Obs:</strong> {o.observacoes}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
