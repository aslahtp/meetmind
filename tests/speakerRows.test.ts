import { describe, expect, it } from 'vitest';
import type { TranscriptSegment } from '../electron/shared';
import { changedNames, speakerRows, speakerSuggestions } from '../renderer/lib/speakers';

const TRANSCRIPT: TranscriptSegment[] = [
  { speaker: 'A', text: 'Yes.', startTime: 1 },
  { speaker: 'Rahul Nair', speakerLabel: 'Speaker B', text: 'Offline mode is done, QA is testing it.', startTime: 4 },
  { speaker: 'A', text: 'Then let us move push to the next release.', startTime: 9 },
  { speaker: 'A', text: 'And one more full sentence comes later here.', startTime: 12 },
];

describe('speakerRows', () => {
  it('lists each speaker once with their label, name and a telling quote', () => {
    expect(speakerRows(TRANSCRIPT)).toEqual([
      { label: 'Speaker A', name: '', sample: 'Then let us move push to the next release.', sampleTime: 9, segments: 3 },
      { label: 'Speaker B', name: 'Rahul Nair', sample: 'Offline mode is done, QA is testing it.', sampleTime: 4, segments: 1 },
    ]);
  });

  it('copes with segments that have no text or time', () => {
    expect(speakerRows([{ speaker: '', text: '' }])).toEqual([{ label: 'Speaker', name: '', sample: '', sampleTime: null, segments: 1 }]);
  });
});

describe('speakerSuggestions', () => {
  const [row] = speakerRows(TRANSCRIPT);
  const attendees = ['Anil Kumar', 'Rahul Nair', 'Meera Joseph'];

  it('offers the guessed name first, then attendees nobody has yet', () => {
    const notes = { participants: [{ label: 'Speaker A', name: 'Meera Joseph' }] };
    expect(speakerSuggestions({ row, values: { 'Speaker A': '', 'Speaker B': 'rahul nair' }, notes, attendees }))
      .toEqual(['Meera Joseph', 'Anil Kumar']);
  });

  it('narrows to what is typed and drops an exact match', () => {
    expect(speakerSuggestions({ row, values: { 'Speaker A': 'an' }, attendees })).toEqual(['Anil Kumar']);
    expect(speakerSuggestions({ row, values: { 'Speaker A': 'anil kumar' }, attendees })).toEqual([]);
  });
});

describe('changedNames', () => {
  const rows = speakerRows(TRANSCRIPT);

  it('returns only what changed, with an empty name to clear one', () => {
    expect(changedNames(rows, { 'Speaker A': ' Anil ', 'Speaker B': '' })).toEqual({ 'Speaker A': 'Anil', 'Speaker B': '' });
    expect(changedNames(rows, { 'Speaker A': '  ', 'Speaker B': 'Rahul Nair ' })).toBeNull();
  });
});
