import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import { syncEquipmentCatalogs } from './db.ts';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export interface ParsedLogSmartRow {
  rg: string;
  cdd: string;
  logomarca: string;
  modelo: string;
  etiqueta: string;
  status: string;
  condicao: string;
  sta: string;
  data_estoque: string;
  hu: string;
  contrato: string;
  nf: string;
  os: string;
  descricao: string;
  endereco: string;
  quantidade: number;
  reservado: number;
  saldo: number;
  data_fabricacao: string;
  patrimonio: string;
  voltagem: string;
  legenda: string;
  cliente_nacional: string;
  canal: string;
  conectividade: string;
  raw: Record<string, string | number>;
}

const COMPARABLE_FIELDS: Array<{ field: keyof ParsedLogSmartRow; label: string }> = [
  { field: 'cdd', label: 'CDD' },
  { field: 'rg', label: 'RG' },
  { field: 'logomarca', label: 'Logomarca' },
  { field: 'modelo', label: 'Modelo' },
  { field: 'etiqueta', label: 'Etiqueta' },
  { field: 'status', label: 'Status' },
  { field: 'condicao', label: 'Condição' },
  { field: 'sta', label: 'STA' },
  { field: 'data_estoque', label: 'Data Estoque' },
  { field: 'hu', label: 'HU' },
  { field: 'contrato', label: 'Contrato' },
  { field: 'nf', label: 'NF' },
  { field: 'os', label: 'OS' },
  { field: 'descricao', label: 'Descrição' },
  { field: 'endereco', label: 'Endereço' },
  { field: 'quantidade', label: 'Quantidade' },
  { field: 'reservado', label: 'Reservado' },
  { field: 'saldo', label: 'Saldo' },
  { field: 'data_fabricacao', label: 'Data Fabricação' },
  { field: 'patrimonio', label: 'Patrimônio' },
  { field: 'voltagem', label: 'Voltagem' },
  { field: 'legenda', label: 'Legenda' },
  { field: 'cliente_nacional', label: 'Cliente Nacional' },
  { field: 'canal', label: 'Canal' },
  { field: 'conectividade', label: 'Conectividade' },
];

function normalizeHeaderKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_TO_FIELD: Record<string, keyof ParsedLogSmartRow> = {
  sta: 'sta',
  cdd: 'cdd',
  dataestoque: 'data_estoque',
  dataentradaestoque: 'data_estoque',
  hu: 'hu',
  contrato: 'contrato',
  rg: 'rg',
  nf: 'nf',
  nflogsmart: 'nf',
  os: 'os',
  equipamento: 'modelo',
  modelo: 'modelo',
  descricao: 'descricao',
  endereco: 'endereco',
  quantidade: 'quantidade',
  reservado: 'reservado',
  saldo: 'saldo',
  status: 'status',
  condicao: 'condicao',
  datafabricacao: 'data_fabricacao',
  logomarca: 'logomarca',
  marca: 'logomarca',
  etiqueta: 'etiqueta',
  patrimonio: 'patrimonio',
  voltagem: 'voltagem',
  legenda: 'legenda',
  clientenacional: 'cliente_nacional',
  cliente: 'cliente_nacional',
  canal: 'canal',
  conectividade: 'conectividade',
};

function expandScientificNotation(s: string): string | null {
  const m = s.match(/^([+-]?\d+)(?:[.,](\d+))?[eE]([+-]?\d+)$/);
  if (!m) return null;
  const sign = m[1].startsWith('-') ? '-' : '';
  const intDigits = m[1].replace(/^[+-]/, '');
  const fracDigits = m[2] || '';
  const exp = Number(m[3]);
  if (!Number.isInteger(exp) || Math.abs(exp) > 30) return null;
  if (exp >= 0) {
    const combined = intDigits + fracDigits;
    const targetLen = intDigits.length + exp;
    if (targetLen >= combined.length) {
      return sign + combined + '0'.repeat(targetLen - combined.length);
    }
    const whole = combined.slice(0, targetLen);
    const rem = combined.slice(targetLen).replace(/0+$/, '');
    return sign + (rem ? `${whole}.${rem}` : whole);
  }
  return null;
}

function cleanCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    const d = String(val.getUTCDate()).padStart(2, '0');
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const y = val.getUTCFullYear();
    return `${d}/${m}/${y}`;
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    if (Number.isInteger(val)) {
      return val.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
    }
    return String(val).replace(/\.0+$/, '');
  }
  let s = String(val)
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .trim();
  // Strip Excel leading apostrophe prefix (e.g. '2221927801988-2)
  while (s.startsWith("'")) {
    s = s.slice(1).trim();
  }
  // Expand scientific notation strings exported by Excel/CSV (e.g. 2.221927801988E+12)
  const expanded = expandScientificNotation(s);
  if (expanded !== null) {
    s = expanded;
  }
  // Strip trailing .0 from numeric strings like 2221927801988.0
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

function cleanCompareValue(val: unknown): string {
  return cleanCell(val).replace(/\s+/g, ' ');
}

function normalizeRgExact(rg: string): string {
  return cleanCell(rg).replace(/\s+/g, '').toUpperCase();
}

function normalizeRgLoose(rg: string): string {
  const alnum = cleanCell(rg).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const stripped = alnum.replace(/^0+/, '');
  return stripped || alnum;
}

function normalizeRgBase(rg: string): string {
  const raw = cleanCell(rg).replace(/\s+/g, '').toUpperCase();
  const sepMatch = raw.match(/^([A-Z0-9]{5,})[-/][A-Z0-9]{1,2}$/);
  if (sepMatch) {
    const base = sepMatch[1].replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
    if (base.length >= 5) return base;
  }
  return '';
}

function cleanNumber(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const s = cleanCell(val).replace(',', '.');
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function detectHeaderRowIndex(matrix: unknown[][]): number {
  const limit = Math.min(25, matrix.length);
  let fallbackRgRow = -1;
  for (let i = 0; i < limit; i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    let hasRg = false;
    let knownCount = 0;
    for (const cell of row) {
      const key = normalizeHeaderKey(cleanCell(cell));
      if (!key) continue;
      if (key === 'rg') hasRg = true;
      if (HEADER_TO_FIELD[key]) knownCount++;
    }
    if (hasRg && knownCount >= 2) return i;
    if (hasRg && fallbackRgRow < 0) fallbackRgRow = i;
  }
  return fallbackRgRow >= 0 ? fallbackRgRow : 0;
}

const MAX_SPREADSHEET_BYTES = 25 * 1024 * 1024;
const MAX_SPREADSHEET_ROWS = 100_000;
const FORBIDDEN_RAW_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function unwrapExcelCell(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'object') {
    const obj = value as unknown as Record<string, unknown>;
    if ('result' in obj) return unwrapExcelCell(obj.result as ExcelJS.CellValue);
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown })?.text ?? '')).join('');
    }
    if (typeof obj.text === 'string') return obj.text;
    if ('error' in obj) return '';
  }
  return String(value);
}

function parseDelimitedCsv(text: string, maxRows: number): unknown[][] {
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
      if (rows.length >= maxRows) break;
      currentRow = [];
      currentCell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      if (rows.length >= maxRows) break;
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }
  if (rows.length < maxRows) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c !== '')) rows.push(currentRow);
  }
  return rows;
}

