import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'yellow' | 'green' | 'red' | 'dark';

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  yellow: 'bg-[var(--accent-soft)] text-[var(--warn-ink)] border-[var(--accent-soft-border)]',
  green: 'bg-[var(--success-bg)] text-[var(--success-ink)] border-[var(--success-border)]',
  red: 'bg-[var(--danger-bg)] text-[var(--danger-ink)] border-[var(--danger-border)]',
  dark: 'bg-[var(--btn-dark-bg)] text-[var(--btn-dark-ink)] border-transparent',
};

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide whitespace-nowrap ${TONE_CLASS[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
