import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../electron/shared';
import { cleanDescription, peopleNames, sanitizeCalendarEvent, snapshotEvent } from '../electron/calendar/event-context';

describe('peopleNames', () => {
  it('uses display names, or a name made from the address', () => {
    expect(peopleNames([
      { name: 'Anil Kumar', email: 'ak@example.com' },
      { name: 'rahul.nair@example.com', email: 'rahul.nair@example.com' },
      { email: 'mailto:meera_joseph2+work@example.com' },
      { name: '"Zoya" <zoya@example.com>', email: 'zoya@example.com' },
      { name: 'അനിൽ കുമാർ' },
      { name: 'anil  kumar' },
    ])).toEqual(['Anil Kumar', 'Rahul Nair', 'Meera Joseph', 'Zoya', 'അനിൽ കുമാർ']);
  });

  it('leaves out rooms, lists, people who declined and addresses that name nobody', () => {
    expect(peopleNames([
      { name: 'Room 4', notPerson: true },
      { name: 'Meera', declined: true },
      { email: 'noreply@example.com' },
      { email: 'team@example.com' },
      { email: 'x7f3k@example.com' },
      { email: 'ak@example.com' },
      { name: 'Team calendar', email: 'abc@group.calendar.google.com' },
      { name: '', email: '' },
    ])).toEqual([]);
  });
});

describe('cleanDescription', () => {
  it('keeps the agenda and drops what Google Meet adds', () => {
    const text = cleanDescription([
      '<p>Agenda:</p><ul><li>Q4 budget &amp; hiring</li><li>Launch date</li></ul>Doc: <a href="https://docs.google.com/d/1">https://docs.google.com/d/1</a><br>Ask anil.kumar@example.com',
      '-::~:~::~:~:~:~::~:~::-',
      'Join with Google Meet: https://meet.google.com/abc-defg-hij',
      'Or dial: (IN) +91 22 7127 9000 PIN: 123456789#',
      'Learn more about Meet at: https://support.google.com/a/users/answer/9282720',
      '-::~:~::~:~:~:~::~:~::-',
    ].join('\n'));
    expect(text).toBe('Agenda:\n- Q4 budget & hiring\n- Launch date\nDoc:\nAsk');
  });

  it('drops Zoom and Teams join details', () => {
    const text = cleanDescription([
      'Review the beta', '',
      'Anil Kumar is inviting you to a scheduled Zoom meeting.',
      'Join Zoom Meeting', 'https://us02web.zoom.us/j/81234567890?pwd=secret',
      'Meeting ID: 812 3456 7890', 'Passcode: 998877', 'One tap mobile', '+16465588656,,81234567890#,,,,*998877# US (New York)',
      'Dial by your location', '________________', 'Microsoft Teams meeting', 'Join on your computer, mobile app or room device',
      'Click here to join the meeting<https://teams.microsoft.com/l/meetup-join/x>', 'Meeting ID: 234 567', 'Passcode: aBcD1',
    ].join('\r\n'));
    expect(text).toMatch(/^Review the beta/);
    for (const leaked of ['zoom', 'Zoom', 'teams', '7890', '998877', 'aBcD1', '6465588656', 'http', '____']) expect(text).not.toContain(leaked);
  });

  it('removes phone numbers but not dates or amounts', () => {
    expect(cleanDescription('Call Raj on 98765 43210 or +1 (646) 558-8656 on 2026-12-22 10:00 about 1,20,000'))
      .toBe('Call Raj on or on 2026-12-22 10:00 about 1,20,000');
  });

  it('never leaves an address, and survives nested or broken markup', () => {
    expect(cleanDescription('<<b>script>x</script> a&lt;b "o\'neil@mail.example.co.in"')).not.toMatch(/@|script/);
    expect(cleanDescription(null)).toBe('');
    expect(cleanDescription('&#99999999; &#1114112; ok')).toContain('ok');
  });

  it('is capped at a word', () => {
    const text = cleanDescription('word '.repeat(1000));
    expect(text.length).toBeLessThanOrEqual(2001);
    expect(text.endsWith('word…')).toBe(true);
  });
});

describe('calendar snapshot', () => {
  const event: CalendarEvent = {
    id: '1', uid: 'u', title: ' Weekly   sync ', start: '2026-12-22T10:00:00.000Z', end: '2026-12-22T10:30:00.000Z', isAllDay: false,
    location: '', description: 'Agenda https://x.example', attendees: ['Anil'], organizer: 'anil@example.com', organizerName: 'Anil',
    sourceId: 's', sourceName: 'Work', sourceType: 'ics',
  };

  it('holds no address or link and survives storage', () => {
    const snapshot = snapshotEvent(event, 'link');
    expect(snapshot).toEqual({
      uid: 'u', title: 'Weekly sync', start: event.start, end: event.end, organizer: 'Anil', attendees: ['Anil'],
      description: 'Agenda', calendar: 'Work', matchedBy: 'link',
    });
    expect(sanitizeCalendarEvent(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });

  it('is null for anything malformed', () => {
    for (const value of [null, 'x', [], {}, { title: 'x' }]) expect(sanitizeCalendarEvent(value)).toBeNull();
    expect(sanitizeCalendarEvent({ title: 'x', start: 'y', attendees: [1, 'A'] })).toMatchObject({ attendees: ['A'], matchedBy: 'time' });
  });
});
