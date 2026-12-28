# Roadmap

What to build after 4.27.0, in what order, and why. Each release has a spec in [`docs/specs/`](specs/) with behaviour, design and tests.

Written on 2026-12-24 from the 4.26.0 code, `docs/TODO.md`, `docs/KNOWN_ISSUES.md` and a short web search. **This is a proposal.** There are no feature requests on GitHub yet, so the order is judgement, not user demand. Release numbers are provisional. Updated on 2026-12-28: 4.27 became [automatic backups and crash safety](specs/automatic-backups.md), so the releases below moved by one.

Sizes are relative: S (one small change), M (one PR), L (several PRs).

## Summary

| Release | Theme | Features | Size | Spec |
|---|---|---|---|---|
| 4.28 | Tasks you can rely on | Saved checkboxes, a Tasks page, click a transcript line to hear it | M | [Tasks and playback](specs/tasks-and-playback.md) |
| 4.29 | Better notes | Note templates, scratchpad, one shared vocabulary list | L | [Templates, scratchpad and vocabulary](specs/templates-scratchpad-vocabulary.md) |
| 4.30 | Private by choice | Your own transcription server, a "stays on your network" badge, masking | M | [Private mode](specs/private-mode.md) |
| 4.31 | Ask your meetings | Questions answered with sources, a brief before recurring meetings | L | [Ask your meetings](specs/ask-your-meetings.md) |

## Why this order

1. **Fix what looks finished but isn't.** Ticking an action item is not saved: `ActionItemsList` in `renderer/components/note/SummaryJson.tsx` keeps ticks in memory, so they are gone when the meeting is reopened. The Tasks page depends on the same fix.
2. **Then improve every meeting's notes.** Templates and a scratchpad change what the model is given, and they help every user on every provider.
3. **Then make the privacy promise complete.** Notes can already be written by a local model (Ollama, LM Studio or a custom server), but all 12 transcription engines are cloud services.
4. **Then search across meetings.** Its answers are only as good as the notes and tasks, so it comes last.

## Dated work

These have deadlines set by other companies. The dates come from the model descriptions in `electron/providers/`; check each provider's own page before acting.

| When | What | Effect in MeetMind |
|---|---|---|
| End of December 2026 | Kimi K2.6 retires | Still offered in `llm/kimi.ts`. Anyone who picked it will probably get errors until they choose another model. |
| February 26, 2027 | OpenAI shuts down `gpt-4o-transcribe-diarize`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe` and `whisper-1` ([OpenAI deprecations](https://developers.openai.com/api/docs/deprecations)) | The diarize model is the only OpenAI option here that labels speakers. OpenAI recommends `gpt-transcribe`, which the app describes as having no speaker labels. |
| April 2027 | Mistral Large 3 and Voxtral Mini Transcribe 2 retire | Both are still offered as older models. |

**Do in 4.28, before February 26, 2027:** move saved choices of retired models to a working one. `electron/providers/index.ts` already collects maps of retired model IDs from providers, as `claude.ts` and `gemini.ts` declare. For the OpenAI diarize model, also tell the user that speaker labels stop, and suggest an engine that has them.

## Later

Good ideas that can wait. None has a spec yet.

| Feature | Size | Note |
|---|---|---|
| Save notes to a folder as Markdown | S | Covers Obsidian with no login. The first step of a general "destinations" stage. |
| Follow-up email draft | S | One click from finished notes. Drafts only, never sends. |
| Global shortcuts | S | Start, stop and pause from anywhere. Needs a way to change them, because they can clash with other apps. |
| Slack, Linear, Jira and Google Docs | M each | Wait until people ask for a specific one. |
| Bundled offline transcription | L | whisper.cpp inside the app. Try the 4.30 server option first to learn whether quality is good enough for mixed English and Indic speech. |
| Signed apps | M | macOS is ready but off ([MAC_SIGNING.md](MAC_SIGNING.md)). Windows and Linux are not started. Needs paid certificates. |

## Not planned

- **A bot that joins calls.** Recording locally without a bot is the point of MeetMind.
- **Sending anything to other participants automatically.**
- **More providers for their own sake.** There are 12 for transcription and 18 for notes. Add one only when it brings something new.

## What other apps do

From a short search on 2026-12-24. Check before quoting any of it publicly.

- **Granola** has customisable templates, a notepad you type in during the meeting, chat across meetings with citations, and briefs before a meeting ([updates](https://granola.ai/updates), [review](https://www.softwaretestinghelp.com/granola-ai-review/)).
- **Meetily** is open source and transcribes on the device with Whisper or Parakeet ([README](https://raw.githubusercontent.com/Zackriya-Solutions/meetily/main/README.md)).
- **anarlog** (formerly Hyprnote) describes itself as an open source, local-first meeting notepad ([README](https://raw.githubusercontent.com/fastrepl/anarlog/main/README.md)).

MeetMind already has the choice of engines, Indic code-switching and Windows and Linux support. The gaps against these apps are templates, a notepad, local transcription and questions across meetings, which is what 4.29 to 4.31 add.

## Rules for every release

- Update the version, changelog and every doc that mentions the change (see `AGENTS.md`).
- A new `sessions` column also goes in `readMeeting()` and `importSessions()`, so backups keep it. A new setting that describes the computer goes in `COMPUTER_SETTINGS`.
- If a feature sends something new to a provider, say so in Settings and the changelog.
- Test with a transcript that mixes English and an Indic language.
- Run the end-to-end suite, and add a test for the new flow.
