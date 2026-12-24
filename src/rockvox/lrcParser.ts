import type { RockvoxLyricsLine } from '../types/rockvox';

const LRC_TIME_RE = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

/**
 * Parsea texto estándar LRC ([mm:ss.xx]) en líneas ordenadas cronológicamente.
 */
export function parseLrc(lrcContent: string): RockvoxLyricsLine[] {
  const rawLines = lrcContent.split(/\r?\n/);
  const entries: { startSec: number; text: string }[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const matches = [...trimmed.matchAll(LRC_TIME_RE)];
    if (matches.length === 0) continue;

    const text = trimmed.replace(LRC_TIME_RE, '').trim();
    if (!text) continue;

    for (const m of matches) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const fracRaw = m[3] ?? '0';
      const frac =
        fracRaw.length === 3
          ? Number(fracRaw) / 1000
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 10;
      entries.push({ startSec: Number((mins * 60 + secs + frac).toFixed(3)), text });
    }
  }

  entries.sort((a, b) => a.startSec - b.startSec);

  return entries.map((item, i) => ({
    id: i + 1,
    startSec: item.startSec,
    endSec: entries[i + 1] ? entries[i + 1].startSec : item.startSec + 4.0,
    text: item.text,
    confidence: 1.0,
    uncertain: false,
  }));
}

/**
 * Búsqueda binaria O(log n) de la línea de letra activa para un tiempo dado.
 */
export function findActiveLyricsIndex(
  lines: readonly RockvoxLyricsLine[],
  currentTimeSec: number
): number {
  if (lines.length === 0) return -1;
  if (currentTimeSec < lines[0].startSec) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  let best = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startSec <= currentTimeSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}
