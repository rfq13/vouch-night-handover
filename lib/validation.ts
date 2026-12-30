import { z } from 'zod';
import type { HandoverRequest, HotelInfo, RawEvent } from './types.ts';

export class ValidationError extends Error {
  readonly status = 400;
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TZ_RE = /^(Z|([+-])(\d{2}):(\d{2}))$/;
const ISO_TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function parseTimezoneOffsetMinutes(tz: string): number | null {
  const m = TZ_RE.exec(tz.trim());
  if (!m) return null;
  if (m[1] === 'Z') return 0;
  const sign = m[2] === '+' ? 1 : -1;
  const hours = Number(m[3]);
  const mins = Number(m[4]);
  if (hours > 23 || mins > 59) return null;
  if (hours > 14) return null;
  return sign * (hours * 60 + mins);
}

export function parseDateString(dateStr: string): { year: number; month: number; day: number } | null {
  const m = DATE_RE.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

export function parseStrictTimestampMs(ts: string): number | null {
  const m = ISO_TS_RE.exec(ts.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  if (!isValidCalendarDate(year, month, day)) return null;
  if (hour > 23 || min > 59 || sec > 59) return null;
  if (parseTimezoneOffsetMinutes(m[7]) === null) return null;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? null : parsed;
}

export interface ShiftWindow {
  shiftStartIso: string;
  cutoffIso: string;
  shiftStartMs: number;
  cutoffMs: number;
  prevDateStr: string;
}

/**
 * Computes the overnight shift window ending at 07:00 on morningDate in hotel.timezone,
 * starting at 23:00 on the previous calendar day.
 */
export function computeShiftWindow(morningDate: string, timezone: string): ShiftWindow {
  const parsedDate = parseDateString(morningDate);
  const offsetMin = parseTimezoneOffsetMinutes(timezone);
  if (!parsedDate || offsetMin === null) {
    throw new ValidationError('Invalid morningDate or hotel timezone');
  }

  const prevUtc = new Date(Date.UTC(parsedDate.year, parsedDate.month - 1, parsedDate.day - 1));
  const prevDateStr = [
    String(prevUtc.getUTCFullYear()).padStart(4, '0'),
    String(prevUtc.getUTCMonth() + 1).padStart(2, '0'),
    String(prevUtc.getUTCDate()).padStart(2, '0'),
  ].join('-');

  const tzSuffix = timezone.trim() === 'Z' ? 'Z' : timezone.trim();
  const shiftStartIso = `${prevDateStr}T23:00:00${tzSuffix}`;
  const cutoffIso = `${morningDate.trim()}T07:00:00${tzSuffix}`;
  const shiftStartMs = Date.parse(shiftStartIso);
  const cutoffMs = Date.parse(cutoffIso);

  return { shiftStartIso, cutoffIso, shiftStartMs, cutoffMs, prevDateStr };
}

const HotelSchema = z.object({
  id: z.string().trim().min(1, 'hotel.id must be a non-empty string'),
  name: z.string().trim().min(1, 'hotel.name must be a non-empty string'),
  timezone: z.string().trim().refine(
    (v) => parseTimezoneOffsetMinutes(v) !== null,
    'hotel.timezone must be a valid UTC offset like "+08:00" or "Z"',
  ),
  rooms: z.number().int().positive().optional(),
});

const RawEventSchema = z.object({
  id: z.string().trim().min(1, 'event.id must be a non-empty string'),
  timestamp: z.string().trim().refine(
    (v) => parseStrictTimestampMs(v) !== null,
    'event.timestamp must be a valid ISO-8601 timestamp with timezone offset',
  ),
  type: z.string().trim().min(1, 'event.type must be a non-empty string'),
  room: z.string().nullable().optional(),
  guest: z.string().nullable().optional(),
  description: z.string().min(1, 'event.description must be a non-empty string'),
  status: z.string().nullable().optional(),
});

const HandoverRequestSchema = z.object({
  hotel: HotelSchema,
  events: z.array(RawEventSchema),
  proseText: z.string(),
  morningDate: z.string().trim().refine(
    (v) => parseDateString(v) !== null,
    'morningDate must be a valid calendar date in YYYY-MM-DD format',
  ),
});

export function validateHandoverRequest(raw: unknown): HandoverRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  const parsed = HandoverRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    throw new ValidationError('Invalid handover request payload', details);
  }

  // Ensure event IDs are unique to avoid ambiguous citation mapping
  const seenIds = new Set<string>();
  for (const evt of parsed.data.events) {
    if (seenIds.has(evt.id)) {
      throw new ValidationError('Duplicate event ID in request payload', [`Duplicate id: ${evt.id}`]);
    }
    seenIds.add(evt.id);
  }

  return parsed.data as HandoverRequest & { hotel: HotelInfo; events: RawEvent[] };
}
