// Where credentials are kept in the settings file. When the system can encrypt (Windows DPAPI, a
// Linux keyring, the macOS Keychain once the user turns it on), each one is stored encrypted under
// `secrets`; otherwise it stays under its own key, as before 4.25.0. Pure rules with no electron
// import, so they are unit-tested; electron/utils/config.ts supplies the store and the cipher.

/** The settings file, read and written as a whole so a change is saved in one step or not at all. */
export interface SettingsFile {
  read(): Record<string, unknown>;
  write(settings: Record<string, unknown>): void;
}

export interface SecretCipher {
  /** Whether secrets should be, and can be, encrypted right now. */
  available(): boolean;
  /** Both throw when the system refuses. `encrypt` returns base64. */
  encrypt(text: string): string;
  decrypt(encrypted: string): string;
}

export interface SecretStoreOptions {
  file: SettingsFile;
  cipher: SecretCipher;
  /** The settings that hold credentials. */
  keys: Iterable<string>;
}

/** Holds { setting name: encrypted JSON value, base64 }. */
const SECRETS_KEY = 'secrets';

function isEmpty(value: unknown) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

function createSecretStore({ file, cipher, keys }: SecretStoreOptions) {
  const secretKeys = new Set(keys);
  // Encrypted text -> its JSON, so the system is asked once per value and not on every read.
  const opened = new Map<string, string>();
  // Values the system would not decrypt. Not retried on every read: macOS would prompt each time.
  const refused = new Set<string>();

  const isSecret = (key: string) => secretKeys.has(key);

  function encryptedIn(settings: Record<string, unknown>): Record<string, string> {
    const saved = settings[SECRETS_KEY];
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...(saved as Record<string, string>) } : {};
  }

  /** The value's JSON, or null when it can't be decrypted. */
  function open(encrypted: string): string | null {
    const known = opened.get(encrypted);
    if (known !== undefined) return known;
    if (refused.has(encrypted)) return null;
    try {
      const json = cipher.decrypt(encrypted);
      JSON.parse(json);
      opened.set(encrypted, json);
      return json;
    } catch {
      refused.add(encrypted);
      return null;
    }
  }

  /** Encrypts a value and reads it back, so what replaces a plain copy is known to work. */
  function seal(value: unknown): string {
    const json = JSON.stringify(value);
    const encrypted = cipher.encrypt(json);
    if (cipher.decrypt(encrypted) !== json) throw new Error('The encrypted value could not be read back');
    opened.set(encrypted, json);
    return encrypted;
  }

  function save(settings: Record<string, unknown>, encrypted: Record<string, string>) {
    const next = { ...settings };
    if (Object.keys(encrypted).length > 0) next[SECRETS_KEY] = encrypted;
    else delete next[SECRETS_KEY];
    file.write(next);
  }

  /** A credential's value; undefined when it was never saved or can't be decrypted. */
  function get(key: string): unknown {
    const settings = file.read();
    const encrypted = encryptedIn(settings)[key];
    if (encrypted === undefined) return settings[key];
    const json = open(encrypted);
    return json === null ? undefined : JSON.parse(json);
  }

  /** Whether a value is saved that can't be decrypted right now. */
  function isLocked(key: string) {
    const encrypted = encryptedIn(file.read())[key];
    return encrypted !== undefined && open(encrypted) === null;
  }

  function lockedKeys() {
    return Object.keys(encryptedIn(file.read())).filter(isLocked);
  }

  /** Saves credentials (any of `keys`), encrypted when possible, in one write. */
  function set(values: Record<string, unknown>) {
    const settings = { ...file.read() };
    const encrypted = encryptedIn(settings);
    const canEncrypt = Object.values(values).some((v) => !isEmpty(v)) && cipher.available();
    for (const [key, value] of Object.entries(values)) {
      let sealed: string | null = null;
      if (canEncrypt && !isEmpty(value)) {
        // Better a plain key that works than losing what the user just typed.
        try { sealed = seal(value); } catch { sealed = null; }
      }
      if (sealed === null) {
        delete encrypted[key];
        settings[key] = value;
      } else {
        encrypted[key] = sealed;
        delete settings[key];
      }
    }
    save(settings, encrypted);
  }

  /**
   * Encrypts the credentials still saved as plain text. A value that fails stays as it is.
   * Returns how many were encrypted and how many could not be.
   */
  function protect() {
    const settings = { ...file.read() };
    const encrypted = encryptedIn(settings);
    // A plain value next to an encrypted one is the store's empty default, or was put there by an
    // older version after a downgrade; then it is the newer of the two.
    const plain = [...secretKeys].filter((key) => !isEmpty(settings[key]));
    if (plain.length === 0 || !cipher.available()) return { encrypted: 0, failed: 0 };
    let failed = 0;
    for (const key of plain) {
      try {
        encrypted[key] = seal(settings[key]);
        delete settings[key];
      } catch {
        failed += 1;
      }
    }
    if (failed < plain.length) save(settings, encrypted);
    return { encrypted: plain.length - failed, failed };
  }

  /** Puts every credential back as plain text. Changes nothing and returns false if one is locked. */
  function expose() {
    const settings = { ...file.read() };
    const encrypted = encryptedIn(settings);
    for (const [key, value] of Object.entries(encrypted)) {
      const json = open(value);
      if (json === null) return false;
      settings[key] = JSON.parse(json);
    }
    save(settings, {});
    return true;
  }

  /** Asks the system again for the values it refused. Returns the keys that are still locked. */
  function retry() {
    refused.clear();
    return lockedKeys();
  }

  /** Whether any credential is saved as plain text. */
  function hasPlain() {
    const settings = file.read();
    return [...secretKeys].some((key) => !isEmpty(settings[key]));
  }

  return { isSecret, get, set, isLocked, lockedKeys, protect, expose, retry, hasPlain };
}

type SecretStore = ReturnType<typeof createSecretStore>;

export type { SecretStore };
export { createSecretStore, SECRETS_KEY };
