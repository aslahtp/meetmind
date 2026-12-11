import { createOpenAICompatibleLLM } from '../shared/openai-compat-llm';

/** "$0.30 / $1.20 per 1M" from OpenRouter's per-token price strings. */
function priceLabel(pricing: unknown): string | undefined {
  const p = pricing as { prompt?: string; completion?: string } | undefined;
  const per1M = (v?: string) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? `$${+(n * 1e6).toFixed(2)}` : null;
  };
  const input = per1M(p?.prompt);
  const output = per1M(p?.completion);
  return input && output ? `${input} / ${output} per 1M` : undefined;
}

export default createOpenAICompatibleLLM(
  {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: '300+ models',
    icon: 'openrouter',
    group: 'aggregator',
    pricing: 'Pay-per-token at each model\'s price; some free models',
    description: 'One key for hundreds of models from every major lab (OpenAI, Anthropic, Google, DeepSeek, Qwen, Kimi, GLM and more), with automatic provider failover.',
    credentials: [
      {
        configKey: 'openrouterApiKey',
        label: 'OpenRouter API key',
        type: 'password',
        placeholder: 'sk-or-v1-...',
        link: { href: 'https://openrouter.ai/settings/keys', label: 'OpenRouter keys' },
        required: true,
      },
    ],
    guide: [
      { text: 'Go to OpenRouter', url: 'https://openrouter.ai/settings/keys' },
      { text: 'Sign in and create a key (free models need no credit)' },
      { text: 'Paste the key, then pick a model or load the full list under Custom' },
    ],
    models: [
      {
        id: 'openrouter/free',
        name: 'Free Models Router',
        badge: 'Free',
        description: 'Picks one of OpenRouter\'s free models for each request. No cost, but rate-limited and the model (and quality) varies.',
        suggested: {
          order: 1,
          name: 'OpenRouter Free',
          badge: 'Free',
          description: 'A free model picked for you from OpenRouter\'s free models each time. No card needed; rate-limited, the model varies, and some free providers log prompts.',
          pricing: 'Free, rate-limited',
        },
      },
      { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', badge: 'Default', description: 'The most-used model on OpenRouter: fast and very cheap (1M context).' },
      { id: 'z-ai/glm-5.3-flash', name: 'GLM-5.3 Flash', badge: 'Low cost', description: "Z.ai's cheap, fast model (1M context)." },
      { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', badge: 'Anthropic', description: "Anthropic's balanced model through OpenRouter." },
      { id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol', badge: 'OpenAI', description: "OpenAI's balanced GPT-6.2 model through OpenRouter." },
      { id: 'google/gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', badge: 'Google', description: "Google's Gemini 4 model through OpenRouter." },
      { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', badge: 'Moonshot', description: 'Moonshot\'s flagship reasoning model through OpenRouter.' },
    ],
    defaultModel: 'deepseek/deepseek-v4.1-flash',
    allowCustomModel: true,
  },
  {
    label: 'OpenRouter',
    apiKeyKey: 'openrouterApiKey',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    // Optional app attribution (lets OpenRouter show MeetMind as the calling app).
    extraHeaders: {
      'HTTP-Referer': 'https://aslahtp.github.io/meetmind/',
      'X-OpenRouter-Title': 'MeetMind',
      'X-Title': 'MeetMind',
    },
    listModels: true,
    describeListedModel: (m) => {
      const price = priceLabel(m.pricing);
      const name = typeof m.name === 'string' ? m.name : undefined;
      return { ...(name ? { name: price ? `${name} (${price})` : name } : {}) };
    },
  }
);
