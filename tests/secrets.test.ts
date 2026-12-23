import { describe, expect, it } from 'vitest';
import { createSecretStore, type SecretCipher } from '../electron/utils/secrets';

// Stands in for the system: "encrypts" by reversing, and can be missing, locked or broken.
function setup(settings: Record<string, unknown> = {}) {
  let saved = structuredClone(settings);
  const system = { available: true, locked: false, corrupt: '', writes: 0, decrypts: 0 };
  const flip = (text: string) => [...text].reverse().join('');
  const cipher: SecretCipher = {
    available: () => system.available,
    encrypt: (text) => (system.corrupt && text.includes(system.corrupt) ? 'garbage' : `enc:${flip(text)}`),
    decrypt: (encrypted) => {
      system.decrypts += 1;
      if (system.locked || !encrypted.startsWith('enc:')) throw new Error('refused');
      return flip(encrypted.slice(4));
    },
  };
  const make = () => createSecretStore({
    file: { read: () => structuredClone(saved), write: (next) => { system.writes += 1; saved = structuredClone(next); } },
    cipher,
    keys: ['openaiApiKey', 'notionToken', 'notionApiKey', 'calendars'],
  });
  return { system, store: make(), reopen: make, file: () => saved, text: () => JSON.stringify(saved) };
}

describe('saving a credential', () => {
  it('keeps only the encrypted value in the file', () => {
    const { store, text, file } = setup({ theme: 'dark' });
    store.set({ openaiApiKey: 'sk-secret' });
    expect(text()).not.toContain('sk-secret');
    expect(file()).not.toHaveProperty('openaiApiKey');
    expect(file().theme).toBe('dark');
    expect(store.get('openaiApiKey')).toBe('sk-secret');
  });

  it('keeps lists such as the calendars', () => {
    const { store, reopen, text } = setup();
    const calendars = [{ id: 'a', type: 'ics', url: 'https://example.test/private.ics' }];
    store.set({ calendars });
    expect(text()).not.toContain('private.ics');
    expect(reopen().get('calendars')).toEqual(calendars);
  });

  it('saves plain text when the system can’t encrypt', () => {
    const { store, system, file } = setup();
    system.available = false;
    store.set({ openaiApiKey: 'sk-secret' });
    expect(file()).toEqual({ openaiApiKey: 'sk-secret' });
    expect(store.get('openaiApiKey')).toBe('sk-secret');
    expect(store.hasPlain()).toBe(true);
  });

  it('saves plain text rather than a value that can’t be read back', () => {
    const { store, system } = setup();
    system.corrupt = 'sk-secret';
    store.set({ openaiApiKey: 'sk-secret' });
    expect(store.get('openaiApiKey')).toBe('sk-secret');
  });

  it('removes the encrypted value when the credential is cleared', () => {
    const { store, file } = setup();
    store.set({ openaiApiKey: 'sk-secret' });
    store.set({ openaiApiKey: '' });
    expect(file()).toEqual({ openaiApiKey: '' });
    expect(store.get('openaiApiKey')).toBe('');
  });

  it('writes aliases in one step', () => {
    const { store, system } = setup();
    store.set({ notionToken: 'ntn', notionApiKey: 'ntn' });
    expect(system.writes).toBe(1);
  });
});

describe('encrypting what an older version saved', () => {
  const old = { openaiApiKey: 'sk-old', notionToken: '', calendars: [{ id: 'a' }], theme: 'light' };

  it('moves every credential in one write and leaves the rest', () => {
    const { store, system, file, text } = setup(old);
    expect(store.protect()).toEqual({ encrypted: 2, failed: 0 });
    expect(system.writes).toBe(1);
    expect(text()).not.toContain('sk-old');
    expect(file()).toMatchObject({ theme: 'light', notionToken: '' });
    expect(store.get('openaiApiKey')).toBe('sk-old');
    expect(store.get('calendars')).toEqual([{ id: 'a' }]);
    expect(store.protect()).toEqual({ encrypted: 0, failed: 0 });
    expect(system.writes).toBe(1);
  });

  it('changes nothing without system encryption', () => {
    const { store, system, file } = setup(old);
    system.available = false;
    store.protect();
    expect(file()).toEqual(old);
  });

  it('leaves a value that can’t be encrypted and moves the others', () => {
    const { store, system, file } = setup(old);
    system.corrupt = 'sk-old';
    expect(store.protect()).toEqual({ encrypted: 1, failed: 1 });
    expect(file().openaiApiKey).toBe('sk-old');
    expect(store.get('openaiApiKey')).toBe('sk-old');
    expect(store.get('calendars')).toEqual([{ id: 'a' }]);
  });

  it('takes the plain value when an older version saved a newer one next to it', () => {
    const { store, file } = setup();
    store.set({ openaiApiKey: 'sk-old' });
    file().openaiApiKey = 'sk-new';
    store.protect();
    expect(store.get('openaiApiKey')).toBe('sk-new');
  });

  it('ignores the empty defaults the settings library writes back', () => {
    const { store, file } = setup();
    store.set({ openaiApiKey: 'sk-secret' });
    file().openaiApiKey = '';
    store.protect();
    expect(store.get('openaiApiKey')).toBe('sk-secret');
    expect(store.hasPlain()).toBe(false);
  });
});

describe('a locked keyring', () => {
  function locked() {
    const all = setup();
    all.store.set({ openaiApiKey: 'sk-secret', calendars: [{ id: 'a' }] });
    all.system.locked = true;
    all.system.decrypts = 0;
    return { ...all, store: all.reopen() };
  }

  it('reads as missing, keeps the encrypted value and asks only once', () => {
    const { store, system, file } = locked();
    const before = structuredClone(file());
    expect(store.get('openaiApiKey')).toBeUndefined();
    expect(store.get('openaiApiKey')).toBeUndefined();
    expect(system.decrypts).toBe(1);
    store.protect();
    expect(store.lockedKeys()).toEqual(['openaiApiKey', 'calendars']);
    expect(file()).toEqual(before);
  });

  it('reads again after a retry', () => {
    const { store, system } = locked();
    store.lockedKeys();
    system.locked = false;
    expect(store.lockedKeys()).toHaveLength(2);
    expect(store.retry()).toEqual([]);
    expect(store.get('openaiApiKey')).toBe('sk-secret');
  });

  it('is replaced by a newly typed value, leaving the others', () => {
    const { store, system, file } = locked();
    system.available = false;
    store.set({ openaiApiKey: 'sk-new' });
    expect(store.get('openaiApiKey')).toBe('sk-new');
    expect(store.lockedKeys()).toEqual(['calendars']);
    expect(file().secrets).toHaveProperty('calendars');
  });

  it('can’t be turned back into plain text', () => {
    const { store, file } = locked();
    const before = structuredClone(file());
    expect(store.expose()).toBe(false);
    expect(file()).toEqual(before);
  });
});

it('turns everything back into plain text', () => {
  const { store, file } = setup({ openaiApiKey: 'sk-old', calendars: [{ id: 'a' }] });
  store.protect();
  expect(store.expose()).toBe(true);
  expect(file()).toEqual({ openaiApiKey: 'sk-old', calendars: [{ id: 'a' }] });
});

it('treats a damaged secrets entry as empty', () => {
  const { store } = setup({ secrets: 'oops', openaiApiKey: 'sk-old' });
  expect(store.get('openaiApiKey')).toBe('sk-old');
  store.protect();
  expect(store.get('openaiApiKey')).toBe('sk-old');
});
