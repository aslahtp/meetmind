// The contract between the main process and the renderer, as types only.
//
//   IpcInvokeMap  every `ipcMain.handle` channel: its arguments and what it resolves with
//   IpcSendMap    fire-and-forget renderer → main messages (`ipcRenderer.send` / `ipcMain.on`)
//   IpcEventMap   main → renderer events the renderer may subscribe to (`window.meetmind.on`)
//   Meetmind / MeetmindCapture / MeetmindOverlay   the objects electron/preload.ts, electron/capture-preload.ts
//                 and electron/overlay-preload.ts expose
//
// The three preloads are checked against these types with `satisfies`, and electron/main.ts registers its
// handlers and listeners through `ipc` (a typed `ipcMain`) built from the maps, so a handler or a preload
// that drifts from this contract fails the typecheck. Types only: nothing here may import runtime code,
// because the renderer imports it.

import type {
  ConfigKey, ConfigUpdate, AutoLaunchStatus, KeyStorageStatus, MacCaptureStrategy, RendererConfig,
} from './config';
import type {
  CalendarAddInput,
  CalendarEvent,
  CalendarEventRef,
  CalendarEventsResult,
  CalendarList,
  CalendarOutcome,
  CalendarSource,
  CalendarUpdatePatch,
} from './calendar';
import type { AutoBackupStatus, BackupInfo, BackupOptions, BackupProgress, OpenedBackup, RecoveryNotice, RestoreOptions, RestoreResult } from './backup';
import type { OverlayMode, OverlayState } from './overlay';
import type { ListedModel, ProviderDescriptors, ProviderListModelsInput, ProviderTestInput } from './providers';
import type {
  Notes,
  ProcessingProgressStage,
  ProcessingRetryStage,
  RecordingClock,
  Session,
  SessionAudioStatus,
  SpeakerNames,
  SaveProblem,
} from './session';
import type { UpdaterActionResult, UpdaterState } from './updater';

// ── Result shapes ─────────────────────────────────────────────────────────────

/**
 * Most handlers resolve `{ success: true, ... }` or `{ success: false, error }` instead of throwing.
 * Narrow with `if (!r.success)` / `if (r.success)` (needs `strictNullChecks`, which is on).
 */
export type Outcome<T = unknown> = ({ success: true } & T) | { success: false; error: string };

/** An Outcome for work the user can call off; `cancelled` then says there is nothing to report. */
export type BackupOutcome<T> = ({ success: true } & T) | { success: false; error: string; cancelled?: boolean };

export interface LogEntry {
  timestamp: string;
  /** 'INFO' | 'WARN' | 'ERROR' | 'DEBUG' (upper-cased from the log file). */
  level: string;
  message: string;
  context?: string;
  meta: unknown;
}

export type PermissionState =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'restricted'
  | 'unknown'
  | 'not-applicable';

/** `permissions:status` (macOS; everything is 'not-applicable' elsewhere). */
export interface PermissionStatus {
  microphone: PermissionState;
  screen: PermissionState;
}

export type PermissionKind = 'microphone' | 'screen';

/** `recording:start` / `recording:stop` */
export type RecordingResult = Outcome<{ sessionId: string }>;

/** `audio:linux-status` */
export type LinuxAudioStatus =
  | { error: 'Linux only' }
  | {
      server: string | null;
      defaultSink: string | null;
      defaultSource: string | null;
      ffmpegPulse: boolean;
      error: string | null;
    };

/** One entry of the device list: `id` is what a recording takes as its device. */
export interface AudioDevice {
  id: string;
  label: string;
}

/** `audio:list-devices`. `system` and `mic` are the devices a recording would use by default. */
export interface AudioDeviceList {
  all: AudioDevice[];
  system: string | null;
  mic: string | null;
  error?: string;
}

/** `audio:probe-device`: a short clip's peak amplitude; `error` when it could not be recorded. */
export interface DeviceProbeResult {
  device: string;
  peak: number;
  isSilent: boolean;
  exitCode?: number | null;
  stderr?: string;
  error?: string;
}

export interface FfmpegBinaryInfo {
  found: boolean;
  /** 'bundled' | 'installed' | 'system' (see `FfmpegSource` in electron/audio/ffmpeg-path.ts) */
  source: string | null;
  path: string | null;
  version: string | null;
}

