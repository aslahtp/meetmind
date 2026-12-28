// App settings as `getConfig()` returns them. Source: electron/utils/config.ts (schema + getConfig()).
// Provider credential keys come from the provider registries (`providerConfigKeys()`); the ones that
// exist today are listed explicitly below, so a new provider that adds a key adds it here too.

import type { AutoBackupFrequency } from './backup';
import type { CalendarSyncMinutes, StoredCalendarSource } from './calendar';
import type { EffectiveTheme } from './overlay';

/** Setting for the app's colour theme (`system` follows the OS). */
export type ThemeSetting = EffectiveTheme | 'system';

/** macOS only: how system audio is captured (electron/audio/mac-capture.ts). */
export type MacCaptureStrategy = 'screen' | 'frame' | 'picker';

/** `llmFallback`: any provider/model to retry with; an empty object means disabled. */
export interface LlmFallback {
  provider?: string;
  model?: string;
}

/** Credentials and options contributed by the STT / LLM providers. */
export interface ProviderConfigFields {
  geminiApiKey: string;
  geminiThinkingLevel: string;
  claudeApiKey: string;
  claudeEffort: string;
  groqApiKey: string;
  groqReasoningEffort: string;
  groqSttLanguage: string;
  groqSttPrompt: string;
  sarvamApiKey: string;
  sarvamMode: string;
  sarvamLanguageCode: string;
  sarvamKeyterms: string;
  assemblyAiApiKey: string;
  assemblyAiPrompt: string;
  assemblyAiKeyterms: string;
  assemblyAiLanguage: string;
  googleApiKey: string;
  googleCloudProjectId: string;
  googleCloudLocation: string;
  googleLanguage: string;
  googleCloudStorageBucket: string;
  googleCloudStorageKeyPath: string;
  // OpenAI (LLM + STT)
  openaiApiKey: string;
  openaiReasoningEffort: string;
  openaiSttLanguage: string;
  openaiSttPrompt: string;
  // xAI
  xaiApiKey: string;
  xaiReasoningEffort: string;
  // Mistral (LLM + Voxtral STT)
  mistralApiKey: string;
  mistralReasoningEffort: string;
  voxtralLanguage: string;
  voxtralContext: string;
  // DeepSeek
  deepseekApiKey: string;
  deepseekReasoningEffort: string;
  // Qwen (Alibaba Model Studio)
  qwenApiKey: string;
  qwenRegion: string;
  qwenThinking: string;
  // Kimi (Moonshot)
  moonshotApiKey: string;
  moonshotRegion: string;
  moonshotReasoningEffort: string;
  // GLM (Z.ai)
  zaiApiKey: string;
  zaiRegion: string;
  zaiThinking: string;
  // MiniMax
  minimaxApiKey: string;
  minimaxRegion: string;
  minimaxPlanApiKey: string;
  minimaxPlanRegion: string;
  // OpenRouter, Together AI, Fireworks
  openrouterApiKey: string;
  togetherApiKey: string;
  fireworksApiKey: string;
  // Local and custom servers
  ollamaBaseUrl: string;
  ollamaContextSize: string;
  lmstudioBaseUrl: string;
  customLlmBaseUrl: string;
  customLlmApiKey: string;
  // Deepgram
  deepgramApiKey: string;
  deepgramLanguage: string;
  deepgramKeyterms: string;
  deepgramRegion: string;
  // ElevenLabs
  elevenlabsApiKey: string;
  elevenlabsLanguage: string;
  elevenlabsKeyterms: string;
  // Speechmatics
  speechmaticsApiKey: string;
  speechmaticsLanguage: string;
  speechmaticsVocab: string;
  speechmaticsRegion: string;
  // Gladia
  gladiaApiKey: string;
  gladiaLanguages: string;
  gladiaVocab: string;
  // Rev.ai
  revaiApiKey: string;
  revaiLanguage: string;
  revaiVocab: string;
  revaiRegion: string;
  // Azure AI Speech
  azureSpeechKey: string;
  azureSpeechRegion: string;
  azureSpeechLocales: string;
  azureSpeechPhrases: string;
}

