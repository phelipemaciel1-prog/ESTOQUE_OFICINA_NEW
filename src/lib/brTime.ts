const SP_TZ = 'America/Sao_Paulo';

function getSpParts(date: Date = new Date()): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map;
}

/** YYYY-MM-DD in America/Sao_Paulo */
export function getTodayIsoSp(date: Date = new Date()): string {
  const p = getSpParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** DD/MM/YYYY in America/Sao_Paulo */
export function getTodayBrSp(date: Date = new Date()): string {
  const p = getSpParts(date);
  return `${p.day}/${p.month}/${p.year}`;
}

/** DD/MM/YYYY HH:mm in America/Sao_Paulo */
export function getNowBrSp(date: Date = new Date()): string {
  const p = getSpParts(date);
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${p.day}/${p.month}/${p.year} ${hh}:${p.minute}`;
}

/** HH:mm in America/Sao_Paulo */
export function getNowTimeSp(date: Date = new Date()): string {
  const p = getSpParts(date);
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${hh}:${p.minute}`;
}

/** YYYY-MM-DD shifted by deltaDays from today in America/Sao_Paulo */
export function getRelativeIsoSp(deltaDays: number): string {
  const todayIso = getTodayIsoSp();
  const [y, m, d] = todayIso.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = utcDate.getUTCFullYear();
  const mm = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** First day of current month YYYY-MM-01 in America/Sao_Paulo */
export function getStartOfMonthIsoSp(date: Date = new Date()): string {
  const p = getSpParts(date);
  return `${p.year}-${p.month}-01`;
}

/** Difference in whole calendar days: (isoB - isoA), using YYYY-MM-DD strings */
export function diffCalendarDaysIso(isoA: string, isoB: string): number | null {
  const ma = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoA || '').trim());
  const mb = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoB || '').trim());
  if (!ma || !mb) return null;
  const utcA = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
  const utcB = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
  return Math.floor((utcB - utcA) / 86400000);
}
