import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, X, XCircle } from 'lucide-react';
import { explorerTxUrl } from '../config/contracts';
import { formatDuration, formatShortHex } from '../lib/format';
import type { ActiveOperation } from '../types/huntproof';

export function FheProgressCard({
  operation,
  onDismiss,
}: {
  operation: ActiveOperation;
  onDismiss: () => void;
}) {
  const [elapsedMs, setElapsedMs] = useState(() =>
    (operation.finishedAt ?? Date.now()) - operation.startedAt,
  );

  useEffect(() => {
    if (operation.finishedAt) {
      setElapsedMs(operation.finishedAt - operation.startedAt);
      return;
    }
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - operation.startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [operation.startedAt, operation.finishedAt]);

  const isRunning = !operation.finishedAt && !operation.error;
  const isSuccess = Boolean(operation.finishedAt && !operation.error);

  return (
    <div
      className={`hp-card hp-enter rounded-2xl p-4 sm:p-5 ${
        operation.error
          ? 'border-[var(--danger-border)]'
          : isSuccess
            ? 'border-[var(--success-border)]'
            : 'border-[var(--accent-soft-border)]'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              operation.error
                ? 'bg-[var(--danger-bg)] text-[var(--danger-ink)]'
                : isSuccess
                  ? 'bg-[var(--success-bg)] text-[var(--success-ink)]'
                  : 'bg-[#FFD208] text-[#0A0A0A]'
            }`}
          >
            {isRunning && <Loader2 className="h-4 w-4 animate-spin" />}
            {isSuccess && <CheckCircle2 className="h-4 w-4" />}
            {operation.error && <XCircle className="h-4 w-4" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
                {operation.title}
              </h3>
              <span className="hp-mono rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                {(elapsedMs / 1000).toFixed(1)}s
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">{operation.subtitle}</p>
          </div>
        </div>
        {!isRunning && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss progress panel"
            className="rounded-lg p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <ol className="mt-4 space-y-2.5">
        {operation.steps.map((step, index) => (
          <li
            key={step.id}
            className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs transition ${
              step.state === 'active'
                ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]'
                : step.state === 'done'
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-inset)]'
                  : step.state === 'error'
                    ? 'border-[var(--danger-border)] bg-[var(--danger-bg)]'
                    : 'border-transparent bg-transparent opacity-60'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0">
                {step.state === 'active' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--warn-ink)]" />
                )}
                {step.state === 'done' && (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success-ink)]" />
                )}
                {step.state === 'error' && (
                  <XCircle className="h-3.5 w-3.5 text-[var(--danger-ink)]" />
                )}
                {step.state === 'idle' && (
                  <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--border-strong)] text-[9px] text-[var(--text-muted)]">
                    {index + 1}
                  </span>
                )}
              </span>
              <div>
                <div className="font-medium text-[var(--text-primary)]">{step.label}</div>
                <div className="mt-0.5 text-[var(--text-muted)]">{step.detail}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {step.durationMs !== undefined && (
                <span className="hp-mono text-[11px] text-[var(--text-muted)]">
                  {formatDuration(step.durationMs)}
                </span>
              )}
              {step.txHash && (
                <a
                  href={explorerTxUrl(step.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="hp-mono inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] transition hover:border-[var(--text-primary)] hover:text-[var(--text-primary)]"
                >
                  {formatShortHex(step.txHash, 5, 3)}
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
