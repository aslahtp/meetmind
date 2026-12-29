import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { SaveProblem } from '@shared';
import { describeSaveProblem } from '../lib/saveProblem';

/** Band under the top bar, on every page, while changes to the meetings can't be written to the disk. */
export default function SaveProblemBar({ problem }: { problem: SaveProblem }) {
  const [trying, setTrying] = useState(false);

  // The bar goes away when main reports that everything is saved.
  async function retry() {
    setTrying(true);
    try {
      await window.meetmind.sessions.retrySaving();
    } finally {
      setTrying(false);
    }
  }

  return (
    <div className="flex-shrink-0 border-b border-ink bg-paper px-24 py-16 fade-in" role="alert">
      <div className="max-w-[1200px] mx-auto flex items-center justify-between gap-24">
        <div className="flex items-start gap-16 min-w-0">
          <AlertTriangle size={18} strokeWidth={1.75} className="flex-shrink-0 mt-4" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-body-sm font-medium text-ink">Not saved yet</p>
            <p className="text-caption text-graphite">{describeSaveProblem(problem)}</p>
          </div>
        </div>
        <button type="button" onClick={retry} disabled={trying} className="btn-ghost btn-sm flex-shrink-0">
          {trying ? 'Trying…' : 'Try again'}
        </button>
      </div>
    </div>
  );
}
