import { CheckCircle2, ExternalLink, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { explorerTxUrl } from '../config/contracts';
import type { ToastMessage } from '../types/huntproof';

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
    >
      {toasts.map((toast) => {
        const icon =
          toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[var(--success-ink)]" />
          ) : toast.tone === 'error' ? (
            <XCircle className="h-4 w-4 text-[var(--danger-ink)]" />
          ) : toast.tone === 'warning' ? (
            <AlertTriangle className="h-4 w-4 text-[var(--warn-ink)]" />
          ) : (
            <Info className="h-4 w-4 text-[var(--text-secondary)]" />
          );

        const borderClass =
          toast.tone === 'success'
            ? 'border-[var(--success-border)]'
            : toast.tone === 'error'
              ? 'border-[var(--danger-border)]'
              : toast.tone === 'warning'
                ? 'border-[var(--accent-soft-border)]'
                : 'border-[var(--border-subtle)]';

        return (
          <div
            key={toast.id}
            className={`hp-card hp-enter flex items-start gap-2.5 rounded-xl border p-3.5 text-xs ${borderClass}`}
          >
            <span className="mt-0.5 shrink-0">{icon}</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[var(--text-primary)]">{toast.title}</div>
              {toast.detail && (
                <div className="mt-0.5 leading-relaxed text-[var(--text-muted)]">
                  {toast.detail}
                </div>
              )}
              {toast.txHash && (
                <a
                  href={explorerTxUrl(toast.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="hp-mono mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)] underline decoration-[#FFD208] decoration-2 underline-offset-2"
                >
                  View on BscScan
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