export interface FfmpegInstallProgress {
  stage: string;
  percent: number;
  message?: string;
}

/** `storage:summary`: `dir` plus what `summarize()` in electron/services/storage-rules.ts returns. */
export interface StorageSummary {
  dir: string;
  /** Recordings on disk and their total size. */
  count: number;
  bytes: number;
  /** The period this summary was computed for (normalized; 0 = keep forever). */
  retentionDays: number;
  /** What a cleanup with `retentionDays` would delete now. */
  expiring: { count: number; bytes: number };
}

/** `notion:test`: on success, what the parent page ID turned out to be (absent when no ID was given). */
export interface NotionTestResult {
  type?: 'page' | 'database';
  id?: string;
  latencyMs?: number;
}

/** `providers:test`: the verified model ID and round-trip time on success. */
export interface ProviderTestResult {
  model?: string;
  latencyMs?: number;
}

/** `providers:list-models`: the models the provider's server reports. */
export interface ProviderModelsResult {
  models: ListedModel[];
}

export interface StorageCleanupCounts {
  count: number;
  bytes: number;
  failed: number;
}

// ── Invoke channels (renderer → main, with a reply) ──────────────────────────

type Handler<Args extends unknown[], Result> = { args: Args; result: Result };

export interface IpcInvokeMap {
  // Window
  'window:minimize': Handler<[], void>;
  'window:maximize': Handler<[], void>;
  'window:close': Handler<[], void>;
  'window:isVisible': Handler<[], boolean>;
  'window:isMaximized': Handler<[], boolean>;
  /** Only http(s) URLs open; anything else is ignored. */
  'shell:open-external': Handler<[url: string], void>;

  // Logs
  'logs:get': Handler<[options?: { limit?: number }], LogEntry[]>;
  'logs:clear': Handler<[], boolean>;
  /** Resolves '' on success, else an error message (Electron's `shell.openPath`). */
  'logs:openFolder': Handler<[], string>;

  // Config
  'config:get': Handler<[], RendererConfig>;
  'config:autoLaunchStatus': Handler<[], AutoLaunchStatus>;
  /** `false` for the `calendars` key (use `calendar:*`), otherwise `true`. */
  'config:set': Handler<[key: ConfigKey, value: unknown], boolean>;
  'config:set-multiple': Handler<[updates: ConfigUpdate], true>;
  // How credentials are saved (Settings › System)
  'secrets:status': Handler<[], KeyStorageStatus>;
  /** Asks the system again to unlock keys it refused. */
  'secrets:retry': Handler<[], KeyStorageStatus>;
  /** macOS only. */
  'secrets:set-mac-encryption': Handler<[enabled: boolean], Outcome<{ status: KeyStorageStatus }>>;

  // macOS permissions and the system-audio test
  'permissions:status': Handler<[], PermissionStatus>;
  'permissions:request': Handler<[kind: PermissionKind], { granted: boolean }>;
  'permissions:open-settings': Handler<[kind: string], boolean>;
  'capture:test-begin': Handler<
    [strategy: MacCaptureStrategy],
    { success: true; strategy: MacCaptureStrategy } | { success: false; error: string }
  >;
  'capture:test-end': Handler<[], true>;

  // Recording
  'recording:start': Handler<[sessionId?: string | null, meetingUrl?: string, meetingTitle?: string, calendarEvent?: CalendarEventRef], RecordingResult>;
  'recording:stop': Handler<[], RecordingResult>;
  /** Refused when the recording fell back to FFmpeg, which can't pause. */
  'recording:pause': Handler<[], RecordingResult>;
  'recording:resume': Handler<[], RecordingResult>;
  'audio:list-devices': Handler<[], AudioDeviceList>;
  'audio:probe-device': Handler<[device: string], DeviceProbeResult>;
  'audio:linux-status': Handler<[], LinuxAudioStatus>;
  'audio:import-file': Handler<
    [],
    { success: true; sessionId: string } | { success: false; cancelled: true } | { success: false; error: string }
  >;

  // Meeting overlay (its own window, see MeetmindOverlay)
  'overlay:ready': Handler<[], OverlayState>;
  'overlay:start': Handler<[], RecordingResult>;
  'overlay:stop': Handler<[], RecordingResult>;
  'overlay:pause': Handler<[], RecordingResult>;
  'overlay:resume': Handler<[], RecordingResult>;
  'overlay:dismiss': Handler<[], true>;
  'overlay:keep-recording': Handler<[], true>;
  'overlay:open-session': Handler<[sessionId: string], true>;

