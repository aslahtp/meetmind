/**
 * The single place providers are registered. To add an engine:
 *   1. create electron/providers/{stt|llm}/<name>.ts (see docs/ADDING_PROVIDERS.md)
 *   2. add one line below
 *   3. add an icon in renderer/components/settings/providers/providerIcons.ts
 */
import type { LLMProvider, ProviderDescriptor, ProviderKind, STTProvider } from '../shared';
import { createRegistry, type Registry } from './registry';
import google from './stt/google';
import sarvam from './stt/sarvam';
import assemblyai from './stt/assemblyai';
import groqStt from './stt/groq';
import azureStt from './stt/azure';
import openaiStt from './stt/openai';
import voxtral from './stt/voxtral';
import deepgram from './stt/deepgram';
import elevenlabs from './stt/elevenlabs';
import speechmatics from './stt/speechmatics';
import gladia from './stt/gladia';
import revai from './stt/revai';
import gemini from './llm/gemini';
import groqLlm from './llm/groq';
import claude from './llm/claude';
import openai from './llm/openai';
import xai from './llm/xai';
import mistral from './llm/mistral';
import deepseek from './llm/deepseek';
import qwen from './llm/qwen';
import kimi from './llm/kimi';
import glm from './llm/glm';
import minimax from './llm/minimax';
import minimaxTokenPlan from './llm/minimax-token-plan';
import openrouter from './llm/openrouter';
import together from './llm/together';
import fireworks from './llm/fireworks';
import ollama from './llm/ollama';
import lmstudio from './llm/lmstudio';
import customLlm from './llm/custom';

/**
 * Notes provider and model a new install starts on: OpenRouter's free models router, one of the
 * "Suggested" picks in Settings (models with `suggested` in their provider module). Existing installs
 * keep the provider and models stored in their config.
 */
const DEFAULT_LLM = { provider: 'openrouter', model: 'openrouter/free' } as const;

/** Speech-to-text engine and model a new install starts on (AssemblyAI, a Suggested pick); likewise kept by existing installs. */
const DEFAULT_STT = { provider: 'assemblyai', model: 'assemblyai-stt-3-7' } as const;

const sttRegistry: Registry<STTProvider> = createRegistry<STTProvider>('stt', ['transcribe', 'test'], { defaultId: DEFAULT_STT.provider });
const llmRegistry: Registry<LLMProvider> = createRegistry<LLMProvider>('llm', ['generate', 'test'], { defaultId: DEFAULT_LLM.provider });

// Settings lists them in this order; a new install starts on DEFAULT_STT.
[
  google, azureStt, openaiStt, voxtral,
  assemblyai, deepgram, elevenlabs, speechmatics, gladia, revai,
  sarvam, groqStt,
].forEach((p) => sttRegistry.register(p));

// Settings lists them in this order; a new install starts on DEFAULT_LLM.
[
  gemini, claude, openai, xai, mistral,
  deepseek, qwen, kimi, glm, minimax, minimaxTokenPlan,
  groqLlm, openrouter, together, fireworks,
  ollama, lmstudio, customLlm,
].forEach((p) => llmRegistry.register(p));

const registries: Record<ProviderKind, Registry<STTProvider | LLMProvider>> = { stt: sttRegistry, llm: llmRegistry };

/** Serializable descriptors for the renderer. */
function describeProviders(): { stt: ProviderDescriptor[]; llm: ProviderDescriptor[] } {
  return { stt: sttRegistry.describeAll(), llm: llmRegistry.describeAll() };
}

/** Config keys contributed by providers: [{configKey, type, providerId, kind, ...}]. */
function providerConfigKeys() {
  const seen = new Set();
  const out = [];
  for (const [kind, registry] of Object.entries(registries)) {
    for (const field of registry.configKeys()) {
      if (seen.has(field.configKey)) continue;
      seen.add(field.configKey);
      out.push({ ...field, kind });
    }
  }
  return out;
}

/** Retired model ID maps declared by each registered provider. */
function deprecatedModelMaps(): { stt: Record<string, Record<string, string>>; llm: Record<string, Record<string, string>> } {
  const stt: Record<string, Record<string, string>> = {};
  for (const p of sttRegistry.list()) {
    if (p._deprecatedModels) stt[p.id] = p._deprecatedModels;
  }
  const llm: Record<string, Record<string, string>> = {};
  for (const p of llmRegistry.list()) {
    if (p._deprecatedModels) llm[p.id] = p._deprecatedModels;
  }
  return { stt, llm };
}

export { DEFAULT_LLM, DEFAULT_STT, sttRegistry, llmRegistry, registries, describeProviders, providerConfigKeys, deprecatedModelMaps };
