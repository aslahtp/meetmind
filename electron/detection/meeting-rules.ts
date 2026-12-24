// Pure meeting-detection rules: which apps count as meeting apps, how their window titles look,
// and the per-tick state machine that turns "who has the mic + which windows are open" into
// meeting-detected / meeting-ended events. No electron or native imports, so it's unit-testable.

import type { Bounds, DetectedMeeting } from '../shared/overlay';
import type { MeetingPlatform } from '../shared/session';

/** A visible top-level window, as the backends list it. `exe` is the app id (an exe name, or a Linux or macOS app id). */
interface WindowInfo {
  exe: string;
  title: string;
  bounds?: Bounds | null;
}

/** What `matchMeetingWindow` reads off a window. */
interface WindowQuery {
  exe?: string | null;
  title?: string | null;
}

/** A window that looks like a meeting; `url` only when the title held a Google Meet code. */
interface MeetingWindowMatch {
  platform: MeetingPlatform;
  title: string;
  url?: string;
}

/** A browser's last meeting-looking window, kept for TITLE_MEMORY_MS. */
interface RecentWindow extends MeetingWindowMatch {
  bounds: Bounds | null;
  seenAt: number;
}

/** The meeting currently considered live. */
interface ActiveMeeting extends DetectedMeeting {
  lastSeenAt: number;
}

interface DetectorState {
  /** Browser exe → its last meeting window. */
  recent: Record<string, RecentWindow>;
  pendingKey: string | null;
  pendingTicks: number;
  active: ActiveMeeting | null;
  /** Keys the user said "Not now" to; cleared when that meeting ends. */
  dismissed: string[];
}

/** Apps on the mic from each source (the shape the backends' `readMicUsers()` returns). */
interface MicUsers {
  /** Active audio-session owners: exe names on Windows, `linuxAppId()`s on Linux, `macAppId()`s on macOS. */
  sessions: string[];
  /** Consent-registry ids (Windows only; empty elsewhere). */
  registry: string[];
  /** Set when the audio-session source failed. */
  sessionsError: string | null;
}

interface TickInput {
  micExes?: readonly string[];
  windows?: readonly WindowInfo[];
  now?: number;
  selfExe?: string;
}

interface DetectorEvent {
  type: 'meeting-detected' | 'meeting-ended';
  meeting: DetectedMeeting;
}

interface TickResult {
  state: DetectorState;
  events: DetectorEvent[];
}

const PLATFORMS: Record<MeetingPlatform, string> = {
  meet: 'Google Meet',
  zoom: 'Zoom',
  teams: 'Microsoft Teams',
};

// Windows exe names, then the ids Linux (linuxAppId(), appFromWindowTitle()) and macOS (macAppId(),
// macWindowApp()) use.
const BROWSERS: Record<string, string> = {
  'chrome.exe': 'Chrome',
  'msedge.exe': 'Edge',
  'brave.exe': 'Brave',
  'firefox.exe': 'Firefox',
  'opera.exe': 'Opera',
  'vivaldi.exe': 'Vivaldi',
  'arc.exe': 'Arc',
  chrome: 'Chrome',
  chromium: 'Chromium',
  msedge: 'Edge',
  brave: 'Brave',
  firefox: 'Firefox',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  arc: 'Arc',
  safari: 'Safari',
};

// Desktop meeting apps: holding the mic is enough to count as a call. Keys are what the mic
// consent registry reports — an exe name for win32 apps, a package family name for packaged ones —
// or a linuxAppId() or macAppId(). Microsoft has no Teams app for Linux; teams-for-linux is the
// community one.
const NATIVE_APPS: Record<string, { platform: MeetingPlatform; label: string; windowExe?: string }> = {
  'zoom.exe': { platform: 'zoom', label: 'Zoom app' },
  'ms-teams.exe': { platform: 'teams', label: 'Teams app' },
  'teams.exe': { platform: 'teams', label: 'Teams app' },
  'msteams_8wekyb3d8bbwe': { platform: 'teams', label: 'Teams app', windowExe: 'ms-teams.exe' },
  zoom: { platform: 'zoom', label: 'Zoom app' },
  'teams-for-linux': { platform: 'teams', label: 'Teams app' },
  teams: { platform: 'teams', label: 'Teams app' },
};

// Linux: process names PulseAudio/PipeWire reports for apps on the mic, folded onto one id per
// app (distros and packages name the same browser differently).
const LINUX_APP_IDS: Record<string, string> = {
  'google-chrome': 'chrome',
  'google-chrome-stable': 'chrome',
  chrome: 'chrome',
  chromium: 'chromium',
  'chromium-browser': 'chromium',
  msedge: 'msedge',
  'microsoft-edge': 'msedge',
  'microsoft-edge-stable': 'msedge',
  brave: 'brave',
  'brave-browser': 'brave',
  firefox: 'firefox',
  'firefox-bin': 'firefox',
  'firefox-esr': 'firefox',
  opera: 'opera',
  vivaldi: 'vivaldi',
  'vivaldi-bin': 'vivaldi',
  zoom: 'zoom',
  'zoom.real': 'zoom',
  zoomlauncher: 'zoom',
  'teams-for-linux': 'teams-for-linux',
};

