import type { Worker as TesseractWorker } from 'tesseract.js';

export interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

export interface CameraZoomState {
  supported: boolean;
  range: ZoomRange;
}

export interface ParsedQrPayload {
  raw: string;
  rg: string;
  isStructured: boolean;
  isOficinaQr: boolean;
  osOrcamento?: string;
  osReprocesso?: string;
  tipoParecer?: string;
  cdd?: string;
  logo?: string;
  modelo?: string;
  etiqueta?: string;
  statusObs?: string;
  entrada?: string;
}

export interface RgExtractionResult {
  best: string | null;
  candidates: string[];
  confidence: 'high' | 'medium' | 'low';
  matchedKnown: boolean;
  rawText: string;
}

export interface ImageFileScanResult {
  method: 'QR_CODE' | 'CODIGO_BARRAS' | 'OCR';
  code: string | null;
  rawCode?: string;
  candidates: string[];
  confidence: 'high' | 'medium' | 'low';
  matchedKnown: boolean;
}

function getActiveVideoTrack(video: HTMLVideoElement | null): MediaStreamTrack | null {
  if (!video || !video.srcObject) return null;
  const stream = video.srcObject as MediaStream;
  if (!stream || typeof stream.getVideoTracks !== 'function') return null;
  const tracks = stream.getVideoTracks();
  return tracks.length > 0 ? tracks[0] : null;
}

export async function applyCameraAutoFocus(video: HTMLVideoElement | null): Promise<void> {
  const track = getActiveVideoTrack(video);
  if (!track || typeof track.applyConstraints !== 'function') return;
  try {
    const caps = (
      typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
    ) as MediaTrackCapabilities & { focusMode?: string[] };
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      await track.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
      });
    }
  } catch {
    // Not supported on all cameras
  }
}

export function inspectCameraZoomSupport(video: HTMLVideoElement | null): CameraZoomState {
  const track = getActiveVideoTrack(video);
  if (!track || typeof track.getCapabilities !== 'function') {
    return { supported: false, range: { min: 1, max: 4, step: 0.2 } };
  }
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number; step?: number };
    };
    if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
      const min = typeof caps.zoom.min === 'number' && caps.zoom.min > 0 ? caps.zoom.min : 1;
      const max = Math.min(Math.max(caps.zoom.max, min + 0.5), 6);
      const step = typeof caps.zoom.step === 'number' && caps.zoom.step > 0 ? caps.zoom.step : 0.1;
      return { supported: true, range: { min, max, step } };
    }
  } catch {
    // fallback to digital zoom
  }
  return { supported: false, range: { min: 1, max: 4, step: 0.2 } };
}

export async function applyCameraZoomConstraint(
  video: HTMLVideoElement | null,
  zoom: number
): Promise<boolean> {
  const track = getActiveVideoTrack(video);
  if (!track || typeof track.applyConstraints !== 'function') return false;
  try {
    const caps = (
      typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
    ) as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number };
    };
    if (!caps?.zoom || typeof caps.zoom.max !== 'number' || caps.zoom.max <= 1) {
      return false;
    }
    const min = typeof caps.zoom.min === 'number' ? caps.zoom.min : 1;
    const clamped = Math.max(min, Math.min(caps.zoom.max, zoom));
    await track.applyConstraints({
      advanced: [{ zoom: clamped } as unknown as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies adaptive grayscale + contrast stretching (and optional Otsu binarization/inversion)
 * to isolate engraved/printed RG characters from shiny metal/plastic glare.
 */
export function preprocessOcrCanvas(
  canvas: HTMLCanvasElement,
  options: { binarize?: boolean; invert?: boolean } = {}
): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return;

  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    const pixelCount = data.length / 4;
    const gray = new Uint8Array(pixelCount);

    let minLum = 255;
    let maxLum = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      let lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      if (options.invert) lum = 255 - lum;
      gray[p] = lum;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }

    const span = Math.max(24, maxLum - minLum);
    const hist = new Uint32Array(256);

    for (let p = 0; p < pixelCount; p++) {
      let stretched = Math.round(((gray[p] - minLum) * 255) / span);
      // Mild contrast boost around midpoint
      stretched = Math.max(0, Math.min(255, Math.round((stretched - 128) * 1.25 + 128)));
      gray[p] = stretched;
      hist[stretched]++;
    }

    if (options.binarize) {
      // Otsu threshold to cleanly separate dark ink from background
      let sum = 0;
      for (let t = 0; t < 256; t++) sum += t * hist[t];
      let sumB = 0;
      let wB = 0;
      let maxVar = -1;
      let threshold = 128;
      for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;
        const wF = pixelCount - wB;
        if (wF === 0) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const between = wB * wF * (mB - mF) * (mB - mF);
        if (between > maxVar) {
          maxVar = between;
          threshold = t;
        }
      }
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const v = gray[p] >= threshold ? 255 : 0;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
      }
    } else {
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const v = gray[p];
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Ignore pixel read issues
  }
}

