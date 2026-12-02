import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ModelSelect, { modelMode } from '../renderer/components/settings/providers/ModelSelect';
import type { ProviderDescriptor } from '../electron/shared';

const gemini: ProviderDescriptor = {
  id: 'gemini',
  name: 'Gemini',
  credentials: [],
  defaultModel: 'gemini-4-hydrogen',
  models: [{ id: 'gemini-4-hydrogen', name: 'gemini-4-hydrogen' }],
  olderModels: [{ id: 'gemini-3.8-flash', name: 'gemini-3.8-flash' }, { id: 'gemini-3.7-flash', name: 'gemini-3.7-flash' }],
  latestModels: [{ id: 'gemini-flash-latest', name: 'gemini-flash-latest' }, { id: 'gemini-pro-latest', name: 'gemini-pro-latest' }],
  allowCustomModel: true,
};

describe('modelMode', () => {
  it('puts a saved model under the picker it came from (including olderModels as pinned)', () => {
    expect(modelMode(gemini, 'gemini-4-hydrogen')).toBe('pinned');
    expect(modelMode(gemini, 'gemini-3.7-flash')).toBe('pinned');
    expect(modelMode(gemini, 'gemini-pro-latest')).toBe('latest');
    expect(modelMode(gemini, 'gemini-exp-1234')).toBe('custom');
  });

  it('treats an unset model as pinned (the default)', () => {
    expect(modelMode(gemini, '')).toBe('pinned');
    expect(modelMode(gemini, undefined)).toBe('pinned');
  });

  it('never reports custom for a provider that does not allow it', () => {
    expect(modelMode({ ...gemini, allowCustomModel: false }, 'gemini-exp-1234')).toBe('pinned');
  });
});

describe('ModelSelect rendering', () => {
  it('collapses older models when a current model is active, and opens them when an older model is active', () => {
    const currentHtml = renderToStaticMarkup(
      React.createElement(ModelSelect, {
        idPrefix: 'llm-gemini',
        label: 'Google Gemini model',
        provider: gemini,
        value: 'gemini-4-hydrogen',
        onChange: () => {},
        toggle: true,
      }),
    );
    expect(currentHtml).toContain('Show older models (2)');
    expect(currentHtml).not.toContain('<details open=""');

    const olderHtml = renderToStaticMarkup(
      React.createElement(ModelSelect, {
        idPrefix: 'llm-gemini',
        label: 'Google Gemini model',
        provider: gemini,
        value: 'gemini-3.7-flash',
        onChange: () => {},
        toggle: true,
      }),
    );
    expect(olderHtml).toContain('<details open=""');
    expect(olderHtml).toContain('gemini-3.7-flash');
  });
});
