import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../electron/shared';
import { matchEvent, meetingLinkKey } from '../electron/calendar/event-match';

const NOW = Date.UTC(2026, 11, 22, 10, 0);
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const MEET = 'https://meet.google.com/abc-defg-hij';
const ZOOM = 'https://us02web.zoom.us/j/81234567890?pwd=x';

function event(title: string, start: number, end: number, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: title, uid: title, title, start: at(start), end: at(end), isAllDay: false, location: '', description: '',
    attendeeCount: 3, sourceId: 's', sourceName: 'Work', sourceType: 'ics', ...extra,
  };
}

describe('meetingLinkKey', () => {
  it('gives every link to one meeting the same key', () => {
    expect(meetingLinkKey('https://meet.google.com/abc-defg-hij?authuser=1')).toBe('meet:abc-defg-hij');
    expect(meetingLinkKey('https://meet.google.com/ABCDEFGHIJ')).toBe('meet:abc-defg-hij');
    for (const link of [ZOOM, 'https://zoom.us/wc/81234567890/join', 'https://app.zoom.us/wc/join/81234567890', 'https://acme.zoom.us/s/81234567890#success']) {
      expect(meetingLinkKey(link)).toBe('zoom:81234567890');
    }
    expect(meetingLinkKey('https://teams.microsoft.com/l/meetup-join/19%3ameeting_Ab%40thread.v2/0?context=1'))
      .toBe(meetingLinkKey('https://teams.microsoft.com/l/meetup-join/19:meeting_Ab@thread.v2/0'));
    expect(meetingLinkKey('https://teams.live.com/meet/9312345?p=abc')).toBe('teams:meet/9312345');
    expect(meetingLinkKey('https://whereby.com/acme/?x=1')).toBe('whereby.com/acme');
  });

  it('is empty for pages that are no meeting', () => {
    for (const link of ['', null, 'nonsense', 'https://meet.google.com/', 'https://zoom.us/profile', 'javascript:alert(1)', 'https://evil.example']) {
      expect(meetingLinkKey(link)).toBe('');
    }
  });
});

describe('matchEvent', () => {
  it('takes the event Record was pressed on, even among overlapping ones', () => {
    const events = [event('A', -10, 20, { meetingLink: MEET }), event('B', -10, 20)];
    expect(matchEvent(events, { url: MEET, event: events[1] }, NOW)).toMatchObject({ event: { title: 'B' }, matchedBy: 'record' });
  });

  it('never guesses by time when that event is gone', () => {
    const gone = event('Gone', -10, 20);
    expect(matchEvent([event('Other', -10, 20)], { event: gone }, NOW)).toBeNull();
    expect(matchEvent([event('Moved', -5, 20, { meetingLink: MEET })], { url: MEET, event: gone }, NOW)?.matchedBy).toBe('link');
  });

  it('matches by link up to half an hour early', () => {
    const events = [event('Soon', 25, 60, { meetingLink: `${MEET}?hs=1` }), event('Now', -10, 20)];
    expect(matchEvent(events, { url: MEET }, NOW)).toMatchObject({ event: { title: 'Soon' }, matchedBy: 'link' });
    expect(matchEvent([event('Later', 45, 60, { meetingLink: MEET })], { url: MEET }, NOW)).toBeNull();
  });

  it('picks the right slot of a room used back to back', () => {
    const events = [event('First', -58, 2, { meetingLink: ZOOM }), event('Second', 2, 60, { meetingLink: ZOOM })];
    expect(matchEvent(events, { url: ZOOM }, NOW)?.event.title).toBe('Second');
    const midway = [event('First', -35, 25, { meetingLink: ZOOM }), event('Second', 25, 60, { meetingLink: ZOOM })];
    expect(matchEvent(midway, { url: ZOOM }, NOW)?.event.title).toBe('First');
  });

  it('matches the only meeting happening now', () => {
    const events = [event('Sync', 4, 30), event('Next', 30, 60), event('Over', -60, -1)];
    expect(matchEvent(events, {}, NOW)).toMatchObject({ event: { title: 'Sync' }, matchedBy: 'time' });
  });

  it('attaches nothing when two meetings overlap', () => {
    expect(matchEvent([event('A', -10, 20), event('B', -5, 30)], {}, NOW)).toBeNull();
  });

  it('counts one meeting in two calendars once, and keeps the fuller copy', () => {
    const events = [
      event('Copy', -5, 30, { meetingLink: MEET, attendees: [] }),
      event('Full', -5, 30, { meetingLink: `${MEET}?authuser=0`, attendees: ['Anil', 'Meera'] }),
    ];
    expect(matchEvent(events, {}, NOW)?.event.title).toBe('Full');
  });

  it('ignores all-day events, focus blocks and declined invitations', () => {
    expect(matchEvent([event('Holiday', -600, 600, { isAllDay: true })], {}, NOW)).toBeNull();
    expect(matchEvent([event('Focus', -10, 60, { attendeeCount: 0 })], {}, NOW)).toBeNull();
    expect(matchEvent([event('No thanks', -10, 60, { declined: true })], {}, NOW)).toBeNull();
    expect(matchEvent([event('Call', -10, 60, { attendeeCount: 0, meetingLink: MEET })], {}, NOW)?.event.title).toBe('Call');
  });

  it('is ruled out by a different link or platform', () => {
    const events = [event('Zoom call', -5, 30, { meetingLink: ZOOM })];
    expect(matchEvent(events, { url: MEET }, NOW)).toBeNull();
    expect(matchEvent(events, { platform: 'meet' }, NOW)).toBeNull();
    expect(matchEvent(events, { platform: 'zoom' }, NOW)?.matchedBy).toBe('time');
    // No link on the event: nothing says it isn't this one.
    expect(matchEvent([event('Room 4', -5, 30)], { url: MEET }, NOW)?.matchedBy).toBe('time');
  });
});
