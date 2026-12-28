import { LogOut, Moon, Sun, Wallet, AlertTriangle, RefreshCw } from 'lucide-react';
import type { Address } from 'viem';
import { formatShortHex, formatUsd } from '../lib/format';
import type { NavTab, ThemeMode } from '../types/huntproof';
import { Logo } from './Logo';

interface HeaderProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  oraclePriceUsd: number | null;
  openOrdersCount: number;
  isRefreshing: boolean;
  onRefresh: () => void;
  address: Address | null;
  isWrongChain: boolean;
  isSwitchingChain: boolean;
  onSwitchChain: () => void;
  onOpenWalletModal: () => void;
  onDisconnect: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'orders', label: 'Orders' },
  { id: 'wallet', label: 'Wallet & Tokens' },
  { id: 'confidentiality', label: 'Confidentiality' },
];

export function Header({
  activeTab,
  onTabChange,
  theme,
  onToggleTheme,
  oraclePriceUsd,
  openOrdersCount,
  isRefreshing,
  onRefresh,
  address,
  isWrongChain,
  isSwitchingChain,
  onSwitchChain,
  onOpenWalletModal,
  onDisconnect,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onTabChange('overview')}
          className="flex items-center gap-2.5 text-left"
        >
          <Logo className="h-9 w-9 shrink-0 shadow-xs" />
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="hp-display text-base font-bold tracking-tight text-[var(--text-primary)]">
                Huntproof
              </span>
              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                BSC Testnet
              </span>
            </div>
            <p className="hidden text-[11px] text-[var(--text-muted)] sm:block">
              Your stop-loss, invisible to hunters.
            </p>
          </div>
        </button>

        {/* Desktop Nav */}
        <nav
          aria-label="Primary navigation"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 lg:order-2 lg:w-auto"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  active
                    ? 'bg-[#FFD208] text-[#0A0A0A] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
                {item.id === 'orders' && openOrdersCount > 0 && (
                  <span
                    className={`hp-mono rounded-full px-1.5 py-0 text-[10px] font-semibold ${
                      active
                        ? 'bg-[#0A0A0A] text-[#FFD208]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {openOrdersCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Controls */}
        <div className="order-2 flex items-center gap-2 lg:order-3">
          {/* Live Oracle Pill */}
          <div
            title="Live BNB/USD price from Chainlink AggregatorV3 on BSC Testnet"
            className="hidden items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 sm:flex"
          >
            <span className="hp-pulse-soft h-2 w-2 rounded-full bg-[var(--success-ink)] ring-2 ring-[var(--success-ink)]/30" />
            <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              BNB/USD
            </span>
            <span className="hp-mono text-xs font-semibold text-[var(--text-primary)]">
              {oraclePriceUsd !== null ? formatUsd(oraclePriceUsd) : '--'}
            </span>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            title="Refresh on-chain state"
            aria-label="Refresh on-chain state"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-[var(--text-primary)] hover:text-[var(--text-primary)] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>

          {/* Day / Night Theme Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to day mode' : 'Switch to night mode'}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--text-primary)]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-[#FFD208]" />
                <span className="hidden sm:inline">Day</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[var(--text-primary)]" />
                <span className="hidden sm:inline">Night</span>
              </>
            )}
          </button>

          {/* Wallet Control */}
          {!address ? (
            <button
              type="button"
              onClick={onOpenWalletModal}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[var(--btn-dark-bg)] px-3.5 text-xs font-semibold text-[var(--btn-dark-ink)] transition hover:bg-[var(--btn-dark-hover)]"
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
          ) : isWrongChain ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isSwitchingChain}
                onClick={onSwitchChain}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 text-xs font-semibold text-[var(--danger-ink)] transition hover:opacity-90 disabled:opacity-60"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{isSwitchingChain ? 'Switching...' : 'Switch to Chain 97'}</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                title="Disconnect wallet"
                aria-label="Disconnect wallet"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition hover:text-[var(--danger-ink)]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onTabChange('wallet')}
                className="hp-mono inline-flex h-9 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition hover:border-[#FFD208]"
              >
                <span className="h-2 w-2 rounded-full bg-[var(--success-ink)]" />
                <span>{formatShortHex(address, 6, 4)}</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                title="Disconnect wallet"
                aria-label="Disconnect wallet"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition hover:border-[var(--danger-border)] hover:text-[var(--danger-ink)]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