// Linux window titles end with the browser's name; this maps it onto the ids above.
const LINUX_TITLE_APPS: Array<[RegExp, string]> = [
  [/\s[-–—]\s+Google Chrome$/i, 'chrome'],
  [/\s[-–—]\s+Chromium$/i, 'chromium'],
  [/\s[-–—]\s+Microsoft.?Edge$/i, 'msedge'],
  [/\s[-–—]\s+Brave$/i, 'brave'],
  [/\s[-–—]\s+Mozilla Firefox$/i, 'firefox'],
  [/\s[-–—]\s+Opera$/i, 'opera'],
  [/\s[-–—]\s+Vivaldi$/i, 'vivaldi'],
];

// macOS: bundle ids Core Audio reports for apps on the mic, folded onto the ids above. An entry
// also covers the bundle ids under it: browsers and Teams capture audio in a helper process
// (com.google.Chrome.helper), and beta channels add a suffix (com.google.Chrome.beta).
const MAC_BUNDLE_IDS: Array<[string, string]> = [
  ['com.google.chrome', 'chrome'],
  ['org.chromium.chromium', 'chromium'],
  ['com.microsoft.edgemac', 'msedge'],
  ['com.brave.browser', 'brave'],
  ['company.thebrowser.browser', 'arc'],
  ['org.mozilla', 'firefox'],
  ['com.operasoftware', 'opera'],
  ['com.vivaldi.vivaldi', 'vivaldi'],
  ['com.apple.safari', 'safari'],
  // Safari records in WebKit's shared GPU process, as other apps showing web pages do. Counting it
  // as Safari is safe: a browser only counts once one of its own windows shows a meeting title.
  ['com.apple.webkit', 'safari'],
  ['us.zoom', 'zoom'],
  ['com.microsoft.teams2', 'teams'],
  ['com.microsoft.teams', 'teams'],
];

// macOS: the app name a window belongs to (kCGWindowOwnerName), beta channels included.
const MAC_WINDOW_OWNERS: Array<[RegExp, string]> = [
  [/^Google Chrome\b/i, 'chrome'],
  [/^Chromium$/i, 'chromium'],
  [/^Microsoft Edge\b/i, 'msedge'],
  [/^Brave Browser\b/i, 'brave'],
  [/^Arc$/i, 'arc'],
  [/^Firefox\b/i, 'firefox'],
  [/^Opera\b/i, 'opera'],
  [/^Vivaldi\b/i, 'vivaldi'],
  [/^Safari\b/i, 'safari'],
  [/^zoom(?:\.us)?$/i, 'zoom'],
  [/^(?:Microsoft Teams|MSTeams)\b/i, 'teams'],
];

const DEBOUNCE_TICKS = 2;               // consecutive positive polls before prompting
const TITLE_MEMORY_MS = 2 * 60 * 1000;  // a browser keeps a meeting this long after its tab loses focus
const END_GRACE_MS = 15 * 1000;         // mic released / title gone this long before "ended"

// Browsers append these after the page title, e.g. "Meet - abc-defg-hij - Camera or microphone
// recording - Google Chrome" or "… and 3 more pages - Personal - Microsoft Edge".
const TITLE_SUFFIX = /\s+[-–—]\s+(?:Camera or microphone recording|Camera recording|Microphone recording|Audio playing|Network error|Google Chrome|Chromium|Microsoft.?Edge|Brave|Mozilla Firefox|Opera|Vivaldi|Arc|Personal|Work)\b.*$/i;
const MORE_PAGES = /\s+and \d+ more pages?$/i;

const MEET_TITLE = /^(?:Google )?Meet\s*[-–—:]\s*|\bmeet\.google\.com\b/i;
const ZOOM_TITLE = /^Zoom (?:Meeting|Webinar|Workplace)\b/i;
// An untitled Google Meet tab shows its code ("Meet - abc-defg-hij"), which is enough to rebuild
// the meeting's link, as the extension saves it.
const MEET_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i;
const TEAMS_TITLE = /\|\s*Microsoft Teams\b|^Microsoft Teams\b/i;

// "C:#Program Files#Google#Chrome#Application#chrome.exe" -> "chrome.exe";
// packaged keys ("MSTeams_8wekyb3d8bbwe") are returned lowercased as-is.
function exeFromConsentKey(name: unknown): string {
  const parts = String(name || '').split('#');
  return parts[parts.length - 1].toLowerCase();
}

