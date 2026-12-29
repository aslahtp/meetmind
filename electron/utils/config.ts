import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';
import Store from 'electron-store';
import type { CalendarSyncMinutes, Config, KeyStorageStatus, LlmFallback, ProviderConfigFields, RecoveryNotice, ThemeSetting } from '../shared';
import { createSecretStore, type SecretCipher } from './secrets';
import { DEFAULT_SYSTEM_PROMPT } from '../services/prompts';
import { DEFAULT_LLM, DEFAULT_STT, sttRegistry, llmRegistry, providerConfigKeys, deprecatedModelMaps } from '../providers';
import type { Registry } from '../providers/registry';
import { migrateLegacyModels, migrateProviderModels } from './configMigration';
import { LEGACY_GOOGLE_KEYS, DEFAULT_SYNC_MINUTES, migrateLegacyCalendar, sanitizeSources, normalizeSyncMinutes } from '../calendar/calendar-sources';
// uuid is ESM-only in its types but loads fine through require(); keep it a plain synchronous require.
const { v4: uuidv4 } = require('uuid');
import { DEFAULT_MAC_CAPTURE_STRATEGY, normalizeMacCaptureStrategy } from '../audio/mac-capture';
import { DEFAULT_RETENTION_DAYS, normalizeRetentionDays } from '../services/storage-rules';
import { normalizeFrequency, normalizeKeepDays } from '../services/auto-backup-rules';

/**
 * What electron-store holds: the settings as saved (any may be missing, and some are legacy keys),
 * not the validated, aliased view `getConfig()` returns. Provider credentials are stored under keys
 * the provider registries define, so they are read and written through plain string keys.
 */
interface StoredConfig {
  notionToken?: string;
  notionApiKey?: string;
  notionDatabaseId?: string;
  notionPageId?: string;
  selectedModel?: string;
  geminiModel?: string;
  secondaryGeminiModel?: string;
  llmProvider?: string;
  llmModels?: Record<string, string>;
  llmFallback?: LlmFallback;
  sttModels?: Record<string, string>;
  systemAudioDevice?: string;
  micDevice?: string;
  autoLaunch?: boolean;
  theme?: string;
  websocketPort?: number;
  onboardingComplete?: boolean;
  sttService?: string;
  geminiSystemPrompt?: string;
  systemPrompt?: string;
  noteOutputMode?: string;
  promptOutputMode?: string;
  regenerateNotesOnSpeakerRename?: boolean;
  useCalendarContext?: boolean;
  language?: string;
  enableDiarization?: boolean;
  minSpeakers?: number;
  maxSpeakers?: number;
  autoCheckUpdates?: boolean;
  autoInstallUpdates?: boolean;
  hideLogsInSidebar?: boolean;
  pinNotesViewToggle?: boolean;
  showAudioWaveform?: boolean;
  meetingDetection?: boolean;
  recordUsesDetectedMeeting?: boolean;
  macCaptureStrategy?: string;
  calendars?: unknown[];
  calendarSyncMinutes?: number;
  googleCalendarClientId?: string;
  googleCalendarClientSecret?: string;
  googleCalendarRefreshToken?: string;
  googleCalendarEnabled?: boolean;
  googleCalendarEmail?: string;
  dashboardRecentLimit?: number;
  notionUploadTranscript?: boolean;
  pdfExportDir?: string;
  pdfIncludeTranscript?: boolean;
  recordingRetentionDays?: number;
  autoBackup?: string;
  autoBackupKeepDays?: number;
  autoBackupFolder?: string;
  autoBackupPassword?: string;
  /** What to tell the user about a recovery at startup; deleted once they have seen it. */
  recoveryNotice?: RecoveryNotice;
  /** When db/safety-copy.ts ran for the first time. */
  safetyCopyMadeAt?: string;
  // Kept by services/updater.ts.
  lastSeenVersion?: string;
  updateRelaunchHiddenAt?: number;
  // Tracks one-time provider model migrations so Enterprise users aren't re-migrated.
  modelMigrationVersion?: number;
  // Credentials as encrypted by the system (utils/secrets.ts), by setting name.
  secrets?: Record<string, string>;
  // macOS only: the user turned key encryption on (it can prompt for the Keychain).
  encryptKeysOnMac?: boolean;
}

