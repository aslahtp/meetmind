import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Mic,
  X,
  LayoutDashboard,
  CalendarDays,
  Settings as SettingsIcon,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';
import type {
  ConfigKey,
  EffectiveTheme,
  NotesPreview,
  RecoveryNotice,
  SaveProblem,
  ProviderDescriptors,
  RecordingState,
  RendererConfig,
  Session,
  ThemeSetting,
  UpdaterState,
} from '@shared';

import Dashboard from './components/Dashboard';
import Meetings from './components/Meetings';
import NoteViewer from './components/NoteViewer';
import Settings from './components/Settings';
import ProcessingIndicator from './components/ProcessingIndicator';
import UpdateIndicator from './components/UpdateIndicator';
import {
  AppContext,
  useApp,
  type AppContextValue,
  type AppView,
  type NavGuard,
  type OpenSession,
  type ProcessingState,
  type RecordingRequest,
  type ToastAction,
  type ToastType,
} from './lib/app-context';
import { errorMessage } from './lib/errors';
import { getSetupState } from './lib/providers';
import { requestSettingsTab } from './lib/settingsTab';
import { markScrollRestore, cancelScrollRestore } from './lib/scrollMemory';
import LogsViewer from './components/LogsViewer';
import RecordingBar from './components/RecordingBar';
import SaveProblemBar from './components/SaveProblemBar';
import RecoveryDialog from './components/RecoveryDialog';
import { audioMeter } from './lib/audioMeter';
import { isMac, isWindows } from './lib/os';
import { StatusDot, useConfirmDialog } from './components/ui/index';
import ErrorBoundary from './components/ErrorBoundary';
import WindowControls from './components/WindowControls';

// ── Toast System ──────────────────────────────────────────────────────────────

interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
  action?: ToastAction;
}

const TOAST_TONE: Record<ToastType, React.ComponentProps<typeof StatusDot>['tone']> = {
  warning: 'warning',
  info:    'ink',
  success: 'ok',
  error:   'error',
};

interface ToastProps extends ToastItem {
  onDismiss: (id: string) => void;
}

function Toast({ id, message, type = 'info', action, onDismiss }: ToastProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const enterTimer = requestAnimationFrame(() => setVisible(true));
    const exitTimer = setTimeout(() => {
      setVisible(false);
      setTimeout(() => onDismiss(id), 200);
    }, action ? 8000 : 5000);
    return () => {
      cancelAnimationFrame(enterTimer);
      clearTimeout(exitTimer);
    };
  }, [id, onDismiss, action]);

  const dismiss = () => { setVisible(false); setTimeout(() => onDismiss(id), 200); };

  return (
    <div
      className={`floating rounded-image flex items-start gap-16 px-16 py-16 w-[360px] max-w-full transition-all duration-200 ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'
      }`}
      role={type === 'error' ? 'alert' : 'status'}
    >
      <StatusDot tone={TOAST_TONE[type] || 'ink'} className="mt-4" />
      <div className="flex-1 min-w-0">
        <p className="text-caption text-ink">{message}</p>
        {action && (
          <button
            type="button"
            className="mt-8 text-caption font-medium text-ink underline underline-offset-4"
            onClick={() => { action.onClick(); dismiss(); }}
          >
            {action.label}
          </button>
        )}
      </div>
      <button type="button" onClick={dismiss} className="text-graphite hover:text-ink" aria-label="Dismiss notification">
        <X size={16} strokeWidth={1.75} />
      </button>
    </div>
  );
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div className="fixed bottom-24 right-24 z-[90] flex flex-col gap-8 pointer-events-none" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto">
          <Toast {...t} onDismiss={onDismiss} />
        </div>
      ))}
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const THEMES: ThemeSetting[] = ['light', 'dark', 'system'];

// The pages a window can reopen on, and the ones the app menu can open.
const RESTORABLE_VIEWS = ['meetings', 'settings', 'logs'] as const;
const NAVIGABLE_VIEWS = ['dashboard', 'meetings', 'settings', 'logs'] as const;

function isOneOf<T extends string>(list: readonly T[], value: string | undefined): value is T {
  return list.some((item) => item === value);
}