/**
 * Captures the tight horizontal center strip matching the on-screen RG guide box,
 * accounting for `object-cover` video scaling so gas/voltage lines above and below are excluded.
 */
export function captureZoomedOcrCanvas(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  digitalZoom: number,
  options: { binarize?: boolean; invert?: boolean; heightRatio?: number } = {}
): void {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const z = Math.max(1, Math.min(6, digitalZoom || 1));

  // Compute the actually visible portion of the video element (handles object-cover cropping!)
  const rect = video.getBoundingClientRect();
  let visibleW = vw;
  let visibleH = vh;
  if (rect.width > 20 && rect.height > 20) {
    const scale = Math.max(rect.width / vw, rect.height / vh);
    visibleW = Math.min(vw, rect.width / scale);
    visibleH = Math.min(vh, rect.height / scale);
  }

  // Tight horizontal strip matching the on-screen green RG guide (~84% width, ~22% visible height)
  const heightRatio = options.heightRatio ?? 0.22;
  const cropW = Math.max(200, Math.round((visibleW * 0.84) / z));
  const cropH = Math.max(56, Math.min(Math.round(visibleH / z), Math.round((visibleH * heightRatio) / z)));
  const sx = Math.max(0, Math.round((vw - cropW) / 2));
  const sy = Math.max(0, Math.round((vh - cropH) / 2));

  // Upscale small crops for crisp Tesseract character segmentation
  const scale = cropW < 960 ? Math.min(2.6, 1100 / cropW) : 1;
  const outW = Math.round(cropW * scale);
  const outH = Math.round(cropH * scale);

  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);
  preprocessOcrCanvas(canvas, { binarize: options.binarize, invert: options.invert });
}

// ============================================================================
// Precision RG-focused extraction & plate noise filtering
// ============================================================================

const KNOWN_AMB_PREFIXES = ['AMBCHOP', 'AMBPRE', 'AMBTOR', 'AMBMIX', 'AMBGEL', 'AMBCERV', 'AMBREF'];

const PLATE_WORD_NOISE_REGEX =
  /\b(MODELO|MOD|MARCA|LOGOMARCA|SERIE|SÉRIE|NUM|NUMERO|NÚMERO|PATRIMONIO|PATRIMÔNIO|VOLTAGEM|TENSAO|TENSÃO|FREQUENCIA|FREQUÊNCIA|ETQ|ETIQUETA|CDD|STA|STATUS|AMBEV|REFRIMAXX|DATA|FABRICACAO|FABRICAÇÃO|CORRENTE|POTENCIA|POTÊNCIA|LITROS|CAPACIDADE|PESO|DIMENSOES|DIMENSÕES|CNPJ|BRASILIA|BRASÍLIA|GAS|GÁS|REFRIGERANTE|FLUIDO|CARGA|PROPANO|ISOBUTANO|CICLOPENTANO|PENTANO|ISOLAMENTO|CLASSE|CLIMA|CLIMATICA|PRESSAO|PRESSÃO|ALTA|BAIXA|TEMP|TEMPERATURA|LOTE|METALFRIO|IMBERA|GELOPAR|FRICON|HUSSMANN|BRAHMA|SKOL|ANTARCTICA|BUDWEISER|CORONA|STELLA|HEINEKEN|SPATEN|ORIGINAL|IND|BRASILEIRA|MADE|BRAZIL|BRASIL|CONSUMO|ENERGIA|COMPR|COMPRESSOR|EVAP|COND)\b/gi;

// Refrigerant gas codes: R290, R-290, R134a, R-134A, R600a, R404A, R410A, R407C, R22, R32, R507, R744, R1234yf
const GAS_CODE_REGEX = /\bR\s*[-]?\s*(?:290|134[A-Z]?|600[A-Z]?|404[A-Z]?|410[A-Z]?|407[A-Z]?|22|32|507[A-Z]?|744|1234[A-Z]{0,2})\b/gi;

