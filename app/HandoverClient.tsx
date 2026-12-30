'use client';

import { useCallback, useEffect, useState } from 'react';
import type { HandoverItem, HandoverResponse, HotelInfo, Priority, RawEvent } from '../lib/types.ts';

interface SampleData {
  hotel: HotelInfo;
  events: RawEvent[];
  proseText: string;
}

const PRIORITY_SECTIONS: Array<{ key: Priority; label: string; hint: string }> = [
  { key: 'act', label: 'Act Now', hint: 'Immediate morning action required' },
  { key: 'pending', label: 'Pending / Follow-Up', hint: 'Track, verify, or decide today' },
  { key: 'fyi', label: 'FYI / Resolved', hint: 'Awareness only — no immediate fire' },
];

const STATE_LABELS: Record<HandoverItem['state'], string> = {
  still_open: 'Still Open',
  new_tonight: 'New Tonight',
  newly_resolved: 'Newly Resolved',
  resolved_earlier: 'Resolved Earlier',
};

export function HandoverClient() {
  const [sample, setSample] = useState<SampleData | null>(null);
  const [morningDate, setMorningDate] = useState<string>('2026-05-30');
  const [data, setData] = useState<HandoverResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<HandoverItem | null>(null);

  // Optional custom payload tester (supports unseen JSON events, prose logs, or HTML/XSS inputs)
  const [showCustom, setShowCustom] = useState<boolean>(false);
  const [customEventsText, setCustomEventsText] = useState<string>('');
  const [customProseText, setCustomProseText] = useState<string>('');

  const fetchHandover = useCallback(
    async (targetDate: string, feed: SampleData) => {
      setLoading(true);
      setError(null);
      setSelectedItem(null);

      try {
        const res = await fetch('/handover', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            hotel: feed.hotel,
            events: feed.events,
            proseText: feed.proseText,
            morningDate: targetDate,
          }),
        });

        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          const msg = payload?.error
            ? `${payload.error}${payload.details?.length ? ` (${payload.details.join('; ')})` : ''}`
            : `Request failed with HTTP ${res.status}`;
          setError(msg);
          setData(null);
          return;
        }

        const handover = payload as HandoverResponse;
        setData(handover);
        if (handover.items.length > 0) {
          setSelectedItem(handover.items[0]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error while generating handover.');
        setData(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Load Lumen Boutique Hotel sample data on mount and generate default 2026-05-30 handover
  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/sample-data');
        if (!res.ok) throw new Error(`Could not load sample hotel data (HTTP ${res.status})`);
        const loaded = (await res.json()) as SampleData;
        if (!active) return;
        setSample(loaded);
        setCustomEventsText(JSON.stringify(loaded.events, null, 2));
        setCustomProseText(loaded.proseText);
        await fetchHandover('2026-05-30', loaded);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to initialize sample data');
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchHandover]);

  const handleSelectDate = (date: string) => {
    setMorningDate(date);
    if (sample) {
      void fetchHandover(date, sample);
    }
  };

  const handleRunCustom = () => {
    if (!sample) return;
    try {
      const parsedEvents = JSON.parse(customEventsText);
      const customFeed: SampleData = {
        hotel: sample.hotel,
        events: parsedEvents,
        proseText: customProseText,
      };
      void fetchHandover(morningDate, customFeed);
    } catch {
      setError('Custom events JSON is malformed — fix JSON syntax and retry.');
    }
  };

  const handleRetry = () => {
    if (sample) {
      void fetchHandover(morningDate, sample);
    }
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div>
          <h1>
            {data?.hotel?.name ?? sample?.hotel?.name ?? 'Night-Shift Handover'} — 07:00 Briefing
          </h1>
          <p className="subtitle">
            {data?.shiftWindow
              ? `Shift window: ${data.shiftWindow.start} → ${data.shiftWindow.end} (${data.hotel?.timezone ?? '+08:00'})`
              : 'Action-first, source-grounded morning manager handover'}
          </p>
        </div>

        <div className="controls">
          <button
            type="button"
            className={morningDate === '2026-05-29' ? 'active-date' : ''}
            onClick={() => handleSelectDate('2026-05-29')}
            disabled={loading}
          >
            Fri 29 May
          </button>
          <button
            type="button"
            className={morningDate === '2026-05-30' ? 'active-date' : ''}
            onClick={() => handleSelectDate('2026-05-30')}
            disabled={loading}
          >
            Sat 30 May
          </button>
          <input
            type="date"
            aria-label="Handover morning date"
            value={morningDate}
            onChange={(e) => handleSelectDate(e.target.value)}
            disabled={loading}
          />
          <button
            type="button"
            onClick={() => setShowCustom((v) => !v)}
          >
            {showCustom ? 'Hide Custom Input' : 'Test Custom Input'}
          </button>
        </div>
      </header>

      {showCustom && (
        <section className="custom-panel" aria-label="Custom handover input">
          <strong>Test unseen events / prose log (calls the same POST /handover endpoint):</strong>
          <label>
            Events JSON array:
            <textarea
              value={customEventsText}
              onChange={(e) => setCustomEventsText(e.target.value)}
            />
          </label>
          <label>
            Free-text prose log:
            <textarea
              value={customProseText}
              onChange={(e) => setCustomProseText(e.target.value)}
            />
          </label>
          <div>
            <button type="button" className="primary" onClick={handleRunCustom} disabled={loading}>
              Generate Handover from Custom Input
            </button>
          </div>
        </section>
      )}

      {error && (
        <div className="error-box" role="alert">
          <div>
            <strong>Handover generation failed:</strong> {error}
          </div>
          <button type="button" onClick={handleRetry} disabled={loading}>
            Retry
          </button>
        </div>
      )}

      {loading && (
        <div className="loading-box" aria-live="polite">
          Reconciling structured events and night logs for <strong>{morningDate}</strong> (cutoff 07:00)...
        </div>
      )}

      {!loading && data && (
        <>
          {data.warnings.length > 0 && (
            <section className="warnings-box" aria-label="Handover warnings">
              <h2>Warnings &amp; Data Integrity Flags ({data.warnings.length})</h2>
              <ul>
                {data.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid-main">
            <div>
              {data.items.length === 0 ? (
                <div className="section-card">
                  <p className="item-text">
                    No handover items returned for {data.morningDate}. Check the warnings above to verify the feed.
                  </p>
                </div>
              ) : (
                PRIORITY_SECTIONS.map((sec) => {
                  const items = data.items.filter((i) => i.priority === sec.key);
                  if (items.length === 0) return null;
                  return (
                    <section key={sec.key} className="section-card">
                      <div className="section-header">
                        <h2>{sec.label} ({items.length})</h2>
                        <span className="subtitle">{sec.hint}</span>
                      </div>
                      <ul className="item-list">
                        {items.map((item, idx) => {
                          const isSelected = selectedItem === item;
                          return (
                            <li
                              key={`${sec.key}-${idx}`}
                              className={`item-card${isSelected ? ' selected' : ''}`}
                              onClick={() => setSelectedItem(item)}
                            >
                              <div className="item-meta">
                                <span className={`pill pill-${item.priority}`}>{item.priority}</span>
                                <span className="pill pill-state">{STATE_LABELS[item.state]}</span>
                                {item.room && <span className="pill pill-room">Room {item.room}</span>}
                              </div>
                              {/* Rendered strictly as React text node — safe against HTML/XSS */}
                              <p className="item-text">{item.text}</p>
                              <div className="ref-row">
                                {item.refs.map((refId) => (
                                  <button
                                    key={refId}
                                    type="button"
                                    className="ref-chip"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedItem(item);
                                    }}
                                  >
                                    {refId}
                                  </button>
                                ))}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })
              )}
            </div>

            <aside className="inspector" aria-label="Source evidence inspector">
              <h2>Source Evidence Inspector</h2>
              {!selectedItem ? (
                <p className="subtitle">Click any handover item to inspect verbatim underlying logs.</p>
              ) : (
                <>
                  <p className="subtitle">
                    Showing {selectedItem.refs.length} verbatim source record(s) grounding the selected item:
                  </p>
                  {selectedItem.refs.map((refId) => {
                    const src = data.sources[refId];
                    if (!src) return null;
                    return (
                      <div key={refId} className="source-block">
                        <div className="source-head">
                          <strong>{refId} ({src.format})</strong>
                          <span>{src.timestamp ?? src.shiftLabel ?? 'undated'}</span>
                        </div>
                        {(src.room || src.guest || src.status) && (
                          <div className="source-head">
                            <span>
                              {[
                                src.room ? `Room ${src.room}` : null,
                                src.guest ? `Guest: ${src.guest}` : null,
                                src.status ? `Status: ${src.status}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                        )}
                        {/* Safe verbatim rendering: plain text node, never dangerouslySetInnerHTML */}
                        <pre className="source-verbatim">{src.text}</pre>
                      </div>
                    );
                  })}
                </>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
