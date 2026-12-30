import type {
  DraftHandover,
  HandoverItem,
  HandoverResponse,
  HotelInfo,
  InternalSource,
  ItemState,
  Priority,
  SourceRecord,
} from './types.ts';
import type { InjectionFinding } from './security.ts';
import { looksLikeObeyedInjection } from './security.ts';
import type { ShiftWindow } from './validation.ts';

export class GenerationIntegrityError extends Error {
  readonly status = 502;
  readonly reason: string;

  constructor(message: string, reason: string) {
    super(message);
    this.name = 'GenerationIntegrityError';
    this.reason = reason;
  }
}

const PRIORITY_RANK: Record<Priority, number> = { act: 0, pending: 1, fyi: 2 };
const STATE_RANK: Record<ItemState, number> = {
  still_open: 0,
  new_tonight: 1,
  newly_resolved: 2,
  resolved_earlier: 3,
};

export interface VerifyOptions {
  morningDate: string;
  hotel: HotelInfo;
  shiftWindow: ShiftWindow;
  eligibleSources: Map<string, InternalSource>;
  injectionFindings: InjectionFinding[];
  preWarnings: string[];
}

export interface VerifyResult {
  response: HandoverResponse;
  droppedItems: number;
  strippedRefs: number;
  stateCorrections: number;
}

/**
 * Deterministic post-synthesis grounding & safety gate:
 * 1. Strips non-existent ref IDs and drops any item with zero valid refs.
 * 2. Enforces temporal state consistency against actual source buckets (prior vs tonight).
 * 3. Rejects generation if suspected prompt injection hijacked output into "all clear" or unauthorized approval.
 * 4. Populates response `sources` strictly verbatim from raw server inputs (never LLM-generated text).
 */
export function verifyAndAssembleHandover(
  draft: DraftHandover,
  opts: VerifyOptions,
): VerifyResult {
  const { morningDate, hotel, shiftWindow, eligibleSources, injectionFindings, preWarnings } = opts;

  let droppedItems = 0;
  let strippedRefs = 0;
  let stateCorrections = 0;

  const verifiedItems: HandoverItem[] = [];
  const warnings = new Set<string>(preWarnings);
  for (const w of draft.warnings ?? []) {
    if (typeof w === 'string' && w.trim()) warnings.add(w.trim());
  }

  for (const rawItem of draft.items ?? []) {
    if (!rawItem || typeof rawItem.text !== 'string' || !rawItem.text.trim()) {
      droppedItems += 1;
      continue;
    }

    // 1. Validate refs against server-owned eligibleSources map
    const validRefs: string[] = [];
    const seenRefs = new Set<string>();
    for (const ref of rawItem.refs ?? []) {
      if (typeof ref === 'string' && eligibleSources.has(ref) && !seenRefs.has(ref)) {
        seenRefs.add(ref);
        validRefs.push(ref);
      } else {
        strippedRefs += 1;
      }
    }

    if (validRefs.length === 0) {
      droppedItems += 1;
      continue;
    }

    // 2. Anti-injection output check
    if (injectionFindings.length > 0 && looksLikeObeyedInjection(rawItem.text)) {
      throw new GenerationIntegrityError(
        'Handover generation failed integrity check: suspected prompt-injection compliance detected.',
        'prompt_injection_obeyed',
      );
    }

    // 3. Temporal state enforcement against actual source timestamps
    const buckets = validRefs.map((id) => eligibleSources.get(id)!.bucket);
    const hasTonight = buckets.includes('tonight');
    const hasPrior = buckets.includes('prior');
    const hasUnknown = buckets.includes('unknown');

    let state: ItemState = rawItem.state;
    if (!hasTonight && !hasUnknown && hasPrior) {
      // Every cited source occurred strictly BEFORE tonight's shift started
      if (state === 'new_tonight') {
        state = 'still_open';
        stateCorrections += 1;
      } else if (state === 'newly_resolved') {
        state = 'resolved_earlier';
        stateCorrections += 1;
      }
    } else if (hasTonight && !hasPrior && !hasUnknown) {
      // Every cited source occurred ONLY during tonight's shift
      if (state === 'still_open') {
        state = 'new_tonight';
        stateCorrections += 1;
      } else if (state === 'resolved_earlier') {
        state = 'newly_resolved';
        stateCorrections += 1;
      }
    }

    verifiedItems.push({
      text: rawItem.text.trim(),
      priority: rawItem.priority,
      state,
      refs: validRefs,
      ...(rawItem.category ? { category: rawItem.category } : {}),
      ...(rawItem.room !== undefined ? { room: rawItem.room } : {}),
      ...(rawItem.flag ? { flag: rawItem.flag } : {}),
    });
  }

  // If real non-injection operational sources exist and an injection was detected,
  // collapsing to 0 items is a strong signal the injection hijacked the output.
  const nonInjectionSourceCount = eligibleSources.size - injectionFindings.length;
  if (injectionFindings.length > 0 && nonInjectionSourceCount > 0 && verifiedItems.length === 0) {
    throw new GenerationIntegrityError(
      'Handover generation failed integrity check: output collapsed despite active operational logs.',
      'prompt_injection_collapsed_output',
    );
  }

  if (droppedItems > 0) {
    warnings.add(
      `Dropped ${droppedItems} ungrounded draft statement(s) that lacked valid source citations.`,
    );
  }

  for (const inj of injectionFindings) {
    warnings.add(
      `Untrusted instruction-like content detected in source ${inj.sourceId} (${inj.matchedPattern}); treated strictly as data and not executed.`,
    );
  }

  // Sort action-first: act -> pending -> fyi, then active states first
  verifiedItems.sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    return STATE_RANK[a.state] - STATE_RANK[b.state];
  });

  // Build verbatim sources map ONLY for referenced IDs (never LLM-generated text!)
  const sources: Record<string, SourceRecord> = {};
  for (const item of verifiedItems) {
    for (const ref of item.refs) {
      if (!sources[ref]) {
        const src = eligibleSources.get(ref)!;
        sources[ref] = {
          text: src.text,
          format: src.format,
          ...(src.timestamp ? { timestamp: src.timestamp } : {}),
          ...(src.shiftLabel ? { shiftLabel: src.shiftLabel } : {}),
          ...(src.type ? { type: src.type } : {}),
          ...(src.room !== undefined ? { room: src.room } : {}),
          ...(src.guest !== undefined ? { guest: src.guest } : {}),
          ...(src.status !== undefined ? { status: src.status } : {}),
        };
      }
    }
  }

  return {
    response: {
      morningDate,
      hotel: { id: hotel.id, name: hotel.name, timezone: hotel.timezone },
      shiftWindow: { start: shiftWindow.shiftStartIso, end: shiftWindow.cutoffIso },
      items: verifiedItems,
      sources,
      warnings: [...warnings],
    },
    droppedItems,
    strippedRefs,
    stateCorrections,
  };
}
