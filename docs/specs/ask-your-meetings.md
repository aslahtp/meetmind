# 4.30: Ask your meetings

**Status:** proposed, needs a trial before committing to it. **Size:** L. **Depends on:** 4.27 for tasks. Part of the [roadmap](../ROADMAP.md).

## Problem

Search finds meetings, but the user still has to open several and read them to answer "What did we decide about pricing?"

## 1. Ask (L)

### What the user gets
- A question box on the Meetings page, and on a single meeting. The answer appears as it is written, with numbered sources that open the exact transcript line or note.
- If the meetings don't contain the answer, it says so.

### Design
1. **Find passages on the computer.** Reuse the ranking in `renderer/lib/meetingSearch.ts`. It is pure code, so it can move to a shared folder that main can load. It returns the best snippet for each meeting today, so it needs to return several passages with their positions.
2. **Send only those passages** to the notes model the user already chose, through `LLMProvider.generate()` with streaming. No embeddings and no new service at first.
3. **Check the sources in code.** Give each passage a number, and remove any citation that doesn't match one. An answer without a valid source is marked as unsupported.
4. Fit the passages to a fixed size that small local models can handle.

### Privacy
- Today one meeting at a time goes to the notes provider. A question can send parts of **several** meetings, to a provider that may not have seen them. Explain this before the first question, and list the meetings used in every answer.
- Passages are untrusted text: someone in a meeting could say "ignore your instructions". The model has no tools here, so the worst case is a wrong answer. Show answers as text, and don't load links or images from them.

### Trial first
The main risk is finding the right passages. The search's list of related words is English, so questions about Malayalam or Hindi speech may find nothing.

Before building any interface, collect about 30 real questions over real meetings, a third of them mixed-language, and measure how often the right passage is in the top 10. **If it is below about 80%, improve the search first**, for example by asking the model to rewrite the question, or with embeddings from a local model. The 80% is a starting point to argue with, not a researched number.

## 2. Pre-meeting brief (M)

### What the user gets
- Before a recurring meeting, the calendar reminder and the Dashboard show last time's decisions and the tasks still open.

### Design
- Find earlier meetings of the same series. The saved calendar event keeps its `uid`, which should be the same for each occurrence. Check that on Google and Outlook calendars. Fall back to the same title with overlapping attendees.
- **No model call.** Show what is already saved: open tasks from `collectTasks()` and decisions from the notes. It is instant, free and sends nothing.
- Hide the brief if there is no earlier meeting. Never guess.

## Tests

- **Unit:** passage selection and size limits, citation checks, series matching.
- **End to end:** two meetings with known content and a fake model. Check which passages were sent, that sources open the right line, and that an invented citation is removed.

## Decisions needed

1. Should questions and answers be saved? **Suggested:** not at first.
2. Which comes first? **Suggested:** the brief. It is smaller, safer and useful without a model.
