import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import {
  DEFAULT_CHECKLIST_PDF_CONFIG,
  type AppConfig,
  type ChecklistPdfConfig,
  type ChecklistPdfData,
  type ServiceOrder,
  type SucataMotivo,
  formatDateDDMMYYYY,
} from '../types';
import type { StockMaintenanceEquipment } from './networkSync';

export const AMBEV_CHECKLIST_PDF_PATH = '/assets/aistudio/Checklist_Ambev_CO_0b934630.pdf';

export interface ChecklistRowSpec {
  partName: string;
  ptos: number;
  y: number;
  section: 'ESTETICA' | 'MANUTENCAO' | 'OUTROS';
}

export const AMBEV_CHECKLIST_ROWS: ChecklistRowSpec[] = [
  // ESTÉTICA (18 linhas)
  { partName: 'ADESIVOS / LOGOMARCA', ptos: 66, y: 706.8, section: 'ESTETICA' },
  { partName: 'BACKLIGTH / TESTEIRA (POR ITEM) - MTF', ptos: 31, y: 696.48, section: 'ESTETICA' },
  { partName: 'DISPLAY - MTF', ptos: 67, y: 686.16, section: 'ESTETICA' },
  { partName: 'GRADES (POR UNIDADE)', ptos: 79, y: 675.84, section: 'ESTETICA' },
  { partName: 'ILUMINAÇÃO / LED (POR ITEM)', ptos: 52, y: 665.52, section: 'ESTETICA' },
  { partName: 'PÉ NIVELADOR DO GABINETE (Por item)', ptos: 10, y: 655.2, section: 'ESTETICA' },
  { partName: 'PINTURA DO TANQUE', ptos: 68, y: 644.88, section: 'ESTETICA' },
  { partName: 'PINTURA DO GABINETE', ptos: 108, y: 634.56, section: 'ESTETICA' },
  { partName: 'PROTETOR DO MICRO DA BANDEJA - MTF', ptos: 15, y: 624.24, section: 'ESTETICA' },
  { partName: 'PUXADOR', ptos: 16, y: 613.92, section: 'ESTETICA' },
  { partName: 'MOLDURA VISOR (Por item)', ptos: 16, y: 603.6, section: 'ESTETICA' },
  { partName: 'SUPORTE (Por item)', ptos: 18, y: 593.28, section: 'ESTETICA' },
  { partName: 'TAMPA DA PORTA (Por item) - MTF', ptos: 10, y: 582.96, section: 'ESTETICA' },
  { partName: 'TAMPA CANALETA', ptos: 15, y: 572.64, section: 'ESTETICA' },
  { partName: 'TAMPA DO BACKLIGHT - MTF (Por item)', ptos: 27, y: 562.32, section: 'ESTETICA' },
  { partName: 'TAMPA DO BACKLIGHT OUTRAS MARCAS (Por item)', ptos: 87, y: 552.0, section: 'ESTETICA' },
  { partName: 'VENEZIANA - OUTRAS MARCAS (Por item)', ptos: 230, y: 541.68, section: 'ESTETICA' },
  { partName: 'VENEZIANA - MTF (Por Item)', ptos: 43, y: 531.36, section: 'ESTETICA' },

  // MANUTENÇÃO (28 linhas)
  { partName: 'BANDEJA', ptos: 102, y: 520.56, section: 'MANUTENCAO' },
  { partName: 'BARRA DE TORÇÃO / MOLA DA PORTA - MTF', ptos: 32, y: 509.4, section: 'MANUTENCAO' },
  { partName: 'CAPACITOR / ELÉTRICOS DO COMPRESSOR', ptos: 28, y: 498.24, section: 'MANUTENCAO' },
  { partName: 'CHICOTE DO GABINETE / SENSOR', ptos: 90, y: 487.08, section: 'MANUTENCAO' },
  { partName: 'COLETOR', ptos: 11, y: 475.92, section: 'MANUTENCAO' },
  { partName: 'COMPRESSOR - VN', ptos: 656, y: 464.76, section: 'MANUTENCAO' },
  { partName: 'CONDENSADOR', ptos: 103, y: 453.6, section: 'MANUTENCAO' },
  { partName: 'COMPRESSOR - VB', ptos: 546, y: 442.44, section: 'MANUTENCAO' },
  { partName: 'CONTROLADOR', ptos: 179, y: 431.28, section: 'MANUTENCAO' },
  { partName: 'EVAPORADOR', ptos: 403, y: 420.12, section: 'MANUTENCAO' },
  { partName: 'FILTRO SECADOR E REOPERAÇÃO (GÁS)', ptos: 28, y: 408.96, section: 'MANUTENCAO' },
  { partName: 'FONTE', ptos: 66, y: 397.8, section: 'MANUTENCAO' },
  { partName: 'GAXETA', ptos: 51, y: 386.64, section: 'MANUTENCAO' },
  { partName: 'HELICE', ptos: 16, y: 375.48, section: 'MANUTENCAO' },
  { partName: 'INTERRUPTOR DE PORTA', ptos: 15, y: 364.32, section: 'MANUTENCAO' },
  { partName: 'LINHA DE SUCÇÃO', ptos: 119, y: 353.16, section: 'MANUTENCAO' },
  { partName: 'MANGUEIRA', ptos: 35, y: 342.0, section: 'MANUTENCAO' },
  { partName: 'MICROMOTOR (MECANICO)', ptos: 102, y: 330.84, section: 'MANUTENCAO' },
  { partName: 'MODULO DO CONTROLADOR', ptos: 118, y: 319.68, section: 'MANUTENCAO' },
  { partName: 'PLAST PLUGUE / CABO DE FORÇA', ptos: 23, y: 308.52, section: 'MANUTENCAO' },
  { partName: 'RELE PROTETOR DO COMPRESSOR', ptos: 16, y: 297.36, section: 'MANUTENCAO' },
  { partName: 'RESISTÊNCIA', ptos: 51, y: 286.2, section: 'MANUTENCAO' },
  { partName: 'SENSOR (Por item)', ptos: 28, y: 275.04, section: 'MANUTENCAO' },
  { partName: 'SERPENTINA', ptos: 83, y: 263.88, section: 'MANUTENCAO' },
  { partName: 'TERMOSTATO', ptos: 51, y: 252.72, section: 'MANUTENCAO' },
  { partName: 'TUBO', ptos: 14, y: 241.56, section: 'MANUTENCAO' },
  { partName: 'DOBRADIÇA (Por item)', ptos: 39, y: 230.4, section: 'MANUTENCAO' },
  { partName: 'VALVULA SCHRADER', ptos: 14, y: 219.72, section: 'MANUTENCAO' },

  // OUTROS (1 linha)
  { partName: 'HIGIENIZAÇÃO SEM TROCA DE PEÇAS', ptos: 89, y: 202.92, section: 'OUTROS' },
];

