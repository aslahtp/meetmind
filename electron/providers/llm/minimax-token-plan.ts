import { createOpenAICompatibleLLM, regionBaseUrl, regionOption } from '../shared/openai-compat-llm';

const REGIONS: Record<string, string> = {
  intl: 'https://api.minimax.io/v1',
  cn: 'https://api.minimaxi.com/v1',
};

export default createOpenAICompatibleLLM(
  {
    id: 'minimax-token-plan',
    name: 'MiniMax Token Plan',
    badge: 'M4',
    icon: 'minimax',
    group: 'open-weight',
    pricing: 'Pay-per-token, from $0.15 / $0.60 per 1M tokens (M3.1 Flash)',
    description: "MiniMax's reasoning models with a 1M-token context; M3.1 Flash is among the cheapest capable models.",
    credentials: [
      {
        configKey: 'minimaxTokenPlanApiKey',
        label: 'MiniMax Token Plan key',
        type: 'password',
        placeholder: 'sk-cp-...',
        link: { href: 'https://platform.minimax.io/user-center/basic-information/interface-key', label: 'MiniMax platform' },
        required: true,
      },
      regionOption('minimaxTokenPlanRegion', [
        ['intl', 'International (api.minimax.io)'],
        ['cn', 'Mainland China (api.minimaxi.com)'],
      ], 'Keys from the Chinese platform only work with the China endpoint.'),
    ],
    guide: [
      { text: 'Go to the MiniMax platform', url: 'https://platform.minimax.io/user-center/basic-information/interface-key' },
      { text: 'Sign in, add credit and create an API key' },
      { text: 'Paste the key into the MiniMax API key field' },
    ],
    models: [
      { id: 'DeepSeek-Flash', name: 'DeepSeek Flash', badge: 'Flash', description: 'Token Plan small-model slot; fast reasoning on MiniMax M Plan (1M context).' },
      { id: 'MiniMax-M3.1-Flash', name: 'MiniMax M3.1 Flash', badge: 'Default', description: 'Fast, very low-cost reasoning model (1M context).' },
      { id: 'MiniMax-M4', name: 'MiniMax M4', badge: 'Flagship', description: "MiniMax's newest and most capable model (1M context)." },
      { id: 'MiniMax-M3', name: 'MiniMax M3', badge: 'Previous', description: 'Previous flagship reasoning model (1M context).' },
    ],
    olderModels: [
      { id: 'MiniMax-M2.7', name: 'MiniMax M2.7', badge: 'M2', description: 'Earlier open-weight M2 model.' },
    ],
    defaultModel: 'DeepSeek-Flash',
    allowCustomModel: true,
  },
  {
    label: 'MiniMax',
    apiKeyKey: 'minimaxTokenPlanApiKey',
    baseUrl: regionBaseUrl(REGIONS, 'minimaxTokenPlanRegion'),
    // Temperature is fixed on M3+, and JSON mode isn't documented for the OpenAI endpoint
    // (the prompt still asks for JSON). Reasoning is split out of `content` when the model
    // allows it; any inline <think> block left is stripped by the factory.
    temperature: () => undefined,
    jsonMode: false,
    maxTokens: { param: 'max_completion_tokens', value: () => undefined },
    extraBody: (_model, _config, purpose) => (purpose === 'test' ? {} : { reasoning_split: true }),
  }
);