  // Sessions
  'sessions:list': Handler<[], Session[]>;
  /** Bumped on every database write; cheaper than `sessions:list`. */
  'sessions:revision': Handler<[], number>;
  /** Tries again to write what couldn't be saved; true when everything is on the disk. */
  'sessions:retry-saving': Handler<[], boolean>;
  'session:get': Handler<[id: string], Session | null>;
  'session:delete': Handler<[id: string], true>;
  'session:update-notes': Handler<[id: string, notes: Notes], Outcome<{ session: Session }>>;
  'session:rename': Handler<[id: string, title: string], Outcome<{ session: Session }>>;
  /** Names speakers in the transcript and the notes; refused while the meeting is recorded or processed. */
  'session:rename-speakers': Handler<[id: string, names: SpeakerNames], Outcome<{ session: Session }>>;
  /** Forgets the calendar event a recording was matched to. */
  'session:remove-calendar-event': Handler<[id: string], Outcome<{ session: Session }>>;
  'session:open-recording': Handler<[sessionId: string], Outcome<{ path: string }>>;
  'session:waveform': Handler<[sessionId: string], Outcome<{ peaks: number[]; duration: number }>>;
  'session:audio-status': Handler<[sessionId: string], SessionAudioStatus>;
  'session:create-from-transcript': Handler<
    [options: { title?: string; transcriptText: string }],
    Outcome<{ sessionId: string }>
  >;

  // Recording storage (Settings › Storage)
  'storage:summary': Handler<[retentionDays?: number], StorageSummary>;
  'storage:cleanup': Handler<[], Outcome<StorageCleanupCounts>>;
  'storage:delete-all': Handler<[], Outcome<StorageCleanupCounts & { skipped: number }>>;
  'storage:open-folder': Handler<[], Outcome>;

  // Backup and restore (Settings › Storage). `cancelled` when the user closed the picker or stopped it.
  'backup:info': Handler<[], BackupInfo>;
  'backup:create': Handler<[options: BackupOptions], BackupOutcome<{ name: string; bytes: number; meetings: number }>>;
  /** Shows the last backup made in its folder. */
  'backup:reveal': Handler<[], void>;
  /** Asks for a file and opens it; `backup:close` lets go of it. */
  'backup:choose': Handler<[], BackupOutcome<OpenedBackup>>;
  'backup:unlock': Handler<[password: string], Outcome<OpenedBackup>>;
  /** Opens an automatic backup on this computer, by its id. */
  'backup:open-auto': Handler<[id: string], BackupOutcome<OpenedBackup>>;
  /** Backs up what is here first, as the way to undo it. */
  'backup:restore': Handler<[options: RestoreOptions], BackupOutcome<RestoreResult>>;
  'backup:cancel': Handler<[], void>;
  'backup:close': Handler<[], void>;
  'backup:auto-status': Handler<[], AutoBackupStatus>;
  /** "Back up now": a new automatic backup, and its copy in the chosen folder. */
  'backup:auto-run': Handler<[], BackupOutcome<object>>;
  /** Asks for the folder for second copies. Nothing is saved until `backup:set-folder`. */
  'backup:choose-folder': Handler<[], BackupOutcome<{ path: string }>>;
  /** Uses the folder just chosen and copies to it; an empty password leaves the copies readable. */
  'backup:set-folder': Handler<[password: string], BackupOutcome<object>>;
  /** Changes the password for new copies and makes one. */
  'backup:set-folder-password': Handler<[password: string], BackupOutcome<object>>;
  /** Stops copying; the copies already there stay. */
  'backup:remove-folder': Handler<[], void>;
  /** Deletes every automatic backup; `folderFailed` when the copies in the folder couldn't be. */
  'backup:delete-auto': Handler<[], BackupOutcome<{ folderFailed: boolean }>>;

  // Dialogs and PDF
  'dialog:choose-folder': Handler<
    [options?: { title?: string; defaultPath?: string }],
    { cancelled: true } | { path: string }
  >;
  'pdf:default-dir': Handler<[], string>;
  'pdf:export': Handler<[sessionId: string, html: string], Outcome<{ path: string }>>;
  'pdf:reveal': Handler<[filePath: string], Outcome>;

