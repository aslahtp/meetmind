import { describe, expect, it } from 'vitest';
import type { Notes, TranscriptSegment } from '../electron/shared';
import { applySpeakerNames, cleanSpeakerName } from '../electron/services/speakers';

const seg = (speaker: string, text = 'Hello'): TranscriptSegment => ({ speaker, text, startTime: 1, endTime: 2 });
const TRANSCRIPT = [seg('Speaker 1'), seg('Speaker 2'), seg('Speaker 10'), seg('Speaker 1', 'Speaker 2, are you there?')];

const NOTES: Notes = {
  title: 'Sync with Speaker 2',
  meeting_title: 'Sync with Speaker 2',
  participants: [
    { label: 'Speaker 1', name: null, role: 'Product', identity_confidence: 'unknown' },
    { label: 'Speaker 2', name: 'Rahul', role: null, identity_confidence: 'inferred' },
    { label: 'Speaker 10', name: null, role: null, identity_confidence: 'unknown' },
  ],
  attendees: ['Speaker 1', 'Rahul', 'Speaker 10'],
  sections: [{ heading: 'Launch', content: '**Speaker 1** asked Speaker 10. Rahul agreed with Speaker 1’s plan.', decision: 'Speaker 2 ships' }],
  action_items: [{ task: 'Tell Speaker 10', owner: 'Speaker 1' }, { task: 'Ship', owner: 'Rahul' }],
  _llmModel: 'Speaker 1',
};

const speakers = (t: TranscriptSegment[]) => t.map((s) => s.speaker);

