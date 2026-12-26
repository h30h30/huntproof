export type SpotPriceSource = 'binance' | 'coingecko';

export interface SpotPriceQuote {
  priceUsd: number;
  source: SpotPriceSource;
  fetchedAt: number;
}

const BINANCE_VISION_URL =
  'https://data-api.binance.vision/api/v3/ticker/price?symbol=BNBUSDT';
const COINGECKO_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd';

export function roundToCents(priceUsd: number): number {
  return Math.round(priceUsd * 100) / 100;
}

export function priceUsdToScaledCents(priceUsd: number): bigint {
  const cents = Math.round(priceUsd * 100);
  return BigInt(cents) * 10_000n;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8_000): Promise<unknown> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Fetches live BNB/USD spot price using credentials: 'omit' so
 * COEP: credentialless never blocks cross-origin requests.
 * Uses Binance's global CORS-enabled public market-data endpoint first
 * (avoids HTTP 451 geo-blocks on api.binance.com), then falls back to CoinGecko.
 */
export async function fetchLiveBnbSpotPrice(): Promise<SpotPriceQuote | null> {
  try {
    const data = (await fetchJsonWithTimeout(BINANCE_VISION_URL)) as { price?: string };
    const parsed = Number(data?.price);
    if (Number.isFinite(parsed) && parsed > 0) {
      return {
        priceUsd: roundToCents(parsed),
        source: 'binance',
        fetchedAt: Date.now(),
      };
    }
  } catch {
    // Fall back to CoinGecko
  }

  try {
    const data = (await fetchJsonWithTimeout(COINGECKO_URL)) as {
      binancecoin?: { usd?: number };
    };
    const parsed = Number(data?.binancecoin?.usd);
    if (Number.isFinite(parsed) && parsed > 0) {
      return {
        priceUsd: roundToCents(parsed),
        source: 'coingecko',
        fetchedAt: Date.now(),
      };
    }
  } catch {
    // Fail gracefully when offline or rate-limited
  }

  return null;
}
