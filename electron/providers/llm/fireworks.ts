import { createOpenAICompatibleLLM } from '../shared/openai-compat-llm';

export default createOpenAICompatibleLLM(
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    badge: 'Open models',
    icon: 'fireworks',
    group: 'aggregator',
    pricing: 'Pay-per-token at each model\'s price',
    description: 'Fast hosted inference for open-weight models such as DeepSeek, GLM and Kimi.',
    credentials: [
      {
        configKey: 'fireworksApiKey',
        label: 'Fireworks API key',
        type: 'password',
        placeholder: 'fw_...',
        link: { href: 'https://app.fireworks.ai/settings/users/api-keys', label: 'Fireworks settings' },
        required: true,
      },
    ],
    guide: [
      { text: 'Go to Fireworks AI', url: 'https://app.fireworks.ai/settings/users/api-keys' },
      { text: 'Sign in, add credit and create an API key' },
      { text: 'Paste the key into the Fireworks API key field' },
    ],
    models: [
      { id: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', name: 'DeepSeek V4.1 Flash', badge: 'Default', description: 'Fast, low-cost hybrid-reasoning model (1M context).' },
      { id: 'accounts/fireworks/models/glm-5p3', name: 'GLM-5.3', badge: 'Open weights', description: "Z.ai's open-weight reasoning model." },
      { id: 'accounts/fireworks/models/glm-5p3-flash', name: 'GLM-5.3 Flash', badge: 'Low cost', description: 'Cheap, fast GLM model.' },
      { id: 'accounts/fireworks/models/kimi-k3', name: 'Kimi K3', badge: 'Reasoning', description: "Moonshot's K3 reasoning model (1M context)." },
    ],
    defaultModel: 'accounts/fireworks/models/deepseek-v4p1-flash-1017',
    allowCustomModel: true,
  },
  {
    label: 'Fireworks',
    apiKeyKey: 'fireworksApiKey',
    baseUrl: () => 'https://api.fireworks.ai/inference/v1',
    listModels: true,
  }
);
