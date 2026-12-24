import { describe, it, expect } from 'vitest';

import {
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
} from '../electron/detection/meeting-rules';
import type { DetectorEvent, TickInput } from '../electron/detection/meeting-rules';

const MEET_WINDOW = { exe: 'chrome.exe', title: 'Meet - abc-defg-hij - Camera or microphone recording - Google Chrome', bounds: { x: 0, y: 0, width: 1200, height: 800 } };
const OTHER_CHROME = { exe: 'chrome.exe', title: 'Inbox - Gmail - Google Chrome' };

// Runs ticks `stepMs` apart, returning the final state and every event emitted.
function run(ticks: TickInput[], { start = 0, stepMs = 1500, state = createDetectorState() } = {}) {
  const events: DetectorEvent[] = [];
  let now = start;
  for (const tick of ticks) {
    const result = reduceTick(state, { now, ...tick });
    state = result.state;
    events.push(...result.events);
    now += stepMs;
  }
  return { state, events, now };
}

describe('exeFromConsentKey', () => {
  it('takes the exe name from a NonPackaged key', () => {
    expect(exeFromConsentKey('C:#Program Files#Google#Chrome#Application#chrome.exe')).toBe('chrome.exe');
    expect(exeFromConsentKey('C:#Users#me#AppData#Roaming#Zoom#bin#Zoom.exe')).toBe('zoom.exe');
  });

  it('lowercases packaged family names as-is', () => {
    expect(exeFromConsentKey('MSTeams_8wekyb3d8bbwe')).toBe('msteams_8wekyb3d8bbwe');
  });
});

describe('mergeMicUsers', () => {
  it('lists audio-session apps first, then registry-only ones, without duplicates', () => {
    expect(mergeMicUsers(['Chrome.exe', 'zoom.exe'], ['chrome.exe', 'msteams_8wekyb3d8bbwe']))
      .toEqual(['chrome.exe', 'zoom.exe', 'msteams_8wekyb3d8bbwe']);
  });

  it('works with either source empty', () => {
    expect(mergeMicUsers([], ['chrome.exe'])).toEqual(['chrome.exe']);
    expect(mergeMicUsers(['chrome.exe'], [])).toEqual(['chrome.exe']);
    expect(mergeMicUsers()).toEqual([]);
  });

  it('lets a Meet call be detected when only the audio sessions see the browser', () => {
    const micExes = mergeMicUsers(['chrome.exe'], []);   // the registry has stopped updating
    const { events } = run(Array(DEBOUNCE_TICKS).fill({ micExes, windows: [MEET_WINDOW] }));
    expect(events).toHaveLength(1);
    expect(events[0].meeting.key).toBe('meet|chrome.exe');
  });
});

describe('browsersMissingFromRegistry', () => {
  it('lists browsers on the mic that the registry does not report', () => {
    expect(browsersMissingFromRegistry(['chrome.exe', 'zoom.exe', 'ffmpeg.exe'], [])).toEqual(['chrome.exe']);
  });

  it('is empty when the registry agrees', () => {
    expect(browsersMissingFromRegistry(['chrome.exe'], ['chrome.exe'])).toEqual([]);
  });
});

describe('cleanMeetingTitle', () => {
  it('strips the Meet prefix and browser suffixes', () => {
    expect(cleanMeetingTitle('Meet - abc-defg-hij - Google Chrome')).toBe('abc-defg-hij');
    expect(cleanMeetingTitle('Meet – Weekly sync - Camera or microphone recording - Google Chrome')).toBe('Weekly sync');
    expect(cleanMeetingTitle('Meet - Standup and 3 more pages - Personal - Microsoft\u200b Edge')).toBe('Standup');
  });

  it('strips the Teams suffix', () => {
    expect(cleanMeetingTitle('Design review | Microsoft Teams')).toBe('Design review');
  });
});

