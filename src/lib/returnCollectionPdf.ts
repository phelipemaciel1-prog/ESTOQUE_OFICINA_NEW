import { getTodayIsoSp } from './brTime';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import XLSX from 'xlsx-js-style';
import type {
  CompanySettings,
  Equipment,
  ReturnCollectionItem,
  ReturnCollectionManifest,
} from '../types';
import { formatIsoDateBr, getEquipmentNfRetornoStage, getNfRetornoStageLabel } from './nfRetorno';
import {
  buildReturnExportSheetData,
  type ReturnExcelExportMode,
} from './returnExportRows';

function detectImgFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const head = dataUrl.slice(0, 40).toLowerCase();
  if (head.includes('image/jpeg') || head.includes('image/jpg')) return 'JPEG';
  if (head.includes('image/webp')) return 'WEBP';
  return 'PNG';
}

function nowStampBr(): string {
  return new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fileDateSlug(iso?: string): string {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return getTodayIsoSp();
}

function formatPlatesDisplay(truckPlate?: string, trailerPlate?: string): string {
  return [truckPlate, trailerPlate]
    .map((p) => String(p || '').trim())
    .filter(Boolean)
    .join(' / ');
}

function drawCompanyLetterhead(
  doc: jsPDF,
  company: CompanySettings,
  title: string,
  subtitle: string,
  badgeTop: string,
  badgeBottom: string
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 12;

  // Top navy accent strip
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 4, 'F');

  let leftX = marginX;
  let headerY = 9;

  if (company.logoDataUrl) {
    try {
      doc.addImage(company.logoDataUrl, detectImgFormat(company.logoDataUrl), marginX, headerY, 24, 15, undefined, 'FAST');
      leftX = marginX + 27;
    } catch {
      // Ignore logo decode failure
    }
  }

  // Right callout box (Manifest code / Total)
  const boxW = 46;
  const boxX = pageW - marginX - boxW;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(boxX, headerY, boxW, 17, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(badgeTop, boxX + boxW / 2, headerY + 5.2, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(badgeBottom, boxX + boxW / 2, headerY + 12.2, { align: 'center' });

  // Company name & document title
  const maxTitleW = boxX - leftX - 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(doc.splitTextToSize(title, maxTitleW)[0] || title, leftX, headerY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const compLine = [company.name, company.cnpj ? `CNPJ: ${company.cnpj}` : '', company.phone]
    .filter(Boolean)
    .join('  ·  ');
  if (compLine) {
    doc.text(doc.splitTextToSize(compLine, maxTitleW)[0] || compLine, leftX, headerY + 9.5);
  }
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(doc.splitTextToSize(subtitle, maxTitleW)[0] || subtitle, leftX, headerY + 14.2);

  // Hairline divider
  const endY = headerY + 20;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, endY, pageW - marginX, endY);
  return endY + 4;
}

function drawFooters(doc: jsPDF, leftLabel: string) {
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const stamp = nowStampBr();

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(12, pageH - 11, pageW - 12, pageH - 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`${leftLabel}  ·  Emitido em ${stamp}`, 12, pageH - 6.5);
    doc.text(`Página ${i} de ${totalPages}`, pageW - 12, pageH - 6.5, { align: 'right' });
  }
}

export interface DriverManifestPdfOptions {
  includeAccessKeysSection?: boolean;
  includeCheckColumn?: boolean;
}

/**
 * Generates a print-ready A4 Termo de Recolhimento / Romaneio de Coleta PDF
 * for the Metalfrio / carrier driver to verify and sign.
 */
export function exportDriverSignatureManifestPdf(
  manifest: ReturnCollectionManifest,
  company: CompanySettings,
  options: DriverManifestPdfOptions = {}
): void {
  const includeAccessKeysSection = options.includeAccessKeysSection !== false;
  const includeCheckColumn = options.includeCheckColumn !== false;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const usableW = pageW - marginX * 2;
  const dateBr = formatIsoDateBr(manifest.collection_date) || manifest.collection_date;
  const plates = formatPlatesDisplay(manifest.truck_plate, manifest.trailer_plate);

  let y = drawCompanyLetterhead(
    doc,
    company,
    'ROMANEIO DE COLETA — NF DE RETORNO',
    `Termo de Conferência, Recolhimento e Transporte · Data: ${dateBr}${manifest.departure_time ? ` às ${manifest.departure_time}` : ''}`,
    manifest.manifest_code || 'ROMANEIO',
    `${manifest.items.length} ${manifest.items.length === 1 ? 'UNIDADE' : 'UNIDADES'}`
  );

  // Driver & Vehicle Identification Card (clean structured grid)
  const infoRowH = 9.5;
  const hasNotes = Boolean(manifest.notes && manifest.notes.trim());
  const boxH = hasNotes ? infoRowH * 3 + 5 : infoRowH * 2 + 4;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, usableW, boxH, 1.5, 1.5, 'FD');

  const drawField = (x: number, fy: number, w: number, label: string, value: string, bold = false) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), x, fy);

    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    const val = (value || '—').trim();
    const lines = doc.splitTextToSize(val, w - 2);
    doc.text(lines[0] || '—', x, fy + 4.3);
  };

  const pad = 3.5;
  const col1 = marginX + pad;
  const col2 = marginX + usableW * 0.42;
  const col3 = marginX + usableW * 0.68;
  const col4 = marginX + usableW * 0.84;

  // Row 1: Driver
  drawField(col1, y + 4.5, usableW * 0.40, 'Motorista Responsável', manifest.driver_name, true);
  drawField(col2, y + 4.5, usableW * 0.25, 'CPF do Motorista', manifest.driver_cpf || 'Não informado', true);
  drawField(col3, y + 4.5, usableW * 0.16, 'RG / CNH', manifest.driver_rg_doc || '—');
  drawField(col4, y + 4.5, usableW * 0.15, 'Telefone', manifest.driver_phone || '—');

  // Hairline row divider
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(marginX + 2, y + infoRowH + 1.5, pageW - marginX - 2, y + infoRowH + 1.5);

  // Row 2: Vehicle & Operation
  const r2Y = y + infoRowH + 5;
  drawField(col1, r2Y, usableW * 0.40, 'Placa(s) do Caminhão / Carreta', plates || 'Não informada', true);
  drawField(col2, r2Y, usableW * 0.25, 'Transportadora / Destino', manifest.carrier_name || 'Metalfrio / Retorno');
  drawField(col3, r2Y, usableW * 0.16, 'Data / Hora', `${dateBr}${manifest.departure_time ? ` ${manifest.departure_time}` : ''}`, true);
  drawField(col4, r2Y, usableW * 0.15, 'Conferente', manifest.checker_name || manifest.created_by || '—');

  if (hasNotes) {
    doc.line(marginX + 2, y + infoRowH * 2 + 2.5, pageW - marginX - 2, y + infoRowH * 2 + 2.5);
    const r3Y = y + infoRowH * 2 + 6;
    drawField(col1, r3Y, usableW - 6, 'Observações da Coleta', manifest.notes);
  }

  y += boxH + 4.5;

  // Section heading
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('RELAÇÃO DE EQUIPAMENTOS RECOLHIDOS', marginX, y);
  y += 2;

  // Equipment Table (guaranteed no digit wrapping on RG, Etiqueta, NF)
  const headRow = includeCheckColumn
    ? ['#', 'RG', 'Etiqueta', 'Modelo', 'Logomarca', 'CDD', 'NF Retorno', 'Conf.']
    : ['#', 'RG', 'Etiqueta', 'Modelo', 'Logomarca', 'CDD', 'NF Retorno'];

  const bodyRows = manifest.items.map((item, idx) => {
    const base = [
      String(idx + 1),
      item.equipment_rg || '—',
      item.etiqueta || '—',
      item.modelo || '—',
      item.logomarca || '—',
      item.cdd || '—',
      item.nf_retorno_num ? `#${item.nf_retorno_num}` : 'Sem NF',
    ];
    if (includeCheckColumn) base.push('[  ]');
    return base;
  });

  const colStyles: Record<number, Record<string, unknown>> = includeCheckColumn
    ? {
        0: { cellWidth: 8, halign: 'center', fontStyle: 'bold', textColor: [71, 85, 105] },
        1: { cellWidth: 27, halign: 'left', fontStyle: 'bold', textColor: [15, 23, 42] },
        2: { cellWidth: 22, halign: 'left' },
        3: { cellWidth: 42, halign: 'left' },
        4: { cellWidth: 29, halign: 'left' },
        5: { cellWidth: 22, halign: 'left' },
        6: { cellWidth: 24, halign: 'center', fontStyle: 'bold', textColor: [15, 23, 42] },
        7: { cellWidth: 12, halign: 'center', fontStyle: 'bold', textColor: [100, 116, 139] },
      }
    : {
        0: { cellWidth: 9, halign: 'center', fontStyle: 'bold', textColor: [71, 85, 105] },
        1: { cellWidth: 29, halign: 'left', fontStyle: 'bold', textColor: [15, 23, 42] },
        2: { cellWidth: 24, halign: 'left' },
        3: { cellWidth: 46, halign: 'left' },
        4: { cellWidth: 31, halign: 'left' },
        5: { cellWidth: 22, halign: 'left' },
        6: { cellWidth: 25, halign: 'center', fontStyle: 'bold', textColor: [15, 23, 42] },
      };

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [headRow],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.6,
      cellPadding: { top: 2.1, right: 1.8, bottom: 2.1, left: 1.8 },
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: colStyles as never,
    didParseCell: (hookData) => {
      // Keep RG, Etiqueta, NF Retorno, and # on a single crisp line
      if (hookData.section === 'body' && [0, 1, 2, 6, 7].includes(hookData.column.index)) {
        hookData.cell.styles.overflow = 'ellipsize';
      }
      if (hookData.section === 'head' && [0, 6, 7].includes(hookData.column.index)) {
        hookData.cell.styles.halign = 'center';
      }
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20) + 4;

  // Compact Model / Brand Summary Strip
  const modelCounts = new Map<string, number>();
  const logoCounts = new Map<string, number>();
  const nfMap = new Map<string, { nf: string; key: string; count: number }>();
  for (const it of manifest.items) {
    const m = it.modelo?.trim() || 'Modelo não informado';
    modelCounts.set(m, (modelCounts.get(m) || 0) + 1);
    const l = it.logomarca?.trim() || 'Sem marca';
    logoCounts.set(l, (logoCounts.get(l) || 0) + 1);
    if (it.nf_retorno_num || it.nf_retorno_access_key) {
      const k = `${it.nf_retorno_num || 'S/N'}::${it.nf_retorno_access_key || ''}`;
      const prev = nfMap.get(k);
      if (prev) prev.count += 1;
      else nfMap.set(k, { nf: it.nf_retorno_num || '—', key: it.nf_retorno_access_key || '—', count: 1 });
    }
  }

  const modelSummaryText = Array.from(modelCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([m, c]) => `${m}: ${c}`)
    .join('  ·  ');
  const logoSummaryText = Array.from(logoCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([l, c]) => `${l}: ${c}`)
    .join('  ·  ');

  const modelLines = doc.splitTextToSize(`Por Modelo: ${modelSummaryText}`, usableW - 6);
  const logoLines = doc.splitTextToSize(`Por Logomarca: ${logoSummaryText}`, usableW - 6);
  const summaryH = (modelLines.length + logoLines.length) * 3.8 + 5;

  if (y + summaryH > pageH - 18) {
    doc.addPage();
    y = 14;
  }

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, usableW, summaryH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(30, 41, 59);
  let sy = y + 4.2;
  for (const line of modelLines) {
    doc.text(line, marginX + 3, sy);
    sy += 3.8;
  }
  doc.setTextColor(71, 85, 105);
  for (const line of logoLines) {
    doc.text(line, marginX + 3, sy);
    sy += 3.8;
  }
  y += summaryH + 4;

  // Unique Return NFs & Access Keys summary table (when present)
  if (includeAccessKeysSection && nfMap.size > 0) {
    if (y + 24 > pageH - 18) {
      doc.addPage();
      y = 14;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`NOTAS FISCAIS DE RETORNO NA CARGA (${nfMap.size})`, marginX, y);
    y += 1.8;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['NF de Retorno', 'Chave de Acesso (44 dígitos)', 'Qtd. Equipamentos']],
      body: Array.from(nfMap.values()).map((n) => [
        n.nf !== '—' ? `#${n.nf}` : '—',
        n.key || '—',
        `${n.count} un.`,
      ]),
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.2,
        cellPadding: { top: 1.6, right: 2, bottom: 1.6, left: 2 },
        textColor: [30, 41, 59],
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [51, 65, 85],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.1,
      },
      columnStyles: {
        0: { cellWidth: 28, fontStyle: 'bold', halign: 'center' },
        1: { cellWidth: usableW - 56, font: 'courier', fontSize: 7 },
        2: { cellWidth: 28, halign: 'center', fontStyle: 'bold' },
      },
    });

    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 12) + 5;
  }

  // Declaration + Signatures Block (never split across pages!)
  const sigBlockHeight = 52;
  if (y + sigBlockHeight > pageH - 15) {
    doc.addPage();
    y = 16;
  }

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, usableW, sigBlockHeight, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TERMO DE RECEBIMENTO E RESPONSABILIDADE DE TRANSPORTE', marginX + 4, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(51, 65, 85);
  const declText =
    `Declaro para os devidos fins que recebi e conferi fisicamente os ${manifest.items.length} equipamento(s) relacionado(s) neste romaneio (${manifest.manifest_code}), acompanhado(s) de sua(s) respectiva(s) Nota(s) Fiscal(is) de Retorno, assumindo a guarda e responsabilidade pelo transporte até o destinatário.`;
  const declLines = doc.splitTextToSize(declText, usableW - 8);
  doc.text(declLines, marginX + 4, y + 10.2);

  // Two side-by-side signature lines
  const sigLineY = y + 33;
  const halfW = (usableW - 18) / 2;
  const leftSigX = marginX + 5;
  const rightSigX = marginX + 5 + halfW + 8;

  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.line(leftSigX, sigLineY, leftSigX + halfW, sigLineY);
  doc.line(rightSigX, sigLineY, rightSigX + halfW, sigLineY);

  // Driver signature details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text('ASSINATURA DO MOTORISTA', leftSigX + halfW / 2, sigLineY + 4, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Nome: ${manifest.driver_name}`,
    leftSigX + halfW / 2,
    sigLineY + 8,
    { align: 'center', maxWidth: halfW }
  );
  doc.text(
    `CPF: ${manifest.driver_cpf || '____.____.____-____'}   ·   Placa(s): ${plates || '________'}`,
    leftSigX + halfW / 2,
    sigLineY + 12,
    { align: 'center', maxWidth: halfW }
  );
  doc.text(`Data: ${dateBr}   ·   Hora: ${manifest.departure_time || '____:____'}`, leftSigX + halfW / 2, sigLineY + 15.8, {
    align: 'center',
  });

  // Checker signature details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text('CONFERENTE / EXPEDIÇÃO', rightSigX + halfW / 2, sigLineY + 4, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Responsável: ${manifest.checker_name || manifest.created_by || '________________________'}`,
    rightSigX + halfW / 2,
    sigLineY + 8,
    { align: 'center', maxWidth: halfW }
  );
  doc.text(
    company.name || 'Expedição / Estoque',
    rightSigX + halfW / 2,
    sigLineY + 12,
    { align: 'center', maxWidth: halfW }
  );
  doc.text(`Data: ${dateBr}`, rightSigX + halfW / 2, sigLineY + 15.8, { align: 'center' });

  drawFooters(doc, `Romaneio ${manifest.manifest_code} · Motorista: ${manifest.driver_name}`);

  const safeCode = (manifest.manifest_code || 'romaneio').replace(/[^A-Za-z0-9_-]/g, '_');
  const safeDriver = (manifest.driver_name || 'motorista')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .slice(0, 26);
  doc.save(`Romaneio_Assinatura_${safeCode}_${safeDriver}.pdf`);
}

