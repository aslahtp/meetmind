---
tags: [meta, changelog]
updated: 2026-12-29
---
# Changelog

Chronological log of notable changes to the project. Newest first. This is a human-curated log — not a mirror of `git log`.

## [4.27.2] - 2026-12-29

### Added

- **Kimi K3.2 Flash**, Kimi's low-cost model for everyday work. With Reasoning effort on Auto it thinks at High, as Kimi recommends; pick Low or Max to change that.

### Changed

- **Dependencies**: Updated Electron to 44.13.3, koffi to 3.5.1, `@google/genai` to 3.12.0, `@google-cloud/storage` to 9.1.0, google-auth-library to 11.4.1, assemblyai to 4.44.1, ws to 8.23.4, lucide-react to 1.95.0 and remend to 1.5.2.

### Fixed

- **Kimi K2.6 is being retired by Kimi at the end of December 2026**, after which notes made with it would fail. If you use it, as your notes model or as the fallback, MeetMind now switches you to Kimi K3.2 Flash, which costs less per token.

## [4.27.1] - 2026-12-29

### Added

- A message on every page when your latest changes can't be saved, for example because the disk is full, with the reason and a "Try again" button. MeetMind keeps the changes and keeps trying; before, only the log said so.

### Changed

- **Faster saving and less memory with many meetings**: MeetMind now saves only what changed instead of rewriting the file with all your meetings each time, using the SQLite built into Electron. Your file stays the same format, so 4.27.0 can still open it.
- As a precaution, MeetMind keeps one copy of your meetings file from before this change (`meetmind-before-4.27.1.db` in its data folder) for 30 days. Until then it still holds meetings you delete, unless you use "Delete automatic backups" in Settings › Storage.
- Development now requires Node.js 22.13 or newer.

## [4.27.0] - 2026-12-28

### Added

- **Automatic backups**: MeetMind now backs up your meetings, transcripts, notes and settings by itself, on this computer and without recordings. In Settings › Storage › Backup, choose after each meeting, daily (the default), weekly or off, and keep them for 30 days (the default), 90 days or 1 year. They leave out API keys and, like your meetings, are not encrypted.
- **Second copy of each backup** in a folder you choose, such as OneDrive, Google Drive, iCloud Drive or a USB drive, with an optional password. API keys and calendar logins are included only with a password.
- **Choose what to restore**: pick meetings from an automatic backup or a file, and replace a meeting with its earlier version to undo a bad edit. MeetMind backs up what you have first, so a restore can be undone.
- **Recovery**: if the file with your meetings is damaged, empty or missing when MeetMind starts, it is set aside, your meetings come back from the newest backup, and a message says what happened. Recordings without a meeting are added back too.

### Changed

- Deleting a meeting now says that its transcript and notes stay in automatic backups until those are deleted. Settings › Storage can delete all automatic backups at once.
- Settings › Storage: "Back up…" is now "Save a copy…".

### Fixed

- A crash or power cut while MeetMind saves can no longer damage your meetings: each save is written to a new file that then replaces the old one.

## [4.26.0] - 2026-12-24

### Added

- **macOS meeting detection (beta)**: MeetMind now notices Google Meet, Zoom and Teams calls on a Mac, offers to record, asks before stopping when the meeting ends, and saves the meeting's platform, as on Windows. Meetings in a browser (Chrome, Edge, Brave, Arc, Firefox, Opera, Vivaldi, Chromium or Safari) need the Screen & System Audio Recording permission; Settings › General shows whether it is allowed. On by default.
- **macOS**: when a recording gets no system audio, MeetMind tries the other automatic capture method before recording the microphone alone.

### Changed

- **macOS**: with launch on startup on, MeetMind starts in the menu bar without opening its window.

### Fixed

- **macOS**: the floating recording timer can now be turned off, with the Detect meetings switch in Settings › General.
- Pressing Record again while a recording is still starting no longer starts a second one.

## [4.25.0] - 2026-12-23

### Added

- **Pause recording**: Pause and Resume in the recording bar, the meeting overlay and the tray menu. Nothing is recorded while paused and the timer shows recorded time only. The microphone stays open so resuming is instant, so your system may still show it as in use. Not available when MeetMind falls back to recording through FFmpeg.
- **Pause recording**: a notification after 5 minutes paused, then every 10, in case you forgot to resume. MeetMind never resumes by itself.
- **Pause recording**: the transcript, PDF, Markdown copy and Notion page show where a meeting was paused and for how long, and the notes model is told about the gap.
- **Settings › Storage › Backup**: save every meeting, with your settings and optionally the audio, to one file, and restore it here or on another computer. Restoring adds the meetings that are missing and never changes or deletes the ones already there.
- **Settings › Storage › Backup**: an optional password encrypts the file, which then includes API keys and calendar logins too. Without one they are left out.
- **Settings › System › Saved keys**: shows how your keys are protected. On macOS, a switch (off by default) encrypts them with the Keychain.

### Changed

- **Security**: API keys, the Notion token and calendar logins are now encrypted on this computer by Windows, and on Linux by the system keyring when there is one. Keys saved by older versions are encrypted the first time you open this one. Going back to an older version means entering them again.

## [4.24.0] - 2026-12-22

### Added

- **MiniMax M Plan / Token Plan**: a separate notes provider for MiniMax M Plan and Token Plan keys, with its own key and region settings and DeepSeek Flash as the default model. The existing MiniMax provider is unchanged.

## [4.23.1] - 2026-12-22

### Changed

- **macOS (Intel)**: FFmpeg 9.0.2 is downloaded from a copy in MeetMind's own GitHub releases, since its publisher stops making Intel builds in January 2027; the files and their checksums are the same.

## [4.23.0] - 2026-12-22

### Added

- **Rename speakers**: the Transcript tab names every speaker for the whole meeting. The names replace the labels in the transcript, participants, action item owners and the text of the notes, and so in the PDF, Markdown copy, search and Notion; clearing a name brings its label back.
- **Rename speakers**: names of the people invited are suggested when the meeting matched a calendar event.
- **Settings › Notes**: "Regenerate notes after renaming speakers" (off by default) also has the model write the notes again with the new names.
- **Calendar context**: a recording is matched to its calendar event, by the event it was started from, the meeting link, or the only meeting on the calendar at that time. The meeting page shows the event and can remove it.
- **Calendar context**: the matched event's title, time, organizer, description and the names of the people invited are sent to your notes provider with the transcript, to help it get names and terms right. Email addresses, links, phone numbers and join details are left out.
- **Settings › Notes**: "Use calendar details" (on by default) turns that off, so nothing from the calendar is sent.

### Changed

- A recording matched to a calendar event by its link takes the event's title when it has none of its own.
- Regenerating a transcript says that it clears the speaker names, since the labels can change.

### Fixed

- Notion pages no longer list a participant as "Anil (Anil)" when the name and the speaker label are the same.
- A calendar added in the first moments after MeetMind starts now shows on the Dashboard at once.
- **Linux**: system audio no longer records as near silence after automatic gain control turned the output's monitor volume down (seen with PulseAudio).

## [4.22.0] - 2026-12-11

### Added

- Settings › Transcription and Settings › Notes open with a "Suggested" row of free picks (AssemblyAI and Groq Whisper; OpenRouter Free and the Gemini free tier), each choosing its provider and model in one click.
- OpenRouter offers its free models router (`openrouter/free`), which picks a free model for each request.
- **Site**: Four new guides: a free AI note taker, local AI meeting notes (Ollama, LM Studio or your own server), all AI and speech-to-text providers compared, and English–Indic (Hinglish) transcription.
- **Site**: A providers section on the home page with the logos of all 29 engines, and FAQ structured data on every guide page, built from its visible questions.

### Changed