describe('applySpeakerNames', () => {
  it('renames the transcript, keeping the original label and the spoken text', () => {
    const { transcript, changed } = applySpeakerNames(TRANSCRIPT, null, { 'Speaker 1': 'Anil' });
    expect(changed).toBe(true);
    expect(speakers(transcript)).toEqual(['Anil', 'Speaker 2', 'Speaker 10', 'Anil']);
    expect(transcript[0].speakerLabel).toBe('Speaker 1');
    expect(transcript[1]).not.toHaveProperty('speakerLabel');
    expect(transcript[3].text).toBe('Speaker 2, are you there?');
    expect(speakers(TRANSCRIPT)[0]).toBe('Speaker 1');
  });

  it('renames every mention in structured notes, never part of a longer label', () => {
    const { notes } = applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 1': 'Anil' });
    expect(notes?.sections?.[0].content).toBe('**Anil** asked Speaker 10. Rahul agreed with Anil’s plan.');
    expect(notes?.action_items?.[0]).toMatchObject({ task: 'Tell Speaker 10', owner: 'Anil' });
    expect(notes?.participants?.[0]).toEqual({ label: 'Anil', name: 'Anil', role: 'Product', identity_confidence: 'confirmed' });
    expect(notes?.attendees).toEqual(['Anil', 'Rahul', 'Speaker 10']);
    expect(notes?._llmModel).toBe('Speaker 1');
  });

  it('replaces the name the LLM guessed, without doubling a longer one', () => {
    const notes: Notes = { ...NOTES, notable_mentions: ['Rahul Nair joined late', 'Rahul left'] };
    const result = applySpeakerNames(TRANSCRIPT, notes, { 'Speaker 2': 'Rahul Nair' }).notes;
    expect(result?.notable_mentions).toEqual(['Rahul Nair joined late', 'Rahul Nair left']);
    expect(result?.action_items?.[1].owner).toBe('Rahul Nair');
    expect(result?.sections?.[0].decision).toBe('Rahul Nair ships');
    expect(result?.title).toBe('Sync with Rahul Nair');
  });

  it('leaves a guessed name alone when another participant has it too', () => {
    const notes: Notes = {
      participants: [{ label: 'Speaker 1', name: 'Rahul' }, { label: 'Speaker 2', name: 'Rahul' }],
      notable_mentions: ['Rahul spoke'],
    };
    expect(applySpeakerNames(TRANSCRIPT, notes, { 'Speaker 1': 'Meera' }).notes?.notable_mentions).toEqual(['Rahul spoke']);
  });

  it('swaps two names in one pass', () => {
    const first = applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 1': 'Anil', 'Speaker 2': 'Meera' });
    const swapped = applySpeakerNames(first.transcript, first.notes, { 'Speaker 1': 'Meera', 'Speaker 2': 'Anil' });
    expect(speakers(swapped.transcript)).toEqual(['Meera', 'Anil', 'Speaker 10', 'Meera']);
    expect(swapped.notes?.action_items?.map((i) => i.owner)).toEqual(['Meera', 'Anil']);
    expect(swapped.notes?.attendees).toEqual(['Meera', 'Anil', 'Speaker 10']);
  });

  it('restores the label when the name is cleared', () => {
    const named = applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 1': 'Anil' });
    const cleared = applySpeakerNames(named.transcript, named.notes, { 'Speaker 1': '  ' });
    expect(cleared.transcript).toEqual(TRANSCRIPT);
    expect(cleared.notes?.sections?.[0].content).toBe(NOTES.sections?.[0].content);
    expect(cleared.notes?.participants?.[0]).toMatchObject({ label: 'Speaker 1', name: null });
  });

  it('merges two speakers into one person and separates them again', () => {
    const merged = applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 1': 'Anil', 'Speaker 10': 'Anil' });
    expect(merged.notes?.attendees).toEqual(['Anil', 'Rahul']);
    const split = applySpeakerNames(merged.transcript, merged.notes, { 'Speaker 10': 'Zoya' });
    expect(speakers(split.transcript)).toEqual(['Anil', 'Speaker 2', 'Zoya', 'Anil']);
    expect(split.notes?.attendees).toEqual(['Anil', 'Zoya', 'Rahul']);
    // "Anil" in the text could be either of them, so it stays.
    expect(split.notes?.action_items?.[0].owner).toBe('Anil');
  });

  it('renames Markdown notes, tables included', () => {
    const notes: Notes = {
      _rawMarkdown: '# Sync\n\n| Task | Owner |\n| :-- | :-- |\n| Ship | Speaker 1 |\n\n- Speaker 1: done, Speaker 10: not yet',
      attendees: ['Speaker 1', 'Speaker 10'],
    };
    const result = applySpeakerNames(TRANSCRIPT, notes, { 'Speaker 1': 'Anil | Sales' }).notes;
    expect(result?._rawMarkdown).toContain('| Ship | Anil Sales |');
    expect(result?._rawMarkdown).toContain('- Anil Sales: done, Speaker 10: not yet');
    expect(result?.attendees).toEqual(['Anil Sales', 'Speaker 10']);
  });

  it('handles bare labels, non-Latin names and names with $', () => {
    const { transcript, notes } = applySpeakerNames([seg('A'), seg('B')], { notable_mentions: ['Speaker A and Speaker B'] }, { 'Speaker A': 'അനിൽ', 'Speaker B': '$& Co' });
    expect(speakers(transcript)).toEqual(['അനിൽ', '$& Co']);
    expect(notes?.notable_mentions).toEqual(['അനിൽ and $& Co']);
    const again = applySpeakerNames(transcript, notes, { 'Speaker A': 'अनिल' });
    expect(again.notes?.notable_mentions).toEqual(['अनिल and $& Co']);
  });

  it('never replaces the ordinary word "Speaker" inside text', () => {
    const notes: Notes = { notable_mentions: ['Speaker setup was broken'], action_items: [{ task: 'Fix Speaker', owner: 'Speaker' }] };
    const result = applySpeakerNames([seg('Speaker')], notes, { Speaker: 'Anil' }).notes;
    expect(result?.notable_mentions).toEqual(['Speaker setup was broken']);
    expect(result?.action_items?.[0]).toEqual({ task: 'Fix Speaker', owner: 'Anil' });
  });

  it('reports no change for unknown labels or names already set', () => {
    expect(applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 99': 'Anil' }).changed).toBe(false);
    expect(applySpeakerNames(TRANSCRIPT, NOTES, { 'Speaker 1': 'Speaker 1' }).changed).toBe(false);
  });
});

describe('cleanSpeakerName', () => {
  it('makes one short, table-safe line', () => {
    expect(cleanSpeakerName('  Anil\n <b>Kumar</b>\u200b ')).toBe('Anil bKumar/b');
    expect(cleanSpeakerName(null)).toBe('');
    expect(Array.from(cleanSpeakerName('😀'.repeat(200)))).toHaveLength(80);
  });
});
