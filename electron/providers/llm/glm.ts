import { createOpenAICompatibleLLM, regionBaseUrl, regionOption, selectedValue } from '../shared/openai-compat-llm';

const REGIONS: Record<string, string> = {
  intl: 'https://api.z.ai/api/paas/v4',
  cn: 'https://open.bigmodel.cn/api/paas/v4',
};

export default createOpenAICompatibleLLM(
  {
    id: 'glm',
    name: 'GLM (Z.ai)',
    badge: 'GLM-5.4',
    icon: 'zai',
    group: 'open-weight',
    pricing: 'Pay-per-token, from $0.15 / $0.50 per 1M tokens (GLM-5.3 Flash)',
    description: "Z.ai's (Zhipu) GLM models: strong reasoning and a 1M-token context at a low price.",
    credentials: [
      {
        configKey: 'zaiApiKey',
        label: 'Z.ai API key',
        type: 'password',
        placeholder: 'xxxxxxxx.xxxxxxxx',
        link: { href: 'https://z.ai/manage-apikey/apikey-list', label: 'Z.ai console' },
        required: true,
      },
      regionOption('zaiRegion', [
        ['intl', 'International (api.z.ai)'],
        ['cn', 'Mainland China (open.bigmodel.cn)'],
      ], 'Keys from bigmodel.cn only work with the China endpoint.'),
    ],
    options: [
      {
        configKey: 'zaiThinking',
        label: 'Thinking',
        type: 'select',
        defaultValue: 'auto',
        hint: 'GLM-5.4 thinks by default; turn it off for faster notes.',
        choices: [
          { value: 'auto', label: 'Auto (model default)' },
          { value: 'enabled', label: 'On (more thorough)' },
          { value: 'disabled', label: 'Off (faster)' },
        ],
      },
    ],
    guide: [
      { text: 'Go to the Z.ai console', url: 'https://z.ai/manage-apikey/apikey-list' },
      { text: 'Sign in, add credit and create an API key' },
      { text: 'Paste the key into the Z.ai API key field' },
    ],
    models: [
      { id: 'glm-5.4', name: 'GLM-5.4', badge: 'Default', description: 'Z.ai flagship reasoning model (1M context, 128K output).' },
      { id: 'glm-5.3', name: 'GLM-5.3', badge: 'Open weights', description: 'Previous flagship, open-weight (1M context).' },
      { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', badge: 'Low cost', description: 'Fast, very cheap model; popular for high-volume work.' },
    ],
    olderModels: [
      { id: 'glm-5.2', name: 'GLM-5.2', badge: '5.2', description: 'Earlier GLM-5 release (1M context).' },
      { id: 'glm-5.1', name: 'GLM-5.1', badge: '5.1', description: 'Earlier GLM-5 release (200K context).' },
    ],
    defaultModel: 'glm-5.4',
    allowCustomModel: true,
  },
  {
    label: 'Z.ai',
    apiKeyKey: 'zaiApiKey',
    baseUrl: regionBaseUrl(REGIONS, 'zaiRegion'),
    extraBody: (_model, config, purpose) => {
      if (purpose === 'test') return { thinking: { type: 'disabled' } };
      const thinking = selectedValue(config, 'zaiThinking', ['enabled', 'disabled']);
      return thinking ? { thinking: { type: thinking } } : {};
    },
  }
);
