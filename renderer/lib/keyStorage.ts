import type { KeyStorageStatus } from '@shared';

export interface KeyStorageText {
  tone: 'ok' | 'warning' | 'error';
  label: string;
  detail: string;
}

/** What Settings › System says about how API keys are saved. */
export function describeKeyStorage(status: KeyStorageStatus): KeyStorageText {
  if (status.state === 'locked') {
    return {
      tone: 'error',
      label: 'Locked',
      detail: 'Your system won’t unlock the keys saved here, so MeetMind can’t use them. Unlock your keyring (on a Mac, the Keychain) and try again, or enter the keys again.',
    };
  }
  if (status.state === 'encrypted') {
    return {
      tone: 'ok',
      label: 'Encrypted',
      detail: 'Your keys can only be read from your own account on this computer.',
    };
  }
  const plain: Record<NonNullable<KeyStorageStatus['reason']>, string> = {
    'mac-off': 'Your keys are saved as plain text. Anyone who can open your files can read them.',
    'no-keyring': 'No system keyring was found, so your keys are saved as plain text. Install and unlock GNOME Keyring or KWallet, then restart MeetMind.',
    unavailable: 'Your system didn’t offer encryption, so your keys are saved as plain text. MeetMind tries again each time it starts.',
  };
  return { tone: 'warning', label: 'Not encrypted', detail: plain[status.reason ?? 'unavailable'] };
}
