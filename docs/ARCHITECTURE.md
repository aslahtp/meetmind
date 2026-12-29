# MeetMind Architecture

This document is a complete technical reference for the MeetMind codebase: process
architecture, data flow, persistence, third party integrations, packages, assets, build
pipeline, and CI/CD. It describes the system as implemented at version 4.6.0, not an
aspirational design. Where behavior is a deliberate tradeoff, the reasoning is included so
future changes do not accidentally regress it.

For UI visual language (colors, tokens, component patterns) see [`DESIGN.md`](../DESIGN.md).
For contributor commands and day to day workflow rules see [`AGENTS.md`](../AGENTS.md).

---

## 1. What MeetMind is

MeetMind is a free, GPL-3.0 licensed desktop app for Windows 10/11 and (as betas) macOS 14.2+ and
Linux x64 that turns online meetings into written meeting notes. It:

1. Records system audio (Windows: WASAPI loopback, or a DirectShow fallback; macOS: the CoreAudio
   Tap API; Linux: Electron's loopback, or FFmpeg recording the PulseAudio/PipeWire output monitor)
   and the microphone at the same time, on the user's own computer. Nothing joins the
   meeting as a bot or participant.
2. Sends the recording to a speech to text engine chosen by the user (one of 12: Google Cloud
   Speech to Text v1/v2, Azure AI Speech, OpenAI, Mistral Voxtral, AssemblyAI, Deepgram,
   ElevenLabs Scribe, Speechmatics, Gladia, Rev.ai, Sarvam AI or Groq Whisper) to get a speaker
   labeled transcript.
3. Sends the transcript to the user's chosen LLM (one of 17: Google Gemini, Anthropic Claude, OpenAI, xAI Grok, Mistral, DeepSeek, Qwen, Kimi, GLM, MiniMax, Groq, OpenRouter, Together AI, Fireworks AI, a local Ollama or LM Studio server, or any OpenAI-compatible endpoint, with an optional cross-provider fallback) to produce structured meeting notes (executive
   summary, agenda, decisions, an action items table) as either structured JSON or Markdown.
4. Stores everything locally in a SQLite database (via Electron's built-in `node:sqlite`), and optionally exports a PDF,
   copies Markdown, or syncs a formatted page to Notion.

Three build artifacts come out of this one repository:

| Artifact | Source | Purpose |
| --- | --- | --- |
| Electron desktop app | `electron/` (main process) + `renderer/` (React UI) | The app itself: recording, processing pipeline, notes UI, settings |
| Chrome MV3 extension | `extension/` | Optional. Bridges Google Meet / Zoom tabs to the desktop app: adds a record button and an in-tab overlay. The desktop app detects meetings on its own (section 3.4) |
| Marketing site | `site/` | Static GitHub Pages site (`https://aslahtp.github.io/meetmind/`) |

### 1.1 High level data flow

```
 Google Meet / Zoom tab
        |
        | content script injects overlay, relays clicks
        v
 extension/background.ts (MV3 service worker)
        |
        | WebSocket (ws://127.0.0.1:39842-39852), origin-checked
        v
 electron/websocket-server.ts  <---------------------+
        |                                            |
        | START_RECORDING / STOP_RECORDING           | APP_STATUS,
        v                                            | RECORDING_STARTED,
 electron/main.ts (recording state machine)          | PROCESSING_PROGRESS,
        |                                            | PROCESSING_COMPLETE
        | capture window (primary) or                 |
        | ffmpeg dshow capture (Windows fallback)     |
        v                                            |
 electron/audio/recorder.ts -> .webm/.wav on disk     |
        |                                            |
        v                                            |
 runProcessingPipeline() in main.ts  ------------------+
   Stage 1: electron/services/transcription.ts  -> electron/providers/stt/* (12 engines, see section 5.1)
   Stage 2: electron/services/notes.ts          -> electron/providers/llm/* (17 providers, see section 5.2; JSON or Markdown notes)
   Stage 3: electron/services/notion.ts         (optional, if configured)
        |
        v
 electron/db/sessions.ts (node:sqlite, meetmind.db)
        |
        v
 renderer/app.tsx (Dashboard, NoteViewer, TranscriptViewer, Settings, LogsViewer)
```

---

## 2. Repository layout

```
electron/        Main process, IPC handlers, recording state machine, all backend services
renderer/        React renderer (Vite), the app's UI
extension/       Chrome MV3 extension (background worker, content script, overlay, popup)
assets/          Icons (source + generated), FFmpeg placeholder dir, NSIS installer script, macOS entitlements
scripts/         Build/tooling scripts (icon generation, extension zipping, release notes, etc.)
tests/           Vitest suite (pure logic only, kept out of electron-builder's file set)
e2e/             End-to-end test of the built or packaged app, with local fake services (section 17)
docs/            This file, GCS setup guide, known issues, new-features notes, brand assets, screenshots
site/            Static marketing site published to GitHub Pages
.github/         Workflows, reusable actions, CODEOWNERS, Dependabot config
electron-builder.yml   Packaging config: Windows NSIS installer, macOS DMGs + update zips, Linux AppImage + .deb
electron-builder.mac-signed.yml   The same for Developer ID signed macOS builds (off, see docs/MAC_SIGNING.md)
vite.config.ts         Renderer build config
vitest.config.ts      Test runner config (separate root from vite.config.ts)
tsconfig.base.json     Shared TypeScript options (strict); each folder has its own tsconfig.json
eslint.config.mjs      Flat ESLint config, scoped per directory
pnpm-workspace.yaml    pnpm settings (hoisted node_modules, supportedArchitectures, allowBuilds, minimumReleaseAge, trustPolicy)
```

---

## 3. Electron process architecture

### 3.1 Main process (`electron/main.ts`, ~1700 lines)

Owns:

- The `BrowserWindow` (custom titlebar in the renderer: frameless on Windows and Linux, with the window
  buttons drawn by the renderer and driven by `window:*` IPC; on macOS `titleBarStyle:
  'hiddenInset'` keeps the native traffic lights inset into the renderer's top bar, which leaves
  room for them and hides its own buttons), the tray icon (a monochrome `trayTemplate.png` in the
  macOS menu bar), the macOS application menu (`createAppMenu()`: About, Settings… ⌘, which sends
  `app:navigate`, Hide/Quit, Edit and Window menus), and `app.requestSingleInstanceLock()` to
  prevent duplicate windows/tray icons on relaunch (focuses the existing window on
  `second-instance` instead). Closing the window only hides it on every platform, and a window
  left hidden is closed after 10 minutes and made again when next opened (section 3.5). On Linux,
  `main.ts` runs Electron through XWayland (`--ozone-platform=x11`, set before `ready`) whenever
  `DISPLAY` is set, because a native Wayland window can't stay on top or be placed (the meeting
  overlay) and can't list other apps' windows (meeting detection); the window icon is a PNG, since
  Electron can't read `.ico` there.
- Launch at login (`autoLaunch`, `electron/services/auto-launch.ts`). On Windows the
  `HKCU\…\CurrentVersion\Run` entry is named `MeetMind` and passes `--hidden`, so a login launch
  creates no window and the app starts in the tray, with meeting detection running; the window
  is made the first time the user opens the app. Electron's `getLoginItemSettings().openAtLogin` only looks for a value named after the
  AppUserModelId, never a custom name, so the state is read from `launchItems` (the entries that
  start this exe, with whether Task Manager has disabled them). At startup, once the entry
  exists Windows is the source of truth: a disabled entry stays disabled and the stored setting
  follows it; with no entry the stored setting decides. Leftover entries for this exe under other
  names are removed. Only the packaged app writes an entry (an unpackaged run would point it at the
  bare dev electron binary). macOS uses plain `openAtLogin`, which passes no
  arguments; `wasOpenedAtLogin` tells a login launch apart, and with the setting on it opens no window
  either (`startedAtLogin()`). Electron has no login items on Linux,
  so there it writes an XDG autostart entry, `~/.config/autostart/meetmind.desktop` (under
  `$XDG_CONFIG_HOME` if set), whose `Exec=` runs the app with `--hidden`; an AppImage entry points
  at the AppImage file (`$APPIMAGE`), since the app itself runs from a temporary mount. An entry the
  desktop's startup settings turned off (`Hidden=true`, `X-GNOME-Autostart-enabled=false`) counts
  as disabled, like a Task Manager-disabled Run entry, and an enabled one is rewritten at startup so
  a moved AppImage keeps launching.