export const SUCATA_COORDS: Record<SucataMotivo, { x: number; y: number }> = {
  ESTRUTURA: { x: 162.66, y: 183.0 },
  CARENAGEM: { x: 162.66, y: 165.0 },
  'MODELO OBSOLETO': { x: 162.66, y: 146.5 },
};

export function normalizePartKey(val: string): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

export function sanitizeWinAnsi(input: string): string {
  return String(input || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2192/g, '->')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export interface ComputedChecklistSummary {
  matchedRows: Array<{
    spec: ChecklistRowSpec;
    qty: number;
    tt: number;
    obs: string;
  }>;
  unmatchedParts: string[];
  esteticaPontos: number;
  manutencaoPontos: number;
  outrosPontos: number;
  totalPontos: number;
  isSucataOrder: boolean;
}

export function computeChecklistSummary(order: ServiceOrder): ComputedChecklistSummary {
  const rowByNorm = new Map<string, ChecklistRowSpec>();
  for (const r of AMBEV_CHECKLIST_ROWS) {
    rowByNorm.set(normalizePartKey(r.partName), r);
  }

  const selected = order.pecasSelecionadas || [];
  const qtyMap = order.pecasQuantidades || {};
  const obsMap = order.pecasObservacoesMapa || {};

  const matchedRows: ComputedChecklistSummary['matchedRows'] = [];
  const unmatchedParts: string[] = [];
  let esteticaPontos = 0;
  let manutencaoPontos = 0;
  let outrosPontos = 0;
  let isSucataOrder =
    (order.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
    (order.situacaoAtual || '').toUpperCase().includes('SUCATA') ||
    (Array.isArray(order.checklistPdfData?.sucataMotivos) &&
      order.checklistPdfData!.sucataMotivos!.length > 0);

  const seenSpecs = new Set<string>();
  for (const part of selected) {
    const norm = normalizePartKey(part);
    if (norm.includes('SUCATA')) {
      isSucataOrder = true;
      continue;
    }
    const spec = rowByNorm.get(norm);
    if (!spec) {
      if (part.trim()) unmatchedParts.push(part.trim());
      continue;
    }
    if (seenSpecs.has(spec.partName)) continue;
    seenSpecs.add(spec.partName);

    const qty = Math.max(1, Number(qtyMap[part] ?? qtyMap[spec.partName] ?? 1) || 1);
    const tt = spec.ptos * qty;
    const obs = String(obsMap[part] ?? obsMap[spec.partName] ?? '').trim();

    matchedRows.push({ spec, qty, tt, obs });
    if (spec.section === 'ESTETICA') esteticaPontos += tt;
    else if (spec.section === 'MANUTENCAO') manutencaoPontos += tt;
    else outrosPontos += tt;
  }

  return {
    matchedRows,
    unmatchedParts,
    esteticaPontos,
    manutencaoPontos,
    outrosPontos,
    totalPontos: esteticaPontos + manutencaoPontos + outrosPontos,
    isSucataOrder,
  };
}

function fitAndDrawText(
  page: ReturnType<PDFDocument['getPage']>,
  font: PDFFont,
  rawText: string,
  opts: {
    x: number;
    y: number;
    maxWidth?: number;
    size?: number;
    minSize?: number;
    align?: 'left' | 'center' | 'right';
    color?: ReturnType<typeof rgb>;
  }
) {
  const text = sanitizeWinAnsi(rawText).trim();
  if (!text) return;
  const maxWidth = opts.maxWidth ?? 200;
  let size = opts.size ?? 8.5;
  const minSize = opts.minSize ?? 5.5;

  let width = font.widthOfTextAtSize(text, size);
  while (width > maxWidth && size > minSize) {
    size -= 0.4;
    width = font.widthOfTextAtSize(text, size);
  }

  let output = text;
  if (width > maxWidth) {
    while (output.length > 3 && font.widthOfTextAtSize(`${output}...`, size) > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}...`;
    width = font.widthOfTextAtSize(output, size);
  }

  let drawX = opts.x;
  if (opts.align === 'center') {
    drawX = opts.x - width / 2;
  } else if (opts.align === 'right') {
    drawX = opts.x - width;
  }

  page.drawText(output, {
    x: drawX,
    y: opts.y,
    size,
    font,
    color: opts.color ?? rgb(0.05, 0.08, 0.14),
  });
}

export interface GenerateChecklistPdfOptions {
  order: ServiceOrder;
  config?: Partial<AppConfig>;
  stockEquipment?: Partial<StockMaintenanceEquipment> | null;
  overrides?: ChecklistPdfData;
  templateBytes?: Uint8Array;
}

export async function generateFilledAmbevChecklistPdf({
  order,
  config,
  stockEquipment,
  overrides,
  templateBytes,
}: GenerateChecklistPdfOptions): Promise<{ bytes: Uint8Array; fileName: string; summary: ComputedChecklistSummary }> {
  const pdfCfg: ChecklistPdfConfig = {
    ...DEFAULT_CHECKLIST_PDF_CONFIG,
    ...(config?.checklistPdfConfig || {}),
  };
  const perOrder: ChecklistPdfData = {
    ...(order.checklistPdfData || {}),
    ...(overrides || {}),
  };

  let rawTemplate: ArrayBuffer | Uint8Array;
  if (templateBytes) {
    rawTemplate = templateBytes;
  } else {
    const resp = await fetch(AMBEV_CHECKLIST_PDF_PATH);
    if (!resp.ok) {
      throw new Error('Não foi possível carregar o modelo PDF do Checklist Ambev.');
    }
    rawTemplate = await resp.arrayBuffer();
  }

  const pdfDoc = await PDFDocument.load(rawTemplate);
  const page = pdfDoc.getPage(0);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const summary = computeChecklistSummary(order);
  const deixarEmBranco =
    perOrder.deixarTotaisEmBranco !== undefined
      ? Boolean(perOrder.deixarTotaisEmBranco)
      : Boolean(pdfCfg.deixarTotaisEmBrancoPadrao);

  // 1. Cabeçalho (Unidade = REFRIMAXX por padrão; NUNCA usar CDD)
  const unidadeText =
    (perOrder.unidadeResponsavel ?? pdfCfg.unidadeResponsavel ?? 'REFRIMAXX').trim() || 'REFRIMAXX';
  const patrimonioText = String(perOrder.patrimonio ?? stockEquipment?.patrimonio ?? '').trim();
  const modeloText = String(order.modelo || stockEquipment?.modelo || '').trim();
  const rgText = String(order.rg || stockEquipment?.rg || '').trim();
  const fabricanteText = String(
    (perOrder.fabricante || '').trim() || (pdfCfg.fabricanteDefault || '').trim()
  ).trim();
  const logomarcaText = String(order.marca || stockEquipment?.logomarca || '').trim();
  const tipoPortaText = String(
    (perOrder.tipoPorta || '').trim() || (pdfCfg.tipoPortaDefault || '').trim()
  ).trim();
  const voltagemText = String(perOrder.voltagem ?? stockEquipment?.voltagem ?? '').trim();
  const staOficinaText = String(
    (perOrder.staOficina || '').trim() ||
      (pdfCfg.staOficinaDefault || '').trim() ||
      (stockEquipment?.sta || '').trim()
  ).trim();

  // Unidade responsável pelo equipamento
  fitAndDrawText(page, fontBold, unidadeText, {
    x: 208,
    y: 794.0,
    maxWidth: 236,
    size: 9,
  });

  // Linha 1 de caixas (y ~ 764.8)
  fitAndDrawText(page, fontBold, patrimonioText, {
    x: 107.1,
    y: 764.8,
    maxWidth: 132,
    size: 8.5,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, modeloText, {
    x: 264.5,
    y: 764.8,
    maxWidth: 168,
    size: 8.5,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, rgText, {
    x: 454.5,
    y: 764.8,
    maxWidth: 196,
    size: 9,
    align: 'center',
  });

  // Linha 2 de caixas (y ~ 739.5)
  fitAndDrawText(page, fontBold, fabricanteText, {
    x: 65.0,
    y: 739.5,
    maxWidth: 50,
    size: 8,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, logomarcaText, {
    x: 134.5,
    y: 739.5,
    maxWidth: 78,
    size: 8,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, tipoPortaText, {
    x: 264.5,
    y: 739.5,
    maxWidth: 168,
    size: 8,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, voltagemText, {
    x: 401.6,
    y: 739.5,
    maxWidth: 92,
    size: 8.5,
    align: 'center',
  });
  fitAndDrawText(page, fontBold, staOficinaText, {
    x: 503.8,
    y: 739.5,
    maxWidth: 100,
    size: 8,
    align: 'center',
  });

  // 2. Linhas de Peças (QTD e Observações por peça; coluna TT permanece em branco)
  for (const item of summary.matchedRows) {
    fitAndDrawText(page, fontBold, String(item.qty), {
      x: 134.58,
      y: item.spec.y,
      maxWidth: 24,
      size: 7.5,
      align: 'center',
    });

    if (item.obs) {
      fitAndDrawText(page, fontRegular, item.obs, {
        x: 356,
        y: item.spec.y,
        maxWidth: 196,
        size: 6.8,
      });
    }
  }

  // Observação geral (temperatura, observações de peças/OS e itens extras — sem Parecer Técnico)
  const generalObs = String(
    perOrder.observacaoGeralLinha ??
      [
        order.temperaturaFinal ? `Temp: ${order.temperaturaFinal}` : '',
        order.pecasObservacao ? order.pecasObservacao : '',
        order.observacoes ? order.observacoes : '',
        summary.unmatchedParts.length > 0 ? `Outras peças: ${summary.unmatchedParts.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join(' | ')
  ).trim();

  if (generalObs) {
    // Escreve na primeira linha de observações disponível ou na linha de Higienização se ocupada
    const firstMatchedY = new Set(summary.matchedRows.filter((r) => Boolean(r.obs)).map((r) => r.spec.y));
    const candidateYs = [706.8, 696.48, 202.92];
    const targetObsY = candidateYs.find((cy) => !firstMatchedY.has(cy)) ?? 202.92;
    const obsChunks: string[] = [];
    let rest = sanitizeWinAnsi(generalObs);
    while (rest.length > 0 && obsChunks.length < 3) {
      obsChunks.push(rest.slice(0, 56));
      rest = rest.slice(56);
    }
    obsChunks.forEach((chunk, idx) => {
      const cy = targetObsY === 202.92 ? 202.92 : targetObsY - idx * 10.32;
      if (!firstMatchedY.has(cy) || idx === 0) {
        fitAndDrawText(page, fontRegular, chunk, {
          x: 356,
          y: cy,
          maxWidth: 196,
          size: 6.5,
        });
      }
    });
  }

  // 3. Subtotais na coluna SOMA PONTOS (somente quando não deixar em branco)
  if (!deixarEmBranco) {
    if (summary.esteticaPontos > 0) {
      fitAndDrawText(page, fontBold, String(summary.esteticaPontos), {
        x: 72.66,
        y: 618,
        maxWidth: 36,
        size: 8.5,
        align: 'center',
      });
    }
    if (summary.manutencaoPontos > 0) {
      fitAndDrawText(page, fontBold, String(summary.manutencaoPontos), {
        x: 72.66,
        y: 358,
        maxWidth: 36,
        size: 8.5,
        align: 'center',
      });
    }
    if (summary.outrosPontos > 0) {
      fitAndDrawText(page, fontBold, String(summary.outrosPontos), {
        x: 72.66,
        y: 202.92,
        maxWidth: 36,
        size: 8.5,
        align: 'center',
      });
    }
  }

  // 4. Motivos de SUCATA ([X] nas caixinhas ESTRUTURA / CARENAGEM / MODELO OBSOLETO)
  const sucataList: SucataMotivo[] = Array.isArray(perOrder.sucataMotivos)
    ? perOrder.sucataMotivos
    : [];
  for (const motivo of sucataList) {
    const coord = SUCATA_COORDS[motivo];
    if (coord) {
      fitAndDrawText(page, fontBold, 'X', {
        x: coord.x,
        y: coord.y,
        maxWidth: 20,
        size: 10,
        align: 'center',
      });
    }
  }

  // 5. Caixas do rodapé esquerdo (Soma, Porta/Carenagem, Mão de Obra, TT)
  if (!deixarEmBranco) {
    const somaDisplay = String(
      perOrder.somaManual !== undefined && perOrder.somaManual !== ''
        ? perOrder.somaManual
        : summary.totalPontos > 0
        ? String(summary.totalPontos)
        : ''
    ).trim();
    const portaDisplay = String(
      perOrder.portaOuCarenagem ?? pdfCfg.portaOuCarenagemPadrao ?? ''
    ).trim();
    const maoDeObraDisplay = String(
      perOrder.maoDeObra ?? pdfCfg.maoDeObraPadrao ?? ''
    ).trim();
    const ttDisplay = String(perOrder.ttManual ?? '').trim();

    if (somaDisplay) {
      fitAndDrawText(page, fontBold, somaDisplay, {
        x: 72.6,
        y: 127.6,
        maxWidth: 34,
        size: 8.5,
        align: 'center',
      });
    }
    if (portaDisplay) {
      fitAndDrawText(page, fontBold, portaDisplay, {
        x: 72.6,
        y: 112.4,
        maxWidth: 34,
        size: 8,
        align: 'center',
      });
    }
    if (maoDeObraDisplay) {
      fitAndDrawText(page, fontBold, maoDeObraDisplay, {
        x: 72.6,
        y: 97.2,
        maxWidth: 34,
        size: 8,
        align: 'center',
      });
    }
    if (ttDisplay) {
      fitAndDrawText(page, fontBold, ttDisplay, {
        x: 72.6,
        y: 81.9,
        maxWidth: 34,
        size: 8.5,
        align: 'center',
      });
    }
  }

  // 6. Caixinha RECAP [X]
  const shouldMarkRecap =
    perOrder.recapMarcado !== undefined
      ? Boolean(perOrder.recapMarcado)
      : Boolean(
          ((order.statusOS || '').toUpperCase().includes('RECAP') ||
            (order.parecerTecnico || '').toUpperCase().includes('RECAP')) &&
            !summary.isSucataOrder
        );
  if (shouldMarkRecap) {
    fitAndDrawText(page, fontBold, 'X', {
      x: 61.7,
      y: 36.2,
      maxWidth: 14,
      size: 10,
      align: 'center',
    });
  }

  // 7. Data da Avaliação (______ / ______ / _________) + Nome técnico Avaliador / Visto
  const formattedDate = formatDateDDMMYYYY(
    perOrder.dataAvaliacaoPdf || order.dataAvaliacao || new Date().toISOString().slice(0, 10)
  );
  const dateParts = formattedDate.split('/');
  if (dateParts.length === 3) {
    fitAndDrawText(page, fontBold, dateParts[0], { x: 130, y: 19.8, maxWidth: 24, size: 8.5, align: 'center' });
    fitAndDrawText(page, fontBold, dateParts[1], { x: 164, y: 19.8, maxWidth: 24, size: 8.5, align: 'center' });
    fitAndDrawText(page, fontBold, dateParts[2], { x: 204, y: 19.8, maxWidth: 40, size: 8.5, align: 'center' });
  }

  const techName = String(
    (perOrder.tecnicoAvaliador || '').trim() ||
      (order.tecnicoResponsavel || '').trim() ||
      (order.avaliadoPor || '').trim() ||
      (order.lastTouchedBy || '').trim() ||
      (pdfCfg.tecnicoAvaliadorDefault || '').trim()
  ).trim();
  if (techName) {
    fitAndDrawText(page, fontBold, techName, {
      x: 368,
      y: 19.8,
      maxWidth: 185,
      size: 8.5,
    });
  }

  const bytes = await pdfDoc.save();
  const safeOs = (order.osOrcamento || order.osReprocesso || order.id || 'OS').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeRg = (order.rg || 'SEM_RG').replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `Checklist_Ambev_${safeOs}_${safeRg}.pdf`;
  return { bytes, fileName, summary };
}
