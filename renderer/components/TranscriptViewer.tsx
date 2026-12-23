import React, { useState, useMemo } from 'react';
import { Search, Check, Copy, Mic, Pause, X, ScrollText, UserPen } from 'lucide-react';
import type { RecordingPause, TranscriptSegment } from '@shared';
import { EmptyState, HighlightedText } from './ui/index';
import { speakerName } from '../lib/format';
import { pauseLabel, placePauses } from '../lib/pauses';

/** A segment with the display fields TranscriptViewer adds. */
interface IndexedSegment extends TranscriptSegment {
  _speaker: string;
  _key: string;
}

// `startTime` (seconds) is written by the STT providers; TranscriptSegment leaves it open.
function formatTime(value: unknown) {
  if (!value && value !== 0) return '';
  const seconds = Number(value);
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function PauseMark({ label }: { label: string }) {
  return (
    <li className="py-16 flex items-center gap-8 text-caption text-graphite">
      <Pause size={12} strokeWidth={2} fill="currentColor" aria-hidden="true" />
      {label}
    </li>
  );
}

export interface TranscriptViewerProps {
  transcript: TranscriptSegment[];
  /** Where the recording was paused; a mark shows each one. */
  pauses?: RecordingPause[];
  /** Opens the "Rename speakers" dialog; without it there is no button. */
  onRenameSpeakers?: () => void;
  /** Why speakers can't be renamed right now; null when they can. */
  renameDisabledReason?: string | null;
}

export default function TranscriptViewer({ transcript, pauses, onRenameSpeakers, renameDisabledReason = null }: TranscriptViewerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [chosenSpeaker, setSpeakerFilter] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Stable keys: position in the full transcript never changes while filtering.
  const indexed = useMemo<IndexedSegment[]>(() => {
    if (!Array.isArray(transcript)) return [];
    return transcript.map((seg, idx) => ({
      ...seg,
      _speaker: speakerName(seg.speaker),
      _key: `${speakerName(seg.speaker)}-${seg.startTime ?? ''}-${idx}`,
    }));
  }, [transcript]);

  const speakers = useMemo(() => [...new Set(indexed.map((seg) => seg._speaker))], [indexed]);
  // A renamed speaker's old name no longer filters anything.
  const speakerFilter = chosenSpeaker && speakers.includes(chosenSpeaker) ? chosenSpeaker : null;

  const segments = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return indexed.filter((seg) => {
      if (speakerFilter && seg._speaker !== speakerFilter) return false;
      if (!q) return true;
      return seg.text?.toLowerCase().includes(q) || seg._speaker.toLowerCase().includes(q);
    });
  }, [indexed, searchQuery, speakerFilter]);

  const copyAll = async () => {
    const { items, summary } = placePauses(indexed, pauses);
    const lines = items.map((item) => (item.type === 'pause'
      ? `[${pauseLabel(item.pause)}]`
      : `[${formatTime(item.segment.startTime)}] ${item.segment._speaker}: ${item.segment.text}`));
    const text = (summary ? [`[${summary}]`, ...lines] : lines).join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const clearFilters = () => {
    setSearchQuery('');
    setSpeakerFilter(null);
  };

  // Between filtered segments a mark would sit in the wrong place, so only the full list has them.
  const { items, summary: pausesLine } = placePauses(segments, segments.length === indexed.length ? pauses : null);

  if (!indexed.length) {
    return (
      <div className="pt-32">
        <EmptyState
          compact
          icon={<ScrollText size={24} strokeWidth={1.75} />}
          title="No transcript yet"
          message="Transcript entries will appear here after speech-to-text finishes."
        />
      </div>
    );
  }

  return (
    <div className="fade-in">
      {/* Toolbar — sticks to the top of the scrolling body */}
      <div className="sticky top-0 z-10 bg-paper pt-16 pb-16 border-b border-ink space-y-16">
        <div className="flex items-center gap-8">
          <div className="relative flex-1 min-w-0">
            <Search
              size={16}
              strokeWidth={1.75}
              className="absolute left-16 top-1/2 -translate-y-1/2 text-graphite pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search transcript"
              placeholder="Search transcript or speakers…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input pl-48 pr-48"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-4 top-1/2 -translate-y-1/2 icon-btn"
                aria-label="Clear search"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            )}
          </div>
          {onRenameSpeakers && (
            <button
              type="button"
              onClick={onRenameSpeakers}
              disabled={!!renameDisabledReason}
              title={renameDisabledReason || 'Give the speakers their names'}
              className="btn-ghost btn-sm flex-shrink-0"
            >
              <UserPen size={14} strokeWidth={1.75} aria-hidden="true" />
              Rename speakers
            </button>
          )}
          <button type="button" onClick={copyAll} className="btn-ghost btn-sm flex-shrink-0">
            {copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />}
            {copied ? 'Copied' : 'Copy all'}
          </button>
        </div>

        {speakers.length > 1 && (
          <div role="group" aria-label="Filter by speaker" className="flex items-center gap-8 flex-wrap">
            <button
              type="button"
              aria-pressed={!speakerFilter}
              onClick={() => setSpeakerFilter(null)}
              className={!speakerFilter ? 'chip-dark' : 'pill'}
            >
              All
            </button>
            {speakers.map((speaker) => {
              const active = speakerFilter === speaker;
              return (
                  <button
                    key={speaker}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSpeakerFilter(active ? null : speaker)}
                    className={active ? 'chip-dark' : 'pill'}
                  >
                    <span className="truncate max-w-[160px]">{speaker}</span>
                    {active && <X size={14} strokeWidth={2} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
  
          {(searchQuery || speakerFilter) && (
            <p className="text-caption text-graphite" aria-live="polite">
              Showing {segments.length} of {indexed.length} segment{indexed.length !== 1 ? 's' : ''}
              {speakerFilter ? ` · ${speakerFilter}` : ''}
              {searchQuery ? ` · “${searchQuery}”` : ''}
            </p>
          )}
        </div>
  
        {segments.length === 0 ? (
          <div className="py-64 text-center">
            <Mic size={24} strokeWidth={1.75} className="mx-auto mb-16 text-graphite" />
            <p className="text-body-sm text-graphite">No segments match your filters.</p>
            <button type="button" onClick={clearFilters} className="btn-quiet btn-sm mt-8 underline underline-offset-4">
              Clear filters
            </button>
          </div>
        ) : (
          <ol className="divide-y divide-graphite/40">
            {pausesLine && <PauseMark label={pausesLine} />}
            {items.map((item, i) => {
              if (item.type === 'pause') return <PauseMark key={`pause-${i}`} label={pauseLabel(item.pause)} />;
              const seg = item.segment;
              return (
              <li key={seg._key} className="py-24">
                <p className="flex items-baseline gap-8 flex-wrap">
                  <span className="text-body-sm font-medium text-ink">
                    <HighlightedText text={seg._speaker} query={searchQuery} />
                  </span>
                  <span className="text-caption text-graphite tabular">{formatTime(seg.startTime)}</span>
                </p>
                <p className="text-body-sm text-graphite mt-4">
                  <HighlightedText text={seg.text || ''} query={searchQuery} />
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
