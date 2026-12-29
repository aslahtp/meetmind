import type { SaveProblem } from '@shared';

const CAUSES: Record<SaveProblem['reason'], string> = {
  full: 'The disk is full. Free up some space.',
  'in-use': 'Another program is using the file with your meetings. Close backup, sync or antivirus tools that may be reading it.',
  'no-access': 'MeetMind isn’t allowed to write to its data folder. Check the folder’s permissions.',
  other: 'The disk reported an error. Copy your latest notes somewhere safe.',
};

/** Why changes aren't saved, and what to do about it. */
export function describeSaveProblem({ reason }: SaveProblem) {
  return `${CAUSES[reason]} MeetMind keeps trying, so don’t quit until this message is gone.`;
}
