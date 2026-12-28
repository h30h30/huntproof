import { ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  CHAINLINK_MAX_STALE_AGE_SECONDS,
  explorerAddressUrl,
} from '../config/contracts';
import { formatShortHex, formatTimeAgo, formatUsd } from '../lib/format';
import type { SpotPriceSource } from '../lib/spotPrice';
import type { ChainlinkFeedState } from '../types/huntproof';
import { StatusBadge } from './StatusBadge';

interface OracleControlBarProps {
  chainlinkFeed: ChainlinkFeedState | null;
  currentPriceUsd: number | null;
  spotPriceUsd: number | null;
  spotSource: SpotPriceSource | null;
  isFetchingSpot: boolean;
  onRefreshSpot: () => void;
  compact?: boolean;
}

export function OracleControlBar({
  chainlinkFeed,
  currentPriceUsd,
  spotPriceUsd,
  spotSource,
  isFetchingSpot,
  onRefreshSpot,
  compact = false,
}: OracleControlBarProps) {
  const updatedMs = chainlinkFeed ? chainlinkFeed.updatedAtSec * 1000 : null;
  const ageSec = chainlinkFeed
    ? Math.max(0, Math.floor(Date.now() / 1000) - chainlinkFeed.updatedAtSec)
    : null;
  const isFresh = ageSec !== null && ageSec <= CHAINLINK_MAX_STALE_AGE_SECONDS;
  const spreadPct =
    chainlinkFeed !== null && spotPriceUsd !== null && spotPriceUsd > 0
      ? ((chainlinkFeed.priceUsd - spotPriceUsd) / spotPriceUsd) * 100
      : null;

  return (
    <div className={`hp-inset rounded-xl ${compact ? 'p-3.5' : 'p-4'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--success-ink)]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Chainlink BNB/USD Price Feed
          </span>
          {chainlinkFeed ? (
            <StatusBadge tone={isFresh ? 'green' : 'yellow'}>
              {isFresh ? 'FEED LIVE' : 'STALE WARNING'}
            </StatusBadge>
          ) : (
            <StatusBadge tone="neutral">SYNCING</StatusBadge>
          )}
        </div>

        {chainlinkFeed && (
          <a
            href={explorerAddressUrl(chainlinkFeed.sourceAddress)}
            target="_blank"
            rel="noreferrer"
            className="hp-mono inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
          >
            {formatShortHex(chainlinkFeed.sourceAddress, 6, 4)}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            <span>{chainlinkFeed?.description ?? 'BNB / USD'}</span>
            <span className="rounded bg-[var(--success-bg)] px-1 py-0 text-[9px] font-semibold uppercase text-[var(--success-ink)]">
              Chainlink
            </span>
          </div>
          <div className="hp-mono mt-0.5 text-base font-bold text-[var(--text-primary)]">
            {currentPriceUsd !== null ? formatUsd(currentPriceUsd) : '--'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            {updatedMs !== null
              ? `Updated ${formatTimeAgo(updatedMs)} (${new Date(updatedMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
              : 'Reading latestRoundData()...'}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <div>
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <span>Exchange Spot Ref</span>
              {spotSource && (
                <span className="rounded bg-[var(--bg-subtle)] px-1 py-0 text-[9px] font-semibold uppercase text-[var(--text-secondary)]">
                  {spotSource}
                </span>
              )}
            </div>
            <div className="hp-mono mt-0.5 text-base font-bold text-[var(--text-primary)]">
              {spotPriceUsd !== null ? formatUsd(spotPriceUsd) : 'Unavailable'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {spreadPct !== null
                ? `Basis vs Chainlink: ${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(2)}%`
                : 'Reference feed refreshes every 30s'}
            </div>
          </div>
          <button
            type="button"
            onClick={onRefreshSpot}
            disabled={isFetchingSpot}
            title="Refresh exchange spot reference"
            aria-label="Refresh exchange spot reference"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetchingSpot ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span>
          Manual oracle overrides are disabled on live testnet UI. MockPriceOracle is owner-locked
          for unit tests only.
        </span>
        {chainlinkFeed && (
          <span className="hp-mono text-[10px]">
            Round {chainlinkFeed.roundId.slice(-8)}
          </span>
        )}
      </div>
    </div>
  );
}