  // Notion
  'notion:upload': Handler<[sessionId: string], Outcome<{ url: string }>>;
  'notion:test': Handler<[token: string, pageId: string], Outcome<NotionTestResult>>;

  // Providers and prompts
  'providers:list': Handler<[], ProviderDescriptors>;
  'providers:test': Handler<[options: ProviderTestInput], Outcome<ProviderTestResult>>;
  'providers:list-models': Handler<[options: ProviderListModelsInput], Outcome<ProviderModelsResult>>;
  'gemini:default-system-prompt': Handler<[], string>;
  'gemini:default-md-system-prompt': Handler<[], string>;

  // Processing
  'processing:run': Handler<[sessionId: string], Outcome>;
  'processing:retry': Handler<[sessionId: string, stage: ProcessingRetryStage], Outcome<{ url?: string }>>;

  // Updater and app
  'updater:check': Handler<[], UpdaterActionResult>;
  'updater:download': Handler<[], UpdaterActionResult>;
  'updater:install': Handler<[], UpdaterActionResult>;
  'updater:get-status': Handler<[], UpdaterState>;
  'app:version': Handler<[], string>;
  /** What main is doing right now, for a window that was just created or reloaded. */
  'app:state': Handler<[], AppState>;
  /** The user has read the recovery notice. */
  'app:recovery-seen': Handler<[], void>;
  /** Deletes a meeting's audio only (the transcript and notes stay). */
  'session:delete-recording': Handler<[sessionId: string], Outcome<{ bytes: number }>>;

  // FFmpeg
  'ffmpeg:check': Handler<[], { ffmpeg: FfmpegBinaryInfo; ffprobe: FfmpegBinaryInfo }>;
  'ffmpeg:install': Handler<[], Outcome>;

  // Calendars
  'calendar:list': Handler<[], CalendarList>;
  'calendar:add': Handler<
    [input: CalendarAddInput],
    CalendarOutcome<{ source: CalendarSource; eventCount?: number; existing?: boolean }>
  >;
  'calendar:update': Handler<[id: string, patch: CalendarUpdatePatch], CalendarOutcome<{ source: CalendarSource }>>;
  'calendar:remove': Handler<[id: string], CalendarOutcome<{ removed: true }>>;
  'calendar:reconnect': Handler<[id: string], CalendarOutcome<{ source: CalendarSource }>>;
  'calendar:cancel-auth': Handler<[], void>;
  'calendar:events': Handler<[options?: { force?: boolean }], CalendarOutcome<CalendarEventsResult>>;
}

// ── Send channels (renderer → main, no reply) ────────────────────────────────

/** The page being shown, reported by the renderer so a new window reopens on it. */
export interface ViewState {
  view: string;
  sessionId?: string | null;
}

/** `app:state` */
/** The recording in progress. */
export interface RecordingState {
  sessionId: string;
  clock: RecordingClock;
  /** False when recording through FFmpeg, which can't pause. */
  canPause: boolean;
}

export interface AppState {
  recording: RecordingState | null;
  processing: { sessionId: string; stage: ProcessingProgressStage; percent: number } | null;
  notesPreview: NotesPreview | null;
  view: ViewState | null;
  /** Shown until the user closes it. */
  recovery: RecoveryNotice | null;
  /** Set while changes to the meetings can't be written to the disk. */
  saveProblem: SaveProblem | null;
}

/** A renderer error reported to the log (`renderer:error`). */
export interface RendererErrorReport {
  kind?: string;
  message?: string;
  stack?: string;
  [key: string]: unknown;
}

