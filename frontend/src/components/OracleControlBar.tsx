import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { CONTRACTS, explorerAddressUrl } from '../config/contracts';
import { formatUsd } from '../lib/format';
import { roundToCents, type SpotPriceSource } from '../lib/spotPrice';
import { StatusBadge } from './StatusBadge';

interface OracleControlBarProps {
  currentPriceUsd: number | null;
  spotPriceUsd: number | null;
  spotSource: SpotPriceSource | null;
  isFetchingSpot: boolean;
  isConnected: boolean;
  isWrongChain: boolean;
  isUpdating: boolean;
  onRefreshSpot: () => void;
  onSetPrice: (priceUsd: number) => Promise<unknown>;
  onConnectPrompt: () => void;
  compact?: boolean;
}

const RELATIVE_OFFSETS = [-15, -10, -5, 0, 5, 10, 15] as const;

export function OracleControlBar({
  currentPriceUsd,
  spotPriceUsd,
  spotSource,
  isFetchingSpot,
  isConnected,
  isWrongChain,
  isUpdating,
  onRefreshSpot,
  onSetPrice,
  onConnectPrompt,
  compact = false,
}: OracleControlBarProps) {
  const anchorPrice = spotPriceUsd ?? currentPriceUsd ?? 600;

  const { minPrice, maxPrice } = useMemo(() => {
    let lo = Math.max(10, Math.floor((anchorPrice * 0.65) / 10) * 10);
    let hi = Math.ceil((anchorPrice * 1.35) / 10) * 10;
    if (currentPriceUsd !== null) {
      lo = Math.min(lo, Math.max(10, Math.floor((currentPriceUsd * 0.95) / 10) * 10));
      hi = Math.max(hi, Math.ceil((currentPriceUsd * 1.05) / 10) * 10);
    }
    if (hi <= lo + 20) hi = lo + 100;
    return { minPrice: lo, maxPrice: hi };
  }, [anchorPrice, currentPriceUsd]);

  const [draftPrice, setDraftPrice] = useState<number>(() =>
    roundToCents(currentPriceUsd ?? anchorPrice),
  );

  useEffect(() => {
    if (currentPriceUsd !== null && Number.isFinite(currentPriceUsd)) {
      setDraftPrice(roundToCents(currentPriceUsd));
    }
  }, [currentPriceUsd]);

  const diffPct =
    spotPriceUsd !== null && currentPriceUsd !== null && spotPriceUsd > 0
      ? ((currentPriceUsd - spotPriceUsd) / spotPriceUsd) * 100
      : null;

  const isSyncedToSpot = diffPct !== null && Math.abs(diffPct) <= 1;
  const hasDelta =
    currentPriceUsd === null || Math.abs(draftPrice - currentPriceUsd) >= 0.01;

  const presets = useMemo(() => {
    return RELATIVE_OFFSETS.map((pct) => {
      const value =
        pct === 0
          ? roundToCents(spotPriceUsd ?? anchorPrice)
          : Math.round(anchorPrice * (1 + pct / 100));
      const label =
        pct === 0
          ? spotPriceUsd !== null
            ? 'Live Spot'
            : 'Current'
          : `${pct > 0 ? '+' : ''}${pct}%`;
      const displayPrice =
        pct === 0 && spotPriceUsd !== null ? formatUsd(value, 2) : formatUsd(value, 0);
      return { pct, value, label, displayPrice };
    });
  }, [anchorPrice, spotPriceUsd]);

  const handleSubmit = async (targetUsd: number) => {
    if (!isConnected) {
      onConnectPrompt();
      return;
    }
    await onSetPrice(roundToCents(targetUsd));
  };

  return (
    <div className={`hp-inset rounded-xl ${compact ? 'p-3.5' : 'p-4'}`}>
      {/* Top Row: Title + Sync Status Badge + Contract Link */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Oracle Price &amp; Simulation Override
          </span>
          {spotPriceUsd !== null && currentPriceUsd !== null ? (
            isSyncedToSpot ? (
              <StatusBadge tone="green">SYNCED TO LIVE SPOT</StatusBadge>
            ) : (
              <StatusBadge tone="yellow">
                SIMULATION OVERRIDE ({diffPct! > 0 ? '+' : ''}
                {diffPct!.toFixed(1)}%)
              </StatusBadge>
            )
          ) : (
            <StatusBadge tone="yellow">MockPriceOracle</StatusBadge>
          )}
        </div>
        <a
          href={explorerAddressUrl(CONTRACTS.oracle)}
          target="_blank"
          rel="noreferrer"
          className="hp-mono inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
        >
          setPrice()
          <ExternalLink className="h-2.5 w-2.5" />
        </a>
      </div>

      {/* Balanced 2-Column Live Spot vs On-Chain Oracle Strip */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <div>
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <span>Live BNB Spot</span>
              {spotSource && (
                <span className="rounded bg-[var(--bg-subtle)] px-1 py-0 text-[9px] font-semibold uppercase text-[var(--text-secondary)]">
                  {spotSource}
                </span>
              )}
            </div>
            <div className="hp-mono mt-0.5 text-base font-bold text-[var(--text-primary)]">
              {spotPriceUsd !== null ? formatUsd(spotPriceUsd) : 'Unavailable'}
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshSpot}
            disabled={isFetchingSpot}
            title="Refresh live BNB/USD spot price"
            aria-label="Refresh live BNB/USD spot price"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetchingSpot ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            On-Chain Oracle
          </div>
          <div className="hp-mono mt-0.5 text-base font-bold text-[var(--text-primary)]">
            {currentPriceUsd !== null ? formatUsd(currentPriceUsd) : '--'}
          </div>
        </div>
      </div>

      {/* Dynamic Range Slider */}
      <div className="mt-3.5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex-1 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-muted)]">
              Manual override target (${minPrice} to ${maxPrice})
            </span>
            <span className="hp-mono text-sm font-semibold text-[var(--text-primary)]">
              {formatUsd(draftPrice)}
            </span>
          </div>
          <input
            type="range"
            min={minPrice}
            max={maxPrice}
            step={0.01}
            value={Math.min(maxPrice, Math.max(minPrice, draftPrice))}
            onChange={(e) => setDraftPrice(roundToCents(Number(e.target.value)))}
            aria-label="Manual BNB USD oracle price override"
            className="hp-range w-full"
          />
        </div>

        <button
          type="button"
          disabled={isUpdating || (isConnected && isWrongChain) || (isConnected && !hasDelta)}
          onClick={() => void handleSubmit(draftPrice)}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-dark-bg)] px-4 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)] disabled:opacity-50"
        >
          {isUpdating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Updating...</span>
            </>
          ) : !isConnected ? (
            <span>Connect to set price</span>
          ) : (
            <span>Set {formatUsd(draftPrice)}</span>
          )}
        </button>
      </div>

      {/* Relative Presets (Live Spot styled subtly unless selected) */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {presets.map((preset) => {
          const isSelected =
            preset.pct === 0
              ? Math.abs(draftPrice - preset.value) < 0.01
              : Math.abs(draftPrice - preset.value) < 0.5;
          return (
            <button
              key={preset.pct}
              type="button"
              onClick={() => setDraftPrice(roundToCents(preset.value))}
              className={`hp-mono rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                isSelected
                  ? 'border-[#0A0A0A] bg-[#FFD208] text-[#0A0A0A]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              {preset.label}
              <span className="ml-1 opacity-70">({preset.displayPrice})</span>
            </button>
          );
        })}
      </div>

      <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
        Live spot refreshes every 30s (Binance with CoinGecko fallback). Select Live Spot or any
        override below, then click Set to update MockPriceOracle on-chain.
      </p>
    </div>
  );
}
