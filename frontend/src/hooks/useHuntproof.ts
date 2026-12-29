import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  decodeEventLog,
  parseAbiItem,
  type Address,
  type EIP1193Provider,
  type Hex,
  type WalletClient,
} from 'viem';
import {
  BSC_TESTNET_CHAIN,
  CHAINLINK_AGGREGATOR_ABI,
  CHAINLINK_BNB_USD_FEED,
  CHAINLINK_ORACLE_ABI,
  CHECK_COOLDOWN_SECONDS,
  CHECK_TTL_SECONDS,
  CONFIDENTIAL_TOKEN_ABI,
  CONTRACTS,
  getVerifiedTestnetProbes,
  getVerifiedTestnetSettledPrices,
  SCALE,
  SHIELDED_ORDERS_ABI,
  SHIELDED_ORDERS_V2_READ_ABI,
  ZERO_HANDLE,
} from '../config/contracts';
import { publicClient } from '../lib/clients';
import { friendlyErrorMessage, scaledToNumber } from '../lib/format';
import {
  computeDefaultPublicStopUsd,
  hasStoredPublicDemo,
  loadStoredPriceHistory,
  loadStoredProbes,
  loadStoredPublicDemo,
  saveStoredPriceHistory,
  saveStoredProbes,
  saveStoredPublicDemo,
} from '../lib/storage';
import { getZamaSdk } from '../lib/zama';
import type {
  ActiveOperation,
  ChainlinkFeedState,
  DecryptedOrderTerms,
  OnChainOrder,
  OrderStatus,
  PricePoint,
  ProbeLogEntry,
  ProgressStep,
  PublicDemoOrder,
  ToastMessage,
  TokenBalancesState,
} from '../types/huntproof';

const PRICE_UPDATED_EVENT = parseAbiItem(
  'event PriceUpdated(uint64 oldPrice, uint64 newPrice, address indexed updatedBy)',
);
const CHECK_REQUESTED_EVENT = parseAbiItem(
  'event CheckRequested(uint256 indexed orderId, uint64 indexed checkId, uint64 snapshotPrice, bytes32 triggeredHandle, uint64 expiresAt)',
);
const CHECK_EVALUATED_EVENT = parseAbiItem(
  'event CheckEvaluated(uint256 indexed orderId, uint64 indexed checkId, uint64 snapshotPrice, bool triggered)',
);
const ORDER_SETTLED_EVENT = parseAbiItem(
  'event OrderSettled(uint256 indexed orderId, uint64 indexed checkId, uint64 executionPrice)',
);

const INITIAL_BALANCES: TokenBalancesState = {
  cBnbHandle: null,
  cUsdcHandle: null,
  cBnbClear: null,
  cUsdcClear: null,
  cBnbDecryptedAt: null,
  cUsdcDecryptedAt: null,
  vaultCUsdcHandle: null,
};

function findDecryptedValue<T>(
  map: Record<string, T>,
  handle: Hex,
): T | undefined {
  if (handle in map) return map[handle];
  const target = handle.toLowerCase();
  for (const [key, value] of Object.entries(map)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function toClearBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string' && value.length > 0) return BigInt(value);
  return 0n;
}

function toClearBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value === 1n;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') return value === 'true' || value === '1';
  return false;
}

/**
 * Simulated hunter capital/slippage cost incurred per blind probe against a
 * shielded order (pushing market price temporarily on-chain and reversing).
 */
function simulateHunterProbeCost(snapshotPriceUsd: number, referencePriceUsd: number): number {
  const spread = Math.abs(referencePriceUsd - snapshotPriceUsd);
  const priceImpact = Math.max(12, spread * 1.45);
  const executionFees = 38.5;
  return Number((priceImpact + executionFees).toFixed(2));
}

function probeSourceRank(source: ProbeLogEntry['source']): number {
  if (source === 'session') return 3;
  if (source === 'onchain') return 2;
  return 1;
}

function mergeProbeRecords(existing: ProbeLogEntry, incoming: ProbeLogEntry): ProbeLogEntry {
  // Prefer higher-rank sources (session > onchain > archive); on ties (e.g. live RPC over
  // localStorage-cached onchain), prefer the incoming live record while keeping non-null fields.
  const keepExistingCore = probeSourceRank(existing.source) > probeSourceRank(incoming.source);
  const preferred = keepExistingCore ? existing : incoming;
  const fallback = keepExistingCore ? incoming : existing;
  return {
    ...fallback,
    ...preferred,
    checkTxHash: preferred.checkTxHash ?? fallback.checkTxHash,
    finalizeTxHash: preferred.finalizeTxHash ?? fallback.finalizeTxHash,
    decryptLatencyMs: preferred.decryptLatencyMs ?? fallback.decryptLatencyMs,
    triggeredHandle: preferred.triggeredHandle ?? fallback.triggeredHandle,
    blockNumber: preferred.blockNumber ?? fallback.blockNumber,
    timestamp: preferred.timestamp || fallback.timestamp,
    simulatedHunterCostUsd:
      preferred.outcome === 'true'
        ? 0
        : preferred.simulatedHunterCostUsd > 0
          ? preferred.simulatedHunterCostUsd
          : fallback.simulatedHunterCostUsd,
  };
}

function mergeProbeLists(
  base: readonly ProbeLogEntry[],
  incoming: readonly ProbeLogEntry[],
): ProbeLogEntry[] {
  const byKey = new Map<string, ProbeLogEntry>();
  for (const entry of base) {
    byKey.set(`${entry.orderId}-${entry.checkId}`, entry);
  }
  for (const entry of incoming) {
    const key = `${entry.orderId}-${entry.checkId}`;
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeProbeRecords(existing, entry) : entry);
  }
  return Array.from(byKey.values())
    .sort(
      (a, b) =>
        b.timestamp - a.timestamp ||
        (b.blockNumber ?? 0) - (a.blockNumber ?? 0) ||
        Number(b.orderId) - Number(a.orderId) ||
        Number(b.checkId) - Number(a.checkId),
    )
    .slice(0, 100);
}

interface UseHuntproofParams {
  address: Address | null;
  walletClient: WalletClient | null;
  ethereum?: EIP1193Provider;
  isWrongChain: boolean;
  onRefreshNativeBalance: (addr: Address | null) => Promise<void>;
}

