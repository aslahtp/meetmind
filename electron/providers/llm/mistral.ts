import { createOpenAICompatibleLLM, effortOption, selectedValue } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'mistral',
    name: 'Mistral AI',
    badge: 'Large 4',
    icon: 'mistral',
    group: 'frontier',
    pricing: 'Free experiment tier, then pay-per-token',
    description: "Mistral's open-weight models from Europe, including Mistral Large 4 with a 1M-token context.",
    credentials: [
      {
        configKey: 'mistralApiKey',
        label: 'Mistral API key',
        type: 'password',
        placeholder: 'Your Mistral key',
        hint: 'The same Mistral key is used for Voxtral speech-to-text.',
        link: { href: 'https://console.mistral.ai/api-keys', label: 'Mistral console' },
        required: true,
      },
    ],
    options: [
      effortOption('mistralReasoningEffort', [
        ['none', 'Off (Small and Medium only)'],
        ['low', 'Low (Large 4)'],
        ['medium', 'Medium (Large 4)'],
        ['high', 'High'],
      ], 'Reasoning depth. Large 4 takes Low–High; Small 4 and Medium 3.5 take Off or High.'),
    ],
    guide: [
      { text: 'Go to the Mistral console', url: 'https://console.mistral.ai/api-keys' },
      { text: 'Sign in, choose a plan (the Experiment plan is free) and create an API key' },
      { text: 'Paste the key into the Mistral API key field' },
    ],
    models: [
      { id: 'mistral-large-4', name: 'Mistral Large 4', badge: 'Default', description: 'Flagship open-weight reasoning model (1M context).' },
      { id: 'mistral-small-2603', name: 'Mistral Small 4', badge: 'Fast', description: 'Small hybrid-reasoning model; quick and inexpensive.' },
      { id: 'ministral-14b-2512', name: 'Ministral 14B', badge: 'Budget', description: 'Compact model with a 256K context for short meetings.' },
    ],
    olderModels: [
      { id: 'mistral-medium-3-5', name: 'Mistral Medium 3.5', badge: 'Deprecated', description: 'Previous mid-size model (256K context); replaced by Large 4.' },
      { id: 'mistral-large-2512', name: 'Mistral Large 3', badge: 'Retiring', description: 'Previous flagship (256K context); retires April 2027.' },
    ],
    defaultModel: 'mistral-large-4',
    allowCustomModel: true,
    _deprecatedModels: { 'mistral-medium-3-1': 'mistral-large-4', 'magistral-medium-latest': 'mistral-large-4', 'magistral-small-latest': 'mistral-small-2603' },
  },
  {
    label: 'Mistral',
    apiKeyKey: 'mistralApiKey',
    baseUrl: () => 'https://api.mistral.ai/v1',
    extraBody: (model, config, purpose) => {
      if (purpose === 'test') return {};
      const large4 = model.startsWith('mistral-large-4');
      const effort = selectedValue(config, 'mistralReasoningEffort', large4 ? ['low', 'medium', 'high'] : ['none', 'high']);
      return effort ? { reasoning_effort: effort } : {};
    },
    listModels: true,
  }
);
