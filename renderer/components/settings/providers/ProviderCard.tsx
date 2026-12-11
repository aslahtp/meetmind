import { useId } from 'react';
import { Check } from 'lucide-react';
import { StatusDot, AvatarTile } from '../../ui/index';
import type { ProviderDescriptor } from '@shared';
import { isPickActive, isProviderConfigured, needsApiKey, type SuggestedPick } from '../../../lib/providers';
import { providerIcon } from './providerIcons';

interface ProviderCardBodyProps {
  provider: ProviderDescriptor;
  /** Card title; the provider's name by default. */
  name?: string;
  badge?: string;
  description?: string;
  pricing?: string;
  /** The settings form (or config) the provider's credentials are read from. */
  values: object;
}

/** Icon, name, badge, description and key status of a provider card in Settings. */
export function ProviderCardBody({ provider, name, badge, description, pricing, values }: ProviderCardBodyProps) {
  const Icon = providerIcon(provider.icon);
  const ready = isProviderConfigured(provider, values);
  const keyed = needsApiKey(provider);
  const shownBadge = badge ?? provider.badge;
  const shownPricing = pricing ?? provider.pricing;
  return (
    <span className="flex items-start gap-16">
      <AvatarTile size={40}>
        <Icon size={20} />
      </AvatarTile>
      <span className="flex-1 min-w-0 block">
        <span className="flex flex-wrap items-center gap-8">
          <span className="text-body-sm font-medium text-ink">{name ?? provider.name}</span>
          {shownBadge && <span className="pill-quiet">{shownBadge}</span>}
        </span>
        <span className="block text-caption text-graphite mt-8">{description ?? provider.description}</span>
        <span className="flex flex-wrap items-center gap-8 mt-8">
          <span className="pill">
            <StatusDot tone={ready ? 'ok' : 'neutral'} />
            {keyed ? (ready ? 'Key set' : 'No key') : (ready ? 'Local' : 'Not set')}
          </span>
          {shownPricing && <span className="text-caption text-graphite">{shownPricing}</span>}
        </span>
      </span>
    </span>
  );
}

interface SuggestedPicksProps {
  picks: SuggestedPick[];
  /** The chosen provider id and the model chosen for each provider (unsaved form values). */
  providerId: string;
  models: Record<string, string>;
  values: object;
  onPick: (pick: SuggestedPick) => void;
}

/**
 * One-click provider + model picks shown above the provider grid. Each is a toggle button (not part
 * of the grid's radio group): the provider stays selected in the grid below as well.
 */
export function SuggestedPicks({ picks, providerId, models, values, onPick }: SuggestedPicksProps) {
  const headingId = useId();
  if (picks.length === 0) return null;
  return (
    <div role="group" aria-labelledby={headingId}>
      <p id={headingId} className="eyebrow mb-16">Suggested</p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-16">
        {picks.map((pick) => {
          const active = isPickActive(pick, providerId, models);
          return (
            <button
              key={pick.id}
              type="button"
              aria-pressed={active}
              data-suggested={pick.id}
              onClick={() => onPick(pick)}
              className={`w-full text-left flex items-start gap-16 rounded-card bg-paper transition-colors duration-150 ${
                active ? 'border-2 border-ink p-[23px]' : 'border border-ink p-24 hover:bg-ink/[0.04]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-4 inline-flex items-center justify-center w-24 h-24 flex-shrink-0 rounded-full border border-ink ${
                  active ? 'bg-ink text-paper' : 'bg-paper'
                }`}
              >
                {active && <Check size={14} strokeWidth={2.5} />}
              </span>
              <span className="flex-1 min-w-0">
                <ProviderCardBody
                  provider={pick.provider}
                  name={pick.name}
                  badge={pick.badge}
                  description={pick.description}
                  pricing={pick.pricing}
                  values={values}
                />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