/** Linux: the app id for a process name from PulseAudio/PipeWire (see LINUX_APP_IDS). */
function linuxAppId(binary: unknown): string {
  const name = String(binary || '').toLowerCase();
  return LINUX_APP_IDS[name] || name;
}

/**
 * Linux: which app a window belongs to, from its title alone (Electron lists windows without
 * their process): a browser by its title suffix, a Zoom meeting window as the Zoom app, and ''
 * when it can't tell.
 */
function appFromWindowTitle(title: unknown): string {
  const raw = String(title || '').replace(/[\u200b\u200e\u200f]/g, '');
  const hit = LINUX_TITLE_APPS.find(([re]) => re.test(raw));
  if (hit) return hit[1];
  if (ZOOM_TITLE.test(raw)) return 'zoom';
  return '';
}

/** macOS: the app id for a bundle id Core Audio reports (see MAC_BUNDLE_IDS), else that id in lower case. */
function macAppId(bundleId: unknown): string {
  const id = String(bundleId || '').toLowerCase();
  const hit = MAC_BUNDLE_IDS.find(([prefix]) => id === prefix || id.startsWith(`${prefix}.`));
  return hit ? hit[1] : id;
}

/** macOS: the app id for a window owner's name (see MAC_WINDOW_OWNERS), or '' for any other app. */
function macWindowApp(ownerName: unknown): string {
  const name = String(ownerName || '').replace(/[\u200b\u200e\u200f]/g, '').trim();
  return MAC_WINDOW_OWNERS.find(([re]) => re.test(name))?.[1] || '';
}

/** Whether an app on the mic can be in a meeting MeetMind detects: a supported browser or meeting app. */
function isMeetingCapable(id: string): boolean {
  return !!(BROWSERS[id] || NATIVE_APPS[id]);
}