export interface IpcSendMap {
  /** The app has mounted; main repairs a window that never sends it. */
  'window:ready': [];
  /** Unsaved edits on screen: a window hidden to the tray is then kept instead of closed. */
  'window:dirty': [dirty: boolean];
  'window:view-state': [state: ViewState];
  'renderer:error': [report: RendererErrorReport];
  /** The Logs page is open: main starts pushing `log:entry` lines. */
  'logs:subscribe': [];
  'logs:unsubscribe': [];
  /** Renderer capture is running; `systemAudio` is false when only the microphone is being recorded. */
  'capture:started': [sources: { systemAudio?: boolean; [key: string]: unknown } | undefined];
  'capture:failed': [error: unknown];
  /** Answers `capture:set-paused` with whether the recorder is paused now. */
  'capture:paused-set': [paused: boolean];
  /** A chunk of the in-progress .webm. */
  'capture:chunk': [buffer: ArrayBuffer | Uint8Array];
  /** A zero-length buffer is the "all chunks flushed" sentinel after `capture:stop`. */
  'capture:audio-data': [buffer: ArrayBuffer | Uint8Array];
  'overlay:shown': [mode: OverlayMode];
  'overlay:resize': [height: number];
  'overlay:move': [deltaX: number];
  'overlay:closed': [];
}

// ── Events (main → renderer) ─────────────────────────────────────────────────

export interface LlmFallbackNotice {
  sessionId: string;
  primaryProvider: string;
  primaryModel: string;
  fallbackProvider: string;
  fallbackModel: string;
}

export interface NotesPreview {
  sessionId: string;
  /** 0 for the primary model, 1 for the fallback. */
  attempt: number;
  provider: string;
  model: string;
  /** The notes written so far; null starts each attempt with a clean preview. */
  notes: Notes | null;
  /** Estimated share written, 0 to <1. */
  progress?: number;
}

/**
 * Events `window.meetmind.on()` accepts: exactly the channels whitelisted in electron/preload.ts.
 * `void` means the event carries no payload.
 */
export interface IpcEventMap {
  'recording:started': RecordingState;
  /** Paused or resumed: `clock.pausedAt` says which. */
  'recording:clock': RecordingState;
  'recording:stopped': { sessionId: string; audioPath?: string };
  'recording:error': { error: string };
  /** Recording continues with a problem, e.g. system audio is unavailable. */
  'recording:warning': { message: string };
  /** Live microphone and system-audio meters while a recording is running. */
  'recording:levels': { mic: number; system: number };
  'processing:progress': { stage: ProcessingProgressStage; percent: number };
  'processing:complete': { sessionId: string; notionUrl?: string | null };
  'processing:error': { sessionId: string; error: string };
  'processing:cancelled': { sessionId: string };
  'notes:preview': NotesPreview;
  'ws:extension-connected': { origin: string };
  'ws:recording-requested': { meetingUrl?: string; meetingTitle?: string };
  'sessions:changed': { revision: number };
  /** Saving started to fail, or works again (null). */
  'sessions:save-problem': SaveProblem | null;
  'updater:status': UpdaterState;
  'calendar:meeting-starting': CalendarEvent;
  'calendar:changed': void;
  'backup:progress': BackupProgress;
  /** The automatic backups, or how they are going, changed. */
  'backup:changed': void;
  'llm:fallback-used': LlmFallbackNotice;
  'log:entry': LogEntry;
  'app:open-session': { sessionId: string };
  /** The view to switch to, e.g. 'settings'. */
  'app:navigate': string;
}

export type IpcEventChannel = keyof IpcEventMap;

/** Pushed to the overlay window only (see MeetmindOverlay). */
export interface OverlayEventMap {
  'overlay:state': OverlayState;
  'overlay:theme': 'light' | 'dark';
}

// ── window.meetmind ──────────────────────────────────────────────────────────

type Invoke<C extends keyof IpcInvokeMap> = (...args: IpcInvokeMap[C]['args']) => Promise<IpcInvokeMap[C]['result']>;

/** Options main sends with `capture:start`. */
export interface CaptureStartOptions {
  /** Fail rather than record the microphone alone (main can fall back to FFmpeg). */
  requireSystemAudio?: boolean;
  /** Don't ask for system audio (macOS, after every way of getting it failed). */
  microphoneOnly?: boolean;
}

/**
 * `window.meetmind`, as exposed by electron/preload.ts. Method names differ from channel names, so this is
 * written out rather than derived; each member uses `Invoke<channel>` so its types come from the maps above.
 */
export interface Meetmind {
  /** Effective theme at launch, for index.html's pre-paint script. */
  startupTheme: 'light' | 'dark';
  /** `process.platform` ('win32' | 'darwin' | 'linux' | ...). */
  platform: string;

