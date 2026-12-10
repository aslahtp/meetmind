import { createOpenAICompatibleLLM, effortOption, selectedValue } from '../shared/openai-compat-llm';

const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;

export default createOpenAICompatibleLLM(
  {
    id: 'openai',
    name: 'OpenAI',
    badge: 'GPT-6.2',
    icon: 'openai',
    group: 'frontier',
    pricing: 'Pay-per-token, from $0.10 / $0.50 per 1M tokens (GPT-6 Luna)',
    description: "OpenAI's GPT models with up to 1M tokens of context. GPT-6.2 Sol balances quality and cost for meeting notes.",
    credentials: [
      {
        configKey: 'openaiApiKey',
        label: 'OpenAI API key',
        type: 'password',
        placeholder: 'sk-proj-...',
        hint: 'The same OpenAI key is used for OpenAI speech-to-text.',
        link: { href: 'https://platform.openai.com/api-keys', label: 'OpenAI platform' },
        required: true,
      },
    ],
    options: [
      effortOption('openaiReasoningEffort', [
        ['low', 'Low (fastest)'],
        ['medium', 'Medium (balanced)'],
        ['high', 'High (thorough)'],
        ['xhigh', 'XHigh (deepest reasoning)'],
      ], 'How long GPT models think before writing. Auto uses the model default.'),
    ],
    guide: [
      { text: 'Go to the OpenAI platform', url: 'https://platform.openai.com/api-keys' },
      { text: 'Sign in, add billing credit, and click "Create new secret key"' },
      { text: 'Paste the key into the OpenAI API key field' },
    ],
    models: [
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', badge: 'Default', description: 'Balanced GPT-6.2 reasoning model: strong notes at a moderate price (1M context, 128K output).' },
      { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', badge: 'Flagship', description: "OpenAI's most capable model, for long or technical meetings (1M context)." },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', badge: 'Low cost', description: 'Fast, very cheap reasoning model for everyday meetings (1M context).' },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', badge: 'Mid-tier', description: 'Previous GPT-6.1 mid-size model, a step down in price from Sol.' },
    ],
    olderModels: [
      { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', badge: '5.x', description: 'Previous-generation balanced model (1M context).' },
      { id: 'gpt-5.5', name: 'GPT-5.5', badge: '5.x', description: 'GPT-5.5 (1M context, 128K output).' },
      { id: 'gpt-5.4', name: 'GPT-5.4', badge: '5.x', description: 'GPT-5.4 (1M context, 128K output).' },
    ],
    defaultModel: 'gpt-6.2-sol',
    allowCustomModel: true,
    _deprecatedModels: {
      'o3': 'gpt-6.2-sol',
      'o3-pro': 'gpt-6.2-astra',
      'o4-mini': 'gpt-6-luna',
      'gpt-5': 'gpt-6.2-sol',
      'gpt-5-pro': 'gpt-6.2-astra',
      'gpt-5-mini': 'gpt-6-luna',
      'gpt-5-nano': 'gpt-6-luna',
      'gpt-4.1-nano': 'gpt-6-luna',
    },
  },
  {
    label: 'OpenAI',
    apiKeyKey: 'openaiApiKey',
    baseUrl: () => 'https://api.openai.com/v1',
    // GPT-5 and later are reasoning models: they reject `temperature`, and the output cap
    // (max_completion_tokens) also covers hidden reasoning, so none is set.
    temperature: (model) => (/^(gpt-[5-9]|o\d)/.test(model) ? undefined : 0.3),
    maxTokens: { param: 'max_completion_tokens', value: () => undefined },
    extraBody: (model, config, purpose) => {
      if (purpose === 'test' || !/^(gpt-[5-9]|o\d)/.test(model)) return {};
      const effort = selectedValue(config, 'openaiReasoningEffort', EFFORTS);
      return effort ? { reasoning_effort: effort } : {};
    },
    listModels: true,
    limitHint: 'Your OpenAI usage tier sets the tokens-per-minute limit.',
  }
);
