import React from 'react';
import openai from '@assets/icons/services/lobe/openai.svg';
import xai from '@assets/icons/services/lobe/xai.svg';
import mistral from '@assets/icons/services/lobe/mistral.svg';
import deepseek from '@assets/icons/services/lobe/deepseek.svg';
import qwen from '@assets/icons/services/lobe/qwen.svg';
import kimi from '@assets/icons/services/lobe/kimi.svg';
import zai from '@assets/icons/services/lobe/zai.svg';
import minimax from '@assets/icons/services/lobe/minimax.svg';
import openrouter from '@assets/icons/services/lobe/openrouter.svg';
import together from '@assets/icons/services/lobe/together.svg';
import fireworks from '@assets/icons/services/lobe/fireworks.svg';
import ollama from '@assets/icons/services/lobe/ollama.svg';
import lmstudio from '@assets/icons/services/lobe/lmstudio.svg';
import elevenlabs from '@assets/icons/services/lobe/elevenlabs.svg';
import azure from '@assets/icons/services/lobe/azure.svg';

type LogoProps = { size?: number | string; className?: string };

/** A monochrome provider logo (same rendering as GroqIcon and the other single-logo components). */
function logo(src: string, displayName: string) {
  function Logo({ size = 16, className = '' }: LogoProps) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className={`inline-block shrink-0 object-contain logo-mono ${className}`.trim()}
        draggable={false}
        aria-hidden="true"
      />
    );
  }
  Logo.displayName = displayName;
  return Logo;
}

// Logos from Lobe Icons (MIT), see assets/icons/services/lobe/NOTICE.md.
export const PROVIDER_LOGOS = {
  openai: logo(openai, 'OpenAIIcon'),
  xai: logo(xai, 'XaiIcon'),
  mistral: logo(mistral, 'MistralIcon'),
  deepseek: logo(deepseek, 'DeepSeekIcon'),
  qwen: logo(qwen, 'QwenIcon'),
  kimi: logo(kimi, 'KimiIcon'),
  zai: logo(zai, 'ZaiIcon'),
  minimax: logo(minimax, 'MiniMaxIcon'),
  openrouter: logo(openrouter, 'OpenRouterIcon'),
  together: logo(together, 'TogetherIcon'),
  fireworks: logo(fireworks, 'FireworksIcon'),
  ollama: logo(ollama, 'OllamaIcon'),
  lmstudio: logo(lmstudio, 'LMStudioIcon'),
  elevenlabs: logo(elevenlabs, 'ElevenLabsIcon'),
  azure: logo(azure, 'AzureIcon'),
};
