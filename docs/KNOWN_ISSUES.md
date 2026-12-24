# Known issues

Bugs we know about but haven't fixed yet. Each entry says what happens, who it affects, why, and how to avoid it until it's fixed. Remove an entry in the same change that fixes it.

---

## Code blocks in structured-note list sections turn into list items

**Affects:** editing structured (JSON-mode) notes in the Summary tab's Markdown editor. Markdown-mode notes are not affected, because they're saved as the text you typed.

### What happens

Saving an edit converts the Markdown back into structured notes. If a code block sits inside a list section, each `- ` line in the block becomes a separate item, and the block itself is dropped. For example:

````markdown
## Action Items
- [ ] Update the deploy script (@Ravi)

```
- run migrations
- restart workers
```
````

After saving, the meeting has three action items instead of one:

- Update the deploy script (owner: Ravi)
- run migrations
- restart workers

The extra items then show up everywhere the notes go: the Summary cards, Copy as Markdown, PDF export and Notion.

The same happens in:

- **Participants** (fenced lines become fake participants)
- **Notable Mentions**
- a topic's **Options Discussed** and **Open Questions** lists

Code blocks in a topic's body text are kept correctly.

### Why

`parseNotesMarkdown` in `renderer/components/note/copyMarkdown.ts` parses in two steps. `splitSections` splits the text into `## ` sections and skips headings inside code fences, so a fenced `## Participants` stays text. Then `listItems` (and the list handling in `parseTopic`) takes every line matching `- ` in a section. That second step checks each line on its own and never tracks whether it's inside a fence.

### Workaround

Don't put code blocks under Action Items, Participants, Notable Mentions, or a topic's option and question lists. Put them in a topic's body text, or under a heading of your own (for example `## Snippets`), which is saved as an extra topic with its text intact.

### Fix

Track ``` / `~~~` fences in `listItems` and in `parseTopic`'s list modes, and skip list lines inside a fence. Those sections have no field for a code block, so the block would still be dropped, but it would no longer create items. Add a case to `tests/copyMarkdown.test.ts` covering a fenced list under Action Items. This changes what saving an edit produces, so give it a changelog entry.

---

## Linux FFmpeg pin is kept online until September 2028

**Affects:** Linux releases and, through `publish`, every release; also the in-app FFmpeg download on Linux.

### What happens

The Linux FFmpeg build comes from a [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) release, pinned by URL and SHA-256 in `electron/audio/ffmpeg-sources.ts`. BtbN keeps the last build of each month for two years and deletes the rest after 14 days. The pin is the September 2026 month-end build (`autobuild-2026-09-30-13-08`), so it should stay downloadable until about September 2028. After that, `scripts/fetch-ffmpeg.ts` fails in the `build-linux` job with an HTTP 404 and no release is published.

### Fix

Before then, move the pin to a newer month-end build (download it, compute its SHA-256 yourself, update the URL and hash), or mirror the pinned archive as an asset of a GitHub release in this repo and point the URL there, keeping the hash. Either changes what users download, so give it a changelog entry.

---

## Meeting detection on macOS misses some calls

**Affects:** macOS, where detection is new and has not been tried in real calls before release.

### What happens

- **Google Meet or Teams installed as its own app** from Chrome or Edge isn't detected: its window belongs to an app MeetMind doesn't know.
- **Safari** counts only while a Safari window shows a meeting title. Safari shares its audio process with other apps that use web pages, so its microphone use alone says too little.
- **"Meeting ended?" can appear during a call** if the meeting app lets go of the microphone while you are muted for more than 15 seconds. MeetMind never stops a recording by itself.
- **After allowing Screen & System Audio Recording**, macOS may only let MeetMind read window titles once it is reopened.

### Workaround

Start with **Record** in the app or the menu bar. MeetMind logs the bundle id of each app it sees using the microphone (never window titles), so the Logs page helps when reporting a missed call.

---

## Intel Mac FFmpeg stays at 9.0.2

**Affects:** Intel Macs: the FFmpeg bundled in the Intel DMG and the one the in-app download installs. Apple silicon, Windows and Linux are not affected.

### What happens

Intel users stay on FFmpeg 9.0.2 and get no newer FFmpeg, security fixes included.

### Why

The macOS builds come from [ffmpeg.martin-riedl.de](https://ffmpeg.martin-riedl.de/), which says its macOS Intel (amd64) release builds stop in January 2027. It doesn't say whether existing files stay online, so the two pinned Intel zips are copied, byte for byte, to this repo's [`ffmpeg-mac-x64-9.0.2`](https://github.com/aslahtp/meetmind/releases/tag/ffmpeg-mac-x64-9.0.2) release, and `electron/audio/ffmpeg-sources.ts` downloads them from there with the same SHA-256 values.

Never delete that release or its tag: every release build and the in-app **Download & Install FFmpeg** on Intel Macs download from it. Never mark it as the latest release either, because the app's updater and the website read the latest one.

### Fix

Find another source of Intel builds, or build FFmpeg for Intel ourselves, and move the pin. Apple's macOS 26 is the last release for Intel Macs, so dropping the Intel DMG may eventually be simpler.
