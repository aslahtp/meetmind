import { createOpenAICompatibleLLM } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'together',
    name: 'Together AI',
    badge: 'Open models',
    icon: 'together',
    group: 'aggregator',
    pricing: 'Pay-per-token at each model\'s price',
    description: 'Fast hosted inference for open-weight models such as Kimi, DeepSeek, GLM, Qwen and Llama.',
    credentials: [
      {
        configKey: 'togetherApiKey',
        label: 'Together AI API key',
        type: 'password',
        placeholder: 'Your Together key',
        link: { href: 'https://api.together.ai/settings/api-keys', label: 'Together AI settings' },
        required: true,
      },
    ],
    guide: [
      { text: 'Go to Together AI', url: 'https://api.together.ai/settings/api-keys' },
      { text: 'Sign in, add credit and copy your API key' },
      { text: 'Paste the key into the Together AI API key field' },
    ],
    models: [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1017', name: 'DeepSeek V4.1 Flash', badge: 'Default', description: 'Fast, low-cost hybrid-reasoning model (1M context).' },
      { id: 'moonshotai/Kimi-K3.1-Pro', name: 'Kimi K3.1 Pro', badge: 'Recommended', description: "Together's recommended reasoning model (1M context)." },
      { id: 'zai-org/GLM-5.3', name: 'GLM-5.3', badge: 'Open weights', description: "Z.ai's open-weight reasoning model (1M context)." },
      { id: 'Qwen/Qwen3.7-Max', name: 'Qwen 3.7 Max', badge: 'Multilingual', description: "Alibaba's large Qwen model." },
    ],
    olderModels: [
      { id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', name: 'Llama 3.3 70B Turbo', badge: 'Non-reasoning', description: 'Fast non-reasoning Llama model (128K context).' },
    ],
    defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    allowCustomModel: true,
  },
  {
    label: 'Together AI',
    apiKeyKey: 'togetherApiKey',
    baseUrl: () => 'https://api.together.ai/v1',
    listModels: true,
    describeListedModel: (m) => (typeof m.display_name === 'string' ? { name: m.display_name } : {}),
  }
);
