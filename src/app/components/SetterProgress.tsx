import { Check } from 'lucide-react';
import type { SetterHandoff } from '../utils/setterHandoffs';

export const handoffSteps = ['Proposal saved', 'Staff review', 'Closer acceptance'] as const;

export const handoffStep: Record<SetterHandoff['status'], number> = {
  proposed: 1,
  reviewed: 2,
  accepted: 3,
};

export const handoffStatus: Record<SetterHandoff['status'], string> = {
  proposed: 'Awaiting staff review',
  reviewed: 'Ready for closer acceptance',
  accepted: 'Closer owns the next step',
};

export const setterTimeZones = [
  ['America/Los_Angeles', 'Pacific'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Chicago', 'Central'],
  ['America/New_York', 'Eastern'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
] as const;

// Format the saved wall-clock time without converting it to the viewer's time zone.
export function formatSetterTime(time: string, zone: string) {
  const wallClock = new Date(`${time}Z`);
  const label = setterTimeZones.find(([value]) => value === zone)?.[1] ?? zone;
  const date = Number.isNaN(wallClock.getTime())
    ? time
    : wallClock.toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      });
  return `${date} · ${label} time`;
}

export function SetterProgress({
  steps,
  current,
  label,
}: {
  steps: readonly string[];
  current: number;
  label: string;
}) {
  return (
    <ol className="pbk-setter-progress" aria-label={label}>
      {steps.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? 'step' : undefined}
          data-complete={index < current || undefined}
        >
          <span className="pbk-setter-marker" aria-hidden="true">
            {index < current ? <Check size={12} /> : index + 1}
          </span>
          <span>
            {step}
            {index < current && <span className="sr-only">, complete</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
