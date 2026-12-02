import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TestAction } from '../renderer/components/settings/SettingsParts';

describe('TestAction', () => {
  it('renders a compact ghost button with an icon when idle', () => {
    const html = renderToStaticMarkup(
      React.createElement(TestAction, {
        onClick: () => {},
        testing: false,
        label: 'Test Google Gemini connection',
        result: null,
        successLabel: 'Google Gemini verified',
      }),
    );

    expect(html).toContain('btn-ghost btn-sm');
    expect(html).toContain('<svg');
    expect(html).toContain('Test Google Gemini connection');
    expect(html).not.toContain('Testing…');
  });

  it('shows a spinner and disables the button while testing', () => {
    const html = renderToStaticMarkup(
      React.createElement(TestAction, {
        onClick: () => {},
        testing: true,
        label: 'Test Claude connection',
        result: null,
      }),
    );

    expect(html).toContain('Testing…');
    expect(html).toContain('disabled=""');
    expect(html).toContain('spinner');
  });

  it('shows an inline verified indicator with round-trip latency and retry icon after success', () => {
    const subSecond = renderToStaticMarkup(
      React.createElement(TestAction, {
        onClick: () => {},
        testing: false,
        label: 'Test Groq connection',
        result: { success: true, model: 'openai/gpt-oss-120b', latencyMs: 342 },
        successLabel: 'Groq verified',
      }),
    );
    expect(subSecond).toContain('role="status"');
    expect(subSecond).toContain('Groq verified');
    expect(subSecond).toContain('342 ms');
    expect(subSecond).toContain('dot-mint');
    expect(subSecond).toContain('Test Groq connection');

    const overSecond = renderToStaticMarkup(
      React.createElement(TestAction, {
        onClick: () => {},
        testing: false,
        label: 'Test AssemblyAI connection',
        result: { success: true, latencyMs: 1460 },
        successLabel: 'AssemblyAI verified',
      }),
    );
    expect(overSecond).toContain('1.5 s');
  });

  it('shows an inline signal alert on failure', () => {
    const html = renderToStaticMarkup(
      React.createElement(TestAction, {
        onClick: () => {},
        testing: false,
        label: 'Test AssemblyAI connection',
        result: { success: false, error: 'AssemblyAI API error (401): Invalid API key' },
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('text-signal');
    expect(html).toContain('AssemblyAI API error (401): Invalid API key');
  });
});