function decodeTextEntities(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16) || 32))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseHtmlTableMatrix(html: string, maxRows: number): unknown[][] {
  const rows: string[][] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(html)) !== null && rows.length < maxRows) {
    const rowHtml = trMatch[1];
    const cells: string[] = [];
    const tdRegex = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
      cells.push(decodeTextEntities(tdMatch[1]));
    }
    if (cells.some((c) => c !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

function parseSpreadsheetMlMatrix(xml: string, maxRows: number): unknown[][] {
  const rows: string[][] = [];
  const rowRegex = /<(?:[a-zA-Z0-9_-]+:)?Row\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Row>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(xml)) !== null && rows.length < maxRows) {
    const rowXml = rowMatch[1];
    const cells: string[] = [];
    const cellRegex = /<(?:[a-zA-Z0-9_-]+:)?Cell\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Cell>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(rowXml)) !== null) {
      const attrs = cellMatch[1] || '';
      const idxMatch = attrs.match(/(?:[a-zA-Z0-9_-]+:)?Index="(\d+)"/i);
      if (idxMatch) {
        const targetIdx = Math.max(0, Number(idxMatch[1]) - 1);
        while (cells.length < targetIdx) cells.push('');
      }
      const inner = cellMatch[2];
      const dataMatch = inner.match(/<(?:[a-zA-Z0-9_-]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Data>/i);
      cells.push(decodeTextEntities(dataMatch ? dataMatch[1] : inner));
    }
    if (cells.some((c) => c !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

export async function parseLogSmartBuffer(buffer: Buffer, filename = ''): Promise<ParsedLogSmartRow[]> {
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new Error('Planilha excede o limite de segurança de 25 MB.');
  }
  const ext = path.extname(filename).toLowerCase();
  const isOle2 =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;
  if (isOle2) {
    throw new Error('Formato .xls antigo não suportado. Salve a planilha como .xlsx ou .csv no Excel e tente novamente.');
  }

  const isZipXlsx =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);

  let matrix: unknown[][] = [];
  if (ext === '.csv' || ext === '.txt' || !isZipXlsx) {
    const utf8Text = buffer.toString('utf8');
    const text = utf8Text.includes('\uFFFD') ? buffer.toString('latin1') : utf8Text;
    const headLower = text.slice(0, 4096).toLowerCase();
    if (headLower.includes('<table') || (headLower.includes('<html') && text.toLowerCase().includes('<tr'))) {
      matrix = parseHtmlTableMatrix(text, MAX_SPREADSHEET_ROWS);
    } else if (headLower.includes('<workbook') || (headLower.includes('<?xml') && headLower.includes('<row'))) {
      matrix = parseSpreadsheetMlMatrix(text, MAX_SPREADSHEET_ROWS);
    }
    if (matrix.length < 2) {
      matrix = parseDelimitedCsv(text, MAX_SPREADSHEET_ROWS);
    }
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new Error('Planilha sem abas válidas.');
    }
    const colCount = Math.max(ws.actualColumnCount, ws.columnCount || 0);
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (matrix.length >= MAX_SPREADSHEET_ROWS) return;
      const arr: unknown[] = [];
      const rowCols = Math.max(colCount, row.cellCount);
      for (let c = 1; c <= rowCols; c++) {
        arr.push(unwrapExcelCell(row.getCell(c).value));
      }
      matrix.push(arr);
    });
  }

  if (matrix.length < 2) {
    throw new Error('Planilha vazia ou sem linhas de dados.');
  }

  const headerIdx = detectHeaderRowIndex(matrix);
  const headerCells = (matrix[headerIdx] || []).map((c, idx) => {
    const label = cleanCell(c);
    if (!label || FORBIDDEN_RAW_KEYS.has(label)) return `col_${idx}`;
    return label;
  });

  const parsedMap = new Map<string, ParsedLogSmartRow>();

  for (let rIdx = headerIdx + 1; rIdx < matrix.length; rIdx++) {
    const rowArr = matrix[rIdx];
    if (!Array.isArray(rowArr)) continue;

    const item: ParsedLogSmartRow = {
      rg: '',
      cdd: '',
      logomarca: '',
      modelo: '',
      etiqueta: '',
      status: 'Disponível',
      condicao: '',
      sta: '',
      data_estoque: '',
      hu: '',
      contrato: '',
      nf: '',
      os: '',
      descricao: '',
      endereco: '',
      quantidade: 1,
      reservado: 0,
      saldo: 1,
      data_fabricacao: '',
      patrimonio: '',
      voltagem: '',
      legenda: '',
      cliente_nacional: '',
      canal: '',
      conectividade: '',
      raw: Object.create(null) as Record<string, string | number>,
    };

    for (let cIdx = 0; cIdx < headerCells.length; cIdx++) {
      const k = headerCells[cIdx];
      if (FORBIDDEN_RAW_KEYS.has(k)) continue;
      const v = cIdx < rowArr.length ? rowArr[cIdx] : '';
      const cleanVal = cleanCell(v);
      item.raw[k] = cleanVal;
      const mapped = HEADER_TO_FIELD[normalizeHeaderKey(k)];
      if (!mapped || mapped === 'raw') continue;
      if (mapped === 'quantidade') item.quantidade = cleanNumber(v, 1);
      else if (mapped === 'reservado') item.reservado = cleanNumber(v, 0);
      else if (mapped === 'saldo') item.saldo = cleanNumber(v, 1);
      else item[mapped] = cleanVal;
    }

    const normRg = cleanCell(item.rg);
    if (!normRg || normalizeHeaderKey(normRg) === 'rg') continue;
    item.rg = normRg;
    parsedMap.set(normRg, item);
  }

  const rows = Array.from(parsedMap.values());
  if (rows.length === 0) {
    throw new Error('Nenhum registro com coluna RG válida foi encontrado na planilha.');
  }
  return rows;
}

