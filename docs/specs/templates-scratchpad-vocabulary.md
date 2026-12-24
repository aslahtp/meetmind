# 4.28: Templates, scratchpad and vocabulary

**Status:** proposed. **Size:** L, best as three PRs in this order: templates, scratchpad, vocabulary. Part of the [roadmap](../ROADMAP.md).

## Problem

- Every meeting gets the same prompt. A standup and a client call need different notes.
- What the user thinks is important never reaches the model.
- Names and jargon are typed again for each transcription engine: eleven of the 12 engines have their own field, and Google has none.

## 1. Note templates (M)

### What the user gets
- Built-in templates: General, 1:1, Standup, Client call, Interview, Retrospective. They can copy one and write their own.
- MeetMind picks one from the calendar title, and the recording bar shows which. It can be changed before, during or after the meeting. **Regenerate** offers "with another template".

### Design
- **A template adds instructions, it doesn't replace the system prompt.** The JSON structure lives in the system prompt, and the notes page, PDF, Notion and Tasks page all rely on it.
- `isMarkdownPrompt()` decides the output format by looking for JSON markers in the prompt. Run it on the base prompt only, so text in a template can't switch the format.
- Append the template to the system prompt under a clear heading, after the user's own custom prompt if there is one.
- **Config:** `noteTemplates` (the user's own: id, name, instructions, title words) and `defaultNoteTemplate`. Built-ins live in code, so they improve with updates.
- **Session:** new `template_id` column. A deleted template falls back to General.
- **Matching:** a pure function compares whole words in the calendar or meeting title with each template's title words. The user's choice always wins. If two templates match, use the default.

### Risks
- Small local models may follow a long prompt poorly. Keep each built-in under about 150 words and try them on Ollama.

## 2. Scratchpad (M)

### What the user gets
- A plain text box on the recording screen, also open after the meeting. Its text guides the notes: what the user wrote down is treated as important.
- The notes themselves stay separate. A "My notes" section shows the original text, unchanged.

### Design
- New `user_notes` column, saved by main shortly after typing stops and when the window closes. The window can be destroyed mid-recording, so the renderer must not hold the only copy.
- Saving must not send `sessions:changed` for every pause in typing, because that makes the renderer read every meeting again. The database file is also rewritten on each change, so wait a few seconds between saves.
- The prompt gets a block saying these are the user's own notes, to be used for emphasis and spelling and not reported as something said in the meeting.
- Included in search, backup and PDF. Not sent to Notion unless a setting is turned on.
- Settings and the changelog say that this text goes to the notes provider.

### Not in this release
- Typing in the floating overlay. That window can't take keyboard focus, by design.

## 3. Shared vocabulary (S)

### What the user gets
- One "Names and terms" list in Settings, used by every engine that supports it.

### Design
- New `vocabulary` config key, combined with each engine's existing field: the engine's own terms first, then shared terms, within that engine's limit (`parseTerms()` already removes duplicates and applies limits).
- Keep the existing fields, so nothing anyone typed is lost.
- Limits differ widely, for example 50 terms for Sarvam and 1,000 for AssemblyAI STT 3.7. Say when some terms are not used.
- ElevenLabs charges extra when terms are sent, according to its hint in the app. Don't send the shared list there without the user agreeing.
- AssemblyAI avoids combining its free-text prompt with terms on some models. Adding shared terms must not silently drop a prompt the user wrote.
- Also give the list to the notes model for spelling, which helps with Google, whose engine has no such field here.

## Tests

- **Unit:** template matching, prompt assembly for both formats, a template that contains the word "json", deleted templates; the scratchpad block; combined terms and limits for every engine.
- **End to end:** record with a calendar event titled "1:1 with Asha" and check that the fake model receives the 1:1 instructions and the scratchpad text. Close the window while typing and check that nothing is lost.
- **By hand:** compare notes with and without each template on one real English and Malayalam or Hindi meeting.

## Decisions needed

1. Should calendar attendee names be added to the vocabulary automatically? It would help spelling, but sends names to the **transcription** provider, which doesn't get them today. **Suggested:** leave it out at first, then add it as a switch that is off.
2. Should templates be able to replace the whole prompt? **Suggested:** no. The existing system prompt setting already does that.