// Electrical / physical measurement specs: 127/220V, 220-240V, 50/60Hz, 127V, 220V, 60Hz, 1.5A, 150W, 45g, 120gr, 45kg, 300L, 12bar, 150psi, IPX4, IP24
const ELECTRICAL_UNIT_REGEX =
  /\b(?:\d{2,3}\s*[\/-]\s*\d{2,3}\s*(?:V|VAC|VDC|HZ|VOLTS?)|\d+(?:[.,]\d+)?\s*(?:V|VAC|VDC|VOLTS?|HZ|KHZ|KW|KWH|W|WATTS?|A|AMP|MA|KG|GR|GRAMAS?|G|L|LITROS?|ML|MM|CM|BAR|PSI|PSIG|BTU|KCAL|°C|C)|IP[X0-9]{2}|VN\s*\d{2,3}|VRS\s*\d{1,3}|GPTU\s*\d{1,3})\b/gi;

// Only strip slash-separated dates (dd/mm/yyyy), NEVER dotted RGs like 2014.00.10
const SLASH_DATE_REGEX = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g;

// Standalone common voltages, frequencies, or bare years that should never be accepted as RGs
const FORBIDDEN_STANDALONE_NUMBERS = new Set([
  '50', '60', '110', '115', '120', '127', '220', '230', '240', '380', '440',
  '290', '134', '600', '404', '410', '407',
]);

function normalizeAmbPrefix(token: string): string {
  const upper = token.toUpperCase().replace(/\s+/g, '');
  // Match AMB-like prefix followed by digits (repairing common OCR errors in the prefix letters only)
  const m = upper.match(/^([A4][MN][B8])([A-Z0-9]{2,6}?)[-._ ]?(\d{2,12}(?:-\d{1,2})?)$/);
  if (!m) return upper;

  const rawSub = m[2]
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/8/g, 'B')
    .replace(/5/g, 'S');
  const digits = m[3];

  // Snap to exact known Ambev sub-prefix if close
  const fullPrefix = `AMB${rawSub}`;
  for (const known of KNOWN_AMB_PREFIXES) {
    if (fullPrefix === known) {
      return `${known}${digits}`;
    }
    if (fullPrefix.length === known.length) {
      let diffs = 0;
      for (let i = 0; i < known.length; i++) {
        if (fullPrefix[i] !== known[i]) diffs++;
      }
      if (diffs <= 1) return `${known}${digits}`;
    }
  }
  return `${fullPrefix}${digits}`;
}

function repairNumericOcrChars(segment: string): string {
  return segment
    .replace(/[OoQqDd]/g, '0')
    .replace(/[IiLl|!]/g, '1')
    .replace(/[Zz]/g, '2')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

function isLikelyTechnicalSpec(tok: string): boolean {
  const up = tok.toUpperCase();
  if (FORBIDDEN_STANDALONE_NUMBERS.has(up)) return true;
  if (/^R[-]?(?:290|134A?|600A?|404A?|410A?|407C?|22|32|507A?)$/i.test(up)) return true;
  if (/^\d{2,3}[-/]\d{2,3}$/.test(up)) return true; // e.g. 127-220 or 50-60
  if (/^(?:19|20)\d{2}$/.test(up)) return true; // standalone 4-digit year like 2024
  if (/^\d+(?:[.,]\d+)?(?:V|HZ|W|A|G|GR|KG|L|MM|CM|BAR|PSI)$/i.test(up)) return true;
  return false;
}

function normalizeForMatch(code: string): string {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const OCR_CONFUSION_PAIRS = new Set([
  '0O', 'O0', '0Q', 'Q0', '0D', 'D0',
  '1I', 'I1', '1L', 'L1', '2Z', 'Z2',
  '5S', 'S5', '6G', 'G6', '8B', 'B8',
]);

function ocrEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 99;
  if (a.length === b.length) {
    let cost = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      cost += OCR_CONFUSION_PAIRS.has(a[i] + b[i]) ? 0.4 : 1;
      if (cost > 1.2) return 99;
    }
    return cost;
  }
  return 99;
}