export function useHuntproof({
  address,
  walletClient,
  ethereum,
  isWrongChain,
  onRefreshNativeBalance,
}: UseHuntproofParams) {
  const [oraclePriceRaw, setOraclePriceRaw] = useState<bigint | null>(null);
  const [chainlinkFeed, setChainlinkFeed] = useState<ChainlinkFeedState | null>(null);
  const [checkTtlSeconds, setCheckTtlSeconds] = useState<number>(CHECK_TTL_SECONDS);
  const [checkCooldownSeconds, setCheckCooldownSeconds] = useState<number>(CHECK_COOLDOWN_SECONDS);
  const [isV3Contract, setIsV3Contract] = useState<boolean>(false);
  const [nextOrderId, setNextOrderId] = useState<bigint>(1n);
  const [orders, setOrders] = useState<OnChainOrder[]>([]);
  const [balances, setBalances] = useState<TokenBalancesState>(INITIAL_BALANCES);
  const [isOperator, setIsOperator] = useState<boolean>(false);
  const [chainTimestampOffsetSec, setChainTimestampOffsetSec] = useState<number>(0);

  const [isLoadingChain, setIsLoadingChain] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [rpcError, setRpcError] = useState<string | null>(null);

  const [isMinting, setIsMinting] = useState<boolean>(false);
  const [isAuthorizing, setIsAuthorizing] = useState<boolean>(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [activeOperation, setActiveOperation] = useState<ActiveOperation | null>(null);
  const [decryptedOrders, setDecryptedOrders] = useState<Record<string, DecryptedOrderTerms>>({});

  const [probes, setProbes] = useState<ProbeLogEntry[]>(() =>
    mergeProbeLists(getVerifiedTestnetProbes(CONTRACTS.orders), loadStoredProbes()),
  );
  const [priceHistory, setPriceHistory] = useState<PricePoint[]>(() => loadStoredPriceHistory());
  const [settledPriceMap, setSettledPriceMap] = useState<Record<string, number>>(() =>
    getVerifiedTestnetSettledPrices(CONTRACTS.orders),
  );
  const [publicDemo, setPublicDemo] = useState<PublicDemoOrder>(() => loadStoredPublicDemo());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sdkWarmed, setSdkWarmed] = useState<boolean>(false);

  const logsLoadedRef = useRef<boolean>(false);
  const prevAddressRef = useRef<Address | null>(null);
  const blockTimestampCacheRef = useRef<Map<string, number>>(new Map());
  const publicDemoCustomizedRef = useRef<boolean>(hasStoredPublicDemo());

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Persist non-archive session and live RPC probe records
  useEffect(() => {
    saveStoredProbes(probes.filter((entry) => entry.source !== 'archive'));
  }, [probes]);

  useEffect(() => {
    saveStoredPriceHistory(priceHistory);
  }, [priceHistory]);

  useEffect(() => {
    if (publicDemoCustomizedRef.current) {
      saveStoredPublicDemo(publicDemo);
    }
  }, [publicDemo]);

  // Reset private decrypted caches when account changes
  useEffect(() => {
    const prev = prevAddressRef.current;
    if (prev?.toLowerCase() !== address?.toLowerCase()) {
      setBalances((curr) => ({
        ...curr,
        cBnbHandle: null,
        cUsdcHandle: null,
        cBnbClear: null,
        cUsdcClear: null,
        cBnbDecryptedAt: null,
        cUsdcDecryptedAt: null,
      }));
      setIsOperator(false);
      setDecryptedOrders({});
      prevAddressRef.current = address;
    }
  }, [address]);

  const mergeProbeEntries = useCallback((incoming: ProbeLogEntry[]) => {
    if (incoming.length === 0) return;
    setProbes((prev) => mergeProbeLists(prev, incoming));
  }, []);

  const loadRecentLogs = useCallback(async () => {
    try {
      const latestBlock = await publicClient.getBlockNumber();
      const chunkSize = 5_000n;
      const chunkCount = 4;
      const ranges: { fromBlock: bigint; toBlock: bigint }[] = [];
      for (let i = 0; i < chunkCount; i++) {
        const toBlock = latestBlock - BigInt(i) * chunkSize;
        if (toBlock <= 0n) break;
        const fromBlock = toBlock > chunkSize ? toBlock - chunkSize + 1n : 0n;
        ranges.push({ fromBlock, toBlock });
      }

      const [priceBatches, reqBatches, evalBatches, settledBatches] = await Promise.all([
        Promise.all(
          ranges.map((r) =>
            publicClient
              .getLogs({
                address: CONTRACTS.oracle,
                event: PRICE_UPDATED_EVENT,
                fromBlock: r.fromBlock,
                toBlock: r.toBlock,
              })
              .catch(() => []),
          ),
        ),
        Promise.all(
          ranges.map((r) =>
            publicClient
              .getLogs({
                address: CONTRACTS.orders,
                event: CHECK_REQUESTED_EVENT,
                fromBlock: r.fromBlock,
                toBlock: r.toBlock,
              })
              .catch(() => []),
          ),
        ),
        Promise.all(
          ranges.map((r) =>
            publicClient
              .getLogs({
                address: CONTRACTS.orders,
                event: CHECK_EVALUATED_EVENT,
                fromBlock: r.fromBlock,
                toBlock: r.toBlock,
              })
              .catch(() => []),
          ),
        ),
        Promise.all(
          ranges.map((r) =>
            publicClient
              .getLogs({
                address: CONTRACTS.orders,
                event: ORDER_SETTLED_EVENT,
                fromBlock: r.fromBlock,
                toBlock: r.toBlock,
              })
              .catch(() => []),
          ),
        ),
      ]);

      const priceLogs = priceBatches.flat();
      const reqLogs = reqBatches.flat();
      const evalLogs = evalBatches.flat();
      const settledLogs = settledBatches.flat();

      // Deduplicate & cache real on-chain block timestamps
      const blockNumbers = new Set<bigint>();
      for (const log of [...priceLogs, ...reqLogs, ...evalLogs, ...settledLogs]) {
        if (log.blockNumber !== null && log.blockNumber !== undefined) {
          blockNumbers.add(log.blockNumber);
        }
      }

      const missingBlocks = Array.from(blockNumbers).filter(
        (bn) => !blockTimestampCacheRef.current.has(bn.toString()),
      );
      if (missingBlocks.length > 0) {
        await Promise.all(
          missingBlocks.map(async (bn) => {
            try {
              const block = await publicClient.getBlock({ blockNumber: bn });
              blockTimestampCacheRef.current.set(bn.toString(), Number(block.timestamp) * 1000);
            } catch {
              // Leave uncached so a later sync can retry
            }
          }),
        );
      }

      const resolveBlockTimeMs = (blockNumber: bigint | null | undefined): number | null => {
        if (blockNumber === null || blockNumber === undefined) return null;
        return blockTimestampCacheRef.current.get(blockNumber.toString()) ?? null;
      };

      if (priceLogs.length > 0) {
        const recent = priceLogs.slice(-24);
        const mapped: PricePoint[] = recent.map((log) => {
          const price = log.args.newPrice ?? 0n;
          const realTs = resolveBlockTimeMs(log.blockNumber);
          return {
            priceUsd: scaledToNumber(price),
            timestamp: realTs ?? Date.now(),
            label: 'On-chain update',
            txHash: log.transactionHash ?? undefined,
          };
        });
        setPriceHistory((prev) => {
          const byKey = new Map<string, PricePoint>();
          for (const pt of prev) {
            const key = pt.txHash ? `tx:${pt.txHash.toLowerCase()}` : `t:${pt.timestamp}:${pt.priceUsd}`;
            byKey.set(key, pt);
          }
          for (const pt of mapped) {
            const key = pt.txHash ? `tx:${pt.txHash.toLowerCase()}` : `t:${pt.timestamp}:${pt.priceUsd}`;
            byKey.set(key, pt);
          }
          return Array.from(byKey.values())
            .sort((a, b) => a.timestamp - b.timestamp)
            .slice(-48);
        });
      }

      const combined = new Map<string, ProbeLogEntry>();
      const nextSettledPrices: Record<string, number> = {};

      for (const log of reqLogs) {
        const orderId = (log.args.orderId ?? 0n).toString();
        const checkId = (log.args.checkId ?? 0n).toString();
        const snap = scaledToNumber(log.args.snapshotPrice ?? 0n);
        const key = `${orderId}-${checkId}`;
        const realTs = resolveBlockTimeMs(log.blockNumber);
        const blockNum = log.blockNumber !== null && log.blockNumber !== undefined ? Number(log.blockNumber) : undefined;
        combined.set(key, {
          id: key,
          orderId,
          checkId,
          snapshotPriceUsd: snap,
          outcome: 'pending',
          timestamp: realTs ?? Date.now(),
          blockNumber: blockNum,
          checkTxHash: log.transactionHash ?? undefined,
          triggeredHandle: log.args.triggeredHandle,
          simulatedHunterCostUsd: 0,
          source: 'onchain',
        });
      }

      for (const log of evalLogs) {
        const orderId = (log.args.orderId ?? 0n).toString();
        const checkId = (log.args.checkId ?? 0n).toString();
        const snap = scaledToNumber(log.args.snapshotPrice ?? 0n);
        const triggered = Boolean(log.args.triggered);
        const key = `${orderId}-${checkId}`;
        const prev = combined.get(key);
        const evalTs = resolveBlockTimeMs(log.blockNumber);
        const blockNum = log.blockNumber !== null && log.blockNumber !== undefined ? Number(log.blockNumber) : prev?.blockNumber;
        combined.set(key, {
          id: key,
          orderId,
          checkId,
          snapshotPriceUsd: snap,
          outcome: triggered ? 'true' : 'false',
          timestamp: evalTs ?? prev?.timestamp ?? Date.now(),
          blockNumber: blockNum,
          checkTxHash: prev?.checkTxHash,
          finalizeTxHash: log.transactionHash ?? undefined,
          triggeredHandle: prev?.triggeredHandle,
          simulatedHunterCostUsd: triggered ? 0 : simulateHunterProbeCost(snap, 600),
          source: 'onchain',
        });
      }

      for (const log of settledLogs) {
        const orderId = (log.args.orderId ?? 0n).toString();
        const checkId = (log.args.checkId ?? 0n).toString();
        const execPrice = scaledToNumber(log.args.executionPrice ?? 0n);
        nextSettledPrices[orderId] = execPrice;
        const key = `${orderId}-${checkId}`;
        const prev = combined.get(key);
        const settleTs = resolveBlockTimeMs(log.blockNumber);
        const blockNum = log.blockNumber !== null && log.blockNumber !== undefined ? Number(log.blockNumber) : prev?.blockNumber;
        combined.set(key, {
          id: key,
          orderId,
          checkId,
          snapshotPriceUsd: prev?.snapshotPriceUsd ?? execPrice,
          outcome: 'true',
          timestamp: settleTs ?? prev?.timestamp ?? Date.now(),
          blockNumber: blockNum,
          checkTxHash: prev?.checkTxHash,
          finalizeTxHash: log.transactionHash ?? prev?.finalizeTxHash,
          triggeredHandle: prev?.triggeredHandle,
          simulatedHunterCostUsd: 0,
          source: 'onchain',
        });
      }

      if (Object.keys(nextSettledPrices).length > 0) {
        setSettledPriceMap((prev) => ({ ...prev, ...nextSettledPrices }));
      }

      if (combined.size > 0) {
        mergeProbeEntries(Array.from(combined.values()));
      }
    } catch {
      // Public RPC nodes occasionally reject wide eth_getLogs queries; degrade gracefully
    }
  }, [mergeProbeEntries]);

  const refreshChainState = useCallback(
    async (silent = false) => {
      if (!silent) setIsRefreshing(true);
      try {
        // Read live Chainlink BNB/USD feed (adapter first, then direct AggregatorV3 fallback)
        const readLiveFeed = async (): Promise<{ priceRaw: bigint; state: ChainlinkFeedState }> => {
          try {
            const [price, updatedAt, roundId] = await publicClient.readContract({
              address: CONTRACTS.oracle,
              abi: CHAINLINK_ORACLE_ABI,
              functionName: 'getPriceWithMetadata',
            });
            return {
              priceRaw: price,
              state: {
                priceUsd: scaledToNumber(price),
                updatedAtSec: Number(updatedAt),
                roundId: roundId.toString(),
                description: 'BNB / USD',
                sourceAddress: CONTRACTS.oracle,
                isAdapter: true,
              },
            };
          } catch {
            const [decimals, description, roundData] = await Promise.all([
              publicClient.readContract({
                address: CHAINLINK_BNB_USD_FEED,
                abi: CHAINLINK_AGGREGATOR_ABI,
                functionName: 'decimals',
              }),
              publicClient
                .readContract({
                  address: CHAINLINK_BNB_USD_FEED,
                  abi: CHAINLINK_AGGREGATOR_ABI,
                  functionName: 'description',
                })
                .catch(() => 'BNB / USD'),
              publicClient.readContract({
                address: CHAINLINK_BNB_USD_FEED,
                abi: CHAINLINK_AGGREGATOR_ABI,
                functionName: 'latestRoundData',
              }),
            ]);
            const [roundId, answer, , updatedAt] = roundData;
            const dec = Number(decimals);
            const unsigned = answer > 0n ? answer : 0n;
            const normalized =
              dec > 6
                ? unsigned / 10n ** BigInt(dec - 6)
                : dec < 6
                  ? unsigned * 10n ** BigInt(6 - dec)
                  : unsigned;
            return {
              priceRaw: normalized,
              state: {
                priceUsd: scaledToNumber(normalized),
                updatedAtSec: Number(updatedAt),
                roundId: roundId.toString(),
                description,
                sourceAddress: CHAINLINK_BNB_USD_FEED,
                isAdapter: false,
              },
            };
          }
        };

        const [feedRes, nextIdRes, ttlRes, cooldownRes, vaultHandleRes, latestBlock] =
          await Promise.all([
            readLiveFeed(),
            publicClient.readContract({
              address: CONTRACTS.orders,
              abi: SHIELDED_ORDERS_ABI,
              functionName: 'nextOrderId',
            }),
            publicClient
              .readContract({
                address: CONTRACTS.orders,
                abi: SHIELDED_ORDERS_ABI,
                functionName: 'CHECK_TTL',
              })
              .catch(() => BigInt(CHECK_TTL_SECONDS)),
            publicClient
              .readContract({
                address: CONTRACTS.orders,
                abi: SHIELDED_ORDERS_ABI,
                functionName: 'CHECK_COOLDOWN',
              })
              .then((val) => ({ ok: true as const, val }))
              .catch(() => ({ ok: false as const, val: BigInt(CHECK_COOLDOWN_SECONDS) })),
            publicClient
              .readContract({
                address: CONTRACTS.cUSDC,
                abi: CONFIDENTIAL_TOKEN_ABI,
                functionName: 'confidentialBalanceOf',
                args: [CONTRACTS.orders],
              })
              .catch(() => ZERO_HANDLE),
            publicClient.getBlock().catch(() => null),
          ]);

        const priceVal = feedRes.priceRaw;
        const nextIdVal = nextIdRes as bigint;
        const detectedV3 = cooldownRes.ok;
        setOraclePriceRaw(priceVal);
        setChainlinkFeed(feedRes.state);
        setNextOrderId(nextIdVal);
        setCheckTtlSeconds(Number(ttlRes));
        setCheckCooldownSeconds(Number(cooldownRes.val));
        setIsV3Contract(detectedV3);

        if (latestBlock) {
          const offset = Number(latestBlock.timestamp) - Math.floor(Date.now() / 1000);
          setChainTimestampOffsetSec(offset);
        }

        const priceUsd = scaledToNumber(priceVal);
        setPublicDemo((prev) => {
          if (!prev.isStopLoss) return prev;
          const dynamicDefault = computeDefaultPublicStopUsd(priceUsd);
          // Fresh browsers track ~10% below live Chainlink price; returning browsers with stale
          // Stop-Loss values >= live spot (e.g. legacy $550) are automatically sanitized.
          if (
            (!publicDemoCustomizedRef.current &&
              Math.abs(prev.triggerPriceUsd - dynamicDefault) > 0.001) ||
            prev.triggerPriceUsd >= priceUsd
          ) {
            return {
              ...prev,
              triggerPriceUsd: dynamicDefault,
              hunted: false,
              huntedAtPriceUsd: undefined,
              hunterSpentUsd: undefined,
              hunterSlippageUsd: undefined,
              huntedAt: undefined,
            };
          }
          return prev;
        });
        setPriceHistory((prev) => {
          const last = prev[prev.length - 1];
          if (!last || Math.abs(last.priceUsd - priceUsd) > 0.0001) {
            return [
              ...prev,
              { priceUsd, timestamp: Date.now(), label: last ? 'Chainlink tick' : 'Chainlink live' },
            ].slice(-48);
          }
          return prev;
        });

        // Read all existing orders (v3 6-field tuple with graceful v2 fallback)
        const total = nextIdVal > 1n ? Number(nextIdVal - 1n) : 0;
        const startId = Math.max(1, total - 49);
        const ids: bigint[] = [];
        for (let i = total; i >= startId; i--) {
          ids.push(BigInt(i));
        }

        if (ids.length > 0) {
          const fetchedOrders = await Promise.all(
            ids.map(async (id): Promise<OnChainOrder | null> => {
              try {
                if (detectedV3) {
                  const [orderTuple, pendingTuple] = await Promise.all([
                    publicClient.readContract({
                      address: CONTRACTS.orders,
                      abi: SHIELDED_ORDERS_ABI,
                      functionName: 'orders',
                      args: [id],
                    }),
                    publicClient.readContract({
                      address: CONTRACTS.orders,
                      abi: SHIELDED_ORDERS_ABI,
                      functionName: 'pendingChecks',
                      args: [id],
                    }),
                  ]);
                  const [
                    trader,
                    amountHandle,
                    triggerPriceHandle,
                    limitPriceHandle,
                    isStopLossHandle,
                    status,
                  ] = orderTuple;
                  const [
                    checkId,
                    snapshotPrice,
                    expiresAt,
                    triggeredHandle,
                    active,
                    cooldownUntil,
                  ] = pendingTuple;
                  return {
                    id,
                    trader,
                    amountHandle,
                    triggerPriceHandle,
                    limitPriceHandle,
                    isStopLossHandle,
                    status: Number(status) as OrderStatus,
                    pendingCheck: {
                      checkId,
                      snapshotPrice,
                      expiresAt,
                      triggeredHandle,
                      active,
                      cooldownUntil,
                    },
                  };
                }

                const [orderTuple, pendingTuple] = await Promise.all([
                  publicClient.readContract({
                    address: CONTRACTS.orders,
                    abi: SHIELDED_ORDERS_V2_READ_ABI,
                    functionName: 'orders',
                    args: [id],
                  }),
                  publicClient.readContract({
                    address: CONTRACTS.orders,
                    abi: SHIELDED_ORDERS_V2_READ_ABI,
                    functionName: 'pendingChecks',
                    args: [id],
                  }),
                ]);
                const [trader, amountHandle, triggerPriceHandle, isStopLossHandle, status] =
                  orderTuple;
                const [checkId, snapshotPrice, expiresAt, triggeredHandle, active] = pendingTuple;
                return {
                  id,
                  trader,
                  amountHandle,
                  triggerPriceHandle,
                  limitPriceHandle: null,
                  isStopLossHandle,
                  status: Number(status) as OrderStatus,
                  pendingCheck: {
                    checkId,
                    snapshotPrice,
                    expiresAt,
                    triggeredHandle,
                    active,
                    cooldownUntil: 0n,
                  },
                };
              } catch {
                return null;
              }
            }),
          );
          setOrders(fetchedOrders.filter((o): o is OnChainOrder => o !== null && o.status !== 0));
        } else {
          setOrders([]);
        }

        // Connected wallet token handles and operator status
        if (address) {
          const [cBnbHandle, cUsdcHandle, opStatus] = await Promise.all([
            publicClient
              .readContract({
                address: CONTRACTS.cBNB,
                abi: CONFIDENTIAL_TOKEN_ABI,
                functionName: 'confidentialBalanceOf',
                args: [address],
              })
              .catch(() => ZERO_HANDLE),
            publicClient
              .readContract({
                address: CONTRACTS.cUSDC,
                abi: CONFIDENTIAL_TOKEN_ABI,
                functionName: 'confidentialBalanceOf',
                args: [address],
              })
              .catch(() => ZERO_HANDLE),
            publicClient
              .readContract({
                address: CONTRACTS.cBNB,
                abi: CONFIDENTIAL_TOKEN_ABI,
                functionName: 'isOperator',
                args: [address, CONTRACTS.orders],
              })
              .catch(() => false),
          ]);

          setIsOperator(Boolean(opStatus));
          setBalances((prev) => ({
            cBnbHandle: cBnbHandle as Hex,
            cUsdcHandle: cUsdcHandle as Hex,
            cBnbClear: prev.cBnbHandle === cBnbHandle ? prev.cBnbClear : null,
            cUsdcClear: prev.cUsdcHandle === cUsdcHandle ? prev.cUsdcClear : null,
            cBnbDecryptedAt: prev.cBnbHandle === cBnbHandle ? prev.cBnbDecryptedAt : null,
            cUsdcDecryptedAt: prev.cUsdcHandle === cUsdcHandle ? prev.cUsdcDecryptedAt : null,
            vaultCUsdcHandle: vaultHandleRes as Hex,
          }));
        } else {
          setBalances((prev) => ({
            ...prev,
            vaultCUsdcHandle: vaultHandleRes as Hex,
          }));
        }

        setRpcError(null);
        setLastSyncedAt(Date.now());
        if (!logsLoadedRef.current) {
          logsLoadedRef.current = true;
          void loadRecentLogs();
        }
      } catch (err) {
        setRpcError(friendlyErrorMessage(err));
      } finally {
        setIsLoadingChain(false);
        setIsRefreshing(false);
      }
    },
    [address, loadRecentLogs],
  );

  useEffect(() => {
    void refreshChainState(false);
    const id = window.setInterval(() => {
      void refreshChainState(true);
    }, 10_000);
    return () => window.clearInterval(id);
  }, [refreshChainState]);

  const updateStep = useCallback(
    (stepId: string, patch: Partial<ProgressStep>, extra?: Partial<ActiveOperation>) => {
      setActiveOperation((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          ...extra,
          steps: prev.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
        };
      });
    },
    [],
  );

  const dismissOperation = useCallback(() => {
    setActiveOperation(null);
  }, []);

  const requireReadyWallet = useCallback(() => {
    if (!address || !walletClient) {
      throw new Error('Connect a wallet first.');
    }
    if (isWrongChain) {
      throw new Error('Please switch your wallet to BNB Smart Chain Testnet (Chain ID 97).');
    }
    return { address, walletClient };
  }, [address, walletClient, isWrongChain]);

  // 1) Faucet mint test cBNB
  const faucetMint = useCallback(
    async (amountCbnb: number) => {
      setIsMinting(true);
      try {
        const { address: account, walletClient: wc } = requireReadyWallet();
        const scaled = BigInt(Math.round(amountCbnb * Number(SCALE)));
        const hash = await wc.writeContract({
          address: CONTRACTS.cBNB,
          abi: CONFIDENTIAL_TOKEN_ABI,
          functionName: 'faucetMint',
          args: [account, scaled],
          account,
          chain: BSC_TESTNET_CHAIN,
        });
        pushToast({
          tone: 'info',
          title: 'Mint transaction sent',
          detail: `Waiting for ${amountCbnb} cBNB confirmation on BSC Testnet.`,
          txHash: hash,
        });
        await publicClient.waitForTransactionReceipt({ hash });
        pushToast({
          tone: 'success',
          title: `Minted ${amountCbnb} test cBNB`,
          detail: 'Balance handle updated. Decrypt locally to verify the new amount.',
          txHash: hash,
        });
        await Promise.all([refreshChainState(true), onRefreshNativeBalance(account)]);
        return hash;
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Faucet mint failed',
          detail: friendlyErrorMessage(err),
        });
        throw err;
      } finally {
        setIsMinting(false);
      }
    },
    [requireReadyWallet, pushToast, refreshChainState, onRefreshNativeBalance],
  );

  // 2) Authorize ShieldedTriggerOrders as operator on cBNB
  const authorizeOperator = useCallback(
    async (days = 30) => {
      setIsAuthorizing(true);
      try {
        const { address: account, walletClient: wc } = requireReadyWallet();
        const block = await publicClient.getBlock();
        const until = Number(block.timestamp) + days * 86_400;
        const hash = await wc.writeContract({
          address: CONTRACTS.cBNB,
          abi: CONFIDENTIAL_TOKEN_ABI,
          functionName: 'setOperator',
          args: [CONTRACTS.orders, until],
          account,
          chain: BSC_TESTNET_CHAIN,
        });
        pushToast({
          tone: 'info',
          title: 'Operator approval sent',
          detail: 'Confirming permission on cBNB contract.',
          txHash: hash,
        });
        await publicClient.waitForTransactionReceipt({ hash });
        setIsOperator(true);
        pushToast({
          tone: 'success',
          title: 'Contract authorized',
          detail: `ShieldedTriggerOrders can transfer cBNB for ${days} days.`,
          txHash: hash,
        });
        await Promise.all([refreshChainState(true), onRefreshNativeBalance(account)]);
        return hash;
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Operator approval failed',
          detail: friendlyErrorMessage(err),
        });
        throw err;
      } finally {
        setIsAuthorizing(false);
      }
    },
    [requireReadyWallet, pushToast, refreshChainState, onRefreshNativeBalance],
  );

  // 3) Locally decrypt cBNB and cUSDCMock handles via EIP-712 permit
  const decryptBalances = useCallback(async () => {
    const { address: account, walletClient: wc } = requireReadyWallet();
    const items: { encryptedValue: Hex; contractAddress: Address }[] = [];
    const cBnbHandle = balances.cBnbHandle;
    const cUsdcHandle = balances.cUsdcHandle;

    if (cBnbHandle && cBnbHandle !== ZERO_HANDLE) {
      items.push({ encryptedValue: cBnbHandle, contractAddress: CONTRACTS.cBNB });
    }
    if (cUsdcHandle && cUsdcHandle !== ZERO_HANDLE) {
      items.push({ encryptedValue: cUsdcHandle, contractAddress: CONTRACTS.cUSDC });
    }

    if (items.length === 0) {
      const now = Date.now();
      setBalances((prev) => ({
        ...prev,
        cBnbClear: cBnbHandle === ZERO_HANDLE ? 0n : prev.cBnbClear,
        cUsdcClear: cUsdcHandle === ZERO_HANDLE ? 0n : prev.cUsdcClear,
        cBnbDecryptedAt: cBnbHandle === ZERO_HANDLE ? now : prev.cBnbDecryptedAt,
        cUsdcDecryptedAt: cUsdcHandle === ZERO_HANDLE ? now : prev.cUsdcDecryptedAt,
      }));
      pushToast({
        tone: 'info',
        title: 'Zero balance handles',
        detail: 'Both token handles are uninitialized (0x00...00), meaning 0.00 balance.',
      });
      return;
    }

    const startedAt = Date.now();
    setActiveOperation({
      kind: 'decryptBalances',
      title: 'Decrypting confidential balances',
      subtitle: 'Private EIP-712 permit flow via Zama KMS (stays local in your browser)',
      startedAt,
      steps: [
        {
          id: 'permit',
          label: 'Authorize EIP-712 decryption permit',
          detail: 'Sign once in wallet to prove ownership of your handles (reused by SDK)',
          state: 'active',
        },
        {
          id: 'decrypt',
          label: 'Re-encrypt & decrypt locally',
          detail: 'Zama KMS re-encrypts balances to your session keypair',
          state: 'idle',
        },
      ],
    });

    try {
      const sdk = getZamaSdk({ walletClient: wc, account, ethereum });
      const t0 = Date.now();
      const result = await sdk.decryption.decryptValues(items);
      setSdkWarmed(true);
      const elapsed = Date.now() - t0;

      updateStep('permit', { state: 'done', detail: 'Permit verified' });
      updateStep('decrypt', {
        state: 'done',
        detail: 'Balances decrypted in browser memory',
        durationMs: elapsed,
      });

      const now = Date.now();
      setBalances((prev) => {
        const nextBnb =
          cBnbHandle === ZERO_HANDLE
            ? 0n
            : cBnbHandle
              ? toClearBigInt(findDecryptedValue(result, cBnbHandle))
              : prev.cBnbClear;
        const nextUsdc =
          cUsdcHandle === ZERO_HANDLE
            ? 0n
            : cUsdcHandle
              ? toClearBigInt(findDecryptedValue(result, cUsdcHandle))
              : prev.cUsdcClear;
        return {
          ...prev,
          cBnbClear: nextBnb,
          cUsdcClear: nextUsdc,
          cBnbDecryptedAt: nextBnb !== null ? now : prev.cBnbDecryptedAt,
          cUsdcDecryptedAt: nextUsdc !== null ? now : prev.cUsdcDecryptedAt,
        };
      });
      setActiveOperation((prev) => (prev ? { ...prev, finishedAt: Date.now() } : null));
      pushToast({
        tone: 'success',
        title: 'Balances decrypted locally',
        detail: `Private values resolved in ${(elapsed / 1000).toFixed(1)}s. Nothing leaked on-chain.`,
      });
    } catch (err) {
      const message = friendlyErrorMessage(err);
      updateStep('permit', { state: 'error', detail: message }, { error: message, finishedAt: Date.now() });
      pushToast({ tone: 'error', title: 'Balance decryption failed', detail: message });
      throw err;
    }
  }, [requireReadyWallet, balances.cBnbHandle, balances.cUsdcHandle, ethereum, pushToast, updateStep]);

  // 5) Owner-only decrypt of an individual order's encrypted terms
  const decryptOwnOrder = useCallback(
    async (order: OnChainOrder) => {
      const { address: account, walletClient: wc } = requireReadyWallet();
      if (order.trader.toLowerCase() !== account.toLowerCase()) {
        throw new Error('Only the order creator can decrypt these order parameters.');
      }

      const startedAt = Date.now();
      setActiveOperation({
        kind: 'decryptOrder',
        orderId: order.id.toString(),
        title: `Decrypting Order #${order.id.toString()}`,
        subtitle: 'Owner ACL decryption for amount, trigger price, and order direction',
        startedAt,
        steps: [
          {
            id: 'kms',
            label: 'Verify ACL & decrypt order terms',
            detail: 'Uses EIP-712 permit to read your private ciphertext handles',
            state: 'active',
          },
        ],
      });

      try {
        const sdk = getZamaSdk({ walletClient: wc, account, ethereum });
        const t0 = Date.now();
        const decryptList: { encryptedValue: Hex; contractAddress: Address }[] = [
          { encryptedValue: order.amountHandle, contractAddress: CONTRACTS.orders },
          { encryptedValue: order.triggerPriceHandle, contractAddress: CONTRACTS.orders },
        ];
        if (order.limitPriceHandle) {
          decryptList.push({
            encryptedValue: order.limitPriceHandle,
            contractAddress: CONTRACTS.orders,
          });
        }
        decryptList.push({
          encryptedValue: order.isStopLossHandle,
          contractAddress: CONTRACTS.orders,
        });

        const res = await sdk.decryption.decryptValues(decryptList);
        setSdkWarmed(true);
        const elapsed = Date.now() - t0;

        const terms: DecryptedOrderTerms = {
          amount: toClearBigInt(findDecryptedValue(res, order.amountHandle)),
          triggerPrice: toClearBigInt(findDecryptedValue(res, order.triggerPriceHandle)),
          limitPrice: order.limitPriceHandle
            ? toClearBigInt(findDecryptedValue(res, order.limitPriceHandle))
            : null,
          isStopLoss: toClearBool(findDecryptedValue(res, order.isStopLossHandle)),
          decryptedAt: Date.now(),
        };
        setDecryptedOrders((prev) => ({ ...prev, [order.id.toString()]: terms }));
        updateStep(
          'kms',
          { state: 'done', detail: 'Order terms decrypted locally', durationMs: elapsed },
          { finishedAt: Date.now() },
        );
        pushToast({
          tone: 'success',
          title: `Order #${order.id.toString()} decrypted`,
          detail: 'Visible only in your browser session.',
        });
        return terms;
      } catch (err) {
        const message = friendlyErrorMessage(err);
        updateStep('kms', { state: 'error', detail: message }, { error: message, finishedAt: Date.now() });
        pushToast({ tone: 'error', title: 'Order decryption failed', detail: message });
        throw err;
      }
    },
    [requireReadyWallet, ethereum, pushToast, updateStep],
  );

  // 6) Create shielded order (encrypt via @zama-fhe/sdk + v3 createOrder with limitPrice)
  const createOrder = useCallback(
    async (params: {
      amountScaled: bigint;
      triggerPriceScaled: bigint;
      limitPriceScaled: bigint;
      isStopLoss: boolean;
      mirrorInPublicSim: boolean;
    }) => {
      const { address: account, walletClient: wc } = requireReadyWallet();
      if (!isV3Contract) {
        const msg =
          'Connected ShieldedTriggerOrders contract does not support Stop-Limit orders (missing limitPrice). Update VITE_ORDERS_ADDRESS to a compatible deployment.';
        pushToast({ tone: 'warning', title: 'Stop-Limit contract required', detail: msg });
        throw new Error(msg);
      }
      const startedAt = Date.now();

      setActiveOperation({
        kind: 'createOrder',
        title: 'Creating shielded trigger order',
        subtitle: 'Encrypting size, trigger, limit floor, and direction with FHEVM before submission',
        startedAt,
        steps: [
          {
            id: 'encrypt',
            label: 'Encrypt order & generate ZK input proof',
            detail: sdkWarmed
              ? 'Offloaded Web Worker (typical ~12 to 18s on BSC Testnet)'
              : 'Loading TFHE WASM + public key & encrypting (first run may take longer)',
            state: 'active',
          },
          {
            id: 'submit',
            label: 'Submit createOrder transaction',
            detail: 'Approve in your wallet to lock encrypted cBNB collateral',
            state: 'idle',
          },
          {
            id: 'confirm',
            label: 'Confirm on BSC Testnet',
            detail: 'Waiting for block inclusion and OrderCreated event',
            state: 'idle',
          },
        ],
      });

      try {
        const sdk = getZamaSdk({ walletClient: wc, account, ethereum });
        const tEnc0 = Date.now();
        const encrypted = await sdk.encrypt({
          values: [
            { type: 'euint64', value: params.amountScaled },
            { type: 'euint64', value: params.triggerPriceScaled },
            { type: 'euint64', value: params.limitPriceScaled },
            { type: 'ebool', value: params.isStopLoss },
          ],
          contractAddress: CONTRACTS.orders,
          userAddress: account,
        });
        setSdkWarmed(true);
        const encMs = Date.now() - tEnc0;
        updateStep('encrypt', {
          state: 'done',
          detail: 'Ciphertexts and ZK proof generated',
          durationMs: encMs,
        });
        updateStep('submit', { state: 'active' });

        const hash = await wc.writeContract({
          address: CONTRACTS.orders,
          abi: SHIELDED_ORDERS_ABI,
          functionName: 'createOrder',
          args: [
            encrypted.encryptedValues[0],
            encrypted.encryptedValues[1],
            encrypted.encryptedValues[2],
            encrypted.encryptedValues[3],
            encrypted.inputProof,
          ],
          account,
          chain: BSC_TESTNET_CHAIN,
        });
        updateStep('submit', { state: 'done', detail: 'Transaction signed', txHash: hash });
        updateStep('confirm', { state: 'active', txHash: hash });

        const tConfirm0 = Date.now();
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        let createdOrderId: bigint | null = null;
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== CONTRACTS.orders.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: SHIELDED_ORDERS_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === 'OrderCreated') {
              createdOrderId = decoded.args.orderId;
            }
          } catch {
            // Skip unrelated logs
          }
        }
        const confirmMs = Date.now() - tConfirm0;
        const orderIdStr = createdOrderId?.toString();

        if (params.mirrorInPublicSim) {
          publicDemoCustomizedRef.current = true;
          setPublicDemo({
            amountCbnb: scaledToNumber(params.amountScaled),
            triggerPriceUsd: scaledToNumber(params.triggerPriceScaled),
            isStopLoss: params.isStopLoss,
            hunted: false,
          });
        }

        if (orderIdStr) {
          setDecryptedOrders((prev) => ({
            ...prev,
            [orderIdStr]: {
              amount: params.amountScaled,
              triggerPrice: params.triggerPriceScaled,
              limitPrice: params.limitPriceScaled,
              isStopLoss: params.isStopLoss,
              decryptedAt: Date.now(),
            },
          }));
        }

        updateStep(
          'confirm',
          {
            state: 'done',
            detail: orderIdStr ? `Order #${orderIdStr} is now live on-chain` : 'Order confirmed',
            durationMs: confirmMs,
            txHash: hash,
          },
          { finishedAt: Date.now(), orderId: orderIdStr },
        );

        pushToast({
          tone: 'success',
          title: orderIdStr ? `Shielded Order #${orderIdStr} created` : 'Shielded order created',
          detail: `Encrypted in ${(encMs / 1000).toFixed(1)}s. Only ciphertext handles are visible on-chain.`,
          txHash: hash,
        });

        await Promise.all([refreshChainState(true), onRefreshNativeBalance(account)]);
        return { orderId: createdOrderId, txHash: hash };
      } catch (err) {
        const message = friendlyErrorMessage(err);
        setActiveOperation((prev) => {
          if (!prev) return null;
          return {
            ...prev,
            error: message,
            finishedAt: Date.now(),
            steps: prev.steps.map((s) =>
              s.state === 'active' ? { ...s, state: 'error', detail: message } : s,
            ),
          };
        });
        pushToast({ tone: 'error', title: 'Order creation failed', detail: message });
        throw err;
      }
    },
    [
      requireReadyWallet,
      isV3Contract,
      sdkWarmed,
      ethereum,
      updateStep,
      pushToast,
      refreshChainState,
      onRefreshNativeBalance,
    ],
  );

  // Shared helper: KMS publicDecrypt + finalizeCheck
  const executeDecryptAndFinalize = useCallback(
    async (params: {
      orderId: bigint;
      checkId: bigint;
      snapshotPrice: bigint;
      triggeredHandle: Hex;
      checkTxHash?: Hex;
      account: Address;
      wc: WalletClient;
    }) => {
      const sdk = getZamaSdk({ walletClient: params.wc, account: params.account, ethereum });
      const snapUsd = scaledToNumber(params.snapshotPrice);
      const refUsd = oraclePriceRaw ? scaledToNumber(oraclePriceRaw) : snapUsd;

      updateStep('kms', { state: 'active' });
      const tDec0 = Date.now();
      const pubDec = await sdk.decryption.decryptPublicValues([params.triggeredHandle]);
      const decMs = Date.now() - tDec0;
      const rawTriggered = findDecryptedValue(pubDec.clearValues, params.triggeredHandle);
      const triggered = toClearBool(rawTriggered);

      updateStep('kms', {
        state: 'done',
        detail: `KMS returned triggered: ${triggered ? 'true' : 'false'}`,
        durationMs: decMs,
      });
      updateStep('finalize', { state: 'active' });

      const tFin0 = Date.now();
      const finalizeHash = await params.wc.writeContract({
        address: CONTRACTS.orders,
        abi: SHIELDED_ORDERS_ABI,
        functionName: 'finalizeCheck',
        args: [params.orderId, params.checkId, triggered, pubDec.decryptionProof],
        account: params.account,
        chain: BSC_TESTNET_CHAIN,
      });
      await publicClient.waitForTransactionReceipt({ hash: finalizeHash });
      const finMs = Date.now() - tFin0;

      updateStep(
        'finalize',
        {
          state: 'done',
          detail: triggered
            ? 'Verified on-chain and settled in cUSDCMock'
            : 'Verified on-chain: order stays OPEN',
          durationMs: finMs,
          txHash: finalizeHash,
        },
        { finishedAt: Date.now() },
      );

      const probeEntry: ProbeLogEntry = {
        id: `${params.orderId.toString()}-${params.checkId.toString()}`,
        orderId: params.orderId.toString(),
        checkId: params.checkId.toString(),
        snapshotPriceUsd: snapUsd,
        outcome: triggered ? 'true' : 'false',
        timestamp: Date.now(),
        checkTxHash: params.checkTxHash,
        finalizeTxHash: finalizeHash,
        decryptLatencyMs: decMs,
        triggeredHandle: params.triggeredHandle,
        simulatedHunterCostUsd: triggered ? 0 : simulateHunterProbeCost(snapUsd, refUsd),
        source: 'session',
      };
      mergeProbeEntries([probeEntry]);

      pushToast({
        tone: triggered ? 'success' : 'warning',
        title: triggered
          ? `Order #${params.orderId.toString()} triggered & settled`
          : `Probe returned triggered: false`,
        detail: triggered
          ? `Settled at $${snapUsd.toFixed(2)} oracle snapshot. KMS latency ${(decMs / 1000).toFixed(1)}s.`
          : `At $${snapUsd.toFixed(2)}, trigger was not crossed. Order remains open.`,
        txHash: finalizeHash,
      });

      await Promise.all([refreshChainState(true), onRefreshNativeBalance(params.account)]);
      return { triggered, decMs, finalizeHash, snapshotPriceUsd: snapUsd };
    },
    [
      ethereum,
      oraclePriceRaw,
      updateStep,
      mergeProbeEntries,
      pushToast,
      refreshChainState,
      onRefreshNativeBalance,
    ],
  );

  // 7) Run full checkOrder -> publicDecrypt -> finalizeCheck
  const runCheck = useCallback(
    async (orderId: bigint) => {
      const { address: account, walletClient: wc } = requireReadyWallet();
      const startedAt = Date.now();
      const orderIdStr = orderId.toString();

      setActiveOperation({
        kind: 'checkOrder',
        orderId: orderIdStr,
        title: `Probing Order #${orderIdStr}`,
        subtitle: 'Homomorphic trigger evaluation, KMS publicDecrypt, and on-chain verification',
        startedAt,
        steps: [
          {
            id: 'check',
            label: 'Request homomorphic check (checkOrder)',
            detail: 'Evaluates encrypted trigger condition against current oracle snapshot',
            state: 'active',
          },
          {
            id: 'kms',
            label: 'Fetch KMS boolean proof (publicDecrypt)',
            detail: 'Only triggered: true/false is decrypted (typical ~10 to 12s)',
            state: 'idle',
          },
          {
            id: 'finalize',
            label: 'Verify signature & finalize (finalizeCheck)',
            detail: 'Checks FHE.checkSignatures on-chain and settles if triggered',
            state: 'idle',
          },
        ],
      });

      try {
        const tCheck0 = Date.now();
        const checkHash = await wc.writeContract({
          address: CONTRACTS.orders,
          abi: SHIELDED_ORDERS_ABI,
          functionName: 'checkOrder',
          args: [orderId],
          account,
          chain: BSC_TESTNET_CHAIN,
        });
        const checkReceipt = await publicClient.waitForTransactionReceipt({ hash: checkHash });
        const checkMs = Date.now() - tCheck0;

        let checkId: bigint = 0n;
        let snapshotPrice: bigint = oraclePriceRaw ?? 0n;
        let triggeredHandle: Hex = ZERO_HANDLE;

        for (const log of checkReceipt.logs) {
          if (log.address.toLowerCase() !== CONTRACTS.orders.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: SHIELDED_ORDERS_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === 'CheckRequested') {
              checkId = decoded.args.checkId;
              snapshotPrice = decoded.args.snapshotPrice;
              triggeredHandle = decoded.args.triggeredHandle;
            }
          } catch {
            // Skip unrelated log
          }
        }

        if (checkId === 0n || triggeredHandle === ZERO_HANDLE) {
          const pending = await publicClient.readContract({
            address: CONTRACTS.orders,
            abi: SHIELDED_ORDERS_ABI,
            functionName: 'pendingChecks',
            args: [orderId],
          });
          checkId = pending[0];
          snapshotPrice = pending[1];
          triggeredHandle = pending[3];
        }

        mergeProbeEntries([
          {
            id: `${orderIdStr}-${checkId.toString()}`,
            orderId: orderIdStr,
            checkId: checkId.toString(),
            snapshotPriceUsd: scaledToNumber(snapshotPrice),
            outcome: 'pending',
            timestamp: Date.now(),
            checkTxHash: checkHash,
            triggeredHandle,
            simulatedHunterCostUsd: 0,
            source: 'session',
          },
        ]);

        updateStep('check', {
          state: 'done',
          detail: `Check #${checkId.toString()} snapshotted at $${scaledToNumber(snapshotPrice).toFixed(2)}`,
          durationMs: checkMs,
          txHash: checkHash,
        });

        await refreshChainState(true);

        return await executeDecryptAndFinalize({
          orderId,
          checkId,
          snapshotPrice,
          triggeredHandle,
          checkTxHash: checkHash,
          account,
          wc,
        });
      } catch (err) {
        const message = friendlyErrorMessage(err);
        setActiveOperation((prev) => {
          if (!prev) return null;
          return {
            ...prev,
            error: message,
            finishedAt: Date.now(),
            steps: prev.steps.map((s) =>
              s.state === 'active' ? { ...s, state: 'error', detail: message } : s,
            ),
          };
        });
        pushToast({ tone: 'error', title: `Check #${orderIdStr} interrupted`, detail: message });
        await refreshChainState(true);
        throw err;
      }
    },
    [
      requireReadyWallet,
      oraclePriceRaw,
      mergeProbeEntries,
      updateStep,
      refreshChainState,
      executeDecryptAndFinalize,
      pushToast,
    ],
  );

  // 8) Resume an active pending check (KMS publicDecrypt -> finalizeCheck)
  const resumeCheck = useCallback(
    async (order: OnChainOrder) => {
      const { address: account, walletClient: wc } = requireReadyWallet();
      const startedAt = Date.now();
      const orderIdStr = order.id.toString();

      setActiveOperation({
        kind: 'resumeCheck',
        orderId: orderIdStr,
        title: `Resuming check #${order.pendingCheck.checkId.toString()} on Order #${orderIdStr}`,
        subtitle: `Snapshot locked at $${scaledToNumber(order.pendingCheck.snapshotPrice).toFixed(2)}`,
        startedAt,
        steps: [
          {
            id: 'kms',
            label: 'Fetch KMS boolean proof (publicDecrypt)',
            detail: 'Decrypting pending boolean handle (typical ~10 to 12s)',
            state: 'active',
          },
          {
            id: 'finalize',
            label: 'Verify signature & finalize (finalizeCheck)',
            detail: 'Submits proof to ShieldedTriggerOrders on-chain',
            state: 'idle',
          },
        ],
      });

      try {
        return await executeDecryptAndFinalize({
          orderId: order.id,
          checkId: order.pendingCheck.checkId,
          snapshotPrice: order.pendingCheck.snapshotPrice,
          triggeredHandle: order.pendingCheck.triggeredHandle,
          account,
          wc,
        });
      } catch (err) {
        const message = friendlyErrorMessage(err);
        setActiveOperation((prev) => {
          if (!prev) return null;
          return {
            ...prev,
            error: message,
            finishedAt: Date.now(),
            steps: prev.steps.map((s) =>
              s.state === 'active' ? { ...s, state: 'error', detail: message } : s,
            ),
          };
        });
        pushToast({ tone: 'error', title: 'Resume failed', detail: message });
        await refreshChainState(true);
        throw err;
      }
    },
    [requireReadyWallet, executeDecryptAndFinalize, pushToast, refreshChainState],
  );

  // 9) Cancel an open order (works even while a check is pending)
  const cancelOrder = useCallback(
    async (orderId: bigint) => {
      const idStr = orderId.toString();
      setCancellingOrderId(idStr);
      try {
        const { address: account, walletClient: wc } = requireReadyWallet();
        const hash = await wc.writeContract({
          address: CONTRACTS.orders,
          abi: SHIELDED_ORDERS_ABI,
          functionName: 'cancelOrder',
          args: [orderId],
          account,
          chain: BSC_TESTNET_CHAIN,
        });
        pushToast({
          tone: 'info',
          title: `Cancelling Order #${idStr}`,
          detail: 'Returning encrypted cBNB collateral to trader wallet.',
          txHash: hash,
        });
        await publicClient.waitForTransactionReceipt({ hash });
        pushToast({
          tone: 'success',
          title: `Order #${idStr} cancelled`,
          detail: 'Encrypted cBNB collateral has been returned on-chain.',
          txHash: hash,
        });
        await Promise.all([refreshChainState(true), onRefreshNativeBalance(account)]);
        return hash;
      } catch (err) {
        pushToast({
          tone: 'error',
          title: `Cancel Order #${idStr} failed`,
          detail: friendlyErrorMessage(err),
        });
        throw err;
      } finally {
        setCancellingOrderId(null);
      }
    },
    [requireReadyWallet, pushToast, refreshChainState, onRefreshNativeBalance],
  );

  // Simulated public stop-hunt controls
  const triggerPublicHunt = useCallback(() => {
    publicDemoCustomizedRef.current = true;
    setPublicDemo((prev) => {
      const attackOffset = prev.isStopLoss ? -0.15 : 0.15;
      const huntedPrice = Number((prev.triggerPriceUsd + attackOffset).toFixed(2));
      const capitalSpent = 18.5; // Minimal because exact stop level is visible in plaintext
      const slippageLoss = Number((prev.amountCbnb * 0.45).toFixed(2));
      return {
        ...prev,
        hunted: true,
        huntedAtPriceUsd: huntedPrice,
        hunterSpentUsd: capitalSpent,
        hunterSlippageUsd: slippageLoss,
        huntedAt: Date.now(),
      };
    });
  }, []);

  const resetPublicDemo = useCallback(() => {
    publicDemoCustomizedRef.current = true;
    setPublicDemo((prev) => ({
      ...prev,
      hunted: false,
      huntedAtPriceUsd: undefined,
      hunterSpentUsd: undefined,
      hunterSlippageUsd: undefined,
      huntedAt: undefined,
    }));
  }, []);

  const updatePublicDemoParams = useCallback(
    (patch: Partial<Pick<PublicDemoOrder, 'amountCbnb' | 'triggerPriceUsd' | 'isStopLoss'>>) => {
      publicDemoCustomizedRef.current = true;
      setPublicDemo((prev) => ({
        ...prev,
        ...patch,
        hunted: false,
        huntedAtPriceUsd: undefined,
        hunterSpentUsd: undefined,
        hunterSlippageUsd: undefined,
        huntedAt: undefined,
      }));
    },
    [],
  );

  const settledPrices = useMemo(() => {
    const out: Record<string, number> = { ...settledPriceMap };
    for (const probe of probes) {
      if (probe.outcome === 'true' && out[probe.orderId] === undefined) {
        out[probe.orderId] = probe.snapshotPriceUsd;
      }
    }
    return out;
  }, [settledPriceMap, probes]);

  const nowChainSeconds = () => Math.floor(Date.now() / 1000) + chainTimestampOffsetSec;
  const oraclePriceUsd = oraclePriceRaw !== null ? scaledToNumber(oraclePriceRaw) : null;
  const isBusy =
    activeOperation !== null && !activeOperation.finishedAt && !activeOperation.error;

  return {
    oraclePriceRaw,
    oraclePriceUsd,
    chainlinkFeed,
    checkTtlSeconds,
    checkCooldownSeconds,
    isV3Contract,
    nextOrderId,
    orders,
    settledPrices,
    balances,
    isOperator,
    chainTimestampOffsetSec,
    nowChainSeconds,
    isLoadingChain,
    isRefreshing,
    lastSyncedAt,
    rpcError,
    isMinting,
    isAuthorizing,
    cancellingOrderId,
    activeOperation,
    isBusy,
    decryptedOrders,
    probes,
    priceHistory,
    publicDemo,
    toasts,
    sdkWarmed,
    refreshChainState,
    dismissToast,
    dismissOperation,
    faucetMint,
    authorizeOperator,
    decryptBalances,
    decryptOwnOrder,
    createOrder,
    runCheck,
    resumeCheck,
    cancelOrder,
    triggerPublicHunt,
    resetPublicDemo,
    updatePublicDemoParams,
  };
}
