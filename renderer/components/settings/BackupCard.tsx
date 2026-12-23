import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Download, Loader2 } from 'lucide-react';
import type { BackupInfo, OpenedBackup, RestoreResult } from '@shared';
import { useApp } from '../../lib/app-context';
import { restoreToast } from '../../lib/backup';
import { errorMessage } from '../../lib/errors';
import { formatBytes, plural } from '../../lib/format';
import { SettingsGroup } from './SettingsParts';
import { CreateBackupDialog, RestoreBackupDialog } from './BackupDialogs';

interface BackupCardProps {
  /** Whether the Storage tab is showing. */
  active: boolean;
  /** Called when a restore changed settings, so the form can show them. */
  onSettingsRestored: () => void;
}

// Settings › Storage: one file with every meeting, to keep safe or move to another computer.
export default function BackupCard({ active, onSettingsRestored }: BackupCardProps) {
  const { addToast } = useApp();
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [creating, setCreating] = useState(false);
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [choosing, setChoosing] = useState(false);

  const load = useCallback(async () => {
    try { setInfo(await window.meetmind.backup.info()); } catch { /* keep the last numbers */ }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    load();
    return window.meetmind.on('sessions:changed', () => load());
  }, [active, load]);

  const choose = async () => {
    setChoosing(true);
    try {
      const result = await window.meetmind.backup.choose();
      if (result.success) setOpened(result);
      else if (!result.cancelled) addToast(result.error, 'error');
    } catch (err) {
      addToast(`Couldn’t open the backup: ${errorMessage(err) || 'unknown error'}`, 'error');
    } finally {
      setChoosing(false);
    }
  };

  const handleCreated = ({ name, bytes }: { name: string; bytes: number }) => {
    setCreating(false);
    addToast(`Saved ${name} (${formatBytes(bytes)}).`, 'success', { label: 'Show file', onClick: () => window.meetmind.backup.reveal() });
  };

  const handleRestored = (result: RestoreResult) => {
    setOpened(null);
    addToast(restoreToast(result), 'success');
    if (result.settings || result.keys > 0) onSettingsRestored();
  };

  return (
    <SettingsGroup
      title="Backup"
      description="One file with your meetings, transcripts, notes and settings. Keep a copy somewhere safe, or use it to move to another computer."
      icon={<Archive size={20} strokeWidth={1.75} className="text-ink" />}
    >
      <div className="flex flex-wrap items-center gap-8">
        <button type="button" onClick={() => setCreating(true)} disabled={!info || info.meetings === 0} className="btn-ghost btn-sm">
          <Download size={14} strokeWidth={1.75} />
          Back up…
        </button>
        <button type="button" onClick={choose} disabled={choosing} className="btn-ghost btn-sm">
          {choosing ? <Loader2 size={14} strokeWidth={2} className="spinner" /> : <ArchiveRestore size={14} strokeWidth={1.75} />}
          Restore…
        </button>
        {info && (
          <span className="text-caption text-graphite tabular ml-8">
            {info.meetings === 0 ? 'No meetings to back up yet' : `${plural(info.meetings, 'meeting')} on this computer`}
          </span>
        )}
      </div>
      {creating && info && <CreateBackupDialog info={info} onClose={() => setCreating(false)} onDone={handleCreated} />}
      {opened && <RestoreBackupDialog opened={opened} onClose={() => setOpened(null)} onDone={handleRestored} />}
    </SettingsGroup>
  );
}