export interface Config extends ProviderConfigFields {
  // Notion. The `*Api*` / `*Page*` pairs are aliases of each other (setConfig keeps them in sync).
  notionToken: string;
  notionApiKey: string;
  notionDatabaseId: string;
  notionPageId: string;
  notionUploadTranscript: boolean;

  // Engines: id of the active provider, and the chosen model per provider id.
  llmProvider: string;
  llmModels: Record<string, string>;
  llmFallback: LlmFallback;
  sttService: string;
  sttModels: Record<string, string>;

  // Notes. `systemPrompt` / `geminiSystemPrompt` and `noteOutputMode` / `promptOutputMode` are aliases.
  systemPrompt: string;
  geminiSystemPrompt: string;
  /** Output format of the notes (default `'json'`). */
  noteOutputMode: string;
  promptOutputMode: string;
  /** Write the notes again after speakers are renamed, instead of only replacing the names in them. */
  regenerateNotesOnSpeakerRename: boolean;
  /** Give the notes model the matched calendar event: title, time, names of the people invited, description. */
  useCalendarContext: boolean;
  language: string;
  enableDiarization: boolean;
  minSpeakers: number;
  maxSpeakers: number;

  // Audio devices for the FFmpeg fallback.
  systemAudioDevice: string;
  micDevice: string;
  macCaptureStrategy: MacCaptureStrategy;

  // App behaviour.
  autoLaunch: boolean;
  theme: ThemeSetting;
  websocketPort: number;
  onboardingComplete: boolean;
  autoCheckUpdates: boolean;
  autoInstallUpdates: boolean;
  hideLogsInSidebar: boolean;
  pinNotesViewToggle: boolean;
  showAudioWaveform: boolean;
  dashboardRecentLimit: number;

  // Meeting detection.
  meetingDetection: boolean;
  recordUsesDetectedMeeting: boolean;

  // Calendars. Sources hold credentials: `getConfig()` returns them as stored (main process only);
  // `config:get` leaves them out, and the renderer uses the redacted `calendar:*` channels.
  calendars: StoredCalendarSource[];
  calendarSyncMinutes: CalendarSyncMinutes;

  // PDF export and recordings storage.
  pdfExportDir: string;
  pdfIncludeTranscript: boolean;
  /** Days to keep recordings' audio; 0 = forever. */
  recordingRetentionDays: number;
  autoBackup: AutoBackupFrequency;
  /** How long automatic backups are kept: 30, 90 or 365 days. */
  autoBackupKeepDays: number;
  /** Folder that gets a second copy of each automatic backup; empty = none. Its password is never sent to the renderer. */
  autoBackupFolder: string;
}

/** What the renderer gets from `config:get` (everything but the calendar sources). */
export type RendererConfig = Omit<Config, 'calendars'>;

export type ConfigKey = keyof Config;

/** Input of `config:set-multiple` (`calendars` is ignored there). */
export type ConfigUpdate = Partial<Config>;

/** `secrets:status`: how API keys, the Notion token and calendar logins are saved (electron/utils/secrets.ts). */
export interface KeyStorageStatus {
  /** `locked`: saved encrypted, but the system won't decrypt them right now. */
  state: 'encrypted' | 'plain' | 'locked';
  /** Why they are plain text. */
  reason?: 'no-keyring' | 'mac-off' | 'unavailable';
  /** How many settings can't be decrypted. */
  locked: number;
  /** The macOS switch; null on other systems, which have none. */
  macSwitch: boolean | null;
}

/** `config:autoLaunchStatus` */
export interface AutoLaunchStatus {
  openAtLogin: boolean;
  /** Dev builds never register for launch at login. */
  isDev?: boolean;
  /** Windows / Linux: the user turned the startup entry off in the system's settings. */
  disabledInSystem?: boolean;
  error?: string;
}
