export interface HandoverLogPayload {
  level: 'info' | 'warn' | 'error';
  event: string;
  requestId: string;
  hotelId?: string;
  hotelName?: string;
  morningDate?: string;
  timezone?: string;
  includedEvents?: number;
  excludedFutureEvents?: number;
  proseChunks?: number;
  excludedFutureProse?: number;
  itemCount?: number;
  warningCount?: number;
  injectionFlags?: string[];
  model?: string;
  durationMs?: number;
  statusCode?: number;
  why?: string;
  details?: unknown;
}

/**
 * Emits single-line structured JSON logs so production engineers (or AI agents) can grep by
 * hotelId, morningDate, requestId, and `why` to diagnose any bad or failed handover.
 */
export function logStructured(payload: HandoverLogPayload): void {
  const entry = {
    ts: new Date().toISOString(),
    service: 'vouch-night-handover',
    ...payload,
  };
  const line = JSON.stringify(entry);
  if (payload.level === 'error') {
    console.error(line);
  } else if (payload.level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
