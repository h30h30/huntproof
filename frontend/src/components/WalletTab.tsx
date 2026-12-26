import { useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  Eye,
  Loader2,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { formatEther, type Address } from 'viem';
import { CONTRACTS, explorerAddressUrl, ZERO_HANDLE } from '../config/contracts';
import { formatShortHex, formatTimeAgo, formatToken } from '../lib/format';
import type { ActiveOperation, TokenBalancesState } from '../types/huntproof';
import { CopyButton } from './CopyButton';
import { FheProgressCard } from './FheProgressCard';
import { StatusBadge } from './StatusBadge';

interface WalletTabProps {
  address: Address | null;
  chainId: number | null;
  nativeBalanceWei: bigint | null;
  balances: TokenBalancesState;
  isOperator: boolean;
  isWrongChain: boolean;
  isMinting: boolean;
  isAuthorizing: boolean;
  isBusy: boolean;
  activeOperation: ActiveOperation | null;
  onDismissOperation: () => void;
  onOpenWalletModal: () => void;
  onSwitchChain: () => void;
  onMint: (amount: number) => Promise<unknown>;
  onAuthorize: (days: number) => Promise<unknown>;
  onDecryptBalances: () => Promise<unknown>;
}

export function WalletTab({
  address,
  chainId,
  nativeBalanceWei,
  balances,
  isOperator,
  isWrongChain,
  isMinting,
  isAuthorizing,
  isBusy,
  activeOperation,
  onDismissOperation,
  onOpenWalletModal,
  onSwitchChain,
  onMint,
  onAuthorize,
  onDecryptBalances,
}: WalletTabProps) {
  const [mintAmount, setMintAmount] = useState(10);

  if (!address) {
    return (
      <div className="hp-card mx-auto max-w-xl rounded-2xl p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFD208] text-[#0A0A0A]">
          <Wallet className="h-6 w-6" />
        </div>
        <h1 className="hp-display mt-4 text-xl font-semibold text-[var(--text-primary)]">
          Connect your wallet to manage confidential balances
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
          View encrypted ERC-7984 handles for cBNB and official cUSDCMock, decrypt them locally
          with an EIP-712 permit, mint test cBNB, and authorize ShieldedTriggerOrders.
        </p>
        <button
          type="button"
          onClick={onOpenWalletModal}
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--btn-dark-bg)] px-5 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)]"
        >
          <Wallet className="h-4 w-4" />
          <span>Connect wallet</span>
        </button>
      </div>
    );
  }

  const tBnbDisplay =
    nativeBalanceWei !== null ? Number(formatEther(nativeBalanceWei)).toFixed(4) : '--';

  return (
    <div className="space-y-6">
      {activeOperation && (
        <FheProgressCard operation={activeOperation} onDismiss={onDismissOperation} />
      )}

      {/* Account Header */}
      <section className="hp-card rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="hp-display text-lg font-semibold text-[var(--text-primary)]">
                Connected Account
              </h1>
              <StatusBadge tone={isWrongChain ? 'red' : 'green'}>
                {isWrongChain ? `Wrong network (${chainId ?? '?'})` : 'BSC Testnet (97)'}
              </StatusBadge>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <span className="hp-mono break-all">{address}</span>
              <CopyButton value={address} label="Copy wallet address" />
              <a
                href={explorerAddressUrl(address)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hp-inset rounded-xl px-4 py-2 text-right">
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Gas Balance
              </div>
              <div className="hp-mono text-sm font-bold text-[var(--text-primary)]">
                {tBnbDisplay} tBNB
              </div>
            </div>
            {isWrongChain && (
              <button
                type="button"
                onClick={onSwitchChain}
                className="h-10 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A]"
              >
                Switch network
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Encrypted Balances */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="hp-display text-base font-semibold text-[var(--text-primary)]">
              Confidential ERC-7984 Balances
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Raw bytes32 handles are public on-chain. Only your wallet can sign the EIP-712 permit
              to decrypt them locally.
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy || isWrongChain}
            onClick={() => void onDecryptBalances()}
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518] disabled:opacity-50"
          >
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
            <span>Decrypt my balances</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* cBNB */}
          <div className="hp-card rounded-2xl p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Test cBNB (Base Collateral)
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  TestConfidentialToken · 6 decimals
                </div>
              </div>
              <StatusBadge tone="neutral">ERC-7984</StatusBadge>
            </div>

            <div className="mt-4">
              {balances.cBnbClear !== null ? (
                <div className="space-y-1">
                  <div className="hp-mono text-2xl font-bold text-[var(--text-primary)]">
                    {formatToken(balances.cBnbClear, 2)} cBNB
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--success-ink)]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Decrypted locally{' '}
                      {balances.cBnbDecryptedAt ? formatTimeAgo(balances.cBnbDecryptedAt) : ''}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-lg font-semibold text-[var(--text-muted)]">
                  <Lock className="h-4 w-4" />
                  <span className="hp-mono">Encrypted</span>
                </div>
              )}
            </div>

            <div className="hp-inset mt-4 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <span>On-chain ciphertext handle</span>
                {balances.cBnbHandle && (
                  <CopyButton value={balances.cBnbHandle} label="Copy cBNB handle" />
                )}
              </div>
              <div className="hp-mono mt-1 truncate text-[11px] text-[var(--text-secondary)]">
                {balances.cBnbHandle === ZERO_HANDLE
                  ? '0x000...0000 (uninitialized = 0)'
                  : balances.cBnbHandle ?? 'Loading...'}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px]">
              <a
                href={explorerAddressUrl(CONTRACTS.cBNB)}
                target="_blank"
                rel="noreferrer"
                className="hp-mono inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {formatShortHex(CONTRACTS.cBNB, 6, 4)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {/* cUSDCMock */}
          <div className="hp-card rounded-2xl p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Official cUSDCMock (Settlement Payout)
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Zama ERC-7984 mock · 6 decimals
                </div>
              </div>
              <StatusBadge tone="yellow">Official Mock</StatusBadge>
            </div>

            <div className="mt-4">
              {balances.cUsdcClear !== null ? (
                <div className="space-y-1">
                  <div className="hp-mono text-2xl font-bold text-[var(--text-primary)]">
                    {formatToken(balances.cUsdcClear, 2)} cUSDC
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--success-ink)]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Decrypted locally{' '}
                      {balances.cUsdcDecryptedAt ? formatTimeAgo(balances.cUsdcDecryptedAt) : ''}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-lg font-semibold text-[var(--text-muted)]">
                  <Lock className="h-4 w-4" />
                  <span className="hp-mono">Encrypted</span>
                </div>
              )}
            </div>

            <div className="hp-inset mt-4 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <span>On-chain ciphertext handle</span>
                {balances.cUsdcHandle && (
                  <CopyButton value={balances.cUsdcHandle} label="Copy cUSDC handle" />
                )}
              </div>
              <div className="hp-mono mt-1 truncate text-[11px] text-[var(--text-secondary)]">
                {balances.cUsdcHandle === ZERO_HANDLE
                  ? '0x000...0000 (uninitialized = 0)'
                  : balances.cUsdcHandle ?? 'Loading...'}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px]">
              <a
                href={explorerAddressUrl(CONTRACTS.cUSDC)}
                target="_blank"
                rel="noreferrer"
                className="hp-mono inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {formatShortHex(CONTRACTS.cUSDC, 6, 4)}
                <ExternalLink className="h-3 w-3" />
              </a>
              <span className="text-[var(--text-muted)]">
                Vault handle:{' '}
                <span className="hp-mono">
                  {balances.vaultCUsdcHandle
                    ? formatShortHex(balances.vaultCUsdcHandle, 5, 3)
                    : '--'}
                </span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Faucet Mint & Operator Authorization */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Faucet */}
        <div className="hp-card rounded-2xl p-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-primary)]">
              <Coins className="h-4 w-4" />
            </div>
            <div>
              <h3 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
                Test cBNB Faucet
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Calls TestConfidentialToken.faucetMint(you, amount)
              </p>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2">
            {[5, 10, 25].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setMintAmount(amt)}
                className={`hp-mono rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  mintAmount === amt
                    ? 'border-[#0A0A0A] bg-[#FFD208] text-[#0A0A0A]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {amt} cBNB
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isMinting || isWrongChain}
            onClick={() => void onMint(mintAmount)}
            className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-dark-bg)] px-4 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)] disabled:opacity-50"
          >
            {isMinting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Coins className="h-3.5 w-3.5" />
            )}
            <span>Mint {mintAmount} test cBNB</span>
          </button>
        </div>

        {/* Operator Approval */}
        <div className="hp-card rounded-2xl p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--text-primary)]">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h3 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
                  Operator Authorization
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  ERC-7984 setOperator for ShieldedTriggerOrders
                </p>
              </div>
            </div>
            <StatusBadge tone={isOperator ? 'green' : 'yellow'}>
              {isOperator ? 'AUTHORIZED' : 'REQUIRED'}
            </StatusBadge>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
            Required so createOrder can pull your encrypted cBNB collateral using
            confidentialTransferFrom. You can re-authorize for 30 days anytime.
          </p>

          <button
            type="button"
            disabled={isAuthorizing || isWrongChain}
            onClick={() => void onAuthorize(30)}
            className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[#0A0A0A] dark:hover:border-[#FFD208] disabled:opacity-50"
          >
            {isAuthorizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>
              {isOperator ? 'Extend operator approval (30 days)' : 'Authorize contract (30 days)'}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
