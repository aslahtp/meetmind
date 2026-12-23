import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { StatusDot, Switch } from '../ui/index';
import { SettingsGroup, SettingRow, RowList } from './SettingsParts';
import { useApp } from '../../lib/app-context';
import { describeKeyStorage } from '../../lib/keyStorage';
import { errorMessage } from '../../lib/errors';
import type { KeyStorageStatus } from '@shared';

// Settings › System: whether API keys, the Notion token and calendar logins are saved encrypted.
// Automatic on Windows and Linux; on macOS a switch, since the Keychain can ask for a password.

interface KeyStorageProps {
  /** Whether the System tab is showing. */
  active: boolean;
  /** Called once locked keys can be read again, so the form can show them. */
  onUnlocked: () => void;
}

export default function KeyStorage({ active, onUnlocked }: KeyStorageProps) {
  const { addToast } = useApp();
  const [status, setStatus] = useState<KeyStorageStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await window.meetmind.secrets.status()); } catch { /* keep the last status */ }
  }, []);

  useEffect(() => { if (active) load(); }, [active, load]);

  const handleRetry = async () => {
    setBusy(true);
    try {
      const next = await window.meetmind.secrets.retry();
      setStatus(next);
      if (next.state === 'locked') addToast('Your keys are still locked.', 'warning');
      else onUnlocked();
    } catch (err) {
      addToast(`Couldn’t unlock your keys: ${errorMessage(err) || 'unknown error'}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitch = async (enabled: boolean) => {
    setBusy(true);
    try {
      const result = await window.meetmind.secrets.setMacEncryption(enabled);
      if (result.success) setStatus(result.status);
      else addToast(result.error || 'Couldn’t change how keys are saved.', 'error');
    } catch (err) {
      addToast(errorMessage(err) || 'Couldn’t change how keys are saved.', 'error');
    } finally {
      setBusy(false);
      load();
    }
  };

  const text = status && describeKeyStorage(status);

  return (
    <SettingsGroup
      title="Saved keys"
      description="API keys, your Notion token and calendar logins are kept on this computer."
      icon={<KeyRound size={20} strokeWidth={1.75} className="text-ink" />}
    >
      <RowList>
        <SettingRow label="Protection" description={text?.detail}>
          {text && (
            <span className="inline-flex items-center gap-16">
              <span className={`inline-flex items-center gap-8 text-caption ${text.tone === 'error' ? 'text-signal' : 'text-ink'}`} role="status">
                <StatusDot tone={text.tone} />
                {text.label}
              </span>
              {status?.state === 'locked' && (
                <button type="button" onClick={handleRetry} disabled={busy} className="btn-ghost btn-sm">
                  {busy && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
                  Try again
                </button>
              )}
            </span>
          )}
        </SettingRow>
        {status && status.macSwitch !== null && (
          <SettingRow
            htmlFor="encrypt-keys"
            label="Encrypt keys with the Keychain"
            description="macOS may ask for your login password now and after each MeetMind update. Choose Always Allow, or your keys stay locked."
          >
            <Switch
              id="encrypt-keys"
              label="Encrypt keys with the Keychain"
              checked={status.macSwitch}
              disabled={busy}
              onChange={handleSwitch}
            />
          </SettingRow>
        )}
      </RowList>
    </SettingsGroup>
  );
}
