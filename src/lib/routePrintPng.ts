import type { LogisticsRoute } from '../types';

export function normalizeRouteContrato(raw?: string | null): 'AMBEV' | 'LABASQUE' {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'LABASQUE' || s.includes('LABASQ')) return 'LABASQUE';
  return 'AMBEV';
}

export function isLabasqueRoute(route?: { contrato?: string | null } | null): boolean {
  return normalizeRouteContrato(route?.contrato) === 'LABASQUE';
}

export function filterAmbevOnlyRoutes<T extends { contrato?: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => !isLabasqueRoute(r));
}

export const ROUTE_PRINT_COLUMNS: Array<{
  key: keyof Pick<
    LogisticsRoute,
    | 'previsao'
    | 'num_chamado'
    | 'canal'
    | 'mov'
    | 'cliente'
    | 'cod_pdv'
    | 'setor'
    | 'prod'
    | 'descricao'
    | 'cidade_bairro'
  >;
  label: string;
  width: number;
  align?: 'left' | 'center';
}> = [
  { key: 'previsao', label: 'PREVISÃO', width: 92, align: 'center' },
  { key: 'num_chamado', label: 'Nº CHAMADO', width: 108, align: 'center' },
  { key: 'canal', label: 'CANAL', width: 68, align: 'center' },
  { key: 'mov', label: 'MOV.', width: 52, align: 'center' },
  { key: 'cliente', label: 'CLIENTE', width: 250, align: 'left' },
  { key: 'cod_pdv', label: 'COD. PDV', width: 92, align: 'center' },
  { key: 'setor', label: 'SETOR', width: 72, align: 'center' },
  { key: 'prod', label: 'PROD.', width: 108, align: 'center' },
  { key: 'descricao', label: 'DESCRIÇÃO', width: 228, align: 'left' },
  { key: 'cidade_bairro', label: 'CIDADE/BAIRRO', width: 212, align: 'left' },
];

function formatDateBrCell(iso: string): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/**
 * Alternates White (false) and Light Blue (true) per row,
 * while guaranteeing that rows with the same non-empty COD. PDV share the EXACT same color.
 */
export function computeRouteRowBandFlags(rows: LogisticsRoute[]): boolean[] {
  const flags: boolean[] = [];
  const pdvBandMap = new Map<string, boolean>();
  let currentBlue = false;
  let prevPdv = '';

  for (let i = 0; i < rows.length; i++) {
    const pdv = (rows[i].cod_pdv || '').trim().toUpperCase();
    if (i === 0) {
      currentBlue = false;
    } else if (pdv && pdv === prevPdv) {
      // Adjacent row with same PDV code -> keep exact same color
    } else if (pdv && pdvBandMap.has(pdv)) {
      // Same PDV code elsewhere in the list -> keep consistent color
      currentBlue = pdvBandMap.get(pdv)!;
    } else {
      currentBlue = !currentBlue;
    }

    if (pdv && !pdvBandMap.has(pdv)) {
      pdvBandMap.set(pdv, currentBlue);
    }
    flags.push(currentBlue);
    prevPdv = pdv;
  }

  return flags;
}

/** Wrap text cleanly inside a Canvas cell width */
function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] {
  const clean = (text || '—').trim() || '—';
  if (ctx.measureText(clean).width <= maxWidth) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  const lastIdx = Math.min(lines.length, maxLines) - 1;
  const trimmed = lines.slice(0, maxLines);
  let last = trimmed[lastIdx] || '';
  while (last.length > 3 && ctx.measureText(last).width > maxWidth) {
    last = `${last.slice(0, -2)}…`;
  }
  trimmed[lastIdx] = last;
  return trimmed;
}

/**
 * Generate a pure, crisp 2x retina PNG of ONLY the 10-column Ambev Daily Route table.
 * ZERO top banner/title, ZERO footer/date/program name.
 * LABASQUE items are NEVER included in automated PNG prints.
 * Alternating White (#FFFFFF) and Light Blue (#DBEAFE) keeping same color for identical COD. PDV.
 */
