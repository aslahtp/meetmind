// How a meeting's matched calendar event reads in the UI.

import type { CalendarMatch, MeetingCalendarEvent } from '@shared';

const MATCHED_BY: Record<CalendarMatch, string> = {
  record: 'You recorded it from this calendar event',
  link: 'Matched to this calendar event by its meeting link',
  time: 'Matched to this calendar event because it was the only one at that time',
};

/** "Matched to this calendar event by its meeting link: Weekly sync, 10:00 AM to 10:30 AM (Work)." */
export function calendarMatchText(event: MeetingCalendarEvent): string {
  const time = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  const when = [time(event.start), time(event.end)].filter(Boolean).join(' to ');
  return `${MATCHED_BY[event.matchedBy]}: ${[event.title, when].filter(Boolean).join(', ')}${event.calendar ? ` (${event.calendar})` : ''}.`;
}