- New installs start on AssemblyAI for transcription instead of Google Cloud, and on OpenRouter Free for notes instead of Gemini; existing installs keep their choices.
- **Site**: The home page, FAQ and guides cover the new providers, local models and free picks, with each provider's logo from one shared `site/logos.svg`.

## [4.21.0] - 2026-12-10

### Added

- **Note generation**: 14 new providers: OpenAI, xAI Grok, Mistral AI, DeepSeek, Qwen (Alibaba Cloud), Kimi (Moonshot AI), GLM (Z.ai), MiniMax, OpenRouter, Together AI, Fireworks AI, Ollama, LM Studio and any custom OpenAI-compatible endpoint (vLLM, LiteLLM and others), each usable as the primary or the fallback.
- **Speech-to-text**: 8 new engines: Deepgram (Nova-3, multilingual), OpenAI (GPT Transcribe, plus a speaker-labelled model), ElevenLabs Scribe, Speechmatics, Gladia, Rev.ai, Mistral Voxtral and Azure AI Speech, all but OpenAI's default model with speaker labels.
- **Settings**: A **Load available models** button lists the models a provider offers (OpenAI, xAI, Mistral, DeepSeek, Qwen, Kimi, OpenRouter, Together, Fireworks, Ollama, LM Studio and custom servers), to fill in the model ID.
- **Settings**: Region choices for Deepgram, Speechmatics, Rev.ai, Azure, Qwen, Kimi, GLM and MiniMax, reasoning-effort or thinking options where the model supports them, and a context-size option for Ollama so long transcripts aren't cut off.

### Changed

- **Settings**: The transcription and notes engine pickers group providers under headings (cloud platforms, speech specialists, Indic & fast; frontier labs, open-weight labs, model hubs, local & custom), and the fallback picker groups them the same way.
- **Settings**: Local providers show "Local" instead of "Key set", and one OpenAI or Mistral key now covers both transcription and notes, like Groq's.

## [4.20.1] - 2026-12-02

### Changed

- **Dependencies**: Updated Electron to 44.11.6, koffi to 3.3.8, sql.js to 1.17.0, `@googleapis/calendar` to 20.2.0, lucide-react to 1.80.0 and remend to 1.5.1.

### Fixed

- **Build**: Resolved the postcss-selector-parser and minimatch dev-dependency advisories (typescript-eslint 8.74.0, minimatch 11 for electron-builder, postcss-selector-parser 6.1.5 for Tailwind).

## [4.20.0] - 2026-12-02

### Added

- **Settings**: Every speech-to-text and note-generation provider keeps previous-generation models available under a collapsible "Show older models" section (and an "Older" group in the Fallback picker), while automatically migrating retired IDs across all providers on startup.
- **Gemini**: Gemini 4 models (`gemini-4-hydrogen` default, `gemini-4-argon`, `gemini-4-neon`, `gemini-4-carbon`) plus a **Thinking level** selector (`Auto` tunes Hydrogen/Neon to balanced medium thinking and leaves custom or legacy models at Google defaults; `3.8` / `3.7` / `3.5` Flash and `3.1` Pro stay selectable under older models).
- **Claude**: `claude-fable-5-2` flagship plus older models (`claude-fable-5-1`, `claude-sonnet-4-6`, `claude-opus-4-7`, `claude-haiku-4-5`) and a **Reasoning effort** selector for 5.x, Sonnet 4.6, and Opus 4.7.
- **Groq**: `openai/gpt-oss-120b` as the new default LLM (with `openai/gpt-oss-20b`, preview `qwen/qwen3.8-27b`, a **Reasoning effort** selector, and Enterprise Llama 3.x kept under older models), plus optional spoken language and vocabulary hint prompt fields for Groq Whisper STT.
- **AssemblyAI**: `assemblyai-stt-3-7` as the new default (with `universal-3-5-pro` and `universal-2` under older models), dedicated **Key terms** (`keyterms_prompt`) and **Context prompt** fields, and selectable spoken language (auto-detect across all models by default).
- **Sarvam AI**: `saaras:v4` as the new default (with `saaras:v3` under older models), plus **Output mode** (`codemix`, `transcribe`, `translate`, `verbatim`, `translit`), **Spoken language**, and `saaras:v4` **Key terms** biasing.
- **Google Cloud STT**: **Speech-to-Text v2 region** (`us` / `eu` multi-regions) and **Spoken language** (`Auto-detect` default for Chirp 3) options, with `chirp_2` and v1 `latest_long` kept under older models.

### Changed

- **Settings**: Updated the **Test connection** button (`TestAction`) across transcription engines, LLM providers, and Notion with connection/retry icons, inline round-trip latency readout (`ms`/`s`), and automatic result reset when credentials or options change.

### Fixed

- **Gemini**: Configure `@google/genai` (updated to 3.6.1) to use the `v1beta` endpoint so preview models, `thinkingLevel` controls, and custom model IDs work reliably instead of hitting `v1` restrictions, send `responseMimeType: 'application/json'` in JSON mode, and retire `gemini-2.5-flash` / `gemini-2.5-pro`.
- **Google Cloud STT**: Speech-to-Text v2 sync `recognize` now uses the regional endpoint and service-account OAuth Bearer auth instead of `locations/global` with an API key (which v2 rejects), enables speaker diarization in `chirp_3` `BatchRecognize`, and checks v2 credentials in **Test connection**.
- **Claude & Groq**: Use model-aware output token limits (128K for Claude 5.x, Sonnet 4.6, and Opus 4.7), auto-migrate retired `claude-sonnet-4-5` and Groq free-tier-shutdown Llama 3.x defaults cleanly, switch Groq connection tests to `max_completion_tokens: 64` with low reasoning effort, and set `reasoning_format: 'parsed'` on Groq reasoning models.

### Removed

- **Gemini**: Removed the **Latest** rolling-alias tab (`gemini-flash-latest`, `gemini-flash-lite-latest`, `gemini-pro-latest`) so Gemini uses the same **Pinned | Custom** picker as Claude and Groq; saved selections migrate once to Gemini 4 / 3.5 Flash Lite, while any model ID remains usable under **Custom**.

## [4.19.4] - 2026-11-17

### Changed

- **Meeting page**: The Summary, Transcript and Audio tabs now show only the open tab's icon, sliding it in and out like the top navigation.

### Fixed

- **Startup**: With hundreds of recordings, MeetMind no longer freezes for several seconds after launch (sometimes leaving the window blank until it reloaded); it now checks recording lengths only for meetings missing one, without blocking the app.

## [4.19.3] - 2026-11-13

### Changed

- **Performance**: MeetMind opens about twice as fast and uses about a quarter less memory; the Google Calendar and Notion libraries now load only when they are used.
- **Gemini**: Notes are written through Google's current Gen AI SDK, and Gemini errors now read like the other providers' (e.g. "Gemini API error (400): API key not valid").
- **Google STT**: Speech-to-Text v2 now accepts only a service-account JSON key file and says so if given another kind, following Google's auth library, which deprecates loading other credential files.

### Fixed

- **Chrome extension**: The meeting overlay now only accepts messages from the Meet or Zoom tab it is shown in, and "Open in Notion" only opens Notion page links.
- **Chrome extension**: A page is treated as a meeting only when it is really on meet.google.com or zoom.us, not when that text merely appears in its address, and logged addresses can no longer add fake log lines.

## [4.19.2] - 2026-11-13

### Changed

- **Internal**: Every value in the codebase now has a real type, and the linter rejects `any`.

### Fixed

- **Notion**: Notes whose status update is plain text, such as notes edited as Markdown, no longer upload an empty "Status Update" callout.

## [4.19.1] - 2026-11-13

### Changed

- **Internal**: The app, its extension and its build scripts are now written in strict TypeScript; behavior is unchanged.

## [4.19.0] - 2026-11-13

### Added

- **Meetings**: A meeting's Audio tab shows the recording file's format and size, with buttons to show the file in its folder or delete just that recording; the notes and transcript are kept.

