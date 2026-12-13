import XLSX from 'xlsx-js-style';
import type { Equipment } from '../types';
import {
  formatIsoDateBr,
  getEquipmentNfRetornoStage,
  getReturnCategoryLabel,
} from './nfRetorno';

type CellStyle = Record<string, unknown>;

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: 'CBD5E1' } },
  bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
  left: { style: 'thin', color: { rgb: 'CBD5E1' } },
  right: { style: 'thin', color: { rgb: 'CBD5E1' } },
};

const makeBannerStyle = (bgRgb: string): CellStyle => ({
  fill: { fgColor: { rgb: bgRgb } },
  font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { vertical: 'center', horizontal: 'left' },
});

const makeSubBannerStyle = (bgRgb: string, fontRgb: string): CellStyle => ({
  fill: { fgColor: { rgb: bgRgb } },
  font: { name: 'Calibri', sz: 10, italic: true, color: { rgb: fontRgb } },
  alignment: { vertical: 'center', horizontal: 'left' },
});

const makeHeaderStyle = (bgRgb: string): CellStyle => ({
  fill: { fgColor: { rgb: bgRgb } },
  font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
  border: THIN_BORDER,
});

const makeDataCellStyle = (
  zebra: boolean,
  zebraRgb: string,
  horizontal: 'left' | 'center' | 'right' = 'left',
  bold = false,
  fontRgb = '0F172A'
): CellStyle => ({
  fill: { fgColor: { rgb: zebra ? zebraRgb : 'FFFFFF' } },
  font: { name: 'Calibri', sz: 10, bold, color: { rgb: fontRgb } },
  alignment: { vertical: 'center', horizontal, wrapText: false },
  border: THIN_BORDER,
});

const makeSectionTitleStyle = (): CellStyle => ({
  fill: { fgColor: { rgb: 'E2E8F0' } },
  font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: '0F172A' } },
  alignment: { vertical: 'center', horizontal: 'left' },
  border: THIN_BORDER,
});

const makeTotalRowStyle = (horizontal: 'left' | 'center' | 'right' = 'left'): CellStyle => ({
  fill: { fgColor: { rgb: '1E293B' } },
  font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
  alignment: { vertical: 'center', horizontal },
  border: THIN_BORDER,
});

function buildStyledStageSheet(params: {
  bannerTitle: string;
  bannerSubtitle: string;
  bannerBg: string;
  subBannerBg: string;
  subBannerFont: string;
  headerBg: string;
  zebraBg: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  colWidths: number[];
  centerCols?: number[];
  textCols?: number[];
}) {
  const {
    bannerTitle,
    bannerSubtitle,
    bannerBg,
    subBannerBg,
    subBannerFont,
    headerBg,
    zebraBg,
    headers,
    rows,
    colWidths,
    centerCols = [],
    textCols = [],
  } = params;

  const colCount = headers.length;
  const aoa: Array<Array<string | number>> = [
    [bannerTitle, ...Array(colCount - 1).fill('')],
    [bannerSubtitle, ...Array(colCount - 1).fill('')],
    Array(colCount).fill(''),
    headers,
    ...rows,
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
  ];
  ws['!cols'] = colWidths.map((wch) => ({ wch }));
  ws['!rows'] = [
    { hpt: 28 },
    { hpt: 20 },
    { hpt: 8 },
    { hpt: 24 },
    ...rows.map(() => ({ hpt: 20 })),
  ];

  const lastColLetter = XLSX.utils.encode_col(colCount - 1);
  ws['!autofilter'] = {
    ref: `A4:${lastColLetter}${Math.max(4, rows.length + 4)}`,
  };

  for (let c = 0; c < colCount; c++) {
    const bRef = XLSX.utils.encode_cell({ r: 0, c });
    if (ws[bRef]) ws[bRef].s = makeBannerStyle(bannerBg);

    const sRef = XLSX.utils.encode_cell({ r: 1, c });
    if (ws[sRef]) ws[sRef].s = makeSubBannerStyle(subBannerBg, subBannerFont);

    const hRef = XLSX.utils.encode_cell({ r: 3, c });
    if (ws[hRef]) ws[hRef].s = makeHeaderStyle(headerBg);
  }

  const centerSet = new Set(centerCols);
  const textSet = new Set(textCols);
  rows.forEach((row, idx) => {
    const r = idx + 4;
    const zebra = idx % 2 === 1;
    for (let c = 0; c < colCount; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: 's', v: '' };
      if (row[c] === undefined || row[c] === null) {
        ws[ref].v = '';
      }
      if (textSet.has(c)) {
        ws[ref].t = 's';
        ws[ref].v = String(row[c] ?? '');
        ws[ref].z = '@';
      }
      ws[ref].s = {
        ...makeDataCellStyle(
          zebra,
          zebraBg,
          centerSet.has(c) ? 'center' : 'left',
          c === 1
        ),
        ...(textSet.has(c) ? { numFmt: '@' } : {}),
      };
    }
  });

  if (rows.length === 0) {
    const emptyRow = 4;
    ws[XLSX.utils.encode_cell({ r: emptyRow, c: 0 })] = {
      t: 's',
      v: 'Nenhum equipamento nesta etapa até o momento.',
      s: {
        font: { name: 'Calibri', sz: 10, italic: true, color: { rgb: '64748B' } },
        alignment: { vertical: 'center', horizontal: 'center' },
        border: THIN_BORDER,
      },
    };
    ws['!merges'].push({ s: { r: emptyRow, c: 0 }, e: { r: emptyRow, c: colCount - 1 } });
    ws['!ref'] = `A1:${lastColLetter}${emptyRow + 1}`;
  }

  return ws;
}

