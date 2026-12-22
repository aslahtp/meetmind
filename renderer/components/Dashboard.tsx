import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Mic,
  RefreshCw,
  Upload,
  X,
  ArrowRight,
  ClipboardList,
  Search,
} from 'lucide-react';
import type { CalendarEvent, RendererConfig, Session } from '@shared';
import { useApp } from '../lib/app-context';
import type { SetupState } from '../lib/providers';
import PasteTranscriptModal from './PasteTranscriptModal';
import UpcomingMeetings from './UpcomingMeetings';
import { SessionList, SessionListSkeleton } from './SessionCard';
import {
  IconButton,
  ExpandingButton,
  StepBadge,
  EmptyState,
  Skeleton,
  StatusDot,
} from './ui/index';
import { getSessionDuration, formatMinutes } from '../lib/format';
import { useDelayedFlag, useSessionActions, SKELETON_DELAY_MS } from '../lib/hooks';
import { useScrollMemory, requestFocus } from '../lib/scrollMemory';
import { greeting } from '../lib/greeting';

export { greeting };

// One bordered strip with hairline-separated cells instead of four tall cards.
interface Stat {
  label: string;
  value: string | number;
  caption: string;
}

function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <dl className="grid grid-cols-2 md:grid-cols-4 rounded-card border border-ink overflow-hidden mb-32">
      {stats.map(({ label, value, caption }, i) => (
        <div
          key={label}
          title={caption}
          className={`px-24 py-16 border-ink ${i > 0 ? 'md:border-l' : ''} ${i % 2 === 1 ? 'border-l' : ''} ${
            i >= 2 ? 'border-t md:border-t-0' : ''
          }`}
        >
          <dt className="eyebrow">{label}</dt>
          <dd className="text-subheading font-medium text-ink tabular mt-4">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Slim sticky bar shared by the loaded and loading states: greeting left, actions right, and
// the meeting count centred in whatever space is left between them.
function DashboardToolbar({ subtitle, actions, greetingText }: { subtitle?: string; actions?: React.ReactNode; greetingText?: string }) {
  const fallbackRef = useRef<string | null>(null);
  if (!fallbackRef.current) fallbackRef.current = greeting();
  const text = greetingText || fallbackRef.current;

  return (
    <header className="flex-shrink-0 border-b border-ink bg-paper">
      {/* Equal side columns keep the subtitle centred on the bar, so it stays put while an
          action button expands on hover. */}
      <div className="w-full px-24 py-8 min-h-[56px] grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-16">
        <h1 className="min-w-0 text-body-sm font-medium text-ink whitespace-nowrap truncate">{text}</h1>
        <p className="max-w-[320px] text-center text-caption text-graphite truncate">{subtitle}</p>
        {actions && <div className="min-w-0 flex items-center justify-end gap-8">{actions}</div>}
      </div>
    </header>
  );
}

function DashboardSkeleton({ greetingText }: { greetingText: string }) {
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <DashboardToolbar greetingText={greetingText} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1200px] px-32 pt-24 pb-48" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-2 md:grid-cols-4 rounded-card border border-ink mb-32">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-24 py-16">
                <Skeleton className="h-16 w-[60%]" />
                <Skeleton className="h-24 w-[40%] mt-8" />
              </div>
            ))}
          </div>
          <SessionListSkeleton />
        </div>
      </div>
    </div>
  );
}

function SetupCard({ config, setup, onSetup }: { config: RendererConfig | null; setup: SetupState; onSetup: () => void }) {
  const { sttDone, llmDone } = setup;
  const notionDone = !!(config?.notionToken?.trim() && config?.notionPageId?.trim());

  return (
    <section className="card mb-32" aria-labelledby="setup-heading">
      <p className="eyebrow">Getting started</p>
      <h2 id="setup-heading" className="text-heading-sm font-medium text-ink mt-8">Finish setting up MeetMind</h2>
      <p className="text-body-sm text-graphite mt-8 max-w-[640px]">
        Add your API keys so recordings can be transcribed and turned into notes. Notion is optional.
      </p>
      <div className="flex flex-wrap items-center gap-8 mt-24">
        <StepBadge n={1} done={sttDone}>Speech-to-text</StepBadge>
        <StepBadge n={2} done={llmDone}>{setup.llm?.name || 'Note generation'}</StepBadge>
        <StepBadge n={3} done={notionDone}>Notion (optional)</StepBadge>
      </div>
      <button type="button" onClick={onSetup} className="btn-sunshine mt-32">
        Set up keys
        <ArrowRight size={16} strokeWidth={1.75} />
      </button>
    </section>
  );
}

