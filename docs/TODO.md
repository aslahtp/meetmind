> Scratch list. The planned order is in [ROADMAP.md](ROADMAP.md), with a spec for each release in [specs/](specs/).

- Global shortcuts (S): start and stop recording from anywhere with something like Ctrl+Shift+R. Nothing uses globalShortcut yet.
- Note templates per meeting type (M): presets such as 1:1, standup, client call, interview or sprint retro, each with its own prompt. Pick one automatically from calendar keywords or by hand. Today there is one system prompt for each output mode.
- More destinations (M each): Slack (post a summary to a channel), Linear or Jira (turn action items into tickets), Google Docs, and Obsidian or a Markdown folder (auto-save a .md file to a vault). The Notion pipeline stage could become a general "destinations" system.
- Local transcription (L): an offline option using whisper.cpp for sensitive meetings. Code-switching quality would need testing.
- Redaction (M): mask phone numbers, emails and card numbers before anything goes to the notes provider or Notion.
- Add scratchpad for the meeetings to note down anything and passes as context to summary generation
- Sign the apps: macOS is prepared but off until there is an Apple Developer ID (docs/MAC_SIGNING.md); Windows and Linux still to do.
- add templates for each meeting types with different type of prompts
