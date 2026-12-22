// Overlapping calendar events: recording one from the Dashboard matches that one, and its details
// stop being sent once the setting is off. See meeting.e2e.ts for how to run it.

import { describe, expect, it } from 'vitest';
import type { FeedEvent } from './fakes';
import { useMeetMind } from './harness';

const guests = ['ATTENDEE;CN=Zoya Khan:mailto:z@corp.example', 'ATTENDEE;CN=Dev Patel:mailto:d@corp.example'];
const OVERLAPPING: FeedEvent[] = [
  { uid: 'one@e2e', title: 'Design crit', start: -5, end: 55, lines: guests },
  { uid: 'two@e2e', title: 'Vendor call', start: -5, end: 55, lines: guests },
];

const {
  page, dialog, nav, lastPrompt, session, recordMeeting, openMeeting, regenerateNotes, toggleNotesSetting,
} = useMeetMind({ name: 'calendar', events: OVERLAPPING });

describe('a meeting recorded from the calendar', () => {
  let id: string;

  it('is the event Record was pressed on, even when two overlap', async () => {
    await nav('Dashboard');
    const card = page().locator('.card-compact', { has: page().getByRole('heading', { name: 'Vendor call' }) }).last();
    id = await recordMeeting(() => card.getByRole('button', { name: 'Record' }).click());

    const meeting = await session(id);
    expect(meeting).toMatchObject({ title: 'Vendor call', calendar_event: { title: 'Vendor call', matchedBy: 'record' } });
    expect(lastPrompt()).toContain('Zoya Khan');
  });

  it('sends nothing from the calendar once the setting is off', async () => {
    await toggleNotesSetting('Use calendar details');
    await openMeeting('Vendor call', 'Summary');
    await regenerateNotes(id);
    for (const kept of ['Vendor call', 'Zoya Khan', 'Dev Patel', 'calendar']) expect(lastPrompt()).not.toContain(kept);
    expect((await session(id)).title).toBe('Vendor call');
  });

  it('can be separated from its event', async () => {
    await page().getByRole('button', { name: /^Calendar event: Vendor call/ }).click();
    await dialog().getByRole('button', { name: 'Remove' }).click();
    await expect.poll(async () => (await session(id)).calendar_event).toBeNull();
    await page().getByRole('button', { name: /^Calendar event/ }).waitFor({ state: 'detached' });
  });
});
