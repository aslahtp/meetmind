# 4.27: Tasks and playback

**Status:** proposed. **Size:** M. **Depends on:** nothing. Part of the [roadmap](../ROADMAP.md).

## Problem

- Ticking an action item doesn't stick. `ActionItemsList` in `SummaryJson.tsx` keeps ticks in component state, so they reset when the meeting is reopened. Notion receives every structured task unticked for the same reason (`todoBlock(label, false)` in `notion.ts`).
- Tasks are spread across meetings, with no single list of what is still open.
- To check what someone really said, you read a time in the Transcript tab, switch to Audio and find it by hand.

## What the user gets

1. **Ticks are saved** and appear in Copy, PDF and the next Notion sync.
2. **A Tasks page** in the top bar listing open tasks from every meeting, grouped by meeting, newest first. Filters: Open, Done, All, and by owner. A search box. Each task links to its meeting.
3. **Click a line's time in the transcript to play from there.** A small player stays at the bottom of the tab, and the line being spoken is marked.

## Out of scope

- Adding tasks by hand, reminders, and sending tasks to other apps.
- Sorting by due date. `due` is whatever the model wrote ("Thursday", "next week"), so it can't be sorted reliably. Show it as text.

## Design

### Saving a tick
- Use the existing `done` field on `NotesActionItem`. No new column.
- Add `session:set-task-done` with the meeting id, the task's index, its text and the new value. Main re-reads the saved notes and refuses if the text at that index has changed, so a stale window can't tick the wrong task.
- Refuse while that meeting is being processed, as `session:rename-speakers` does, because the run would overwrite it.
- While the notes editor has unsaved changes, disable the checkboxes. Saving the editor would otherwise undo the tick.
- **Regenerating notes** replaces the tasks. Carry `done` over to a new task whose text matches after trimming and lowercasing. A reworded task comes back open.
- `notion.ts` passes `item.done` instead of `false`.

### Markdown notes
- These are stored as text (`_rawMarkdown`) with no task list. Read `- [ ]` and `- [x]` lines outside code blocks as tasks, and tick them by editing that one line.
- The default Markdown prompt asks for a **table** of action items, which has no checkboxes. Change it to ask for a checklist. People with their own prompt are not affected.
- Tables in existing notes are not read. The Tasks page says so when a meeting has Markdown notes but no checklist.

### Tasks page
- A pure `collectTasks(sessions)` in `renderer/lib/tasks.ts` returns one flat list from both kinds of notes. The renderer already holds every session, so no new list call is needed.
- "Mine" needs to know the user's name, which MeetMind doesn't store. The owner filter lists the names found in tasks and remembers the last choice.
- Read `DESIGN.md` first. The top bar gains a fifth item, so check it at 800x600.

### Click to play
- Share one player between the Transcript and Audio tabs, built from `AudioPlayer.tsx`, so switching tabs doesn't restart it.
- `startTime` and the audio both leave out paused time, so they should line up without correction. Confirm this with a paused recording.
- Some results have no useful times: a few engines fall back to one segment at 0, and OpenAI GPT Transcribe returns one segment per 10-minute window. Show the time as plain text when a transcript has a single segment or segments several minutes long.
- With no audio (deleted, or a pasted transcript), times stay plain text.

## Also in this release

Move saved choices of retired models to a working model, and warn OpenAI diarize users before February 26, 2027. See "Dated work" in the [roadmap](../ROADMAP.md).

## Tests

- **Unit:** `collectTasks` for structured and Markdown notes, code blocks, old notes with `tasks[]`; ticking one line of Markdown; the changed-text guard; carrying ticks over; which transcripts can be played.
- **End to end:** tick a task, restart, and see it ticked in the meeting and on the Tasks page. Regenerate and see it still ticked. Click a transcript time and check the player's position.

## Done when

- A tick survives a restart, a regeneration with the same wording, a backup and a restore.
- The Tasks page stays quick with 500 meetings. Measure it with a seeded profile.

## Decisions needed

1. Is a new top bar item right, or should tasks be a tab on Meetings? **Suggested:** a top bar item, because it gives people a reason to open the app.