  window: {
    minimize: Invoke<'window:minimize'>;
    maximize: Invoke<'window:maximize'>;
    close: Invoke<'window:close'>;
    isMaximized: Invoke<'window:isMaximized'>;
    /** The app has mounted; main waits for this after creating or reloading the window. */
    ready: (...args: IpcSendMap['window:ready']) => void;
    setDirty: (...args: IpcSendMap['window:dirty']) => void;
    setViewState: (...args: IpcSendMap['window:view-state']) => void;
    /** True once the window has been on screen (synchronous). */
    wasShown: () => boolean;
  };
  shell: { openExternal: Invoke<'shell:open-external'> };
  logs: {
    get: Invoke<'logs:get'>;
    getHistory: Invoke<'logs:get'>;
    clear: Invoke<'logs:clear'>;
    openFolder: Invoke<'logs:openFolder'>;
  };
  config: {
    get: Invoke<'config:get'>;
    set: Invoke<'config:set'>;
    setMultiple: Invoke<'config:set-multiple'>;
    autoLaunchStatus: Invoke<'config:autoLaunchStatus'>;
  };
  secrets: {
    status: Invoke<'secrets:status'>;
    retry: Invoke<'secrets:retry'>;
    setMacEncryption: Invoke<'secrets:set-mac-encryption'>;
  };
  recording: {
    start: Invoke<'recording:start'>;
    stop: Invoke<'recording:stop'>;
    pause: Invoke<'recording:pause'>;
    resume: Invoke<'recording:resume'>;
    listDevices: Invoke<'audio:list-devices'>;
    probeDevice: Invoke<'audio:probe-device'>;
    linuxStatus: Invoke<'audio:linux-status'>;
    uploadFile: Invoke<'audio:import-file'>;
  };
  sessions: {
    list: Invoke<'sessions:list'>;
    revision: Invoke<'sessions:revision'>;
    retrySaving: Invoke<'sessions:retry-saving'>;
    get: Invoke<'session:get'>;
    delete: Invoke<'session:delete'>;
    updateNotes: Invoke<'session:update-notes'>;
    rename: Invoke<'session:rename'>;
    renameSpeakers: Invoke<'session:rename-speakers'>;
    removeCalendarEvent: Invoke<'session:remove-calendar-event'>;
    openRecording: Invoke<'session:open-recording'>;
    waveform: Invoke<'session:waveform'>;
    audioStatus: Invoke<'session:audio-status'>;
    deleteRecording: Invoke<'session:delete-recording'>;
    createFromTranscript: Invoke<'session:create-from-transcript'>;
  };
  storage: {
    summary: Invoke<'storage:summary'>;
    cleanup: Invoke<'storage:cleanup'>;
    deleteAll: Invoke<'storage:delete-all'>;
    openFolder: Invoke<'storage:open-folder'>;
  };
  backup: {
    info: Invoke<'backup:info'>;
    create: Invoke<'backup:create'>;
    reveal: Invoke<'backup:reveal'>;
    choose: Invoke<'backup:choose'>;
    unlock: Invoke<'backup:unlock'>;
    openAuto: Invoke<'backup:open-auto'>;
    restore: Invoke<'backup:restore'>;
    cancel: Invoke<'backup:cancel'>;
    close: Invoke<'backup:close'>;
    autoStatus: Invoke<'backup:auto-status'>;
    autoRun: Invoke<'backup:auto-run'>;
    chooseFolder: Invoke<'backup:choose-folder'>;
    setFolder: Invoke<'backup:set-folder'>;
    setFolderPassword: Invoke<'backup:set-folder-password'>;
    removeFolder: Invoke<'backup:remove-folder'>;
    deleteAuto: Invoke<'backup:delete-auto'>;
  };
  dialog: { chooseFolder: Invoke<'dialog:choose-folder'> };
  pdf: {
    export: Invoke<'pdf:export'>;
    reveal: Invoke<'pdf:reveal'>;
    defaultDir: Invoke<'pdf:default-dir'>;
  };
  notion: {
    upload: Invoke<'notion:upload'>;
    testConnection: Invoke<'notion:test'>;
  };
  providers: {
    list: Invoke<'providers:list'>;
    test: Invoke<'providers:test'>;
    listModels: Invoke<'providers:list-models'>;
  };
  gemini: {
    getDefaultSystemPrompt: Invoke<'gemini:default-system-prompt'>;
    getMdDefaultSystemPrompt: Invoke<'gemini:default-md-system-prompt'>;
  };
  processing: {
    run: Invoke<'processing:run'>;
    retry: Invoke<'processing:retry'>;
  };
  capture: {
    // Recordings are captured in their own hidden window (`window.meetmindCapture`); this is only
    // Settings' "Test system audio".
    testBegin: Invoke<'capture:test-begin'>;
    testEnd: Invoke<'capture:test-end'>;
  };
  permissions: {
    status: Invoke<'permissions:status'>;
    request: Invoke<'permissions:request'>;
    openSettings: Invoke<'permissions:open-settings'>;
  };
  calendar: {
    list: Invoke<'calendar:list'>;
    add: Invoke<'calendar:add'>;
    update: Invoke<'calendar:update'>;
    remove: Invoke<'calendar:remove'>;
    reconnect: Invoke<'calendar:reconnect'>;
    cancelAuth: Invoke<'calendar:cancel-auth'>;
    getEvents: Invoke<'calendar:events'>;
  };
  updater: {
    check: Invoke<'updater:check'>;
    download: Invoke<'updater:download'>;
    install: Invoke<'updater:install'>;
    getStatus: Invoke<'updater:get-status'>;
  };
  app: { getVersion: Invoke<'app:version'>; getState: Invoke<'app:state'>; recoverySeen: Invoke<'app:recovery-seen'> };
  /** Sends a renderer error to the log file. */
  reportError: (...args: IpcSendMap['renderer:error']) => void;
  ffmpeg: {
    check: Invoke<'ffmpeg:check'>;
    install: Invoke<'ffmpeg:install'>;
    /** Returns an unsubscribe function. */
    onProgress: (callback: (progress: FfmpegInstallProgress) => void) => () => void;
  };