const schema = {
  notionToken: {
    type: 'string',
    default: '',
  },
  notionApiKey: {
    type: 'string',
    default: '',
  },
  notionDatabaseId: {
    type: 'string',
    default: '',
  },
  notionPageId: {
    type: 'string',
    default: '',
  },
  // Legacy (pre-4.0) single-Gemini keys; read once by migrateLegacyModels, then removed.
  selectedModel: { type: 'string' },
  geminiModel: { type: 'string' },
  secondaryGeminiModel: { type: 'string' },
  // Active LLM provider, per-provider model choices ({providerId: modelId}) and the
  // optional cross-provider fallback ({provider, model}; empty object = disabled).
  // These defaults (and sttService/sttModels below) only reach new installs: electron-store writes
  // every schema default into the config file on first launch, so older installs already have their
  // own values stored (Gemini and Google Cloud STT before 4.22.0) and keep them.
  llmProvider: { type: 'string', default: DEFAULT_LLM.provider },
  llmModels: { type: 'object', default: { [DEFAULT_LLM.provider]: DEFAULT_LLM.model } },
  llmFallback: { type: 'object', default: {} },
  sttModels: { type: 'object', default: { [DEFAULT_STT.provider]: DEFAULT_STT.model } },
  systemAudioDevice: {
    type: 'string',
    default: '',
  },
  micDevice: {
    type: 'string',
    default: '',
  },
  autoLaunch: {
    type: 'boolean',
    default: true,
  },
  theme: {
    type: 'string',
    default: 'light',
  },
  websocketPort: {
    type: 'number',
    default: 39842,
  },
  onboardingComplete: {
    type: 'boolean',
    default: false,
  },
  sttService: {
    type: 'string',
    default: DEFAULT_STT.provider,
  },
  geminiSystemPrompt: {
    type: 'string',
    default: '',
  },
  systemPrompt: {
    type: 'string',
    default: '',
  },
  noteOutputMode: {
    type: 'string',
    default: 'json',
  },
  promptOutputMode: {
    type: 'string',
    default: 'json',
  },
  language: {
    type: 'string',
    default: 'ml-IN',
  },
  enableDiarization: {
    type: 'boolean',
    default: true,
  },
  minSpeakers: {
    type: 'number',
    default: 1,
  },
  maxSpeakers: {
    type: 'number',
    default: 6,
  },
  autoCheckUpdates: {
    type: 'boolean',
    default: true,
  },
  // Download updates by themselves and install them when the app is idle or quits.
  autoInstallUpdates: {
    type: 'boolean',
    default: false,
  },
  hideLogsInSidebar: {
    type: 'boolean',
    default: false,
  },
  pinNotesViewToggle: {
    type: 'boolean',
    default: true,
  },
  showAudioWaveform: {
    type: 'boolean',
    default: true,
  },
  // Off: renaming speakers only replaces the names in the notes (no LLM call).
  regenerateNotesOnSpeakerRename: {
    type: 'boolean',
    default: false,
  },
  // The notes model gets the matched calendar event as background (see calendar/event-context.ts).
  useCalendarContext: {
    type: 'boolean',
    default: true,
  },
  meetingDetection: {
    type: 'boolean',
    default: true,
  },
  // Beta: the app's Record button and the tray take the detected meeting's platform, link and
  // title (the detection prompt always does). See resolveMeetingSource in services/meeting-title.ts.
  recordUsesDetectedMeeting: {
    type: 'boolean',
    default: true,
  },
  // macOS only: how system audio is captured (see electron/audio/mac-capture.ts).
  macCaptureStrategy: {
    type: 'string',
    default: DEFAULT_MAC_CAPTURE_STRATEGY,
  },
  // Calendar sources (Google accounts and ICS links), see electron/calendar/. No default: an
  // unset key tells migrateLegacyCalendar the pre-4.15 Google keys below haven't moved yet.
  calendars: { type: 'array' },
  // Minutes between calendar syncs (one of SYNC_INTERVALS in calendar-sources.ts).
  calendarSyncMinutes: { type: 'number', default: DEFAULT_SYNC_MINUTES },
  // Legacy (pre-4.15) single Google Calendar keys; read once by migrateLegacyCalendar, then removed.
  googleCalendarClientId: { type: 'string' },
  googleCalendarClientSecret: { type: 'string' },
  googleCalendarRefreshToken: { type: 'string' },
  googleCalendarEnabled: { type: 'boolean' },
  googleCalendarEmail: { type: 'string' },
  dashboardRecentLimit: {
    type: 'number',
    default: 5,
  },
  notionUploadTranscript: {
    type: 'boolean',
    default: true,
  },
  // PDF export: '' means the Downloads folder (resolved when exporting).
  pdfExportDir: {
    type: 'string',
    default: '',
  },
  pdfIncludeTranscript: {
    type: 'boolean',
    default: false,
  },
  // Days to keep recordings' audio (0 = forever); older audio is deleted at startup. See
  // electron/services/storage-rules.ts.
  recordingRetentionDays: {
    type: 'number',
    default: DEFAULT_RETENTION_DAYS,
  },
  // Automatic backups; the values are checked in electron/services/auto-backup-rules.ts.
  autoBackup: { type: 'string', default: normalizeFrequency(null) },
  autoBackupKeepDays: { type: 'number', default: normalizeKeepDays(null) },
  autoBackupFolder: { type: 'string', default: '' },
  modelMigrationVersion: {
    type: 'number',
    default: 0,
  },
  secrets: { type: 'object' },
  encryptKeysOnMac: { type: 'boolean', default: false },
};