export interface ExportNfRetornoOptions {
  companyName?: string;
  filterDescription?: string;
}

export function exportNfRetornoWorkbook(
  items: Equipment[],
  options: ExportNfRetornoOptions = {}
): string {
  const companyName = (options.companyName || 'Controle de Estoque').trim();
  const now = new Date();
  const dateLabel = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const pendentes: Equipment[] = [];
  const enviadas: Equipment[] = [];
  const recolhidos: Equipment[] = [];

  for (const eq of items) {
    const stage = getEquipmentNfRetornoStage(eq);
    if (stage === 'RECOLHIDO') recolhidos.push(eq);
    else if (stage === 'ENVIADA_MTF') enviadas.push(eq);
    else pendentes.push(eq);
  }

  const total = items.length;
  const pct = (n: number) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '0.0%');

  // Breakdown maps
  const cddMap = new Map<string, { pend: number; env: number; rec: number }>();
  const catMap = new Map<string, { pend: number; env: number; rec: number }>();

  for (const eq of items) {
    const stage = getEquipmentNfRetornoStage(eq);
    const cddKey = (eq.cdd || 'Sem CDD').trim();
    const catKey = getReturnCategoryLabel(eq);

    const cddEntry = cddMap.get(cddKey) || { pend: 0, env: 0, rec: 0 };
    const catEntry = catMap.get(catKey) || { pend: 0, env: 0, rec: 0 };

    if (stage === 'RECOLHIDO') {
      cddEntry.rec += 1;
      catEntry.rec += 1;
    } else if (stage === 'ENVIADA_MTF') {
      cddEntry.env += 1;
      catEntry.env += 1;
    } else {
      cddEntry.pend += 1;
      catEntry.pend += 1;
    }
    cddMap.set(cddKey, cddEntry);
    catMap.set(catKey, catEntry);
  }

  const cddRows = Array.from(cddMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const catRows = Array.from(catMap.entries()).sort(
    (a, b) => b[1].pend + b[1].env + b[1].rec - (a[1].pend + a[1].env + a[1].rec)
  );

  // Sheet 1: 01 - Resumo Geral
  const summaryAoa: Array<Array<string | number>> = [
    ['CONTROLE DE NF DE RETORNO · METALFRIO', '', '', '', ''],
    [
      `${companyName}  |  Gerado em ${dateLabel}${options.filterDescription ? `  |  ${options.filterDescription}` : ''}`,
      '',
      '',
      '',
      '',
    ],
    ['', '', '', '', ''],
    ['RESUMO POR ETAPA DO FLUXO', '', '', '', ''],
    ['Etapa', 'Quantidade', '% do Total', 'Situação Operacional', 'Aba Detalhada'],
    [
      '1. Aguardando NF de Retorno',
      pendentes.length,
      pct(pendentes.length),
      'Sucata / Retido no Hub / Descarte sem NF enviada',
      '02 - Aguardando NF',
    ],
    [
      '2. NF Enviada p/ Metalfrio',
      enviadas.length,
      pct(enviadas.length),
      'NF emitida/enviada — aguardando coleta da Metalfrio',
      '03 - NF Enviada MTF',
    ],
    [
      '3. Equipamentos Recolhidos',
      recolhidos.length,
      pct(recolhidos.length),
      'Coleta confirmada pela Metalfrio',
      '04 - Recolhidos MTF',
    ],
    ['TOTAL GERAL NO FLUXO', total, '100.0%', 'Todos os equipamentos monitorados', '—'],
    ['', '', '', '', ''],
    ['DISTRIBUIÇÃO POR CDD', '', '', '', ''],
    ['CDD', 'Aguardando NF', 'NF Enviada MTF', 'Recolhidos MTF', 'Total'],
    ...cddRows.map(([cddName, c]) => [cddName, c.pend, c.env, c.rec, c.pend + c.env + c.rec]),
    ['TOTAL POR CDD', pendentes.length, enviadas.length, recolhidos.length, total],
    ['', '', '', '', ''],
    ['DISTRIBUIÇÃO POR MOTIVO / CATEGORIA', '', '', '', ''],
    ['Motivo / Categoria', 'Aguardando NF', 'NF Enviada MTF', 'Recolhidos MTF', 'Total'],
    ...catRows.map(([catName, c]) => [catName, c.pend, c.env, c.rec, c.pend + c.env + c.rec]),
    ['TOTAL POR MOTIVO', pendentes.length, enviadas.length, recolhidos.length, total],
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  const cddSectionTitleRow = 10;
  const cddHeaderRow = 11;
  const cddDataStart = 12;
  const cddTotalRow = cddDataStart + cddRows.length;
  const catSectionTitleRow = cddTotalRow + 2;
  const catHeaderRow = catSectionTitleRow + 1;
  const catDataStart = catHeaderRow + 1;
  const catTotalRow = catDataStart + catRows.length;

  wsSummary['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 4 } },
    { s: { r: cddSectionTitleRow, c: 0 }, e: { r: cddSectionTitleRow, c: 4 } },
    { s: { r: catSectionTitleRow, c: 0 }, e: { r: catSectionTitleRow, c: 4 } },
  ];
  wsSummary['!cols'] = [
    { wch: 34 },
    { wch: 16 },
    { wch: 16 },
    { wch: 46 },
    { wch: 22 },
  ];
  wsSummary['!rows'] = summaryAoa.map((_, idx) => {
    if (idx === 0) return { hpt: 30 };
    if (idx === 1) return { hpt: 20 };
    if (idx === 3 || idx === cddSectionTitleRow || idx === catSectionTitleRow) return { hpt: 22 };
    if (idx === 4 || idx === cddHeaderRow || idx === catHeaderRow) return { hpt: 22 };
    return { hpt: 20 };
  });

  // Style Banner & Section headers
  for (let c = 0; c < 5; c++) {
    wsSummary[XLSX.utils.encode_cell({ r: 0, c })].s = makeBannerStyle('140F5E');
    wsSummary[XLSX.utils.encode_cell({ r: 1, c })].s = makeSubBannerStyle('EEF2FF', '312E81');
    wsSummary[XLSX.utils.encode_cell({ r: 3, c })].s = makeSectionTitleStyle();
    wsSummary[XLSX.utils.encode_cell({ r: 4, c })].s = makeHeaderStyle('1E3A8A');
    wsSummary[XLSX.utils.encode_cell({ r: 8, c })].s = makeTotalRowStyle(c === 1 || c === 2 ? 'center' : 'left');

    wsSummary[XLSX.utils.encode_cell({ r: cddSectionTitleRow, c })].s = makeSectionTitleStyle();
    wsSummary[XLSX.utils.encode_cell({ r: cddHeaderRow, c })].s = makeHeaderStyle('334155');
    wsSummary[XLSX.utils.encode_cell({ r: cddTotalRow, c })].s = makeTotalRowStyle(c >= 1 ? 'center' : 'left');

    wsSummary[XLSX.utils.encode_cell({ r: catSectionTitleRow, c })].s = makeSectionTitleStyle();
    wsSummary[XLSX.utils.encode_cell({ r: catHeaderRow, c })].s = makeHeaderStyle('334155');
    wsSummary[XLSX.utils.encode_cell({ r: catTotalRow, c })].s = makeTotalRowStyle(c >= 1 ? 'center' : 'left');
  }

  // Stage rows color accents
  const stageRowColors = [
    { r: 5, bg: 'FEF3C7', fg: '92400E' },
    { r: 6, bg: 'DBEAFE', fg: '1E40AF' },
    { r: 7, bg: 'D1FAE5', fg: '065F46' },
  ];
  for (const cfg of stageRowColors) {
    for (let c = 0; c < 5; c++) {
      wsSummary[XLSX.utils.encode_cell({ r: cfg.r, c })].s = {
        fill: { fgColor: { rgb: cfg.bg } },
        font: { name: 'Calibri', sz: 10, bold: c <= 2, color: { rgb: cfg.fg } },
        alignment: { vertical: 'center', horizontal: c === 1 || c === 2 ? 'center' : 'left' },
        border: THIN_BORDER,
      };
    }
  }

  // Style CDD rows
  cddRows.forEach((_, idx) => {
    const r = cddDataStart + idx;
    const zebra = idx % 2 === 1;
    for (let c = 0; c < 5; c++) {
      wsSummary[XLSX.utils.encode_cell({ r, c })].s = makeDataCellStyle(
        zebra,
        'F8FAFC',
        c >= 1 ? 'center' : 'left',
        c === 0 || c === 4
      );
    }
  });

  // Style Category rows
  catRows.forEach((_, idx) => {
    const r = catDataStart + idx;
    const zebra = idx % 2 === 1;
    for (let c = 0; c < 5; c++) {
      wsSummary[XLSX.utils.encode_cell({ r, c })].s = makeDataCellStyle(
        zebra,
        'F8FAFC',
        c >= 1 ? 'center' : 'left',
        c === 0 || c === 4
      );
    }
  });

  // Sheet 2: 02 - Aguardando NF
  const wsPendentes = buildStyledStageSheet({
    bannerTitle: `ETAPA 1 — AGUARDANDO NF DE RETORNO (${pendentes.length})`,
    bannerSubtitle: `${companyName} · Equipamentos em Sucata / Retido no Hub / Descarte ainda sem NF enviada para Metalfrio · Gerado em ${dateLabel}`,
    bannerBg: '92400E',
    subBannerBg: 'FEF3C7',
    subBannerFont: '78350F',
    headerBg: 'B45309',
    zebraBg: 'FFFBEB',
    headers: [
      'CDD',
      'RG',
      'Etiqueta',
      'Logomarca',
      'Modelo',
      'Voltagem',
      'Motivo / Categoria',
      'Status Estoque',
      'Condição',
      'Rua / Local',
      'Observação / Marcação',
    ],
    colWidths: [16, 18, 14, 18, 22, 11, 18, 22, 20, 14, 34],
    centerCols: [1, 2, 5, 6, 9],
    textCols: [1, 2],
    rows: pendentes.map((eq) => [
      eq.cdd || '',
      eq.rg || '',
      eq.etiqueta || '',
      eq.logomarca || '',
      eq.modelo || '',
      eq.voltagem || '',
      getReturnCategoryLabel(eq),
      eq.status || '',
      eq.condicao || '',
      eq.rua || '',
      eq.tag_comment || eq.legenda || '',
    ]),
  });

  // Sheet 3: 03 - NF Enviada MTF
  const wsEnviadas = buildStyledStageSheet({
    bannerTitle: `ETAPA 2 — NF DE RETORNO ENVIADA P/ METALFRIO (${enviadas.length})`,
    bannerSubtitle: `${companyName} · Notas de Retorno emitidas/enviadas aguardando coleta da Metalfrio · Gerado em ${dateLabel}`,
    bannerBg: '1E3A8A',
    subBannerBg: 'DBEAFE',
    subBannerFont: '1E3A8A',
    headerBg: '1D4ED8',
    zebraBg: 'EFF6FF',
    headers: [
      'CDD',
      'RG',
      'Etiqueta',
      'Logomarca',
      'Modelo',
      'Motivo / Categoria',
      'Status Estoque',
      'Nº NF Retorno',
      'Data Envio MTF',
      'Chave de Acesso (44 díg.)',
      'PDF',
      'XML',
      'Observação / Lote',
    ],
    colWidths: [16, 18, 14, 18, 22, 18, 20, 16, 15, 48, 8, 8, 34],
    centerCols: [1, 2, 5, 7, 8, 10, 11],
    textCols: [1, 2, 7, 9],
    rows: enviadas.map((eq) => [
      eq.cdd || '',
      eq.rg || '',
      eq.etiqueta || '',
      eq.logomarca || '',
      eq.modelo || '',
      getReturnCategoryLabel(eq),
      eq.status || '',
      eq.nf_retorno_num || 'S/N',
      formatIsoDateBr(eq.nf_retorno_date) || '—',
      eq.nf_retorno_access_key || '',
      eq.nf_retorno_has_pdf ? 'Sim' : 'Não',
      eq.nf_retorno_has_xml ? 'Sim' : 'Não',
      eq.nf_retorno_notes || eq.tag_comment || '',
    ]),
  });

  // Sheet 4: 04 - Recolhidos MTF
  const wsRecolhidos = buildStyledStageSheet({
    bannerTitle: `ETAPA 3 — EQUIPAMENTOS RECOLHIDOS PELA METALFRIO (${recolhidos.length})`,
    bannerSubtitle: `${companyName} · Equipamentos com NF de Retorno e coleta confirmada · Gerado em ${dateLabel}`,
    bannerBg: '065F46',
    subBannerBg: 'D1FAE5',
    subBannerFont: '064E3B',
    headerBg: '047857',
    zebraBg: 'ECFDF5',
    headers: [
      'CDD',
      'RG',
      'Etiqueta',
      'Logomarca',
      'Modelo',
      'Motivo / Categoria',
      'Nº NF Retorno',
      'Chave de Acesso (44 díg.)',
      'Data Envio MTF',
      'Data Recolhimento',
      'Motorista / Romaneio',
      'Baixa no Estoque',
      'Observação',
    ],
    colWidths: [16, 18, 14, 18, 22, 18, 16, 48, 15, 16, 26, 16, 34],
    centerCols: [1, 2, 5, 6, 8, 9, 11],
    textCols: [1, 2, 6, 7],
    rows: recolhidos.map((eq) => [
      eq.cdd || '',
      eq.rg || '',
      eq.etiqueta || '',
      eq.logomarca || '',
      eq.modelo || '',
      getReturnCategoryLabel(eq),
      eq.nf_retorno_num || 'S/N',
      eq.nf_retorno_access_key || '',
      formatIsoDateBr(eq.nf_retorno_date) || '—',
      formatIsoDateBr(eq.nf_retorno_collected_date) || '—',
      eq.nf_retorno_collected_by || '—',
      eq.is_active === 0 ? 'Baixado (Saída)' : 'Ativo no Estoque',
      eq.nf_retorno_collected_notes || eq.nf_retorno_notes || '',
    ]),
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsSummary, '01 - Resumo Geral');
  XLSX.utils.book_append_sheet(wb, wsPendentes, '02 - Aguardando NF');
  XLSX.utils.book_append_sheet(wb, wsEnviadas, '03 - NF Enviada MTF');
  XLSX.utils.book_append_sheet(wb, wsRecolhidos, '04 - Recolhidos MTF');

  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filename = `NF_Retorno_Metalfrio_Etapas_${stamp}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}
