// A meeting from start to finish in the real app: recorded from PulseAudio, matched to a calendar
// event, transcribed, written up with the event's details, its speakers renamed, the notes
// regenerated, and everything still there after a restart. The services are local fakes (fakes.ts).
//
//   pnpm run compile:electron && pnpm run build:renderer && xvfb-run -a pnpm run test:e2e
//
// Needs Linux with a running PulseAudio whose default output has a monitor (a null sink will do),
// `paplay`, and FFmpeg (bundled or on PATH). MEETMIND_E2E_APP=<binary> tests a packaged app.

import { describe, expect, it } from 'vitest';
import type { FeedEvent } from './fakes';
import { useMeetMind } from './harness';

const BUDGET_REVIEW: FeedEvent = {
  uid: 'budget@e2e',
  title: 'Q4 budget review',
  start: -5,
  end: 55,
  description: [
    'Agenda: hiring plan and Project Nilgiri',
    'Questions to anil.kumar@corp.example or +91 98765 43210',
    'Doc: https://docs.example/secret-doc',
    '-::~:~::~:~::-',
    'Join with Google Meet: https://meet.google.com/abc-defg-hij',
    'Or dial: +1 646-558-8656 PIN: 998877#',
    '-::~:~::~:~::-',
  ].join('\n'),
  lines: [
    'ORGANIZER;CN=Anil Kumar:mailto:anil.kumar@corp.example',
    'ATTENDEE;CN=Anil Kumar;PARTSTAT=ACCEPTED:mailto:anil.kumar@corp.example',
    'ATTENDEE;CN=meera.joseph@corp.example:mailto:meera.joseph@corp.example',
    'ATTENDEE;CN=Declined Person;PARTSTAT=DECLINED:mailto:declined@corp.example',
    'ATTENDEE;CUTYPE=ROOM;CN=Board Room:mailto:room@corp.example',
  ],
};

const {
  page, button, dialog, prompts, lastPrompt, session, restart, waitForNotes, recordMeeting, openMeeting,
  regenerateNotes, toggleNotesSetting, shot,
} = useMeetMind({ name: 'meeting', events: [BUDGET_REVIEW] });

/**
 * Opens the dialog and waits until it has focused its first field, a frame after it appears. Clearing
 * a field takes two steps (select, then Delete), so a focus change in between loses the Delete.
 */
async function openRenameDialog() {
  await button('Rename speakers').click();
  await dialog().waitFor();
  await page().waitForFunction(() => document.activeElement?.matches('[role="dialog"] input'));
}

describe('a recorded meeting', () => {
  let id: string;

  it('is matched by time to the only meeting on the calendar', async () => {
    id = await recordMeeting(() => button('Record').first().click());

    const meeting = await session(id);
    expect(meeting.calendar_event).toMatchObject({
      title: 'Q4 budget review',
      organizer: 'Anil Kumar',
      attendees: ['Anil Kumar', 'Meera Joseph'],
      calendar: 'E2E calendar',
      matchedBy: 'time',
    });
    // A match by time alone never names the meeting.
    expect(meeting.title).toBe('Title from the model');
    expect(meeting.transcript.map((s) => s.speaker)).toEqual(['Speaker A', 'Speaker B', 'Speaker A']);
  });

  it('gives the model the agenda and names, and no contact or join details', () => {
    expect(prompts()).toHaveLength(1);
    const prompt = lastPrompt();
    for (const sent of ['Q4 budget review', 'Project Nilgiri', 'Anil Kumar', 'Meera Joseph']) expect(prompt).toContain(sent);
    for (const kept of ['@', 'http', 'meet.google.com', '98765', '558-8656', '998877', 'Declined Person', 'Board Room']) {
      expect(prompt).not.toContain(kept);
    }
  });

  it('has its speakers renamed in the transcript and the notes', async () => {
    await openMeeting('Title from the model', 'Transcript');
    await page().getByRole('button', { name: /^Calendar event: Q4 budget review/ }).waitFor();
    await openRenameDialog();
    await dialog().getByLabel('Speaker A', { exact: true }).focus();
    await dialog().getByRole('button', { name: 'Anil Kumar' }).click();
    await dialog().getByLabel('Speaker B', { exact: true }).fill('Meera Joseph');
    await shot('rename-speakers');
    await dialog().getByRole('button', { name: 'Save names' }).click();
    await dialog().waitFor({ state: 'detached' });
    await page().getByText('Speakers renamed.').waitFor();
    await shot('transcript');

    const { transcript, notes } = await session(id);
    expect(transcript.map((s) => s.speaker)).toEqual(['Anil Kumar', 'Meera Joseph', 'Anil Kumar']);
    expect(notes?.participants?.map((p) => p.name)).toEqual(['Anil Kumar', 'Meera Joseph']);
    expect(notes?.action_items?.[0]).toMatchObject({ owner: 'Anil Kumar', task: 'Send the numbers to Meera Joseph' });
    // The name the model guessed is replaced, a longer label is not.
    expect(JSON.stringify(notes)).toContain('Anil Kumar asked about hiring. Meera Joseph agreed.');
    expect(JSON.stringify(notes)).toContain('Speaker A0 is not a speaker');
    expect(prompts()).toHaveLength(1);
  });

  it('keeps its names and calendar event after a restart', async () => {
    await restart();
    const { transcript, calendar_event: event } = await session(id);
    expect(transcript[0]).toMatchObject({ speaker: 'Anil Kumar', speakerLabel: 'Speaker A' });
    expect(event?.title).toBe('Q4 budget review');
    await openMeeting('Title from the model', 'Summary');
    await page().getByText('Send the numbers to Meera Joseph').waitFor();
    await shot('summary');
  });

  it('is regenerated from the new names', async () => {
    await regenerateNotes(id);
    expect(lastPrompt()).toMatch(/^\[00:00\] Anil Kumar: Let us start/m);
    expect(lastPrompt()).toMatch(/^\[00:01\] Meera Joseph: Two hires/m);
    expect(lastPrompt()).not.toContain('Speaker A');
    expect(lastPrompt()).toContain('Project Nilgiri');
  });

  it('is regenerated after a rename when the setting is on', async () => {
    await toggleNotesSetting('Regenerate notes after renaming speakers');
    await openMeeting('Title from the model', 'Transcript');
    await openRenameDialog();
    // Clearing a name brings the label back.
    await dialog().getByLabel('Speaker B', { exact: true }).fill('');
    const before = prompts().length;
    await dialog().getByRole('button', { name: 'Save and regenerate notes' }).click();
    await waitForNotes(id, before);
    expect(lastPrompt()).toMatch(/^\[00:01\] Speaker B: Two hires/m);
    expect((await session(id)).transcript[1]).not.toHaveProperty('speakerLabel');
  });
});
