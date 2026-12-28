import { useState, useEffect } from 'react';
import type { Session } from '@shared';
import { useApp } from './app-context';
import { errorMessage } from './errors';
import { retentionPeriod } from './storage';

// Sessions come from a local SQLite file and normally load in well under 100ms.
// Showing the skeleton instantly would just swap one flash for another, so only
// reveal it if loading is actually slow enough to look like a hang.
export const SKELETON_DELAY_MS = 160;

export function useDelayedFlag(active: boolean, delayMs: number) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    const t = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(t);
  }, [active, delayMs]);
  return visible;
}

// Re-render on an interval so time-relative labels (Live / Soon) stay fresh.
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const REMOVE_ANIMATION_MS = 300; // matches .card-deleting in globals.css

export function useSessionActions() {
  const { refreshSessions, confirm, addToast, config } = useApp();
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());

  // Resolves true once the meeting is deleted. `animate: false` skips the wait for the list
  // card's removal animation (the meeting page has no card to animate).
  const handleDelete = async (session: Pick<Session, 'id'>, { animate = true }: { animate?: boolean } = {}) => {
    if (deletingIds.has(session.id)) return false;
    const { backups } = await window.meetmind.backup.autoStatus().catch(() => ({ backups: [] }));
    const ok = await confirm({
      title: 'Delete this meeting?',
      message: backups.length > 0
        ? `The recording, transcript and notes will be removed. The transcript and notes stay in your automatic backups until those are deleted, within ${retentionPeriod(config?.autoBackupKeepDays ?? 30)}. The recording can’t be brought back.`
        : 'The recording, transcript and notes will be removed from this computer. This cannot be undone.',
      confirmLabel: 'Delete meeting',
      destructive: true,
    });
    if (!ok) return false;

    setDeletingIds((prev) => new Set(prev).add(session.id));
    try {
      await Promise.all([
        window.meetmind.sessions.delete(session.id),
        new Promise((r) => setTimeout(r, animate ? REMOVE_ANIMATION_MS : 0)),
      ]);
      await refreshSessions();
      return true;
    } catch (err) {
      addToast(`Couldn't delete the meeting: ${errorMessage(err)}`, 'error');
      return false;
    } finally {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(session.id);
        return next;
      });
    }
  };

  const handleUploadAudio = async () => {
    try {
      const result = await window.meetmind.recording.uploadFile();
      if (result?.success) {
        await refreshSessions();
      } else if (result && 'error' in result && result.error) {
        addToast(result.error, 'error');
      }
    } catch (err) {
      addToast(errorMessage(err) || 'Failed to import audio file.', 'error');
    }
  };

  // Processing runs in the background; progress arrives via `processing:progress`.
  const handleRetry = async (session: Pick<Session, 'id'>) => {
    try {
      const result = await window.meetmind.processing.retry(session.id, 'all');
      if (result?.success === false) {
        addToast(result.error || 'Retry failed.', 'error');
        return;
      }
      await refreshSessions();
    } catch (err) {
      addToast(errorMessage(err) || 'Retry failed.', 'error');
    }
  };

  return { deletingIds, handleDelete, handleUploadAudio, handleRetry };
}
