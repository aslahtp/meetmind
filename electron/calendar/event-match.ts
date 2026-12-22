// Which calendar event a new recording belongs to. Pure rules (no Electron imports), so they're
// unit-testable: the event Record was pressed on, else the one with the same meeting link, else the
// only meeting on the calendar right now. When it isn't clear, nothing is matched.

import type { CalendarEvent, CalendarEventRef, CalendarMatch } from '../shared';
import { eventKey, eventTimeMs } from './calendar-events';

// People join a few minutes early, and by link alone up to half an hour before.
const EARLY_JOIN_MS = 5 * 60_000;
const LINK_LOOKAHEAD_MS = 30 * 60_000;

/** What is known about the recording's meeting. */
export interface RecordingMeeting {
  url?: string | null;
  platform?: string | null;
  /** The event Record was pressed on. */
  event?: CalendarEventRef | null;
}

export interface EventMatch {
  event: CalendarEvent;
  matchedBy: CalendarMatch;
}

function decode(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * One identity for the many links to the same meeting: `meet:abc-defg-hij`, `zoom:123456789`,
 * `teams:19:meeting_…`, or host and path for other services. '' when the link names no meeting.
 */
function meetingLinkKey(link: string | null | undefined): string {
  let url: URL;
  try {
    url = new URL(String(link || ''));
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '');
  const isHost = (domain: string) => host === domain || host.endsWith(`.${domain}`);

  if (host === 'meet.google.com') {
    const code = /^\/([a-z]{3}-?[a-z]{4}-?[a-z]{3})$/i.exec(path)?.[1].replace(/-/g, '').toLowerCase();
    if (code) return `meet:${code.slice(0, 3)}-${code.slice(3, 7)}-${code.slice(7)}`;
    return path.startsWith('/lookup/') ? `meet:${path.slice(1).toLowerCase()}` : '';
  }
  if (isHost('zoom.us') || isHost('zoom.com') || isHost('zoomgov.com')) {
    const id = /^\/(?:j|w|s|wc|wc\/join)\/(\d{8,})(?:\/|$)/.exec(path)?.[1];
    if (id) return `zoom:${id}`;
    const room = /^\/my\/([^/]+)$/.exec(path)?.[1];
    return room ? `zoom:my/${room.toLowerCase()}` : '';
  }
  if (isHost('teams.microsoft.com') || isHost('teams.live.com')) {
    const thread = /\/meetup-join\/([^/]+)/.exec(path)?.[1];
    if (thread) return `teams:${decode(thread)}`;
    const id = /\/meet\/([^/]+)/.exec(path)?.[1];
    return id ? `teams:meet/${id}` : '';
  }
  return path ? `${host}${path}` : '';
}

/** 'meet' | 'zoom' | 'teams' for a link key, '' for other services. */
function keyPlatform(key: string) {
  return /^(meet|zoom|teams):/.exec(key)?.[1] || '';
}

/** Which copy of one meeting to keep when it is in several calendars: the one that says more. */
function detail(event: CalendarEvent) {
  return (event.attendees?.length || 0) * 1000 + (event.description?.length || 0);
}

function matchEvent(events: CalendarEvent[], meeting: RecordingMeeting, now: number): EventMatch | null {
  if (meeting.event) {
    const wanted = eventKey(meeting.event);
    const event = events.find((e) => eventKey(e) === wanted);
    if (event) return { event, matchedBy: 'record' };
  }

  const timed = events
    .filter((e) => !e.isAllDay && !e.declined && eventTimeMs(e.end) > now)
    .map((event) => ({ event, start: eventTimeMs(event.start), link: meetingLinkKey(event.meetingLink) }));
  const link = meetingLinkKey(meeting.url);

  if (link) {
    const same = timed.filter((e) => e.link === link && e.start - LINK_LOOKAHEAD_MS <= now);
    // A room reused back to back: the meeting that began (or is about to) most recently.
    const current = same.filter((e) => e.start - EARLY_JOIN_MS <= now);
    const [best] = current.length
      ? current.sort((a, b) => b.start - a.start || detail(b.event) - detail(a.event))
      : same.sort((a, b) => a.start - b.start || detail(b.event) - detail(a.event));
    if (best) return { event: best.event, matchedBy: 'link' };
  }
  // The event Record was pressed on is gone; guessing another one by time could be wrong.
  if (meeting.event) return null;

  const platform = keyPlatform(link) || meeting.platform || '';
  const inProgress = timed.filter((e) => {
    if (e.start - EARLY_JOIN_MS > now) return false;
    // A focus block or a reminder isn't a meeting.
    if (!e.link && (e.event.attendeeCount || 0) < 2) return false;
    if (!e.link) return true;
    if (link) return false; // a different link, or it would have matched above
    return !platform || keyPlatform(e.link) === platform;
  });
  const distinct = new Map<string, CalendarEvent>();
  for (const { event, start, link: eventLink } of inProgress) {
    const key = eventLink ? `${eventLink}|${start}` : eventKey(event);
    const existing = distinct.get(key);
    if (!existing || detail(event) > detail(existing)) distinct.set(key, event);
  }
  return distinct.size === 1 ? { event: [...distinct.values()][0], matchedBy: 'time' } : null;
}

export { matchEvent, meetingLinkKey };
