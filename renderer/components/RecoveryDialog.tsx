import React from 'react';
import type { RecoveryNotice } from '@shared';
import { describeRecovery } from '../lib/backup';
import { Dialog } from './ui/index';

interface RecoveryDialogProps {
  notice: RecoveryNotice;
  onClose: () => void;
  /** Takes the user to Settings › Storage. */
  onRestore: () => void;
}

/** Shown once after the meetings file couldn't be used at startup. */
export default function RecoveryDialog({ notice, onClose, onRestore }: RecoveryDialogProps) {
  const { title, lines } = describeRecovery(notice);
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <button type="button" onClick={onRestore} className="btn-ghost btn-sm">Restore from a backup</button>
          <button type="button" onClick={onClose} className="btn-ink btn-sm">OK</button>
        </>
      }
    >
      <div className="space-y-16">
        {lines.map((line) => <p key={line} className="text-body-sm text-graphite [overflow-wrap:anywhere]">{line}</p>)}
      </div>
    </Dialog>
  );
}
