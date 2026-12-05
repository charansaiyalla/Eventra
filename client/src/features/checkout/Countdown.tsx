import { Timer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * Time left on a hold, from the SERVER's clock: `serverTime` (when the
 * response was produced) corrects for a skewed device clock. Informational
 * only; the server decides when a hold expires.
 */
function useRemaining(expiresAt: string, serverTime: string): number {
  // Server clock minus local clock, captured when this response arrived. The
  // parent re-keys the countdown on every new response.
  const [offset] = useState(() => new Date(serverTime).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, new Date(expiresAt).getTime() - (now + offset));
}

export function Countdown({
  expiresAt,
  serverTime,
  onExpire,
}: {
  expiresAt: string;
  serverTime: string;
  onExpire?: () => void;
}) {
  const remaining = useRemaining(expiresAt, serverTime);
  const fired = useRef(false);
  useEffect(() => {
    if (remaining === 0 && !fired.current) {
      fired.current = true;
      onExpire?.();
    }
  }, [remaining, onExpire]);

  const minutes = Math.floor(remaining / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1000);
  const urgent = remaining < 60_000;
  return (
    <p
      className={cn(
        'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm tabular-nums',
        urgent ? 'border-danger/50 text-danger' : 'border-border text-foreground',
      )}
      role="timer"
      aria-live={urgent ? 'assertive' : 'off'}
      aria-label={`Tickets held for ${minutes} minutes ${seconds} seconds`}
    >
      <Timer className="size-4" aria-hidden />
      {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
    </p>
  );
}
