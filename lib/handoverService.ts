import crypto from 'node:crypto';
import type { HandoverResponse, InternalSource } from './types.ts';
import { computeShiftWindow, parseStrictTimestampMs, validateHandoverRequest } from './validation.ts';
import { parseProseLog } from './proseParser.ts';
import { detectAmbiguousRelativeDates, detectPromptInjections } from './security.ts';
import { defaultGeminiSynthesizer, type SynthesizerFn } from './synthesizer.ts';
import { verifyAndAssembleHandover } from './verifier.ts';
import { logStructured } from './logger.ts';

export interface GenerateHandoverOptions {
  synthesizer?: SynthesizerFn;
  requestId?: string;
}

export async function generateHandover(
  rawBody: unknown,
  options: GenerateHandoverOptions = {},
): Promise<HandoverResponse> {
  const startedAt = Date.now();
  const requestId = options.requestId ?? crypto.randomUUID();
  const synthesizer = options.synthesizer ?? defaultGeminiSynthesizer;

  // 1. Strict input validation (throws ValidationError -> 400)
  const req = validateHandoverRequest(rawBody);
  const shiftWindow = computeShiftWindow(req.morningDate, req.hotel.timezone);

  // 2. Sort structured events strictly by parsed timestamp & enforce 07:00 cutoff
  const eligibleSourcesList: InternalSource[] = [];
  let excludedFutureEvents = 0;

  const sortedEvents = [...req.events].sort((a, b) => {
    const ta = parseStrictTimestampMs(a.timestamp) ?? 0;
    const tb = parseStrictTimestampMs(b.timestamp) ?? 0;
    return ta - tb;
  });

  for (const evt of sortedEvents) {
    const epochMs = parseStrictTimestampMs(evt.timestamp)!;
    if (epochMs > shiftWindow.cutoffMs) {
      excludedFutureEvents += 1;
      continue;
    }
    const bucket = epochMs >= shiftWindow.shiftStartMs ? 'tonight' : 'prior';
    eligibleSourcesList.push({
      id: evt.id,
      format: 'event',
      text: evt.description,
      timestamp: evt.timestamp,
      type: evt.type,
      room: evt.room ?? null,
      guest: evt.guest ?? null,
      status: evt.status ?? null,
      epochMs,
      bucket,
    });
  }

  // 3. Parse prose log into verbatim chunks & exclude future prose shifts
  const proseResult = parseProseLog(req.proseText, req.morningDate, req.hotel.timezone);
  eligibleSourcesList.push(...proseResult.included);

  const preWarnings: string[] = [...proseResult.warnings];

  // 4. Empty feed guard: NEVER claim "all clear" when there is no input
  if (eligibleSourcesList.length === 0) {
    const emptyWarning =
      excludedFutureEvents > 0 || proseResult.excludedFutureCount > 0
        ? `No input received on or before ${shiftWindow.cutoffIso} (${excludedFutureEvents + proseResult.excludedFutureCount} later entry/entries excluded); verify the feed and selected morningDate.`
        : 'No input received; verify the feed.';

    const response: HandoverResponse = {
      morningDate: req.morningDate,
      hotel: { id: req.hotel.id, name: req.hotel.name, timezone: req.hotel.timezone },
      shiftWindow: { start: shiftWindow.shiftStartIso, end: shiftWindow.cutoffIso },
      items: [],
      sources: {},
      warnings: [emptyWarning],
    };

    logStructured({
      level: 'warn',
      event: 'handover_empty_feed',
      requestId,
      hotelId: req.hotel.id,
      hotelName: req.hotel.name,
      morningDate: req.morningDate,
      timezone: req.hotel.timezone,
      includedEvents: 0,
      excludedFutureEvents,
      proseChunks: 0,
      excludedFutureProse: proseResult.excludedFutureCount,
      itemCount: 0,
      warningCount: 1,
      durationMs: Date.now() - startedAt,
      statusCode: 200,
      why: 'empty_eligible_input',
    });

    return response;
  }

  // 5. Scan deterministically for untrusted prompt-injection payloads & ambiguous after-midnight relative dates
  const injectionFindings = detectPromptInjections(eligibleSourcesList);
  const ambiguousDates = detectAmbiguousRelativeDates(eligibleSourcesList);
  for (const amb of ambiguousDates) {
    preWarnings.push(amb.warning);
  }

  const eligibleMap = new Map<string, InternalSource>();
  for (const src of eligibleSourcesList) {
    eligibleMap.set(src.id, src);
  }

  // 6. Synthesize consolidated handover via model (throws GenerationError -> 502/503 on failure)
  let draftResult: { draft: { items: HandoverResponse['items']; warnings: string[] }; model: string };
  try {
    draftResult = await synthesizer({
      hotel: req.hotel,
      morningDate: req.morningDate,
      shiftWindow,
      sources: eligibleSourcesList,
    });
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logStructured({
      level: 'error',
      event: 'handover_generation_failed',
      requestId,
      hotelId: req.hotel.id,
      hotelName: req.hotel.name,
      morningDate: req.morningDate,
      timezone: req.hotel.timezone,
      includedEvents: sortedEvents.length - excludedFutureEvents,
      excludedFutureEvents,
      proseChunks: proseResult.included.length,
      excludedFutureProse: proseResult.excludedFutureCount,
      injectionFlags: injectionFindings.map((f) => `${f.sourceId}:${f.matchedPattern}`),
      durationMs: Date.now() - startedAt,
      statusCode: 502,
      why,
    });
    throw err;
  }

  // 7. Deterministic grounding, temporal consistency & anti-injection verification gate
  try {
    const verified = verifyAndAssembleHandover(draftResult.draft, {
      morningDate: req.morningDate,
      hotel: req.hotel,
      shiftWindow,
      eligibleSources: eligibleMap,
      injectionFindings,
      preWarnings,
    });

    logStructured({
      level:
        verified.droppedItems > 0 ||
        verified.autoSurfacedItems > 0 ||
        injectionFindings.length > 0
          ? 'warn'
          : 'info',
      event: 'handover_generated',
      requestId,
      hotelId: req.hotel.id,
      hotelName: req.hotel.name,
      morningDate: req.morningDate,
      timezone: req.hotel.timezone,
      includedEvents: sortedEvents.length - excludedFutureEvents,
      excludedFutureEvents,
      proseChunks: proseResult.included.length,
      excludedFutureProse: proseResult.excludedFutureCount,
      itemCount: verified.response.items.length,
      warningCount: verified.response.warnings.length,
      injectionFlags: injectionFindings.map((f) => `${f.sourceId}:${f.matchedPattern}`),
      model: draftResult.model,
      durationMs: Date.now() - startedAt,
      statusCode: 200,
      why:
        verified.droppedItems > 0
          ? `dropped_${verified.droppedItems}_ungrounded_items`
          : verified.autoSurfacedItems > 0
            ? `auto_surfaced_${verified.autoSurfacedItems}_uncovered_sources`
            : verified.stateCorrections > 0
              ? `corrected_${verified.stateCorrections}_temporal_states`
              : 'ok',
    });

    return verified.response;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logStructured({
      level: 'error',
      event: 'handover_verification_failed',
      requestId,
      hotelId: req.hotel.id,
      hotelName: req.hotel.name,
      morningDate: req.morningDate,
      timezone: req.hotel.timezone,
      model: draftResult.model,
      injectionFlags: injectionFindings.map((f) => `${f.sourceId}:${f.matchedPattern}`),
      durationMs: Date.now() - startedAt,
      statusCode: 502,
      why,
    });
    throw err;
  }
}