export function matchRgAgainstKnownList(
  candidates: string[],
  knownRgs: string[] = []
): { matched: string | null; exact: boolean } {
  if (!candidates.length || !knownRgs.length) return { matched: null, exact: false };

  const knownEntries = knownRgs
    .map((rg) => ({ original: String(rg || '').trim(), norm: normalizeForMatch(rg) }))
    .filter((k) => k.original && k.norm.length >= 4);

  if (knownEntries.length === 0) return { matched: null, exact: false };

  // 1. Exact normalized match
  for (const cand of candidates) {
    const cNorm = normalizeForMatch(cand);
    if (!cNorm) continue;
    const hit = knownEntries.find((k) => k.norm === cNorm);
    if (hit) return { matched: hit.original, exact: true };
  }

  // 2. Leading-zero tolerant match (e.g. 18151950 vs 00018151950)
  for (const cand of candidates) {
    const cNoZero = normalizeForMatch(cand).replace(/^0+/, '');
    if (cNoZero.length < 6) continue;
    const hit = knownEntries.find((k) => k.norm.replace(/^0+/, '') === cNoZero);
    if (hit) return { matched: hit.original, exact: true };
  }

  // 3. Single OCR confusion match (e.g. O↔0, S↔5, B↔8, I↔1)
  let bestHit: { original: string; dist: number } | null = null;
  for (const cand of candidates) {
    const cNorm = normalizeForMatch(cand);
    if (cNorm.length < 6) continue;
    for (const k of knownEntries) {
      const dist = ocrEditDistance(cNorm, k.norm);
      if (dist <= 1.0 && (!bestHit || dist < bestHit.dist)) {
        bestHit = { original: k.original, dist };
      }
    }
  }
  if (bestHit) return { matched: bestHit.original, exact: false };

  return { matched: null, exact: false };
}

/**
 * Extracts ranked RG candidates from raw OCR text, strictly ignoring gas/voltage/model plate noise.
 * Supports:
 * - Ambev prefixed RGs: AMBCHOP..., AMBPRE..., AMBTOR..., AMBMIX...
 * - Dotted RGs: 2014.00.10, 2019.01.0234
 * - Long numeric RGs with optional check digit: 0000000000-0, 0001815195
 */
