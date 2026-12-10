import { createOpenAICompatibleLLM, regionBaseUrl, regionOption, selectedValue } from '../shared/openai-compat-llm';

const REGIONS: Record<string, string> = {
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  us: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
};

export default createOpenAICompatibleLLM(
  {
    id: 'qwen',
    name: 'Qwen (Alibaba Cloud)',
    badge: 'Qwen 4',
    icon: 'qwen',
    group: 'open-weight',
    pricing: 'Free quota for new accounts, then pay-per-token',
    description: "Alibaba's Qwen models through Model Studio, strong in multilingual meetings (1M context).",
    credentials: [
      {
        configKey: 'qwenApiKey',
        label: 'Model Studio API key',
        type: 'password',
        placeholder: 'sk-...',
        hint: 'A key only works in the region it was created in.',
        link: { href: 'https://modelstudio.console.alibabacloud.com/', label: 'Model Studio console' },
        required: true,
      },
      regionOption('qwenRegion', [
        ['intl', 'International (Singapore)'],
        ['us', 'US (Virginia)'],
        ['cn', 'Mainland China (Beijing)'],
      ], 'Where your Model Studio key was created.'),
    ],
    options: [
      {
        configKey: 'qwenThinking',
        label: 'Thinking',
        type: 'select',
        defaultValue: 'auto',
        hint: 'Hybrid Qwen models can think before writing. Thinking is turned off in structured (JSON) mode, which Qwen requires.',
        choices: [
          { value: 'auto', label: 'Auto (model default)' },
          { value: 'on', label: 'On (more thorough)' },
          { value: 'off', label: 'Off (faster)' },
        ],
      },
    ],
    guide: [
      { text: 'Open Alibaba Cloud Model Studio', url: 'https://modelstudio.console.alibabacloud.com/' },
      { text: 'Activate Model Studio, then open API Key and create a key' },
      { text: 'Paste the key and pick the region you created it in' },
    ],
    models: [
      { id: 'qwen3.7-plus', name: 'Qwen 3.7 Plus', badge: 'Default', description: 'Balanced hybrid-reasoning model with a 1M-token context.' },
      { id: 'qwen4-max', name: 'Qwen 4 Max', badge: 'Flagship', description: "Alibaba's newest and most capable Qwen model (1M context)." },
      { id: 'qwen3.8-max', name: 'Qwen 3.8 Max', badge: 'Pro', description: 'Previous Max model with hybrid thinking (1M context).' },
      { id: 'qwen-flash', name: 'Qwen Flash', badge: 'Fast', description: 'Fastest, lowest-cost Qwen model (1M context, 32K output).' },
    ],
    olderModels: [
      { id: 'qwen3-max', name: 'Qwen3 Max', badge: '3.0', description: 'Qwen3 flagship (262K context).' },
      { id: 'qwen-plus', name: 'Qwen Plus', badge: 'Legacy', description: 'Earlier general-purpose Plus model.' },
    ],
    defaultModel: 'qwen3.7-plus',
    allowCustomModel: true,
  },
  {
    label: 'Qwen',
    apiKeyKey: 'qwenApiKey',
    baseUrl: regionBaseUrl(REGIONS, 'qwenRegion'),
    extraBody: (_model, config, purpose, json) => {
      // Qwen rejects JSON mode while thinking, so structured notes always run without it.
      if (purpose === 'test' || json) return { enable_thinking: false };
      const thinking = selectedValue(config, 'qwenThinking', ['on', 'off']);
      return thinking ? { enable_thinking: thinking === 'on' } : {};
    },
    listModels: true,
  }
);
