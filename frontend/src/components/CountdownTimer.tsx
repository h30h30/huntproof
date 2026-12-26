import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatCountdown } from '../lib/format';

interface CountdownTimerProps {
  expiresAtSec: number;
  totalTtlSec: number;
  nowChainSeconds: () => number;
}

export function CountdownTimer({
  expiresAtSec,
  totalTtlSec,
  nowChainSeconds,
}: CountdownTimerProps) {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, expiresAtSec - nowChainSeconds()),
  );

  useEffect(() => {
    const tick = () => {
      setRemaining(Math.max(0, expiresAtSec - nowChainSeconds()));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAtSec, nowChainSeconds]);

  const expired = remaining <= 0;
  const pct = Math.min(100, Math.max(0, (remaining / Math.max(1, totalTtlSec)) * 100));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
          <Clock className="h-3.5 w-3.5" />
          {expired ? 'Pending check expired (TTL elapsed)' : 'Anti-DoS CHECK_TTL remaining'}
        </span>
        <span
          className={`hp-mono font-semibold ${
            expired
              ? 'text-[var(--danger-ink)]'
              : remaining < 45
                ? 'text-[var(--warn-ink)]'
                : 'text-[var(--text-primary)]'
          }`}
        >
          {expired ? '0:00' : formatCountdown(remaining)}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
        <div
          className={`h-full rounded-full transition-all duration-700 ${
            expired ? 'bg-[var(--danger-ink)]' : 'bg-[#FFD208]'
          }`}
          style={{ width: `${expired ? 100 : pct}%` }}
        />
      </div>
    </div>
  );
}