function normalizeTheme(value: unknown): ThemeSetting {
  return THEMES.find((theme) => theme === value) ?? 'light';
}

function getEffectiveTheme(themeSetting: ThemeSetting): EffectiveTheme {
  if (themeSetting === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  }
  return themeSetting === 'dark' ? 'dark' : 'light';
}

function applyTheme(themeSetting: ThemeSetting) {
  if (typeof document === 'undefined') return;
  const effective = getEffectiveTheme(themeSetting);
  document.documentElement.classList.toggle('dark', effective === 'dark');
  document.documentElement.classList.toggle('light', effective === 'light');
}

// ── Root App ──────────────────────────────────────────────────────────────────

export default function App() {
  const [view, rawSetView] = useState<AppView>('dashboard');
  const [selectedSession, setSelectedSession] = useState<OpenSession | null>(null);
  const [sessionOrigin, setSessionOrigin] = useState<'dashboard' | 'meetings'>('dashboard');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [config, setConfigState] = useState<RendererConfig | null>(null);
  const [providers, setProviders] = useState<ProviderDescriptors | null>(null);      // STT/LLM provider descriptors from main
  const [theme, setThemeState] = useState<ThemeSetting>('light');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSessionId, setRecordingSessionId] = useState<string | null>(null);
  const [recording, setRecording] = useState<RecordingState | null>(null);
  const [processing, setProcessing] = useState<ProcessingState | null>(null);
  const [notesPreview, setNotesPreview] = useState<NotesPreview | null>(null);  // the notes written so far, while the model streams
  const [recovery, setRecovery] = useState<RecoveryNotice | null>(null);  // the meetings file couldn't be used at startup
  const [saveProblem, setSaveProblem] = useState<SaveProblem | null>(null);  // changes that aren't on the disk yet
  const [updaterState, setUpdaterState] = useState<UpdaterState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // True once the state main holds (recording, processing, last page) has been applied.
  const [hydrated, setHydrated] = useState(false);

  const navGuardRef = useRef<NavGuard | null>(null);
  const processingSessionRef = useRef<string | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const { confirm, element: confirmElement } = useConfirmDialog();

  const addToast = useCallback((message: string, type: ToastType = 'info', action?: ToastAction) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, type, action }]); // max 3 visible
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Views that hold unsaved state (Settings) register a guard; every navigation
  // goes through it so edits are never discarded silently.
  // Main is told too: a window with unsaved edits is kept when hidden to the tray, not closed.
  const setNavGuard = useCallback((guard: NavGuard | null) => {
    navGuardRef.current = guard;
    window.meetmind?.window?.setDirty?.(!!guard);
  }, []);

  const requestNavigate = useCallback(async (nextView: AppView) => {
    if (nextView === viewRef.current) return true;
    if (navGuardRef.current) {
      const ok = await navGuardRef.current();
      if (!ok) return false;
    }
    rawSetView(nextView);
    return true;
  }, []);

  const trackProcessing = useCallback((sessionId: string) => {
    processingSessionRef.current = sessionId;
    setNotesPreview((prev) => (prev?.sessionId === sessionId ? prev : null));
    // A progress event can arrive before the caller learns the session id
    // (e.g. pasted transcripts start at "generating") — keep any stage we have.
    setProcessing((prev) => ({
      sessionId,
      stage: prev?.stage || 'transcribing',
      percent: prev?.percent || 0,
    }));
  }, []);

  const setup = getSetupState(providers, config);
  const keysNotSet = setup.ready && (!setup.sttDone || !setup.llmDone);

  // Request microphone access at startup so Windows adds this app to the
  // Privacy → Microphone list and allows FFmpeg (a desktop app) to capture audio.
  // Windows only: on macOS this would raise the permission prompt at every launch.
  useEffect(() => {
    if (!isWindows || !navigator.mediaDevices?.getUserMedia) return;
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then((stream) => { stream.getTracks().forEach((t) => t.stop()); })
      .catch(() => { /* permission denied — user will see guidance in Settings */ });
  }, []);

  // Live audio levels for the RecordingBar's meters. Recordings are captured in a separate hidden
  // window (electron/audio/capture-window.ts), which measures them; main relays them here.
  useEffect(() => {
    if (!window.meetmind?.on) return undefined;
    const unsub = window.meetmind.on('recording:levels', (levels) => {
      if (levels) audioMeter.emit({ mic: Number(levels.mic) || 0, system: Number(levels.system) || 0 });
    });
    return () => {
      unsub?.();
      audioMeter.reset();
    };
  }, []);

  // The database revision the current `sessions` list was read at (see sessions:revision).
  const sessionsRevisionRef = useRef<number | null>(null);
  // Refreshes can overlap (sessions:changed arrives at every write); only the latest one applies,
  // so a slow, older read never overwrites a newer list.
  const refreshSeqRef = useRef(0);

  // Re-reads every session, with full transcripts (several MB for a few hundred meetings), and
  // the open meeting with it. With { ifChanged: true }, as sessions:changed and the Dashboard and
  // Meetings pages use, it first asks main whether anything was written since the last read and
  // stops there if not, so switching tabs doesn't copy and re-render the whole list for nothing.
  const refreshSessions = useCallback(async ({ ifChanged = false }: { ifChanged?: boolean } = {}) => {
    if (!window.meetmind) return;
    const seq = ++refreshSeqRef.current;
    try {
      const revision = await window.meetmind.sessions.revision?.();
      if (ifChanged && revision != null && revision === sessionsRevisionRef.current) return;
      const result = await window.meetmind.sessions.list();
      const list = Array.isArray(result) ? result : [];
      if (seq !== refreshSeqRef.current) return;
      sessionsRevisionRef.current = revision ?? null;
      setSessions(list);
      setSessionsError(null);
      setSelectedSession((prev) => {
        if (!prev?.id) return prev;
        const next = list.find((s) => s.id === prev.id);
        if (!next) return prev;
        // The failure message from processing:error stays only while the meeting is still failed.
        return next.status === 'error' && prev._processingError
          ? { ...next, _processingError: prev._processingError }
          : next;
      });
    } catch (err) {
      console.error('Failed to load sessions:', err);
      setSessionsError(errorMessage(err) || 'Failed to load meetings');
    }
  }, []);

  // Load config and sessions on mount
  useEffect(() => {
    // Never let the loading state strand the UI: if the bridge is missing or a
    // call rejects/never settles, fall through to the real view rather than
    // leaving placeholders on screen forever.
    const failsafe = setTimeout(() => setSessionsLoading(false), 5000);

    // The recording and the processing pipeline run in main and outlive this window (it is closed
    // after a while in the tray, and replaced if it fails), so start from what main reports.
    async function hydrate() {
      try {
        const state = await window.meetmind.app?.getState?.();
        if (state?.recording) {
          setIsRecording(true);
          setRecordingSessionId(state.recording.sessionId || null);
          setRecording(state.recording);
        }
        if (state?.processing?.sessionId) {
          processingSessionRef.current = state.processing.sessionId;
          setProcessing(state.processing);
        }
        if (state?.notesPreview) setNotesPreview(state.notesPreview);
        setRecovery(state?.recovery ?? null);
        setSaveProblem(state?.saveProblem ?? null);
        // Reopen on the page the previous window showed.
        const last = state?.view;
        if (last?.view === 'session' && last.sessionId) {
          const session = await window.meetmind.sessions.get(last.sessionId);
          if (session) {
            setSelectedSession(session);
            rawSetView('session');
          }
        } else if (isOneOf(RESTORABLE_VIEWS, last?.view)) {
          rawSetView(last.view);
        }
      } catch (err) {
        console.error('App state load failed:', err);
      }
      setHydrated(true);
      // Tells main the app is up; events it queued for this window ("open this meeting") follow.
      window.meetmind.window?.ready?.();
    }

    async function init() {
      if (!window.meetmind) return;
      await hydrate();
      window.meetmind.providers?.list?.().then(setProviders).catch((err) => {
        console.error('Provider list load failed:', err);
      });
      try {
        const cfg = await window.meetmind.config.get();
        setConfigState(cfg);
        const initialTheme = normalizeTheme(cfg?.theme);
        setThemeState(initialTheme);
        applyTheme(initialTheme);
      } catch (err) {
        console.error('Config load failed:', err);
      }
      await refreshSessions();
    }

    init().finally(() => {
      clearTimeout(failsafe);
      setSessionsLoading(false);
    });

    return () => clearTimeout(failsafe);
  }, [refreshSessions]);

  // Safety net for sessions:changed: when the window is shown or focused again (e.g. from the tray),
  // catch up on anything written meanwhile. Cheap when nothing changed (one revision check).
  useEffect(() => {
    const catchUp = () => {
      if (document.visibilityState === 'visible') refreshSessions({ ifChanged: true });
    };
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('focus', catchUp);
    return () => {
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('focus', catchUp);
    };
  }, [refreshSessions]);

  // Tell main which page is on screen, so a new window reopens on it. Not before the hydration
  // above, or the first render's default page would overwrite what main remembers.
  const selectedSessionId = selectedSession?.id || null;
  useEffect(() => {
    if (!hydrated) return;
    window.meetmind?.window?.setViewState?.({ view, sessionId: view === 'session' ? selectedSessionId : null });
  }, [hydrated, view, selectedSessionId]);

  // Follow OS theme changes when theme is set to 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = () => {
      if (theme === 'system') applyTheme('system');
    };
    mediaQuery.addEventListener?.('change', handleSystemThemeChange);
    return () => mediaQuery.removeEventListener?.('change', handleSystemThemeChange);
  }, [theme]);

  // Opens a finished session — unless the current view holds unsaved state, in
  // which case the user gets a toast with an "Open" action instead.
  const showFinishedSession = useCallback(async (session: OpenSession) => {
    if (navGuardRef.current) {
      addToast(`Notes are ready for “${session.title || 'your meeting'}”.`, 'success', {
        label: 'Open notes',
        onClick: async () => {
          if (await requestNavigate('session')) setSelectedSession(session);
        },
      });
      return;
    }
    setSelectedSession(session);
    rawSetView('session');
  }, [addToast, requestNavigate]);

  // Register event listeners
  useEffect(() => {
    if (!window.meetmind) return;

    const unsubRecordingStarted = window.meetmind.on('recording:started', (state) => {
      setIsRecording(true);
      setRecordingSessionId(state.sessionId);
      setRecording(state);
    });

    // Paused or resumed, from the app, the meeting overlay or the tray.
    const unsubRecordingClock = window.meetmind.on('recording:clock', (state) => {
      setRecording(state);
      if (state.clock.pausedAt !== null) audioMeter.reset();
    });

    // Stops can come from the button, the tray, the meeting overlay or the extension — the pipeline
    // always follows, so start tracking its progress here.
    const unsubRecordingStopped = window.meetmind.on('recording:stopped', (payload) => {
      const sessionId = payload?.sessionId;
      setIsRecording(false);
      setRecording(null);
      audioMeter.reset();
      if (sessionId) trackProcessing(sessionId);
    });

    // e.g. recording the microphone only because system audio is unavailable.
    const unsubRecordingWarning = window.meetmind.on('recording:warning', (payload) => {
      if (payload?.message) addToast(payload.message, 'warning');
    });

    const unsubProgress = window.meetmind.on('processing:progress', ({ stage, percent }) => {
      if (stage === 'complete') return;
      setProcessing({ sessionId: processingSessionRef.current, stage, percent });
    });

    // Notes streamed so far while the LLM writes them (see generateNotes' onPreview).
    const unsubPreview = window.meetmind.on('notes:preview', (preview) => {
      setNotesPreview(preview);
    });
    // Cleared only once the finished session is loaded, so old notes don't flash back in between.
    const clearPreview = (sessionId: string | undefined) => {
      setNotesPreview((prev) => (!sessionId || prev?.sessionId === sessionId ? null : prev));
    };

    const unsubComplete = window.meetmind.on('processing:complete', async ({ sessionId }) => {
      setProcessing(null);
      processingSessionRef.current = null;
      await refreshSessions();
      if (sessionId) {
        const session = await window.meetmind.sessions.get(sessionId);
        if (session) showFinishedSession(session);
      }
      clearPreview(sessionId);
    });

    const unsubError = window.meetmind.on('processing:error', async ({ sessionId, error }) => {
      setProcessing(null);
      processingSessionRef.current = null;
      await refreshSessions();
      if (sessionId) {
        const session = await window.meetmind.sessions.get(sessionId);
        if (session) showFinishedSession({ ...session, _processingError: error });
      }
      clearPreview(sessionId);
    });

    // Pipeline was cancelled because the session was deleted mid-flight.
    const unsubCancelled = window.meetmind.on('processing:cancelled', (payload) => {
      setProcessing(null);
      clearPreview(payload?.sessionId);
      processingSessionRef.current = null;
      refreshSessions();
    });

    // Main sends this after every database write (a recording starting or stopping, each pipeline
    // stage, imports, renames, deletions, the startup recovery and cleanup), so the cards and the
    // open meeting always show the saved status.
    const unsubSessionsChanged = window.meetmind.on('sessions:changed', () => {
      refreshSessions({ ifChanged: true });
    });

    const unsubSaveProblem = window.meetmind.on('sessions:save-problem', setSaveProblem);

    const unsubUpdater = window.meetmind.on('updater:status', (status) => {
      setUpdaterState(status);
    });

    const unsubFallback = window.meetmind.on('llm:fallback-used', ({ primaryModel, fallbackModel }) => {
      addToast(
        `Primary model (${primaryModel}) failed — switched to ${fallbackModel} automatically.`,
        'warning'
      );
    });

    window.meetmind.updater?.getStatus().then((status) => {
      if (status) setUpdaterState(status);
    });

    return () => {
      unsubRecordingStarted?.();
      unsubRecordingClock?.();
      unsubRecordingStopped?.();
      unsubRecordingWarning?.();
      unsubProgress?.();
      unsubPreview?.();
      unsubComplete?.();
      unsubError?.();
      unsubCancelled?.();
      unsubSessionsChanged?.();
      unsubSaveProblem?.();
      unsubUpdater?.();
      unsubFallback?.();
    };
  }, [addToast, refreshSessions, showFinishedSession, trackProcessing]);

  const openSession = useCallback(async (session: Session) => {
    const origin = viewRef.current === 'meetings' ? 'meetings' : 'dashboard';
    // requestNavigate skips the guard for the current view, so switching from one
    // meeting to another (e.g. from the processing pill) checks for unsaved edits here.
    if (viewRef.current === 'session' && navGuardRef.current && !(await navGuardRef.current())) return;
    if (!(await requestNavigate('session'))) return;
    setSessionOrigin(origin);
    setSelectedSession(session);
  }, [requestNavigate]);

  const openSessionById = useCallback(async (sessionId?: string) => {
    if (!sessionId) return;
    const session = await window.meetmind.sessions.get(sessionId);
    if (session) openSession(session);
  }, [openSession]);

  // "Open notes" on the desktop meeting overlay.
  useEffect(() => {
    if (!window.meetmind) return undefined;
    return window.meetmind.on('app:open-session', (payload) => { openSessionById(payload?.sessionId); });
  }, [openSessionById]);

  // Keys the system won't unlock look like missing ones, so say what happened.
  useEffect(() => {
    window.meetmind?.secrets?.status().then(({ state }) => {
      if (state !== 'locked') return;
      addToast('Your saved keys are locked, so MeetMind can’t use them.', 'warning', {
        label: 'Open Settings',
        onClick: () => { requestSettingsTab('system'); requestNavigate('settings'); },
      });
    }).catch(() => {});
    // Once per window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // macOS app menu (e.g. Settings… ⌘,).
  useEffect(() => {
    if (!window.meetmind) return undefined;
    return window.meetmind.on('app:navigate', (nextView) => {
      if (isOneOf(NAVIGABLE_VIEWS, nextView)) requestNavigate(nextView);
    });
  }, [requestNavigate]);

  const closeRecovery = () => {
    setRecovery(null);
    window.meetmind.app.recoverySeen().catch(() => {});
  };

  const updateConfig = async <K extends keyof RendererConfig>(key: K, value: RendererConfig[K]) => {
    await window.meetmind.config.set(key, value);
    setConfigState((prev) => (prev ? { ...prev, [key]: value } : prev));
    if (key === 'theme') {
      const t = normalizeTheme(value);
      setThemeState(t);
      applyTheme(t);
    }
  };

  const updateMultipleConfig = async (updates: Partial<RendererConfig>) => {
    if (window.meetmind?.config?.setMultiple) {
      await window.meetmind.config.setMultiple(updates);
    } else {
      for (const [k, v] of Object.entries(updates)) {
        await window.meetmind.config.set(k as ConfigKey, v);
      }
    }
    const fresh = await window.meetmind.config.get();
    setConfigState((prev) => fresh || (prev ? { ...prev, ...updates } : prev));
    if ('theme' in updates) {
      const t = normalizeTheme(updates.theme);
      setThemeState(t);
      applyTheme(t);
    }
  };

  const setTheme = async (newTheme: ThemeSetting) => {
    const validTheme = normalizeTheme(newTheme);
    setThemeState(validTheme);
    applyTheme(validTheme);
    await updateConfig('theme', validTheme);
  };

  // `meeting` ({ meetingUrl, meetingTitle }) names the session after a calendar event; buttons
  // that call this as a click handler pass an event object, which is ignored.
  const startRecording = async (meeting?: RecordingRequest | React.SyntheticEvent) => {
    const request = meeting && 'meetingTitle' in meeting ? meeting : undefined;
    const result = typeof request?.meetingTitle === 'string'
      ? await window.meetmind.recording.start(undefined, request.meetingUrl || undefined, request.meetingTitle, request.calendarEvent)
      : await window.meetmind.recording.start();
    if (result?.success) {
      setIsRecording(true);
      setRecordingSessionId(result.sessionId);
    } else if (result?.error) {
      addToast(result.error, 'error');
    }
    return result;
  };

  const stopRecording = async () => {
    const result = await window.meetmind.recording.stop();
    if (result?.success) {
      setIsRecording(false);
      setRecording(null);
      audioMeter.reset();
    } else if (result?.error) {
      addToast(result.error, 'error');
    }
    return result;
  };

  const setRecordingPaused = async (paused: boolean) => {
    const result = await (paused ? window.meetmind.recording.pause() : window.meetmind.recording.resume());
    if (!result.success) addToast(result.error, 'error');
  };

  const ctx: AppContextValue = {
    view,
    setView: requestNavigate,
    selectedSession, setSelectedSession,
    sessions, setSessions, refreshSessions, sessionsLoading, sessionsError,
    config, setConfigState, updateConfig, updateMultipleConfig,
    providers, setup,
    theme, setTheme,
    isRecording, recordingSessionId, recording,
    startRecording, stopRecording, setRecordingPaused,
    processing, trackProcessing, notesPreview,
    updaterState,
    openSession, openSessionById,
    addToast,
    confirm,
    setNavGuard,
    keysNotSet,
  };

  return (
    <AppContext.Provider value={ctx}>
      <div className="flex flex-col h-screen overflow-hidden bg-paper text-ink">
        <TopBar />

        {isRecording && (
          <RecordingBar recording={recording} onStop={stopRecording} onSetPaused={setRecordingPaused} />
        )}

        {saveProblem && <SaveProblemBar problem={saveProblem} />}

        <main className="flex-1 min-h-0 overflow-hidden">
          {/* A page that throws shows a recovery message here; the top bar keeps working, and
              opening another page (or another meeting) starts clean. */}
          <ErrorBoundary key={`${view}:${view === 'session' ? selectedSessionId : ''}`} name={view}>
          {view === 'dashboard' && (
            <Dashboard
              onOpenSession={openSession}
              onNavigateToSettings={() => requestNavigate('settings')}
              onNavigateToMeetings={() => requestNavigate('meetings')}
            />
          )}
          {view === 'meetings' && (
            <Meetings onOpenSession={openSession} />
          )}
          {view === 'session' && selectedSession && (
            <NoteViewer
              key={selectedSession.id}
              session={selectedSession}
              onBack={async () => {
                // Return to the list where it was scrolled, not the top.
                markScrollRestore(sessionOrigin);
                if (!(await requestNavigate(sessionOrigin))) cancelScrollRestore(sessionOrigin);
              }}
              onRefresh={async () => {
                const updated = await window.meetmind.sessions.get(selectedSession.id);
                if (updated) setSelectedSession(updated);
                refreshSessions();
              }}
            />
          )}
          {view === 'settings' && (
            <Settings onSave={updateMultipleConfig} />
          )}
          {view === 'logs' && (
            <LogsViewer />
          )}
          </ErrorBoundary>
        </main>
      </div>


      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      {confirmElement}
      {recovery && (
        <RecoveryDialog
          notice={recovery}
          onClose={closeRecovery}
          onRestore={() => { closeRecovery(); requestSettingsTab('storage'); requestNavigate('settings'); }}
        />
      )}
    </AppContext.Provider>
  );
}

// ── Top bar (wordmark + navigation + window controls) ────────────────────────

const NAV_ITEMS: { view: AppView; label: string; icon: LucideIcon }[] = [
  { view: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { view: 'meetings',  label: 'Meetings',  icon: CalendarDays },
  { view: 'settings',  label: 'Settings',  icon: SettingsIcon },
  { view: 'logs',      label: 'Logs',      icon: ScrollText },
];

function TopBar() {
  const {
    view, setView, isRecording, startRecording, config, keysNotSet,
    processing, openSessionById, updaterState,
  } = useApp();

  const items = NAV_ITEMS.filter((item) => item.view !== 'logs' || !config?.hideLogsInSidebar);
  const activeView = view === 'session' ? null : view;
  // The processing pill sizes itself to the free space this spacer represents.
  const spacerRef = useRef<HTMLDivElement>(null);

  return (
    // macOS keeps its native traffic lights (inset by main.ts at x 24); the bar starts after them
    // and has no custom window buttons on the right.
    <header className={`titlebar-drag flex-shrink-0 h-64 flex items-center gap-16 lg:gap-24 ${isMac ? 'pl-[96px] pr-24' : 'pl-24'} border-b border-ink bg-paper select-none`}>
      {/* Wordmark */}
      <div className="flex items-center gap-8 flex-shrink-0">
        <span className="tile w-32 h-32 inline-flex items-center justify-center" aria-hidden="true">
          <Mic size={16} strokeWidth={2} />
        </span>
        <span className="hidden lg:inline text-body-sm font-medium text-ink">MeetMind</span>
      </div>

      {/* Navigation */}
      <nav aria-label="Main" className="titlebar-no-drag flex items-center gap-4">
        {items.map((item) => {
          const active = activeView === item.view;
          const Icon = item.icon;
          return (
            <button
              key={item.view}
              type="button"
              onClick={() => setView(item.view)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex items-center rounded-full px-8 lg:px-16 py-8 text-caption font-medium transition-colors duration-200 ease-out border ${
                active
                  ? 'bg-ink text-paper border-ink'
                  : 'text-graphite border-transparent hover:text-ink'
              }`}
            >
              {/* Only the current page shows its icon. It stays mounted and its width, gap and
                  opacity animate, so pills resize smoothly instead of snapping when it appears. */}
              <span
                aria-hidden="true"
                className={`inline-flex items-center overflow-hidden transition-[max-width,margin-right,opacity] duration-200 ease-out ${
                  active ? 'max-w-[14px] mr-8 opacity-100' : 'max-w-[0px] mr-0 opacity-0'
                }`}
              >
                <Icon size={14} strokeWidth={1.75} className="flex-shrink-0" />
              </span>
              {item.label}
            </button>
          );
        })}
      </nav>

      <div ref={spacerRef} className="flex-1" />

      {/* Status + actions: the app-update pill and the live processing pill (both animate in and
          out; the update one opens a panel), then Record, the app's
          primary action (yellow; ink while the Dashboard's setup card holds the yellow instead).
          Spacing is per-item margins, not `gap`, so the collapsed pill slot leaves no extra space. */}
      <div className="titlebar-no-drag flex items-center">
        <UpdateIndicator state={updaterState} />
        <ProcessingIndicator processing={processing} onOpen={openSessionById} spacerRef={spacerRef} />

        {!isRecording && (
          <button type="button" onClick={startRecording} className={`${keysNotSet ? 'btn-ink' : 'btn-sunshine'} btn-sm ml-8`}>
            <span className="dot dot-sm dot-signal" aria-hidden="true" />
            Record
          </button>
        )}
      </div>

      {!isMac && <WindowControls />}
    </header>
  );
}
