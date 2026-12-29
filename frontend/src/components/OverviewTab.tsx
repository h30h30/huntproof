import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Crosshair,
  ExternalLink,
  Eye,
  Flame,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { explorerTxUrl, ZERO_HANDLE } from '../config/contracts';
import {
  formatDuration,
  formatShortHex,
  formatTimeAgo,
  formatUsd,
  orderStatusLabel,
} from '../lib/format';
import type {
  ActiveOperation,
  ChainlinkFeedState,
  NavTab,
  OnChainOrder,
  PricePoint,
  ProbeLogEntry,
  PublicDemoOrder,
  ThemeMode,
} from '../types/huntproof';
import type { SpotPriceSource } from '../lib/spotPrice';
import { CountdownTimer } from './CountdownTimer';
import { FheProgressCard } from './FheProgressCard';
import { OracleControlBar } from './OracleControlBar';
import { PriceArenaChart } from './PriceArenaChart';
import { StatusBadge } from './StatusBadge';

interface OverviewTabProps {
  theme: ThemeMode;
  oraclePriceUsd: number | null;
  chainlinkFeed: ChainlinkFeedState | null;
  spotPriceUsd: number | null;
  spotSource: SpotPriceSource | null;
  isFetchingSpot: boolean;
  onRefreshSpot: () => void;
  orders: OnChainOrder[];
  settledPrices: Record<string, number>;
  nextOrderId: bigint;
  checkTtlSeconds: number;
  nowChainSeconds: () => number;
  priceHistory: PricePoint[];
  publicDemo: PublicDemoOrder;
  probes: ProbeLogEntry[];
  isConnected: boolean;
  isWrongChain: boolean;
  isBusy: boolean;
  activeOperation: ActiveOperation | null;
  sdkWarmed: boolean;
  onDismissOperation: () => void;
  onRunCheck: (orderId: bigint) => Promise<unknown>;
  onResumeCheck: (order: OnChainOrder) => Promise<unknown>;
  onTriggerPublicHunt: () => void;
  onResetPublicDemo: () => void;
  onUpdatePublicDemoParams: (
    patch: Partial<Pick<PublicDemoOrder, 'amountCbnb' | 'triggerPriceUsd' | 'isStopLoss'>>,
  ) => void;
  onOpenWalletModal: () => void;
  onTabChange: (tab: NavTab) => void;
}

