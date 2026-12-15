import ExcelJS from 'exceljs';

export interface JsonSheetSpec {
  name: string;
  rows: Array<Record<string, unknown>>;
  colWidths?: number[];
}

export interface AoaSheetSpec {
  name: string;
  rows: unknown[][];
  colWidths?: number[];
}

export interface ParsedSheetMatrix {
  name: string;
  rows: unknown[][];
}

function sanitizeSheetName(name: string): string {
  const cleaned = String(name || 'Planilha')
    .replace(/[\\/*?:[\]]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || 'Planilha';
}

function downloadWorkbookBuffer(buffer: ArrayBuffer, fileName: string): void {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}

function computeAutoWidths(matrix: unknown[][], explicitWidths?: number[]): number[] {
  const maxCols = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const widths: number[] = [];
  for (let c = 0; c < maxCols; c++) {
    if (explicitWidths && typeof explicitWidths[c] === 'number' && explicitWidths[c] > 0) {
      widths.push(explicitWidths[c]);
      continue;
    }
    let best = 12;
    const sampleLimit = Math.min(matrix.length, 200);
    for (let r = 0; r < sampleLimit; r++) {
      const val = matrix[r]?.[c];
      const len = val === null || val === undefined ? 0 : String(val).length;
      if (len + 3 > best) best = Math.min(48, len + 3);
    }
    widths.push(best);
  }
  return widths;
}

export async function exportAoaSheetsToXlsx(sheets: AoaSheetSpec[], fileName: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const usedNames = new Set<string>();

  for (const spec of sheets) {
    let baseName = sanitizeSheetName(spec.name);
    let uniqueName = baseName;
    let suffix = 2;
    while (usedNames.has(uniqueName.toLowerCase())) {
      uniqueName = sanitizeSheetName(`${baseName.slice(0, 27)}_${suffix++}`);
    }
    usedNames.add(uniqueName.toLowerCase());

    const ws = wb.addWorksheet(uniqueName);
    const matrix = Array.isArray(spec.rows) ? spec.rows : [];
    for (const row of matrix) {
      ws.addRow(Array.isArray(row) ? row.map((v) => (v === undefined ? '' : v)) : []);
    }

    if (matrix.length > 0) {
      const headerRow = ws.getRow(1);
      headerRow.font = { bold: true };
    }

    const widths = computeAutoWidths(matrix, spec.colWidths);
    widths.forEach((w, idx) => {
      ws.getColumn(idx + 1).width = w;
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer as ArrayBuffer, fileName);
}

export async function exportJsonSheetsToXlsx(sheets: JsonSheetSpec[], fileName: string): Promise<void> {
  const aoaSheets: AoaSheetSpec[] = sheets.map((spec) => {
    const rows = Array.isArray(spec.rows) ? spec.rows : [];
    const keyOrder: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      for (const key of Object.keys(row)) {
        if (!seen.has(key)) {
          seen.add(key);
          keyOrder.push(key);
        }
      }
    }
    const matrix: unknown[][] = [];
    if (keyOrder.length > 0) {
      matrix.push(keyOrder);
      for (const row of rows) {
        matrix.push(keyOrder.map((k) => (row && row[k] !== undefined && row[k] !== null ? row[k] : '')));
      }
    }
    return {
      name: spec.name,
      rows: matrix,
      colWidths: spec.colWidths,
    };
  });
  await exportAoaSheetsToXlsx(aoaSheets, fileName);
}

export async function exportJsonToXlsx(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  fileName: string,
  colWidths?: number[]
): Promise<void> {
  await exportJsonSheetsToXlsx([{ name: sheetName, rows, colWidths }], fileName);
}

function unwrapExcelJsCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'object') {
    const obj = value as unknown as Record<string, unknown>;
    if ('result' in obj) {
      return unwrapExcelJsCellValue(obj.result as ExcelJS.CellValue);
    }
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown })?.text ?? '')).join('');
    }
    if (typeof obj.text === 'string') {
      return obj.text;
    }
    if ('error' in obj) {
      return '';
    }
  }
  return String(value);
}

function parseDelimitedText(text: string): unknown[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c !== '')) rows.push(currentRow);

  return rows;
}

export async function readSpreadsheetSheets(
  buffer: ArrayBuffer,
  fileName = ''
): Promise<ParsedSheetMatrix[]> {
  const bytes = new Uint8Array(buffer);
  const lowerName = fileName.toLowerCase();

  // Check legacy binary .xls (OLE2 compound file signature)
  const isOle2 =
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;
  if (isOle2) {
    throw new Error(
      'Arquivo .xls antigo detectado. Abra no Excel, salve como .xlsx (Pasta de Trabalho do Excel) ou .csv e importe novamente.'
    );
  }

  const isZipXlsx =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);

  if (!isZipXlsx || lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('iso-8859-1').decode(bytes);
    }
    return [{ name: 'CSV', rows: parseDelimitedText(text) }];
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const sheets: ParsedSheetMatrix[] = [];
  wb.eachSheet((ws) => {
    const matrix: unknown[][] = [];
    const colCount = Math.max(ws.actualColumnCount, ws.columnCount || 0);
    ws.eachRow({ includeEmpty: false }, (row) => {
      const arr: unknown[] = [];
      const rowColCount = Math.max(colCount, row.cellCount);
      for (let c = 1; c <= rowColCount; c++) {
        arr.push(unwrapExcelJsCellValue(row.getCell(c).value));
      }
      matrix.push(arr);
    });
    sheets.push({ name: ws.name, rows: matrix });
  });

  return sheets;
}
