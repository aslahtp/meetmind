import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describeProviders } from '../electron/providers/index';
import { SuggestedPicks } from '../renderer/components/settings/providers/ProviderCard';
import { isPickActive, suggestedPicks } from '../renderer/lib/providers';
import type { ProviderDescriptor } from '../electron/shared';

// The real icons import SVG assets that Vitest doesn't resolve; the icon isn't under test.
vi.mock('../renderer/components/settings/providers/providerIcons', () => ({
  providerIcon: () => function Icon() { return null; },
}));

const { llm, stt } = describeProviders();

const fake = (id: string, models: ProviderDescriptor['models'], extra: Partial<ProviderDescriptor> = {}): ProviderDescriptor => ({
  id,
  name: id.toUpperCase(),
  credentials: [{ configKey: `${id}ApiKey`, label: 'Key', type: 'password', required: true }],
  defaultModel: models[0]?.id ?? '',
  models,
  ...extra,
});

describe('suggestedPicks', () => {
  it('lists the real Suggested picks in order: OpenRouter Free, then the Gemini free tier', () => {
    expect(suggestedPicks(llm).map((p) => [p.id, p.name, p.badge])).toEqual([
      ['openrouter:openrouter/free', 'OpenRouter Free', 'Free'],
      ['gemini:gemini-4-hydrogen', 'Gemini free tier', 'Free'],
    ]);
  });

  it('lists the transcription picks in order: AssemblyAI, then Groq Whisper', () => {
    expect(suggestedPicks(stt).map((p) => [p.id, p.name, p.badge])).toEqual([
      ['assemblyai:assemblyai-stt-3-7', 'AssemblyAI', 'Free hours'],
      ['groq:whisper-large-v3-turbo', 'Groq Whisper', 'Free'],
    ]);
  });

  it('sorts by order, includes older models and skips unmarked ones', () => {
    const picks = suggestedPicks([
      fake('a', [{ id: 'a1', name: 'A1', suggested: { order: 3, name: 'A pick', description: 'd' } }, { id: 'a2', name: 'A2' }]),
      fake('b', [{ id: 'b1', name: 'B1' }], { olderModels: [{ id: 'b0', name: 'B0', suggested: { order: 1, name: 'B pick', description: 'd' } }] }),
    ]);
    expect(picks.map((p) => [p.provider.id, p.model])).toEqual([['b', 'b0'], ['a', 'a1']]);
    expect(suggestedPicks(null)).toEqual([]);
  });
});

describe('isPickActive', () => {
  const [orFree, geminiFree] = suggestedPicks(llm);

  it('is active only for the chosen provider with the pick model', () => {
    expect(isPickActive(orFree, 'openrouter', { openrouter: 'openrouter/free' })).toBe(true);
    expect(isPickActive(orFree, 'openrouter', { openrouter: 'deepseek/deepseek-v4.1-flash' })).toBe(false);
    expect(isPickActive(orFree, 'gemini', { openrouter: 'openrouter/free' })).toBe(false);
  });

  it("uses the provider's default model when none is saved", () => {
    // Gemini's suggested model is also its default model, so a fresh Gemini choice counts.
    expect(isPickActive(geminiFree, 'gemini', {})).toBe(true);
    // OpenRouter's default model is not the free router.
    expect(isPickActive(orFree, 'openrouter', {})).toBe(false);
  });
});

describe('SuggestedPicks rendering', () => {
  const render = (providerId: string, models: Record<string, string>, values: object = {}) =>
    renderToStaticMarkup(
      React.createElement(SuggestedPicks, { picks: suggestedPicks(llm), providerId, models, values, onPick: () => {} }),
    );

  it('shows a labelled Suggested group with one toggle per pick, the active one pressed', () => {
    const html = render('openrouter', { openrouter: 'openrouter/free' });
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+"/);
    expect(html).toContain('>Suggested<');
    expect(html).toMatch(/aria-pressed="true" data-suggested="openrouter:openrouter\/free"/);
    expect(html).toMatch(/aria-pressed="false" data-suggested="gemini:gemini-4-hydrogen"/);
    expect(html.indexOf('OpenRouter Free')).toBeLessThan(html.indexOf('Gemini free tier'));
    expect(html).toContain('Free, rate-limited');
  });

  it('shows whether each pick has its key', () => {
    expect(render('gemini', {})).not.toContain('Key set');
    const html = render('gemini', {}, { geminiApiKey: 'AIza-test' });
    expect(html).toMatch(/aria-pressed="true" data-suggested="gemini:gemini-4-hydrogen"/);
    expect(html.match(/Key set/g)).toHaveLength(1);
    expect(html.match(/No key/g)).toHaveLength(1);
  });

  it('renders the transcription picks with AssemblyAI active on its default model', () => {
    const html = renderToStaticMarkup(
      React.createElement(SuggestedPicks, { picks: suggestedPicks(stt), providerId: 'assemblyai', models: {}, values: {}, onPick: () => {} }),
    );
    expect(html).toMatch(/aria-pressed="true" data-suggested="assemblyai:assemblyai-stt-3-7"/);
    expect(html).toMatch(/aria-pressed="false" data-suggested="groq:whisper-large-v3-turbo"/);
  });

  it('renders nothing without picks', () => {
    const html = renderToStaticMarkup(
      React.createElement(SuggestedPicks, { picks: [], providerId: 'x', models: {}, values: {}, onPick: () => {} }),
    );
    expect(html).toBe('');
  });
});
