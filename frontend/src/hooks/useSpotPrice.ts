import { useCallback, useEffect, useState } from 'react';
import {
  fetchLiveBnbSpotPrice,
  type SpotPriceQuote,
  type SpotPriceSource,
} from '../lib/spotPrice';

const POLL_INTERVAL_MS = 30_000;

export function useSpotPrice() {
  const [quote, setQuote] = useState<SpotPriceQuote | null>(null);
  const [isFetchingSpot, setIsFetchingSpot] = useState<boolean>(true);

  const refreshSpot = useCallback(async () => {
    setIsFetchingSpot(true);
    try {
      const next = await fetchLiveBnbSpotPrice();
      if (next) {
        setQuote(next);
      }
    } finally {
      setIsFetchingSpot(false);
    }
  }, []);

  useEffect(() => {
    void refreshSpot();
    const id = window.setInterval(() => {
      void refreshSpot();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [refreshSpot]);

  return {
    spotPriceUsd: quote?.priceUsd ?? null,
    spotSource: (quote?.source ?? null) as SpotPriceSource | null,
    spotFetchedAt: quote?.fetchedAt ?? null,
    isFetchingSpot,
    refreshSpot,
  };
}
