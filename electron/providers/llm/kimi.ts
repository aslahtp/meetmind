import { createOpenAICompatibleLLM, effortOption, regionBaseUrl, regionOption, selectedValue } from '../shared/openai-compat-llm';

const REGIONS: Record<string, string> = {
  intl: 'https://api.moonshot.ai/v1',
  cn: 'https://api.moonshot.cn/v1',
};

export default createOpenAICompatibleLLM(
  {
    id: 'kimi',
    name: 'Kimi (Moonshot AI)',
    badge: 'K3.1',
    icon: 'kimi',
    group: 'open-weight',
    pricing: 'Pay-per-token, from $0.30 / $1.20 per 1M tokens (K3.2 Flash)',
    description: "Moonshot AI's Kimi reasoning models, known for long-document work (1M context).",
    credentials: [
      {
        configKey: 'moonshotApiKey',
        label: 'Moonshot API key',
        type: 'password',
        placeholder: 'sk-...',
        link: { href: 'https://platform.moonshot.ai/console/api-keys', label: 'Kimi platform' },
        required: true,
      },
      regionOption('moonshotRegion', [
        ['intl', 'International (api.moonshot.ai)'],
        ['cn', 'Mainland China (api.moonshot.cn)'],
      ], 'Keys from the Chinese platform only work with the China endpoint.'),
    ],
    options: [
      effortOption('moonshotReasoningEffort', [
        ['low', 'Low (fastest)'],
        ['high', 'High'],
        ['max', 'Max (deepest reasoning)'],
      ], 'How long Kimi thinks before writing. Auto uses High for K3.2 Flash, as Kimi recommends, and the model default (Max) for the others.'),
    ],
    guide: [
      { text: 'Go to the Kimi platform', url: 'https://platform.moonshot.ai/console/api-keys' },
      { text: 'Sign in, top up at least $1 and create an API key' },
      { text: 'Paste the key into the Moonshot API key field' },
    ],
    models: [
      { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', badge: 'Default', description: "Moonshot's flagship reasoning model for long-horizon knowledge work (1M context)." },
      { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi K3.1 Pro Highspeed', badge: 'Fast', description: 'The same model served faster, at twice the price.' },
      { id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash', badge: 'Low cost', description: 'Fast model for everyday work, at a fraction of the price (1M context).' },
      { id: 'kimi-k3', name: 'Kimi K3', badge: 'Previous', description: 'Earlier K3 reasoning model (1M context).' },
    ],
    defaultModel: 'kimi-k3.1-pro',
    allowCustomModel: true,
    _deprecatedModels: {
      'kimi-k2.6': 'kimi-k3.2-flash',   // retired end of December 2026; the others cost more than it did
      'kimi-k2.5': 'kimi-k3.1-pro',
      'kimi-k2-0905-preview': 'kimi-k3.1-pro',
      'kimi-k2-turbo-preview': 'kimi-k3.1-pro-highspeed',
    },
  },
  {
    label: 'Kimi',
    apiKeyKey: 'moonshotApiKey',
    baseUrl: regionBaseUrl(REGIONS, 'moonshotRegion'),
    // K3 models use a fixed temperature and reject other values.
    temperature: (model) => (model.startsWith('kimi-k3') ? undefined : 0.3),
    extraBody: (model, config, purpose) => {
      if (purpose === 'test' || !model.startsWith('kimi-k3')) return {};
      // Flash defaults to Max, where Kimi says it overthinks; it recommends High for everyday work.
      const effort = selectedValue(config, 'moonshotReasoningEffort', ['low', 'high', 'max'])
        ?? (model === 'kimi-k3.2-flash' ? 'high' : undefined);
      return effort ? { reasoning_effort: effort } : {};
    },
    listModels: true,
  }
);
