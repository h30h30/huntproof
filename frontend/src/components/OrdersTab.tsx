import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Coins,
  Crosshair,
  Eye,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { Address, Hex } from 'viem';
import { ZERO_HANDLE } from '../config/contracts';
import {
  formatShortHex,
  formatToken,
  formatUsd,
  orderStatusLabel,
  parseUserInputScaled,
  scaledToNumber,
} from '../lib/format';
import { computeDefaultPublicStopUsd } from '../lib/storage';
import type {
  ActiveOperation,
  DecryptedOrderTerms,
  OnChainOrder,
} from '../types/huntproof';
import { CopyButton } from './CopyButton';
import { CountdownTimer } from './CountdownTimer';
import { FheProgressCard } from './FheProgressCard';
import { StatusBadge } from './StatusBadge';

interface OrdersTabProps {
  address: Address | null;
  oraclePriceUsd: number | null;
  orders: OnChainOrder[];
  settledPrices: Record<string, number>;
  cBnbHandle: Hex | null;
  isOperator: boolean;
  isV3Contract: boolean;
  checkTtlSeconds: number;
  checkCooldownSeconds: number;
  nowChainSeconds: () => number;
  isWrongChain: boolean;
  isMinting: boolean;
  isAuthorizing: boolean;
  isBusy: boolean;
  cancellingOrderId: string | null;
  activeOperation: ActiveOperation | null;
  decryptedOrders: Record<string, DecryptedOrderTerms>;
  onDismissOperation: () => void;
  onOpenWalletModal: () => void;
  onMint: (amount: number) => Promise<unknown>;
  onAuthorize: () => Promise<unknown>;
  onCreateOrder: (params: {
    amountScaled: bigint;
    triggerPriceScaled: bigint;
    limitPriceScaled: bigint;
    isStopLoss: boolean;
    mirrorInPublicSim: boolean;
  }) => Promise<unknown>;
  onRunCheck: (orderId: bigint) => Promise<unknown>;
  onResumeCheck: (order: OnChainOrder) => Promise<unknown>;
  onCancelOrder: (orderId: bigint) => Promise<unknown>;
  onDecryptOwnOrder: (order: OnChainOrder) => Promise<unknown>;
}

