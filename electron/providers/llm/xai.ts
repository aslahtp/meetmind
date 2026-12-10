import { createOpenAICompatibleLLM, effortOption, selectedValue } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'xai',
    name: 'xAI Grok',
    badge: 'Grok 4.7',
    icon: 'xai',
    group: 'frontier',
    pricing: 'Pay-per-token, from $1.25 / $2.50 per 1M tokens (Grok 4.3)',
    description: "xAI's Grok reasoning models with 500K–1M tokens of context.",
    credentials: [
      {
        configKey: 'xaiApiKey',
        label: 'xAI API key',
        type: 'password',
        placeholder: 'xai-...',
        link: { href: 'https://console.x.ai', label: 'xAI console' },
        required: true,
      },
    ],
    options: [
      effortOption('xaiReasoningEffort', [
        ['low', 'Low (fastest)'],
        ['medium', 'Medium (balanced)'],
        ['high', 'High (thorough)'],
        ['xhigh', 'XHigh (deepest reasoning)'],
      ], 'How long Grok thinks before writing (Grok 4.5 and later).'),
    ],
    guide: [
      { text: 'Go to the xAI console', url: 'https://console.x.ai' },
      { text: 'Sign in, open API Keys and create a key' },
      { text: 'Paste the key into the xAI API key field' },
    ],
    models: [
      { id: 'grok-4.3', name: 'Grok 4.3', badge: 'Default', description: 'Fast, low-cost reasoning model with a 1M-token context.' },
      { id: 'grok-4.7', name: 'Grok 4.7', badge: 'Flagship', description: "xAI's most capable model (500K context; higher rate above 200K tokens)." },
      { id: 'grok-4.6', name: 'Grok 4.6', badge: 'Previous', description: 'Previous Grok flagship (500K context).' },
    ],
    olderModels: [
      { id: 'grok-4.5', name: 'Grok 4.5', badge: '4.5', description: 'Earlier Grok 4 release (500K context).' },
      { id: 'grok-4-1-fast-reasoning', name: 'Grok 4.1 Fast', badge: 'Fast', description: 'Older fast reasoning model with a 2M-token context.' },
    ],
    defaultModel: 'grok-4.3',
    allowCustomModel: true,
    _deprecatedModels: { 'grok-3': 'grok-4.3', 'grok-4-0709': 'grok-4.7', 'grok-3-mini': 'grok-4.3' },
  },
  {
    label: 'xAI',
    apiKeyKey: 'xaiApiKey',
    baseUrl: () => 'https://api.x.ai/v1',
    extraBody: (model, config, purpose) => {
      if (purpose === 'test' || !/^grok-4\.[5-9]/.test(model)) return {};
      const effort = selectedValue(config, 'xaiReasoningEffort', ['low', 'medium', 'high', 'xhigh']);
      return effort ? { reasoning_effort: effort } : {};
    },
    listModels: true,
  }
);