- Registration of the `meetmind://` custom protocol as the app's default protocol client, but
  **only when packaged** (`app.isPackaged`). Registering it from `pnpm run dev` would steal the
  handler and point "Open App" links at the raw `electron.exe`, breaking the flow after a real
  install. Windows and Linux deliver links in `argv` (`second-instance`, or `process.argv` on a
  cold start; on Linux the `.deb`'s desktop entry declares `x-scheme-handler/meetmind` from
  electron-builder's `protocols`, and an AppImage needs desktop integration); macOS delivers them through `open-url`, registered before `ready` so the link that
  launched the app isn't lost, and gets the scheme from electron-builder's `protocols`.
- `--smoke` (checked on the first line of `main.ts`, before anything else loads): hands over to
  `electron/smoke.ts`, a headless self-test of the packaged app run by CI (section 16).
- Registration of a second custom protocol, `meetmind-audio://`, as a privileged, streaming
  scheme (`protocol.registerSchemesAsPrivileged`, called before `app.whenReady()`). This is how
  the renderer's `<audio>` player streams a session's recording straight off disk, with HTTP
  Range support, without exposing a general file:// URL to the renderer. URL forms:
  `meetmind-audio://session/<sessionId>` (preferred) and a legacy
  `meetmind-audio://<sessionId>` form.
- Every `ipcMain.handle` channel (the full list is in section 3.2).
- Native meeting detection and the floating meeting overlay window (section 3.4): one
  `overlayState` object, updated by `broadcastStatus()` alongside every status message sent to
  the extension.
- The recording state machine (`isRecording` flag, start/stop orchestration, fallback capture
  path selection).
- `runProcessingPipeline()`: the three-stage transcribe -> notes -> Notion pipeline described in
  section 5.
- Top level crash guards: `process.on('uncaughtException'/'unhandledRejection')` log rather
  than crash the app, since a main-process crash takes the whole app down.

Recording is orchestrated from `main.ts` but the actual capture mechanics live in
`electron/audio/recorder.ts` and `electron/audio/mixer.ts` (section 4).

Notion re-sync safety: `uploadSessionToNotion()` always creates the new Notion page **before**
deleting the old one, so a failed upload never destroys a working page; the previous page is
only moved to Notion's trash after the new one succeeds.

### 3.2 Preload (`electron/preload.ts`)

Exposes a single `window.meetmind` object via `contextBridge.exposeInMainWorld`, with
`contextIsolation: true` and `nodeIntegration: false`. The renderer has no direct Node or
Electron API access; every capability is an explicit, named IPC round trip. The surface is
grouped by feature:

| Namespace | Channels | Purpose |
| --- | --- | --- |
| `platform` | (value, not a channel) | `process.platform`, read by the renderer through `renderer/lib/os.ts` (`isMac`, `isWindows`, `isLinux`) |
| `window` | `window:minimize/maximize/close/isMaximized` | Custom titlebar controls (frameless window on Windows and Linux; macOS uses its traffic lights) |
| `shell` | `shell:open-external` | Open a URL in the system default browser |
| `logs` | `logs:get`, `logs:clear`, `logs:openFolder` | Backing store for the Logs viewer |
| `config` | `config:get`, `config:set`, `config:set-multiple` | Settings read/write |
| `secrets` | `secrets:status`, `secrets:retry`, `secrets:set-mac-encryption` | Settings › System › Saved keys (section 6.2): whether keys are encrypted, asking the system again to unlock them, and the macOS switch |
| `backup` | `backup:info`, `backup:create`, `backup:reveal`, `backup:choose`, `backup:unlock`, `backup:restore`, `backup:cancel`, `backup:close`; automatic backups: `backup:auto-status`, `backup:auto-run`, `backup:open-auto`, `backup:choose-folder`, `backup:set-folder`, `backup:set-folder-password`, `backup:remove-folder`, `backup:delete-auto` | Settings › Storage › Backup (section 6.4). Main shows the pickers and keeps the chosen file and folder, so the renderer never names a path; it opens an automatic backup by the id `backup:auto-status` lists |
| `recording` | `recording:start/stop/pause/resume`, `audio:list-devices`, `audio:probe-device`, `audio:linux-status`, `audio:import-file` | Recording control and device enumeration (FFmpeg devices: DirectShow/WASAPI on Windows, PulseAudio sources on Linux; macOS returns an error). `audio:linux-status` returns the PulseAudio/PipeWire server, default output and input, and whether FFmpeg can record from it, for Settings › System › System audio |
| `sessions` | `sessions:list`, `sessions:revision`, `sessions:retry-saving`, `session:get/delete/update-notes/rename/rename-speakers/remove-calendar-event/open-recording/waveform/audio-status/delete-recording/create-from-transcript` | Session CRUD; `rename` sets the title, the notes title and `meeting_title`. `rename-speakers` takes `{ label: name }` and rewrites the transcript and notes (section 5.4), refused while the meeting is being processed; `remove-calendar-event` forgets the matched calendar event (section 8). `audio-status` returns `{ available, deletedAt, source, bytes, format, busy }`, so the Audio tab shows the player with the file's format and size, "Recording deleted" or "No recording" (a pasted transcript has `source: 'transcript'`); `delete-recording` deletes that meeting's audio only (section 6.3), refused while it is being recorded or processed. `sessions:revision` is a counter bumped on every database write: the Dashboard and Meetings pages check it when they open and only re-read the full list (every transcript) when it changed. Every write also sends `sessions:changed` (writes within 30 ms are sent once; `db.onChange` in `sessions.ts`), and the renderer re-reads the list and the open meeting, so each status change shows at once on every screen; showing or focusing the window re-checks the revision too. `sessions:retry-saving` tries again to write what couldn't be saved (section 6.1) |
| `storage` | `storage:summary`, `storage:cleanup`, `storage:delete-all`, `storage:open-folder` | Settings › Storage (section 6.3): the recordings' count and size, plus what a "Keep recordings" period (saved, or passed in to preview) would delete; deleting old or all recordings' audio; opening the recordings folder |
| `dialog` | `dialog:choose-folder` | Native folder picker |
| `pdf` | `pdf:export`, `pdf:reveal`, `pdf:default-dir` | PDF export |
| `notion` | `notion:upload`, `notion:test` | Notion sync and connection test (returns resolved page/database type and `latencyMs`) |
| `providers` | `providers:list`, `providers:test`, `providers:list-models` | Provider descriptors (models, credential/option fields, guides, Settings group) and generic connection test (returns verified `model` and `latencyMs`); `list-models` asks a provider with `canListModels` for the models its server offers, using the unsaved form values merged over the config (returns `{ models: [{ id, label? }] }`), for the "Load available models" button |
| `gemini` | `gemini:default-system-prompt`, `gemini:default-md-system-prompt` | Default prompt text for Settings |
| `processing` | `processing:run`, `processing:retry` | Manually (re)run the pipeline on a session |
| `capture` | `capture:test-begin/test-end` (invoke) | Settings' "Test system audio": switches the macOS capture strategy for one test capture in the main window (on Linux it just wraps the one test capture). Recordings are captured in the capture window, which has its own preload (section 4.1) |
| `window` | `window:minimize/maximize/close/isVisible/isMaximized` (invoke), `window:ready`, `window:dirty`, `window:view-state` (send) | Frameless window buttons, plus what the main-window lifecycle needs from the renderer: that the app mounted, whether it holds unsaved edits, and which page is open (section 3.5) |
| `reportError` | `renderer:error` (send) | Render errors caught by an error boundary, uncaught errors and unhandled rejections, written to the log file (rate-limited) |
| `permissions` | `permissions:status`, `permissions:request`, `permissions:open-settings` | macOS microphone and Screen & System Audio Recording status, prompts, and System Settings deep links (`not-applicable` elsewhere) |
| `calendar` | `calendar:list/add/update/remove/reconnect/cancel-auth/events` | Calendar sources (Google accounts and ICS links, up to 5; returned redacted), Google sign-in, merged upcoming events with per-calendar errors |
| `updater` | `updater:check/download/install/get-status` | Auto-update control |
| `app` | `app:version`, `app:state`, `app:recovery-seen` | App version string; the recording, processing progress, notes preview, last page any recovery notice and any saving problem (section 6) held by main, read by a newly created or reloaded window; `recovery-seen` clears that notice |
| `ffmpeg` | `ffmpeg:check`, `ffmpeg:install`, `ffmpeg:onProgress` | FFmpeg presence check (`source`: bundled, installed or system) and runtime download |

Event subscriptions go through a single `on(channel, callback)`, which returns an unsubscribe
function, with an explicit allowlist of valid channel names (`recording:started`, `recording:stopped`,
`recording:error`, `recording:warning`, `recording:clock` (paused or resumed), `recording:levels` (live meter levels relayed from the
capture window), `processing:progress`, `processing:complete`,
`processing:error`, `processing:cancelled`, `notes:preview`, `ws:extension-connected`, `ws:recording-requested`,
`sessions:changed`, `sessions:save-problem`, `updater:status`, `calendar:meeting-starting`, `calendar:changed`,
`backup:progress`, `backup:changed`, `llm:fallback-used`, `log:entry`, `app:open-session`, `app:navigate` (macOS app menu, e.g.
Settings… ⌘,)) so the renderer cannot subscribe to an arbitrary IPC channel. `log:entry` is only
sent while something is subscribed to it (the preload sends `logs:subscribe`/`logs:unsubscribe`).
The preload also answers main's `window:health-ping` itself (section 3.5).

The meeting overlay window uses its own, smaller preload (`electron/overlay-preload.ts`, run
sandboxed) exposing only `window.meetmindOverlay`: `overlay:ready`, `overlay:start`,
`overlay:stop`, `overlay:pause`, `overlay:resume`, `overlay:dismiss`, `overlay:keep-recording`, `overlay:open-session` (invoke),
`overlay:shown`, `overlay:resize`, `overlay:move` and `overlay:closed` (send), and the
`overlay:state` / `overlay:theme` push events. `overlay:ready`, `overlay:shown`,
`overlay:resize`, `overlay:move` and `overlay:closed` are registered by
`overlay/overlay-window.ts` itself (`registerOverlayIpc()`); the actions are in `main.ts`.

Preload also injects the startup theme class (`light`/`dark`) onto `<html>` synchronously, by
reading a `--meetmind-theme=` argument that main passes via
`webPreferences.additionalArguments`. This is read from `process.argv` only, with no IPC round
trip, so it can never block or deadlock startup; a failure here just costs a brief flash of the
wrong theme, and is wrapped so it can never take down the actual `contextBridge` exposure above
it.

### 3.3 Renderer (`renderer/`)

React 18 + Vite 6, no router: `renderer/app.tsx` is a single view-state switch between:

- `Dashboard.tsx`: stats and a recent-sessions list; its search button opens Meetings with the
  search field focused (`requestFocus`/`consumeFocus` in `lib/scrollMemory.ts`).
- `Meetings.tsx`: full session list with search, status chips, a sort menu and a Filters panel
  (date preset or range, length, platform, content); the filter/sort logic is pure, in
  `lib/meetingFilters.ts`. Search is `lib/meetingSearch.ts`, run in the renderer over the notes
  and transcripts `sessions:list` already returns: stemming, a curated meeting-vocabulary
  concept map, BM25 ranking over weighted fields (title > headings/decisions/action items >
  people > notes > transcript), typo and prefix matching against the corpus vocabulary, and
  verbatim "quoted phrases", with the best-matching passage returned as a highlighted snippet.
  No embeddings or network calls.
- `NoteViewer.tsx` / `TranscriptViewer.tsx`: a completed session's notes or raw transcript, with the
  "Rename speakers" dialog (`note/RenameSpeakersDialog.tsx`, rows and suggestions from
  `lib/speakers.ts`) and the matched calendar event's pill in the header.
- `Settings.tsx`, composed of `settings/GeneralSection.tsx`, `TranscriptionSection.tsx`,
  `NotesSection.tsx`, `IntegrationsSection.tsx`, `SystemSection.tsx`: API keys, service
  selection, FFmpeg install flow, onboarding. On macOS, `SystemSection` also shows
  `settings/MacPermissions.tsx`: permission statuses and the "Test system audio" check, which
  records 3 s with each capture strategy and offers to switch to one that heard audio
  (`lib/audioTest.ts`). On Linux it shows `settings/LinuxAudio.tsx` instead: the PulseAudio or
  PipeWire server and default output (`audio:linux-status`), whether the FFmpeg fallback can
  record from it, and the same 3 s "Test system audio" capture.
- `LogsViewer.tsx`: tails `electron/utils/logger.ts` output live via the `log:entry` IPC event.
- `ErrorBoundary.tsx`: catches render errors. One wraps the page area in `app.tsx` (keyed by page,
  so the top bar keeps working and opening another page starts clean) and one wraps the whole app
  in `main.tsx`, whose fallback draws its own window buttons. Both report to the log through
  `lib/errorReport.ts`, which also reports uncaught errors and unhandled rejections.

Supporting pieces: `RecordingBar.tsx` (persistent recording control), `ProcessingIndicator.tsx`
(pipeline progress), `SessionCard.tsx`, `UpcomingMeetings.tsx` (events from every calendar), `settings/calendars/` (the Calendars card, its rows and the add/edit dialogs),
`PasteTranscriptModal.tsx` (manual transcript import), `note/` (Markdown rendering,
`copyMarkdown.ts` for JSON<->Markdown conversion, `pdfDocument.tsx` for the PDF export
template, `AudioPlayer.tsx` streaming from `meetmind-audio://`), `ui/` (Dialog, ConfirmDialog,
`Menu.tsx` for keyboard-navigable dropdown menus).

State/plumbing: `lib/app-context.tsx`, `lib/hooks.ts`, `lib/status.ts`, `lib/format.ts`,
`lib/platform.ts` (meeting platforms), `lib/os.ts` (host OS), `lib/meetingFilters.ts`, `lib/meetingSearch.ts`, `lib/scrollMemory.ts`,
`lib/audioMeter.ts`, `lib/audioTest.ts`, `lib/greeting.ts`.

A second Vite entry, `renderer/overlay.html` -> `overlay.tsx` ->
`components/overlay/MeetingOverlay.tsx`, renders the floating meeting overlay (section 3.4)
with the same `globals.css` design-system classes.

Styling: Tailwind CSS (`darkMode: 'class'`, with `<html class="dark">` toggled by preload/React
based on the `theme` setting) driven by CSS custom properties in `renderer/styles/globals.css`
(`--color-*` tokens), consumed via Tailwind arbitrary values, e.g.
`bg-[rgb(var(--color-background))]`, rather than hardcoded hex colors. Icons from
`lucide-react` plus a handful of hand-authored brand icon components
(`GeminiIcon`, `ClaudeIcon`, `AssemblyAiIcon`, `SarvamIcon`, `GroqIcon`, `NotionIcon`, `GoogleCloudIcon`,
`GoogleCalendarIcon`), plus monochrome brand logos for the newer providers in `ProviderLogos.tsx`
(SVGs from lobe-icons, MIT, in `assets/icons/services/lobe/` with its `NOTICE.md`). Notes/transcript Markdown rendering uses `react-markdown` +
`remark-gfm`, shared between the in-app notes view and the PDF export document; the live
preview of notes still being written runs the Markdown through `remend` first.

### 3.4 Meeting detection and overlay (`electron/detection/`, `electron/overlay/`)

The desktop app notices calls by itself, without the extension, the way Notion's and Granola's
desktop apps do, on Windows, Linux and (as a beta) macOS. `detection/meeting-detector.ts` polls every 1.5 s through a per-OS backend with the same
readers (`isAvailable`, `getLoadError`, `readMicUsers`, `listVisibleWindows`). On Windows that is
two Win32 reads made through `koffi` FFI in `detection/win32.ts` (loaded lazily, so a load failure
only disables detection):

- **Who holds the mic**, from two sources merged by `mergeMicUsers()`:
  - the apps with an active WASAPI capture session on any active microphone
    (`IMMDeviceEnumerator` → each capture endpoint's `IAudioSessionManager2` → sessions in the
    active state → `IAudioSessionControl2::GetProcessId` → exe), called through each COM object's
    vtable with `koffi.call`. This is the documented audio API and the primary source.
  - the privacy-indicator consent registry
    `HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone`
    (`NonPackaged\<path with # for \>` for win32 apps, package family names for packaged apps),
    where an app is on the mic when its `LastUsedTimeStop` is `0`. Some Windows installs stop
    updating these values, so on its own it misses calls; it still adds packaged apps the
    sessions don't name.

  MeetMind's own exe is ignored.
- **Window titles**: `EnumWindows` + `GetWindowTextW`, with the owning exe resolved via
  `QueryFullProcessImageNameW`.

On Linux, `detection/linux.ts` (no koffi):

- **Who holds the mic**: the PulseAudio/PipeWire streams recording from a source
  (`pactl list source-outputs`, parsed by `audio/pulse-parse.ts`), as each stream's
  `application.process.binary`, folded onto one id per app by `linuxAppId()` (`google-chrome` and
  `chrome` are both `chrome`, `zoom.real` is `zoom`). Needs `pactl` (`pulseaudio-utils`); without
  it the backend reports itself unavailable.
- **Window titles**: Electron's `desktopCapturer.getSources({ types: ['window'] })` with no
  thumbnails. It lists windows without their process, so `appFromWindowTitle()` names the app from
  the title's browser suffix (" - Google Chrome", " — Mozilla Firefox", …) or a Zoom meeting title.
  This needs X11 or XWayland (`DISPLAY`); on a native Wayland session no titles are read, so only
  the Zoom desktop app (which counts on its mic use alone) is detected there.

  Both reads are asynchronous: each poll returns the previous refresh's result and starts the
  next, so the main process never waits on `pactl`, and the two-poll debounce absorbs the lag.

On macOS, `detection/mac.ts` calls the system frameworks through `koffi` (loaded lazily):

- **Who holds the mic**: Core Audio's process objects (macOS 14+): every process in
  `kAudioHardwarePropertyProcessObjectList` whose `kAudioProcessPropertyIsRunningInput` is set, by its
  bundle id. `macAppId()` folds helpers and beta channels onto one id per app
  (`com.google.Chrome.helper` is `chrome`). WebKit's shared audio process counts as Safari, which
  then still needs a Safari window with a meeting title. Needs no permission.
- **Window titles**: `CGWindowListCopyWindowInfo`, with the owner's name mapped onto the same ids by
  `macWindowApp()`. Titles need Screen & System Audio Recording, so they are read only when
  `CGPreflightScreenCaptureAccess` says it is granted (which never prompts) and only while a
  supported browser, Zoom or Teams is on the mic. Without it the Zoom and Teams apps are still
  detected, browser meetings are not, and Settings › General says so, with a button to allow it
  (`settings/MacBrowserMeetings.tsx`).

The detector logs each new app on the mic once by bundle id, never a window title. The smoke test runs
the real calls hundreds of times on CI's macOS runner; no real call has been tested on a Mac yet.

The pure rules and state machine in `detection/meeting-rules.ts` (unit-tested) decide:

- A browser (Chrome, Chromium, Edge, Brave, Firefox, Opera, Vivaldi, Arc, Safari) holding the mic counts as a
  meeting only if it showed a Google Meet, Zoom web or Teams web title in the last 2 minutes, so
  switching tabs mid-call keeps the meeting but voice search on another site never prompts.
- The Zoom and Teams desktop apps holding the mic count on their own (on Linux, Zoom and the
  community `teams-for-linux` app; Microsoft has no Teams app for Linux).
- Two consecutive positive polls emit `meeting-detected`; 15 s with no positive poll emits
  `meeting-ended`. "Not now" suppresses a meeting until it ends.
- The detected meeting carries its platform (`meet`, `zoom`, `teams`) and, when an untitled Google
  Meet tab shows its code ("Meet - abc-defg-hij"), the rebuilt link
  (`https://meet.google.com/abc-defg-hij`). Recording from the prompt or its notification fallback
  saves both (`meeting_platform`, `meeting_url`), and so does any other start without a link or
  platform (the app's Record button, the tray) while a meeting is detected
  (`resolveMeetingSource()` in `services/meeting-title.ts`; a calendar event's title is kept),
  unless the beta setting `recordUsesDetectedMeeting` (default `true`) is off. The
  meeting then shows its source like an extension recording: the card, the meeting page chip (a link only when there is a URL), the Meetings
  platform filter, search and the PDF all use `sessionPlatform()` in `renderer/lib/platform.ts`.

Detection runs in the main process, so it keeps working while the window is minimised or hidden
in the tray. The detector logs which mic source works when it starts, a warning if the audio
sessions become unreadable (and when they recover), a note the first time the sessions show a
browser on the mic that the registry doesn't, and a heartbeat every 10 minutes (ticks, failed
ticks, the longest gap between ticks, the apps seen on the mic). The registry note is Windows-only.
On Linux a failing `pactl` is logged as the audio server being unreadable. After sleep (`powerMonitor`
`resume`) it polls at once rather than waiting for the next tick.

`main.ts` turns those events into overlay states, each a single compact row: `prompt` (Record / ×;
left unanswered for 2 minutes it closes and counts as "Not now"),
`recording` (timer + Stop), `ended` ("Meeting ended?": it asks, never stops on its own),
`processing`, `complete` (Open) and `error`. Recordings started from the app, tray or
extension show the overlay too, and processing updates apply only to the session the overlay is
following. `overlay/overlay-window.ts` owns the window: frameless, transparent, always on top,
`focusable: false` and shown with `showInactive()` so it never takes focus from the call (on
macOS a `type: 'panel'` window, which also floats over full-screen apps and every Space without
the Dock flicker `setVisibleOnAllWorkspaces` causes there),
placed at the top centre of the display showing the meeting (Windows reports the meeting
window's bounds in physical pixels, converted to DIPs with `screen.screenToDipRect`), and sized
to the card's reported height. The bar animates open (the mic tile drops in, then unfolds to full
width) and closed (it collapses back to the tile and lifts away; `renderer/styles/overlay.css`).
To hide, main sends a hidden state and waits for the renderer's `overlay:closed` after the close
animation, with a 1.2 s fallback.

The overlay window is created for each show and destroyed once it has closed, never kept hidden
between meetings: a long-lived hidden, transparent window can stop painting (renderer or GPU
process gone after sleep) and then "shows" as nothing. The pure lifecycle in
`overlay/overlay-lifecycle.ts` (unit-tested) drives it. The window is shown when its renderer
invokes `overlay:ready`; the renderer then sends `overlay:shown` once a visible state is on
screen, and a `capturePage()` check confirms something was painted (again after `resume` and
display changes). A window that crashes (`render-process-gone`), fails to load, hangs, isn't
acknowledged within 5 s or paints nothing is replaced once. If the replacement fails too, main
shows the prompt as a system notification instead ("Meeting detected · Click to start
recording", which starts recording like the Record button, and closes when the meeting ends or
a recording starts). Each step is logged (`Meeting overlay shown`/`failed`/`recovered`), and
main also logs any child process (e.g. the GPU process) that dies. For testing the fallback, an
unpackaged app run with `MEETMIND_DEBUG_OVERLAY_FAIL=1` never acknowledges the overlay. The
`meetingDetection` setting (default on) turns detection and the overlay off.

### 3.5 Main window lifecycle (`electron/window/`)

The main window is disposable. It used to be created once and kept, hidden in the tray, for as
long as the app ran, and a window hidden for hours could come back blank on Windows with its
renderer still alive, which no crash handler detects. Now:

- **Created on demand.** `openMainWindow()` (tray, second instance, deep link, notification)
  creates it if there is none. A login launch or a restart into an automatic update creates none.
- **Retired in the tray.** Ten minutes after × hides it, the window is destroyed, unless the
  renderer reported unsaved edits (`window:dirty`, set with the navigation guard). A minimised
  window is kept. Bounds and the maximised state carry over to the next window.
- **Checked whenever it is shown**: on open, restore from minimise, wake from sleep, a display
  change and a GPU process crash. Main forces a frame (`webContents.invalidate()`), pings the
  preload (`window:health-ping` → `window:health-pong { mounted, splash, frame }`: React has
  rendered into `#root`, the startup splash is still up, a frame was drawn) and captures the top
  bar, which must not be one flat colour. A missing frame only counts for the focused window, and
  a failed capture counts as painted, so the check never repairs a working window.
- **Repaired in steps.** A failed check, a crashed or hung renderer (`render-process-gone`,
  `unresponsive` for 8 s), a failed load, a preload error or no `window:ready` within 30 s is
  answered with a reload, then a new window, then a dialog offering to restart (not while
  recording or processing). At most 3 repairs in 5 minutes. A window that fails while hidden is
  simply dropped.

`main-window-lifecycle.ts` is the pure, unit-tested state machine (`reduceMainWindow`,
`healthVerdict`, `isBlankCapture`); `main-window.ts` runs its actions and owns the `window:*`
IPC. Every step is logged (`Main window created` / `failed` / `recovered` / `closed after
sitting in the tray`), and a lost, unresponsive or unhealthy window is logged with a memory
snapshot (free RAM, free commit, the renderer's working set), since a machine short of memory
is a likely cause. A new or reloaded window reads `app:state` to show a recording or
processing run in progress and reopen the page the last one showed; the few events that must not
be lost while there is no window (`app:open-session`, `app:navigate`, `calendar:meeting-starting`)
are queued for up to 10 minutes and delivered after `window:ready`. On Windows the app also
disables Chromium's `CalculateNativeWinOcclusion`, a known cause of windows staying blank after
being hidden. For testing, an unpackaged app honours `MEETMIND_UI_RETIRE_MS` (retire delay) and
`MEETMIND_DEBUG_UI_FAIL` (`noack` ignores `window:ready`, `blank` fails every health check).

---

## 4. Audio capture pipeline

MeetMind has two independent capture paths, tried in order (the second on Windows and Linux only).

### 4.1 Primary path: the capture window

A hidden window made for each recording (`electron/audio/capture-window.ts`, page
`renderer/capture.html` + `capture.ts`, sandboxed preload `electron/capture-preload.ts`) captures
system audio via Electron's display-media loopback API (`getDisplayMedia`) and the microphone via
the Web Audio API, then streams encoded chunks to main over the `capture:chunk` IPC channel. It
is separate from the main window so that window can be closed, reloaded or replaced during a
recording (section 3.5), and it is destroyed when the recording stops, fails to start or times
out, so no stream outlives it. Main sends `capture:start { requireSystemAudio }` once the page
reports `capture:ready`, and `capture:stop` at the end; the page answers `capture:started
{ systemAudio, mic }` or `capture:failed`, sends `capture:levels` (~15 a second, relayed to a
visible main window as `recording:levels` for the meters) and finishes with a zero-length
`capture:audio-data`. If the capture window's renderer dies mid-recording, main stops the
recording and processes what is on disk. Main appends each chunk to an
in-progress `.webm` file on disk as it arrives, so a crash mid-recording still leaves a usable
partial file. On stop, `convertWebmToWav()` (`electron/audio/recorder.ts`, ffmpeg-backed)
produces the final `.wav` used by the transcription stage.

**Pausing** (`setRecordingPaused()` in `main.ts`): main sends `capture:set-paused`, the page pauses
its MediaRecorder and answers `capture:paused-set`, and only then does main show the recording as
paused, so the app never claims a pause that isn't happening. The streams stay open for an instant
resume, which is why the system may keep showing the microphone as in use. Time is kept as a
`RecordingClock` (`electron/services/recording-pause.ts`), which every timer reads, so they count
recorded time only. Each pause is saved at once in the session's `pauses` (where it began in the
recording, and how long it lasted), and `transcript-pauses.ts` places the marks in the transcript,
PDF, Notion page and notes prompt; `renderer/lib/pauses.ts` is the renderer's copy, kept equal by
`tests/recordingPause.test.ts`. A reminder comes after 5 minutes, then every 10. The FFmpeg
fallback (4.2) can't pause.

Main's display-media handler (`installDisplayMediaHandler()`, on the default session, which the
capture window and the main window share) approves the request without a picker and answers
with `audio: 'loopback'`:

- **Windows**: Chromium's WASAPI loopback, capturing whatever the default output device plays.
  The video source is a screen from `desktopCapturer`; the capture page stops that track at once.
- **macOS 14.2+**: the CoreAudio Tap API (Electron 39+), which needs `NSAudioCaptureUsageDescription`
  in Info.plist (without it macOS returns a silent stream with no error) and the user's Screen &
  System Audio Recording permission. Electron's macOS loopback is new and behaves differently
  per video source, so the source is configurable as `config.macCaptureStrategy`
  (`electron/audio/mac-capture.ts`): `screen` (default; a `desktopCapturer` screen), `frame`
  (the requesting window's own frame, which may avoid the Screen Recording prompt) or `picker` (the macOS
  system picker). Settings › System › "Test system audio" runs a 3 s capture per strategy via
  `capture:test-begin`/`capture:test-end` and lets the user switch. On macOS `main.ts` asks for
  microphone access before a recording and allows 60 s for the capture window to start (permission
  prompts), versus 6 s elsewhere.
- **Linux**: Chromium's loopback where it gives an audio track, through the same screen-source
  handler as Windows. When it doesn't, 4.2 records the default output's monitor instead.

`capture:start` tells the capture page whether main can capture system audio itself
(`requireSystemAudio`, from `canRecordSystemAudioWithFfmpeg()`): always on Windows, on Linux when
`pactl info` reports a default output and the located FFmpeg lists the `pulse` input device. If the page then gets no system audio (the request is refused, or the stream
has no audio track), it fails, so main falls back to 4.2; otherwise it records the microphone
alone and main shows a warning (`recording:warning`).

On macOS `startMacCapture()` in `main.ts` works through `macCaptureAttempts()`
(`electron/audio/mac-capture.ts`): the configured source, then the other automatic one (`screen` or
`frame`), then the microphone alone (`microphoneOnly`) with the warning. Each attempt gets a new
capture window, so a crashed or hung one is replaced too, and only the first waits 60 s for
permission prompts (15 s after that). The system picker is used only when it is the configured
source. A source that worked in place of the configured one is tried first until the app restarts.

On Linux the page asks for system audio with `autoGainControl: false` (`renderer/lib/systemAudio.ts`,
also used by "Test system audio"). The loopback there is a PulseAudio monitor, and Chromium's gain
control turned its volume down as if it were a microphone, leaving a near-silent recording.

### 4.2 Fallback path: direct ffmpeg capture (Windows and Linux)

If the capture window fails to start, `handleStartRecording()` in `main.ts` falls back to a direct
ffmpeg capture combining the microphone and system audio, using `electron/audio/mixer.ts` (the
`backend` option picks the inputs). On Linux it records two PulseAudio inputs (`-f pulse`, which
PipeWire serves through pipewire-pulse): the default output's monitor (`<sink>.monitor`, what the
speakers or headphones play) and the default input, read from `pactl info` and
`pactl list short sources` (`electron/audio/pulse.ts`, parsed by the pure `pulse-parse.ts`), so
it follows whatever the user picked in their sound settings. It needs an FFmpeg built with
PulseAudio input (`ffmpegSupportsPulse()` runs `ffmpeg -devices` once per binary); the bundled
Linux build has it. On Windows it is a DirectShow (`dshow`) / WASAPI capture:

- **WASAPI loopback** (`WASAPI_LOOPBACK_ID`): captures whatever is currently playing through the
  Windows default output device (speakers, 3.5mm, USB, or Bluetooth headphones), without
  requiring "Stereo Mix" to be enabled. This is the recommended device and is tried first.
- **Stereo Mix / named dshow device**: a fallback for systems where WASAPI loopback capture is
  unsupported (`wasapiKnownUnsupported` is latched once detected, to avoid repeatedly retrying a
  mode known not to work on this machine).
- `buildAmixFilter(systemDevice, micDevice)` builds the ffmpeg `filter_complex` graph that mixes
  the two input streams; `parseDeviceList`, `detectDshowLoopback`, `detectMicrophone` handle
  device enumeration and classification.

macOS has no FFmpeg fallback (`avfoundation` can't capture system audio without a virtual device): it
tries other capture sources instead (4.1), and if those fail too, the start ends with an error pointing
at the Privacy & Security permissions.

### 4.3 FFmpeg resolution

`electron/audio/ffmpeg-path.ts` resolves the ffmpeg/ffprobe binary path (`ffmpeg.exe` on
Windows, `ffmpeg` elsewhere) in this order: a bundled copy under Electron's `extraResources`
(production installs) or a local copy at `assets/ffmpeg/` (dev machines that downloaded it
manually; per-arch `assets/ffmpeg/mac-<arch>/` on macOS and `assets/ffmpeg/linux-<arch>/` on
Linux), then on macOS and Linux the in-app install in `userData/ffmpeg/`, on macOS Homebrew's
`/opt/homebrew/bin` and `/usr/local/bin` (Finder-launched apps don't inherit the shell PATH), and
finally the bare command on PATH (where Linux finds a distro `ffmpeg`). The candidate list is built
by the pure `ffmpegCandidates()` (unit-tested in `tests/ffmpeg-path.test.ts`). If nothing is
found, Settings → System offers a runtime download via the `ffmpeg:install` IPC handler
(`electron/services/ffmpeg-installer.ts`).

Every FFmpeg MeetMind ships or installs comes from one table of pinned downloads,
`electron/audio/ffmpeg-sources.ts`, and goes through `electron/audio/ffmpeg-fetch.ts`: each
archive is checked against its pinned SHA-256 (`electron/utils/download.ts`) before it is
unpacked (a zip with PowerShell `Expand-Archive` on Windows, `ditto` on macOS, `unzip` elsewhere;
a `.tar.xz` with `tar`, System32's bsdtar on Windows). The same code serves the in-app
installer and `scripts/fetch-ffmpeg.ts`, which stages the binaries for CI and release builds.

- **Windows**: the essentials build from [GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg)
  on GitHub (the same builds [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) serves), one zip with
  both executables. The in-app installer copies them next to where the bundled copy lives.
- **macOS**: per-architecture release builds from
  [ffmpeg.martin-riedl.de](https://ffmpeg.martin-riedl.de/) (static, Developer ID signed), one zip
  per tool. The in-app installer puts them in `userData/ffmpeg/`, never inside the app bundle,
  whose signature it would break. Intel release builds there end in January 2027, so the x64 zips
  are downloaded from an unchanged copy in this repo's `ffmpeg-mac-x64-9.0.2` release, which must
  never be deleted or marked as the latest release (see [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md)).
- **Linux**: a GPL static build of the 9.0 release branch from
  [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (glibc 2.28+, with PulseAudio input
  and libopus), one `.tar.xz` with both executables. It is the last build of a month, which BtbN
  keeps for two years (daily builds only 14 days), so the pin needs bumping before September 2028.
  The in-app installer puts it in `userData/ffmpeg/`: an AppImage is read-only and a `.deb`
  installs under `/opt`.

FFmpeg binaries are never committed to git (they exceed GitHub's 100 MB file limit and CI's
repo-hygiene job actively rejects any `.exe`/`.dll`/`.msi`/`.dylib`/`.so`/`.AppImage`/`.deb`, or anything in
`assets/ffmpeg/` but its README).

---

## 5. Processing pipeline

`runProcessingPipeline()` in `main.ts` drives three stages in sequence. Progress is pushed to
the renderer via `processing:progress` and, via the WebSocket bridge, to the extension's overlay
(`PROCESSING_PROGRESS` / `PROCESSING_COMPLETE`) at each stage boundary: transcription fills
0–60%, notes 60–85% and Notion 85–100%. Within the notes stage the bar keeps moving as the
model writes (see 5.2). Each stage can be
independently retried through `processing:retry` if it fails (e.g. a transient network error on
Stage 1 does not force re-transcription to be repeated once Stage 2 later fails).

### 5.0 Provider layer (`electron/providers/`)

Every speech-to-text and LLM engine is a self-describing module registered in
`electron/providers/index.ts` (two registries built by `providers/registry.ts`). A module
exports its metadata (`id`, `name`, `group`, `credentials[]`, curated `models[]`, `defaultModel`,
`allowCustomModel`, `customModelOnly`, `canListModels`, `guide[]`, `capabilities`) plus `transcribe()` (STT) or `generate()` (LLM),
`test()` and optionally `listModels()`. Consequences:

- The renderer gets serializable descriptors from `providers:list` and renders Settings, the
  "key set" pills, model pickers and connection tests generically (`ProviderSection.tsx`); the
  generic `providers:test` IPC replaces the old per-vendor `api:test-*` handlers. The engine
  picker is a set of radio cards grouped under headings by each descriptor's `group`
  (`PROVIDER_GROUPS` in `renderer/lib/providers.ts`), and the fallback picker uses one
  `<optgroup>` per group. A keyless provider (Ollama, LM Studio) shows "Local" instead of "Key set".
- Config keys (API keys, project IDs, ...) are derived from each module's `credentials` and
  `options` (with `defaultValue` as the store default), so `utils/config.ts` needs no edit for a
  new provider; the keys are only typed in `ProviderConfigFields` (`electron/shared/config.ts`).
- The controllers stay provider-agnostic: `services/transcription.ts` (silence check, dispatch)
  and `services/notes.ts` (prompt/mode resolution, JSON parsing, primary -> fallback).
- Shared helpers live in `providers/shared/`: `http.ts`, `sse.ts`, `wav.ts`, `log.ts`, and
  - `openai-compat-llm.ts` (`createOpenAICompatibleLLM()`): every OpenAI-compatible LLM is a
    spec on it. It streams `chat/completions`, sends `response_format: json_object` in JSON mode
    and retries without it (or without `temperature`, or without streaming) when a model rejects
    it, throws on `finish_reason: length` / content filter so the fallback runs, drops
    `reasoning_content` and strips `<think>…</think>` from the preview and the result
    (`think.ts`), turns 401/403/404/413/429 and context-length errors into readable messages,
    and offers `listModels()` from `GET /models` (used by OpenAI, xAI, Mistral, DeepSeek, Qwen,
    Kimi, OpenRouter, Together, Fireworks, LM Studio and Custom).
  - `chunked-stt.ts` (`transcribeInChunks()`): splits a long WAV into overlapping windows,
    retries 429s, offsets and merges the segments (Groq, OpenAI, Voxtral, Azure).
  - `poll.ts` (`pollUntil()`): polls a job API with a timeout (Speechmatics, Gladia, Rev.ai).
  - `words-to-segments.ts`: groups word-level results into speaker turns, numbering speakers
    `Speaker 1`, `Speaker 2`, … by first appearance.
  Provider modules must not import `electron` at load time, so they are unit-testable.

To add an engine see [`ADDING_PROVIDERS.md`](ADDING_PROVIDERS.md).

### 5.1 Stage 1: Transcription (`electron/services/transcription.ts` + `electron/providers/stt/*`)

The engine is selected by the `sttService` setting: `google`, `azure`, `openai`,
`voxtral`, `assemblyai` (default for new installs; Google Cloud before 4.22.0), `deepgram`, `elevenlabs`, `speechmatics`, `gladia`, `revai`, `sarvam`
or `groq`. The model comes from `sttModels[<engine>]` (curated list per engine, validated on
read). The controller checks that the recording is not silent and then calls the provider.

**Google Cloud Speech-to-Text.** Two API versions are supported, both called from this file:

- **v1** (`speech:longrunningrecognize` / `speech:recognize`,
  `https://speech.googleapis.com/v1/...`): authenticated with a plain API key. Used when
  `latest_long` is selected or no Google Cloud project ID is configured. Inline request body is
  limited to about 10 MB (roughly 160 seconds of 16 kHz mono 16-bit WAV), so longer audio is
  chunked into `CHUNK_DURATION_SECONDS = 55` second slices, each sent as its own
  `longrunningrecognize` call, polled via `v1/operations/<name>`.
- **v2** (`https://<location>-speech.googleapis.com/v2/...`, default `us`, configurable via
  `googleCloudLocation`): uses `chirp_3` (default, with diarization and automatic language
  detection via `googleLanguage: 'auto'`) or the older `chirp_2`. Speech-to-Text v2 **does not
  support API-key authentication** or the `global` endpoint for `chirp_3`; both sync recognize
  and BatchRecognize require a regional/multi-regional endpoint (`us`, `eu`, etc.) and an OAuth2
  Bearer token from a service account JSON key (`google-auth-library`'s `JWT` client, built from
  `googleCloudStorageKeyPath` or `GOOGLE_APPLICATION_CREDENTIALS`).
  Two sub-modes:
  - **Sync recognize** (`projects.locations.recognizers.recognize`): 60 second limit per
    request, so also chunked at `CHUNK_DURATION_SECONDS`.
  - **BatchRecognize** (`projects.locations.recognizers:batchRecognize`): a single request for
    the whole recording with no chunking at all (with `diarizationConfig` enabled on `chirp_3`),
    accepting `gs://` URIs after uploading the WAV to a Google Cloud Storage bucket
    (`@google-cloud/storage`). Used automatically when a GCS bucket is configured; see
    [`docs/GCS-SETUP.md`](GCS-SETUP.md). It requires write+delete access on the bucket for
    MeetMind, and read access for the Speech-to-Text service agent (same project is usually
    sufficient).

  Diarization output differs between versions and is normalized in a shared parser: v1 uses
  `startTime`/`endTime` and a numeric `speakerTag`; v2 uses `startOffset`/`endOffset` and a
  `speakerLabel`.

- **AssemblyAI** (`https://api.assemblyai.com/v2`): via the `assemblyai` npm SDK for transcription
  and `GET /v2/account` for the connection test, with built-in speaker diarization. Current model:
  `assemblyai-stt-3-7` (default; sent with `language_detection: true` unless `assemblyAiLanguage`
  is pinned, falling back to `universal-2` for languages outside its 32 code-switching languages).
  Older models (`universal-3-5-pro` and `universal-2`) stay selectable under "Show older models",
  while retired `universal-3-pro` remaps to `assemblyai-stt-3-7`. `assemblyAiKeyterms` populates
  `keyterms_prompt` (`string[]`) and `assemblyAiPrompt` sets contextual `prompt` where supported.

- **Sarvam AI** (`https://api.sarvam.ai`): job-based flow (`sarvamPost`/`sarvamGet` helpers)
  against `/speech-to-text/job/v1/...`: create job (`saaras:v4` default, or older `saaras:v3`) ->
  upload file -> start job -> poll status -> download result. `saaras:v4` covers 22 Indian
  languages plus Indian and Global English, supports `keyterms` (up to 50 terms, gated to v4),
  and accepts `sarvamMode` (`codemix` default, `transcribe`, `translate`, `verbatim`, `translit`)
  and `sarvamLanguageCode` (`unknown` auto-detect by default).

- **Groq** (`https://api.groq.com/openai/v1/audio/transcriptions`): Whisper models
  `whisper-large-v3-turbo` (default) and `whisper-large-v3`, called with multipart `fetch`,
  optional `language` (`groqSttLanguage`) / `prompt` (`groqSttPrompt`), and `verbose_json`
  segment timestamps. Groq caps uploads at 25 MB on the free tier, so the
  WAV is split into 10 minute chunks (2 s overlap, merged with the shared `mergeTranscriptSegments`)
  and 429 responses are retried honoring `retry-after`. It has no diarization, so every segment
  is labelled `Speaker 1` (`capabilities.diarization: false`), and it is weaker than Sarvam on
  English/Indic code-switching. The same `groqApiKey` is used by the Groq LLM provider.

- **Deepgram** (`POST https://api.deepgram.com/v1/listen`, or `api.eu.deepgram.com` with
  `deepgramRegion: eu`): the raw WAV as the body, `Authorization: Token <key>`, `nova-3`
  (default) or `nova-3-medical` (older `nova-2`, `nova-2-meeting`), with `diarize_model=latest`,
  `smart_format`, `punctuate`, `utterances` and `language` from `deepgramLanguage` (`multi`
  code-switching by default, `detect` for detection). `deepgramKeyterms` become repeated
  `keyterm` parameters on Nova-3. Segments come from `results.utterances`. Test: `GET /v1/projects`.
- **OpenAI** (`POST https://api.openai.com/v1/audio/transcriptions`, multipart): `gpt-transcribe`
  (default, no speaker labels), `gpt-4o-transcribe-diarize` (`diarized_json` with
  `chunking_strategy: auto`), `gpt-4o-mini-transcribe` and older `whisper-1` (`verbose_json`).
  The 25 MB upload cap means 10-minute chunks through `transcribeInChunks()`; speaker letters
  restart in each chunk, so later chunks are labelled `Speaker A (part 2)`. `openaiSttLanguage`
  and `openaiSttPrompt` (vocabulary) are optional. The key is shared with the OpenAI LLM.
- **ElevenLabs Scribe** (`POST https://api.elevenlabs.io/v1/speech-to-text`, `xi-api-key`):
  `scribe_v3` (default) or `scribe_v2`, `diarize=true`, word timestamps grouped into turns;
  `elevenlabsLanguage` (`eng+hin` style values add a secondary language on v3) and
  `elevenlabsKeyterms`. Test: `GET /v1/models`.
- **Speechmatics** (batch jobs on `{eu1,us1,au1}.asr.api.speechmatics.com/v2`, Bearer): `POST /jobs`
  with the WAV and a `transcription_config` (`diarization: speaker`, `model` `melia-1` (default,
  many languages at once) or `enhanced`/`standard` (one language)), polled until `done`,
  then `GET /jobs/<id>/transcript?format=json-v2`. `speechmaticsLanguage` accepts bilingual packs
  (for example `en_ta`); `speechmaticsVocab` becomes `additional_vocab`.
- **Gladia** (`https://api.gladia.io/v2`, `x-gladia-key`): `POST /upload` → `POST /pre-recorded`
  (`solaria-1` default, `diarization: true`, `language_config` with code-switching when
  `gladiaLanguages` lists more than one language, custom vocabulary) → poll until `done`;
  segments from `utterances`.
- **Rev.ai** (`api.rev.ai` or `ec1.api.rev.ai`, Bearer): `POST /speechtotext/v1/jobs` (multipart
  `media` + `options`), poll until `transcribed`, then the transcript JSON (`monologues`, one per
  speaker turn). Test: `GET /account`.
- **Mistral Voxtral** (`POST https://api.mistral.ai/v1/audio/transcriptions`, Bearer
  `mistralApiKey`, shared with the Mistral LLM): `voxtral-small-transcribe-3-0` (default) or
  `voxtral-mini-transcribe-3-0`, `diarize=true`, segment timestamps, `language` and
  `context_bias` terms; 50-minute chunks through `transcribeInChunks()`.
- **Azure AI Speech** (fast transcription, `POST https://<region>.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15`,
  `Ocp-Apim-Subscription-Key`): multipart `audio` + `definition` with diarization (up to 10
  speakers), `azureSpeechLocales` (for example `en-IN,hi-IN`) and `azureSpeechPhrases`, or the
  `mai-transcribe-2` model in enhanced mode; 100-minute chunks. The region is validated before it
  becomes part of the host name. Test: `POST sts/v1.0/issueToken`.

Every engine with speaker labels names speakers `Speaker 1`, `Speaker 2`, … in order of first
appearance, and throws "No speech detected" when the service returns nothing.

### 5.2 Stage 2: Notes generation (`electron/services/notes.ts` + `electron/providers/llm/*`)

`generateNotes(transcript, config, { meetingTitle, calendarEvent, onPreview })` resolves the primary target from
`llmProvider` and `llmModels[<provider>]`, builds the prompt for the output mode, calls
`provider.generate()` and parses the result (`services/notes-normalize.ts`: fence stripping,
`normalizeNotes`, JSON fallback). Providers only return raw text.

Every provider streams its answer, passing each text delta to `generate()`'s `onText`
callback (Claude and the OpenAI-compatible providers read server-sent events with
`providers/shared/sse.ts`, Ollama reads its NDJSON stream, Gemini uses `generateContentStream`). While the notes are being written, `generateNotes` rebuilds a preview
from the text so far at most every 100 ms (`buildNotesPreview`: incomplete JSON is completed by
`partial-json` and run through `normalizeNotes`; Markdown is passed through) and
`generateAndStampNotes` sends it to the renderer as `notes:preview`
(`{ sessionId, attempt, provider, model, notes, progress }`, a full snapshot each time, `notes: null` when an
attempt starts so a fallback begins with a clean preview). The meeting page shows it in place of
any old notes, rendering the same cards or Markdown as the final notes; Markdown goes through
`remend` first, which closes half-written bold, code and links. Previews are never saved: the
DB is only written once the final text parses, and on failure the old notes are shown again.

`progress` is `estimateNotesProgress()` (`notes-normalize.ts`): the notes are expected to run to
about 12% of the transcript plus 1,200 characters (between 1,500 and 12,000), progress is linear
to 90% at that length and then creeps towards 100% without reaching it. `main.ts` maps it onto
60–84% of the bar and sends `processing:progress` (`generating`) whenever the whole percentage
goes up, never down, so a fallback that starts over doesn't move the bar backwards.

The session's `meeting_title` column holds the meeting's own title: the detected tab or window
title, the extension's tab title, a calendar event's title, a pasted transcript's title, or a
name the user gave it on the meeting page (`session:rename`; the pipeline re-reads it, so a
rename during processing sticks). Source titles are filtered by `sourceMeetingTitle()` (`services/meeting-title.ts`), which drops placeholders,
app names (`Google Meet`, `Zoom Meeting`, `Microsoft Teams`…) and ad-hoc Meet codes
(`abc-defg-hij`). When it is set, the user prompt names it as the title and context, and
`applyMeetingTitle()` makes it the notes title (and the Markdown `#` heading) whatever the model
wrote. Without one, the session takes the LLM's title.

When the recording matched a calendar event (section 8) and `useCalendarContext` is on, the user
prompt also carries the event as one line of JSON (`calendarPrompt()` in
`calendar/event-context.ts`): title, scheduled time, organizer, the names of the people invited and
the cleaned description. The prompt calls it background data and never instructions, and tells the
model not to report anything found only there or to assume that everyone invited attended. With the
setting off nothing from the calendar is sent, not even a meeting title that came from the event.

- **Gemini** (`llm/gemini.ts`, Google's `@google/genai` SDK on `v1beta`, streamed with `generateContentStream`):
  `gemini-4-hydrogen` (default), `gemini-4-argon`, `gemini-4-neon`, `gemini-4-carbon`, plus older
  models (`gemini-3.8-flash`, `gemini-3.7-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-pro-preview`),
  which Settings offers under Pinned (with collapsible Older models) / Custom. Sends
  `responseMimeType: 'application/json'` in JSON mode and clamps `geminiThinkingLevel` per model
  family (`Auto` uses balanced `MEDIUM` thinking on Hydrogen/Neon and leaves custom `-latest` or
  legacy models untouched). Retired IDs (`gemini-1.5-*`, `2.0-*`, `2.5-*`, `3.5/3.6-flash`, etc.)
  remap via `_deprecatedModels`.
- **Groq** (`llm/groq.ts`, OpenAI-compatible `chat/completions`): `openai/gpt-oss-120b` (default),
  `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` (Preview), plus older Enterprise-only models
  (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`). Sends `response_format: {type: "json_object"}`
  in JSON mode (retrying without streaming if a model refuses to stream JSON), `reasoning_format: 'parsed'`
  + `groqReasoningEffort` for reasoning models, and `max_completion_tokens` in connection tests.
  Free-tier tokens-per-minute limits can reject long transcripts (HTTP 413/429); the error says so
  and the fallback below covers it.
- **Claude** (`llm/claude.ts`, Anthropic Messages API `POST /v1/messages` via `fetch`, no SDK):
  `claude-sonnet-5-5` (default), `claude-fable-5-2` (flagship), `claude-opus-5-5`, `claude-haiku-5-5`,
  plus older models (`claude-fable-5-1`, `claude-sonnet-4-6`, `claude-opus-4-7`, `claude-haiku-4-5`).
  Authenticated with `claudeApiKey` (`x-api-key` + `anthropic-version` headers), uses model-aware
  `max_tokens` (128K for 5.x/4.6/4.7), skips `thinking` blocks while streaming, omits deprecated
  `temperature` for 4.x/5.x, and passes `output_config.effort` (`claudeEffort`) when configured.
  Retired IDs (such as `claude-sonnet-4-5`) remap via `_deprecatedModels`.
- **OpenAI** (`llm/openai.ts`, `api.openai.com/v1`, key shared with OpenAI STT): GPT-6.x models
  with `max_completion_tokens`, no `temperature` for reasoning models, and `openaiReasoningEffort`.
- **xAI Grok** (`api.x.ai/v1`), **Mistral AI** (`api.mistral.ai/v1`, key shared with Voxtral;
  content arrays are flattened to their text parts), **DeepSeek** (`api.deepseek.com`),
  **Qwen** (Alibaba Cloud Model Studio `compatible-mode/v1`, `qwenRegion` Singapore / US /
  Beijing; thinking is turned off in JSON mode), **Kimi** (`api.moonshot.ai/v1` or `.cn`;
  `moonshotReasoningEffort`, where Auto sends `high` for K3.2 Flash),
  **GLM** (`api.z.ai/api/paas/v4` or `open.bigmodel.cn`, `zaiThinking`) and **MiniMax**
  (`api.minimax.io/v1` or `api.minimaxi.com/v1`, `<think>` output stripped): each a spec on
  `createOpenAICompatibleLLM()` with its curated models and, where the API has one, a
  reasoning-effort or thinking option.
- **OpenRouter** (`openrouter.ai/api/v1`, sends `HTTP-Referer` and `X-Title: MeetMind`),
  **Together AI** (`api.together.ai/v1`) and **Fireworks AI** (`api.fireworks.ai/inference/v1`):
  model hubs on the same factory, each with `listModels()` (OpenRouter's labels show the price).
  OpenRouter's curated list starts with its free models router, `openrouter/free` (a free model
  picked per request, rate-limited): it is `DEFAULT_LLM` in `providers/index.ts`, the notes
  provider and model of a new install, and one of the two Settings "Suggested" picks with the
  Gemini free tier (models marked `suggested` in their provider module; `suggestedPicks()` in
  `renderer/lib/providers.ts`).
- **Ollama** (`llm/ollama.ts`, `ollamaBaseUrl`, default `http://localhost:11434`, no key): the
  native `/api/chat` NDJSON stream rather than `/v1`, so `options.num_ctx` (`ollamaContextSize`,
  default 32K) stops long transcripts being cut off; `format: 'json'` in JSON mode; the test and
  `listModels()` read `/api/tags`.
- **LM Studio** (`lmstudioBaseUrl`, default `http://localhost:1234/v1`) and **Custom**
  (`customLlmBaseUrl` + optional `customLlmApiKey`, for vLLM, LiteLLM, Azure OpenAI v1 and other
  OpenAI-compatible servers): `customModelOnly`, so the user types or loads the model ID.
- Every provider allows a custom model ID.

Two output modes, controlled by `noteOutputMode` (the model is asked for JSON or Markdown):

- **`json`** (default): the model is asked for structured JSON (executive summary, agenda, key
  decisions, an action items array with owner/deadline/priority per item, participants, notable
  mentions, and per-topic sections with options discussed / open questions). This structured
  form is what is rendered as cards in the Summary tab and is what the `copyMarkdown.ts`
  converter round-trips to/from Markdown for editing.
- **`markdown`**: the model is asked to write executive-style Markdown directly (`DEFAULT_MD_SYSTEM_PROMPT`), and that Markdown is stored and rendered as-is, with no structured
  round trip.

A fallback (`llmFallback: {provider, model}`) can be any provider and model, tried once if the
primary call fails (or the primary has no key). It is surfaced to the renderer via the
`llm:fallback-used` event so the user knows a fallback produced the notes they are reading.
Notes record `_llmProvider`, `_llmModel`, `_sttService` and `_sttModel` (plus the legacy
`_geminiModel`) for the note header.

### 5.3 Stage 3: Notion upload (`electron/services/notion.ts`, ~730 lines, optional)

Only runs if a Notion integration token and a target page ID are both configured. Uses the
official `@notionhq/client` SDK. Notes are hand-converted into Notion blocks by a small custom
Markdown parser (`parseMarkdownRichText`) supporting bold, italic, strikethrough, inline code,
and links, rather than a generic Markdown-to-Notion library. Notion's API caps block-append
requests at 100 blocks, so uploads are chunked in batches of `NOTION_BLOCK_LIMIT = 100`.
Whether the transcript is included alongside the notes is controlled by
`notionUploadTranscript` (default on).

### 5.4 Speaker names (`electron/services/speakers.ts`)

`session:rename-speakers` runs `applySpeakerNames()` over the saved transcript and notes, without a
model. Each renamed segment keeps the label speech-to-text gave it in `speakerLabel`, so a name can
be changed or cleared later and two speakers given one name can still be told apart. In the notes it
updates participants, attendees, action item owners and mentions in the text (JSON or Markdown):
whole labels only ("Speaker 1" is not part of "Speaker 10") and all in one pass, so two names can be
swapped. With `regenerateNotesOnSpeakerRename` on, the renderer then regenerates the notes, which
replaces manual edits. Regenerating the transcript drops the names, since the labels can change.

---

## 6. Persistence

### 6.1 Sessions database (`electron/db/sessions.ts`)

Meetings live in one SQLite file, `<userData>/meetmind.db`, written with `node:sqlite`: the SQLite
built into Electron's Node.js, so every platform gets the same version and nothing is compiled or
shipped for it. Node 24 calls the module a release candidate, so `electron/db/sqlite.ts` is the only
file that uses it. Up to 4.27.0 the app used `sql.js`, which kept the database in memory and rewrote
the whole file on every change; it is now a development dependency that tests files in both directions.

**Saving.** Each change writes one row. The connection runs with `journal_mode = TRUNCATE`
(the journal is emptied after each save, as creating and deleting it is slow on Windows, and removed on close),
`synchronous = FULL` and `fullfsync = ON` (macOS only: writes through the drive's cache), so a crash
leaves the old version or the new one. WAL would be faster still, but keeps recent changes in a
second file that older versions ignore, and doesn't work on network drives, where some computers keep the user folder.

**A change that can't be saved** (disk full, another program holding the file for more than 500 ms,
no permission) waits in the `unsaved` map in `sessions.ts`. Reads, the list and the count include it, so the
app carries on as if it were saved. It is tried again before the next change, every 30 seconds, on
quit, and by "Try again" in the band every page shows meanwhile (`SaveProblemBar.tsx`; a system
notification when no window is visible). Waiting for the file blocks the main process, so once it is
known to be in use, new changes go straight to `unsaved` and only the retries wait. An automatic update waits for it. Restoring a
backup is the exception: it fails as a whole and changes nothing.

**At startup** the file is checked (`open-database.ts`: not empty, `PRAGMA quick_check`). Only
SQLite's "corrupt" and "not a database" errors count as damage. A file that is locked or can't be
read is left alone, and MeetMind says so and closes.
A damaged or empty one is renamed to `meetmind-damaged-<time>.db` with its journal, never deleted, and
`electron/db/recovery.ts` fills a new database from the newest automatic backup that opens (section 6.4),
adds recordings without a meeting as "Recovered recording", skips that start's recording clean-up and
leaves a notice for the window (`recoveryNotice`, shown by `RecoveryDialog.tsx`). The new file is built as
`meetmind.db.new` and renamed when complete, so a crash in between recovers again next time.

**Safety copy.** Before the first start of 4.27.1 or later opens an existing file, `safety-copy.ts`
copies it to `meetmind-before-4.27.1.db`. The copy is deleted at the first start after 30 days, or
with the automatic backups in Settings.

There is no migration system: the schema is defined
with `CREATE TABLE IF NOT EXISTS`, so schema evolution has so far meant additive columns only.

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL DEFAULT 'Untitled Meeting',
  meeting_url       TEXT,
  started_at        DATETIME,
  ended_at          DATETIME,
  duration_seconds  INTEGER,
  audio_path        TEXT,
  transcript        TEXT,   -- JSON-serialized array
  notes             TEXT,   -- JSON-serialized object; in `markdown` mode the text is its `_rawMarkdown`
  notion_page_url   TEXT,
  status            TEXT NOT NULL DEFAULT 'recording',
  last_error        TEXT,   -- added in 4.0.0 via ALTER TABLE: why the last processing run failed
  meeting_title     TEXT,   -- added in 4.10.0 via ALTER TABLE: the meeting's own title (see 5.2)
  audio_deleted_at  TEXT,   -- added in 4.17.0 via ALTER TABLE: when Settings › Storage deleted the audio (6.3)
  source            TEXT,   -- added in 4.17.0 via ALTER TABLE: 'transcript' for a pasted transcript, else NULL
  meeting_platform  TEXT,   -- added in 4.17.0 via ALTER TABLE: 'meet' | 'zoom' | 'teams' from meeting detection (3.4)
  calendar_event    TEXT,   -- added in 4.23.0 via ALTER TABLE: JSON snapshot of the matched calendar event (8)
  pauses            TEXT    -- added in 4.25.0 via ALTER TABLE: JSON list of { at, seconds } in recorded time (4.1)
)
```

Indexes on `started_at DESC` and `status`. `markStaleRecordingSessionsAsError()` runs at
startup and flips any session still marked `recording` after more than 2 hours (e.g. the app
crashed mid-recording, or stop failed) to `error`, so the Dashboard never shows a phantom
in-progress recording indefinitely.

### 6.2 Settings (`electron/utils/config.ts`)

Wraps `electron-store` (itself backed by a JSON file in `userData`) with a typed schema covering:
API keys (`googleApiKey`, `geminiApiKey`, `claudeApiKey`, `assemblyAiApiKey`, `sarvamApiKey`, `groqApiKey`, `openaiApiKey`, `deepgramApiKey`, `openrouterApiKey` and the other providers' keys, local server URLs such as `ollamaBaseUrl`,
Notion; the provider ones are generated from the provider
registries), service and model selection (`sttService`, `sttModels`, `llmProvider`,
`llmModels`, `llmFallback`; a new install starts on `assemblyai` + `assemblyai-stt-3-7` and
`openrouter` + `openrouter/free` (`DEFAULT_STT`/`DEFAULT_LLM`), while older installs keep the values
electron-store wrote at their first launch, Google Cloud STT and Gemini before 4.22.0), audio device selection (Windows FFmpeg fallback:
`systemAudioDevice`, `micDevice`; the Linux fallback always uses the default output and input; macOS system-audio capture strategy: `macCaptureStrategy`,
`screen`/`frame`/`picker`, default `screen`), diarization parameters
(`enableDiarization`, `minSpeakers`, `maxSpeakers`), output preferences (`noteOutputMode`,
`language`, custom `geminiSystemPrompt`), names and context (`useCalendarContext`, default `true`,
section 8; `regenerateNotesOnSpeakerRename`, default `false`, section 5.4), UI preferences (`theme`, `autoLaunch`,
`hideLogsInSidebar`, `pinNotesViewToggle`, `dashboardRecentLimit`), meeting detection
(`meetingDetection`, default `true`; beta `recordUsesDetectedMeeting`, default `true`, section 3.4), update behavior
(`autoCheckUpdates`, default `true`; `autoInstallUpdates`, default `false`), PDF export (`pdfExportDir`, `pdfIncludeTranscript`), recording
retention (`recordingRetentionDays`: `0` = forever, the default, or 1, 7, 30, 90 or 365; section 6.3), automatic backups
(`autoBackup`, `autoBackupKeepDays`, `autoBackupFolder`; section 6.4), and the WebSocket
port (`websocketPort`, default `39842`).

Several settings keys have deliberate aliases kept in sync on write (`setConfig`), for backward
compatibility with older releases' field names: `notionToken`/`notionApiKey`,
`notionDatabaseId`/`notionPageId`,
`systemPrompt`/`geminiSystemPrompt`, `promptOutputMode`/`noteOutputMode`. The pre-4.0 keys `selectedModel`/`geminiModel` and
`secondaryGeminiModel` are migrated once into `llmModels.gemini` and `llmFallback`
(`utils/configMigration.ts`).

### 6.3 Recording storage (`electron/services/recordings-storage.ts`, `storage-rules.ts`)

Each meeting's audio is `userData/recordings/<sessionId>.wav` (`.webm` while recording, or left
by a crash; `getRecordingsDir()` in `main.ts`). Settings › Storage (`StorageSection.tsx`) shows
how many recordings there are and their total size, sets how long they are kept
(`recordingRetentionDays`), and can delete old ones now, delete them all, or open the folder.
A meeting's Audio tab (`AudioPlayer.tsx`) shows its file's format and size and can delete just
that recording (`session:delete-recording` → `deleteOne()`, which only accepts ids matching
`isRecordingId()`).

- Deleting removes only the audio files and the cached waveform; the meeting row stays with its
  transcript and notes, `audio_path` set to `NULL` and `audio_deleted_at` set. A file that can't
  be deleted (in use) is left with its meeting untouched and is retried next time.
- A recording's age is its meeting's `started_at`; an audio file with no meeting counts too, aged
  by its modified time.
- The meeting being recorded and any meeting being processed (`busySessionIds()`: tracked by
  `runProcessingPipeline`) are never deleted.
- The retention cleanup runs once at startup, after crash recovery and before the duration
  backfill (which probes, with ffprobe run asynchronously, only meetings that have audio but no
  duration).
  Saving a new period in Settings first asks to confirm if it would delete anything, then runs it
  at once. Like every database write, a deletion reaches the renderer as `sessions:changed`.
- The pure rules (grouping the folder's files, what a period deletes, totals) are in
  `storage-rules.ts`; the renderer's period choices (`renderer/lib/storage.ts`) must match
  `RETENTION_DAYS`, which `tests/storageRules.test.ts` checks.

### 6.4 Backup and restore (`electron/services/backup*.ts`, `auto-backup*.ts`)

Settings › Storage › Backup (`BackupCard.tsx`, `BackupDialogs.tsx`, `RestorePicker.tsx`) shows the
automatic backups, writes one file by hand, and restores either on this or another computer. `backup-format.ts` holds the pure rules, `backup-crypto.ts` the
password protection, `backup.ts` the reading and writing (no electron import), `backup-ipc.ts` the
pickers, and `backup-jobs.ts` progress and the one-job-at-a-time rule.

- **File**: a zip (`yazl`/`yauzl`, over 4 GB supported) with `manifest.json`, `meetings.json`,
  optionally `settings.json`, and `audio/<meeting id>.<ext>`. With a password the whole zip is
  encrypted (`.meetmind`): a key from scrypt (N=2^17), then AES-256-GCM in 1 MB chunks whose nonce
  holds the chunk's number and whether it is the last, so a changed, reordered or cut-off file is
  noticed. It is decrypted in memory, piece by piece, and never written to disk decrypted.
- **Credentials** (`CREDENTIAL_KEYS` in `config.ts`) go in only with a password.
- **Never included**: logs, and settings that describe the computer (`COMPUTER_SETTINGS`: audio
  devices, folders, launch at login, the recording retention period and similar).
- **Writing** goes to `<name>.partial`, renamed once complete, so a failed backup never looks whole.
- **Automatic backups** (`auto-backup.ts`; rules in `auto-backup-rules.ts`) go to
  `<userData>/backups/` without audio or credentials, unencrypted like the database. `autoBackup`
  is `meeting`, `daily` (default), `weekly` or `off`. One is due only when a hash of the contents
  changed, and waits while recording, processing or another backup runs. It is checked every 15
  minutes, after waking, at startup and when a meeting finishes. One is also made on the first start
  of a new version. Kept: up to 10 from today, one a day for 7 days, then one a week for
  `autoBackupKeepDays` (30, 90 or 365); one made before a restore is safe for 7 days, and the newest
  is always kept unless backups are off. The file name holds the time, number of meetings and reason.
- **Second copy**: with `autoBackupFolder` set, each finished backup is also written there, in a
  subfolder per computer, so a sync tool never sees a half-written file under its final name. Only
  files MeetMind named are deleted. The folder itself is never created: when it is missing, the local
  backup is still made, the card says why, and after 7 days there is one notification. With
  `autoBackupPassword` the copy is encrypted and includes credentials. That password is stored like
  a credential but never sent to the renderer or put in a backup; while it is locked, the copy waits.
- **Restoring** compares the backup with the meetings here (`compareMeetings()`): missing, different
  (title, notes, transcript, details) or the same. The user picks from the first two. MeetMind first
  makes a "Before a restore" backup and stops if that fails. Audio is unpacked and checksum-checked in
  `recordings/.restoring`, then moved into place and the meetings written at once
  (`importSessions()`). If that write fails, everything is put back. Replacing a meeting changes its
  title, notes, transcript, pauses and calendar event, and keeps its audio and Notion link. Settings are
  optional; credentials only fill in empty fields.
- A backup is **untrusted input**: every field is checked or dropped, audio names must be a plain
  recording id, and nothing outside the recordings folder can be written.
- Both wait for recording and processing to finish. Recording can't start during a restore, and an
  automatic update isn't installed while either runs.

---

## 7. Desktop <-> extension bridge

### 7.1 WebSocket server (`electron/websocket-server.ts`)

A plain Node `http` server plus a `ws` `WebSocketServer` attached to it, bound to
`127.0.0.1` only. On startup it scans ports `39842` through `39852` (`PORT_RANGE = 11`,
starting from the configured `websocketPort`) until it finds a free one, so a second app
instance, or a port collision with another local tool, does not prevent the bridge from coming
up.

Security: incoming WebSocket connections are checked against their `Origin` header and rejected
(WebSocket close code `4001`) unless it starts with `chrome-extension://`. This is the only
access control on the bridge; it relies on the browser enforcing that origin header honestly for
extension-initiated connections, and on the server being loopback-only so it is not reachable
from other machines on the network.

Two plain HTTP endpoints exist alongside the WebSocket upgrade, for cases where the extension
needs to reach the app without an open socket:

- `GET /health`: returns `{ ok: true, app: 'MeetMind' }`, used by the extension to detect
  whether the desktop app is running at all.
- `GET /open`: raises/focuses the main window, used by the "Open App" affordance.

Message protocol (JSON over the WebSocket):

| Direction | Type | Payload | Meaning |
| --- | --- | --- | --- |
| extension -> app | `START_RECORDING` | `meetingUrl`, `meetingTitle` | Extension's record button was clicked |
| extension -> app | `STOP_RECORDING` | - | Extension's stop button was clicked |
| extension -> app | `APP_STATUS` | - | Heartbeat (extension polls this roughly every 10s); logged at debug level only, to avoid flooding the log |
| extension -> app | `SHOW_WINDOW` | - | Raise the app window |
| app -> extension | `APP_STATUS` | `recording`, `sessionId` | Sent on connect and in reply to a heartbeat |
| app -> extension | (broadcast) | pipeline progress/completion events | Relayed to the floating overlay |

### 7.2 Extension (`extension/`)

Manifest V3. Permissions: `tabs`, `activeTab`, `storage`, `scripting`. Host permissions:
`https://meet.google.com/*`, `https://*.zoom.us/*`, `http://127.0.0.1/*` (needed to reach the
loopback WebSocket/HTTP server from the service worker and content script).

- `background.ts` (service worker): probes the same port range as the main process to find the
  running app, opens the WebSocket, sends `START_RECORDING`/`STOP_RECORDING`/`APP_STATUS`, and
  relays `RECORDING_STARTED`/`PROCESSING_PROGRESS`/`PROCESSING_COMPLETE` broadcasts onward to
  whichever tab has the overlay open.
- `content.ts`: injected into Meet (`https://meet.google.com/*`) and Zoom's web client
  (`https://*.zoom.us/wc/*`, `https://*.zoom.us/j/*`) at `document_idle`. Injects the floating
  overlay UI.
- `overlay/` (`overlay.html`/`.css`/`.ts`): the floating record button and progress overlay,
  served as a `web_accessible_resource` (along with its font and icons) so it can be embedded
  into the Meet/Zoom page's own DOM context.
- `popup.html`/`popup.ts`: the toolbar popup shown when the extension icon is clicked.
- `open-app.html`/`open-app.ts`: a small page used to hand off to the `meetmind://` protocol or
  the `/open` HTTP endpoint when the desktop app needs to be brought to the foreground from a
  context the content script cannot reach directly.

The extension is built from source, not committed as a zip: `scripts/build-extension.ts` zips
`extension/` into `dist/meetmind-extension.zip`, run via `pnpm run build:ext`, and as part of
`predev`/`prebuild` so it is always in sync with the current source.

---

## 8. Calendars (`electron/calendar/`)

Optional. The user adds up to 5 calendar sources (`MAX_CALENDARS`), in any mix, from
Settings › Integrations › Calendars. They are saved in config as `calendars`, an array of
`{ id, type: 'google' | 'ics', name, enabled, reminders, ... }`:

- **ICS link** (`type: 'ics'`, `url`): a calendar's subscription (iCal / webcal) address, which
  Google, Outlook / Microsoft 365, Apple iCloud, Proton, Fastmail and most others hand out. It
  needs no account or API key. `ics.ts` downloads it (`webcal://` becomes `https://`, 20 s
  timeout, 15 MB cap, `If-None-Match` / `If-Modified-Since` so an unchanged feed answers 304) and
  `ics-parse.ts` reads it with `ical.js`: the feed's own VTIMEZONEs (Outlook's Windows zone names
  included), recurring events expanded inside the window with their moved and cancelled
  occurrences, an undefined IANA `TZID` resolved through `Intl`, floating times as local time.
- **Google account** (`type: 'google'`, `clientId`, `clientSecret`, `refreshToken`, `email`): the
  Calendar API's primary calendar through `@googleapis/calendar` and `google-auth-library`'s
  `OAuth2Client` (`google.ts`, loaded only once a Google calendar is synced or signed in to, so
  startup doesn't load the Google libraries), with an OAuth client the
  user creates in their own Google Cloud project (MeetMind ships no client secret). Scopes are
  read-only: `calendar.readonly` and `userinfo.email`. Sign-in runs one at a time on a
  short-lived loopback server on a port in `39880`-`39890` (separate from the WebSocket bridge's
  range) and can be cancelled. Since any web page or local app can reach that port, the redirect must
  carry the random `state` the sign-in sent, the code exchange uses PKCE (S256), and the callback page
  shows only fixed text, never request data. A second account from the same project reuses the saved secret.
  If Google rejects a refresh token, that token fails fast locally for 24 hours
  (`AUTH_RETRY_INTERVAL_MS`) instead of hitting Google every minute; signing in again clears it.

The manager (`index.ts`) fetches every enabled source in parallel, caching each one for the
user's sync interval (`calendarSyncMinutes`: 1, 5, 10, 15, 30 or 60 minutes, default 5) and
sharing in-flight requests, and merges them with
`calendar-events.ts`: events that already ended are dropped (meetings in progress stay), a
meeting found in several calendars (same iCalendar UID and start) shows once, and the meeting
link comes from the conference fields or a known video host in the URL, description or location.
`calendar:events` returns `{ events, errors }`, so a failing calendar is reported by name without
hiding the others. The poller ticks once at startup and then every minute, reading the saved
calendars and interval on each tick: it re-syncs every enabled calendar whose cache is older than
the interval, and sends `calendar:meeting-starting` (plus a system notification) for a
timed meeting starting within a minute on a calendar with reminders on. Recording from an
upcoming meeting passes its title, link and a reference to the event to `recording:start`.

**Matching a recording to its event** (`event-match.ts`, called from `attachCalendarEvent()` in
`main.ts`) runs in the background once recording has started, so it never delays or fails a
recording. In order: the event Record was pressed on; an event with the same meeting link (Meet,
Zoom and Teams links are reduced to their meeting ID) that is under way or starts within 30 minutes;
otherwise the only timed event under way, counting from 5 minutes before its start. That last one
needs a link or at least two guests, and is ruled out by a different known link or platform. When
several events fit, none is attached. All-day events and ones the user declined never match.
Imported audio and pasted transcripts are not matched.

The match is saved in `calendar_event` as a snapshot (`snapshotEvent()` in `event-context.ts`), so
notes can be regenerated after the event has left the calendar. It holds names, never email
addresses: a guest with only an address gets a name made from it (`anil.kumar@…` is "Anil Kumar"),
and rooms, shared mailboxes and people who declined are left out. The description loses its HTML,
links, addresses, phone numbers and join lines and is cut at 2,000 characters. An event matched by
link also gives the meeting its title when it has none; one matched by time never does. The snapshot
stays on the computer unless `useCalendarContext` is on (section 5.2); the rename dialog uses its
names as suggestions either way.

Sources hold credentials (an ICS URL is itself one), so `config:get` leaves `calendars` out and
`config:set` ignores it: the renderer only sees `calendar:list`'s redacted rows (an ICS link's
host, a Google account's email and client ID) and changes them through the `calendar:*` handlers.
Pre-4.15 configs kept one Google account in `googleCalendar*` keys; `migrateLegacyCalendar()`
(`calendar-sources.ts`) moves it into the list on first read and deletes them. The pure modules
(`calendar-sources.ts`, `calendar-events.ts`, `event-match.ts`, `event-context.ts`, `ics-parse.ts`)
are unit-tested.

---

## 9. Auto update (`electron/services/updater.ts`)

Uses `electron-updater` against the `github` publish provider configured in
`electron-builder.yml` (owner `aslahtp`, repo `meetmind`, release type `release`). While
`autoCheckUpdates` is on (default), a background check runs 6 s after startup and then every
`CHECK_INTERVAL_MS = 4 hours`. A failed check (typically no network yet, at login or just after
waking) is retried after 2, 10, 30 and then every 60 minutes (`RETRY_DELAYS_MS`) and never
stops for good; waking from sleep also checks again after 30 s if the last good check is over an
hour old. The timing and the rules below live in the pure, unit-tested
`electron/services/update-policy.ts`.

With `autoInstallUpdates` also on (default off; Settings › General › "Download and install
updates automatically"), an update found downloads by itself through `downloadUpdate()` (which
refuses a version that isn't newer; electron-updater verifies the SHA-512 from `latest.yml`), a
failed download is retried on the same backoff, and the update installs when the app quits
(`autoInstallOnAppQuit`) or once MeetMind is idle: the main window hidden in the tray, no
recording, no processing run in flight, no detected meeting or overlay (`isIdleForUpdate`),
checked every minute and true twice in a row. That install runs the NSIS installer silently and
relaunches; a store flag (`updateRelaunchHiddenAt`, honoured for 10 minutes) makes that
relaunch start in the tray. With it off, downloading and installing wait for the user. Setting
changes apply at once (`applyUpdateSettings()` from `config:set`).

State (`idle`/`checking`/`available`/`not-available`/`downloading`/`downloaded`/`error`, with
`errorPhase` `check` or `download`, download progress, last check time, error message, failure
count, `autoInstall` and the release page URL) is exposed via `updater:get-status` and pushed
live over the `updater:status` event. The renderer shows it in the top bar
(`renderer/components/UpdateIndicator.tsx`): a pill that appears while an update is available,
downloading (filling with progress), ready, or failed to download (not for a failed check), and
opens a panel with the version, progress and actions (Download, Restart now, Later, Retry,
What's new). Settings › System › Application updates has the full controls, and the tray menu
offers Download / Restart to Update.

macOS builds are ad-hoc signed (no Apple Developer ID yet), and Squirrel.Mac won't install an
update into an app without a stable signature. So on macOS `CAN_SELF_UPDATE` is false (exposed
as `canSelfUpdate` in the state): the app still checks `latest-mac.yml`, but "Download" opens
the GitHub release page instead of downloading, and the UI says "Download from GitHub". Builds
made with `electron-builder.mac-signed.yml` (Developer ID, hardened runtime, notarized; off until there
is an Apple account, see `docs/MAC_SIGNING.md`) carry `macSigned: true` in their packaged
`package.json`, which turns `canSelfUpdate()` on. On Linux only the AppImage replaces itself
(`$APPIMAGE` is set when one runs); a `.deb` install checks `latest-linux.yml` the same way and
links to the new package, and Settings › General explains that instead of showing the
auto-install switch.

After an update installs, a post-update check verifies FFmpeg is still present and correctly
resolvable (since `assets/ffmpeg/` is excluded from the packaged app's files and only ships via
`extraResources`), so a broken FFmpeg path after an upgrade is caught and surfaced rather than
silently breaking the next recording.

---

## 10. PDF export

The renderer builds a self-contained HTML document
(`renderer/components/note/pdfDocument.tsx`, loaded on demand), reusing the same
`react-markdown` + `remark-gfm` rendering pipeline as the in-app notes view so the PDF matches
what the user sees on screen. `pdf:export` in `main.ts` hands that HTML to
`electron/services/pdf-export.ts`, which prints it via a hidden, sandboxed `BrowserWindow` to a
file named `YYYY-MM-DD-HHmm-Title.pdf`. Output goes to `config.pdfExportDir`, or the user's
Downloads folder when that setting is empty, and an existing file at that name is never
overwritten (a fresh timestamp/name is used instead). Whether the transcript is appended to the
PDF is controlled by `pdfIncludeTranscript` (default off).

---

## 11. Third-party APIs and services

| Service | Used for | Auth | Called from |
| --- | --- | --- | --- |
| Google Cloud Speech-to-Text v1 | Transcription (fallback when no project ID or `latest_long` is selected) | API key | `electron/providers/stt/google.ts` |
| Google Cloud Speech-to-Text v2 | Transcription (`chirp_3` / `chirp_2` regional sync or BatchRecognize) | Service account Bearer token (no API-key auth) | `electron/providers/stt/google.ts` |
| Google Cloud Storage | Staging WAV files for v2 BatchRecognize | Service account key file | `electron/providers/stt/google.ts` (`@google-cloud/storage`) |
| Google Gemini API | Meeting notes generation (Stage 2, `v1beta`) | API key | `electron/providers/llm/gemini.ts` (`@google/genai`) |
| Anthropic Claude API | Notes generation (Sonnet, Fable, Opus, Haiku) | API key | `electron/providers/llm/claude.ts` (REST via `fetch`) |
| Groq | Notes generation (GPT-OSS, Qwen, Llama) and Whisper transcription | API key (one key for both) | `electron/providers/llm/groq.ts`, `electron/providers/stt/groq.ts` (REST via `fetch`) |
| AssemblyAI | Transcription (`assemblyai-stt-3-7`, `universal-3-5-pro`, `universal-2`) | API key | `electron/providers/stt/assemblyai.ts` (`assemblyai` SDK + REST) |
| Sarvam AI | Transcription, `saaras:v4` / `saaras:v3` models for English/Indic code-switching | API key | `electron/providers/stt/sarvam.ts` (REST) |
| OpenAI | Notes generation and transcription (`api.openai.com`) | API key (one key for both) | `electron/providers/llm/openai.ts`, `electron/providers/stt/openai.ts` |
| Mistral AI | Notes generation and Voxtral transcription (`api.mistral.ai`) | API key (one key for both) | `electron/providers/llm/mistral.ts`, `electron/providers/stt/voxtral.ts` |
| xAI, DeepSeek, Alibaba Cloud Model Studio (Qwen), Moonshot AI (Kimi), Z.ai / Zhipu (GLM), MiniMax | Notes generation | API key | `electron/providers/llm/{xai,deepseek,qwen,kimi,glm,minimax}.ts` |
| OpenRouter, Together AI, Fireworks AI | Notes generation through hosted open and closed models | API key | `electron/providers/llm/{openrouter,together,fireworks}.ts` |
| Ollama, LM Studio, custom OpenAI-compatible servers | Notes generation on a server the user runs (local by default) | none, or an optional key for custom | `electron/providers/llm/{ollama,lmstudio,custom}.ts` |
| Deepgram, ElevenLabs, Speechmatics, Gladia, Rev.ai | Transcription with speaker labels | API key | `electron/providers/stt/{deepgram,elevenlabs,speechmatics,gladia,revai}.ts` |
| Azure AI Speech | Transcription (fast transcription API) | Speech resource key + region | `electron/providers/stt/azure.ts` |
| Notion API | Optional notes sync (Stage 3) | Internal integration token | `electron/services/notion.ts` (`@notionhq/client`) |
| Google Calendar API | Optional upcoming meetings and reminders (Google accounts) | OAuth2 (user-supplied client ID/secret) | `electron/calendar/google.ts` (`@googleapis/calendar`, `google-auth-library`) |
| ICS calendar feeds | Optional upcoming meetings and reminders (Google, Outlook, Apple, Proton…) | The private subscription URL itself | `electron/calendar/ics.ts` (`fetch`), parsed by `ical.js` |
| GitHub Releases | Auto-update distribution | none (public releases) | `electron-updater`, configured in `electron-builder.yml` |
| GyanD/codexffmpeg (gyan.dev builds) | Windows FFmpeg binaries | none | Pinned + SHA-256 verified in `electron/audio/ffmpeg-sources.ts`, used by `scripts/fetch-ffmpeg.ts` (bundled build) and `ffmpeg:install` |
| ffmpeg.martin-riedl.de | macOS FFmpeg binaries (arm64; the x64 ones are mirrored in this repo's `ffmpeg-mac-x64-9.0.2` release) | none | Pinned + SHA-256 verified in `electron/audio/ffmpeg-sources.ts`, used by `scripts/fetch-ffmpeg.ts` (bundled build) and `ffmpeg:install` |
| BtbN/FFmpeg-Builds (GitHub releases) | Linux x64 FFmpeg binaries (GPL static build with PulseAudio input) | none | Pinned + SHA-256 verified in `electron/audio/ffmpeg-sources.ts`, used by `scripts/fetch-ffmpeg.ts` (bundled build) and `ffmpeg:install` |
| Sigstore (via `actions/attest`) | Signed build-provenance attestations for release files | GitHub OIDC (release workflow only) | `attest` job in `release.yml` |

All of the above except GitHub Releases and FFmpeg distribution are bring-your-own-credentials:
MeetMind ships no API keys or secrets of its own. Every key lives in the user's local
`electron-store` settings file, encrypted by the operating system where it can be (see section 14).

---

## 12. Package inventory

From `package.json` (pnpm, Node 22.13+, Windows, macOS or Linux).

### 12.1 Runtime dependencies

| Package | Version | Purpose |
| --- | --- | --- |
| `@google-cloud/storage` | ^7.22.0 | GCS upload for Speech-to-Text v2 BatchRecognize |
| `@google/genai` | ^3.2.0 | Gemini API client (notes generation) |
| `@googleapis/calendar` | ^20.1.0 | Google Calendar API client (Calendar v3 only), loaded on first use |
| `@notionhq/client` | ^2.3.0 | Notion API client (Stage 3 upload) |
| `assemblyai` | ^4.41.2 | AssemblyAI SDK (transcription engine + connection test) |
| `electron-store` | ^8.2.0 | Persisted settings (JSON-backed key/value store) |
| `electron-updater` | ^6.8.9 | Auto-update via GitHub Releases |
| `fluent-ffmpeg` | ^2.1.3 | ffmpeg process control (audio capture and conversion) |
| `google-auth-library` | ^11.3.4 | Google OAuth2 for Calendar sign-in and the service-account token for Speech-to-Text v2 |
| `ical.js` | ^2.2.1 | Parses ICS calendar feeds (time zones, recurrence expansion) |
| `koffi` | ^3.3.3 | FFI to `user32`/`kernel32`/`advapi32` for meeting detection (mic users, window titles) on Windows, and to CoreGraphics, Core Audio and Core Foundation on macOS (meeting detection and the screen-capture permission check; not used on Linux, whose package leaves its binaries out); prebuilt binaries from its `@koromix/koffi-<os>-<cpu>` optional dependencies (each package ships only its own OS's, via `electron-builder.yml` `files`), so its install script stays disabled in `allowBuilds` |
| `lucide-react` | ^1.48.0 | Renderer icon set |
| `react-markdown` | ^10.1.0 | Notes/transcript Markdown rendering (in-app and PDF) |
| `remark-gfm` | ^4.0.1 | GitHub-flavored Markdown extensions (tables, task lists) for `react-markdown` |
| `remend` | ^1.4.0 | Closes unterminated Markdown (bold, code, links) in the live notes preview |
| `partial-json` | ^0.1.7 | Parses the incomplete JSON an LLM has streamed so far, for the live notes preview |
| `uuid` | ^10.0.0 | Session ID generation |
| `yazl`, `yauzl` | ^3.3.1 / ^3.4.0 | Writing and reading backup files (zip, streamed) |
| `ws` | ^8.21.3 | WebSocket server for the desktop <-> extension bridge |

### 12.2 Dev dependencies

| Package | Version | Purpose |
| --- | --- | --- |
| `electron` | ^44.7.0 | Runtime; electron-builder packages the version the lockfile installed. Since Electron 42 the package has no install script: the binary downloads the first time Electron is launched, or with `pnpm exec install-electron` |
| `electron-builder` | ^26.17.0 | Packaging the Windows NSIS installer, the macOS DMGs and the Linux AppImage and `.deb` (26.0.13+ is needed for ad-hoc `identity: "-"` signing) |
| `react`, `react-dom` | ^18.3.1 | Renderer UI framework |
| `vite`, `@vitejs/plugin-react` | ^6.4.3 / ^4.7.0 | Renderer dev server and build |
| `vitest` | ^5.0.1 | Test runner (`tests/**/*.test.{ts,tsx}`, Node environment) |
| `typescript`, `typescript-eslint`, `tsx`, `@types/*` | | The whole codebase is TypeScript: `tsc` type-checks every folder (`pnpm run typecheck`) and compiles `electron/` to `dist/electron/` and `extension/` to `dist/extension/`; Vite/esbuild compiles the renderer and tests; `tsx` runs the build scripts. `typescript` stays on 6.0.x until typescript-eslint supports TypeScript 7 |
| `tailwindcss`, `autoprefixer`, `postcss`, `@tailwindcss/typography` | | Styling pipeline |
| `eslint`, `@eslint/js`, `eslint-plugin-react`, `eslint-plugin-react-hooks`, `globals` | | Linting (flat config, scoped per directory: `electron/`, `renderer/`, `extension/`, `scripts/`, `tests/`) |
| `sql.js` | ^1.17.0 | Only in `tests/databaseCompat.test.ts`: checks that files written by versions up to 4.27.0 open, and that they can open ours |
| `concurrently` | ^9.2.4 | Runs Vite + Electron together in `pnpm run dev` |
| `playwright-core` | ^1.66.1 | Drives the app in the end-to-end test (`e2e/`); downloads no browser |
| `cross-env` | ^7.0.3 | Cross-platform env var setting in npm scripts |
| `sharp` | ^0.35.4 | Icon raster generation (`generate-icons.ts`) |
| `png-to-ico` | ^3.0.2 | `.ico` generation for the Windows installer/app icon |
| `rcedit` | ^5.0.2 | Editing the packaged `.exe`'s resources (icon, version info) |

pnpm specifics: `pnpm-workspace.yaml` sets `nodeLinker: hoisted` so electron-builder sees a flat
`node_modules` tree, `supportedArchitectures` (`cpu: [current, arm64, x64]`) so an Apple Silicon
runner also installs the x64 native packages it needs to package the Intel build, and `allowBuilds` records which dependencies may run install scripts
(extend with `pnpm approve-builds <pkg>`; `koffi` and `electron-winstaller` are explicitly
denied because their scripts aren't needed). `verifyDepsBeforeRun: warn` stops `pnpm run` from
silently reinstalling after `package.json` changes without an explicit `pnpm install`, because
that reinstall replaces `node_modules/electron` out from under a currently-running app.
`minimumReleaseAge: 1440` is a supply-chain guard: pnpm refuses to install a package version
published less than 24 hours ago (Dependabot has its own separate 7-day cooldown in
`.github/dependabot.yml`); this setting is not to be removed, only temporarily excepted via
`minimumReleaseAgeExclude` for an urgent security fix. `trustPolicy: no-downgrade` refuses a version
published with weaker proof of origin than an earlier version of the same package, which is how a
stolen maintainer account usually shows; the exceptions, each an exact version, are in
`trustPolicyExclude`. `blockExoticSubdeps` keeps indirect packages from coming from git or a plain
URL. pnpm checks every lockfile entry against the age and trust rules on install, in CI too.

---

## 13. Assets and branding

| Path | Contents |
| --- | --- |
| `assets/icons/` | Source SVG/PNG icon plus every generated resolution (16 through 1024px; the 1024px `icon.png` is what electron-builder turns into the macOS `.icns`), the Windows `.ico`, and the macOS menu-bar `trayTemplate.png`/`@2x` (from `tray-template.svg`), regenerated by `pnpm run generate-icons` (`scripts/generate-icons.ts`, via `sharp` + `png-to-ico`); also holds third-party service icons (Google Calendar, Google Meet, Notion) used in the UI, and an `icons/services` subfolder |
| `assets/ffmpeg/` | Empty at rest (only a `README.md`); FFmpeg binaries are never committed (over GitHub's 100 MB limit and actively rejected by CI's repo-hygiene check). Windows: `ffmpeg.exe`/`ffprobe.exe` at the root, placed manually or by `release.yml`. macOS: `mac-arm64/` and `mac-x64/`; Linux: `linux-x64/`; both filled by `scripts/fetch-ffmpeg.ts` |
| `assets/installer.nsh` | Custom NSIS installer script logic (referenced by `electron-builder.yml`'s `nsis.include`) |
| `assets/entitlements.mac.plist` | macOS entitlements (JIT, library validation, audio input), applied under the hardened runtime: Developer ID builds, and the second smoke test of `mac-build` in CI |
| `renderer/assets/fonts/` and `extension/fonts/` | `DMSans-Variable.woff2` (OFL licensed, see accompanying `OFL.txt`), used identically in the app UI and the injected extension overlay so both match the design system in `DESIGN.md` |
| `docs/brand/` | Wordmark images (light/dark) used in `README.md` |
| `docs/screenshots/` | App screenshots (light/dark) used in `README.md` |
| `site/` | Static marketing site: `index.html`, `404.html` (served by GitHub Pages for any missing path, so its URLs are absolute), `og.html` (Open Graph preview), `pages/` (guide pages: a shared `_layout.html` and `_page.css` plus one HTML fragment per guide, built by `scripts/build-site-pages.ts`, which also writes the sitemap), `logos.svg` (every brand mark the site uses; the build copies into each page only the symbols it references, and writes each page's FAQ structured data from its visible FAQ), and a Google Search Console verification file, published to GitHub Pages by `.github/workflows/pages.yml` |

---

## 14. Security model

- **Renderer isolation**: `contextIsolation: true`, `nodeIntegration: false`. The renderer's
  only access to the OS/Node is the explicit, allowlisted `window.meetmind` surface described in
  section 3.2.
- **Local network bridge**: the WebSocket server binds to `127.0.0.1` only and accepts
  connections solely from a `chrome-extension://` origin. There is no additional
  authentication token exchanged, so any locally running process capable of spoofing that
  origin header (in practice, only the extension's own runtime does this reliably) is trusted;
  this is an accepted tradeoff for a purely local, single-user bridge.
- **Meeting detection** (Windows and Linux) reads only local state (the apps recording from a
  microphone, through the audio-session API and the mic consent registry on Windows PulseAudio
  on Linux or Core Audio on macOS, and visible window titles);
  nothing it reads leaves the machine or is stored beyond the detected meeting's title.
- **macOS code signing**: builds are ad-hoc signed only (`identity: "-"`, no hardened runtime,
  not notarized), so Gatekeeper asks the user to approve the app once (Privacy & Security →
  Open Anyway), privacy permissions don't survive updates, and the app never replaces itself
  (see section 9). `docs/MAC_SIGNING.md` describes how to turn on Developer ID signing. The runtime FFmpeg download is installed into `userData`, outside the app
  bundle, and is SHA-256 checked against pins in the source.
  The overlay window runs sandboxed with its own minimal preload, denies navigation and new
  windows, and can only start or stop a recording through main.
- **API keys, OAuth tokens and calendar links at rest**: stored via `electron-store` in a JSON file under the
  OS user profile, encrypted with Electron's `safeStorage` (`electron/utils/secrets.ts`): always on Windows (DPAPI),
  on Linux when there is a system keyring (GNOME Keyring or KWallet), and on macOS only if the user turns it on in
  Settings › System, because an ad-hoc signed app may be asked for the login password after every update. Otherwise
  they are plain text, and Settings says so. Encrypted values live under the `secrets` key; `getConfig()` and
  `setConfig()` hide the difference. Keys from older versions are encrypted at the first start, each checked by
  decrypting it before its plain copy goes. A value the system won't decrypt is kept and shown as locked, never
  overwritten. This protects a copied settings file, not against software running as the same user. The meetings
  database and recordings are not encrypted.
- **Custom protocols**: `meetmind://` is only registered as the default handler when the app is
  packaged, to avoid a dev build silently hijacking the protocol from the installed app.
  `meetmind-audio://` is scoped to session IDs resolved server-side against the sessions
  database; it does not accept an arbitrary file path from the renderer.
- **Supply chain (CI/CD)**: every third-party GitHub Action is pinned to a full 40-character
  commit SHA (never a tag or branch), with `permissions: contents: read` at the top of every
  workflow and elevated permissions granted only per-job with a comment explaining why. Workflows
  trigger on `pull_request` (never `pull_request_target` or `workflow_run` against PR code), so
  fork PRs run CI with a read-only token and no secrets. `${{ }}` expressions from event data
  (PR titles, branch names, labels) are never interpolated directly into `run:` scripts; they go
  through `env:` instead. Binaries a workflow downloads (gitleaks, the bundled FFmpeg builds) are
  checksum-verified. See `.github/workflows/*.yml` and the "CI/CD" section of `AGENTS.md` for the
  full ruleset.
- **Dependency hygiene**: `pnpm audit --prod --audit-level high` runs in CI; Dependabot opens
  grouped weekly minor/patch PRs and monthly action updates, each with a 7-day cooldown on top of
  pnpm's own 24-hour `minimumReleaseAge` and `trustPolicy: no-downgrade`; `.github/CODEOWNERS` requires maintainer review on
  workflow, dependency, build, and updater files specifically.

---

## 15. Build and packaging

- **Renderer**: Vite (`vite.config.ts`, `root: 'renderer'`) builds to `dist/renderer/`. The app
  version is injected into the renderer bundle at build time as a `__APP_VERSION__` global,
  read straight from `package.json` so the UI's displayed version can never drift from the
  packaged app's actual version. There are two HTML entries: `index.html` (the app) and
  `overlay.html` (the meeting overlay window).
- **Main process**: `pnpm run compile:electron` (`scripts/compile-electron.ts`) compiles `electron/` with `tsc` (`electron/tsconfig.build.json`, CommonJS, no bundler) into `dist/electron/`, which `package.json`'s `main` (`dist/electron/entry.js`) and electron-builder use; every dev and build script runs it first. `electron/utils/paths.ts` finds `dist/renderer` and `assets` from wherever the code runs (sources, `dist/electron`, inside the asar).
- **Extension**: `scripts/build-extension.ts` compiles the extension's scripts (`extension/tsconfig.build.json`; classic scripts, so no file imports or exports) into `dist/extension/`, copies the static files next to them, stamps the version into that copy of `manifest.json` and zips it into
  `dist/meetmind-extension.zip` (`pnpm run build:ext`).
- **Electron packaging** (`electron-builder.yml`): `appId: com.meetmind.app` (also the Windows
  AppUserModelId of the packaged app; unpackaged runs use `com.meetmind.app.dev` so their
  notifications can't rename the installed app to "Electron"), Windows NSIS
  installer (`x64` only), `signAndEditExecutable: false` (unsigned), custom installer/uninstaller
  icons, desktop and start-menu shortcuts created, an `afterPack` hook
  (`scripts/after-pack.js`: rcedit embeds the icon and version in the Windows exe; on Linux it
  marks the bundled ffmpeg/ffprobe executable, since `extraResources` keeps the staged files' mode), and the `meetmind://` protocol association declared via `protocols`.
  FFmpeg is pulled in as per-platform `extraResources` (`assets/ffmpeg/*.exe` on Windows,
  `assets/ffmpeg/mac-${arch}/` on macOS, `assets/ffmpeg/linux-${arch}/` on Linux -> `ffmpeg/` in
  the packaged app),
  explicitly excluded from the `asar` archive's `files` list (`!assets/ffmpeg/**`) since ffmpeg
  needs to run as a native subprocess, not live inside the packed archive. There is deliberately
  no `electronVersion`: electron-builder packages the Electron installed from the lockfile
  (`node_modules/electron`), so the shipped runtime always matches dev and the tests (a pin there
  drifted whenever Dependabot bumped `electron` in `package.json`). `asarUnpack` keeps `koffi` and its
  `@koromix/koffi-*` native binary outside the archive, since a `.node` file can't be loaded from
  inside it.
- **macOS packaging** (`mac:` in `electron-builder.yml`): `dmg` + `zip` targets for `arm64` and
  `x64` (`MeetMind-X.Y.Z-<arch>.dmg` to download, `MeetMind-X.Y.Z-<arch>-mac.zip` +
  `latest-mac.yml` for the update check; `${arch}` stays in the names because electron-updater
  picks the file by it), `minimumSystemVersion: 14.2` (system-audio capture needs the CoreAudio
  Tap API), icon from `assets/icons/icon.png`, ad-hoc `identity: "-"`, `hardenedRuntime: false`
  and `notarize: false` until there is a Developer ID, entitlements ready in
  `assets/entitlements.mac.plist`, and `extendInfo` adding `NSMicrophoneUsageDescription` and
  `NSAudioCaptureUsageDescription`. `pnpm run build:mac` builds both arches in one run so a single
  `latest-mac.yml` lists both; it must run on a Mac. `assets/installer.nsh` is Windows-only.
- **Linux packaging** (`linux:` and `deb:` in `electron-builder.yml`): `AppImage` + `deb` targets
  for `x64` (`MeetMind-X.Y.Z-x86_64.AppImage`, `MeetMind-X.Y.Z-amd64.deb`, and `latest-linux.yml`
  listing the AppImage for its self-update), executable `meetmind`, icon from
  `assets/icons/icon.png`, category `Office` (the top-level `protocols` adds
  `x-scheme-handler/meetmind` to the desktop entry for `meetmind://` links), and `syncDesktopName` so the installed `.desktop` file is named after
  `package.json`'s `desktopName` (`meetmind.desktop`, matching Electron's Wayland app_id and
  WM_CLASS). The `.deb` recommends `pulseaudio-utils` (`pactl`) and, from electron-builder, ships
  an AppArmor profile so Chromium's sandbox works on Ubuntu 24.04+. koffi's binaries are left out
  (nothing loads koffi on Linux). `pnpm run build:linux` must run on Linux; the `.deb` needs fpm,
  which electron-builder downloads.
- **Build must include `dist/renderer/**` in `build.files`**; since `dist/` is gitignored,
  omitting this would ship an installer whose window is blank (a documented, previously-hit
  failure mode, called out explicitly in `AGENTS.md`'s "Learned Workspace Facts").
- **Production build** (`pnpm run build`) requires `assets/ffmpeg/ffmpeg.exe` and
  `assets/ffmpeg/ffprobe.exe` to already exist locally (not committed), `pnpm run build:mac`
  needs `assets/ffmpeg/mac-<arch>/` and `pnpm run build:linux` needs `assets/ffmpeg/linux-x64/`;
  `pnpm run fetch-ffmpeg` stages any of them from the pins.
- **`pnpm run build:dir`** / **`pnpm run build:mac:dir`** / **`pnpm run build:linux:dir`**: production renderer build + an
  unpacked Electron app under `dist/desktop/`, for fast local iteration without building the full
  installer.
- **Smoke test**: a packaged app started with `--smoke` (`electron/smoke.ts`) uses a throwaway
  profile, opens no window, checks config + DB, finds and runs ffmpeg/ffprobe, encodes a 1 s Opus
  WebM and converts it with `convertWebmToWav`, loads koffi (not on Linux), on Linux reaches the
  audio server with `pactl` and records a second from the default output's monitor with the bundled
  FFmpeg (the fallback path; a missing `pactl` is reported, not failed), queries the permissions
  API and the meeting-detection backend (including the WASAPI audio sessions or PulseAudio
  streams, whose status it reports without failing, since a CI runner may have no audio service),
  shows the meeting overlay until its renderer acknowledges it, prints `MEETMIND_SMOKE {json}` and exits non-zero on any failure.
  `scripts/check-smoke.ts` reads that output in CI, fails the step unless every check passed,
  and writes a table of the checks to the job summary.

---

## 16. CI/CD (`.github/workflows/`)

All workflows share `.github/actions/setup` (pnpm from the `packageManager` field, Node 24,
`pnpm install --frozen-lockfile`).

- **`ci.yml`**: runs on every PR against `main` and every push to `main`; also a reusable
  workflow (`workflow_call`) invoked by `release.yml` as a required gate. Jobs: lint
  (`pnpm run lint`), test (`pnpm run test`), build the renderer and the extension;
  `windows-build` on `windows-latest` (tests, fetch the pinned FFmpeg, `build:dir`, `--smoke`);
  `mac-build` on `macos-latest` (tests, fetch the pinned arm64 FFmpeg, `build:mac:dir`,
  `codesign --verify`, Info.plist privacy keys, `--smoke`, and the zipped `.app` uploaded as a
  7-day artifact for testers, then re-signed with the hardened runtime and smoke-tested again, as
  Developer ID builds need it); `linux-build` on `ubuntu-latest` (tests, fetch the pinned Linux
  FFmpeg, `build:linux`, checks the bundled FFmpeg, `latest-linux.yml` and the `.deb`'s desktop
  entry, then lifts Ubuntu 24.04's AppArmor user-namespace restriction for the unpacked app's
  sandbox, starts Xvfb and a PulseAudio server with a null output, runs `--smoke` and the end-to-end test (section 17; its
  screenshots are uploaded if it fails), and uploads the
  AppImage as a 7-day artifact for testers); a `changes` job that skips those three builds on PRs
  touching only docs (a skipped job still satisfies a required check); a repo-hygiene job (rejects
  a committed npm/yarn lockfile, committed `.exe`/`.dll`/`.msi`/`.dylib`/`.so`/`.AppImage`/`.deb`
  or anything in `assets/ffmpeg/` but
  its README, a real `.env` file, or any file over 10 MB), a gitleaks secret scan (checksum-verified download) over the full git
  history, `pnpm audit --prod --audit-level high`, and a zizmor audit of the workflows
  themselves. No job has secrets, so all of it is safe on fork PRs. A new commit on a PR cancels
  that PR's run still in progress (`concurrency`, as in `pr-checks.yml` and `codeql.yml`). On a
  push to `main`, an `already-tested` job finds the merged PR through the API and skips every job
  except the dependency audit (new advisories need no file change) when the merged commit's file
  tree is identical to the PR's last commit and CI passed on that commit; anything else (the PR was
  behind `main`, no PR found, an API error) runs everything, and release gates (`release.yml` passes
  `always-run: true`, and grants the read scopes this job needs, since a called workflow can't
  exceed its caller's permissions), PRs and manual runs never skip. It runs no repository code and only has `actions`/`pull-requests`/`contents` read
  access. Reusing the PR's result adds no trust beyond what merging on its required checks
  already did: a PR can only fake a pass by changing `ci.yml`, which then reaches `main` with the
  identical tree it was tested with, after maintainer review (CODEOWNERS).
- **`release.yml`**: triggers on a push to `main` that touches `package.json` (i.e. a version
  bump). Calls `ci.yml` as a gate (`checks`); the three build jobs start alongside it, since
  they hold only a read-only token and no secrets, while `attest` and `publish` wait for it, so
  nothing is signed or released until CI passes. The `build` job builds the Windows installer with a
  read-only token and no dependency cache, bundling the pinned, checksum-verified FFmpeg
  (`scripts/fetch-ffmpeg.ts`), then smoke-tests the unpacked app. The `build-mac`
  job (`macos-latest`, same read-only/no-cache rules) fetches the pinned macOS FFmpeg for arm64
  and x64, runs `pnpm run build:mac`, verifies both apps' signatures and bundled FFmpeg and that
  `latest-mac.yml` lists both update zips, and smoke-tests the arm64 app. With the repository variable
  `MAC_SIGNING` set to `true` it signs and notarizes instead: the job then runs in the protected
  `mac-signing` environment, only its packaging step sees the secrets, a missing one fails the build,
  and `codesign`, `stapler` and `spctl` check the result (`docs/MAC_SIGNING.md`). The `build-linux` job
  (`ubuntu-latest`, same rules) fetches the pinned Linux FFmpeg, runs `pnpm run build:linux`,
  checks that `latest-linux.yml` lists the AppImage, and smoke-tests the unpacked app the way
  `ci.yml` does. An `attest` job, the
  only one with `attestations: write` and running no project code, signs
  SLSA build provenance (`actions/attest`, Sigstore) for the installer, both DMGs, the mac update
  zips, the AppImage, the `.deb` and the extension, so anyone can check a download with
  `gh attestation verify <file> --repo aslahtp/meetmind`. It signs the SHA-256 checksums each
  build job reports for the files it uploaded (`subject-checksums`), so it downloads nothing.
  A separate `publish` job, which waits for the attestations, the only one granted
  `contents: write`, runs no dependency code and no third-party actions, checks that every
  downloaded file matches an attested checksum and that no unattested one is present, and creates the GitHub
  release (Windows installer, both DMGs, the mac update zips, the AppImage and `.deb`,
  `latest.yml`, `latest-mac.yml`, `latest-linux.yml`, blockmaps and the extension) using the runner's own `gh` CLI. `pnpm run build` is always invoked with
  `--publish never`, so electron-builder itself never needs a publish token. A last `site` job
  calls `pages.yml` (granting it `pages: write` and `id-token: write` for the deploy) to rebuild
  the website once the release exists.
- **`pr-checks.yml`**: PR-only. Enforces that any PR changing code also bumps `package.json`'s
  `version` and adds a matching `## [X.Y.Z] - YYYY-MM-DD` heading to `CHANGELOG.md` (docs and
  `.github/` changes are exempt; a `skip-version-check` label overrides it for the rest). Also
  runs a dependency-review check that fails a PR adding a runtime dependency with a
  high-severity advisory.
- **`codeql.yml`**: CodeQL security analysis of the JavaScript and of the workflows themselves
  (`actions` language, alongside zizmor) on PRs, pushes to `main`, and weekly on a schedule.
- **`pages.yml`**: builds the website with `scripts/build-site.sh` and publishes it to GitHub
  Pages on pushes to `main` that touch `site/`, `llms.txt`, the brand assets or screenshots, and
  when `release.yml` calls it after publishing a release. It never runs on a version bump: the
  site links the newest published release (`SITE_VERSION`, read with `gh release view`), not
  `package.json`'s version, so its download links never point at installers that don't exist
  yet. `scripts/build-site-pages.ts` builds each guide in `site/pages/` into `/meetmind/<slug>/`
  and writes `sitemap.xml`, fills in each page's brand marks from `site/logos.svg` and its
  `FAQPage` structured data from its visible FAQ; the home page's `lastmod` is the last commit that changed
  `site/index.html` (a guide's, its own source), or the release date if later. `scripts/build-site-images.ts` (sharp) makes AVIF copies of the
  screenshots at 750, 1100 and 1500 px wide for the page's `<picture>` `srcset`s and shrinks
  the header wordmarks.
- **`.github/dependabot.yml`**: grouped weekly minor/patch dependency update PRs and monthly
  GitHub Actions updates (the workflows and the composite `.github/actions/setup`), each with a
  7-day cooldown.
- Every job sets `timeout-minutes` (smoke-test steps 3 minutes, the end-to-end step 8), so a hung build or app fails
  fast instead of running for GitHub's 6-hour default.
- **`.github/CODEOWNERS`**: requires maintainer review specifically for workflow files,
  dependency manifests, build config, and the auto-updater code.

---

## 17. Testing

`pnpm run test` runs Vitest (`vitest.config.ts`, Node environment) over `tests/**/*.test.{ts,tsx}`. Tests live in a separate `tests/` directory rather than beside the code they cover, specifically so electron-builder's packaged `files` list (which does not reference `tests/`)
never ships them in the installed app.

Current coverage is pure logic only:

| Test file | Covers |
| --- | --- |
| `tests/copyMarkdown.test.ts` | Notes JSON <-> Markdown round-tripping (`renderer/components/note/copyMarkdown.ts`) |
| `tests/platform.test.ts` | A meeting's platform from detection or its link, and finding detected meetings by platform in search (`renderer/lib/platform.ts`) |
| `tests/format.test.ts` | Formatting helpers (`renderer/lib/format.ts`), including file sizes |
| `tests/storageRules.test.ts` | Recording retention: periods, grouping the recordings folder, what cleanup and "Delete all" delete (meeting date vs file date, busy meetings kept) and the Settings › Storage copy (`electron/services/storage-rules.ts`, `renderer/lib/storage.ts`) |
| `tests/markdown.test.tsx` | Markdown rendering (`renderer/components/note/markdown.tsx`) |
| `tests/pdf-export.test.ts` | PDF file naming (`electron/services/pdf-export.ts`) |
| `tests/meetingFilters.test.ts` | Meetings filters and sorting (`renderer/lib/meetingFilters.ts`) |
| `tests/meetingSearch.test.ts` | Meeting search: stemming, concept map, typos, prefixes, phrases, ranking and snippets (`renderer/lib/meetingSearch.ts`) |
| `tests/meetingDetection.test.ts` | Meeting-detection rules: consent-key parsing, merging the two mic sources, meeting window titles (and Google Meet links rebuilt from a meeting code), Linux and macOS app ids, title-based app names, Safari and browsers without readable titles, and the detect/end/dismiss state machine (`electron/detection/meeting-rules.ts`) |
| `tests/autoLaunch.test.ts` | Launch at login on Windows, macOS and Linux: reading the state from `launchItems`, `--hidden`, macOS's `wasOpenedAtLogin`, respecting an entry disabled in Task Manager, removing leftover entries, dev mode, and the Linux XDG autostart entry (AppImage path, quoting, entries disabled in the desktop's settings) (`electron/services/auto-launch.ts`) |
| `tests/pulseParse.test.ts` | `pactl` output parsing (server and defaults, sources, recording streams), picking the monitor and microphone, and the PulseAudio FFmpeg arguments (`electron/audio/pulse-parse.ts`, `electron/audio/mixer.ts`) |
| `tests/updatePolicy.test.ts` | Update rules: check scheduling and retries, which installs can update themselves (`canSelfUpdate`), auto-install, idle detection and hidden relaunch (`electron/services/update-policy.ts`) |
| `tests/settingsForm.test.ts` | Settings dirty checks and saving only the changed fields (`renderer/lib/settingsForm.ts`) |
| `tests/notesPreview.test.ts` | Live notes preview: partial Markdown and JSON (`buildNotesPreview` in `electron/services/notes-normalize.ts`) and the throttled `onPreview` snapshots of `generateNotes`, including a fallback |
| `tests/meetingTitle.test.ts` | Which source titles name the meeting, how one replaces the LLM's title and prompts it, and how a recording's link, title and platform are filled from the detected meeting (`electron/services/meeting-title.ts`, `buildUserPrompt`) |
| `tests/ffmpeg-path.test.ts` | FFmpeg binary names and lookup order per OS/arch (`electron/audio/ffmpeg-path.ts`) and the per-OS silent-recording hints (`electron/audio/audio-hints.ts`) |
| `tests/macSupport.test.ts` | macOS capture strategies and the order a recording tries them in (`electron/audio/mac-capture.ts`), "Test system audio" verdicts (`renderer/lib/audioTest.ts`), and the shape of every pinned FFmpeg download and how each archive is unpacked (`electron/audio/ffmpeg-sources.ts`, `ffmpeg-fetch.ts`) |
| `tests/macPermissions.test.tsx` | Server-renders the macOS Permissions card (`renderer/components/settings/MacPermissions.tsx`) and the browser-meetings row (`MacBrowserMeetings.tsx`), which can't be seen in the Windows dev app |
| `tests/mainWindowLifecycle.test.ts` | Main window lifecycle (`electron/window/main-window-lifecycle.ts`): created on demand, retired in the tray (kept with unsaved edits), reload → new window → give up, the repair limit, stale events, and the health-check verdict and blank-capture test |
| `tests/notesSanitize.test.ts` | Type guards for notes and transcripts (`electron/services/notes-sanitize.ts`), and that wrongly typed notes render as the notes page and as Markdown |
| `tests/systemAudio.test.ts` | How system audio is requested per OS (`renderer/lib/systemAudio.ts`) |
| `tests/noiseGate.test.ts` | The microphone meter's noise gate (`renderer/lib/noiseGate.ts`): a steady background shows nothing, speech above it shows, also through long talking |
| `tests/errorBoundary.test.tsx` | The error boundary's fallback state and both recovery screens (`renderer/components/ErrorBoundary.tsx`) |

| `tests/speakers.test.ts` | Renaming speakers in the transcript and notes: whole labels only, swaps, shared names, undo, Markdown notes (`electron/services/speakers.ts`) |
| `tests/speakerRows.test.ts` | The rename dialog's rows, suggestions and changed names (`renderer/lib/speakers.ts`) |
| `tests/recordingPause.test.ts` | Recorded time, the pause list, reminders and where marks go, the same in main and renderer (`recording-pause.ts`, `transcript-pauses.ts`) |
| `tests/secrets.test.ts` | Encrypting credentials: migrating plain ones, locked values never overwritten (`electron/utils/secrets.ts`) |
| `tests/backup.test.ts` | Backup and restore: contents, passwords, damaged and unsafe files, cancelling, rolling back (`electron/services/backup*.ts`) |
| `tests/sessionsImport.test.ts` | Adding and replacing restored meetings in a real database file in one write (`importSessions()`) |
| `tests/databaseSafety.test.ts` | Spotting cut-off, empty, overwritten, locked and linked meetings files and leftover journals, and replacing other files whole (`open-database.ts`, `sessions.ts`, `atomic-file.ts`) |
| `tests/databaseCompat.test.ts` | Files written by `sql.js` open here and the other way round, with older columns and several scripts |
| `tests/databaseUnsaved.test.ts` | Changes that can't be written are kept, shown, retried and saved (`sessions.ts`) |
| `tests/databaseKill.test.ts` | Kills a process while it saves and checks what is left; `MEETMIND_KILLS=200` for a longer run |
| `tests/safetyCopy.test.ts` | The 30-day copy from before 4.27.1 (`safety-copy.ts`) |
| `tests/recovery.test.ts` | Choosing the backup to recover from and finding recordings without a meeting (`electron/db/recovery.ts`) |
| `tests/autoBackup.test.ts` | When automatic backups are made and deleted, the second copy, its password, and a missing folder (`electron/services/auto-backup*.ts`) |
| `tests/backupText.test.ts` | The backup and recovery wording, the schedule choices and the password check (`renderer/lib/backup.ts`) |
| `tests/calendarMatch.test.ts` | Matching a recording to a calendar event: link forms, time, overlaps, conflicting links (`electron/calendar/event-match.ts`) |
| `tests/calendarContext.test.ts` | Names from a guest list, cleaning a description, the snapshot and the prompt, with no address, link or number in it (`electron/calendar/event-context.ts`) |

**End-to-end test** (`pnpm run test:e2e`, `e2e/`, Linux): Vitest starts the built app, or the
packaged one named by `MEETMIND_E2E_APP`, through `playwright-core` with a throwaway profile. It
records a tone from PulseAudio, checks the matched calendar event and exactly what the notes model
was sent, renames speakers through the dialog, restarts the app, regenerates the notes and switches
the two settings. The calendar feed and the notes model are local servers, AssemblyAI is answered by
a patched `fetch` in the main process, and any other host is refused, so it needs no key and calls no
real service. `pause.e2e.ts` pauses a recording from the app and the overlay, `keys.e2e.ts` checks that no
key is left readable in the settings file with a private GNOME Keyring (`e2e/keyring.ts`) and that keys still
work without one, and `backup.e2e.ts` moves a backup between two copies of the app. `safety.e2e.ts` damages the meetings file and
checks the recovery, brings back an older version of a meeting and undoes it, and backs up to a folder that goes away. The files run side by side,
each with its own app. It needs a display (`xvfb-run`), PulseAudio, `dbus`, `gnome-keyring`, `libsecret-1-0`, and `compile:electron` + `vite build` first. Failure screenshots go to
`e2e/results/`.

The packaged app is additionally checked by its `--smoke` self-test in CI (section 15). There is
no maintainer Mac or Linux machine, so macOS and Linux behaviour beyond that (permission prompts,
actual system-audio capture, desktop integration) is verified by testers on real hardware, using
the CI artifacts and the in-app "Test system audio" check.

This suite does **not** cover the UI, IPC handlers, the recording state machine, or any of the
third-party API integrations. Per `AGENTS.md`, UI and main-process changes must additionally be
verified by running the app (`pnpm run dev`) and exercising the affected flow directly; passing
tests confirm the covered logic is correct, not that a given feature actually works end to end.

---

## 18. Known limitations

Tracked in detail in [`docs/KNOWN_ISSUES.md`](KNOWN_ISSUES.md); at the time of writing this
includes a Markdown round-trip bug where a fenced code block inside a list-based notes section
(Action Items, Participants, Notable Mentions, or a topic's Options Discussed/Open Questions)
gets flattened into extra list items on save, because the list-line parser in
`copyMarkdown.ts` does not track code-fence state independently of the section splitter that
does track it, and FFmpeg on Intel Macs, which stays at 9.0.2 because its publisher stops making
Intel builds in January 2027.

Structural limitations, by design rather than oversight:

- **macOS is a beta.** It needs macOS 14.2+, is ad-hoc signed (Gatekeeper approval once,
  permissions lost on every update, no in-app update install) and has no FFmpeg capture fallback.
  Meeting detection is new there and untested in real calls (see `docs/KNOWN_ISSUES.md`). Electron's macOS system-audio loopback is new, which is why
  the capture strategy is configurable and testable in Settings.
- **Linux is a beta.** x64 only (AppImage and `.deb`). Only the AppImage updates itself, and only
  the `.deb` registers `meetmind://` links without extra desktop integration. System audio needs
  PulseAudio or PipeWire with `pactl`. Browser meetings are detected only where window titles can
  be read (X11, or XWayland, which MeetMind uses whenever `DISPLAY` is set); on a Wayland-only
  session just the Zoom desktop app is detected. The tray needs AppIndicator support (GNOME needs
  the AppIndicator extension, which Ubuntu ships), and AppIndicator ignores clicks on the icon,
  so the tray menu is the way in.
- **Meeting detection sees titles, not URLs.** A browser only exposes its active tab's title,
  so the meeting URL is unknown, and a meeting is recognised by its tab title (`Meet - …`,
  `Zoom Meeting`, `… | Microsoft Teams`). Other call apps (Slack, Discord, Webex) are recorded
  fine but not detected.
- **No database migrations.** `sessions` table changes have so far been additive
  (`CREATE TABLE IF NOT EXISTS` plus new nullable columns); a genuinely breaking schema change
  would need a migration strategy that does not exist yet.
