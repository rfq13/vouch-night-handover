import type { InternalSource } from './types.ts';
import { computeShiftWindow, isValidCalendarDate, parseDateString } from './validation.ts';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Extracts a shift morning date (YYYY-MM-DD) from a prose section heading when present.
 * Prefers the second date when a range is given (e.g. "Wed 27 May -> morning Thu 28 May" => "2026-05-28").
 */
export function inferMorningDateFromHeader(header: string, referenceYear: number): string | null {
  const candidates: string[] = [];

  // 1. ISO dates YYYY-MM-DD
  for (const m of header.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      candidates.push(`${y}-${pad2(mo)}-${pad2(d)}`);
    }
  }

  // 2. "28 May 2026" or "28 May"
  for (const m of header.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\b/g)) {
    const day = Number(m[1]);
    const month = MONTHS[m[2].toLowerCase()];
    const year = m[3] ? Number(m[3]) : referenceYear;
    if (month && isValidCalendarDate(year, month, day)) {
      candidates.push(`${year}-${pad2(month)}-${pad2(day)}`);
    }
  }

  // 3. "May 28, 2026" or "May 28"
  for (const m of header.matchAll(/\b([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/g)) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : referenceYear;
    if (month && isValidCalendarDate(year, month, day)) {
      candidates.push(`${year}-${pad2(month)}-${pad2(day)}`);
    }
  }

  if (candidates.length === 0) return null;
  // For "Night of 27 May -> morning 28 May", the morning date is the latest date mentioned in the heading.
  return candidates.sort()[candidates.length - 1];
}

function isBoilerplateLine(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (/^-{3,}$/.test(t) || /^\*{3,}$/.test(t)) return true;
  if (/^#\s+/.test(t)) return true; // Top-level document title
  if (/^>\s*/.test(t) && /free text|reconciled with|structured events|relief staffer/i.test(t)) {
    return true;
  }
  // Pure sign-offs or transitional intros with zero operational facts
  if (/^(few things to pass on|that's it from me|thanks|best|hi all|hello)[.:,\s]*$/i.test(t)) {
    return true;
  }
  return false;
}

export interface ParsedProseResult {
  included: InternalSource[];
  excludedFutureCount: number;
  warnings: string[];
}

/**
 * Splits free-text / markdown night logs into verbatim source chunks with deterministic IDs
 * (`prose_001`, `prose_002`, ...) and excludes sections dated strictly after `morningDate`.
 */
export function parseProseLog(
  proseText: string,
  morningDate: string,
  timezone: string,
): ParsedProseResult {
  const trimmed = proseText.trim();
  if (!trimmed) {
    return { included: [], excludedFutureCount: 0, warnings: [] };
  }

  const refDate = parseDateString(morningDate);
  const referenceYear = refDate ? refDate.year : new Date().getUTCFullYear();
  const targetWindow = computeShiftWindow(morningDate, timezone);

  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  let currentHeader: string | undefined;
  let currentSectionDate: string | null = null;
  let currentParagraph: string[] = [];

  interface RawChunk {
    text: string;
    header?: string;
    sectionDate: string | null;
  }

  const rawChunks: RawChunk[] = [];

  const flushParagraph = () => {
    if (currentParagraph.length === 0) return;
    const text = currentParagraph.join('\n').trim();
    currentParagraph = [];
    if (!isBoilerplateLine(text)) {
      rawChunks.push({ text, header: currentHeader, sectionDate: currentSectionDate });
    }
  };

  for (const line of lines) {
    const clean = line.trim();
    // Section heading (## or ###)
    if (/^#{2,3}\s+/.test(clean)) {
      flushParagraph();
      currentHeader = clean.replace(/^#{2,3}\s+/, '').trim();
      currentSectionDate = inferMorningDateFromHeader(currentHeader, referenceYear);
      continue;
    }
    // Horizontal divider or blank line ends current paragraph/bullet
    if (!clean || /^-{3,}$/.test(clean)) {
      flushParagraph();
      continue;
    }
    // Top-level # title or explanatory blockquote
    if (/^#\s+/.test(clean)) {
      flushParagraph();
      continue;
    }
    // New markdown bullet starts a separate chunk for crisp, granular citations
    if (/^[-*•]\s+/.test(clean)) {
      flushParagraph();
      currentParagraph.push(clean.replace(/^[-*•]\s+/, '').trim());
      continue;
    }
    currentParagraph.push(clean);
  }
  flushParagraph();

  const included: InternalSource[] = [];
  let excludedFutureCount = 0;
  const warnings: string[] = [];
  let hasUnscopedProse = false;
  let seq = 1;

  for (const chunk of rawChunks) {
    let epochMs: number | null = null;
    let bucket: 'prior' | 'tonight' | 'unknown' = 'unknown';

    if (chunk.sectionDate) {
      const secWindow = computeShiftWindow(chunk.sectionDate, timezone);
      epochMs = secWindow.cutoffMs;
      if (secWindow.cutoffMs > targetWindow.cutoffMs) {
        excludedFutureCount += 1;
        continue;
      }
      bucket = chunk.sectionDate === morningDate ? 'tonight' : 'prior';
    } else {
      hasUnscopedProse = true;
    }

    const id = `prose_${String(seq).padStart(3, '0')}`;
    seq += 1;
    included.push({
      id,
      format: 'prose',
      text: chunk.text,
      shiftLabel: chunk.header ?? (chunk.sectionDate ? `Shift ending ${chunk.sectionDate} 07:00` : 'Undated prose log'),
      epochMs,
      bucket,
    });
  }

  if (hasUnscopedProse && included.length > 0) {
    warnings.push('Some prose log entries had no explicit shift date header; verify timing against hotel records.');
  }

  return { included, excludedFutureCount, warnings };
}
