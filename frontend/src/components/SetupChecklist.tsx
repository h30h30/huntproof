import { ArrowRight, CheckCircle2, Coins, Loader2, ShieldCheck } from 'lucide-react';
import { ZERO_HANDLE } from '../config/contracts';
import type { Hex } from 'viem';

interface SetupChecklistProps {
  cBnbHandle: Hex | null;
  isOperator: boolean;
  hasAnyUserOrder: boolean;
  isMinting: boolean;
  isAuthorizing: boolean;
  onMint: () => void;
  onAuthorize: () => void;
  onGoToOrders: () => void;
}

export function SetupChecklist({
  cBnbHandle,
  isOperator,
  hasAnyUserOrder,
  isMinting,
  isAuthorizing,
  onMint,
  onAuthorize,
  onGoToOrders,
}: SetupChecklistProps) {
  const hasCbnb = Boolean(cBnbHandle && cBnbHandle !== ZERO_HANDLE);
  if (hasCbnb && isOperator && hasAnyUserOrder) return null;

  return (
    <div className="hp-card rounded-2xl border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--warn-ink)]">
            Single-wallet quick setup
          </p>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Complete these steps once to place and test a live shielded order on BSC Testnet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Step 1: Mint */}
          <button
            type="button"
            disabled={isMinting || hasCbnb}
            onClick={onMint}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              hasCbnb
                ? 'border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-ink)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[#0A0A0A] dark:hover:border-[#FFD208]'
            }`}
          >
            {hasCbnb ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : isMinting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Coins className="h-3.5 w-3.5" />
            )}
            <span>{hasCbnb ? '1. cBNB minted' : '1. Mint 10 test cBNB'}</span>
          </button>

          {/* Step 2: Operator */}
          <button
            type="button"
            disabled={isAuthorizing || isOperator}
            onClick={onAuthorize}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              isOperator
                ? 'border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-ink)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[#0A0A0A] dark:hover:border-[#FFD208]'
            }`}
          >
            {isOperator ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : isAuthorizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>{isOperator ? '2. Operator authorized' : '2. Authorize contract'}</span>
          </button>

          {/* Step 3: Create Order */}
          <button
            type="button"
            onClick={onGoToOrders}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              hasAnyUserOrder
                ? 'border border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-ink)]'
                : 'bg-[#FFD208] text-[#0A0A0A] hover:bg-[#F5C518]'
            }`}
          >
            {hasAnyUserOrder ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>3. Shielded order active</span>
              </>
            ) : (
              <>
                <span>3. Create shielded order</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
