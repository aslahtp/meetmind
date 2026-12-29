# Security Policy

## Supported versions

Only the [latest release](https://github.com/aslahtp/meetmind/releases/latest) of MeetMind receives security fixes. The app checks for updates from GitHub Releases in **Settings → System**.

## Reporting a vulnerability

Please do not open a public issue for security problems. Report them privately through [GitHub's vulnerability reporting](https://github.com/aslahtp/meetmind/security/advisories/new) with:

- the affected version and component (desktop app, Chrome extension, or build/release pipeline),
- steps to reproduce, and
- the impact you observed.

You should get an acknowledgement within a few days. Once a fix is released, the advisory will be published with credit to the reporter unless you prefer to stay anonymous.

## Scope

MeetMind stores API keys and meeting data locally. API keys, the Notion token and calendar logins are encrypted with the operating system's key storage on Windows, on Linux when a system keyring is available, and on macOS when the user turns it on; this protects a copied settings file, not against malware running as the same user. Meetings and recordings are not encrypted, except in a backup made with a password. Automatic backups on the computer, and the copy of the meetings file that 4.27.1 keeps for 30 days (`meetmind-before-4.27.1.db`), are not encrypted either and never contain keys; copies in a folder the user chooses are encrypted, and contain keys, only if a password is set. MeetMind also exposes a WebSocket server on `127.0.0.1` (ports 39842–39852) that only accepts `chrome-extension://` origins. Issues in these areas, in the Chrome extension, or in how audio, transcripts and calendar details are sent to third-party providers are in scope (for example, an email address or join link from a calendar event reaching the notes provider), as are a key ending up in a log or in a backup without a password, and a crafted backup file changing anything it shouldn't. Vulnerabilities in the third-party services themselves (the speech-to-text and note-generation providers you connect, such as Google Cloud, Deepgram, OpenAI, Anthropic or OpenRouter, a local model server such as Ollama, and Notion) should be reported to those vendors.