export async function createLogSmartImportVersion(
  db: Database.Database,
  fileBuffer: Buffer,
  originalFilename: string,
  actorName: string
) {
  const paths = ensureTecDirectories();
  const parsedRows = await parseLogSmartBuffer(fileBuffer, originalFilename);
  const now = new Date().toISOString();

  const lastVersionRow = db
    .prepare('SELECT COALESCE(MAX(version_number), 0) as max_ver FROM import_versions')
    .get() as { max_ver: number };
  const nextVersionNumber = lastVersionRow.max_ver + 1;

  const safeName = `v${nextVersionNumber}_${Date.now()}_${originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const importedPath = path.join(paths.planilhas_importadas, safeName);
  const historyPath = path.join(paths.planilhas_historico, safeName);
  fs.writeFileSync(importedPath, fileBuffer);
  fs.writeFileSync(historyPath, fileBuffer);

  const activeRows = db
    .prepare('SELECT * FROM equipments WHERE is_active = 1')
    .all() as Array<Record<string, unknown>>;

  const activeByExactRg = new Map<string, Record<string, unknown>>();
  const activeByLooseRg = new Map<string, Array<Record<string, unknown>>>();
  const activeByBaseRg = new Map<string, Array<Record<string, unknown>>>();

  for (const eq of activeRows) {
    const dbRg = String(eq.rg);
    activeByExactRg.set(dbRg, eq);
    activeByExactRg.set(normalizeRgExact(dbRg), eq);
    const loose = normalizeRgLoose(dbRg);
    if (loose) {
      const list = activeByLooseRg.get(loose) || [];
      list.push(eq);
      activeByLooseRg.set(loose, list);
    }
    const base = normalizeRgBase(dbRg);
    if (base && base !== loose) {
      const baseList = activeByBaseRg.get(base) || [];
      baseList.push(eq);
      activeByBaseRg.set(base, baseList);
    }
  }

  const pickBestCandidate = (
    candidates: Array<Record<string, unknown>> | undefined,
    incoming: ParsedLogSmartRow,
    seen: Set<string>
  ): Record<string, unknown> | undefined => {
    if (!candidates || candidates.length === 0) return undefined;
    const unvisited = candidates.filter((c) => !seen.has(String(c.rg)));
    const pool = unvisited.length > 0 ? unvisited : candidates;
    if (pool.length === 1) return pool[0];
    const incCdd = cleanCompareValue(incoming.cdd).toUpperCase();
    const incMod = cleanCompareValue(incoming.modelo).toUpperCase();
    const incEtq = cleanCompareValue(incoming.etiqueta).toUpperCase();
    let best = pool[0];
    let bestScore = -1;
    for (const c of pool) {
      let score = 0;
      if (incEtq && cleanCompareValue(c.etiqueta).toUpperCase() === incEtq) score += 3;
      if (incCdd && cleanCompareValue(c.cdd).toUpperCase() === incCdd) score += 2;
      if (incMod && cleanCompareValue(c.modelo).toUpperCase() === incMod) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  };

  const newRgsSeen = new Set<string>();
  const diffsToInsert: Array<{
    rg: string;
    diff_type: 'NOVO' | 'AUSENTE' | 'ALTERADO';
    changed_fields: Array<{
      field: string;
      label: string;
      previousValue: unknown;
      newValue: unknown;
      tecCurrentValue: unknown;
      isLockedInTec: boolean;
    }>;
    previous_data: Record<string, unknown>;
    new_data: Record<string, unknown>;
  }> = [];

  let countNovos = 0;
  let countAusentes = 0;
  let countAlterados = 0;
  let countSemMudanca = 0;

  for (const incoming of parsedRows) {
    let existing =
      activeByExactRg.get(incoming.rg) ||
      activeByExactRg.get(normalizeRgExact(incoming.rg)) ||
      undefined;

    if (!existing) {
      existing = pickBestCandidate(
        activeByLooseRg.get(normalizeRgLoose(incoming.rg)),
        incoming,
        newRgsSeen
      );
    }

    if (!existing) {
      const incBase = normalizeRgBase(incoming.rg) || normalizeRgLoose(incoming.rg);
      if (incBase && incBase.length >= 6) {
        const baseCandidates =
          activeByBaseRg.get(incBase) ||
          activeByLooseRg.get(incBase);
        if (baseCandidates && baseCandidates.length > 0) {
          existing = pickBestCandidate(baseCandidates, incoming, newRgsSeen);
        }
      }
    }

    if (!existing) {
      newRgsSeen.add(incoming.rg);
      countNovos++;
      diffsToInsert.push({
        rg: incoming.rg,
        diff_type: 'NOVO',
        changed_fields: [],
        previous_data: {},
        new_data: incoming as unknown as Record<string, unknown>,
      });
      continue;
    }

    const canonicalRg = String(existing.rg);
    newRgsSeen.add(canonicalRg);

    let previousRaw: Record<string, unknown> = {};
    try {
      previousRaw = JSON.parse(String(existing.logsmart_raw_json || '{}'));
    } catch {
      previousRaw = {};
    }

    let lockedFields: string[] = [];
    try {
      lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
    } catch {
      lockedFields = [];
    }

    const changedFields: Array<{
      field: string;
      label: string;
      previousValue: unknown;
      newValue: unknown;
      tecCurrentValue: unknown;
      isLockedInTec: boolean;
    }> = [];

    for (const { field, label } of COMPARABLE_FIELDS) {
      if (field === 'rg') continue;
      const incomingVal = incoming[field];
      const currentVal = existing[field];
      const rawKeyMatch = Object.keys(previousRaw).find(
        (k) => HEADER_TO_FIELD[normalizeHeaderKey(k)] === field
      );
      const prevRawVal = rawKeyMatch ? previousRaw[rawKeyMatch] : currentVal;

      const strIncoming = cleanCompareValue(incomingVal);
      const strPrevRaw = cleanCompareValue(prevRawVal);
      const strCurrent = cleanCompareValue(currentVal);

      if (strIncoming !== strPrevRaw && strIncoming !== strCurrent) {
        changedFields.push({
          field,
          label,
          previousValue: strPrevRaw,
          newValue: strIncoming,
          tecCurrentValue: strCurrent,
          isLockedInTec: lockedFields.includes(field),
        });
      }
    }

    if (changedFields.length > 0) {
      countAlterados++;
      diffsToInsert.push({
        rg: canonicalRg,
        diff_type: 'ALTERADO',
        changed_fields: changedFields,
        previous_data: existing,
        new_data: { ...incoming, rg: canonicalRg } as unknown as Record<string, unknown>,
      });
    } else {
      countSemMudanca++;
    }
  }

  for (const eq of activeRows) {
    const dbRg = String(eq.rg);
    if (!newRgsSeen.has(dbRg)) {
      countAusentes++;
      diffsToInsert.push({
        rg: dbRg,
        diff_type: 'AUSENTE',
        changed_fields: [],
        previous_data: eq,
        new_data: {},
      });
    }
  }

  const summary = {
    novos: countNovos,
    ausentes: countAusentes,
    alterados: countAlterados,
    sem_mudanca: countSemMudanca,
  };

  const initialStatus = diffsToInsert.length === 0 ? 'APROVADA' : 'EM_CONFERENCIA';

  const insertVersion = db.prepare(`
    INSERT INTO import_versions (version_number, filename, stored_path, total_rows, status, summary_json, uploaded_by, created_at, approved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertDiff = db.prepare(`
    INSERT INTO import_diffs (version_id, rg, diff_type, changed_fields_json, previous_data_json, new_data_json, resolution)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE')
  `);

  let versionId = 0;
  const tx = db.transaction(() => {
    const info = insertVersion.run(
      nextVersionNumber,
      originalFilename,
      safeName,
      parsedRows.length,
      initialStatus,
      JSON.stringify(summary),
      actorName,
      now,
      initialStatus === 'APROVADA' ? now : null
    );
    versionId = Number(info.lastInsertRowid);
    for (const d of diffsToInsert) {
      insertDiff.run(
        versionId,
        d.rg,
        d.diff_type,
        JSON.stringify(d.changed_fields),
        JSON.stringify(d.previous_data),
        JSON.stringify(d.new_data)
      );
    }
  });

  tx();
  writeSystemLog('INFO', `Importação Log Smart v${nextVersionNumber} (${originalFilename}) processada`, summary);

  return {
    versionId,
    versionNumber: nextVersionNumber,
    totalRows: parsedRows.length,
    status: initialStatus,
    summary,
  };
}

export function resolveImportDiff(
  db: Database.Database,
  diffId: number,
  resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR',
  actorId: number | null,
  actorName: string
) {
  const diff = db.prepare('SELECT * FROM import_diffs WHERE id = ?').get(diffId) as Record<string, unknown> | undefined;
  if (!diff) {
    throw new Error('Divergência não encontrada.');
  }

  const now = new Date().toISOString();
  const rg = String(diff.rg);
  const diffType = String(diff.diff_type);
  const newData = JSON.parse(String(diff.new_data_json || '{}')) as ParsedLogSmartRow;
  const changedFields = JSON.parse(String(diff.changed_fields_json || '[]')) as Array<{
    field: string;
    label: string;
    previousValue: unknown;
    newValue: unknown;
    tecCurrentValue: unknown;
  }>;

  const runTx = db.transaction(() => {
    if (diffType === 'NOVO') {
      if (resolution === 'ACEITAR') {
        const existingInactive = db.prepare('SELECT id FROM equipments WHERE rg = ?').get(rg) as { id: number } | undefined;
        if (existingInactive) {
          db.prepare(`
            UPDATE equipments SET
              cdd = ?, logomarca = ?, modelo = ?, etiqueta = ?, status = ?, condicao = ?,
              sta = ?, data_estoque = ?, hu = ?, contrato = ?, nf = ?, os = ?, descricao = ?,
              endereco = ?, quantidade = ?, reservado = ?, saldo = ?, data_fabricacao = ?,
              patrimonio = ?, voltagem = ?, legenda = ?, cliente_nacional = ?, canal = ?,
              conectividade = ?, logsmart_raw_json = ?, source_version_id = ?, is_active = 1,
              updated_at = ?, updated_by = ?
            WHERE rg = ?
          `).run(
            newData.cdd || '',
            newData.logomarca || '',
            newData.modelo || '',
            newData.etiqueta || '',
            newData.status || 'Disponível',
            newData.condicao || '',
            newData.sta || '',
            newData.data_estoque || '',
            newData.hu || '',
            newData.contrato || '',
            newData.nf || '',
            newData.os || '',
            newData.descricao || '',
            newData.endereco || '',
            Number(newData.quantidade ?? 1),
            Number(newData.reservado ?? 0),
            Number(newData.saldo ?? 1),
            newData.data_fabricacao || '',
            newData.patrimonio || '',
            newData.voltagem || '',
            newData.legenda || '',
            newData.cliente_nacional || '',
            newData.canal || '',
            newData.conectividade || '',
            JSON.stringify(newData.raw || {}),
            diff.version_id,
            now,
            actorName,
            rg
          );
        } else {
          db.prepare(`
            INSERT INTO equipments (
              rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
              contrato, nf, os, descricao, endereco, quantidade, reservado, saldo, data_fabricacao,
              patrimonio, voltagem, legenda, cliente_nacional, canal, conectividade,
              logsmart_raw_json, tec_overrides_json, locked_fields_json, custom_fields_json,
              source_version_id, is_active, created_at, updated_at, updated_by
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, '{}', '[]', '{}',
              ?, 1, ?, ?, ?
            )
          `).run(
            rg,
            newData.cdd || '',
            newData.logomarca || '',
            newData.modelo || '',
            newData.etiqueta || '',
            newData.status || 'Disponível',
            newData.condicao || '',
            newData.sta || '',
            newData.data_estoque || '',
            newData.hu || '',
            newData.contrato || '',
            newData.nf || '',
            newData.os || '',
            newData.descricao || '',
            newData.endereco || '',
            Number(newData.quantidade ?? 1),
            Number(newData.reservado ?? 0),
            Number(newData.saldo ?? 1),
            newData.data_fabricacao || '',
            newData.patrimonio || '',
            newData.voltagem || '',
            newData.legenda || '',
            newData.cliente_nacional || '',
            newData.canal || '',
            newData.conectividade || '',
            JSON.stringify(newData.raw || {}),
            diff.version_id,
            now,
            now,
            actorName
          );
        }

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
          VALUES (?, 'IMPORTACAO_NOVO', 'Equipamento cadastrado via conferência de importação Log Smart', ?, ?, ?, ?)
        `).run(rg, JSON.stringify({ version_id: diff.version_id }), actorId, actorName, now);
      }
    } else if (diffType === 'ALTERADO') {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
      if (existing) {
        let lockedFields: string[] = [];
        try {
          lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
        } catch {
          lockedFields = [];
        }

        if (resolution === 'ACEITAR') {
          const allowedCols = new Set(COMPARABLE_FIELDS.map((c) => String(c.field)));
          const setClauses: string[] = [];
          const params: unknown[] = [];

          for (const ch of changedFields) {
            if (!allowedCols.has(ch.field) || ch.field === 'rg') continue;
            setClauses.push(`${ch.field} = ?`);
            params.push(ch.newValue);
            lockedFields = lockedFields.filter((f) => f !== ch.field);
          }

          setClauses.push('logsmart_raw_json = ?', 'locked_fields_json = ?', 'source_version_id = ?', 'updated_at = ?', 'updated_by = ?');
          params.push(JSON.stringify(newData.raw || {}), JSON.stringify(lockedFields), diff.version_id, now, actorName, rg);

          db.prepare(`UPDATE equipments SET ${setClauses.join(', ')} WHERE rg = ?`).run(...params);

          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'IMPORTACAO_ACEITA', 'Alterações da planilha Log Smart aceitas na conferência', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id, changedFields }), actorId, actorName, now);
        } else if (resolution === 'REJEITAR_MANTER_TEC') {
          for (const ch of changedFields) {
            if (!lockedFields.includes(ch.field)) {
              lockedFields.push(ch.field);
            }
          }
          db.prepare('UPDATE equipments SET locked_fields_json = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
            JSON.stringify(lockedFields),
            now,
            actorName,
            rg
          );
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'IMPORTACAO_REJEITADA', 'Alteração da planilha rejeitada; valor próprio do TEC mantido', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id, lockedFields }), actorId, actorName, now);
        }
      }
    } else if (diffType === 'AUSENTE') {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
      if (existing) {
        if (resolution === 'CONFIRMAR_SAIDA') {
          db.prepare('UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?').run(now, actorName, rg);
          db.prepare(`
            INSERT INTO exit_history (
              equipment_rg, cdd, logomarca, modelo, etiqueta, status_at_exit, condicao_at_exit,
              exit_date, responsible, reason, observations, snapshot_json, recorded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            rg,
            String(existing.cdd || ''),
            String(existing.logomarca || ''),
            String(existing.modelo || ''),
            String(existing.etiqueta || ''),
            String(existing.status || ''),
            String(existing.condicao || ''),
            now.slice(0, 10),
            actorName,
            'Saída confirmada via conferência de planilha Log Smart',
            'Equipamento não constava na nova planilha importada.',
            JSON.stringify(existing),
            actorName,
            now
          );
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'SAIDA_CONFIRMADA', 'Saída confirmada na conferência de importação', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id }), actorId, actorName, now);
        } else if (resolution === 'MANTER_CADASTRO' || resolution === 'INVESTIGAR') {
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            rg,
            resolution === 'INVESTIGAR' ? 'MARCADO_INVESTIGACAO' : 'MANTIDO_NO_TEC',
            resolution === 'INVESTIGAR'
              ? 'Equipamento ausente na planilha marcado para investigação na oficina'
              : 'Equipamento ausente na planilha mantido manualmente no cadastro TEC',
            JSON.stringify({ version_id: diff.version_id }),
            actorId,
            actorName,
            now
          );
        }
      }
    }

    db.prepare('UPDATE import_diffs SET resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
      resolution,
      actorName,
      now,
      diffId
    );

    const pendingCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
        .get(diff.version_id) as { c: number }
    ).c;

    db.prepare('UPDATE import_versions SET status = ?, approved_at = ? WHERE id = ?').run(
      pendingCount === 0 ? 'APROVADA' : 'PARCIAL',
      pendingCount === 0 ? now : null,
      diff.version_id
    );
  });

  runTx();
  syncEquipmentCatalogs(db);
}

export function approveAllImportVersionDiffs(
  db: Database.Database,
  versionId: number,
  absentAction: 'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA',
  actorId: number | null,
  actorName: string
): number {
  const pendingDiffs = db
    .prepare("SELECT id, diff_type FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
    .all(versionId) as Array<{ id: number; diff_type: string }>;

  for (const d of pendingDiffs) {
    const res =
      d.diff_type === 'AUSENTE' ? absentAction : 'ACEITAR';
    resolveImportDiff(db, d.id, res, actorId, actorName);
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE import_versions SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?) WHERE id = ?").run(
    now,
    versionId
  );

  return pendingDiffs.length;
}
