import React, { useCallback, useEffect, useState } from 'react';
import { StatusDot } from '../ui/index';
import { SettingRow } from './SettingsParts';
import type { PermissionStatus } from '@shared';

// macOS only (rendered by GeneralSection while meeting detection is on): whether MeetMind may read
// window titles, which is how it knows that a browser on the microphone is in a meeting.

interface MacBrowserMeetingsProps {
  /** The status before the first read, for tests. */
  initial?: PermissionStatus['screen'] | null;
}

export default function MacBrowserMeetings({ initial = null }: MacBrowserMeetingsProps) {
  const [screen, setScreen] = useState<PermissionStatus['screen'] | null>(initial);

  const refresh = useCallback(async () => {
    try { setScreen((await window.meetmind.permissions.status()).screen); } catch { /* keep the last status */ }
  }, []);

  // Re-read when the window regains focus, e.g. back from System Settings.
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  // Asking first puts MeetMind on the list in System Settings, so there is a switch to turn on.
  const handleAllow = async () => {
    try {
      const { granted } = await window.meetmind.permissions.request('screen');
      if (!granted) await window.meetmind.permissions.openSettings('screen');
    } catch { /* the row keeps showing what is missing */ }
    refresh();
  };

  if (!screen) return null;
  const allowed = screen === 'granted';
  return (
    <SettingRow
      label="Meetings in a browser"
      description={allowed
        ? 'MeetMind reads window titles only while a browser, Zoom or Teams uses your microphone. They stay on this Mac.'
        : 'To recognise Google Meet, Zoom or Teams in a browser, MeetMind needs Screen & System Audio Recording, which lets it read window titles. The Zoom and Teams apps are detected without it. macOS may ask you to reopen MeetMind afterwards.'}
    >
      <div className="flex items-center gap-16">
        <span className="inline-flex items-center gap-8 text-caption text-ink" role="status">
          <StatusDot tone={allowed ? 'ok' : 'warning'} />
          {allowed ? 'Allowed' : 'Not allowed'}
        </span>
        {!allowed && <button type="button" onClick={handleAllow} className="btn-ghost btn-sm">Allow</button>}
      </div>
    </SettingRow>
  );
}