// Provider credential/option keys (API keys, project IDs, ...) come from the provider registries.
const providerSchema: Record<string, { type: string; default: string }> = {};
for (const field of providerConfigKeys()) {
  providerSchema[field.configKey] = { type: 'string', default: field.defaultValue ?? '' };
}

// The schema is assembled from the registries at runtime, so it can't satisfy the per-key schema type.
type StoreSchema = NonNullable<ConstructorParameters<typeof Store<StoredConfig>>[0]>['schema'];
const store = new Store<StoredConfig>({
  schema: { ...schema, ...providerSchema } as unknown as StoreSchema,
  name: 'meetmind-config',
});

// ── Credentials ──────────────────────────────────────────────────────────────

const isMac = process.platform === 'darwin';

// Windows: Chromium encrypts with a key it keeps in the profile's Local State file (itself protected
// by DPAPI) and writes that file a moment after first making the key. Until it is on disk, a crash
// would leave values nobody can decrypt, so they stay plain and are encrypted at the next start.
let windowsKeySaved = false;
function isWindowsKeySaved() {
  if (windowsKeySaved) return true;
  try {
    const state = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'Local State'), 'utf8'));
    windowsKeySaved = !!state?.os_crypt?.encrypted_key;
  } catch { /* not written yet */ }
  return windowsKeySaved;
}

const cipher: SecretCipher = {
  available() {
    if (!app.isReady()) return false;
    // Asking about encryption is what opens the Keychain, so macOS checks the switch first.
    if (isMac && !store.get('encryptKeysOnMac')) return false;
    if (process.platform === 'win32' && !isWindowsKeySaved()) return false;
    return safeStorage.isEncryptionAvailable();
  },
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt(encrypted) {
    if (isMac && !store.get('encryptKeysOnMac')) throw new Error('Key encryption is off');
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  },
};

// Every provider field typed in as a password, the Notion token (both names) and the calendars
// (an ICS link is a credential, and Google accounts hold OAuth tokens).
const CREDENTIAL_KEYS = [
  ...providerConfigKeys().filter((field) => field.type === 'password').map((field) => field.configKey),
  'notionToken',
  'notionApiKey',
  'calendars',
];

// Encrypted like the others, but only ever used here: it never goes into a backup or to the renderer.
const BACKUP_PASSWORD_KEY = 'autoBackupPassword';

const secretStore = createSecretStore({
  file: {
    read: () => store.store as Record<string, unknown>,
    write: (settings) => { store.store = settings as StoredConfig; },
  },
  cipher,
  keys: [...CREDENTIAL_KEYS, BACKUP_PASSWORD_KEY],
});

/** Encrypts credentials an older version (or a system without a keyring) saved as plain text. */
function protectSavedKeys() {
  secretStore.retry();
  return secretStore.protect();
}

/** Whether a credential is saved but can't be decrypted right now, so it reads as empty. */
function isCredentialLocked(key: string) {
  return secretStore.isLocked(key);
}

/** The password for backup copies in the chosen folder; `locked` when there is one the system won't decrypt. */
function getAutoBackupPassword(): { password: string; locked: boolean } {
  return { password: String(secretStore.get(BACKUP_PASSWORD_KEY) || ''), locked: secretStore.isLocked(BACKUP_PASSWORD_KEY) };
}

function getKeyStorageStatus(): KeyStorageStatus {
  const locked = secretStore.lockedKeys().length;
  const macSwitch = isMac ? !!store.get('encryptKeysOnMac') : null;
  if (locked > 0) return { state: 'locked', locked, macSwitch };
  if (isMac && !macSwitch) return { state: 'plain', reason: 'mac-off', locked, macSwitch };
  if (!cipher.available()) {
    return { state: 'plain', reason: process.platform === 'linux' ? 'no-keyring' : 'unavailable', locked, macSwitch };
  }
  return secretStore.hasPlain()
    ? { state: 'plain', reason: 'unavailable', locked, macSwitch }
    : { state: 'encrypted', locked, macSwitch };
}