export async function renderAmbevPrintPngBlob(rows: LogisticsRoute[]): Promise<Blob> {
  const ambevRows = filterAmbevOnlyRoutes(rows);
  if (rows.length > 0 && ambevRows.length === 0) {
    throw new Error('Nenhum chamado AMBEV disponível para gerar o Print PNG (itens LABASQUE não entram no print).');
  }

  const scale = 2;
  const tableHeaderH = 34;
  const totalTableW = ROUTE_PRINT_COLUMNS.reduce((acc, c) => acc + c.width, 0);
  const canvasW = totalTableW;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = '500 12px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';

  const bandFlags = computeRouteRowBandFlags(ambevRows);
  const rowLayouts = ambevRows.map((row, idx) => {
    const cellLines = ROUTE_PRINT_COLUMNS.map((col) => {
      const rawVal = col.key === 'previsao' ? formatDateBrCell(row.previsao) : String(row[col.key] || '');
      return wrapCanvasText(mCtx, rawVal || '—', col.width - 14, 2);
    });
    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    const height = maxLines === 1 ? 30 : 44;
    return { row, cellLines, height, isBlue: bandFlags[idx] };
  });

  const bodyH = Math.max(48, rowLayouts.reduce((acc, r) => acc + r.height, 0));
  const canvasH = tableHeaderH + bodyH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW * scale;
  canvas.height = canvasH * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Clean White Base
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Table Column Header Row ONLY (No title banner above)
  let curY = 0;
  ctx.fillStyle = '#1E3A8A';
  ctx.fillRect(0, curY, totalTableW, tableHeaderH);

  let curX = 0;
  ctx.font = '700 11px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  for (const col of ROUTE_PRINT_COLUMNS) {
    ctx.textAlign = col.align === 'center' ? 'center' : 'left';
    const tx = col.align === 'center' ? curX + col.width / 2 : curX + 7;
    ctx.fillText(col.label, tx, curY + tableHeaderH / 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(curX + col.width, curY);
    ctx.lineTo(curX + col.width, curY + tableHeaderH);
    ctx.stroke();
    curX += col.width;
  }

  curY += tableHeaderH;

  // Table Rows with White / Light Blue PDV grouping
  if (rowLayouts.length === 0) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, curY, totalTableW, 48);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 12px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Nenhum chamado selecionado.', totalTableW / 2, curY + 24);
    curY += 48;
  } else {
    rowLayouts.forEach((item) => {
      ctx.fillStyle = item.isBlue ? '#DBEAFE' : '#FFFFFF';
      ctx.fillRect(0, curY, totalTableW, item.height);

      let cellX = 0;
      item.cellLines.forEach((lines, cIdx) => {
        const col = ROUTE_PRINT_COLUMNS[cIdx];
        const isMov = col.key === 'mov';
        const isBold = col.key === 'num_chamado' || col.key === 'cod_pdv' || isMov || col.key === 'canal';

        ctx.font = `${isBold ? '700' : '500'} 11.5px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
        if (isMov) {
          const mv = (item.row.mov || '').toUpperCase();
          ctx.fillStyle = mv === 'R' ? '#B45309' : '#047857';
        } else if (col.key === 'cod_pdv' || col.key === 'num_chamado') {
          ctx.fillStyle = '#0F172A';
        } else {
          ctx.fillStyle = '#1E293B';
        }

        ctx.textAlign = col.align === 'center' ? 'center' : 'left';
        const tx = col.align === 'center' ? cellX + col.width / 2 : cellX + 7;

        if (lines.length === 1) {
          ctx.fillText(lines[0], tx, curY + item.height / 2);
        } else {
          ctx.fillText(lines[0], tx, curY + 14);
          ctx.fillText(lines[1], tx, curY + 30);
        }

        // Cell right border
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cellX + col.width, curY);
        ctx.lineTo(cellX + col.width, curY + item.height);
        ctx.stroke();

        cellX += col.width;
      });

      // Row bottom border
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, curY + item.height);
      ctx.lineTo(totalTableW, curY + item.height);
      ctx.stroke();

      curY += item.height;
    });
  }

  // Crisp outer table frame (no footer below)
  ctx.strokeStyle = '#1E3A8A';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, totalTableW - 1.5, curY - 1.5);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Falha ao gerar imagem PNG da rota.'));
    }, 'image/png');
  });
}

export async function copyOrShareRoutePrintPng(
  rows: LogisticsRoute[],
  fileSuffix: string
): Promise<'copied' | 'shared' | 'downloaded'> {
  const ambevRows = filterAmbevOnlyRoutes(rows);
  if (ambevRows.length === 0) {
    throw new Error('Nenhum chamado AMBEV disponível para gerar o Print PNG (itens LABASQUE não entram no print).');
  }
  const blob = await renderAmbevPrintPngBlob(ambevRows);
  const filename = `Rota_Ambev_${fileSuffix}.png`;

  if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // Fall through to native share or PNG download (e.g. mobile / HTTP LAN context)
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const navWithCanShare = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };
      if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Rota ${fileSuffix}` });
        return 'shared';
      }
    } catch (err) {
      // If user dismissed share sheet, do not force download; otherwise fall back to download
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return 'downloaded';
}