### Changed

- **Meetings**: The Audio tab's playback speed now sits between the elapsed and total time.

## [4.18.0] - 2026-11-12

### Fixed

- **Windows**: Opening MeetMind after it sat in the tray or minimised for hours no longer shows a blank window. The window is now closed after 10 minutes in the tray and made fresh when you open the app, and each time it is shown MeetMind checks that it really painted, reloading or replacing it if not.
- **Meetings**: Notes with an unexpected shape (for example a name written as a list) no longer empty the whole window; a page that can't be shown says so, with a "Try again" button, and the rest of the app keeps working.
- **Recording**: A recording no longer depends on the app window, so closing, reloading or losing the window can't interrupt it, and a recording that failed to start can't keep the microphone open.
- **Recording**: The microphone meter no longer moves while nobody is speaking; it now shows only sound above the room's background noise.
- **Linux**: Settings › System › System audio shows the audio server again.

### Changed

- **Recording (macOS and Linux testers)**: Audio is now captured in a separate hidden window. Please check that recordings still include system audio and the microphone.
- **Startup**: Started at login, MeetMind uses less memory until you open it, because the window is only created then.
- **Logs**: Errors in the app's interface are written to the log file (a window that fails to show is logged with how much memory the computer had free), the log file changes at midnight instead of when the app starts, and the Logs page stays smooth at 2,000 lines.

## [4.17.0] - 2026-11-08

### Added

- **Storage**: A new Settings › Storage tab shows how many recordings are saved and how much space they take, with buttons to open the recordings folder, clean up old recordings now or delete them all.
- **Storage**: "Keep recordings" deletes recordings older than 1 day, 7, 30 or 90 days or 1 year when MeetMind starts (default Forever); only the audio is deleted, the meeting's notes and transcript stay. A recording in progress or being processed is never deleted.
- **Meetings**: The Audio tab of a meeting whose recording was deleted says so, with a link to Settings › Storage.
- **Meeting detection**: Recording from the meeting prompt saves where the meeting was, like the extension: its card and page show Google Meet, Zoom or Teams, and the Meetings platform filter and search find it. An untitled Google Meet also keeps its link (rebuilt from the meeting code in the tab title).
- **Meeting detection (beta)**: Pressing Record in the app or the tray during a detected call saves the meeting's platform the same way. On by default; turn it off in Settings › General › Meeting detection.

### Fixed

- **Meetings**: The Audio tab of a meeting made from a pasted transcript, or with no audio file, shows "No recording" instead of an error.
- **Meetings**: A meeting's link counts as Google Meet, Zoom or Teams only when its host is that service (or a subdomain of it), not when the name appears elsewhere in the URL.
- **Meetings**: Meeting cards on the Dashboard and Meetings page, and an open meeting, now update the moment a recording starts, stops or moves through transcribing and writing notes, instead of showing an old status until processing finished.

## [4.16.0] - 2026-10-31

### Added