export interface DailyReportPayload {
  title: string;
  periodLabel: string;
  manifests: ReturnCollectionManifest[];
  unassignedCollected?: Equipment[];
  company: CompanySettings;
  fileSlug?: string;
}

/**
 * Generates an executive PDF report of all equipments collected in a given day or date range,
 * grouped by collection manifest (Date, Driver, CPF, Plates, Carrier, Items) + Model/Brand breakdown.
 */
export function exportDailyCollectionsReportPdf(payload: DailyReportPayload): void {
  const { title, periodLabel, manifests, unassignedCollected = [], company, fileSlug } = payload;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const usableW = pageW - marginX * 2;

  const totalFromManifests = manifests.reduce((acc, m) => acc + m.items.length, 0);
  const totalCollected = totalFromManifests + unassignedCollected.length;
  const uniqueDrivers = new Set(
    [
      ...manifests.map((m) => m.driver_name.trim().toLowerCase()),
      ...unassignedCollected.map((e) => String(e.nf_retorno_collected_by || '').trim().toLowerCase()),
    ].filter(Boolean)
  ).size;
  const uniqueNfs = new Set(
    [
      ...manifests.flatMap((m) => m.items.map((i) => i.nf_retorno_num.trim())),
      ...unassignedCollected.map((e) => String(e.nf_retorno_num || '').trim()),
    ].filter(Boolean)
  ).size;

  let y = drawCompanyLetterhead(
    doc,
    company,
    title,
    `Período: ${periodLabel} · Relatório Gerencial de Recolhimentos e NFs de Retorno`,
    'TOTAL RECOLHIDO',
    `${totalCollected} ${totalCollected === 1 ? 'UNIDADE' : 'UNIDADES'}`
  );

  // KPI strip
  const kpis = [
    { label: 'Equipamentos Recolhidos', value: String(totalCollected) },
    { label: 'Romaneios Registrados', value: String(manifests.length) },
    { label: 'Motoristas Distintos', value: String(uniqueDrivers) },
    { label: 'NFs de Retorno Distintas', value: String(uniqueNfs) },
  ];
  const gap = 3;
  const cardW = (usableW - gap * (kpis.length - 1)) / kpis.length;
  kpis.forEach((k, idx) => {
    const cx = marginX + idx * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, y, cardW, 13, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label.toUpperCase(), cx + 3, y + 4.6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(k.value, cx + 3, y + 10.6);
  });
  y += 17;

  // Flat executive table across all collections
  const allRows: string[][] = [];
  for (const m of manifests) {
    const dt = formatIsoDateBr(m.collection_date) || m.collection_date;
    const plates = formatPlatesDisplay(m.truck_plate, m.trailer_plate) || '—';
    for (const it of m.items) {
      allRows.push([
        dt,
        m.manifest_code,
        m.driver_name,
        m.driver_cpf || '—',
        plates,
        it.equipment_rg,
        it.modelo || '—',
        it.logomarca || '—',
        it.cdd || '—',
        it.nf_retorno_num ? `#${it.nf_retorno_num}` : 'Sem NF',
      ]);
    }
  }
  for (const eq of unassignedCollected) {
    const dt = formatIsoDateBr(eq.nf_retorno_collected_date) || '—';
    allRows.push([
      dt,
      'Avulso',
      eq.nf_retorno_collected_by || 'Não informado',
      eq.nf_retorno_driver_cpf || '—',
      eq.nf_retorno_truck_plate || '—',
      eq.rg,
      eq.modelo || '—',
      eq.logomarca || '—',
      eq.cdd || '—',
      eq.nf_retorno_num ? `#${eq.nf_retorno_num}` : 'Sem NF',
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [['Data', 'Romaneio', 'Motorista', 'CPF', 'Placa(s)', 'RG', 'Modelo', 'Logomarca', 'CDD', 'NF Retorno']],
    body: allRows.length > 0 ? allRows : [['—', '—', 'Nenhum recolhimento encontrado no período selecionado.', '', '', '', '', '', '', '']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.4,
      cellPadding: { top: 2, right: 1.8, bottom: 2, left: 1.8 },
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center' },
      1: { cellWidth: 28, fontStyle: 'bold' },
      2: { cellWidth: 36 },
      3: { cellWidth: 26, halign: 'center' },
      4: { cellWidth: 25, halign: 'center', fontStyle: 'bold' },
      5: { cellWidth: 26, fontStyle: 'bold' },
      6: { cellWidth: 38 },
      7: { cellWidth: 28 },
      8: { cellWidth: 24 },
      9: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && [0, 1, 3, 4, 5, 9].includes(hookData.column.index)) {
        hookData.cell.styles.overflow = 'ellipsize';
      }
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20) + 6;

  // Summary by Manifest / Driver
  if (manifests.length > 0) {
    if (y + 25 > pageH - 18) {
      doc.addPage();
      y = 14;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('RESUMO POR ROMANEIO / MOTORISTA', marginX, y);
    y += 2;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Data', 'Romaneio', 'Motorista', 'CPF', 'Placa(s)', 'Transportadora', 'Conferente', 'Qtd.', 'NFs']],
      body: manifests.map((m) => {
        const nfs = Array.from(new Set(m.items.map((i) => i.nf_retorno_num).filter(Boolean))).join(', ');
        return [
          formatIsoDateBr(m.collection_date) || m.collection_date,
          m.manifest_code,
          m.driver_name,
          m.driver_cpf || '—',
          formatPlatesDisplay(m.truck_plate, m.trailer_plate) || '—',
          m.carrier_name || '—',
          m.checker_name || m.created_by || '—',
          String(m.items.length),
          nfs || '—',
        ];
      }),
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.4,
        cellPadding: { top: 1.8, right: 2, bottom: 1.8, left: 2 },
        textColor: [30, 41, 59],
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [51, 65, 85],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { cellWidth: 21, halign: 'center' },
        1: { cellWidth: 30, fontStyle: 'bold' },
        7: { cellWidth: 14, halign: 'center', fontStyle: 'bold' },
      },
    });
  }

  drawFooters(doc, `Relatório Gerencial de Recolhimentos · ${periodLabel}`);
  doc.save(`Relatorio_Recolhimentos_NF_Retorno_${fileSlug || fileDateSlug()}.pdf`);
}

