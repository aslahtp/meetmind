import type { Config } from '../../shared';
import { createOpenAICompatibleLLM, normalizeBaseUrl } from '../shared/openai-compat-llm';

const DEFAULT_BASE = 'http://localhost:1234/v1';

export default createOpenAICompatibleLLM(
  {
    id: 'lmstudio',
    name: 'LM Studio',
    badge: 'Local',
    icon: 'lmstudio',
    group: 'local',
    pricing: 'Free; runs on your computer',
    description: "Runs models you download in LM Studio on your own machine through its local server. Transcripts never leave your computer.",
    credentials: [
      {
        configKey: 'lmstudioBaseUrl',
        label: 'LM Studio server URL',
        type: 'text',
        placeholder: DEFAULT_BASE,
        defaultValue: DEFAULT_BASE,
        hint: 'Start the server in LM Studio (Developer tab). The default works when it runs on this computer.',
        link: { href: 'https://lmstudio.ai/download', label: 'Download LM Studio' },
        required: true,
      },
    ],
    guide: [
      { text: 'Install LM Studio and download a model', url: 'https://lmstudio.ai/download' },
      { text: 'Open the Developer tab and start the server; set the context length to at least 32K' },
      { text: 'Click "Load available models" below and pick the model' },
    ],
    models: [],
    defaultModel: '',
    customModelOnly: true,
    allowCustomModel: true,
  },
  {
    label: 'LM Studio',
    apiKeyRequired: false,
    baseUrl: (config: Partial<Config>) => normalizeBaseUrl(config.lmstudioBaseUrl || DEFAULT_BASE, 'LM Studio'),
    jsonMode: false,
    testMode: 'models',
    listModels: true,
  }
);