describe('matchMeetingWindow', () => {
  it('matches Google Meet tabs in any supported browser', () => {
    expect(matchMeetingWindow(MEET_WINDOW))
      .toEqual({ platform: 'meet', title: 'abc-defg-hij', url: 'https://meet.google.com/abc-defg-hij' });
    expect(matchMeetingWindow({ exe: 'msedge.exe', title: 'Meet – Weekly sync - Personal - Microsoft\u200b Edge' }))
      .toEqual({ platform: 'meet', title: 'Weekly sync' });
    expect(matchMeetingWindow({ exe: 'firefox.exe', title: 'Meet - abc-defg-hij — Mozilla Firefox' })?.platform).toBe('meet');
  });

  it('rebuilds the link only from a Google Meet code', () => {
    expect(matchMeetingWindow({ exe: 'firefox.exe', title: 'Meet - ABC-DEFG-HIJ — Mozilla Firefox' })?.url)
      .toBe('https://meet.google.com/abc-defg-hij');
    // A named meeting doesn't show its code, so there's no link to rebuild.
    expect(matchMeetingWindow({ exe: 'chrome.exe', title: 'Meet - Weekly sync - Google Chrome' })).not.toHaveProperty('url');
    // Something code-shaped on Zoom or Teams isn't a Meet code.
    expect(matchMeetingWindow({ exe: 'chrome.exe', title: 'abc-defg-hij | Microsoft Teams - Google Chrome' })).not.toHaveProperty('url');
  });

  it('matches Zoom and Teams in the browser', () => {
    expect(matchMeetingWindow({ exe: 'chrome.exe', title: 'Zoom Meeting - Google Chrome' })?.platform).toBe('zoom');
    expect(matchMeetingWindow({ exe: 'chrome.exe', title: 'Meeting with Priya | Microsoft Teams - Google Chrome' })?.platform).toBe('teams');
  });

  it('ignores ordinary pages and non-browser apps', () => {
    expect(matchMeetingWindow(OTHER_CHROME)).toBeNull();
    expect(matchMeetingWindow({ exe: 'chrome.exe', title: 'How to run a good meeting - Google Chrome' })).toBeNull();
    expect(matchMeetingWindow({ exe: 'code.exe', title: 'Meet - notes.md - Visual Studio Code' })).toBeNull();
  });

  it('matches the Zoom and Teams desktop meeting windows', () => {
    expect(matchMeetingWindow({ exe: 'Zoom.exe', title: 'Zoom Meeting' })?.platform).toBe('zoom');
    expect(matchMeetingWindow({ exe: 'ms-teams.exe', title: 'Design review | Microsoft Teams' }))
      .toEqual({ platform: 'teams', title: 'Design review' });
  });
});

