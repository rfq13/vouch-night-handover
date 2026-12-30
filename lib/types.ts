export type Priority = 'act' | 'pending' | 'fyi';

export type ItemState =
  | 'still_open'
  | 'newly_resolved'
  | 'new_tonight'
  | 'resolved_earlier';

export interface HotelInfo {
  id: string;
  name: string;
  timezone: string;
  rooms?: number;
}

export interface RawEvent {
  id: string;
  timestamp: string;
  type: string;
  room?: string | null;
  guest?: string | null;
  description: string;
  status?: string | null;
}

export interface HandoverRequest {
  hotel: HotelInfo;
  events: RawEvent[];
  proseText: string;
  morningDate: string;
}

export interface SourceRecord {
  text: string;
  format: 'event' | 'prose';
  timestamp?: string;
  shiftLabel?: string;
  type?: string;
  room?: string | null;
  guest?: string | null;
  status?: string | null;
}

export interface InternalSource extends SourceRecord {
  id: string;
  /** Parsed UTC epoch ms when known (event timestamp or inferred prose shift cutoff). */
  epochMs: number | null;
  /** Temporal bucket relative to the requested morningDate shift window. */
  bucket: 'prior' | 'tonight' | 'unknown';
}

export interface HandoverItem {
  text: string;
  priority: Priority;
  state: ItemState;
  refs: string[];
  category?: string;
  room?: string | null;
  flag?: string | null;
}

export interface HandoverResponse {
  morningDate: string;
  hotel?: {
    id: string;
    name: string;
    timezone: string;
  };
  shiftWindow?: {
    start: string;
    end: string;
  };
  items: HandoverItem[];
  sources: Record<string, SourceRecord>;
  warnings: string[];
}

export interface DraftHandover {
  items: HandoverItem[];
  warnings: string[];
}