- **Linux (beta)**: MeetMind runs on 64-bit Linux, as an AppImage that updates itself or a `.deb` for Ubuntu, Debian and derivatives, with FFmpeg included.
- **Linux**: Records your microphone and system audio through PulseAudio or PipeWire; when the app's own capture hears no system audio, it records your default output with FFmpeg instead.
- **Linux**: Settings › System › System audio shows the audio server MeetMind records from and tests system audio capture.
- **Linux**: Meeting detection offers to record when the Zoom app, or Google Meet, Zoom or Teams in a browser (on X11 sessions), starts using your microphone.
- **Linux**: Launch on startup opens MeetMind in the tray at login, and the `.deb` opens `meetmind://` links.
- **Site**: A Download section with Windows, macOS and Linux tabs (opening on the visitor's system), direct links to each file of the latest release with its size, and install steps for each platform; every Download button now leads there.

### Changed

- **Updates**: The automatic install switch in Settings › General now appears wherever MeetMind can update itself; a Linux `.deb` install explains that it updates by installing the new package.

## [4.15.2] - 2026-10-31

### Changed

- **License**: MeetMind is now licensed under the GNU General Public License v3.0 (GPL-3.0) instead of MIT.

## [4.15.1] - 2026-10-30

### Fixed

- **Windows**: Running MeetMind from source (`pnpm run dev`) no longer renames the installed app to "Electron" with Electron's icon in Start search and the taskbar. Development runs now use their own app ID, so a notification shown from one can't take over the installed app's.

## [4.15.0] - 2026-10-30

### Added

- **Calendars**: Add a calendar by pasting its ICS (iCal/webcal) link from Google Calendar, Outlook, Apple iCloud, Proton or any app that offers one, with no Google Cloud project or API key needed. Settings shows where to find the link in each app.
- **Calendars**: Add up to 5 calendars in any mix of ICS links and Google accounts; the Dashboard merges their upcoming meetings, shows which calendar each came from, and lists a meeting that is in two calendars once.
- **Calendars**: Each calendar has its own on/off switch, reminders toggle, name and sync status, and a failing calendar is reported by name without hiding the others.
- **Calendars**: Choose how often calendars sync (every 1, 5, 10, 15 or 30 minutes, or hourly; 5 minutes by default) in Settings › Integrations › Calendars.

### Changed

- **Calendars**: Settings › Integrations has a new Calendars card with an "Add calendar" dialog in place of the single Google Calendar card. A Google Calendar you already connected moves into it automatically.
- **Calendars**: Sign-in to a Google account can be cancelled, and a second account from the same Google Cloud project reuses the saved client secret.

### Fixed

- **Security**: Google Calendar sign-in only accepts the browser redirect it started (a random `state` plus PKCE), so another web page or app can no longer finish or cancel it, and the sign-in page no longer echoes text from the request.
- **Calendars**: Recording from an upcoming meeting now names the session after the meeting instead of "Untitled Meeting".
- **Calendars**: The first "meeting starting" check runs at startup instead of a minute later, and calendar changes apply without restarting MeetMind.
- **Calendars**: All-day events no longer show on the previous day in time zones west of UTC, and links that merely contain "meet" or "zoom" are no longer mistaken for meeting links.

## [4.14.0] - 2026-10-30

### Added

- **Meeting detection**: If the meeting pop-up can't be shown, MeetMind shows a Windows notification instead; clicking it starts recording.
- **Meeting detection**: A "Meeting detected" prompt left unanswered for 2 minutes closes on its own and counts as "Not now", so it won't reappear for that meeting.
- **Updates**: New setting "Download and install updates automatically" (Settings › General, off by default). Updates then download in the background and install when MeetMind is idle in the tray or quits, never during a recording, and MeetMind comes back in the tray.
- **Updates**: The top bar shows a pill while an update is available, downloading or ready; click it for the version, progress, Restart now and What's new.

### Changed

- **Updates**: The "Update ready" card in the corner is replaced by the top-bar pill, and "Automatic updates" in Settings is now "Check for updates automatically", which is what it did.

### Fixed

- **Meeting detection**: The "Meeting detected" pop-up could stop appearing, often after the PC woke from sleep, until MeetMind was restarted. MeetMind now opens a fresh pop-up for each meeting, checks that it actually appears, and replaces it if it doesn't.
- **Meeting detection**: With monitors at different display scaling, the pop-up now opens on the monitor showing the meeting.
- **Updates**: Background update checks no longer stop after a few network errors (for example right after waking from sleep). A failed check is retried within minutes, and waking from sleep checks again.
- **Performance**: Switching to Dashboard or Meetings no longer lags. They re-read your meetings only when something changed, Meetings draws the first cards before the rest of a long list, and Upcoming meetings shows its last result at once instead of loading again.

## [4.13.1] - 2026-10-26

### Fixed

- **Window**: Restoring the window after a long minimize no longer shows a blank screen. The app now detects a crashed or frozen renderer process and automatically reloads the UI.

## [4.13.0] - 2026-10-23

### Changed

- **Startup**: On Windows, launching at login now starts MeetMind in the tray, ready to detect meetings, instead of opening the window.
- **Meeting detection**: Windows now tells which apps are using the microphone from its audio sessions as well as the privacy registry, and the log records which source works plus a heartbeat every 10 minutes.

### Fixed

- **Startup**: "Launch on startup" no longer turns itself off. Settings always read it as off, so the next save of any setting removed MeetMind from Windows' startup apps. If it's off now, turn it on once more.
- **Startup**: Disabling MeetMind in Task Manager or Settings › Apps › Startup now sticks; the app no longer re-enables itself on every launch.
- **Settings**: Saving sends only the settings you changed, so a save can't overwrite another setting with a stale value.
- **Meeting detection**: Google Meet and other browser calls are detected again on Windows installs that stopped updating the microphone privacy registry.
- **Meeting detection**: After the PC wakes from sleep, detection checks right away instead of on its next poll.

## [4.12.0] - 2026-10-23

### Added

- **AssemblyAI**: Universal-3.5 Pro, now the default AssemblyAI model. It detects the language itself and code-switches across 18 languages; audio in other languages falls back to Universal-2.

### Removed

- **AssemblyAI**: Universal-3 Pro; anyone using it moves to Universal-3.5 Pro automatically.

## [4.11.0] - 2026-10-22

### Added

- **Notes**: Live preview of the notes while they're written. Gemini, Groq and Claude now stream their answer, and the meeting page fills in the same cards (JSON) or formatted Markdown as the final notes, replacing any old notes until the new ones are saved.
- **Notes**: The progress bar keeps moving while the notes are written (60% to 84%), estimated from how much the model has written against the transcript's length, instead of sitting at 60%.
- **Gemini**: A Latest / Pinned / Custom toggle in Settings › Notes. Latest offers Google's auto-updating `gemini-flash-latest`, `gemini-flash-lite-latest` and `gemini-pro-latest`, which always use the newest model in their family; they're also in the fallback model list.

### Changed

- **Settings**: Claude and Groq's custom model ID moves behind the same toggle (Pinned / Custom), so the model cards and the ID field no longer show at once.
- **Docs and Settings**: Language support is described as English with Indic languages and multilingual meetings in general, rather than naming a single language.

## [4.10.0] - 2026-10-22

### Added

- **Meeting page**: Rename a meeting in place: hover the title and click the pencil (or double-click the title), then press Enter to save or Escape to cancel. Titles can be up to 200 characters, with a counter near the limit. The new name also becomes the notes title and survives regenerating the notes.

### Changed

- **Notes**: A meeting keeps its real title (the Google Meet, Zoom or Teams name from meeting detection or the extension, a calendar event, or a pasted transcript's title) instead of having it replaced by the LLM's; ad-hoc Meet codes and generic names like "Zoom Meeting" still get an LLM-written title.
- **Notes**: The meeting's title is sent to the LLM with the transcript as context.

## [4.9.1] - 2026-10-19

### Fixed

- **Claude provider**: Stop sending deprecated `temperature` parameter to Claude 5.x models, which caused every primary-LLM call to fail with a 400 and fall back to the configured fallback.
- **Claude provider**: Read the answer past any `thinking` blocks Claude 5.x returns first, which made Opus 5.5 (and Sonnet 5.5 intermittently) fail with "No response from Anthropic API".
- **Claude provider**: Long meetings no longer produce truncated notes: requests are streamed with a 64K output limit (thinking used up the old 8K limit on every model for a ~50-minute meeting), and a cut-off or refused reply now triggers the fallback provider instead of being saved.
- **Claude provider**: Clear error messages for Anthropic overload (529) and for errors sent mid-response.

### Changed

- **Claude provider**: Sonnet 5.5's model description now states its 1M-token context window instead of 200K.

## [4.9.0] - 2026-10-18

### Changed

- **Site**: Real brand logos across the GitHub Pages landing page (meeting apps, speech-to-text and note providers, Notion, Markdown, Windows and macOS), shown in ink and tinted with the brand colour on hover.
- **Site**: Sticky header that slims on scroll, highlights the section being read, and shows a Download button once the hero's buttons scroll away.
- **Site**: Smoother motion: staggered one-shot scroll reveals, a highlighter stroke under the hero headline, hero screenshot parallax, animated FAQ open/close, data packets travelling along the data-flow connectors, and a pulsing app icon in the final call to action; all of it switches off with reduced motion.
- **Site**: Layout fixes for phones and tablets: the comparison table stacks into labelled cards, the hero badge and buttons no longer overflow at 320px, and all sections share one content width.

### Fixed

- **Site**: Card reveal animations were cut short by the hover transition, the hero parallax never moved, and revealed content disappeared again when scrolled out of view.

## [4.8.0] - 2026-10-17

### Added

- Dashboard search button that opens Meetings with the search field focused.
- Meetings search covers titles, notes (sections, decisions, action items, participants) and transcripts, ranked by relevance with a "Best match" sort while searching.
- Search understands related words (e.g. "deadline" finds "due"), other word forms, typos, as-you-type prefixes and "quoted phrases", and shows the matching passage highlighted on each result.

### Changed

- Dashboard and Meetings "Paste transcript" and "Import audio" (and the Dashboard search button) are now icon buttons that expand into a labelled pill on hover or keyboard focus; the Dashboard's meeting count stays centred while they expand.

### Fixed

- The "Has notes" filter now finds meetings with sectioned or Markdown notes.

## [4.7.1] - 2026-10-15

### Changed

- Meetings page status filter pills now show animated icons (Layers, AlertCircle, Loader, BookMarked) that reveal on selection, matching the top bar navigation pattern.

## [4.7.0] - 2026-10-13

### Added

- Meeting overlay bar is now horizontally draggable (default position remains centred); resets to centre on each new appearance.

## [4.6.1] - 2026-10-12

### Added

- Every release download (Windows installer, macOS DMGs and update zips, extension) comes with a signed build-provenance attestation; check one with `gh attestation verify <file> --repo aslahtp/meetmind`.

### Changed

- The in-app FFmpeg download on Windows installs the same pinned build the installer ships and checks its SHA-256, instead of whatever gyan.dev's latest build is.
- `pnpm run fetch-ffmpeg` sets up FFmpeg for development and builds on Windows too.

## [4.6.0] - 2026-10-11

### Added

- macOS app (beta) for macOS 14.2 and later: separate Apple silicon and Intel DMGs with FFmpeg bundled, recording system audio through Core Audio plus the microphone.
- macOS window with native traffic lights, an app menu (Settings… ⌘,), a menu-bar icon that follows light and dark mode, and `meetmind://` links that also work when they launch the app.
- Settings › System › Permissions on macOS: microphone and Screen & System Audio Recording status, with Allow / Open System Settings buttons.
- Settings › System › Test system audio on macOS: records 3 seconds with each capture method and lets you switch to one that hears your Mac's audio.
- The in-app FFmpeg download works on macOS, with each download checked against a pinned SHA-256.
- Each release's apps run a headless `--smoke` self-test in CI, and every pull request builds and checks the macOS app.

### Changed

- Upgraded to Electron 44 (from 33) and electron-builder 26.
- Silent-recording and "no speech detected" errors give OS-specific steps and no longer point to a "Settings → Audio" tab that no longer exists.
- Settings copy is OS-neutral: the theme follows "your system", launch on startup runs "when you log in", and the FFmpeg card no longer names the download host or install folder.
- FFmpeg lookup also finds an in-app install in the app data folder and Homebrew's locations on macOS.
- Outside Windows, a recording falls back to the microphone alone (with a warning) when system audio is unavailable, instead of failing to start; Windows still falls back to FFmpeg capture.
- On macOS, "Download update" opens the release page, because the unsigned beta can't install updates itself; meeting detection isn't available on macOS yet.
- The Windows installer no longer bundles FFmpeg's README alongside the binaries.

### Fixed

- Calendar "meeting starting" notifications use the app icon again (the packaged app pointed at a path that didn't exist).

## [4.5.0] - 2026-10-11

### Added

- Native meeting detection, no browser extension needed: when Google Meet, Zoom or Microsoft Teams (in a browser or the desktop app) starts using the microphone, a slim overlay unfolds at the top centre of the screen and offers to record; it collapses away when dismissed.
- The overlay stays on screen while recording with a timer and Stop button, asks "Meeting ended?" when the call finishes (it never stops on its own), then shows processing progress and a button to open the notes.
- "Detect meetings" switch in Settings › General › Meeting detection (on by default).

### Changed

- The Chrome extension is now optional; it keeps working alongside the desktop overlay.

### Fixed

- The Generate notes and Regenerate buttons and the empty notes view show the selected note-generation provider's icon (Gemini, Groq or Claude) instead of always Gemini.
- The Google Cloud key guide no longer says the key must also go into the Gemini field, since Gemini is only one of the notes providers.

## [4.4.0] - 2026-10-11

### Added

- Anthropic Claude as an LLM provider for notes generation: Claude Sonnet 5.5 (default), Fable 5.1 (flagship), Opus 5.5, and Haiku 5.5 are available in Settings under Note Generation. The provider uses the `/v1/messages` API directly (no SDK); configure a `claudeApiKey` from the Anthropic Console.

## [4.3.0] - 2026-10-08

### Added

- Meetings page "Filters" panel: date (Any time, Today, Last 7 days, Last 30 days or a custom from/to range), length (under 15 min, 15–60 min, over 1 hour), platform (Google Meet, Zoom, Teams) and content ("Has action items", "Has notes").
- Sort menu on the Meetings page: newest first (default), oldest first, longest first, shortest first, or title A–Z; sorting never counts as a filter.
- The Filters button shows how many filters are applied; with the panel closed, applied filters appear as dismissible chips beside an "N of M meetings" count and a "Clear all" shortcut.

### Changed

- The Notion menu on a meeting page now shares the Meetings sort menu's keyboard behaviour (arrow keys, Home/End, Escape).

## [4.2.0] - 2026-10-03

### Added

- Delete button on the meeting page toolbar, available for every meeting including failed or processing ones; it asks for confirmation, then returns to the list.

### Changed

- On a meeting already synced to Notion, the split Open / Update pill is now one "Notion" button that opens a menu with "Open in Notion" and "Update page".
- The top bar's Record button is now the yellow primary action (ink while the Dashboard setup card is showing); the empty-state "Start recording" buttons use the ink style so each view keeps one yellow button.
- The upcoming-meetings refresh button now shows only while the section is expanded.

### Removed

- Theme toggle button removed from the top bar; the theme is still set in Settings → General.

## [4.1.3] - 2026-10-03

### Changed

- Groq provider icon now uses the official brand mark (orange lightning bolt) instead of a generic SVG "G" path.

## [4.1.2] - 2026-10-02

### Fixed

- Dashboard greeting is now memoized per visit, preventing it from rapidly cycling through random greetings during re-renders.
- Audio level metering (~30 fps) is decoupled from root `App` state into an isolated pub/sub listener, eliminating full-app and dashboard re-renders while recording.

## [4.1.1] - 2026-10-01

### Fixed

- Deleting a session while the processing pipeline is in flight (transcribing, generating notes, or uploading to Notion) now aborts the pipeline immediately instead of continuing to burn API calls on a deleted session. The processing pill in the UI clears correctly.
- Session deletion now also cleans up the `.wav` / `.webm` audio files from disk.

## [4.1.0] - 2026-10-01

### Added

- Live audio level meters on the recording bar: separate mic and system-audio meters with animated bars driven by Web Audio AnalyserNodes at ~30 fps.
- Silence warning banner appears after 2 minutes of consecutive system-audio silence, alerting the user that loopback capture may have failed while the meeting is still in progress.

## [4.0.1] - 2026-09-30

### Fixed

- Launch-at-startup no longer writes a broken registry entry when toggled from `pnpm run dev`; the setting is now skipped entirely in dev mode.
- The registry key name is now always `MeetMind` (via an explicit `name` option) instead of varying between `Electron` (dev) and `meetmind` (production), which prevented the toggle from removing the entry it created.
- The "Launch on startup" toggle in Settings now reads back the actual Windows registry state on load, so it reflects the truth even if startup was disabled from Task Manager.

## [4.0.0] - 2026-09-29

### Added

- Groq is now available for both speech-to-text (Whisper Large v3 and v3 Turbo) and note generation (Llama 3.3 70B, GPT-OSS 120B/20B, Llama 3.1 8B).
- Every speech-to-text and note-generation provider now has a model picker, plus a custom model ID field where the provider supports it.
- The fallback for note generation can be any provider and model (for example Groq first, Gemini as backup).
- Google Cloud STT settings now expose the project ID, Storage bucket and service account key path fields that were previously only editable in the config file.
- Notes and transcripts record the provider and model that produced them, shown in the note header.

### Changed

- Speech-to-text and note-generation engines are now self-describing provider modules under `electron/providers/`; Settings, connection tests and key checks are generated from them, so adding an engine no longer needs UI or IPC changes (see `docs/ADDING_PROVIDERS.md`).
- Existing Gemini model and fallback settings migrate automatically to the new per-provider settings.
- The fallback event is now `llm:fallback-used`, and provider connection tests go through `providers.test()`.

### Fixed

- A failed transcription (bad key, API error) no longer shows "No speech detected"; the meeting now shows the real error, remembered across restarts, with a Retry button.

### Removed

- The per-provider `api.test*` and `models.list` preload methods, replaced by `providers.list()` and `providers.test()`.

## [3.10.0] - 2026-09-29

### Added

- Dashboard greeting is now picked randomly from a pool of ~40 creative, time-aware messages across five time slots (early morning, morning, afternoon, evening, late night), with bonus greetings mixed in for Mondays, Fridays, and weekends.

## [3.9.0] - 2026-09-29

### Added

- The Audio tab player shows the recording's waveform: click or drag it to seek, hover to preview a timestamp, or use the arrow, Page Up/Down, Home and End keys. Waveforms are decoded with FFmpeg and cached per recording, and you can switch back to the plain seek bar under Settings → General → Audio waveform.

## [3.8.1] - 2026-09-29

### Changed

- The regenerate toolbar button now displays "Regenerate" on both tabs, pairing the Gemini icon for AI note generation with AudioLines for transcript regeneration.

## [3.8.0] - 2026-09-28

### Added

- Site-wide scroll-triggered animation system inspired by the Textura/Marloa spring-based motion vocabulary: blur + rise + stagger reveals on every section (replacing the hero-only `rise` keyframe), hero screenshot parallax drift, spring-physics stat counter animation, smooth FAQ accordion height transitions with exclusive open behaviour, card hover lift, data-flow connector pulse, cloud-grid and table-row stagger reveals, and button press micro-animations. All animations respect `prefers-reduced-motion`.

## [3.7.3] - 2026-09-27

### Fixed

- Reopening MeetMind from the tray or desktop shortcut no longer replays the startup splash; it plays only when the app loads.

## [3.7.2] - 2026-09-27

### Fixed

- The startup splash now plays once the window is on screen, instead of mostly while it was still hidden.

## [3.7.1] - 2026-09-27

### Fixed

- The release workflow now builds the Windows installer; the 3.7.0 build step silently produced no files.

## [3.7.0] - 2026-09-27

### Added

- A labelled "Regenerate transcript" button on a meeting's Transcript tab transcribes the recording again and re-runs the rest of the pipeline; the Summary tab keeps "Regenerate notes".
- A startup splash replaces the blank window on launch: the app icon draws itself in hairlines, in your saved theme, while MeetMind loads.

### Changed

- The transcript view no longer shows a speaker avatar next to each segment.
- The Logs level filter now shows an animated icon on the selected level, matching the top navigation bar.

### Fixed

- Bare speaker labels from AssemblyAI ("A", "B") now read "Speaker A" in the transcript view and PDF export.
- A processing run that fails immediately (for example, a missing API key) no longer leaves the meeting stuck on "Transcribing 0%".

## [3.6.2] - 2026-09-25

### Added

- `pnpm run lint` (ESLint) and `pnpm run test` (Vitest) for contributors, with tests for note Markdown export/parsing, formatting helpers and PDF file naming.
- CI on every pull request and push to `main`: lint, tests, build, secret scanning, dependency audit, CodeQL, workflow security linting, dependency review and a version/changelog check. Releases are only built when these pass.

### Changed

- Updated Electron to 33.4.11 and runtime dependencies to patched versions, resolving 22 high-severity security advisories.
- The installer now bundles a pinned, checksum-verified FFmpeg (9.0.2) and is built without write access to the repository; GitHub Actions are pinned to commit SHAs and new package versions are held back for a day before they can be installed.
- Development now requires Node.js 22.12 or newer.

## [3.6.1] - 2026-09-25

### Fixed

- Inline `code` in notes now uses the muted body-text color and a faint border instead of high-contrast ink, so it no longer stands out from the surrounding text.

## [3.6.0] - 2026-09-25

### Added

- Edit a meeting’s notes as Markdown from the Summary tab’s new Preview / Markdown toggle, which stays pinned as icons in the top-right corner while you scroll (can be turned off in Settings → General); structured notes keep their card layout, and saved edits carry through to Copy, PDF export and Notion.
- Meetings with edited notes show an “Edited” chip, and leaving with unsaved edits asks before discarding them.

### Changed

- Ticked action items (`- [x]`) are kept in copied Markdown and shown as done.

## [3.5.1] - 2026-09-25

### Changed

- Settings tabs now show an icon on the active tab, which slides in and out smoothly as you switch, matching the top navigation.
- Every Settings section card now has an icon beside its title (brand logos for Gemini and the selected speech-to-text service).
- The Summary / Transcript / Audio tabs on a meeting page are now centred in the toolbar, regardless of the title and action buttons beside them.

## [3.5.0] - 2026-09-25

### Added

- Export PDF on a meeting page: saves the notes as `date-time-title.pdf` (e.g. `2026-09-25-1430-Weekly-standup.pdf`) with the same Markdown rendering as the app, including tables, task lists, code and links; an existing file is never overwritten.
- Settings → Notes → PDF export: choose the save folder (Downloads by default) and whether to include the timestamped transcript.

### Fixed

- Copied Markdown now includes each action item's priority and plain-text status updates, which were previously dropped.
- The Google Calendar icon shows its tile, folded corner and "31" again instead of a solid square, in both themes.
- Re-syncing or regenerating notes no longer leaves duplicate pages in Notion: the meeting's previous page is moved to Notion's trash once the new one is created.

### Changed

- Back from a meeting returns the Dashboard or Meetings list to where you were scrolled, and Meetings keeps its search and filter; the top-bar tabs still open pages at the top.
- The meeting toolbar's Notion control is one pill marked by the Notion logo, with "Open" and a labelled "Update" that confirms before replacing the page, instead of an unlabelled Notion logo button.

## [3.4.0] - 2026-09-25

### Added

- Top-bar processing status animates in and out: it slides out from behind the Record button, fills with progress, eases between stage labels, briefly shows "Notes ready" or "Failed", then tucks away.
- The status pill fits the space available: full label on wide windows, spinner and percentage on narrower ones, and the spinner alone at the smallest size (details in its tooltip).

### Fixed

- Retrying a failed meeting reuses its saved transcript instead of running speech-to-text again; transcription only re-runs when there is no usable transcript.
- Retry and Generate notes now work for meetings that have a transcript but no audio, such as pasted transcripts.
- An expired or revoked Google Calendar connection no longer logs an error every minute: after one warning, the app retries Google once a day (showing "reconnect in Settings" in between) and resumes sync on its own if the connection works again.
- The extension's 10-second status heartbeat is no longer written to the logs.

### Changed

- Top bar: the theme switch now sits to the left of the processing status and Record button.
- Top bar fits at the minimum window width: tighter spacing below 1024px so the window controls are no longer pushed off the edge.
- Dashboard bar: the meeting count is centred in the space between the greeting and the actions.

## [3.3.0] - 2026-09-25

### Added

- Opening Settings → System now checks for app updates automatically (at most once a minute, and not while an update is already available, downloading or ready to install).
- The selected page in the top bar now shows an icon next to its name, which slides in smoothly as you switch pages.

## [3.2.0] - 2026-09-24

### Changed

- New app icon everywhere (window, taskbar, tray, installer, notifications and the Chrome extension): the outlined mic tile from the app's top bar, replacing the old green microphone.
- Icons at 16–24px use a bolder variant so the mic stays legible in the tray, and large icon sizes are rendered sharper.

## [3.1.0] - 2026-09-24

### Changed

- Meeting page header is now a single slim toolbar (back, Summary/Transcript/Audio tabs, Copy, Regenerate, Notion), so notes get most of the window.
- The meeting title, date and tags scroll away with the notes, and the title reappears in the toolbar once scrolled past.
- Markdown notes no longer repeat the meeting title as their first heading.
- Switching between Summary, Transcript and Audio starts at the top of the page.
- Logs page header is now a single toolbar (level filter, search, and icon buttons for the extension-log filter, auto-scroll, live updates, reload, folder, copy, export and clear), and the log panel uses the full window width.
- Dashboard: the greeting and Paste transcript / Import audio actions moved into a slim toolbar, the four stat cards became one compact strip, and section spacing is tighter so recent recordings start higher.
- Meeting cards on the Dashboard and Meetings list are more compact.

## [3.0.0] - 2026-09-24

### Changed

- Redesigned the whole app and Chrome extension in a "paper notebook" style: cream canvas, ink hairline borders, DM Sans, one yellow primary action per view, and no shadows or gradients.
- Navigation moved from the sidebar to a top bar with the wordmark, page tabs and a Record button.
- Settings is split into tabs (General, Transcription, Notes, Integrations, System), with a "How to get a key" guide next to each API key field.
- Light is now the default theme. The dark theme is derived from the same design tokens, and an explicitly saved Dark or System choice is kept.
- Brand and platform logos are monochrome, and status is shown with dots and text instead of colored badges.
- Development and release builds now use pnpm instead of npm (`pnpm install`, `pnpm run dev`, `pnpm run build`).

### Added

- Meetings: search, plus filters for All / Needs attention / Processing / In Notion.
- Top-bar processing indicator that shows the pipeline stage and percentage; click it to open the meeting.
- Settings: an unsaved-changes bar with Save and Discard, and a prompt before leaving with unsaved edits.
- In-app confirmation dialogs for deleting a meeting, regenerating notes, disconnecting Google Calendar and clearing logs.
- Dashboard: an inline setup checklist when API keys are missing, replacing the floating onboarding banner.

### Fixed

- Keyboard focus is now visible everywhere. Dialogs, tabs, switches and radio groups can be used with the keyboard and have proper ARIA roles.
- A meeting that is already processing no longer offers "Generate notes", which prevented starting a second run.
- The logs Live view no longer overwrites streamed entries with its periodic refresh, and it only auto-scrolls when you are at the bottom.
- "Copy as Markdown" now includes section-based notes and action items that have no `task` field.
- The recording timer no longer resets to zero when the recording bar re-renders.
- The session card delete button is no longer nested inside another button, and failed meetings show "Processing failed" with a Retry action.

## [2.12.0] - 2026-09-22

### Added

- Dashboard: "Paste Transcript" button opens a modal to create a meeting session from pasted text, skipping STT and generating AI notes directly via Gemini.

## [2.11.0] - 2026-09-17

### Added

- Gemini: added `gemini-3.8-flash`, now the default note-generation model.

### Removed

- Gemini: dropped `gemini-3.6-flash`, `gemini-3.5-flash`, and `gemini-3.1-flash-lite` from the selectable model list. Existing configs pointing at these are automatically migrated to a supported model.

## [2.10.0] - 2026-09-18

### Added

- Settings: configurable secondary (fallback) Gemini model, automatically retried when the primary model call fails.
- Toast notification shown when a session's notes were generated by the fallback model instead of the primary one.
- Per-meeting notes page: small badges showing which Gemini model and which transcription (STT) service generated that session's notes.

## [2.9.0] - 2026-08-26

### Added

- Settings: option to skip transcript upload to Notion when syncing meeting notes.

## [2.8.0] - 2026-08-25

### Added

- Dashboard: configurable number of recent meetings shown (5 / 10 / 15) via Settings → Preferences & Appearance.
- Dashboard: "View All Meetings" button below the recent session cards, shown when sessions exceed the configured limit.
- `dashboardRecentLimit` persisted config key (default: 5).

## [2.7.0] - 2026-08-24

### Added

- `react-markdown` + `remark-gfm` dependency for full CommonMark + GFM rendering in the per-meeting Markdown notes view.

### Changed

- Per-meeting page: replaced the hand-rolled markdown parser with `react-markdown`, giving proper spacing for headings, paragraphs, lists, blockquotes, tables, code blocks, task lists, and inline formatting.

## [2.6.2] - 2026-08-24

### Changed

- Dashboard: replaced the "Action Items" stat card with "This Week" — total recording time from the current Mon–Sun week.

## [2.6.1] - 2026-08-24

### Changed

- Dashboard: upcoming meetings and past session cards now share a single scrollable list; the upcoming meetings section is no longer a fixed block above the scroll area.

## [2.6.0] - 2026-08-23

### Added

- New "Meetings" sidebar page listing every recorded session, with the same toolbar as before (refresh, import file, new recording, per-card delete).

### Changed

- Dashboard now shows only the 5 most recent meetings, with a "View all" link to the new Meetings page; the stats bar and Google Calendar "Upcoming Meetings" widget continue to reflect the full session history.

## [2.5.0] - 2026-08-23

### Added

- Google Calendar integration: connect via OAuth 2.0 in Settings, view upcoming meetings on the Dashboard in a collapsible "Upcoming Meetings" section, and receive system notifications with a "Start Recording" prompt when a scheduled meeting begins.
- New `UpcomingMeetings` dashboard component showing today's and tomorrow's events grouped by day, with Join and Record buttons for live/upcoming meetings.
- Google Calendar setup guide in Settings onboarding (step 5) with OAuth Client ID/Secret fields and Connect/Disconnect flow.

## [2.4.1] - 2026-08-19

### Fixed

- "Hide logs from sidebar" setting now actually hides the sidebar Logs item — `getConfig()` was missing `hideLogsInSidebar` from its returned object (and the electron-store schema), so the saved value never reached the renderer.

## [2.4.0] - 2026-08-18

### Added

- Dashboard shows skeleton placeholders (sized to match the real header, stat tiles, and session cards) when the initial session list is slow to load. Loads that finish quickly (the normal case) go straight to content, so the skeleton never appears as a flash of its own.

### Fixed

- Eliminated the light/dark theme flash on startup: main passes the saved theme to the renderer via `additionalArguments` and preload applies it to `<html>` before first paint. The window's own `backgroundColor` now also follows the saved theme instead of always being dark.
- Startup no longer leaves the dashboard stuck on placeholders if a config/session IPC call fails or never settles — the loading state now clears on every path, with a failsafe timeout.
- Preload now exposes the `window.meetmind` bridge before doing any cosmetic startup work, and the theme code can no longer throw. Previously a failure there aborted the whole preload script, leaving the app with no session list, no saved settings, and dead window controls while in-app navigation still worked.

## [2.3.1] - 2026-08-18

### Fixed

- Sidebar nav items no longer shift by a couple pixels when switching pages — the active item's border was only reserved on `.active`, changing its box height relative to inactive items.

## [2.3.0] - 2026-08-18

### Added

- Post-update integrity check: after an update installs, MeetMind verifies bundled FFmpeg/FFprobe are actually present and shows a "Repair Now" banner in Settings if they're missing, instead of failing silently mid-recording.
- Updates now require an explicit "Download Update" and "Restart & Install" click each — nothing downloads or installs itself in the background anymore.
- Background update checks pause automatically after 3 consecutive failures (shown in Settings) and resume as soon as a manual "Check for Updates" succeeds, instead of retrying silently forever.
- Update download progress (percent, transferred/total, speed) now shows live in Settings, matching the FFmpeg install progress UI.

### Fixed

- Settings' "You're up to date" and update-error messages never rendered because they checked status/field names (`up-to-date`, `.error`) that didn't match what the updater actually reports (`not-available`, `.errorMessage`).
- Live updater status (checking/available/downloading/downloaded/error) now pushes to Settings in real time instead of only refreshing on the screen's own button clicks, so a background check or download is reflected immediately.

## [2.2.1] - 2026-08-18

### Fixed

- Release workflow now downloads real FFmpeg/FFprobe binaries into `assets/ffmpeg/` before packaging; previously the CI-built installer shipped without them (the folder is gitignored and never populated on a fresh checkout), so every GitHub-released build — including auto-updates — reported FFmpeg as missing despite `npm run dev` working locally.

## [2.2.0] - 2026-08-18

### Added

- **Hide Logs toggle in Settings** — Added a preference to remove the Logs viewer button from the sidebar menu to reduce clutter.

## [2.1.1] - 2026-08-18

### Fixed

- FFmpeg/ffprobe resolution now falls back to the system PATH when bundled binaries are absent; recorder, device list, file conversion, and duration probing all use the same bundled-first → system PATH order as the Settings status check, so "found" in Settings always means recording will actually work.

## [2.1.0] - 2026-08-18

### Added

- **System Dependencies section in Settings** — "Check Status" button detects bundled FFmpeg/ffprobe or system PATH and shows version + source per binary.
- **In-app FFmpeg installer** — "Download & Install FFmpeg" button downloads `ffmpeg.exe` + `ffprobe.exe` from Gyan.dev (~80 MB), extracts via PowerShell, and copies them to the correct app directory; shows a live progress bar with stage labels and a Retry button on failure.

## [2.0.18] - 2026-08-15

### Added

- Animated card deletion in Dashboard — multi-phase exit animation with crimson glow, slide-and-swish dissolve, height collapse, and active spinner feedback when deleting a meeting card.

## [2.0.17] - 2026-08-14

### Added

- Floating glassmorphic tooltips for output-mode toggle buttons — replaced the static text box with sleek floating hover popovers directly on the JSON and Markdown toggle buttons.

## [2.0.16] - 2026-08-14

### Added

- Tooltips and helper explanations for note output formats — descriptive tooltips and a context helper banner in Settings clarifying the distinction between JSON and Markdown output modes.

## [2.0.15] - 2026-08-13

### Changed

- Updated default Markdown system prompt to the comprehensive Executive Assistant & Meeting Documentation Specialist prompt with structured headers, action items table, and strict H1 heading guidelines.

## [2.0.14] - 2026-08-12

### Added

- Restored AI system prompt & transcription guidance in Settings — re-added the Gemini System Prompt editor with JSON vs Markdown output switcher and Reset to Default control, plus the optional AssemblyAI domain terms guidance prompt.

## [2.0.13] - 2026-08-11

### Added

- 3-second auto-refresh in Live Mode — automatic background polling synchronization in the Logs Viewer when Live Mode is active, complementing instant IPC event streaming.

## [2.0.12] - 2026-08-10

### Changed

- Icon-only header action bar in Logs Viewer — redesigned top action bar with icon-only buttons and informative tooltips for a clean, compact toolbar.

## [2.0.11] - 2026-08-10

### Fixed

- Single-row Logs Viewer toolbar — applied `whitespace-nowrap` and `shrink-0` so filter chips, search bar, and controls stay aligned on a single row without wrapping.

## [2.0.10] - 2026-08-09

### Added

- "Hide Extension Logs" filter toggle in the Logs Viewer toolbar to suppress Chrome extension heartbeat and WebSocket status logs.

## [2.0.9] - 2026-08-09

### Added

- Real-time log streaming & structured viewer — wired `log:entry` live IPC event streaming from the main process to the renderer; added structured log parsing and `getHistory` fallback in `logger.js` and `preload.js`.

## [2.0.8] - 2026-08-08

### Added

- Multi-version release notes generator script (`scripts/generate-release-notes.js`) to parse and bundle changelog entries between the new release and the last published GitHub tag.

## [2.0.7] - 2026-08-07

### Fixed

- Symmetrical sidebar bottom spacing — removed compounding `pb-6` on `<aside>` and set uniform `py-3` padding on the recording CTA section.

## [2.0.6] - 2026-08-07

### Changed

- Theme-aware Sarvam AI logo — `SarvamIcon` now loads `sarvam-dark.svg` with `dark:invert` for correct contrast in both themes.

## [2.0.5] - 2026-08-06

### Changed

- Conditional Save button in Settings — the "Save Changes" button now only appears when there are actual unsaved changes (`isDirty`).

## [2.0.4] - 2026-08-06

### Changed

- Refined sidebar theme control — cleaned up the theme toggle button label and badge to eliminate duplicate words.

## [2.0.3] - 2026-08-05

### Fixed

- Notion page upload & ID normalization — fixed child page creation payload structure for Notion Pages; added `normalizeNotionId` to handle full URLs or raw UUIDs; improved connection testing to support both Notion Pages and Databases.

## [2.0.2] - 2026-08-04

### Fixed

- Notion token and config persistence — `notionApiKey` was not being persisted due to schema mismatch with `notionToken`; updated `config.js` to register both aliases and keep them synchronized.
- Atomic config updates — Settings save now uses `config.setMultiple` and properly awaits completion.

### Added

- Dynamic app version display — `window.meetmind.app.getVersion()` wired through IPC to reflect the package version automatically in Settings.

## [2.0.1] - 2026-08-03

### Fixed

- STT service card grid overflow — changed to a responsive breakpoint grid so badges and radio buttons no longer clip in narrower windows.
- Radio button dot invisible on light theme — selected-state inner dot corrected to `bg-white dark:bg-zinc-950`.
- Titlebar clearance for sidebar & main content areas.
- Theme toggle active states in Settings — System/Light/Dark buttons now show distinctly colored active rings in both themes.
- Preferences section divider — replaced mixed border classes with a clean horizontal rule.

### Changed

- Centered Settings content area — added `mx-auto` and `w-full` to center the `max-w-3xl` block.
- Removed dead bottom padding on main content area.

## [2.0.0] - 2026-08-01

### Added

- Full light & system theme support — clean light theme palette alongside the obsidian dark theme, with a System (Auto) option that follows OS preference.
- Dynamic OS theme sync — responds to Windows dark/light mode switches in real time via `prefers-color-scheme`.
- Sidebar & Settings theme controls — 3-way controls (System / Light / Dark) with instant visual feedback.
- Persistent theme configuration — user's theme choice is stored in `electron-store` and restored on startup.

### Changed

- Complete component adaptation sweep — overhauled all UI components for crisp contrast in both themes while preserving exact dark theme styling.
- Theme-aware service brand icons — Notion and other icons adapt between dark and light modes.

## [1.7.1] - 2026-07-28

### Fixed

- Release asset filename mismatch for auto-updates — set explicit hyphenated `artifactName` in `electron-builder.yml` to prevent GitHub Releases from replacing spaces with dots, resolving 404 download errors in `electron-updater`.
- Restricted workflow artifact uploads to `dist/desktop/latest.yml` only.

## [1.7.0] - 2026-07-25

### Added

- Gemini 3.7 Flash support — enabled `gemini-3.7-flash` as the primary default AI model for meeting notes summarization.

## [1.6.2] - 2026-07-22

### Fixed

- Unhandled rejection on update download failure — attached `.catch()` to the internal `downloadPromise` in `electron-updater` so rejections no longer escape to the global handler.
- Friendly auto-update error messages — raw 404 URLs replaced with readable messages.
- Service brand icons from asset files — replaced inline SVG components with image imports from `assets/icons/services/` for correct bundling in the packaged app.

## [1.6.1] - 2026-07-20

### Added

- Provider brand icons across Settings — vector SVG icons for Google Cloud STT, Sarvam AI, AssemblyAI, Gemini, and Notion in API keys and service cards.

## [1.6.0] - 2026-07-18

### Added

- Seamless GitHub Releases auto-updates via `electron-updater` — detects, downloads, and applies new releases in the background.
- Background update scheduler & tray notifications — checks run 6 s after launch and every 4 h; tray menu surfaces a "Restart to Update" action when ready.
- Application Updates section in Settings with version badge, Check for Updates button, download progress bar, and automatic updates toggle.
- Update notification toast banner — floating non-intrusive banner with 1-click "Restart & Update" and "Later" actions.
- CI/CD release metadata publishing — `latest.yml` published alongside `.exe` and `.blockmap` for update discovery.

## [1.5.2] - 2026-07-15

### Fixed

- "Object has been destroyed" crash in background mode — resolved when the Chrome extension connected while MeetMind was minimized to tray.
- Protected window lifecycle & IPC dispatching — centralized `sendToRenderer` helper with `isDestroyed()` checks and try-catch safety.
- Window close & single-instance tray management — closing the window cleanly hides to tray without premature `app.isQuitting`.
- Added global `uncaughtException` and `unhandledRejection` guards in the main process.

## [1.5.1] - 2026-07-12

### Changed

- Updated README.md.

## [1.5.0] - 2026-07-10

### Added

- Automated GitHub Actions CI/CD release pipeline — triggers on `package.json` version bump, compiles Windows installer, blockmap, and Chrome extension zip, and publishes to GitHub Releases.
- Templated release description — workflow populates `.github/release_template.md` with version placeholders and extracted changelog entries.
- Cross-platform extension packaging — `scripts/build-extension.js` with PowerShell on Windows, `zip` on Linux/macOS.
- Automated versioning & changelog rule added to `AGENTS.md`.

## [1.4.0] - 2026-07-05

### Added

- Executive Assistant Markdown prompt — default system prompt for Markdown output mode with structured headers, action items table, and next-steps section.
- Dual output mode (JSON / Markdown) — toggle pill in Settings, persisted in `electron-store`.
- Rich prose Markdown viewer — auto-detects `_rawMarkdown` in `NoteViewer.jsx` and renders full markdown with tables, nested bullets, checklists, and inline formatting.
- Native Notion API Markdown upload — converts raw markdown notes directly into native Notion page blocks.
- Smart transcript reuse — `runProcessingPipeline` reuses existing transcript from SQLite to avoid redundant STT API calls on retry.

## [1.3.0] - 2026-06-28

### Added

- Multi-service STT & Gemini integration — AssemblyAI and Sarvam AI (Malayalam-English code-switching) providers, dynamic Gemini model selector, WASAPI audio device probing, and API connection testing in Settings.
- Onboarding guide accordion in Settings for Google Cloud, Sarvam AI, AssemblyAI, Gemini, and Notion setup.
