import type { Config } from '../../shared';
import { createOpenAICompatibleLLM, normalizeBaseUrl } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    badge: 'Any server',
    icon: 'custom',
    group: 'local',
    pricing: 'Depends on the server',
    description: 'Any server that speaks the OpenAI chat-completions API: vLLM, llama.cpp, LiteLLM, LocalAI, Jan, Azure OpenAI (v1 API) or another hosted provider.',
    credentials: [
      {
        configKey: 'customLlmBaseUrl',
        label: 'Base URL',
        type: 'text',
        placeholder: 'http://localhost:8000/v1',
        hint: 'The URL that /chat/completions and /models live under, usually ending in /v1.',
        required: true,
      },
      {
        configKey: 'customLlmApiKey',
        label: 'API key (optional)',
        type: 'password',
        placeholder: 'Leave empty if the server needs none',
        hint: 'Sent as a Bearer token.',
      },
    ],
    guide: [
      { text: 'Enter the base URL of your server, including /v1' },
      { text: 'Add an API key if the server needs one' },
      { text: 'Type the model ID, or click "Load available models" to pick one' },
    ],
    models: [],
    defaultModel: '',
    customModelOnly: true,
    allowCustomModel: true,
  },
  {
    label: 'Custom server',
    apiKeyKey: 'customLlmApiKey',
    apiKeyRequired: false,
    baseUrl: (config: Partial<Config>) => normalizeBaseUrl(config.customLlmBaseUrl, 'Custom server'),
    listModels: true,
  }
);