/**
 * Generates a styled 3-sheet Excel managerial report:
 * 1) Resumo Gerencial (KPIs + CDD + Modelo + Por Dia)
 * 2) Romaneios e Motoristas
 * 3) Base Completa de Retornos
 */
export function exportReturnManagerExcel(params: {
  periodLabel: string;
  equipments: Equipment[];
  manifests: ReturnCollectionManifest[];
  company: CompanySettings;
  fileSlug?: string;
}): void {
  const { periodLabel, equipments, manifests, company, fileSlug } = params;
  const wb = XLSX.utils.book_new();

  const headerStyle = {
    font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
    fill: { fgColor: { rgb: '0F172A' } },
    alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
    border: {
      top: { style: 'thin', color: { rgb: 'CBD5E1' } },
      bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
      left: { style: 'thin', color: { rgb: 'CBD5E1' } },
      right: { style: 'thin', color: { rgb: 'CBD5E1' } },
    },
  };
  const cellBorder = {
    top: { style: 'thin', color: { rgb: 'E2E8F0' } },
    bottom: { style: 'thin', color: { rgb: 'E2E8F0' } },
    left: { style: 'thin', color: { rgb: 'E2E8F0' } },
    right: { style: 'thin', color: { rgb: 'E2E8F0' } },
  };

  // Sheet 1: Resumo Gerencial
  let pendentes = 0;
  let semNfArmazenagem = 0;
  let enviadas = 0;
  let recolhidos = 0;
  const cddMap = new Map<
    string,
    { pend: number; semArm: number; env: number; col: number }
  >();
  const modelMap = new Map<string, number>();

  for (const eq of equipments) {
    const st = getEquipmentNfRetornoStage(eq);
    if (st === 'PENDENTE') pendentes += 1;
    else if (st === 'SEM_NF_ARMAZENAGEM') semNfArmazenagem += 1;
    else if (st === 'ENVIADA_MTF') enviadas += 1;
    else recolhidos += 1;

    const cdd = (eq.cdd || 'Sem CDD').trim();
    const cur = cddMap.get(cdd) || { pend: 0, semArm: 0, env: 0, col: 0 };
    if (st === 'PENDENTE') cur.pend += 1;
    else if (st === 'SEM_NF_ARMAZENAGEM') cur.semArm += 1;
    else if (st === 'ENVIADA_MTF') cur.env += 1;
    else cur.col += 1;
    cddMap.set(cdd, cur);

    const mod = (eq.modelo || 'Não informado').trim();
    modelMap.set(mod, (modelMap.get(mod) || 0) + 1);
  }

  const summaryRows: Array<Array<string | number>> = [
    [`${company.name || 'Gestão de Retornos'} — Painel Gerencial de NF de Retorno`],
    [`Período: ${periodLabel} · Gerado em: ${nowStampBr()}`],
    [],
    ['INDICADORES GERAIS', 'QUANTIDADE', 'PARTICIPAÇÃO'],
    ['Total Base de Retornos', equipments.length, '100%'],
    ['Aguardando NF de Retorno', pendentes, equipments.length ? `${Math.round((pendentes / equipments.length) * 100)}%` : '0%'],
    ['Sem NF de Armazenagem', semNfArmazenagem, equipments.length ? `${Math.round((semNfArmazenagem / equipments.length) * 100)}%` : '0%'],
    ['NF Enviada · Aguardando Coleta', enviadas, equipments.length ? `${Math.round((enviadas / equipments.length) * 100)}%` : '0%'],
    ['Recolhidos pela Metalfrio', recolhidos, equipments.length ? `${Math.round((recolhidos / equipments.length) * 100)}%` : '0%'],
    ['Romaneios de Coleta no Período', manifests.length, `${manifests.reduce((s, m) => s + m.items.length, 0)} un.`],
    [],
    ['RESUMO POR CDD', 'AGUARDANDO NF', 'SEM NF ARMAZ.', 'ENVIADA MTF', 'RECOLHIDO', 'TOTAL'],
    ...Array.from(cddMap.entries())
      .sort(
        (a, b) =>
          b[1].pend + b[1].semArm + b[1].env + b[1].col -
          (a[1].pend + a[1].semArm + a[1].env + a[1].col)
      )
      .map(([cdd, v]) => [
        cdd,
        v.pend,
        v.semArm,
        v.env,
        v.col,
        v.pend + v.semArm + v.env + v.col,
      ]),
    [],
    ['TOP MODELOS NA BASE DE RETORNOS', 'QUANTIDADE'],
    ...Array.from(modelMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([mod, c]) => [mod, c]),
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 36 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 }];
  if (wsSummary['A1']) {
    wsSummary['A1'].s = { font: { bold: true, sz: 13, color: { rgb: '0F172A' } } };
  }
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo Gerencial');

  // Sheet 2: Romaneios e Motoristas
  const manifestHeaders = [
    'Romaneio',
    'Data Coleta',
    'Horário',
    'Motorista',
    'CPF',
    'RG / CNH',
    'Telefone',
    'Placa Caminhão',
    'Placa Carreta',
    'Transportadora',
    'Conferente',
    'Qtd. Equip.',
    'NFs de Retorno',
    'Observações',
  ];
  const manifestBody = manifests.map((m) => [
    m.manifest_code,
    formatIsoDateBr(m.collection_date) || m.collection_date,
    m.departure_time || '',
    m.driver_name,
    m.driver_cpf || '',
    m.driver_rg_doc || '',
    m.driver_phone || '',
    m.truck_plate || '',
    m.trailer_plate || '',
    m.carrier_name || '',
    m.checker_name || m.created_by || '',
    m.items.length,
    Array.from(new Set(m.items.map((i) => i.nf_retorno_num).filter(Boolean))).join(', '),
    m.notes || '',
  ]);
  const wsManifests = XLSX.utils.aoa_to_sheet([manifestHeaders, ...manifestBody]);
  wsManifests['!cols'] = [
    { wch: 18 },
    { wch: 13 },
    { wch: 10 },
    { wch: 28 },
    { wch: 16 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 22 },
    { wch: 20 },
    { wch: 11 },
    { wch: 24 },
    { wch: 32 },
  ];
  for (let c = 0; c < manifestHeaders.length; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    if (wsManifests[ref]) wsManifests[ref].s = headerStyle;
  }
  for (let r = 1; r <= manifestBody.length; r++) {
    for (let c = 0; c < manifestHeaders.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (wsManifests[ref]) {
        wsManifests[ref].s = { border: cellBorder, font: { sz: 9.5 } };
        if ([0, 4, 5, 6, 7, 8, 12].includes(c)) wsManifests[ref].z = '@';
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsManifests, 'Romaneios e Motoristas');

  // Sheet 3: Equipamentos Detalhado
  const eqHeaders = [
    'RG',
    'Etiqueta',
    'Modelo',
    'Logomarca',
    'CDD',
    'Status Estoque',
    'Etapa Retorno',
    'NF Retorno',
    'Chave de Acesso (44 díg.)',
    'Data Envio MTF',
    'Data Recolhimento',
    'Motorista',
    'CPF Motorista',
    'Placa(s)',
    'Observações',
  ];
  const eqBody = equipments.map((eq) => [
    eq.rg || '',
    eq.etiqueta || '',
    eq.modelo || '',
    eq.logomarca || '',
    eq.cdd || '',
    eq.status || '',
    getNfRetornoStageLabel(getEquipmentNfRetornoStage(eq)),
    eq.nf_retorno_num || '',
    eq.nf_retorno_access_key || '',
    formatIsoDateBr(eq.nf_retorno_date) || '',
    formatIsoDateBr(eq.nf_retorno_collected_date) || '',
    eq.nf_retorno_collected_by || '',
    eq.nf_retorno_driver_cpf || '',
    eq.nf_retorno_truck_plate || '',
    eq.nf_retorno_collected_notes || eq.nf_retorno_notes || '',
  ]);
  const wsEq = XLSX.utils.aoa_to_sheet([eqHeaders, ...eqBody]);
  wsEq['!cols'] = [
    { wch: 16 },
    { wch: 15 },
    { wch: 24 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
    { wch: 14 },
    { wch: 46 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 34 },
  ];
  for (let c = 0; c < eqHeaders.length; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    if (wsEq[ref]) wsEq[ref].s = headerStyle;
  }
  for (let r = 1; r <= eqBody.length; r++) {
    for (let c = 0; c < eqHeaders.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (wsEq[ref]) {
        wsEq[ref].s = { border: cellBorder, font: { sz: 9.5 } };
        if ([0, 1, 7, 8, 12, 13].includes(c)) wsEq[ref].z = '@';
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, wsEq, 'Base de Retornos');

  XLSX.writeFile(wb, `Gerencial_Retornos_NF_${fileSlug || fileDateSlug()}.xlsx`);
}

/**
 * Exports either selected equipments or the currently filtered return-NF list to Excel (.xlsx).
 * When mode is 'SEM_NF_ARMAZENAGEM' (or 'AUTO' and all exported items are Sem NF de Armazenagem),
 * outputs the clean 4-column table: CDD, RG, Logo, Modelo.
 */
export function exportReturnEquipmentsExcel(params: {
  equipments: Equipment[];
  mode?: ReturnExcelExportMode;
  filePrefix?: string;
}): void {
  const { equipments, mode = 'AUTO', filePrefix } = params;
  if (!equipments || equipments.length === 0) return;

  const sheetData = buildReturnExportSheetData(equipments, mode);
  const wb = XLSX.utils.book_new();

  const headerStyle = {
    font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 },
    fill: {
      fgColor: {
        rgb: sheetData.resolvedMode === 'SEM_NF_ARMAZENAGEM' ? '9F1239' : '0F172A',
      },
    },
    alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
    border: {
      top: { style: 'thin', color: { rgb: 'CBD5E1' } },
      bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
      left: { style: 'thin', color: { rgb: 'CBD5E1' } },
      right: { style: 'thin', color: { rgb: 'CBD5E1' } },
    },
  };
  const cellBorder = {
    top: { style: 'thin', color: { rgb: 'E2E8F0' } },
    bottom: { style: 'thin', color: { rgb: 'E2E8F0' } },
    left: { style: 'thin', color: { rgb: 'E2E8F0' } },
    right: { style: 'thin', color: { rgb: 'E2E8F0' } },
  };

  const ws = XLSX.utils.aoa_to_sheet([sheetData.headers, ...sheetData.rows]);
  ws['!cols'] = sheetData.colWidths.map((wch) => ({ wch }));

  for (let c = 0; c < sheetData.headers.length; c++) {
    const ref = XLSX.utils.encode_cell({ r: 0, c });
    if (ws[ref]) ws[ref].s = headerStyle;
  }
  const textColSet = new Set(sheetData.textColIndexes);
  for (let r = 1; r <= sheetData.rows.length; r++) {
    for (let c = 0; c < sheetData.headers.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref]) {
        ws[ref].s = { border: cellBorder, font: { sz: 10 } };
        if (textColSet.has(c)) {
          ws[ref].t = 's';
          ws[ref].z = '@';
        }
      }
    }
  }

  XLSX.utils.book_append_sheet(wb, ws, sheetData.sheetName);

  const defaultPrefix =
    sheetData.resolvedMode === 'SEM_NF_ARMAZENAGEM'
      ? 'Sem_NF_Armazenagem'
      : 'Retornos_NF';
  const safePrefix = (filePrefix || defaultPrefix)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  XLSX.writeFile(wb, `${safePrefix || defaultPrefix}_${fileDateSlug()}.xlsx`);
}

/**
 * Helper to synthesize an ad-hoc printable driver signature manifest from loose collected equipments
 * (for days where items were marked Recolhido directly without a formal Romaneio yet).
 */
export function buildAdHocManifestFromEquipments(
  collectionDate: string,
  driverName: string,
  driverCpf: string,
  truckPlate: string,
  trailerPlate: string,
  checkerName: string,
  equipments: Equipment[]
): ReturnCollectionManifest {
  const compact = (collectionDate || fileDateSlug()).replace(/-/g, '');
  const nowIso = new Date().toISOString();
  const items: ReturnCollectionItem[] = equipments.map((eq, idx) => ({
    id: idx + 1,
    collection_id: 0,
    equipment_rg: eq.rg,
    etiqueta: eq.etiqueta || '',
    modelo: eq.modelo || '',
    logomarca: eq.logomarca || '',
    cdd: eq.cdd || '',
    status_snapshot: eq.status || '',
    nf_retorno_num: eq.nf_retorno_num || '',
    nf_retorno_access_key: eq.nf_retorno_access_key || '',
    nf_retorno_sent_date: eq.nf_retorno_date || '',
    item_notes: eq.nf_retorno_collected_notes || '',
    created_at: nowIso,
  }));

  return {
    id: 0,
    manifest_code: `COL-${compact}-AVULSO`,
    collection_date: collectionDate || fileDateSlug(),
    driver_name: driverName || 'Motorista não informado',
    driver_cpf: driverCpf || '',
    driver_rg_doc: '',
    driver_phone: '',
    truck_plate: truckPlate || '',
    trailer_plate: trailerPlate || '',
    carrier_name: 'Metalfrio / Retorno',
    checker_name: checkerName || '',
    departure_time: '',
    notes: '',
    created_by: checkerName || '',
    updated_by: checkerName || '',
    created_at: nowIso,
    updated_at: nowIso,
    item_count: items.length,
    items,
  };
}