export function extractRgCandidates(
  rawText: string,
  knownRgs: string[] = []
): RgExtractionResult {
  const empty: RgExtractionResult = {
    best: null,
    candidates: [],
    confidence: 'low',
    matchedKnown: false,
    rawText: rawText || '',
  };
  if (!rawText || !rawText.trim()) return empty;

  const cleaned = rawText
    .replace(/\r?\n/g, ' \n ')
    .replace(GAS_CODE_REGEX, ' ')
    .replace(ELECTRICAL_UNIT_REGEX, ' ')
    .replace(SLASH_DATE_REGEX, ' ')
    .replace(PLATE_WORD_NOISE_REGEX, ' ')
    .replace(/[|[\]{}()<>«»"'`~^°:;,*=+_\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return empty;

  const candidateScores = new Map<string, number>();
  const addCandidate = (value: string, score: number) => {
    const v = value.trim().toUpperCase();
    if (!v || isLikelyTechnicalSpec(v)) return;
    const prev = candidateScores.get(v) ?? -999;
    if (score > prev) candidateScores.set(v, score);
  };

  // Pattern 1: Explicit Ambev prefixed RGs (AMBCHOP, AMBPRE, AMBTOR, AMBMIX, AMBxxx + digits)
  const ambRegex = /\b[A4][MN][B8][A-Z0-9]{2,6}\s*[-.]?\s*\d{2,12}(?:\s*-\s*\d{1,2})?\b/gi;
  let m: RegExpExecArray | null;
  while ((m = ambRegex.exec(cleaned)) !== null) {
    const compact = m[0].replace(/\s+/g, '');
    const normalized = normalizeAmbPrefix(compact);
    const digitsCount = normalized.replace(/\D/g, '').length;
    if (digitsCount >= 2) {
      const hasKnownPrefix = KNOWN_AMB_PREFIXES.some((p) => normalized.startsWith(p));
      addCandidate(normalized, hasKnownPrefix ? 165 : 135);
    }
  }

  // Pattern 2: Dotted RGs like 2014.00.10 or 2019.01.0234
  const dottedRegex = /\b(\d{4})\s*\.\s*(\d{2,4})\s*\.\s*(\d{2,6})(?:\s*\.\s*(\d{1,4}))?\b/g;
  while ((m = dottedRegex.exec(cleaned)) !== null) {
    const dotted = m[4] ? `${m[1]}.${m[2]}.${m[3]}.${m[4]}` : `${m[1]}.${m[2]}.${m[3]}`;
    addCandidate(dotted, 155);
  }

  // Pattern 3: Long numeric RG with check digit (e.g. 0000000000-0, 0001815195 - 0)
  const checkDigitRegex = /\b([0-9OoIiLlSsBb]{6,16})\s*[-–—]\s*([0-9OoIiLlSsBb]{1,2})\b/g;
  while ((m = checkDigitRegex.exec(cleaned)) !== null) {
    const left = repairNumericOcrChars(m[1]);
    const right = repairNumericOcrChars(m[2]);
    if (/^\d{6,16}$/.test(left) && /^\d{1,2}$/.test(right)) {
      addCandidate(`${left}-${right}`, 150);
    }
  }

  // Pattern 4: Long pure numeric RGs (7 to 16 digits) — also supports space-split chunks like "00018 15195"
  const pureLongRegex = /\b\d{7,16}\b/g;
  while ((m = pureLongRegex.exec(cleaned)) !== null) {
    const val = m[0];
    addCandidate(val, val.length >= 9 ? 130 : 105);
  }

  // Pattern 5: Explicit "RG: <value>" inline capture
  const explicitRgRegex = /\bRG\s*[:#-]?\s*([A-Z0-9][A-Z0-9.-]{5,22})\b/gi;
  while ((m = explicitRgRegex.exec(rawText)) !== null) {
    const val = m[1].trim().toUpperCase();
    const digitsCount = val.replace(/\D/g, '').length;
    if (digitsCount >= 4 && !isLikelyTechnicalSpec(val)) {
      addCandidate(val, 145);
    }
  }

  // Pattern 6: Secondary fallback for 6-digit numeric or mostly-numeric tokens with OCR letter confusion
  const rawTokens = cleaned.split(/\s+/).map((t) => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')).filter(Boolean);
  for (const tok of rawTokens) {
    if (isLikelyTechnicalSpec(tok)) continue;
    const digitsOnly = tok.replace(/\D/g, '');
    if (/^\d{6}$/.test(tok)) {
      addCandidate(tok, 75);
    } else if (/^[A-Z0-9]{7,16}$/i.test(tok) && digitsOnly.length >= tok.length - 2 && digitsOnly.length >= 6) {
      // Mostly digits with 1-2 OCR misread letters (e.g. 000181519S)
      const repaired = repairNumericOcrChars(tok);
      if (/^\d{7,16}$/.test(repaired)) {
        addCandidate(repaired, 95);
      }
    }
  }

  const sorted = Array.from(candidateScores.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);

  if (sorted.length === 0) return empty;

  const orderedCandidates = sorted.map(([val]) => val).slice(0, 5);
  const topScore = sorted[0][1];

  // Cross-match against known Inventory / Stock RGs
  const knownMatch = matchRgAgainstKnownList(orderedCandidates, knownRgs);
  if (knownMatch.matched) {
    const deduped = [knownMatch.matched, ...orderedCandidates.filter((c) => c !== knownMatch.matched)].slice(0, 5);
    return {
      best: knownMatch.matched,
      candidates: deduped,
      confidence: 'high',
      matchedKnown: true,
      rawText,
    };
  }

  const confidence: 'high' | 'medium' | 'low' =
    topScore >= 130 ? 'high' : topScore >= 95 ? 'medium' : 'low';

  return {
    best: orderedCandidates[0],
    candidates: orderedCandidates,
    confidence,
    matchedKnown: false,
    rawText,
  };
}

/**
 * Backwards-compatible helper returning the best RG string (or '' if only noise was found).
 */
export function extractRgFocusedText(rawText: string, knownRgs: string[] = []): string {
  return extractRgCandidates(rawText, knownRgs).best || '';
}

// ============================================================================
// Reusable Singleton Tesseract Worker (fast, RG-whitelisted)
// ============================================================================

let sharedOcrWorkerPromise: Promise<TesseractWorker> | null = null;

async function getSharedOcrWorker(): Promise<TesseractWorker> {
  if (!sharedOcrWorkerPromise) {
    sharedOcrWorkerPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const worker = await createWorker('eng');
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-. ',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      return worker;
    })().catch((err) => {
      sharedOcrWorkerPromise = null;
      throw err;
    });
  }
  return sharedOcrWorkerPromise;
}

export async function recognizeRgFromVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  digitalZoom: number,
  knownRgs: string[] = [],
  numericOnly = false
): Promise<RgExtractionResult> {
  const { PSM } = await import('tesseract.js');
  const worker = await getSharedOcrWorker();
  await worker.setParameters({
    tessedit_char_whitelist: numericOnly
      ? '0123456789-. '
      : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-. ',
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
  });

  // Pass 1: Tight strip with clean adaptive contrast
  captureZoomedOcrCanvas(video, canvas, digitalZoom, { binarize: false, invert: false, heightRatio: 0.22 });
  const pass1 = await worker.recognize(canvas);
  const res1 = extractRgCandidates(pass1.data.text || '', knownRgs);
  if (res1.best && (res1.matchedKnown || res1.confidence === 'high')) {
    return res1;
  }

  // Pass 2: High-contrast Otsu binarization on the same tight strip
  captureZoomedOcrCanvas(video, canvas, digitalZoom, { binarize: true, invert: false, heightRatio: 0.22 });
  const pass2 = await worker.recognize(canvas);
  const res2 = extractRgCandidates(pass2.data.text || '', knownRgs);
  if (res2.best && (res2.matchedKnown || res2.confidence === 'high')) {
    return res2;
  }

  // Pass 3: Inverted binarization (handles dark/black plates with light engraved text)
  if (!res1.best && !res2.best) {
    captureZoomedOcrCanvas(video, canvas, digitalZoom, { binarize: true, invert: true, heightRatio: 0.22 });
    const pass3 = await worker.recognize(canvas);
    const res3 = extractRgCandidates(pass3.data.text || '', knownRgs);
    if (res3.best) return res3;
  }

  return res2.best ? res2 : res1;
}

/**
 * Decodes Barcode, QR Code, or RG (via OCR) directly from a native mobile camera photo file.
 * Works 100% on plain HTTP without Chrome Flags or HTTPS certificates!
 */
export async function decodeCodeOrRgFromImageFile(
  file: File,
  options: { knownRgs?: string[]; preferOcrOnly?: boolean; numericOnly?: boolean } = {}
): Promise<ImageFileScanResult> {
  const { knownRgs = [], preferOcrOnly = false, numericOnly = false } = options;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a foto capturada.'));
      el.src = objectUrl;
    });

    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = w;
    fullCanvas.height = h;
    const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
    if (!fullCtx) throw new Error('Canvas indisponível neste navegador.');
    fullCtx.drawImage(img, 0, 0, w, h);

    // Step 1: Try Barcode / QR decode on the photo first (unless OCR-only requested)
    if (!preferOcrOnly) {
      try {
        const [{ BrowserMultiFormatReader }, zxingLib] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        const BarcodeFormat = zxingLib.BarcodeFormat;
        const DecodeHintType = zxingLib.DecodeHintType;
        const hints = new Map();
        hints.set(DecodeHintType.TRY_HARDER, true);
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.ITF,
          BarcodeFormat.CODABAR,
          BarcodeFormat.QR_CODE,
          BarcodeFormat.DATA_MATRIX,
        ]);
        const reader = new BrowserMultiFormatReader(hints);
        const result = reader.decodeFromCanvas(fullCanvas);
        const rawText = result?.getText()?.trim();
        if (rawText) {
          const fmt = String(result.getBarcodeFormat());
          const method: 'QR_CODE' | 'CODIGO_BARRAS' = fmt.includes('QR') ? 'QR_CODE' : 'CODIGO_BARRAS';
          const parsed = parseScannedQrPayload(rawText);
          const finalCode = parsed.rg || rawText;
          return {
            method,
            code: finalCode,
            rawCode: rawText,
            candidates: [finalCode],
            confidence: 'high',
            matchedKnown: true,
          };
        }
      } catch {
        // No barcode/QR found in photo — fall through cleanly to RG-focused OCR!
      }
    }

    // Step 2: Run RG-focused OCR on center band first, then full image if needed
    const { PSM } = await import('tesseract.js');
    const worker = await getSharedOcrWorker();
    await worker.setParameters({
      tessedit_char_whitelist: numericOnly
        ? '0123456789-. '
        : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-. ',
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    });

    // Center horizontal band (covers where user aims at the RG)
    const bandCanvas = document.createElement('canvas');
    const bandW = Math.round(w * 0.9);
    const bandH = Math.round(h * 0.36);
    bandCanvas.width = bandW;
    bandCanvas.height = bandH;
    const bandCtx = bandCanvas.getContext('2d', { willReadFrequently: true });
    if (bandCtx) {
      bandCtx.drawImage(
        fullCanvas,
        Math.round((w - bandW) / 2),
        Math.round((h - bandH) / 2),
        bandW,
        bandH,
        0,
        0,
        bandW,
        bandH
      );
      preprocessOcrCanvas(bandCanvas, { binarize: false });
      const bandOcr = await worker.recognize(bandCanvas);
      const bandRes = extractRgCandidates(bandOcr.data.text || '', knownRgs);
      if (bandRes.best && (bandRes.matchedKnown || bandRes.confidence === 'high')) {
        return {
          method: 'OCR',
          code: bandRes.best,
          candidates: bandRes.candidates,
          confidence: bandRes.confidence,
          matchedKnown: bandRes.matchedKnown,
        };
      }
    }

    // Full photo fallback with contrast stretch
    preprocessOcrCanvas(fullCanvas, { binarize: false });
    const fullOcr = await worker.recognize(fullCanvas);
    const fullRes = extractRgCandidates(fullOcr.data.text || '', knownRgs);
    if (fullRes.best) {
      return {
        method: 'OCR',
        code: fullRes.best,
        candidates: fullRes.candidates,
        confidence: fullRes.confidence,
        matchedKnown: fullRes.matchedKnown,
      };
    }

    // Inverted full-photo retry (dark plate with light letters)
    fullCtx.drawImage(img, 0, 0, w, h);
    preprocessOcrCanvas(fullCanvas, { binarize: true, invert: true });
    const invOcr = await worker.recognize(fullCanvas);
    const invRes = extractRgCandidates(invOcr.data.text || '', knownRgs);
    return {
      method: 'OCR',
      code: invRes.best,
      candidates: invRes.candidates,
      confidence: invRes.confidence,
      matchedKnown: invRes.matchedKnown,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Decodes both raw RG/barcode strings AND multiline structured QR codes generated by Estoque or Oficina (OS).
 */
export function parseScannedQrPayload(raw: string): ParsedQrPayload {
  const trimmed = String(raw || '').trim();
  const base: ParsedQrPayload = {
    raw: trimmed,
    rg: trimmed,
    isStructured: false,
    isOficinaQr: false,
  };
  if (!trimmed) return base;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 1 && !/^(rg|os\s*or[cç]amento|os|etiqueta|logo|cdd)\s*:/i.test(lines[0])) {
    return base;
  }

  let matchedAnyField = false;
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = line
      .slice(0, colonIdx)
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const val = line.slice(colonIdx + 1).trim();
    if (!val || val === '-') continue;

    if (rawKey === 'rg') {
      base.rg = val;
      matchedAnyField = true;
    } else if (rawKey.includes('os orcamento') || rawKey === 'os') {
      base.osOrcamento = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey.includes('os reprocesso') || rawKey.includes('reproc')) {
      base.osReprocesso = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey.includes('tipo/parecer') || rawKey.includes('parecer')) {
      base.tipoParecer = val;
      base.isOficinaQr = true;
      matchedAnyField = true;
    } else if (rawKey === 'cdd') {
      base.cdd = val;
      matchedAnyField = true;
    } else if (rawKey === 'logo' || rawKey === 'marca') {
      base.logo = val;
      matchedAnyField = true;
    } else if (rawKey === 'modelo') {
      base.modelo = val;
      matchedAnyField = true;
    } else if (rawKey === 'etiqueta') {
      base.etiqueta = val;
      matchedAnyField = true;
    } else if (rawKey.includes('status/obs') || rawKey.includes('status')) {
      base.statusObs = val;
      matchedAnyField = true;
    } else if (rawKey === 'entrada') {
      base.entrada = val;
      matchedAnyField = true;
    }
  }

  base.isStructured = matchedAnyField;
  if ((!base.rg || base.rg === trimmed) && !matchedAnyField) {
    const inlineRgMatch = trimmed.match(/\bRG\s*[:#-]?\s*([A-Za-z0-9.-]{4,24})/i);
    if (inlineRgMatch) {
      base.rg = inlineRgMatch[1].trim();
      base.isStructured = true;
    }
  }
  return base;
}