// One list of apps holding the mic from both sources: active WASAPI capture sessions (exe names)
// first, then any consent-registry ids they didn't report. Sessions lead so the same app keeps the
// same id, and so the same meeting key, from tick to tick.
function mergeMicUsers(sessions: readonly string[] = [], registry: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const id of [...sessions, ...registry]) {
    const key = String(id || '').toLowerCase();
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

// Browsers the audio sessions show on the mic but the consent registry doesn't: a sign Windows has
// stopped updating the registry, which browser detection used to depend on.
function browsersMissingFromRegistry(sessions: readonly string[] = [], registry: readonly string[] = []): string[] {
  const reg = registry.map((id) => String(id).toLowerCase());
  return sessions.map((id) => String(id).toLowerCase()).filter((id) => BROWSERS[id] && !reg.includes(id));
}

function cleanMeetingTitle(title: unknown): string {
  let t = String(title || '').replace(/[\u200b\u200e\u200f]/g, '');
  t = t.replace(TITLE_SUFFIX, '').replace(MORE_PAGES, '');
  t = t.replace(/^(?:Google )?Meet\s*[-–—:]\s*/i, '');
  t = t.replace(/\s*\|\s*Microsoft Teams$/i, '');
  return t.trim();
}

// Returns { platform, title } when a window looks like a meeting, else null; plus `url` when the
// title holds a Google Meet code.
function matchMeetingWindow({ exe, title }: WindowQuery): MeetingWindowMatch | null {
  const app = String(exe || '').toLowerCase();
  const raw = String(title || '');
  if (!raw) return null;

  if (BROWSERS[app]) {
    let platform: MeetingPlatform | null = null;
    if (MEET_TITLE.test(raw)) platform = 'meet';
    else if (ZOOM_TITLE.test(raw)) platform = 'zoom';
    else if (TEAMS_TITLE.test(raw)) platform = 'teams';
    if (!platform) return null;
    const cleaned = cleanMeetingTitle(raw);
    const title = cleaned === 'meet.google.com' ? '' : cleaned;
    if (platform === 'meet' && MEET_CODE.test(title)) {
      return { platform, title, url: `https://meet.google.com/${title.toLowerCase()}` };
    }
    return { platform, title };
  }

  const native = Object.entries(NATIVE_APPS)
    .find(([id, n]) => id === app || n.windowExe === app)?.[1];
  if (native && (ZOOM_TITLE.test(raw) || TEAMS_TITLE.test(raw))) {
    return { platform: native.platform, title: cleanMeetingTitle(raw) };
  }
  return null;
}

function createDetectorState(): DetectorState {
  return {
    recent: {},        // browser exe -> { platform, title, bounds, seenAt }
    pendingKey: null,
    pendingTicks: 0,
    active: null,      // the meeting currently considered live
    dismissed: [],     // keys the user said "Not now" to; cleared when that meeting ends
  };
}

function toMeeting(
  key: string,
  platform: MeetingPlatform,
  appLabel: string,
  title: string | undefined,
  bounds: Bounds | null | undefined,
  url: string | undefined,
): DetectedMeeting {
  return {
    key,
    platform,
    platformLabel: PLATFORMS[platform],
    appLabel,
    title: title || PLATFORMS[platform],
    bounds: bounds || null,
    // The meeting's link when the window showed it (a Google Meet code), else ''.
    url: url || '',
  };
}

// The meeting the current tick points at, or null.
function findCandidate(
  state: DetectorState,
  micExes: readonly string[],
  windows: readonly WindowInfo[],
  now: number,
): DetectedMeeting | null {
  for (const id of micExes) {
    const native = NATIVE_APPS[id];
    if (native) {
      const windowExe = native.windowExe || id;
      const own = windows.filter((w) => String(w.exe).toLowerCase() === windowExe);
      const match = own.map((w) => ({ w, m: matchMeetingWindow(w) })).find((x): x is { w: WindowInfo; m: MeetingWindowMatch } => !!x.m);
      return toMeeting(`${native.platform}|${id}`, native.platform, native.label,
        match?.m.title, (match?.w || own[0])?.bounds, match?.m.url);
    }
    if (BROWSERS[id]) {
      const seen = state.recent[id];
      if (seen && now - seen.seenAt <= TITLE_MEMORY_MS) {
        return toMeeting(`${seen.platform}|${id}`, seen.platform, BROWSERS[id], seen.title, seen.bounds, seen.url);
      }
    }
  }
  return null;
}

// One poll. `micExes` are the apps currently holding the mic (see mergeMicUsers),
// `windows` are visible top-level windows as { exe, title, bounds }. Returns the next state and
// the events to act on: { type: 'meeting-detected' | 'meeting-ended', meeting }.
function reduceTick(
  prev: DetectorState,
  { micExes = [], windows = [], now = Date.now(), selfExe = '' }: TickInput,
): TickResult {
  const state: DetectorState = { ...prev, recent: { ...prev.recent }, dismissed: [...prev.dismissed] };
  const events: DetectorEvent[] = [];
  const self = String(selfExe).toLowerCase();
  const mic = micExes.map((e) => String(e).toLowerCase()).filter((e) => e && e !== self);

  for (const w of windows) {
    const exe = String(w.exe || '').toLowerCase();
    if (!BROWSERS[exe]) continue;
    const m = matchMeetingWindow({ exe, title: w.title });
    if (m) state.recent[exe] = { ...m, bounds: w.bounds || null, seenAt: now };
  }
  for (const [exe, seen] of Object.entries(state.recent)) {
    if (now - seen.seenAt > TITLE_MEMORY_MS) delete state.recent[exe];
  }

  const candidate = findCandidate(state, mic, windows, now);

  if (state.active) {
    if (candidate && candidate.key === state.active.key) {
      state.active = { ...state.active, ...candidate, lastSeenAt: now };
    } else if (now - state.active.lastSeenAt >= END_GRACE_MS) {
      const { lastSeenAt: _lastSeenAt, ...meeting } = state.active;
      events.push({ type: 'meeting-ended', meeting });
      state.dismissed = state.dismissed.filter((k) => k !== meeting.key);
      state.active = null;
    }
    state.pendingKey = null;
    state.pendingTicks = 0;
    return { state, events };
  }

  if (!candidate) {
    state.pendingKey = null;
    state.pendingTicks = 0;
    return { state, events };
  }

  state.pendingTicks = candidate.key === state.pendingKey ? state.pendingTicks + 1 : 1;
  state.pendingKey = candidate.key;
  if (state.pendingTicks >= DEBOUNCE_TICKS) {
    state.active = { ...candidate, lastSeenAt: now };
    state.pendingKey = null;
    state.pendingTicks = 0;
    if (!state.dismissed.includes(candidate.key)) {
      events.push({ type: 'meeting-detected', meeting: candidate });
    }
  }
  return { state, events };
}

function dismissMeeting(state: DetectorState, key: string | null | undefined): DetectorState {
  if (!key || state.dismissed.includes(key)) return state;
  return { ...state, dismissed: [...state.dismissed, key] };
}

export type {
  WindowInfo,
  MicUsers,
  MeetingWindowMatch,
  RecentWindow,
  ActiveMeeting,
  DetectorState,
  TickInput,
  DetectorEvent,
  TickResult,
};
export {
  PLATFORMS,
  BROWSERS,
  NATIVE_APPS,
  DEBOUNCE_TICKS,
  TITLE_MEMORY_MS,
  END_GRACE_MS,
  exeFromConsentKey,
  linuxAppId,
  appFromWindowTitle,
  macAppId,
  macWindowApp,
  isMeetingCapable,
  mergeMicUsers,
  browsersMissingFromRegistry,
  cleanMeetingTitle,
  matchMeetingWindow,
  createDetectorState,
  reduceTick,
  dismissMeeting,
};
