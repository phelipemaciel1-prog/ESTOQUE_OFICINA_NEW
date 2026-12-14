import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import XLSX from 'xlsx-js-style';
import type { CompanySettings } from '../types';

export interface ReportColumn {
  key: string;
  label: string;
  /** Keep value on a single line in PDF (never wrap digits) and force text format in Excel */
  noWrap?: boolean;
  /** Align cell content */
  align?: 'left' | 'center' | 'right';
  /** Relative width weight for flexible text columns in PDF */
  pdfWeight?: number;
}

export interface BreakdownSection {
  title: string;
  labelHeader: string;
  rows: Array<{ label: string; count: number; extra?: string }>;
}

export interface ReportSummaryMetric {
  label: string;
  value: string;
}

export interface ReportExportPayload {
  title: string;
  subtitle: string;
  filePrefix: string;
  headers: ReportColumn[];
  rows: Array<Record<string, string>>;
  company: CompanySettings;
  metrics?: ReportSummaryMetric[];
  breakdowns?: BreakdownSection[];
  filterSummary?: string;
}

export interface PdfExportOptions {
  includeLetterhead: boolean;
  includeSummaryBlock?: boolean;
  paperFormat?: 'a4' | 'a3';
  orientation?: 'auto' | 'landscape' | 'portrait';
}

type CellStyle = Record<string, unknown>;

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
};

/** Keys whose values are codes, IDs, dates, or access keys that must NEVER wrap digits or turn into scientific notation */
const NO_WRAP_KEYS = new Set<string>([
  'rg',
  'equipment_rg',
  'etiqueta',
  'referenciaAmbev',
  'os',
  'osOrcamento',
  'osReprocesso',
  'nf',
  'nf_retorno_num',
  'nf_armazenagem_num',
  'nf_retorno_access_key',
  'access_key',
  'patrimonio',
  'hu',
  'voltagem',
  'data_estoque',
  'data_fabricacao',
  'dataAvaliacao',
  'dataFinalizacao',
  'exit_date',
  'previsao',
  'abertura',
  'data_venc',
  'entry_date',
  'nf_retorno_date',
  'nf_retorno_collected_date',
  'cod_pdv',
  'num_chamado',
  'quantidade',
  'reservado',
  'saldo',
  'anexosCount',
  'temperaturaFinal',
  'amount_fmt',
  'created_at',
]);

const RIGHT_ALIGN_KEYS = new Set<string>([
  'quantidade',
  'reservado',
  'saldo',
  'anexosCount',
  'amount_fmt',
]);

const CENTER_ALIGN_KEYS = new Set<string>([
  'data_estoque',
  'data_fabricacao',
  'dataAvaliacao',
  'dataFinalizacao',
  'exit_date',
  'previsao',
  'abertura',
  'data_venc',
  'entry_date',
  'nf_retorno_date',
  'nf_retorno_collected_date',
  'voltagem',
  'nf_retorno_has_pdf',
  'nf_retorno_has_xml',
  'is_settled_label',
]);

export const PDF_COLUMN_WEIGHTS: Record<string, number> = {
  sta: 12,
  cdd: 10,
  data_estoque: 8.5,
  hu: 7.5,
  contrato: 10.5,
  rg: 11.5,
  equipment_rg: 11.5,
  nf: 9.5,
  os: 9.5,
  osOrcamento: 11,
  osReprocesso: 11,
  modelo: 16,
  descricao: 22,
  endereco: 12,
  rua: 8.5,
  quantidade: 6.5,
  reservado: 6.5,
  saldo: 5.5,
  status: 13.5,
  stockStatus: 13,
  condicao: 10.5,
  stockCondicao: 10.5,
  data_fabricacao: 8.5,
  logomarca: 11.5,
  marca: 11.5,
  etiqueta: 11,
  referenciaAmbev: 11,
  patrimonio: 9,
  voltagem: 6.5,
  legenda: 10,
  cliente_nacional: 9.5,
  canal: 6.5,
  conectividade: 8.5,
  nf_retorno_num: 10,
  nf_retorno_status: 12,
  nf_retorno_date: 9,
  nf_retorno_access_key: 26,
  nf_armazenagem_num: 10,
  tag_type: 13,
  tag_comment: 18,
  situacaoAtual: 14,
  statusOS: 12,
  parecerTecnico: 18,
  tecnicoResponsavel: 12,
  observacoes: 20,
  observations: 20,
  obs_plus: 18,
  cliente: 18,
  cidade_bairro: 14,
  segregation_reason: 18,
  investigation_status: 13,
  person_name: 16,
  notes: 22,
};

