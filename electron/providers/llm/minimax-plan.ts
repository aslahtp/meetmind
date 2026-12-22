import { createOpenAICompatibleLLM, regionBaseUrl, regionOption } from '../shared/openai-compat-llm';

const REGIONS: Record<string, string> = {
  intl: 'https://api.minimax.io/v1',
  cn: 'https://api.minimax.cn/v1',
};

export default createOpenAICompatibleLLM(
  {
    id: 'minimax-plan',
    name: 'MiniMax M Plan / Token Plan',
    badge: 'M4',
    icon: 'minimax',
    group: 'open-weight',
    pricing: 'Subscription with usage limits (M Plan / Token Plan)',
    description: "For people with a MiniMax M Plan or Token Plan key: subscription models with usage limits, defaulting to DeepSeek Flash (1M context).",
    credentials: [
      {
        configKey: 'minimaxPlanApiKey',
        label: 'MiniMax M Plan / Token Plan key',
        type: 'password',
        placeholder: 'sk-cp-...',
        link: { href: 'https://platform.minimax.io/console/plan', label: 'MiniMax Plan Details' },
        required: true,
      },
      regionOption('minimaxPlanRegion', [
        ['intl', 'International (api.minimax.io)'],
        ['cn', 'Mainland China (api.minimax.cn)'],
      ], 'Keys from the Chinese platform only work with the China endpoint.'),
    ],
    guide: [
      { text: 'Subscribe to a MiniMax M Plan' },
      { text: 'Copy the plan key from Plan Details', url: 'https://platform.minimax.io/console/plan' },
      { text: 'For mainland China, use Plan Details on the China platform', url: 'https://platform.minimax.cn/console/plan' },
      { text: 'Paste the plan key into the plan key field' },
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
    apiKeyKey: 'minimaxPlanApiKey',
    baseUrl: regionBaseUrl(REGIONS, 'minimaxPlanRegion'),
    // Temperature is fixed on M3+, and JSON mode isn't documented for the OpenAI endpoint
    // (the prompt still asks for JSON). Reasoning is split out of `content` when the model
    // allows it; any inline <think> block left is stripped by the factory.
    temperature: () => undefined,
    jsonMode: false,
    maxTokens: { param: 'max_completion_tokens', value: () => undefined },
    extraBody: (_model, _config, purpose) => (purpose === 'test' ? {} : { reasoning_split: true }),
  }
);
