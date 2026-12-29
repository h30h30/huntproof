import { CONTRACTS } from '../config/contracts';
import type { PricePoint, ProbeLogEntry, PublicDemoOrder, ThemeMode } from '../types/huntproof';

const ORDERS_SCOPE = CONTRACTS.orders.toLowerCase();

const KEYS = {
  theme: 'huntproof-theme',
  walletAutoConnect: 'huntproof-wallet-autoconnect',
  probes: `huntproof-probes-v4-${ORDERS_SCOPE}`,
  priceHistory: `huntproof-price-history-v4-${ORDERS_SCOPE}`,
  publicDemo: `huntproof-public-demo-v4-${ORDERS_SCOPE}`,
} as const;

export function loadWalletAutoConnect(): string | null {
  try {
    const saved = localStorage.getItem(KEYS.walletAutoConnect)?.trim();
    return saved && saved.length > 0 ? saved : null;
  } catch {
    return null;
  }
}

export function saveWalletAutoConnect(walletId: string): void {
  try {
    localStorage.setItem(KEYS.walletAutoConnect, walletId);
  } catch {
    // Ignore
  }
}

export function clearWalletAutoConnect(): void {
  try {
    localStorage.removeItem(KEYS.walletAutoConnect);
  } catch {
    // Ignore
  }
}

export function loadStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEYS.theme);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

export function saveStoredTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(KEYS.theme, theme);
  } catch {
    // Ignore
  }
}

export function loadStoredProbes(): ProbeLogEntry[] {
  try {
    const raw = localStorage.getItem(KEYS.probes);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProbeLogEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 100) : [];
  } catch {
    return [];
  }
}

export function saveStoredProbes(entries: ProbeLogEntry[]): void {
  try {
    localStorage.setItem(KEYS.probes, JSON.stringify(entries.slice(0, 100)));
  } catch {
    // Ignore
  }
}

export function loadStoredPriceHistory(): PricePoint[] {
  try {
    const raw = localStorage.getItem(KEYS.priceHistory);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PricePoint[];
    return Array.isArray(parsed) ? parsed.slice(-48) : [];
  } catch {
    return [];
  }
}

export function saveStoredPriceHistory(points: PricePoint[]): void {
  try {
    localStorage.setItem(KEYS.priceHistory, JSON.stringify(points.slice(-48)));
  } catch {
    // Ignore
  }
}

export const FALLBACK_PUBLIC_STOP_USD = 415;

export function computeDefaultPublicStopUsd(liveOraclePriceUsd?: number | null): number {
  if (
    liveOraclePriceUsd === null ||
    liveOraclePriceUsd === undefined ||
    !Number.isFinite(liveOraclePriceUsd) ||
    liveOraclePriceUsd <= 0
  ) {
    return FALLBACK_PUBLIC_STOP_USD;
  }
  return Math.max(5, Math.round((liveOraclePriceUsd * 0.9) / 5) * 5);
}

const DEFAULT_PUBLIC_DEMO: PublicDemoOrder = {
  amountCbnb: 2,
  triggerPriceUsd: FALLBACK_PUBLIC_STOP_USD,
  isStopLoss: true,
  hunted: false,
};

export function hasStoredPublicDemo(): boolean {
  try {
    return localStorage.getItem(KEYS.publicDemo) !== null;
  } catch {
    return false;
  }
}

export function loadStoredPublicDemo(): PublicDemoOrder {
  try {
    const raw = localStorage.getItem(KEYS.publicDemo);
    if (!raw) return DEFAULT_PUBLIC_DEMO;
    const parsed = JSON.parse(raw) as Partial<PublicDemoOrder>;
    if (
      typeof parsed.amountCbnb === 'number' &&
      typeof parsed.triggerPriceUsd === 'number' &&
      typeof parsed.isStopLoss === 'boolean'
    ) {
      return {
        ...DEFAULT_PUBLIC_DEMO,
        ...parsed,
      };
    }
  } catch {
    // Ignore
  }
  return DEFAULT_PUBLIC_DEMO;
}

export function saveStoredPublicDemo(demo: PublicDemoOrder): void {
  try {
    localStorage.setItem(KEYS.publicDemo, JSON.stringify(demo));
  } catch {
    // Ignore
  }
}
