import { useEffect } from 'react';
import { RefreshCw, Wallet, X } from 'lucide-react';
import type { WalletProviderOption } from '../types/huntproof';

interface WalletModalProps {
  open: boolean;
  wallets: WalletProviderOption[];
  isConnecting: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onSelect: (wallet: WalletProviderOption) => void;
}

export function WalletModal({
  open,
  wallets,
  isConnecting,
  error,
  onClose,
  onRefresh,
  onSelect,
}: WalletModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="hp-card hp-enter w-full max-w-md rounded-2xl p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-modal-title"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="wallet-modal-title" className="hp-display text-lg font-semibold">
              Connect wallet
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              EIP-6963 browser wallets on BNB Smart Chain Testnet (Chain ID 97).
              Everything works with a single connected wallet.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallet dialog"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-2.5">
          {wallets.length === 0 ? (
            <div className="hp-inset rounded-xl p-5 text-center">
              <Wallet className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
              <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
                No injected wallet detected
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Install MetaMask, Rabby, OKX Wallet, or Trust Wallet and click refresh.
              </p>
              <button
                type="button"
                onClick={onRefresh}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--text-primary)]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Rescan wallets
              </button>
            </div>
          ) : (
            wallets.map((wallet) => (
              <button
                key={wallet.id}
                type="button"
                disabled={isConnecting}
                onClick={() => onSelect(wallet)}
                className="flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-3 text-left transition hover:border-[#FFD208] hover:bg-[var(--accent-soft)] disabled:opacity-60"
              >
                <div className="flex items-center gap-3">
                  {wallet.icon ? (
                    <img
                      src={wallet.icon}
                      alt=""
                      className="h-8 w-8 rounded-lg border border-[var(--border-subtle)] bg-white object-contain p-0.5"
                    />
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFD208] text-[#0A0A0A]">
                      <Wallet className="h-4 w-4" />
                    </div>
                  )}
                  <div>
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {wallet.name}
                    </div>
                    <div className="hp-mono text-[10px] text-[var(--text-muted)]">
                      {wallet.rdns}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  {isConnecting ? 'Connecting...' : 'Connect'}
                </span>
              </button>
            ))
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-ink)]">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
          <span>Read-only mode remains active before connecting.</span>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3 w-3" />
            Rescan
          </button>
        </div>
      </div>
    </div>
  );
}