/** Asks the system again to decrypt what it refused, e.g. once a keyring is unlocked. */
function retryLockedKeys() {
  secretStore.retry();
  secretStore.protect();
  return getKeyStorageStatus();
}

/** macOS only: turns key encryption on or off. Throws, leaving it as it was, when that fails. */
function setMacKeyEncryption(enabled: boolean) {
  if (!isMac) throw new Error('This setting is only for macOS.');
  if (enabled) {
    store.set('encryptKeysOnMac', true);
    const available = cipher.available();
    if (!available || secretStore.protect().failed > 0) {
      if (secretStore.expose()) store.set('encryptKeysOnMac', false);
      throw new Error('macOS didn’t let MeetMind use the Keychain, so your keys are saved as before.');
    }
  } else {
    if (!secretStore.expose()) {
      throw new Error('Your keys are locked. Allow MeetMind to use the Keychain, then turn this off.');
    }
    store.set('encryptKeysOnMac', false);
  }
  return getKeyStorageStatus();
}

function applyLegacyMigration() {
  const raw = {
    selectedModel: store.get('selectedModel'),
    geminiModel: store.get('geminiModel'),
    secondaryGeminiModel: store.get('secondaryGeminiModel'),
    llmModels: store.get('llmModels'),
    llmFallback: store.get('llmFallback'),
  };
  const { set, remove } = migrateLegacyModels(raw, llmRegistry.get('gemini')._deprecatedModels);
  for (const [key, value] of Object.entries(set)) store.set(key, value);
  // The keys come from the migrations: they are StoredConfig's legacy keys.
  for (const key of remove) store.delete(key as keyof StoredConfig);

  const providerMigration = migrateProviderModels(
    {
      llmModels: store.get('llmModels'),
      sttModels: store.get('sttModels'),
      llmFallback: store.get('llmFallback'),
      modelMigrationVersion: store.get('modelMigrationVersion'),
    },
    deprecatedModelMaps(),
  );
  for (const [key, value] of Object.entries(providerMigration.set)) store.set(key, value);

  // A locked list reads as unset, and migrating then would replace it with an empty one.
  if (secretStore.isLocked('calendars')) return;
  const rawCalendar: Record<string, unknown> = { calendars: secretStore.get('calendars') };
  for (const key of LEGACY_GOOGLE_KEYS) rawCalendar[key] = store.get(key);
  const calendar = migrateLegacyCalendar(rawCalendar, uuidv4);
  for (const [key, value] of Object.entries(calendar.set)) setConfig(key, value);
  for (const key of calendar.remove) store.delete(key as keyof StoredConfig);
}

/** Saved model per provider, validated against each provider's list. */
function resolveModels(registry: Registry, saved: Record<string, string | undefined> = {}) {
  const out: Record<string, string> = {};
  for (const provider of registry.list()) {
    out[provider.id] = registry.resolveModel(provider, saved[provider.id]);
  }
  return out;
}