  /** Subscribes to a whitelisted event; returns an unsubscribe function (undefined for an unknown channel). */
  on: <C extends IpcEventChannel>(
    channel: C,
    callback: (payload: IpcEventMap[C]) => void,
  ) => (() => void) | undefined;
}

/**
 * `window.meetmindCapture`, as exposed by electron/capture-preload.ts to the hidden capture window
 * (renderer/capture.ts), which records the audio. Not part of the main window's surface.
 */
export interface MeetmindCapture {
  platform: string;
  /** The page loaded and is listening for `onStart`. */
  ready: () => void;
  onStart: (callback: (options: CaptureStartOptions) => void) => (() => void);
  onStop: (callback: () => void) => (() => void);
  onSetPaused: (callback: (paused: boolean) => void) => (() => void);
  /** Answers `onSetPaused` with what the recorder is doing now. */
  pausedSet: (...args: IpcSendMap['capture:paused-set']) => void;
  started: (...args: IpcSendMap['capture:started']) => void;
  failed: (...args: IpcSendMap['capture:failed']) => void;
  chunk: (...args: IpcSendMap['capture:chunk']) => void;
  levels: (levels: { mic: number; system: number }) => void;
  /** Zero-length sentinel: every chunk has been sent. */
  done: () => void;
}

// ── window.meetmindOverlay ───────────────────────────────────────────────────

/** `window.meetmindOverlay`, as exposed by electron/overlay-preload.ts (the overlay window's own, smaller surface). */
export interface MeetmindOverlay {
  startupTheme: 'light' | 'dark';
  /** Called once on mount: main shows the window, then answers with the state to render. */
  ready: Invoke<'overlay:ready'>;
  /** Tells main a visible state is rendered; without it main replaces the window. */
  shown: (...args: IpcSendMap['overlay:shown']) => void;
  start: Invoke<'overlay:start'>;
  stop: Invoke<'overlay:stop'>;
  pause: Invoke<'overlay:pause'>;
  resume: Invoke<'overlay:resume'>;
  dismiss: Invoke<'overlay:dismiss'>;
  keepRecording: Invoke<'overlay:keep-recording'>;
  openSession: Invoke<'overlay:open-session'>;
  resize: (...args: IpcSendMap['overlay:resize']) => void;
  move: (...args: IpcSendMap['overlay:move']) => void;
  closed: (...args: IpcSendMap['overlay:closed']) => void;
  onState: (callback: (state: OverlayState) => void) => () => void;
  onTheme: (callback: (theme: 'light' | 'dark') => void) => () => void;
}
