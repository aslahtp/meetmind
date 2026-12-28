<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/meetmind-wordmark-dark.png">
    <img src="docs/brand/meetmind-wordmark-light.png" alt="MeetMind" width="288">
  </picture>
</h1>

<p><strong>Open-source AI meeting notes app for Windows, macOS and Linux.</strong><br>
Record Google Meet, Zoom or any call, transcribe it, summarize it with Gemini, Claude, OpenAI, DeepSeek, a local model or 12 other providers, and sync the minutes to Notion — no meeting bot joins your call.</p>

<p>
  <a href="https://github.com/aslahtp/meetmind/releases/latest"><strong>Download for Windows, macOS or Linux</strong></a> ·
  <a href="https://aslahtp.github.io/meetmind/">Website</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-faq">FAQ</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

[![Build](https://github.com/aslahtp/meetmind/actions/workflows/release.yml/badge.svg)](https://github.com/aslahtp/meetmind/actions/workflows/release.yml)
[![Version](https://img.shields.io/github/package-json/v/aslahtp/meetmind?style=flat-square&color=F05032&logo=git)](https://github.com/aslahtp/meetmind/releases/latest)
[![License](https://img.shields.io/badge/license-GPL--3.0-22d3ee?style=flat-square&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIGhlaWdodD0iNjQiIHdpZHRoPSI2NCIgdmlld0JveD0iLTEzLjI4IC0yMS43NzkgMzIgMzIiPjxwYXRoIGQ9Ik0yLjcyLTIwLjgwNmMtOC41NzIgMC0xNS41MiA2Ljk1LTE1LjUyIDE1LjUyIDAgNi42NTMgNC4xODggMTIuMzI3IDEwLjA3IDE0LjUzNEwuODQ1LS4yOWMtMi4wMjItLjc2LTMuNDYyLTIuNzEtMy40NjItNC45OTYgMC0yLjk0NiAyLjM5LTUuMzM1IDUuMzM1LTUuMzM1czUuMzM1IDIuMzkgNS4zMzUgNS4zMzVjMCAyLjI4Ny0xLjQ0IDQuMjM3LTMuNDYyIDQuOTk2TDguMTcgOS4yNWM1Ljg4My0yLjIwNyAxMC4wNy03Ljg4IDEwLjA3LTE0LjUzNCAwLTguNTctNi45NS0xNS41Mi0xNS41MnoiIGZpbGw9IiM0MGFhNTQiIHN0cm9rZT0iIzIwNTUyYSIgc3Ryb2tlLXdpZHRoPSIuOTU5IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PC9zdmc+)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4?style=flat-square&logo=data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgODggODgiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgaGVpZ2h0PSI4OCIgd2lkdGg9Ijg4Ij48cGF0aCBkPSJtMCAxMi40MDIgMzUuNjg3LTQuODYuMDE2IDM0LjQyMy0zNS42Ny4yMDN6bTM1LjY3IDMzLjUyOS4wMjggMzQuNDUzTC4wMjggNzUuNDguMDI2IDQ1Ljd6bTQuMzI2LTM5LjAyNUw4Ny4zMTQgMHY0MS41MjdsLTQ3LjMxOC4zNzZ6bTQ3LjMyOSAzOS4zNDktLjAxMSA0MS4zNC00Ny4zMTgtNi42NzgtLjA2Ni0zNC43Mzl6IiBmaWxsPSJ3aGl0ZSIvPjwvc3ZnPg==)](https://github.com/aslahtp/meetmind)
[![macOS](https://img.shields.io/badge/macOS-14.2%2B_(beta)-000000?style=flat-square&logo=apple&logoColor=white)](#macos-app-beta)
[![Linux](https://img.shields.io/badge/Linux-x64_(beta)-fcc624?style=flat-square&logo=linux&logoColor=black)](#linux-app-beta)
[![Electron](https://img.shields.io/badge/Electron-44-47848f?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb?style=flat-square&logo=react)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff?style=flat-square&logo=vite)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-06B6D4?style=flat-square&logo=tailwindcss)](https://tailwindcss.com/)
[![Node.js](https://img.shields.io/badge/Node.js-22.12+-5fa04e?style=flat-square&logo=nodedotjs)](https://nodejs.org/)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-007808?style=flat-square&logo=ffmpeg&logoColor=white)](https://ffmpeg.org/)
[![Gemini](https://img.shields.io/badge/Gemini_API-4285F4?style=flat-square&logo=googlegemini&logoColor=white)](https://aistudio.google.com/)
[![AssemblyAI](https://img.shields.io/badge/AssemblyAI-f97316?style=flat-square&logo=data:image/svg+xml;base64,PHN2ZyBoZWlnaHQ9IjFlbSIgdmlld0JveD0iMCAwIDI0IDI0IiB3aWR0aD0iMWVtIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxwYXRoIGQ9Ik0xMC41OTUgMS41YTMuNjk1IDMuNjk1IDAgMDAtMy40NDQgMi4zNTVMMCAyMi4yNmg1LjQzMmw1LjYyOS0xNC40ODZoLjAwMmEuOTYuOTYgMCAwMTEuNzgyIDBoLjc1VjQuODM1aC0xLjM5M0wxMy40OTggMS41aC0yLjkwMnoiIGZpbGw9IndoaXRlIj48L3BhdGg+PHBhdGggZD0iTTcuMTUxIDMuODU1YTMuNjk1IDMuNjk1IDAgMDEzLjI2LTIuMzVsLS4wMDItLjAwNUgxMy40MDVjMS41MjQgMCAyLjg5My45MzYgMy40NDQgMi4zNTVMMjQgMjIuMjZoLTUuNTI1TDExLjU0IDQuNDEzYTIuNTI4IDIuNTI4IDAgMDAtNC42MDkuMDA2bC4yMi0uNTY0eiIgZmlsbD0icmdiYSgyNTUsMjU1LDI1NSwwLjcpIj48L3BhdGg+PC9zdmc+)](https://www.assemblyai.com/)
[![Sarvam AI](https://img.shields.io/badge/Sarvam_AI-10b981?style=flat-square&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIGZpbGw9Im5vbmUiIHZpZXdCb3g9IjAgMCAyNTMgMjUwIj48ZyBmaWxsPSIjZmZmIj48cGF0aCBkPSJtMjUyIDEwOS0xLTMtMTQtMTctMS0yLTEyLTEwLTEtMWgtMXYtMWwtMS0xNS0xLTItNy0yMi0xLTMtMS0xaC0xbC0zLTEtMTAtMy0xMS0yaC0yMGwtMTEtMTEtMi0xLTIyLTE0aC0ybC0zIDEtMjAgMTFoLTFsLTEgMS0xMyAxMS0xNS0xaC0zbC0yMyAzLTMgMS0xIDF2MWwtMiAyLTggMjEtMSAyLTMgMTctMTQgMTFMMiA5OWwtMSAyLTEgMXYxbDEgMyA3IDIyIDEgMnYxbDggMTMtNCAxNnYybC0xIDIzIDEgM3YxbDEgMSAyIDIgMTkgMTJoMWwxIDEgMTYgNSA3IDE1IDEgMiAxNSAxOCAyIDJ2MWg1bDEwLTEgMTEtMiAxLTFoMmwxNi02IDE1IDdoMmwyMiA1aDRsMS0xIDE3LTE3IDEtMSAxLTIgNS04di0xbDMtNXYtMWgybDE0LTQgMS0xaDFsMjAtMTEgMS0xIDItMXYtMmwxLTF2LTFsMS0yM3YtMmwtMi04LTEtN3YtMWwtMS0xaDF2LTFoMWw3LTExIDEtMSAxLTIgOC0yMXYtMmwxLTF6bS0zOC0yOHYybC0zIDE2djFsLTEgMy0yIDYtMTgtMTMtMS0xaC0xbC0yLTF2LTFsMS0zLTEtMjEgNyAyaDFsMyAxIDE0IDZ6bS0yNSA1NC01IDUgNCA5IDUgMTl2MWwtMSAxLTE5IDRoLTJsLTggMS0yIDctMSAyLTggMTctMSAyLTEtMS0xOC05LTEtMS03LTUtNiA0LTIgMS0xNyA4LTIgMXYtMWgtMWwtNy0xOHYtMmwtMi04aC02bC0zLTFoLTFsLTktMi05LTNoLTFsLTEtMXYtMmw2LTE4IDEtMSAxLTMgMi01LTQtNC0xLTEtMS0xLTYtOC01LTgtMS0yIDItMSAxNS05IDEtMSAyLTEgNi0zdi05bDItMTl2LTJoNGwxNyAyIDIgMSA4IDIgNC03aDF2LTFsMTQtMTMgMS0xIDIgMSAxMyAxNHYxbDEgMSA0IDYgNy0xIDEtMWgxcTExLTIgMjAtMWgxbDEgMnYyMWwtMSA3IDcgNCAyIDEgMTUgMTAgMSAxIDEgMS0xIDFxLTkgMTMtMTIgMTV6TTY3IDg4djRoLTJsLTIgMS0xIDEtMTYgMTAtMS02aC0xdi0zbC0yLTE2di0zbDMtMSAxNi02IDMtMSA0LTF6bTExNi01M2gybDIwIDR2MWw3IDE5djNsMSAydjZsLTEzLTUtMy0xLTExLTItMy05LTEtMy04LTE1em0tMTkgMSAxIDJoMWw4IDE1IDEgMyAyIDUtMjIgMmgtMmwtMSAxLTEtMi0xLTItMTQtMTUgNi0zaDFsMy0xdi0xbDE1LTR6bS01NS0xNiAxLTFoMWwxOC0xMGgxbDE4IDExIDEgMiA3IDYtMTMgNS0zIDEtMiAxLTggNC04LTUtMy0xaC0xbC0xNy03ek05NCAzNmwxLTJoM2wxNyA2djFoMmwxIDEgNCAyaC0xbC0xNSAxNXYxaC0xbC0xIDJoLTFsLTMtMS0xOS0zIDQtOXpNNDMgNTZsMS0yIDgtMTkgMjEtM2gxM2wtOCAxMy0yIDMtNCAxMGgtMWwtOSAyLTMgMS0xNyA2em0tMjYgNzF2LTFsLTEtMS02LTE5di0xbDEtMXE2LTkgMTMtMTVsMTAtOCAyIDE2IDEgNCAzIDEwdjFxMCAxIDAgMGwtNiA3LTEgMS0xIDItOSAxNXptMjQgNzAtMS0xaC0xbC0xOC0xMXYtMjJsMS0yIDItMTAgMTMgMTIgMSAxIDEgMSA4IDUgMSAxdjE0bDMgMTZ6bTE0LTU1LTYgMTktNS0zLTEtMS0xLTEtMTItMTEtMi0yIDEtMyA5LTE0IDEtMSAxLTIgMy00IDUgOCA3IDggMSAyIDEgMS0xIDN6bTYgNjEtMS0zLTMtMTZ2LTlsOCAyIDExIDNoNHYybDEgMnEzIDEwIDggMTlsLTYgMWgtNmwtMTMtMXptNDQgMzItMiAxaC0xbC0xMCAyLTEwIDFoLTFsLTEyLTE2LTEtMmgtMWwtNC05IDE4IDFoM2wxMC0yIDcgOSAxNCAxMnptMjItOS0zIDItMi0yLTEzLTEwLTItMi00LTYgMjAtOSAxLTEgMSAxaDFsMSAxIDE5IDEwLTMgNC0yIDEtMSAxem01Ni0xMC00IDctMSAyLTEgMS0xMyAxNGgtMXEtMTEgMC0yMC00aC0ybC05LTQgMTQtMTAgMS0yIDEtMSA3LTcgMTAgMmg0em0xMS0zM3Y0bC00IDE2LTEgM3YxaC0yMWwtMS0xLTgtMSA5LTE5IDEtMnYtMWgybDItMSAyMS00em0yLTM3LTItNCAxLTEgMi0xIDEzLTE3IDQgNCAxIDEgMSAzIDEgMSA3IDE0djFsMSAxdjFoLTFsLTEgMXYxbC0xMyAxMC0zIDItNiAzem0zMiA0NC0xOCAxMGgtMWwtMSAxLTggMiAzLTE1IDEtNHYtMTBsOS01IDMtMiAxMi05djFsMSA4djJ6bTE2LTc5LTggMjAtMSAxdjFsLTQgNy03LTEzdi0xbC0yLTItNy05IDQtOSAxLTN2LTFsMy0xNSA3IDYgMSAyIDEgMXoiLz48cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGQ9Im0xMzUgMTM0LTkgNy04LTctNy05IDctOSA4LTcgOSA3IDcgOXoiIGNsaXAtcnVsZT0iZXZlbm9kZCIvPjwvZz48L3N2Zz4=)](https://dashboard.sarvam.ai/)
[![Groq](https://img.shields.io/badge/Groq-f55036?style=flat-square)](https://groq.com/)
[![Claude](https://img.shields.io/badge/Claude_API-D97757?style=flat-square&logo=anthropic&logoColor=white)](https://console.anthropic.com/)
[![OpenAI](https://img.shields.io/badge/OpenAI-412991?style=flat-square&logo=openai&logoColor=white)](https://platform.openai.com/)
[![Deepgram](https://img.shields.io/badge/Deepgram-13EF93?style=flat-square)](https://deepgram.com/)
[![OpenRouter](https://img.shields.io/badge/OpenRouter-6566F1?style=flat-square)](https://openrouter.ai/)
[![Ollama](https://img.shields.io/badge/Ollama-000000?style=flat-square&logo=ollama&logoColor=white)](https://ollama.com/)
[![Google STT](https://img.shields.io/badge/Google_STT-4285f4?style=flat-square&logo=googlecloud&logoColor=white)](https://cloud.google.com/speech-to-text)
[![Notion](https://img.shields.io/badge/Notion-000000?style=flat-square&logo=notion)](https://www.notion.so/)
[![Chrome Extension](https://img.shields.io/badge/Chrome_Extension-MV3-4285F4?style=flat-square&logo=googlechrome)](https://developer.chrome.com/docs/extensions/)

</div>

## What is MeetMind?

**MeetMind is a free, open-source (GPL-3.0) desktop app for Windows 10 and 11, macOS 14.2+ (beta) and Linux (beta) that turns online meetings into written meeting notes.** It records your computer's system audio and your microphone at the same time, sends the recording to the speech-to-text service you choose (12 engines, including **Deepgram**, **AssemblyAI**, **OpenAI**, **ElevenLabs**, **Google Cloud**, **Azure AI Speech**, **Sarvam AI** and **Groq**), and uses the language model you choose (17 providers, including **Google Gemini**, **Anthropic Claude**, **OpenAI**, **xAI Grok**, **DeepSeek**, **Qwen**, **OpenRouter** and local models through **Ollama** or **LM Studio**) to write a speaker-labelled summary with decisions and action items. Notes are stored locally in SQLite and can be exported to PDF, copied as Markdown or pushed to a **Notion** page. On Windows and Linux, when Google Meet, Zoom or Teams starts using your microphone, a small overlay offers to start recording; an optional **Chrome extension** also adds a record button inside Meet and Zoom tabs.

Because MeetMind records audio on your own computer, nothing joins the meeting as a participant, and it works with any app that plays sound — Google Meet, Zoom, Microsoft Teams, Slack huddles, Discord, or a local recording file.

<p align="center">
  <picture>
    <img src="docs/screenshots/home.png" alt="MeetMind dashboard showing meeting stats and a list of recent recorded meetings" width="800">
  </picture>
</p>

> [!TIP]
> **Can I use MeetMind for free?**
> Yes. The app is free and open source; you bring your own API keys. Notes can be free: new installs start on **OpenRouter Free** (OpenRouter's free models, no card needed), and **Gemini** and **Groq** both have free tiers that cover a moderate number of meetings per day, and **AssemblyAI's** $50 signup credit lasts a long time if you only use it for MeetMind.

## Contents

- [How it works](#-how-it-works)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Install](#-install)
- [Developer setup](#-developer-setup)
- [Building for production](#-building-for-production)
- [FAQ](#-faq)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🧭 How it works

1. **Record.** Click the MeetMind button in Google Meet or Zoom, press **Record** in the app, or accept the reminder when a calendar meeting starts. MeetMind captures system audio (WASAPI loopback on Windows, Core Audio on macOS, PulseAudio or PipeWire on Linux) and your microphone together.
2. **Transcribe.** When you stop, the audio goes to your chosen speech-to-text engine, which returns a transcript with speaker labels (diarization).
3. **Summarize.** The language model you choose (Gemini, Claude, OpenAI, DeepSeek, a local Ollama model and more) turns the transcript into meeting minutes — an executive summary, agenda, key decisions and an action items table with owners, deadlines and priorities — as Markdown or structured JSON.
4. **Share.** Read and search notes and transcripts in the app, export a PDF, copy Markdown, or sync a formatted page to Notion automatically.

---

## 🚀 Features

- **System audio + microphone recording**: records both sides of any call on Windows, macOS and Linux, with FFmpeg bundled or installed from inside the app.
- **Pause and resume**: pause from the app, the meeting overlay or the tray for a private moment or a break. Nothing is recorded meanwhile, and the transcript marks the gap.
- **Choice of speech-to-text**: 12 engines, grouped in Settings: cloud platforms (Google Cloud Speech-to-Text v1/v2, Azure AI Speech, OpenAI, Mistral Voxtral), speech specialists (AssemblyAI, Deepgram Nova-3, ElevenLabs Scribe, Speechmatics, Gladia, Rev.ai) and Indic/fast engines (Sarvam AI, Groq Whisper), with a model picker for each. All label speakers (diarization) except Groq Whisper and OpenAI's default `gpt-transcribe` (pick `gpt-4o-transcribe-diarize` for speaker labels).
- **English–Indic code-switching**: accurate transcripts of mixed-language meetings with Sarvam AI's `saaras:v4` model (plus `saaras:v3` under older models), Deepgram's multilingual Nova-3, Speechmatics' bilingual packs (such as `en_ta`), Gladia's code-switching or Azure's Indian locales.
- **Choice of note-generation model**: 17 providers, grouped in Settings: frontier labs (Google Gemini, Anthropic Claude, OpenAI, xAI Grok, Mistral AI), open-weight labs (DeepSeek, Qwen, Kimi, GLM, MiniMax), fast inference and model hubs (Groq, OpenRouter, Together AI, Fireworks AI) and local & custom (Ollama, LM Studio, or any OpenAI-compatible endpoint such as vLLM or LiteLLM), each with curated current models, a collapsible older-models picker and an optional custom model ID. Two free picks are suggested at the top: **OpenRouter Free** (OpenRouter's free models router, the default for new installs) and the **Gemini free tier**. Every provider except Gemini, Claude, GLM, MiniMax and Groq can list the models it offers with **Load available models**. Executive-style Markdown or structured JSON notes, a live preview of the notes as the model writes them, an editable system prompt, and an automatic fallback that can be any provider and model (for example Groq first, Gemini as backup).
- **Easy to extend**: every speech-to-text and LLM engine is a small self-describing module, so adding a provider needs one file and one registry line (see [docs/ADDING_PROVIDERS.md](docs/ADDING_PROVIDERS.md)).
- **Automatic meeting detection** (beta on macOS): when Google Meet, Zoom or Microsoft Teams starts using your microphone, a floating overlay offers to record, then shows the timer, a "Meeting ended?" prompt and processing status. No browser extension needed.
- **Optional Google Meet and Zoom extension**: a floating overlay inside the Chrome tab with one-click recording and live processing status.
- **Calendar integration**: add up to 5 calendars (any ICS link from Google, Outlook, Apple iCloud and others, with no setup, or a Google account through your own OAuth client) to see upcoming meetings on the dashboard and get a notification to start recording when one begins.
- **Notes that know the meeting**: a recording is matched to its calendar event, and the event's agenda and the names of the people invited go to your notes provider with the transcript, which helps it get names and terms right. Email addresses, links and dial-in details are never sent, and one switch in Settings turns it off.
- **Rename speakers**: change "Speaker 1" to "Anil" once, and the transcript, action item owners, notes, PDF and Notion page follow, with names suggested from the calendar invite.
- **Notion sync**: notes become native Notion blocks (headings, tables, to-dos); re-syncing replaces the old page instead of duplicating it.
- **PDF and Markdown export**: save dated PDFs (optionally with the transcript) or copy the notes as Markdown.
- **Import existing audio or transcripts**: process WAV, MP3, M4A, MP4, WebM and other files, or paste a transcript to skip speech-to-text.
- **Local-first storage**: recordings, transcripts and notes stay on your computer (notes and transcripts in a local SQLite database); retries reuse the saved transcript instead of paying for transcription twice. Settings › Storage shows how much space recordings take and can delete old ones automatically, keeping their notes and transcripts.
- **Automatic backups**: meetings, transcripts, notes and settings are backed up daily (or as often as you choose) on your computer, with an optional password-protected copy in a folder such as OneDrive, Google Drive or a USB drive. A damaged meetings file is repaired from the newest backup.
- **Restore what you need**: pick single meetings to bring back, or an earlier version of one, and undo it if you change your mind. You can also save everything, including audio, to one file and move it to another computer.
- **Encrypted API keys**: keys, the Notion token and calendar logins are encrypted by Windows, or by the system keyring on Linux; on macOS you can turn on Keychain encryption in Settings › System.
- **Search across every meeting**: titles, notes and transcripts, ranked by relevance, with related words, typo tolerance and the matching passage highlighted; filter a transcript by speaker.
- **Light and dark themes**, keyboard-accessible UI, and in-app updates from GitHub Releases, shown in the top bar and optionally downloaded and installed automatically while MeetMind sits idle in the tray.

---

## 📸 Screenshots


| Markdown meeting minutes | Decisions & action items |
| :---: | :---: |
| <img src="docs/screenshots/markdown-notes.png" alt="Markdown meeting minutes with a header, executive summary and agenda" width="400"> | <img src="docs/screenshots/markdown-action-items.png" alt="Key decisions and an action items table with owners, deadlines and status" width="400"> |
| Executive-style minutes in Markdown: meeting header, summary and agenda | Numbered decisions and an action items table with owner, deadline and status |
| **Transcript** | **Output format** |
| <img src="docs/screenshots/transcript.png" alt="Searchable speaker-labelled transcript" width="400"> | <img src="docs/screenshots/output-format.png" alt="Notes settings with the Markdown output format selected" width="400"> |
| Speaker-labelled transcript you can search and filter by speaker | Choose Markdown minutes or structured JSON notes, and edit the system prompt |
| **Dark theme** | **JSON notes** |
| <img src="docs/screenshots/markdown-notes-dark.png" alt="Markdown meeting minutes in the dark theme" width="400"> | <img src="docs/screenshots/json-notes.png" alt="Structured JSON notes with identified speakers and prioritised action items" width="400"> |
| Full dark theme Support | The structured alternative: identified speakers and prioritised action items |


---

## 📦 Install

### Windows app

1. Download `MeetMind-Setup-x.y.z.exe` from the [latest GitHub release](https://github.com/aslahtp/meetmind/releases/latest) and run it.
2. Open MeetMind → **Settings → Transcription** and pick a speech-to-text engine. Two free picks are suggested at the top:
   - **AssemblyAI** (the default; free hours when you sign up, labels speakers): paste your AssemblyAI API key.
   - **Google Cloud Speech-to-Text**: enter your Google Cloud API key and project ID (see [GCS setup](docs/GCS-SETUP.md) for long recordings).
   - **Sarvam AI**: paste your Sarvam AI API key (best for meetings that mix English with Indic languages).
   - **Groq Whisper** (suggested; ongoing free tier): paste your Groq API key ([get one in the Groq console](https://console.groq.com/keys)). Fast and free, but no speaker labels.
   - **Deepgram**, **OpenAI**, **ElevenLabs Scribe**, **Speechmatics**, **Gladia**, **Rev.ai**, **Mistral Voxtral** or **Azure AI Speech**: paste that service's API key (Azure also needs your Speech resource's region).

   Each engine has a model picker below its key.
3. In **Settings → Notes**, keep the suggested **OpenRouter Free** (free; [API key from OpenRouter](https://openrouter.ai/settings/keys), no credit needed) or choose another provider, for example **Gemini** (free tier) ([API key from Google AI Studio](https://aistudio.google.com/app/apikey)), **Claude** ([API key from the Anthropic console](https://console.anthropic.com/settings/keys)), **OpenAI**, **DeepSeek**, **OpenRouter** (hundreds of models with one key) or **Ollama** (runs on your computer, no key), and pick a model. Optionally set a fallback provider and model in case the first one fails (Groq's free tier can reject very long transcripts).
4. In **Settings → System**, click **Download & Install FFmpeg** if it is not already installed.
5. Optional: in **Settings → Integrations**, connect **Notion** and add your **calendars** (paste a calendar's ICS link, or sign in with Google).

Every API key field in Settings has a "How to get a key" guide next to it.

### macOS app (beta)

MeetMind for macOS needs **macOS 14.2 or later**. It's a beta: it isn't signed by Apple yet, and nobody on the project has a Mac to test on, so please [report](https://github.com/aslahtp/meetmind/issues) what doesn't work.

1. From the [latest GitHub release](https://github.com/aslahtp/meetmind/releases/latest), download `MeetMind-x.y.z-arm64.dmg` for Apple silicon (M1 and later) or `MeetMind-x.y.z-x64.dmg` for Intel Macs. Open it and drag **MeetMind** to **Applications**.
2. Open MeetMind. macOS will say it can't verify the developer. Click **Done**, then open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to the MeetMind message. (On macOS 15 and later, Control-clicking the app and choosing Open no longer works for unsigned apps.)
3. Set up your keys as in steps 2–3 above. FFmpeg is already included.
4. In **Settings → System → Permissions**, allow **Microphone** and **Screen & System Audio Recording**. The second one is what records the other participants, and lets MeetMind recognise meetings in a browser.
5. Play a video and use **Settings → System → Test system audio** to check that MeetMind hears your Mac's audio. If the selected method stays silent, try the others and pick the one that works.

Because the beta isn't signed, macOS forgets its permissions after each update (allow them again), and updates are installed by downloading the new DMG: MeetMind tells you when one is available and opens the release page.

To check that a download really was built by this repository's release workflow (releases from 4.6.1 on carry signed build-provenance attestations), use the [GitHub CLI](https://cli.github.com/):

```bash
gh attestation verify MeetMind-x.y.z-arm64.dmg --repo aslahtp/meetmind
```

### Linux app (beta)

MeetMind for Linux is a beta for x64 desktops (Ubuntu 22.04, Debian 12, Fedora 38 or newer, or similar). It records what your default output device plays through PulseAudio or PipeWire, which needs `pactl` from the `pulseaudio-utils` package (most desktops have it).

1. From the [latest GitHub release](https://github.com/aslahtp/meetmind/releases/latest), download one of:
   - `MeetMind-x.y.z-amd64.deb` for Ubuntu, Debian and derivatives, and install it with `sudo apt install ./MeetMind-x.y.z-amd64.deb`.
   - `MeetMind-x.y.z-x86_64.AppImage` for any distribution. Make it executable (`chmod +x MeetMind-*.AppImage`) and run it. AppImages need FUSE 2 (`sudo apt install libfuse2t64` on Ubuntu 24.04 and later).
2. Set up your keys as in steps 2–3 above. FFmpeg is already included.
3. Play a video and use **Settings → System → System audio → Test** to check that MeetMind hears your computer's audio. That card also shows whether `pactl` found your audio server.

The AppImage updates itself like the Windows app; with the `.deb`, MeetMind tells you when a new version is out and you install the new package. `meetmind://` links open the app when it's installed from the `.deb`.

### Meeting detection

MeetMind watches for calls on its own: when Google Meet, Zoom or Teams (in a browser or the desktop app) starts using your microphone, a slim overlay unfolds at the top centre of the screen with a **Record** button (if the overlay can't be shown, a system notification offers to record instead). If you don't answer within 2 minutes, the prompt closes and won't come back for that meeting. Turn it off in **Settings → General → Meeting detection**. On Linux, browser meetings are recognised from window titles, which only X11 sessions expose (MeetMind runs through XWayland when it can); on a Wayland-only session it still detects the Zoom desktop app, and the Chrome extension covers browser meetings. On macOS (beta), the Zoom and Teams apps are detected as they are; meetings in a browser also need the Screen & System Audio Recording permission, because MeetMind recognises them by the window title. It reads titles only while one of these browsers or apps is using the microphone, and they never leave your Mac.

### Chrome extension (optional)

The extension adds a record button inside Google Meet and Zoom tabs. You don't need it for meeting detection.

1. Download and extract `meetmind-extension.zip` from the [latest release](https://github.com/aslahtp/meetmind/releases/latest).
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder.

The extension only talks to the MeetMind desktop app over a local WebSocket (`127.0.0.1`); keep the app running while you use it.

---

## 💻 Developer setup

Requires Windows, macOS 14.2+ or Linux (x64), Node.js 22.12+ and [pnpm](https://pnpm.io/).

### 1. Clone and install

```bash
git clone https://github.com/aslahtp/meetmind.git
cd meetmind
pnpm install
```

### 2. FFmpeg

Fetch the pinned, checksum-verified FFmpeg build for your OS (the same one the releases ship):

```bash
pnpm run fetch-ffmpeg                     # Windows: assets/ffmpeg/ffmpeg.exe, ffprobe.exe
pnpm run fetch-ffmpeg -- --arch arm64     # macOS: just your Mac's architecture (or x64)
pnpm run fetch-ffmpeg                     # Linux: assets/ffmpeg/linux-x64/ffmpeg, ffprobe
```

Alternatively, let the app install it (**Settings → System → Download & Install FFmpeg**), or on macOS just `brew install ffmpeg` (on Linux, your distribution's `ffmpeg` package works too).

### 3. Run

```bash
pnpm run dev
```

This packages the extension, starts the Vite dev server and launches Electron with DevTools open.

### 4. Chrome extension

Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder in this repository.

### 5. API keys

On first run, open **Settings** and add:

- **Speech-to-text**: an API key for the engine you pick (Google Cloud, Azure, OpenAI, Mistral, AssemblyAI, Deepgram, ElevenLabs, Speechmatics, Gladia, Rev.ai, Sarvam AI or Groq).
- **Notes**: an API key for the provider you pick, for example Gemini ([get it here](https://aistudio.google.com/app/apikey)), Groq ([get it here](https://console.groq.com/keys)) or Anthropic Claude ([get it here](https://console.anthropic.com/settings/keys)), or a running Ollama or LM Studio server (no key). One Groq, OpenAI or Mistral key covers both speech-to-text and notes.
- **Notion** (optional): an integration token and a parent page or database ID.

See [AGENTS.md](AGENTS.md) for an architecture overview of the main process, renderer, processing pipeline and extension bridge.

---

## 🚢 Building for production

**Windows:** fetch FFmpeg into `assets/ffmpeg/` first, then build:

```bash
pnpm run fetch-ffmpeg
pnpm run build
```

This produces the Windows installer (`dist/desktop/MeetMind-Setup-X.Y.Z.exe`) and the Chrome extension zip (`dist/meetmind-extension.zip`).

**macOS** (on a Mac): fetch FFmpeg for both architectures, then build both DMGs:

```bash
pnpm run fetch-ffmpeg
pnpm run build:mac
```

This produces `dist/desktop/MeetMind-X.Y.Z-arm64.dmg` and `MeetMind-X.Y.Z-x64.dmg`, ad-hoc signed, plus the zips and `latest-mac.yml` the in-app update check reads. Signing with an Apple Developer ID is prepared but off: see [docs/MAC_SIGNING.md](docs/MAC_SIGNING.md).

**Linux** (on Linux, x64): fetch FFmpeg, then build the AppImage and `.deb`:

```bash
pnpm run fetch-ffmpeg
pnpm run build:linux
```

This produces `dist/desktop/MeetMind-X.Y.Z-x86_64.AppImage`, `MeetMind-X.Y.Z-amd64.deb` and the `latest-linux.yml` the AppImage's update check reads.

Releases are built by GitHub Actions, which also runs a `--smoke` self-test of each app.

> [!CAUTION]
> Never commit downloaded FFmpeg binaries, as they exceed GitHub's 100MB file size limit.

---

## ❓ FAQ

### Is MeetMind free?

Yes. MeetMind is free and open source under the GPL-3.0 license. You pay only for the AI services you connect, and OpenRouter's free models, Gemini and Groq (free tiers) and AssemblyAI (signup credit) can be used at no cost for moderate use.

### Does a bot join my meeting?

No. MeetMind records the audio playing on your own computer plus your microphone, so no extra participant appears in Google Meet, Zoom or Teams.

### Which meeting apps does it work with?

Any app that plays audio on your computer: Google Meet, Zoom, Microsoft Teams, Slack, Discord, Webex and others. On Windows and Linux, for Google Meet, Zoom and Teams, MeetMind also detects the call and offers to start recording; the optional Chrome extension adds a record button inside Meet and Zoom tabs.

### Does MeetMind work on macOS or Linux?

macOS: yes, as a beta for macOS 14.2 and later on Apple silicon and Intel Macs (see [macOS app](#macos-app-beta)). It records system audio with the Core Audio capture added in macOS 14.2 and detects meetings like the Windows app. Linux: yes, as a beta for x64 (an AppImage and a `.deb`; see [Linux app](#linux-app-beta)). It records system audio through PulseAudio or PipeWire and detects meetings like the Windows app, except browser meetings on Wayland-only sessions.

### Where is my data stored? Is it private?

Recordings, transcripts and notes are stored locally on your computer. There is no MeetMind server or account: audio is sent only to the speech-to-text provider you choose, and the transcript only to the note-generation provider you choose, using your own API keys. If you connect a calendar, the matched event's title, time, organizer, description and the names of the people invited go to that provider too (never email addresses, links or phone numbers); turn off **Settings → Notes → Use calendar details** to send nothing from your calendar. With Ollama or LM Studio the notes are written on your own computer, so the transcript never leaves it. Notion sync is optional. Settings › Storage shows how much space recordings take, and "Keep recordings" can delete recordings older than a chosen period while keeping their notes and transcripts. MeetMind also backs up meetings, transcripts, notes and settings on your computer by itself, without recordings. To be safe if the laptop is lost, choose a second folder in Settings › Storage › Backup, such as OneDrive or a USB drive, and set a password to encrypt those copies. A meeting you delete stays in backups until they expire (30 days by default) or you delete them there.

### Which languages are supported?

Language support depends on the speech-to-text engine you choose. For meetings that mix English and Indic languages, use Sarvam AI's `saaras:v4` model (`saaras:v3` is also available under older models), which handles code-switching within a sentence. Deepgram (`multi`), Speechmatics (bilingual packs such as `en_ta`), Gladia (several languages with code-switching), ElevenLabs Scribe v3 and Azure AI Speech (Indian locales) also handle mixed-language meetings. Groq's Whisper models support many languages including Indic languages but are weaker on mixed-language speech.

### How is MeetMind different from Otter.ai or Fireflies.ai?

Hosted note takers such as Otter.ai and Fireflies.ai are subscription services that typically join calls as a bot and keep recordings on their servers. MeetMind is an open-source desktop app: it records locally without a bot, lets you choose the transcription provider, stores notes on your machine, and costs nothing beyond your own API usage.

### Can I get notes for a recording I already have?

Yes. Use **Import audio** on the dashboard to process an existing WAV, MP3, M4A, MP4, WebM or similar file, or **Paste transcript** to generate notes from text you already have.

### Do I need Notion?

No. Notion sync is optional. Notes are always available in the app and can be exported as PDF or copied as Markdown.

---

## 🤝 Contributing

Bug reports, feature ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and report security issues privately as described in [SECURITY.md](SECURITY.md).

If MeetMind is useful to you, consider giving the repository a ⭐ so others can find it.

---

## 📄 License

[GPL-3.0](LICENSE) © 2026 Aslah

## Star History

<a href="https://www.star-history.com/?repos=aslahtp%2Fmeetmind&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=aslahtp/meetmind&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=aslahtp/meetmind&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=aslahtp/meetmind&type=date&legend=top-left" />
 </picture>
</a>