function getConfig(): Config {
  applyLegacyMigration();

  const savedLlmProvider = store.get('llmProvider');
  const llmProvider = savedLlmProvider && llmRegistry.has(savedLlmProvider) ? savedLlmProvider : llmRegistry.defaultId();
  const savedSttService = store.get('sttService');
  const sttService = savedSttService && sttRegistry.has(savedSttService) ? savedSttService : sttRegistry.defaultId();
  const fallback: LlmFallback = store.get('llmFallback') || {};
  const llmFallback: LlmFallback = fallback.provider && llmRegistry.has(fallback.provider)
    ? { provider: fallback.provider, model: llmRegistry.resolveModel(llmRegistry.get(fallback.provider), fallback.model) }
    : {};

  // One entry per credential or option the providers declare; `Config` lists today's keys.
  const providerFields = {} as ProviderConfigFields;
  for (const field of providerConfigKeys()) {
    (providerFields as unknown as Record<string, string>)[field.configKey] =
      (secretStore.get(field.configKey) as string | undefined) || field.defaultValue || '';
  }

  const notionToken = String(secretStore.get('notionToken') || secretStore.get('notionApiKey') || '');
  const notionDbId = store.get('notionDatabaseId') || store.get('notionPageId') || '';
  const sysPrompt = store.get('geminiSystemPrompt') || store.get('systemPrompt') || '';
  const outMode = store.get('noteOutputMode') || store.get('promptOutputMode') || 'json';

  return {
    ...providerFields,
    notionToken,
    notionApiKey:              notionToken,
    notionDatabaseId:          notionDbId,
    notionPageId:              notionDbId,
    llmProvider,
    llmModels:                 resolveModels(llmRegistry, store.get('llmModels')),
    llmFallback,
    sttModels:                 resolveModels(sttRegistry, store.get('sttModels')),
    systemAudioDevice:         store.get('systemAudioDevice') || '',
    micDevice:                 store.get('micDevice') || '',
    autoLaunch:                store.get('autoLaunch') ?? true,
    theme:                     (store.get('theme') || 'light') as ThemeSetting,
    websocketPort:             store.get('websocketPort') || 39842,
    onboardingComplete:        store.get('onboardingComplete') || false,
    sttService,
    geminiSystemPrompt:        sysPrompt,
    systemPrompt:              sysPrompt,
    noteOutputMode:            outMode,
    promptOutputMode:          outMode,
    regenerateNotesOnSpeakerRename: store.get('regenerateNotesOnSpeakerRename') === true,
    useCalendarContext:        store.get('useCalendarContext') !== false,
    language:                  store.get('language') || 'ml-IN',
    enableDiarization:         store.get('enableDiarization') ?? true,
    minSpeakers:               store.get('minSpeakers') || 1,
    maxSpeakers:               store.get('maxSpeakers') || 6,
    autoCheckUpdates:          store.get('autoCheckUpdates') !== false,
    autoInstallUpdates:        store.get('autoInstallUpdates') === true,
    hideLogsInSidebar:         store.get('hideLogsInSidebar') || false,
    pinNotesViewToggle:        store.get('pinNotesViewToggle') !== false,
    showAudioWaveform:         store.get('showAudioWaveform') !== false,
    meetingDetection:          store.get('meetingDetection') !== false,
    recordUsesDetectedMeeting: store.get('recordUsesDetectedMeeting') !== false,
    macCaptureStrategy:        normalizeMacCaptureStrategy(store.get('macCaptureStrategy')),
    calendars:                 sanitizeSources(secretStore.get('calendars')),
    calendarSyncMinutes:       normalizeSyncMinutes(store.get('calendarSyncMinutes')) as CalendarSyncMinutes,
    dashboardRecentLimit:      store.get('dashboardRecentLimit') || 5,
    notionUploadTranscript:    store.get('notionUploadTranscript') !== false,
    pdfExportDir:              store.get('pdfExportDir') || '',
    pdfIncludeTranscript:      store.get('pdfIncludeTranscript') === true,
    recordingRetentionDays:    normalizeRetentionDays(store.get('recordingRetentionDays')),
    autoBackup:                normalizeFrequency(store.get('autoBackup')),
    autoBackupKeepDays:        normalizeKeepDays(store.get('autoBackupKeepDays')),
    autoBackupFolder:          store.get('autoBackupFolder') || '',
  };
}

function setConfig(key: string, value: unknown) {
  if (secretStore.isSecret(key)) {
    // The list is saved whole, so changing it unread would drop the calendars in it.
    if (key === 'calendars' && secretStore.isLocked(key)) {
      throw new Error('Your saved calendars are locked. Unlock them in Settings › System first.');
    }
    const isNotionToken = key === 'notionApiKey' || key === 'notionToken';
    secretStore.set(isNotionToken ? { notionToken: value, notionApiKey: value } : { [key]: value });
    return;
  }
  store.set(key, value);
  // Keep key aliases in sync
  if (key === 'notionDatabaseId') store.set('notionPageId', value);
  if (key === 'notionPageId') store.set('notionDatabaseId', value);
  if (key === 'systemPrompt') store.set('geminiSystemPrompt', value);
  if (key === 'geminiSystemPrompt') store.set('systemPrompt', value);
  if (key === 'promptOutputMode') store.set('noteOutputMode', value);
  if (key === 'noteOutputMode') store.set('promptOutputMode', value);
}

function setMultipleConfig(updates: Record<string, unknown>) {
  for (const [key, value] of Object.entries(updates)) {
    setConfig(key, value);
  }
}

function isFirstRun() {
  return !store.get('onboardingComplete');
}

function markOnboardingComplete() {
  store.set('onboardingComplete', true);
}

export {
  store,
  getConfig,
  setConfig,
  setMultipleConfig,
  protectSavedKeys,
  CREDENTIAL_KEYS,
  isCredentialLocked,
  BACKUP_PASSWORD_KEY,
  getAutoBackupPassword,
  getKeyStorageStatus,
  retryLockedKeys,
  setMacKeyEncryption,
  isFirstRun,
  markOnboardingComplete,
  DEFAULT_SYSTEM_PROMPT,
};