export function isNoWrapColumn(col: ReportColumn): boolean {
  if (typeof col.noWrap === 'boolean') return col.noWrap;
  return NO_WRAP_KEYS.has(col.key);
}

export function getColumnAlign(col: ReportColumn): 'left' | 'center' | 'right' {
  if (col.align) return col.align;
  if (RIGHT_ALIGN_KEYS.has(col.key)) return 'right';
  if (CENTER_ALIGN_KEYS.has(col.key)) return 'center';
  return 'left';
}

function detectImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes('image/jpeg') || lower.includes('image/jpg')) return 'JPEG';
  if (lower.includes('image/webp')) return 'WEBP';
  return 'PNG';
}

export function buildBreakdownFromRows(
  rows: Array<Record<string, string>>,
  key: string,
  title: string,
  labelHeader: string,
  emptyLabel = 'Não informado',
  maxItems = 15
): BreakdownSection | null {
  if (rows.length === 0) return null;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const raw = String(row[key] ?? '').trim();
    const label = raw || emptyLabel;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (sorted.length === 0) return null;

  const trimmed = sorted.slice(0, maxItems);
  const restCount = sorted.slice(maxItems).reduce((acc, [, n]) => acc + n, 0);
  const outRows = trimmed.map(([label, count]) => ({ label, count }));
  if (restCount > 0) {
    outRows.push({ label: `Outros (${sorted.length - maxItems})`, count: restCount });
  }
  return { title, labelHeader, rows: outRows };
}

/**
 * Generates a styled 2-sheet Excel workbook (.xlsx) using xlsx-js-style:
 *  - Sheet 1 ("01 - Resumo"): Company header, KPIs, and automatic distribution tables
 *  - Sheet 2 ("02 - Detalhado"): Styled header, autofilter, zebra rows, auto widths, text-locked codes
 */
