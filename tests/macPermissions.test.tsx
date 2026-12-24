import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppContext, type AppContextValue } from '../renderer/lib/app-context';
import type { RendererConfig } from '../electron/shared';
import MacBrowserMeetings from '../renderer/components/settings/MacBrowserMeetings';
import MacPermissions from '../renderer/components/settings/MacPermissions';

// The Permissions card only renders on macOS, so it can't be seen in the Windows dev app; this
// at least renders it to markup to catch crashes and check the copy.
interface FakeContext {
  config: Partial<RendererConfig>;
  updateConfig: () => void;
  isRecording: boolean;
}

function render(ctx: FakeContext) {
  return renderToStaticMarkup(
    React.createElement(AppContext.Provider, { value: ctx as unknown as AppContextValue }, React.createElement(MacPermissions)),
  );
}

describe('MacPermissions', () => {
  it('lists both permissions and every capture method, marking the one in use', () => {
    const html = render({ config: { macCaptureStrategy: 'frame' }, updateConfig: () => {}, isRecording: false });
    expect(html).toContain('Microphone');
    expect(html).toContain('Screen &amp; System Audio Recording');
    expect(html).toContain('Screen source');
    expect(html).toContain('App window source · in use');
    expect(html).toContain('System picker');
  });

  it('asks to stop a running recording before testing', () => {
    const html = render({ config: {}, updateConfig: () => {}, isRecording: true });
    expect(html).toContain('Stop the current recording to run a test.');
  });
});

describe('MacBrowserMeetings', () => {
  const markup = (initial: 'granted' | 'denied' | 'not-determined' | null) => renderToStaticMarkup(React.createElement(MacBrowserMeetings, { initial }));

  it('explains what browser meetings need, with a button, until the permission is given', () => {
    for (const state of ['denied', 'not-determined'] as const) {
      const html = markup(state);
      expect(html).toContain('Screen &amp; System Audio Recording');
      expect(html).toContain('Not allowed');
      expect(html).toContain('>Allow</button>');
    }
  });

  it('shows no button once allowed, and nothing before the status is known', () => {
    expect(markup('granted')).toContain('Allowed');
    expect(markup('granted')).not.toContain('<button');
    expect(markup(null)).toBe('');
  });
});
