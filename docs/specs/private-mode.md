# 4.29: Private mode

**Status:** proposed, less detailed than 4.27 and 4.28. **Size:** M. Part of the [roadmap](../ROADMAP.md).

## Problem

Notes can be written by a local model, but audio always goes to a cloud service. People with confidential meetings can't use MeetMind fully on their own machine or network.

## 1. Your own transcription server (S/M)

- A new provider, "Custom (OpenAI-compatible)", in `electron/providers/stt/`, matching `llm/custom.ts`: base URL, optional key, model name, optional language.
- It sends the same request as the OpenAI and Groq engines through `transcribeInChunks()`. Groq's `verbose_json` parsing can move to `providers/shared/` and be used by both.
- Ask for `verbose_json`, and accept a plain `text` answer, because servers differ.
- **Servers to try:** speaches (formerly faster-whisper-server) documents `/v1/audio/transcriptions`. For whisper.cpp's own server, check its README for the path and formats before writing the guide. Neither has been tested with MeetMind yet.
- **No speaker labels** from most Whisper servers. Say so on the card. Speakers can't be renamed one by one if everyone is "Speaker 1".
- A local model can be slow. Timeouts must allow for a long meeting on a laptop without a graphics card.

## 2. "Stays on your network" badge (S)

- Shown when the transcription engine, the notes model **and the fallback notes model** all point to this computer or a private address, and Notion upload is off.
- It must never be wrong. If any address can't be checked, don't show it. A server at a local address can still forward data elsewhere, so the text says "MeetMind sends this meeting only to servers on your network", not "nothing leaves".
- A public `http://` address gets a warning that audio would travel unencrypted.

## 3. Masking (M)

- A switch, off by default, that replaces email addresses, phone numbers and card numbers with `[email]`, `[phone]` and `[card]` in what is sent to the notes model and Notion.
- The transcript stored on the computer keeps the original text.
- A pure function in `electron/services/`, applied to the transcript, the scratchpad and the calendar block just before the prompt is built. Card numbers are checked with the Luhn checksum to avoid masking order numbers.

**Be honest about its limits in Settings:**
- The transcription provider has already heard everything. Masking only protects the later steps.
- Numbers spoken as words ("nine eight four...") or in another language will often be missed.
- Names and other private details are not masked.

## Tests

- **Unit:** the provider against mocked servers (`verbose_json`, plain text, errors); address checks, including IPv6 and names that aren't IP addresses; masking with Indian and international phone formats, and numbers that must be kept.
- **End to end:** a fake local transcription server and a fake local model, then check that the app contacted no other host while processing.
- **By hand:** a mixed English and Indic recording on a real local server, to learn how good it is.

## Decisions needed

1. Is masking worth building, given its limits? **Suggested:** ship parts 1 and 2 first. They protect far more.
