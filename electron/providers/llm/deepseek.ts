import { createOpenAICompatibleLLM, effortOption, selectedValue } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: 'V4',
    icon: 'deepseek',
    group: 'open-weight',
    pricing: 'Pay-per-token, from $0.15 / $0.60 per 1M tokens off-peak',
    description: "DeepSeek's open-weight V4 models: very low cost with a 1M-token context.",
    credentials: [
      {
        configKey: 'deepseekApiKey',
        label: 'DeepSeek API key',
        type: 'password',
        placeholder: 'sk-...',
        link: { href: 'https://platform.deepseek.com/api_keys', label: 'DeepSeek platform' },
        required: true,
      },
    ],
    options: [
      effortOption('deepseekReasoningEffort', [
        ['none', 'Off (no thinking, fastest)'],
        ['low', 'Low'],
        ['high', 'High'],
        ['max', 'Max (deepest reasoning)'],
      ], 'How much DeepSeek thinks before writing. Auto uses the model default (High).'),
    ],
    guide: [
      { text: 'Go to the DeepSeek platform', url: 'https://platform.deepseek.com/api_keys' },
      { text: 'Sign in, top up your balance and create an API key' },
      { text: 'Paste the key into the DeepSeek API key field' },
    ],
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek Flash', badge: 'Default', description: 'Latest V4.1 Flash: fast hybrid-reasoning model at a very low price (1M context).' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', badge: 'Pro', description: 'Larger V4 model for the most detailed notes (1M context).' },
    ],
    defaultModel: 'deepseek-flash',
    allowCustomModel: true,
    _deprecatedModels: {
      'deepseek-chat': 'deepseek-flash',
      'deepseek-reasoner': 'deepseek-v4-pro',
      'deepseek-v4-flash': 'deepseek-flash',
    },
  },
  {
    label: 'DeepSeek',
    apiKeyKey: 'deepseekApiKey',
    baseUrl: () => 'https://api.deepseek.com',
    // Thinking mode ignores temperature; the reasoning arrives in `reasoning_content`, which is skipped.
    temperature: () => undefined,
    extraBody: (_model, config, purpose) => {
      if (purpose === 'test') return {};
      const effort = selectedValue(config, 'deepseekReasoningEffort', ['none', 'low', 'high', 'max']);
      return effort ? { reasoning_effort: effort } : {};
    },
    listModels: true,
  }
);