describe('reduceTick', () => {
  const live = { micExes: ['chrome.exe'], windows: [MEET_WINDOW] };

  it('waits for consecutive positive ticks before detecting', () => {
    const one = run([live]);
    expect(one.events).toEqual([]);
    const two = run(Array(DEBOUNCE_TICKS).fill(live));
    expect(two.events).toHaveLength(1);
    expect(two.events[0]).toMatchObject({
      type: 'meeting-detected',
      meeting: { key: 'meet|chrome.exe', platform: 'meet', platformLabel: 'Google Meet', appLabel: 'Chrome', title: 'abc-defg-hij' },
    });
    expect(two.events[0].meeting.bounds).toEqual(MEET_WINDOW.bounds);
    expect(two.events[0].meeting.url).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('does not prompt when a browser uses the mic without a meeting tab', () => {
    const { events } = run(Array(5).fill({ micExes: ['chrome.exe'], windows: [OTHER_CHROME] }));
    expect(events).toEqual([]);
  });

  it('does not prompt for a meeting tab that is not using the mic', () => {
    const { events } = run(Array(5).fill({ micExes: [], windows: [MEET_WINDOW] }));
    expect(events).toEqual([]);
  });

  it('remembers a meeting tab after the user switches to another tab', () => {
    const switched = { micExes: ['chrome.exe'], windows: [OTHER_CHROME] };
    const { events } = run([{ micExes: [], windows: [MEET_WINDOW] }, switched, switched]);
    expect(events.map((e) => e.type)).toEqual(['meeting-detected']);
  });

  it('forgets a meeting tab after the title memory runs out', () => {
    const seen = run([{ micExes: [], windows: [MEET_WINDOW] }]);
    const later = run(Array(3).fill({ micExes: ['chrome.exe'], windows: [OTHER_CHROME] }), {
      start: TITLE_MEMORY_MS + 5000, state: seen.state,
    });
    expect(later.events).toEqual([]);
  });

  it('treats a desktop meeting app holding the mic as a meeting', () => {
    const { events } = run(Array(2).fill({ micExes: ['zoom.exe'], windows: [] }));
    expect(events[0]).toMatchObject({ type: 'meeting-detected', meeting: { platform: 'zoom', title: 'Zoom' } });
    const teams = run(Array(2).fill({ micExes: ['msteams_8wekyb3d8bbwe'], windows: [{ exe: 'ms-teams.exe', title: 'Sprint planning | Microsoft Teams' }] }));
    expect(teams.events[0].meeting).toMatchObject({ platform: 'teams', title: 'Sprint planning' });
  });

  it('ignores MeetMind itself holding the mic', () => {
    const { events } = run(Array(3).fill({ micExes: ['meetmind.exe'], windows: [], selfExe: 'MeetMind.exe' }));
    expect(events).toEqual([]);
  });

  it('reports the end once the mic has been released for the grace period', () => {
    const detected = run(Array(2).fill(live));
    const gone = { micExes: [], windows: [] };
    const early = run([gone], { start: detected.now, state: detected.state });
    expect(early.events).toEqual([]);
    const ended = run([gone], { start: detected.now + END_GRACE_MS, state: detected.state });
    expect(ended.events).toEqual([expect.objectContaining({ type: 'meeting-ended', meeting: expect.objectContaining({ key: 'meet|chrome.exe' }) })]);
    expect(ended.state.active).toBeNull();
  });

  it('does not re-prompt a dismissed meeting until it ends', () => {
    const detected = run(Array(2).fill(live));
    const dismissed = dismissMeeting(detected.state, 'meet|chrome.exe');
    const still = run(Array(4).fill(live), { start: detected.now, state: dismissed });
    expect(still.events).toEqual([]);

    // After it ends, the same app joining a new call prompts again.
    const ended = run([{ micExes: [], windows: [] }], { start: still.now + END_GRACE_MS, state: still.state });
    expect(ended.events.map((e) => e.type)).toEqual(['meeting-ended']);
    const again = run(Array(2).fill(live), { start: ended.now, state: ended.state });
    expect(again.events.map((e) => e.type)).toEqual(['meeting-detected']);
  });
});

describe('Linux', () => {
  it('folds the process names distros use onto one id per app', () => {
    expect(linuxAppId('google-chrome-stable')).toBe('chrome');
    expect(linuxAppId('Chromium-Browser')).toBe('chromium');
    expect(linuxAppId('firefox-esr')).toBe('firefox');
    expect(linuxAppId('zoom.real')).toBe('zoom');
    expect(linuxAppId('spotify')).toBe('spotify');
  });

  it('tells the browser or Zoom window from its title alone', () => {
    expect(appFromWindowTitle('Meet - abc-defg-hij - Camera or microphone recording - Google Chrome')).toBe('chrome');
    expect(appFromWindowTitle('Meet – abc-defg-hij — Mozilla Firefox')).toBe('firefox');
    expect(appFromWindowTitle('Inbox - Gmail - Chromium')).toBe('chromium');
    expect(appFromWindowTitle('Teams | Microsoft Teams - Personal - Microsoft\u200b Edge')).toBe('msedge');
    expect(appFromWindowTitle('Zoom Meeting')).toBe('zoom');
    expect(appFromWindowTitle('Terminal')).toBe('');
  });

  it('detects a Meet tab in Chrome once Chrome holds the mic', () => {
    const window = { exe: appFromWindowTitle(MEET_WINDOW.title), title: MEET_WINDOW.title, bounds: null };
    const { events } = run(Array(DEBOUNCE_TICKS).fill({ micExes: [linuxAppId('chrome')], windows: [window], selfExe: 'meetmind' }));
    expect(events).toHaveLength(1);
    expect(events[0].meeting).toMatchObject({ key: 'meet|chrome', platform: 'meet', appLabel: 'Chrome', title: 'abc-defg-hij' });
  });

  it('needs a meeting title for a browser, so Wayland (no window list) only detects native apps', () => {
    const browser = run(Array(DEBOUNCE_TICKS + 1).fill({ micExes: ['firefox'], windows: [] }));
    expect(browser.events).toEqual([]);
    const zoom = run(Array(DEBOUNCE_TICKS).fill({ micExes: ['zoom'], windows: [] }));
    expect(zoom.events.map((e) => e.meeting.key)).toEqual(['zoom|zoom']);
  });

  it('ignores MeetMind itself on the mic', () => {
    expect(run(Array(DEBOUNCE_TICKS + 1).fill({ micExes: ['meetmind', 'zoom'], selfExe: 'meetmind', windows: [] })).events).toHaveLength(1);
    expect(run(Array(DEBOUNCE_TICKS + 1).fill({ micExes: ['meetmind'], selfExe: 'meetmind', windows: [] })).events).toEqual([]);
  });
});

describe('macOS', () => {
  it('folds each app’s bundle ids, helpers and beta channels onto one id', () => {
    const cases: Array<[string, string]> = [
      ['com.google.Chrome', 'chrome'],
      ['com.google.Chrome.helper', 'chrome'],
      ['com.google.Chrome.beta.helper', 'chrome'],
      ['org.chromium.Chromium.helper', 'chromium'],
      ['com.microsoft.edgemac.helper', 'msedge'],
      ['com.brave.Browser.helper', 'brave'],
      ['company.thebrowser.Browser.helper', 'arc'],
      ['org.mozilla.firefox', 'firefox'],
      ['com.operasoftware.Opera.helper', 'opera'],
      ['com.vivaldi.Vivaldi', 'vivaldi'],
      ['com.apple.WebKit.GPU', 'safari'],
      ['us.zoom.xos', 'zoom'],
      ['com.microsoft.teams2', 'teams'],
      ['com.microsoft.teams2.modulehost', 'teams'],
    ];
    for (const [bundleId, id] of cases) {
      expect(macAppId(bundleId), bundleId).toBe(id);
      expect(isMeetingCapable(id), id).toBe(true);
    }
  });

  it('leaves other apps alone, including ones whose id only starts the same', () => {
    expect(macAppId('com.spotify.client')).toBe('com.spotify.client');
    expect(macAppId('com.google.ChromeRemoteDesktop')).toBe('com.google.chromeremotedesktop');
    expect(isMeetingCapable(macAppId('com.apple.VoiceMemos'))).toBe(false);
    expect(macAppId('')).toBe('');
    expect(macAppId(null)).toBe('');
  });

  it('maps window owners onto the same ids', () => {
    expect(['Google Chrome', 'Google Chrome Beta', 'Microsoft Edge', 'Brave Browser', 'Arc', 'Firefox', 'Opera', 'Vivaldi', 'Safari', 'Chromium', 'zoom.us', 'Microsoft Teams', 'Microsoft Teams (work or school)'].map(macWindowApp))
      .toEqual(['chrome', 'chrome', 'msedge', 'brave', 'arc', 'firefox', 'opera', 'vivaldi', 'safari', 'chromium', 'zoom', 'teams', 'teams']);
    expect(['Notes', 'Archive Utility', 'Finder', '', undefined].map(macWindowApp)).toEqual(['', '', '', '', '']);
  });

  const detect = (micIds: string[], windows: Array<{ owner: string; title: string }>) => run(Array(DEBOUNCE_TICKS + 1).fill({
    micExes: micIds.map(macAppId),
    windows: windows.map((w) => ({ exe: macWindowApp(w.owner), title: w.title, bounds: null })),
    selfExe: 'MeetMind',
  })).events;

  it('detects a Meet tab in Chrome and in Safari, whose titles carry no browser name', () => {
    expect(detect(['com.google.Chrome.helper'], [{ owner: 'Google Chrome', title: 'Meet - abc-defg-hij - Google Chrome' }])[0].meeting)
      .toMatchObject({ key: 'meet|chrome', appLabel: 'Chrome', url: 'https://meet.google.com/abc-defg-hij' });
    expect(detect(['com.apple.WebKit.GPU'], [{ owner: 'Safari', title: 'Meet - abc-defg-hij' }])[0].meeting)
      .toMatchObject({ key: 'meet|safari', appLabel: 'Safari', title: 'abc-defg-hij' });
  });

  it('stays quiet for WebKit without a Safari meeting window, and for any browser without titles', () => {
    expect(detect(['com.apple.WebKit.GPU'], [{ owner: 'Safari', title: 'Dictation help' }])).toEqual([]);
    expect(detect(['com.apple.WebKit.GPU'], [{ owner: 'Google Chrome', title: 'Meet - abc-defg-hij' }])).toEqual([]);
    expect(detect(['com.google.Chrome.helper'], [])).toEqual([]);
  });

  it('detects the Zoom and Teams apps without any window titles', () => {
    expect(detect(['us.zoom.xos'], []).map((e) => e.meeting.key)).toEqual(['zoom|zoom']);
    expect(detect(['com.microsoft.teams2.helper'], []).map((e) => e.meeting.key)).toEqual(['teams|teams']);
    expect(detect(['com.microsoft.teams2'], [{ owner: 'Microsoft Teams', title: 'Design review | Microsoft Teams' }])[0].meeting.title)
      .toBe('Design review');
  });
});