export function exportStyledReportExcel(payload: ReportExportPayload): string {
  const { title, subtitle, filePrefix, headers, rows, company, metrics = [], breakdowns = [], filterSummary } = payload;
  const now = new Date();
  const dateLabel = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const companyName = (company.name || 'ESTOQUE TEC. MOVIMENTAÇÃO').trim();

  const wb = XLSX.utils.book_new();

  // ---- SHEET 1: 01 - Resumo ----
  const summaryAoa: Array<Array<string | number>> = [
    [title.toUpperCase(), '', '', ''],
    [`${companyName}  |  Gerado em ${dateLabel}`, '', '', ''],
    [filterSummary || subtitle, '', '', ''],
    ['', '', '', ''],
    ['INDICADORES DO RELATÓRIO', '', '', ''],
    ['Indicador', 'Valor', '', ''],
  ];

  const effectiveMetrics: ReportSummaryMetric[] =
    metrics.length > 0
      ? metrics
      : [
          { label: 'Total de Registros', value: String(rows.length) },
          { label: 'Colunas Exportadas', value: String(headers.length) },
        ];

  const metricStartRow = summaryAoa.length;
  for (const m of effectiveMetrics) {
    summaryAoa.push([m.label, m.value, '', '']);
  }

  const sectionRowMeta: Array<{
    titleRow: number;
    headerRow: number;
    dataStart: number;
    dataEnd: number;
    totalRow: number;
    hasExtra: boolean;
  }> = [];

  for (const b of breakdowns) {
    if (b.rows.length === 0) continue;
    const hasExtra = b.rows.some((r) => Boolean(r.extra));
    summaryAoa.push(['', '', '', '']);
    const titleRow = summaryAoa.length;
    summaryAoa.push([b.title.toUpperCase(), '', '', '']);
    const headerRow = summaryAoa.length;
    summaryAoa.push([b.labelHeader, 'Quantidade', '% do Total', hasExtra ? 'Detalhe' : '']);
    const dataStart = summaryAoa.length;
    const totalCount = b.rows.reduce((s, r) => s + r.count, 0) || rows.length || 1;
    for (const item of b.rows) {
      summaryAoa.push([
        item.label,
        item.count,
        `${((item.count / totalCount) * 100).toFixed(1)}%`,
        item.extra || '',
      ]);
    }
    const dataEnd = summaryAoa.length - 1;
    const totalRow = summaryAoa.length;
    summaryAoa.push(['TOTAL', b.rows.reduce((s, r) => s + r.count, 0), '100.0%', '']);
    sectionRowMeta.push({ titleRow, headerRow, dataStart, dataEnd, totalRow, hasExtra });
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 3 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 3 } },
    { s: { r: 5, c: 1 }, e: { r: 5, c: 3 } },
  ];
  for (let r = metricStartRow; r < metricStartRow + effectiveMetrics.length; r++) {
    merges.push({ s: { r, c: 1 }, e: { r, c: 3 } });
  }
  for (const sec of sectionRowMeta) {
    merges.push({ s: { r: sec.titleRow, c: 0 }, e: { r: sec.titleRow, c: 3 } });
  }
  wsSummary['!merges'] = merges;
  wsSummary['!cols'] = [{ wch: 36 }, { wch: 18 }, { wch: 14 }, { wch: 28 }];
  wsSummary['!rows'] = summaryAoa.map((_, idx) => {
    if (idx === 0) return { hpt: 28 };
    if (idx === 1 || idx === 2) return { hpt: 19 };
    return { hpt: 20 };
  });

  const bannerStyle: CellStyle = {
    fill: { fgColor: { rgb: '0F172A' } },
    font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: 'FFFFFF' } },
    alignment: { vertical: 'center', horizontal: 'left' },
  };
  const subBannerStyle: CellStyle = {
    fill: { fgColor: { rgb: 'EFF6FF' } },
    font: { name: 'Calibri', sz: 10, color: { rgb: '1E3A8A' } },
    alignment: { vertical: 'center', horizontal: 'left' },
  };
  const filterBannerStyle: CellStyle = {
    fill: { fgColor: { rgb: 'F8FAFC' } },
    font: { name: 'Calibri', sz: 9.5, italic: true, color: { rgb: '475569' } },
    alignment: { vertical: 'center', horizontal: 'left' },
  };
  const sectionTitleStyle: CellStyle = {
    fill: { fgColor: { rgb: 'E2E8F0' } },
    font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: '0F172A' } },
    alignment: { vertical: 'center', horizontal: 'left' },
    border: THIN_BORDER,
  };
  const tableHeaderStyle: CellStyle = {
    fill: { fgColor: { rgb: '1E3A8A' } },
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
    alignment: { vertical: 'center', horizontal: 'center' },
    border: THIN_BORDER,
  };
  const totalStyle = (horizontal: 'left' | 'center' | 'right' = 'left'): CellStyle => ({
    fill: { fgColor: { rgb: '1E293B' } },
    font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
    alignment: { vertical: 'center', horizontal },
    border: THIN_BORDER,
  });

  for (let c = 0; c < 4; c++) {
    wsSummary[XLSX.utils.encode_cell({ r: 0, c })].s = bannerStyle;
    wsSummary[XLSX.utils.encode_cell({ r: 1, c })].s = subBannerStyle;
    wsSummary[XLSX.utils.encode_cell({ r: 2, c })].s = filterBannerStyle;
    wsSummary[XLSX.utils.encode_cell({ r: 4, c })].s = sectionTitleStyle;
    wsSummary[XLSX.utils.encode_cell({ r: 5, c })].s = {
      ...tableHeaderStyle,
      alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : 'center' },
    };
  }

  for (let i = 0; i < effectiveMetrics.length; i++) {
    const r = metricStartRow + i;
    const zebra = i % 2 === 1;
    for (let c = 0; c < 4; c++) {
      wsSummary[XLSX.utils.encode_cell({ r, c })].s = {
        fill: { fgColor: { rgb: zebra ? 'F8FAFC' : 'FFFFFF' } },
        font: { name: 'Calibri', sz: 10, bold: c >= 1, color: { rgb: '0F172A' } },
        alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : 'center' },
        border: THIN_BORDER,
      };
    }
  }

  for (const sec of sectionRowMeta) {
    for (let c = 0; c < 4; c++) {
      wsSummary[XLSX.utils.encode_cell({ r: sec.titleRow, c })].s = sectionTitleStyle;
      wsSummary[XLSX.utils.encode_cell({ r: sec.headerRow, c })].s = {
        ...tableHeaderStyle,
        fill: { fgColor: { rgb: '334155' } },
        alignment: { vertical: 'center', horizontal: c === 0 ? 'left' : 'center' },
      };
      wsSummary[XLSX.utils.encode_cell({ r: sec.totalRow, c })].s = totalStyle(c === 0 ? 'left' : 'center');
    }
    for (let r = sec.dataStart; r <= sec.dataEnd; r++) {
      const zebra = (r - sec.dataStart) % 2 === 1;
      for (let c = 0; c < 4; c++) {
        wsSummary[XLSX.utils.encode_cell({ r, c })].s = {
          fill: { fgColor: { rgb: zebra ? 'F8FAFC' : 'FFFFFF' } },
          font: { name: 'Calibri', sz: 10, bold: c === 0, color: { rgb: '0F172A' } },
          alignment: { vertical: 'center', horizontal: c === 0 || c === 3 ? 'left' : 'center' },
          border: THIN_BORDER,
        };
      }
    }
  }

  XLSX.utils.book_append_sheet(wb, wsSummary, '01 - Resumo');

  // ---- SHEET 2: 02 - Detalhado ----
  const colCount = Math.max(1, headers.length);
  const headerLabels = headers.map((h) => h.label);
  const detailAoa: Array<Array<string | number>> = [
    [`${title.toUpperCase()} (${rows.length} registros)`, ...Array(colCount - 1).fill('')],
    [`${companyName}  |  Gerado em ${dateLabel}  |  ${filterSummary || subtitle}`, ...Array(colCount - 1).fill('')],
    Array(colCount).fill(''),
    headerLabels,
    ...rows.map((r) => headers.map((h) => String(r[h.key] ?? ''))),
  ];

  const wsDetail = XLSX.utils.aoa_to_sheet(detailAoa);
  wsDetail['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
  ];

  // Auto-calculate generous column widths based on header + content sample
  const sampleLimit = Math.min(rows.length, 400);
  wsDetail['!cols'] = headers.map((h) => {
    let maxLen = h.label.length + 3;
    for (let i = 0; i < sampleLimit; i++) {
      const valLen = String(rows[i][h.key] ?? '').length;
      if (valLen > maxLen) maxLen = valLen;
    }
    const clamped = Math.max(10, Math.min(maxLen + 3, h.key.includes('access_key') ? 48 : 44));
    return { wch: clamped };
  });

  wsDetail['!rows'] = [
    { hpt: 28 },
    { hpt: 20 },
    { hpt: 8 },
    { hpt: 24 },
    ...rows.map(() => ({ hpt: 19.5 })),
  ];

  const lastColLetter = XLSX.utils.encode_col(colCount - 1);
  wsDetail['!autofilter'] = {
    ref: `A4:${lastColLetter}${Math.max(4, rows.length + 4)}`,
  };

  for (let c = 0; c < colCount; c++) {
    const bRef = XLSX.utils.encode_cell({ r: 0, c });
    if (wsDetail[bRef]) wsDetail[bRef].s = bannerStyle;
    const sRef = XLSX.utils.encode_cell({ r: 1, c });
    if (wsDetail[sRef]) wsDetail[sRef].s = subBannerStyle;
    const hRef = XLSX.utils.encode_cell({ r: 3, c });
    if (wsDetail[hRef]) {
      wsDetail[hRef].s = {
        ...tableHeaderStyle,
        alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
      };
    }
  }

  const noWrapFlags = headers.map((h) => isNoWrapColumn(h));
  const alignFlags = headers.map((h) => getColumnAlign(h));

  for (let idx = 0; idx < rows.length; idx++) {
    const r = idx + 4;
    const zebra = idx % 2 === 1;
    for (let c = 0; c < colCount; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!wsDetail[ref]) wsDetail[ref] = { t: 's', v: '' };
      const forceText = noWrapFlags[c];
      if (forceText) {
        wsDetail[ref].t = 's';
        wsDetail[ref].v = String(wsDetail[ref].v ?? '');
        wsDetail[ref].z = '@';
      }
      wsDetail[ref].s = {
        fill: { fgColor: { rgb: zebra ? 'F8FAFC' : 'FFFFFF' } },
        font: {
          name: 'Calibri',
          sz: 10,
          bold: c === 0 && (headers[0].key === 'rg' || headers[0].key === 'cdd'),
          color: { rgb: '0F172A' },
        },
        alignment: { vertical: 'center', horizontal: alignFlags[c], wrapText: false },
        border: THIN_BORDER,
        ...(forceText ? { numFmt: '@' } : {}),
      };
    }
  }

  if (rows.length === 0) {
    const emptyRow = 4;
    wsDetail[XLSX.utils.encode_cell({ r: emptyRow, c: 0 })] = {
      t: 's',
      v: 'Nenhum registro encontrado para os filtros aplicados.',
      s: {
        font: { name: 'Calibri', sz: 10, italic: true, color: { rgb: '64748B' } },
        alignment: { vertical: 'center', horizontal: 'center' },
        border: THIN_BORDER,
      },
    };
    wsDetail['!merges'].push({ s: { r: emptyRow, c: 0 }, e: { r: emptyRow, c: colCount - 1 } });
    wsDetail['!ref'] = `A1:${lastColLetter}${emptyRow + 1}`;
  }

  XLSX.utils.book_append_sheet(wb, wsDetail, '02 - Detalhado');

  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filename = `${filePrefix}_${stamp}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

/**
 * Computes smart column widths in mm so that no-wrap code/date/number columns
 * (RG, OS Orçamento, OS Reprocesso, Etiqueta, NF, Datas, etc.) NEVER wrap digits onto the next line.
 */
export function computeSafePdfColumnStyles(
  doc: jsPDF,
  headers: ReportColumn[],
  rows: Array<Record<string, string>>,
  printableW: number,
  fontSize: number,
  horizontalPaddingMm: number
): Record<number, { cellWidth: number; halign?: 'left' | 'center' | 'right' }> {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fontSize);

  const sampleCount = Math.min(rows.length, 300);
  const lockedWidths = new Map<number, number>();
  const flexIndices: number[] = [];

  headers.forEach((col, idx) => {
    const noWrap = isNoWrapColumn(col);
    if (!noWrap) {
      flexIndices.push(idx);
      return;
    }

    // Measure header (allowing short wrap on header only if long label) and every cell value in sample
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSize);
    // For headers with spaces, widest word sets minimum header width; for single-word headers, full header
    const headerWords = col.label.split(/\s+/);
    const maxHeaderWordW = Math.max(
      ...headerWords.map((w) => doc.getTextWidth(w)),
      doc.getTextWidth(col.label) * 0.55
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    let maxValW = maxHeaderWordW;
    for (let i = 0; i < sampleCount; i++) {
      const raw = String(rows[i][col.key] ?? '').trim();
      if (!raw) continue;
      // If value intentionally contains newlines (e.g., OS number + status line), measure longest line
      const lines = raw.split('\n');
      for (const line of lines) {
        const w = doc.getTextWidth(line);
        if (w > maxValW) maxValW = w;
      }
    }

    // Add padding + tiny safety buffer (1.4mm) so jsPDF never breaks the last digit!
    const needed = Math.max(10, maxValW + horizontalPaddingMm * 2 + 1.6);
    // Cap super-long access keys (44 digits) at reasonable max if paper is tight
    const cap = col.key.includes('access_key') ? printableW * 0.32 : printableW * 0.24;
    lockedWidths.set(idx, Math.min(needed, cap));
  });

  const totalLocked = Array.from(lockedWidths.values()).reduce((a, b) => a + b, 0);
  const styles: Record<number, { cellWidth: number; halign?: 'left' | 'center' | 'right' }> = {};

  // Reserve at least 30% of page width for flexible columns if there are any
  const maxAllowedLocked = flexIndices.length > 0 ? printableW * 0.68 : printableW;
  const lockScale = totalLocked > maxAllowedLocked && totalLocked > 0 ? maxAllowedLocked / totalLocked : 1;

  let usedWidth = 0;
  lockedWidths.forEach((w, idx) => {
    const finalW = w * lockScale;
    usedWidth += finalW;
    styles[idx] = { cellWidth: finalW, halign: getColumnAlign(headers[idx]) };
  });

  const remainingW = Math.max(10, printableW - usedWidth);
  if (flexIndices.length > 0) {
    const flexWeights = flexIndices.map((idx) => {
      const col = headers[idx];
      return col.pdfWeight ?? PDF_COLUMN_WEIGHTS[col.key] ?? 10;
    });
    const sumWeights = flexWeights.reduce((a, b) => a + b, 0) || 1;
    flexIndices.forEach((colIdx, pos) => {
      styles[colIdx] = {
        cellWidth: (flexWeights[pos] / sumWeights) * remainingW,
        halign: getColumnAlign(headers[colIdx]),
      };
    });
  } else if (usedWidth < printableW && headers.length > 0) {
    // Expand proportionally to fill printableW cleanly
    const expand = printableW / (usedWidth || 1);
    headers.forEach((h, idx) => {
      styles[idx] = {
        cellWidth: (styles[idx]?.cellWidth || printableW / headers.length) * expand,
        halign: getColumnAlign(h),
      };
    });
  }

  return styles;
}

/**
 * Generates a high-legibility PDF report with:
 * - Zero digit-wrapping on RG / OS / dates / numeric codes
 * - Optional company letterhead + auto-detected image format
 * - Optional executive KPI summary strip
 * - "Página X de Y" footer on every page
 */
export function exportStyledReportPdf(
  payload: ReportExportPayload,
  options: PdfExportOptions
): string {
  const { title, subtitle, filePrefix, headers, rows, company, metrics = [], filterSummary } = payload;
  const colCount = headers.length;
  const paperFormat = options.paperFormat || (colCount > 15 ? 'a3' : 'a4');
  const useLandscape =
    options.orientation === 'landscape'
      ? true
      : options.orientation === 'portrait'
      ? false
      : !options.includeLetterhead || colCount > 5;

  const doc = new jsPDF({
    orientation: useLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: paperFormat,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = options.includeLetterhead ? 10 : 6;
  const printableW = pageWidth - marginX * 2;
  const nowStr = new Date().toLocaleString('pt-BR');

  let startY = 8;

  if (options.includeLetterhead) {
    let textLeft = marginX;
    if (company.logoDataUrl) {
      try {
        doc.addImage(company.logoDataUrl, detectImageFormat(company.logoDataUrl), marginX, 7, 15, 15);
        textLeft = marginX + 19;
      } catch {
        // ignore invalid logo
      }
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(company.name || 'ESTOQUE TEC. MOVIMENTAÇÃO', textLeft, 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    const cleanAddress =
      company.address && company.address.trim() !== 'Brasília / Gama - DF' ? company.address.trim() : '';
    const companyLine = [
      company.cnpj ? `CNPJ: ${company.cnpj}` : '',
      cleanAddress,
      company.phone ? `Tel: ${company.phone}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (companyLine) doc.text(companyLine, textLeft, 16.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 58, 138);
    doc.text(title, textLeft, companyLine ? 21.5 : 17.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const rightMeta = `Emitido em ${nowStr}`;
    doc.text(rightMeta, pageWidth - marginX - doc.getTextWidth(rightMeta), 12);

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(marginX, 24.5, pageWidth - marginX, 24.5);

    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const filterLine = doc.splitTextToSize(filterSummary || subtitle, printableW);
    doc.text(filterLine, marginX, 28.5);
    startY = 28.5 + filterLine.length * 3.6 + 1.5;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(title, marginX, 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    const metaRight = `${nowStr} · ${rows.length} reg.`;
    doc.text(metaRight, pageWidth - marginX - doc.getTextWidth(metaRight), 9.5);
    startY = 12.5;
  }

  // Optional KPI summary strip
  if (options.includeSummaryBlock && metrics.length > 0) {
    const stripH = 9.5;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(marginX, startY, printableW, stripH, 1.5, 1.5, 'FD');

    const shown = metrics.slice(0, 6);
    const colW = printableW / shown.length;
    shown.forEach((m, i) => {
      const x = marginX + i * colW + 2.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(m.label, x, startY + 3.6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(m.value, x, startY + 7.8);
    });
    startY += stripH + 2.5;
  }

  // Font sizing adjusted for paper size & column count
  const isA3 = paperFormat === 'a3';
  let fontSize = 8.0;
  let padH = 1.4;
  let padV = 1.4;
  if (isA3) {
    if (colCount > 22) {
      fontSize = 6.2;
      padH = 0.8;
      padV = 0.9;
    } else if (colCount > 15) {
      fontSize = 7.0;
      padH = 1.0;
      padV = 1.1;
    } else {
      fontSize = 8.2;
      padH = 1.4;
      padV = 1.4;
    }
  } else {
    if (colCount > 16) {
      fontSize = 4.6;
      padH = 0.45;
      padV = 0.65;
    } else if (colCount > 12) {
      fontSize = 5.8;
      padH = 0.7;
      padV = 0.9;
    } else if (colCount > 8) {
      fontSize = 7.0;
      padH = 1.0;
      padV = 1.1;
    }
  }

  const columnStyles = computeSafePdfColumnStyles(doc, headers, rows, printableW, fontSize, padH);

  autoTable(doc, {
    startY,
    margin: { left: marginX, right: marginX, top: 8, bottom: 10 },
    tableWidth: printableW,
    head: [headers.map((h) => h.label)],
    body: rows.map((r) => headers.map((h) => r[h.key] ?? '')),
    styles: {
      font: 'helvetica',
      fontSize,
      cellPadding: { top: padV, right: padH, bottom: padV, left: padH },
      textColor: [15, 23, 42],
      lineWidth: 0.1,
      lineColor: [203, 213, 225],
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: options.includeLetterhead
      ? {
          fillColor: [30, 58, 138],
          textColor: 255,
          fontStyle: 'bold',
          halign: 'left',
        }
      : {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          lineWidth: 0.15,
          lineColor: [148, 163, 184],
        },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles,
  });

  // Add "Página X de Y" footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    const leftFooter = `${company.name || 'TEC. MOVIMENTAÇÃO'} · ${title}`;
    doc.text(leftFooter, marginX, pageHeight - 4);
    const pageLabel = `Página ${p} de ${totalPages}`;
    doc.text(pageLabel, pageWidth - marginX - doc.getTextWidth(pageLabel), pageHeight - 4);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `${filePrefix}_${stamp}.pdf`;
  doc.save(filename);
  return filename;
}

export function buildWhatsappSummaryText(payload: ReportExportPayload): string {
  const { title, rows, filterSummary, metrics = [], breakdowns = [], company } = payload;
  const nowStr = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const lines: string[] = [
    `*${title.toUpperCase()}*`,
    `${company.name || 'TEC. MOVIMENTAÇÃO'} · ${nowStr}`,
  ];
  if (filterSummary) lines.push(`Filtros: ${filterSummary}`);
  lines.push('');

  if (metrics.length > 0) {
    lines.push('*Resumo:*');
    for (const m of metrics) {
      lines.push(`• ${m.label}: *${m.value}*`);
    }
  } else {
    lines.push(`• Total de registros: *${rows.length}*`);
  }

  for (const b of breakdowns.slice(0, 2)) {
    if (b.rows.length === 0) continue;
    lines.push('');
    lines.push(`*${b.title}:*`);
    for (const r of b.rows.slice(0, 8)) {
      lines.push(`• ${r.label}: ${r.count}${r.extra ? ` (${r.extra})` : ''}`);
    }
  }

  return lines.join('\n');
}