export function OrdersTab({
  address,
  oraclePriceUsd,
  orders,
  settledPrices,
  cBnbHandle,
  isOperator,
  isV3Contract,
  checkTtlSeconds,
  checkCooldownSeconds,
  nowChainSeconds,
  isWrongChain,
  isMinting,
  isAuthorizing,
  isBusy,
  cancellingOrderId,
  activeOperation,
  decryptedOrders,
  onDismissOperation,
  onOpenWalletModal,
  onMint,
  onAuthorize,
  onCreateOrder,
  onRunCheck,
  onResumeCheck,
  onCancelOrder,
  onDecryptOwnOrder,
}: OrdersTabProps) {
  const [amountInput, setAmountInput] = useState('2');
  const [triggerInput, setTriggerInput] = useState('440');
  const [limitInput, setLimitInput] = useState('');
  const [isStopLoss, setIsStopLoss] = useState(true);
  const [mirrorInPublicSim, setMirrorInPublicSim] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'open' | 'mine' | 'history'>('all');

  const hasCbnb = Boolean(cBnbHandle && cBnbHandle !== ZERO_HANDLE);

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (filter === 'open') return order.status === 1;
      if (filter === 'history') return order.status === 2 || order.status === 3;
      if (filter === 'mine') {
        return address !== null && order.trader.toLowerCase() === address.toLowerCase();
      }
      return true;
    });
  }, [orders, filter, address]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!address) {
      onOpenWalletModal();
      return;
    }
    if (isWrongChain) {
      setFormError('Switch your wallet to BNB Smart Chain Testnet (Chain ID 97) first.');
      return;
    }

    const amountScaled = parseUserInputScaled(amountInput);
    const triggerPriceScaled = parseUserInputScaled(triggerInput);
    if (!amountScaled) {
      setFormError('Enter a valid cBNB amount greater than 0 (up to 6 decimals).');
      return;
    }
    if (!triggerPriceScaled) {
      setFormError('Enter a valid USD trigger price greater than 0.');
      return;
    }

    const trimmedLimit = limitInput.trim();
    let limitPriceScaled = 0n;
    if (trimmedLimit !== '' && trimmedLimit !== '0') {
      const parsedLimit = parseUserInputScaled(trimmedLimit);
      if (!parsedLimit) {
        setFormError('Enter a valid optional Limit Floor Price (USD) or leave blank for market fill.');
        return;
      }
      limitPriceScaled = parsedLimit;
    }

    if (!isOperator) {
      setFormError('Authorize ShieldedTriggerOrders as an operator on cBNB before creating an order.');
      return;
    }

    try {
      await onCreateOrder({
        amountScaled,
        triggerPriceScaled,
        limitPriceScaled,
        isStopLoss,
        mirrorInPublicSim,
      });
    } catch {
      // Error surfaced inside FheProgressCard and toast
    }
  };

  return (
    <div className="space-y-6">
      {activeOperation && (
        <FheProgressCard operation={activeOperation} onDismiss={onDismissOperation} />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT: Create Shielded Order Form */}
        <section className="lg:col-span-5">
          <div className="hp-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="hp-display text-lg font-semibold text-[var(--text-primary)]">
                  Create Shielded Order
                </h1>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Encrypted locally in your browser with Zama FHEVM before touching BSC Testnet.
                </p>
              </div>
              <StatusBadge tone="yellow">
                <Lock className="h-3 w-3" />
                FHE
              </StatusBadge>
            </div>

            {/* Prerequisites */}
            {address && (!hasCbnb || !isOperator) && (
              <div className="mt-4 space-y-2 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-3 text-xs">
                <div className="font-semibold text-[var(--warn-ink)]">Before submitting</div>
                {!hasCbnb && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">Mint test cBNB collateral</span>
                    <button
                      type="button"
                      disabled={isMinting}
                      onClick={() => void onMint(10)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[#0A0A0A] disabled:opacity-50"
                    >
                      {isMinting ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Coins className="h-3 w-3" />
                      )}
                      Mint 10 cBNB
                    </button>
                  </div>
                )}
                {!isOperator && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">
                      Allow contract to move cBNB
                    </span>
                    <button
                      type="button"
                      disabled={isAuthorizing}
                      onClick={() => void onAuthorize()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[#0A0A0A] disabled:opacity-50"
                    >
                      {isAuthorizing ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3 w-3" />
                      )}
                      Authorize
                    </button>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              {/* Direction Toggle */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Order Direction (encrypted as ebool)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isStopLoss) setMirrorInPublicSim(true);
                      setIsStopLoss(true);
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left transition ${
                      isStopLoss
                        ? 'border-[#0A0A0A] bg-[#FFD208] text-[#0A0A0A]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">Stop-Loss</div>
                    <div className="hp-mono mt-0.5 text-[10px] opacity-80">
                      price &lt;= trigger
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsStopLoss(false);
                      setMirrorInPublicSim(false);
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left transition ${
                      !isStopLoss
                        ? 'border-[#0A0A0A] bg-[#FFD208] text-[#0A0A0A]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">Take-Profit</div>
                    <div className="hp-mono mt-0.5 text-[10px] opacity-80">
                      price &gt;= trigger
                    </div>
                  </button>
                </div>
              </div>

              {/* Amount */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="order-amount"
                    className="text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Order Size (encrypted as euint64)
                  </label>
                  <span className="hp-mono text-[11px] text-[var(--text-muted)]">cBNB (6 dec)</span>
                </div>
                <input
                  id="order-amount"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="2.0"
                  className="hp-input hp-mono w-full rounded-xl px-3.5 py-2.5 text-sm font-medium"
                />
                <div className="mt-1.5 flex gap-1.5">
                  {['1', '2', '5'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountInput(preset)}
                      className="hp-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--text-primary)]"
                    >
                      {preset} cBNB
                    </button>
                  ))}
                </div>
              </div>

              {/* Trigger Price */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="order-trigger"
                    className="text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Trigger Price (encrypted as euint64)
                  </label>
                  <span className="hp-mono text-[11px] text-[var(--text-muted)]">
                    Oracle: {oraclePriceUsd !== null ? formatUsd(oraclePriceUsd) : '--'}
                  </span>
                </div>
                <input
                  id="order-trigger"
                  type="text"
                  inputMode="decimal"
                  value={triggerInput}
                  onChange={(e) => setTriggerInput(e.target.value)}
                  placeholder={String(computeDefaultPublicStopUsd(oraclePriceUsd))}
                  className="hp-input hp-mono w-full rounded-xl px-3.5 py-2.5 text-sm font-medium"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[-10, -5, 10].map((pct) => {
                    const anchor = oraclePriceUsd ?? 600;
                    const price = Math.round(anchor * (1 + pct / 100));
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setTriggerInput(String(price))}
                        className="hp-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--text-primary)]"
                      >
                        {pct > 0 ? `+${pct}%` : `${pct}%`} (${price})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Limit Floor Price (Stop-Limit Scam-Wick Shield) */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="order-limit"
                    className="text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Limit Floor Price (optional euint64)
                  </label>
                  <span className="hp-mono text-[11px] text-[var(--text-muted)]">
                    Stop-Limit shield
                  </span>
                </div>
                <input
                  id="order-limit"
                  type="text"
                  inputMode="decimal"
                  value={limitInput}
                  onChange={(e) => setLimitInput(e.target.value)}
                  placeholder="Blank or 0 = Market fill"
                  className="hp-input hp-mono w-full rounded-xl px-3.5 py-2.5 text-sm font-medium"
                />
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Skips scam-wicks below this encrypted floor and refunds cBNB branchlessly if a
                  flash crash breaks it during the {checkTtlSeconds}s decrypt window.
                </p>
                {!isV3Contract && (
                  <p className="mt-1 rounded-lg border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--warn-ink)]">
                    Stop-Limit submission is unavailable on this contract deployment. Connect a
                    deployment with Stop-Limit support via <code>VITE_ORDERS_ADDRESS</code>.
                  </p>
                )}
              </div>

              {/* Mirror to client-side public simulation */}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3 text-xs">
                <input
                  type="checkbox"
                  checked={mirrorInPublicSim}
                  onChange={(e) => setMirrorInPublicSim(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#0A0A0A]"
                />
                <span>
                  <span className="font-medium text-[var(--text-primary)]">
                    Mirror locally in Public Stop simulation
                  </span>
                  <span className="block text-[11px] text-[var(--text-muted)]">
                    Updates only the client-side comparison card on Overview (never sent plaintext
                    on-chain).
                  </span>
                </span>
              </label>

              {formError && (
                <div className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger-ink)]">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-dark-bg)] px-4 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)] disabled:opacity-50"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Operation in progress...</span>
                  </>
                ) : !address ? (
                  <>
                    <Lock className="h-4 w-4" />
                    <span>Connect wallet to create order</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" />
                    <span>Encrypt &amp; submit shielded order</span>
                  </>
                )}
              </button>

              <p className="text-center text-[11px] text-[var(--text-muted)]">
                Encryption generates a ZK input proof in a Web Worker (~12 to 18s on BSC Testnet).
              </p>
            </form>
          </div>
        </section>

        {/* RIGHT: On-Chain Orders List */}
        <section className="space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="hp-display text-lg font-semibold text-[var(--text-primary)]">
                On-Chain Orders
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                All orders display ciphertext handles publicly. Only the trader can decrypt terms
                via EIP-712 ACL permit.
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs">
              {(['all', 'open', 'mine', 'history'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                    filter === tab
                      ? 'bg-[#FFD208] text-[#0A0A0A]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="hp-card rounded-2xl p-10 text-center">
              <Lock className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
              <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
                No orders match this filter
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Create a new shielded order on the left or switch filters to inspect existing
                contracts.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((order) => {
                const isOwner =
                  address !== null &&
                  order.trader.toLowerCase() === address.toLowerCase();
                const idStr = order.id.toString();
                const clear = decryptedOrders[idStr];
                const settledPriceUsd = settledPrices[idStr];
                const pending = order.pendingCheck;
                const nowSec = nowChainSeconds();
                const isPendingActive =
                  order.status === 1 &&
                  pending.active &&
                  Number(pending.expiresAt) > nowSec;
                const isPendingExpired =
                  order.status === 1 &&
                  pending.active &&
                  Number(pending.expiresAt) <= nowSec;
                const effectiveCooldownUntil =
                  pending.active && Number(pending.expiresAt) <= nowSec
                    ? Number(pending.expiresAt) + checkCooldownSeconds
                    : Number(pending.cooldownUntil);
                const cooldownRemainingSec = Math.max(0, effectiveCooldownUntil - nowSec);
                const isCooldownLockedForCaller =
                  order.status === 1 && !isOwner && !isPendingActive && cooldownRemainingSec > 0;

                const statusTone =
                  order.status === 2
                    ? 'green'
                    : order.status === 3
                      ? 'neutral'
                      : isPendingActive
                        ? 'yellow'
                        : 'dark';

                return (
                  <article
                    key={idStr}
                    className={`hp-card rounded-2xl p-4 sm:p-5 ${
                      isPendingActive ? 'border-[var(--accent-soft-border)]' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="hp-display text-sm font-bold text-[var(--text-primary)]">
                            Order #{idStr}
                          </span>
                          <StatusBadge tone={statusTone}>
                            {isPendingActive
                              ? 'CHECK PENDING'
                              : orderStatusLabel(order.status)}
                          </StatusBadge>
                          {order.status === 2 && settledPriceUsd !== undefined && (
                            <span className="hp-mono rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success-ink)]">
                              Settled @ {formatUsd(settledPriceUsd)}
                            </span>
                          )}
                          {isOwner && (
                            <StatusBadge tone="yellow">Your order</StatusBadge>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <span>Trader:</span>
                          <span className="hp-mono">{formatShortHex(order.trader, 7, 5)}</span>
                          <CopyButton value={order.trader} label="Copy trader address" />
                        </div>
                      </div>

                      {clear && (
                        <div className="flex items-center gap-1.5 rounded-lg border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--success-ink)]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Decrypted locally</span>
                        </div>
                      )}
                    </div>

                    {/* Values / Ciphertext Handles (always visible even on SETTLED orders) */}
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Amount
                        </div>
                        {clear ? (
                          <div className="hp-mono mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                            {formatToken(clear.amount, 2)} cBNB
                          </div>
                        ) : (
                          <div className="mt-0.5 flex items-center justify-between gap-1">
                            <span className="hp-mono truncate text-xs text-[var(--text-secondary)]">
                              {formatShortHex(order.amountHandle, 6, 4)}
                            </span>
                            <CopyButton value={order.amountHandle} label="Copy amount handle" />
                          </div>
                        )}
                      </div>

                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Trigger Price
                        </div>
                        {clear ? (
                          <div className="hp-mono mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                            {formatUsd(clear.triggerPrice)}
                          </div>
                        ) : (
                          <div className="mt-0.5 flex items-center justify-between gap-1">
                            <span className="hp-mono truncate text-xs text-[var(--text-secondary)]">
                              {formatShortHex(order.triggerPriceHandle, 6, 4)}
                            </span>
                            <CopyButton
                              value={order.triggerPriceHandle}
                              label="Copy trigger handle"
                            />
                          </div>
                        )}
                      </div>

                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Limit Floor
                        </div>
                        {clear && clear.limitPrice !== null ? (
                          <div className="hp-mono mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                            {clear.limitPrice === 0n ? 'Market (0)' : formatUsd(clear.limitPrice)}
                          </div>
                        ) : order.limitPriceHandle ? (
                          <div className="mt-0.5 flex items-center justify-between gap-1">
                            <span className="hp-mono truncate text-xs text-[var(--text-secondary)]">
                              {formatShortHex(order.limitPriceHandle, 6, 4)}
                            </span>
                            <CopyButton
                              value={order.limitPriceHandle}
                              label="Copy limit price handle"
                            />
                          </div>
                        ) : (
                          <div className="hp-mono mt-0.5 text-xs text-[var(--text-muted)]">
                            Market (no limit)
                          </div>
                        )}
                      </div>

                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Direction
                        </div>
                        {clear ? (
                          <div className="mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
                            {clear.isStopLoss ? 'Stop-Loss (<=)' : 'Take-Profit (>=)'}
                          </div>
                        ) : (
                          <div className="mt-0.5 flex items-center justify-between gap-1">
                            <span className="hp-mono truncate text-xs text-[var(--text-secondary)]">
                              {formatShortHex(order.isStopLossHandle, 6, 4)}
                            </span>
                            <CopyButton
                              value={order.isStopLossHandle}
                              label="Copy direction handle"
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Pending check box */}
                    {(isPendingActive || isPendingExpired) && (
                      <div className="mt-3 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Check #{pending.checkId.toString()} snapshotted at{' '}
                            {formatUsd(scaledToNumber(pending.snapshotPrice))}
                          </span>
                          <span className="hp-mono text-[10px] text-[var(--text-muted)]">
                            handle: {formatShortHex(pending.triggeredHandle, 5, 3)}
                          </span>
                        </div>
                        <CountdownTimer
                          expiresAtSec={Number(pending.expiresAt)}
                          totalTtlSec={checkTtlSeconds}
                          nowChainSeconds={nowChainSeconds}
                        />
                      </div>
                    )}

                    {/* Action Bar */}
                    {order.status === 1 && (
                      <div className="mt-3.5 flex flex-wrap items-center gap-2">
                        {isPendingActive ? (
                          <button
                            type="button"
                            disabled={!address || isBusy || isWrongChain}
                            onClick={() => void onResumeCheck(order)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#FFD208] px-3 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518] disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            <span>Resume check</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!address || isBusy || isWrongChain || isCooldownLockedForCaller}
                            title={
                              isCooldownLockedForCaller
                                ? `Cooldown active (${cooldownRemainingSec}s left) so trader can cancel unobstructed`
                                : undefined
                            }
                            onClick={() => void onRunCheck(order.id)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#FFD208] px-3 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518] disabled:opacity-50"
                          >
                            <Crosshair className="h-3 w-3" />
                            <span>
                              {isCooldownLockedForCaller
                                ? `Cooldown (${cooldownRemainingSec}s)`
                                : isPendingExpired
                                  ? 'Run fresh check'
                                  : 'Check order'}
                            </span>
                          </button>
                        )}

                        {isOwner && !clear && (
                          <button
                            type="button"
                            disabled={isBusy || isWrongChain}
                            onClick={() => void onDecryptOwnOrder(order)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--text-primary)] disabled:opacity-50"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Decrypt my terms</span>
                          </button>
                        )}

                        {isOwner && (
                          <button
                            type="button"
                            disabled={
                              isPendingActive ||
                              cancellingOrderId === idStr ||
                              isWrongChain
                            }
                            title={
                              isPendingActive
                                ? `Cancel locked during active ${checkTtlSeconds}s check to prevent free-option abuse`
                                : 'Cancel order and reclaim encrypted cBNB'
                            }
                            onClick={() => void onCancelOrder(order.id)}
                            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 text-xs font-medium text-[var(--danger-ink)] transition hover:opacity-90 disabled:opacity-50"
                          >
                            {cancellingOrderId === idStr ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : isPendingActive ? (
                              <Lock className="h-3 w-3" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            <span>Cancel order</span>
                          </button>
                        )}
                      </div>
                    )}
                    {order.status === 1 && isOwner && isPendingActive && (
                      <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                        Cancel locked during active {checkTtlSeconds}s check to prevent free-option
                        abuse.
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