function MeetingStartingCallout({ event, onRecord, onDismiss }: { event: CalendarEvent; onRecord: () => void; onDismiss: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-16 rounded-card border border-ink bg-sunshine text-on-sunshine px-24 py-16 mb-32 fade-in" role="status">
      <div className="flex items-center gap-16 min-w-0">
        <Mic size={18} strokeWidth={1.75} className="flex-shrink-0" />
        <div className="min-w-0">
          <p className="text-body-sm font-medium truncate">“{event.title}” is starting now</p>
          <p className="text-caption">Want to record it?</p>
        </div>
      </div>
      <div className="flex items-center gap-8 flex-shrink-0">
        <button type="button" onClick={onRecord} className="btn-ink btn-sm">
          <span className="dot dot-sm dot-signal" aria-hidden="true" />
          Record
        </button>
        <IconButton label="Dismiss" onClick={onDismiss} className="text-on-sunshine hover:text-on-sunshine">
          <X size={16} strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  );
}

export interface DashboardProps {
  onOpenSession: (session: Session) => void;
  onNavigateToSettings: () => void;
  onNavigateToMeetings: () => void;
}

export default function Dashboard({ onOpenSession, onNavigateToSettings, onNavigateToMeetings }: DashboardProps) {
  const {
    sessions, refreshSessions, startRecording, isRecording, sessionsLoading, sessionsError,
    config, keysNotSet,
    setup,
  } = useApp();
  const { handleUploadAudio } = useSessionActions();
  const showSkeleton = useDelayedFlag(sessionsLoading, SKELETON_DELAY_MS);
  const [meetingToast, setMeetingToast] = useState<CalendarEvent | null>(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [greetingText] = useState(() => greeting());
  const scrollRef = useScrollMemory('dashboard');
  const toastTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const recentLimit = config?.dashboardRecentLimit || 5;

  const metrics = useMemo(() => {
    const totalSecs = sessions.reduce((acc, s) => acc + (getSessionDuration(s) || 0), 0);
    const notionCount = sessions.filter((s) => s.notion_page_url).length;

    // This week: Monday 00:00 → Sunday 23:59
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    monday.setHours(0, 0, 0, 0);
    const weekSecs = sessions
      .filter((s) => s.started_at && new Date(s.started_at) >= monday)
      .reduce((acc, s) => acc + (getSessionDuration(s) || 0), 0);

    return {
      totalMeetings: sessions.length,
      totalMinutes: totalSecs / 60,
      weekMinutes: weekSecs / 60,
      notionSynced: notionCount,
    };
  }, [sessions]);

  const recentSessions = sessions.slice(0, recentLimit);

  useEffect(() => {
    refreshSessions({ ifChanged: true });
  }, [refreshSessions]);

  // Listen for calendar meeting-starting events
  useEffect(() => {
    if (!window.meetmind?.on) return;
    const unsub = window.meetmind.on('calendar:meeting-starting', (event) => {
      setMeetingToast(event);
      // Auto-dismiss after 30 seconds
      const t = setTimeout(() => setMeetingToast((prev) => (prev?.id === event.id ? null : prev)), 30_000);
      toastTimersRef.current.push(t);
    });
    return () => {
      unsub?.();
      toastTimersRef.current.forEach(clearTimeout);
      toastTimersRef.current = [];
    };
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshSessions();
    } finally {
      setRefreshing(false);
    }
  };

  const handleRecordFromCalendar = (event: CalendarEvent) => {
    if (event.meetingLink) {
      window.meetmind.shell.openExternal(event.meetingLink);
    }
    startRecording({
      meetingUrl: event.meetingLink || '',
      meetingTitle: event.title || '',
      calendarEvent: { id: event.id, uid: event.uid, start: event.start },
    });
  };

  const openPaste = useCallback(() => setShowPasteModal(true), []);
  const openSearch = () => {
    requestFocus('meetings:search');
    onNavigateToMeetings();
  };
  const closePaste = useCallback(() => setShowPasteModal(false), []);

  // While loading, render the skeleton only once it's been slow enough to warrant
  // one; before that show nothing, so a fast load goes straight to real content.
  if (sessionsLoading) {
    return showSkeleton ? <DashboardSkeleton greetingText={greetingText} /> : <div className="h-full" />;
  }

  const hasSessions = sessions.length > 0;

  const headerActions = (
    <>
      <ExpandingButton
        label="Search meetings"
        icon={<Search size={16} strokeWidth={1.75} aria-hidden="true" />}
        onClick={openSearch}
      />
      <ExpandingButton
        label="Paste transcript"
        icon={<ClipboardList size={16} strokeWidth={1.75} aria-hidden="true" />}
        onClick={openPaste}
      />
      <ExpandingButton
        label="Import audio"
        icon={<Upload size={16} strokeWidth={1.75} aria-hidden="true" />}
        onClick={handleUploadAudio}
      />
      <IconButton label="Refresh meetings" onClick={handleRefresh} disabled={refreshing}>
        <RefreshCw size={16} strokeWidth={1.75} className={refreshing ? 'spinner' : ''} />
      </IconButton>
    </>
  );

  return (
    <>
      <div className="h-full flex flex-col overflow-hidden fade-in">
        <DashboardToolbar
          greetingText={greetingText}
          subtitle={
            hasSessions
              ? `${sessions.length} meeting${sessions.length !== 1 ? 's' : ''} recorded`
              : 'Your meeting notes will appear here.'
          }
          actions={headerActions}
        />
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1200px] px-32 pt-24 pb-48">
            {keysNotSet && <SetupCard config={config} setup={setup} onSetup={onNavigateToSettings} />}

            {meetingToast && !isRecording && (
              <MeetingStartingCallout
                event={meetingToast}
                onRecord={() => {
                  handleRecordFromCalendar(meetingToast);
                  setMeetingToast(null);
                }}
                onDismiss={() => setMeetingToast(null)}
              />
            )}

            {sessionsError && (
              <div className="card-compact flex flex-wrap items-center justify-between gap-16 mb-32" role="alert">
                <p className="flex items-center gap-8 text-body-sm text-ink">
                  <StatusDot tone="error" />
                  Couldn't load your meetings: {sessionsError}
                </p>
                <button type="button" onClick={handleRefresh} className="btn-ghost btn-sm">
                  <RefreshCw size={14} strokeWidth={1.75} />
                  Retry
                </button>
              </div>
            )}

            {hasSessions ? (
              <>
                <StatStrip
                  stats={[
                    { label: 'Meetings', value: metrics.totalMeetings, caption: 'Sessions recorded' },
                    { label: 'Recorded', value: formatMinutes(metrics.totalMinutes), caption: 'Total audio captured' },
                    { label: 'This week', value: formatMinutes(metrics.weekMinutes), caption: 'Recorded since Monday' },
                    { label: 'In Notion', value: metrics.notionSynced, caption: 'Pages uploaded to Notion' },
                  ]}
                />

                <UpcomingMeetings
                  onNavigateToSettings={onNavigateToSettings}
                  onStartRecording={handleRecordFromCalendar}
                  isRecording={isRecording}
                  className="mb-32"
                />

                <section aria-labelledby="recent-heading">
                  <h2 id="recent-heading" className="eyebrow mb-16">Recent recordings</h2>
                  <SessionList sessions={recentSessions} onOpenSession={onOpenSession} />
                  {sessions.length > recentLimit && (
                    <div className="flex justify-center mt-24">
                      <button type="button" onClick={onNavigateToMeetings} className="btn-quiet btn-sm">
                        View all {sessions.length} meetings
                        <ArrowRight size={14} strokeWidth={1.75} />
                      </button>
                    </div>
                  )}
                </section>
              </>
            ) : sessionsError ? null : (
              <>
                <EmptyState
                  icon={<Mic size={28} strokeWidth={1.5} />}
                  title="Record your first meeting"
                  message="Start recording any online or in-person meeting. MeetMind transcribes it, writes the summary and pulls out the action items."
                  action={
                    <button
                      type="button"
                      onClick={startRecording}
                      disabled={isRecording}
                      className="btn-ink"
                    >
                      <span className="dot dot-sm dot-signal" aria-hidden="true" />
                      Start recording
                    </button>
                  }
                />
                <UpcomingMeetings
                  onNavigateToSettings={onNavigateToSettings}
                  onStartRecording={handleRecordFromCalendar}
                  isRecording={isRecording}
                  className="mt-32"
                />
              </>
            )}
          </div>
        </div>
      </div>

      {showPasteModal && <PasteTranscriptModal onClose={closePaste} />}
    </>
  );
}