export function OverviewTab({
  theme,
  oraclePriceUsd,
  chainlinkFeed,
  spotPriceUsd,
  spotSource,
  isFetchingSpot,
  onRefreshSpot,
  orders,
  settledPrices,
  nextOrderId,
  checkTtlSeconds,
  nowChainSeconds,
  priceHistory,
  publicDemo,
  probes,
  isConnected,
  isWrongChain,
  isBusy,
  activeOperation,
  sdkWarmed,
  onDismissOperation,
  onRunCheck,
  onResumeCheck,
  onTriggerPublicHunt,
  onResetPublicDemo,
  onUpdatePublicDemoParams,
  onOpenWalletModal,
  onTabChange,
}: OverviewTabProps) {
  const openOrders = useMemo(() => orders.filter((o) => o.status === 1), [orders]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');

  const selectedOrder = useMemo(() => {
    if (selectedOrderId) {
      const match = openOrders.find((o) => o.id.toString() === selectedOrderId);
      if (match) return match;
    }
    return openOrders[0] ?? orders[0] ?? null;
  }, [openOrders, orders, selectedOrderId]);

  const isViewingFallbackOrder = openOrders.length === 0 && selectedOrder !== null;
  const selectedSettledPrice =
    selectedOrder && selectedOrder.status === 2
      ? settledPrices[selectedOrder.id.toString()]
      : undefined;

  const totalOrdersCount = nextOrderId > 1n ? Number(nextOrderId - 1n) : orders.length;
  const activePendingCount = openOrders.filter(
    (o) => o.pendingCheck.active && Number(o.pendingCheck.expiresAt) > nowChainSeconds(),
  ).length;

  const selectedProbes = useMemo(() => {
    if (!selectedOrder) return probes;
    return probes.filter((p) => p.orderId === selectedOrder.id.toString());
  }, [probes, selectedOrder]);

  const missedProbes = selectedProbes.filter((p) => p.outcome === 'false');
  const hunterBurnedUsd = missedProbes.reduce((acc, p) => acc + p.simulatedHunterCostUsd, 0);

  const selectedPending = selectedOrder?.pendingCheck;
  const isPendingActive = Boolean(
    selectedPending?.active && Number(selectedPending.expiresAt) > nowChainSeconds(),
  );
  const isPendingExpired = Boolean(
    selectedPending?.active && Number(selectedPending.expiresAt) <= nowChainSeconds(),
  );

  return (
    <div className="space-y-6">
      {/* Compact Hero Intro */}
      <section className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div className="max-w-2xl">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <StatusBadge tone="yellow">
              <Lock className="h-3 w-3" />
              Zama FHEVM + ERC-7984
            </StatusBadge>
          </div>
          <h1 className="hp-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Your stop-loss, invisible to hunters.
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            Order size, trigger price, and direction stay encrypted on-chain. Anyone can run a
            homomorphic trigger check, which reveals only a single boolean bit (triggered or not)
            via Zama KMS before confidential settlement in cUSDCMock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onTabChange('orders')}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A] shadow-xs transition hover:bg-[#F5C518]"
          >
            <span>Create shielded order</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTabChange('confidentiality')}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--text-primary)]"
          >
            <span>Leakage model</span>
          </button>
        </div>
      </section>

      {/* Top KPI Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="hp-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>BNB / USD Oracle</span>
            <span className="rounded bg-[var(--success-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--success-ink)]">
              LIVE
            </span>
          </div>
          <div className="hp-mono mt-2 text-2xl font-bold text-[var(--text-primary)]">
            {oraclePriceUsd !== null ? formatUsd(oraclePriceUsd) : 'Loading...'}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            {chainlinkFeed
              ? `Chainlink · updated ${formatTimeAgo(chainlinkFeed.updatedAtSec * 1000)}`
              : 'Chainlink AggregatorV3 feed'}
          </div>
        </div>

        <div className="hp-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Open Shielded Orders</span>
            <Shield className="h-3.5 w-3.5 text-[var(--warn-ink)]" />
          </div>
          <div className="hp-mono mt-2 text-2xl font-bold text-[var(--text-primary)]">
            {openOrders.length}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            {activePendingCount > 0
              ? `${activePendingCount} pending check active`
              : 'Ready for blind probes'}
          </div>
        </div>

        <div className="hp-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Total On-Chain Orders</span>
            <Activity className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="hp-mono mt-2 text-2xl font-bold text-[var(--text-primary)]">
            {totalOrdersCount}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            Readable before wallet connect
          </div>
        </div>

        <div className="hp-card rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>FHE Engine Status</span>
            <span
              className={`h-2 w-2 rounded-full ${
                sdkWarmed ? 'bg-[var(--success-ink)]' : 'bg-[#FFD208]'
              }`}
            />
          </div>
          <div className="hp-display mt-2 text-lg font-bold text-[var(--text-primary)]">
            {sdkWarmed ? 'Warm' : 'Ready'}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">
            {sdkWarmed ? 'WASM worker and key cached' : 'WASM worker loads on first encrypt'}
          </div>
        </div>
      </section>

      {/* Active FHE Operation Progress */}
      {activeOperation && (
        <FheProgressCard operation={activeOperation} onDismiss={onDismissOperation} />
      )}

      {/* Main Chart */}
      <PriceArenaChart
        theme={theme}
        oraclePriceUsd={oraclePriceUsd}
        spotPriceUsd={spotPriceUsd}
        priceHistory={priceHistory}
        publicDemo={publicDemo}
        probes={probes}
        selectedOrderId={selectedOrder?.id.toString() ?? null}
      />

      {/* Live Chainlink Price Feed Status */}
      <OracleControlBar
        chainlinkFeed={chainlinkFeed}
        currentPriceUsd={oraclePriceUsd}
        spotPriceUsd={spotPriceUsd}
        spotSource={spotSource}
        isFetchingSpot={isFetchingSpot}
        onRefreshSpot={onRefreshSpot}
      />

      {/* Public vs. Shielded Stop-Hunting Arena */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT: Simulated Public Stop-Loss */}
        <div className="hp-card flex flex-col justify-between rounded-2xl p-5">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--danger-bg)] text-[var(--danger-ink)]">
                  <Eye className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
                    Public Stop-Loss (Plaintext)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Client-side simulation of standard transparent orderbook
                  </p>
                </div>
              </div>
              <StatusBadge tone={publicDemo.hunted ? 'red' : 'neutral'}>
                {publicDemo.hunted ? 'HUNTED' : 'EXPOSED'}
              </StatusBadge>
            </div>

            {/* Plaintext visible order parameters */}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="hp-inset rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Size
                </div>
                <div className="hp-mono mt-0.5 text-sm font-semibold text-[var(--danger-ink)]">
                  {publicDemo.amountCbnb} cBNB
                </div>
              </div>
              <div className="hp-inset rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Trigger
                </div>
                <div className="hp-mono mt-0.5 text-sm font-semibold text-[var(--danger-ink)]">
                  {publicDemo.isStopLoss ? '<=' : '>='} ${publicDemo.triggerPriceUsd}
                </div>
              </div>
              <div className="hp-inset rounded-xl p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Visibility
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[var(--danger-ink)]">
                  Public mempool
                </div>
              </div>
            </div>

            {/* Inline adjuster for public demo */}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <span>Mirror trigger:</span>
              <input
                type="number"
                min={1}
                step={5}
                value={publicDemo.triggerPriceUsd}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val > 0) {
                    onUpdatePublicDemoParams({ triggerPriceUsd: val });
                  }
                }}
                aria-label="Simulated public trigger price"
                className="hp-input hp-mono w-20 rounded-lg px-2 py-1 text-xs"
              />
              <span>USD</span>
              <button
                type="button"
                onClick={() =>
                  onUpdatePublicDemoParams({ isStopLoss: !publicDemo.isStopLoss })
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 font-medium text-[var(--text-secondary)] hover:border-[var(--text-primary)]"
              >
                {publicDemo.isStopLoss ? 'Stop-Loss' : 'Take-Profit'}
              </button>
            </div>

            {/* Outcome panel */}
            <div
              className={`mt-4 rounded-xl border p-3.5 text-xs ${
                publicDemo.hunted
                  ? 'border-[var(--danger-border)] bg-[var(--danger-bg)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-inset)]'
              }`}
            >
              {publicDemo.hunted ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--danger-ink)]">
                    <ShieldAlert className="h-4 w-4" />
                    Stop hunted in 1 move at ${publicDemo.huntedAtPriceUsd?.toFixed(2)}
                  </div>
                  <p className="text-[var(--text-secondary)]">
                    Because the exact trigger price was public, the hunter pushed price just past $
                    {publicDemo.triggerPriceUsd} with minimal simulated spend and triggered an
                    immediate forced exit.
                  </p>
                  <div className="hp-mono mt-2 flex flex-wrap gap-4 pt-1 text-[11px]">
                    <span>
                      Probes needed: <strong className="text-[var(--danger-ink)]">1</strong>
                    </span>
                    <span>
                      Hunter spend:{' '}
                      <strong className="text-[var(--danger-ink)]">
                        ${publicDemo.hunterSpentUsd?.toFixed(2)}
                      </strong>
                    </span>
                    <span>
                      Sim slippage:{' '}
                      <strong className="text-[var(--danger-ink)]">
                        ${publicDemo.hunterSlippageUsd?.toFixed(2)}
                      </strong>
                    </span>
                  </div>
                </div>
              ) : (
                <p className="leading-relaxed text-[var(--text-muted)]">
                  Every MEV bot and whale sees the exact stop price (${publicDemo.triggerPriceUsd})
                  and position size ({publicDemo.amountCbnb} cBNB) in plaintext. Trigger the
                  attack to watch how little simulated capital it takes.
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {!publicDemo.hunted ? (
              <button
                type="button"
                onClick={onTriggerPublicHunt}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--danger-ink)] px-4 text-xs font-semibold text-white transition hover:opacity-90"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>Simulate hunter attack</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onResetPublicDemo}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset public demo</span>
              </button>
            )}
          </div>
        </div>

        {/* RIGHT: Live Shielded Huntproof Order on BSC Testnet */}
        <div className="hp-card flex flex-col justify-between rounded-2xl border-[var(--accent-soft-border)] p-5">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFD208] text-[#0A0A0A]">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
                    Shielded Order (Live BSC Testnet)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Real FHEVM ciphertexts and Zama KMS publicDecrypt verification
                  </p>
                </div>
              </div>
              <StatusBadge
                tone={
                  isPendingActive
                    ? 'yellow'
                    : selectedOrder?.status === 1
                      ? 'green'
                      : selectedOrder?.status === 2
                        ? 'green'
                        : 'neutral'
                }
              >
                {isPendingActive
                  ? 'CHECK PENDING'
                  : selectedOrder
                    ? `ORDER #${selectedOrder.id.toString()} ${orderStatusLabel(selectedOrder.status)}`
                    : 'NO ORDERS YET'}
              </StatusBadge>
            </div>

            {!selectedOrder ? (
              <div className="hp-inset mt-4 rounded-xl p-5 text-center">
                <Lock className="mx-auto h-5 w-5 text-[var(--text-muted)]" />
                <p className="mt-2 text-xs font-medium text-[var(--text-primary)]">
                  No shielded orders deployed on-chain yet
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Create a new encrypted order in the Orders tab to probe it live.
                </p>
                <button
                  type="button"
                  onClick={() => onTabChange('orders')}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#FFD208] px-3 py-1.5 text-xs font-semibold text-[#0A0A0A]"
                >
                  <span>Create new open order</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <>
                {isViewingFallbackOrder && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                    <span>
                      Showing latest on-chain order (#{selectedOrder.id.toString()}) with real
                      ciphertext handles.
                    </span>
                    {selectedSettledPrice !== undefined && (
                      <span className="hp-mono font-semibold text-[var(--success-ink)]">
                        Settled @ {formatUsd(selectedSettledPrice)}
                      </span>
                    )}
                  </div>
                )}

                {openOrders.length > 1 && (
                  <div className="mt-3 flex items-center gap-2 text-xs">
                    <label htmlFor="arena-order-select" className="text-[var(--text-muted)]">
                      Target order:
                    </label>
                    <select
                      id="arena-order-select"
                      value={selectedOrder?.id.toString() ?? ''}
                      onChange={(e) => setSelectedOrderId(e.target.value)}
                      className="hp-input hp-mono rounded-lg px-2.5 py-1 text-xs"
                    >
                      {openOrders.map((order) => (
                        <option key={order.id.toString()} value={order.id.toString()}>
                          Order #{order.id.toString()} ({formatShortHex(order.trader, 5, 3)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {selectedOrder && (
                  <>
                    {/* Ciphertext handles visible to hunters (even after SETTLED) */}
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Amount (euint64)
                        </div>
                        <div className="hp-mono mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          {formatShortHex(selectedOrder.amountHandle, 6, 4)}
                        </div>
                      </div>
                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Trigger (euint64)
                        </div>
                        <div className="hp-mono mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          {formatShortHex(selectedOrder.triggerPriceHandle, 6, 4)}
                        </div>
                      </div>
                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Limit Floor (euint64)
                        </div>
                        <div className="hp-mono mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          {selectedOrder.limitPriceHandle
                            ? formatShortHex(selectedOrder.limitPriceHandle, 6, 4)
                            : 'Market (no limit)'}
                        </div>
                      </div>
                      <div className="hp-inset rounded-xl p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Side (ebool)
                        </div>
                        <div className="hp-mono mt-0.5 truncate text-xs font-medium text-[var(--text-primary)]">
                          {formatShortHex(selectedOrder.isStopLossHandle, 6, 4)}
                        </div>
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                      All encrypted order parameters stay ciphertext handles on-chain even after
                      settlement.
                    </p>

                    {/* Simulated hunter burn stats */}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <div className="hp-inset flex items-center justify-between rounded-xl px-3 py-2">
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Blind false probes
                        </span>
                        <span className="hp-mono text-sm font-bold text-[var(--text-primary)]">
                          {missedProbes.length}
                        </span>
                      </div>
                      <div className="hp-inset flex items-center justify-between rounded-xl px-3 py-2">
                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <Flame className="h-3 w-3 text-[var(--warn-ink)]" />
                          Sim hunter burn
                        </span>
                        <span className="hp-mono text-sm font-bold text-[var(--warn-ink)]">
                          ${hunterBurnedUsd.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    {/* Pending Check Timer */}
                    {(isPendingActive || isPendingExpired) && selectedPending && (
                      <div className="mt-3 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-3">
                        <div className="mb-2 flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Check #{selectedPending.checkId.toString()} at{' '}
                            {formatUsd(selectedPending.snapshotPrice)}
                          </span>
                          <span className="hp-mono text-[var(--text-muted)]">
                            {selectedPending.triggeredHandle !== ZERO_HANDLE
                              ? formatShortHex(selectedPending.triggeredHandle, 5, 3)
                              : 'handle'}
                          </span>
                        </div>
                        <CountdownTimer
                          expiresAtSec={Number(selectedPending.expiresAt)}
                          totalTtlSec={checkTtlSeconds}
                          nowChainSeconds={nowChainSeconds}
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {selectedOrder && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {selectedOrder.status !== 1 ? (
                <button
                  type="button"
                  onClick={() => onTabChange('orders')}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518]"
                >
                  <span>Create new open order</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : !isConnected ? (
                <button
                  type="button"
                  onClick={onOpenWalletModal}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-dark-bg)] px-4 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)]"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>Connect wallet to probe on-chain</span>
                </button>
              ) : isPendingActive ? (
                <button
                  type="button"
                  disabled={isBusy || isWrongChain}
                  onClick={() => void onResumeCheck(selectedOrder)}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518] disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Resume finalize check #{selectedOrder.pendingCheck.checkId.toString()}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy || isWrongChain}
                  onClick={() => void onRunCheck(selectedOrder.id)}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FFD208] px-4 text-xs font-semibold text-[#0A0A0A] transition hover:bg-[#F5C518] disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Crosshair className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Run blind check at{' '}
                    {oraclePriceUsd !== null ? formatUsd(oraclePriceUsd) : 'oracle'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onTabChange('orders')}
                className="inline-flex h-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--text-primary)] hover:text-[var(--text-primary)]"
              >
                {selectedOrder.status === 1 ? 'Manage' : 'All orders'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Probe History Log */}
      <section className="hp-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
              On-Chain Probe History
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Each check reveals only one boolean bit at the oracle snapshot price (never the exact
              trigger or size).
            </p>
          </div>
          <span className="hp-mono text-xs text-[var(--text-muted)]">
            {probes.length} {probes.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        {probes.length === 0 ? (
          <div className="hp-inset rounded-xl p-6 text-center text-xs text-[var(--text-muted)]">
            No probe logs captured in the recent block window yet. Open a shielded order and click{' '}
            <strong className="text-[var(--text-primary)]">Run blind check</strong> to record your
            first live FHEVM probe against the Chainlink oracle.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">Order / Check</th>
                  <th className="py-2 pr-4 font-medium">Oracle Snapshot</th>
                  <th className="py-2 pr-4 font-medium">Result</th>
                  <th className="py-2 pr-4 font-medium">KMS Latency</th>
                  <th className="py-2 pr-4 font-medium">Sim Hunter Burn</th>
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2 text-right font-medium">Explorer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {probes.slice(0, 12).map((probe) => (
                  <tr key={probe.id} className="transition hover:bg-[var(--bg-inset)]">
                    <td className="hp-mono py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                      #{probe.orderId} / check #{probe.checkId}
                    </td>
                    <td className="hp-mono py-2.5 pr-4 text-[var(--text-primary)]">
                      {formatUsd(probe.snapshotPriceUsd)}
                    </td>
                    <td className="py-2.5 pr-4">
                      {probe.outcome === 'true' ? (
                        <StatusBadge tone="green">TRIGGERED &amp; SETTLED</StatusBadge>
                      ) : probe.outcome === 'false' ? (
                        <StatusBadge tone="yellow">NOT TRIGGERED</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">PENDING</StatusBadge>
                      )}
                    </td>
                    <td className="hp-mono py-2.5 pr-4 text-[var(--text-secondary)]">
                      {probe.decryptLatencyMs !== undefined
                        ? formatDuration(probe.decryptLatencyMs)
                        : '--'}
                    </td>
                    <td className="hp-mono py-2.5 pr-4 text-[var(--warn-ink)]">
                      {probe.outcome === 'false' ? (
                        `$${probe.simulatedHunterCostUsd.toFixed(2)}`
                      ) : probe.outcome === 'true' ? (
                        <span className="text-[var(--text-muted)]">— (hit)</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">--</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-[var(--text-muted)]">
                      {formatTimeAgo(probe.timestamp)}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {probe.checkTxHash && (
                          <a
                            href={explorerTxUrl(probe.checkTxHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="hp-mono inline-flex items-center gap-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            check
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {probe.finalizeTxHash && (
                          <a
                            href={explorerTxUrl(probe.finalizeTxHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="hp-mono inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--text-primary)] underline decoration-[#FFD208] underline-offset-2"
                          >
                            {probe.outcome === 'true' ? 'settle' : 'finalize'}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

    </div>
  );
}
