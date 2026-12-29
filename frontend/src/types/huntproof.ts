import type { Address, EIP1193Provider, Hex } from 'viem';

export type ThemeMode = 'light' | 'dark';

export type NavTab = 'overview' | 'orders' | 'wallet' | 'confidentiality';

export type OrderStatus = 0 | 1 | 2 | 3;

export interface PendingCheckState {
  checkId: bigint;
  snapshotPrice: bigint;
  expiresAt: bigint;
  triggeredHandle: Hex;
  active: boolean;
  cooldownUntil: bigint;
}

export interface OnChainOrder {
  id: bigint;
  trader: Address;
  amountHandle: Hex;
  triggerPriceHandle: Hex;
  limitPriceHandle: Hex | null;
  isStopLossHandle: Hex;
  status: OrderStatus;
  pendingCheck: PendingCheckState;
}

export interface DecryptedOrderTerms {
  amount: bigint;
  triggerPrice: bigint;
  limitPrice: bigint | null;
  isStopLoss: boolean;
  decryptedAt: number;
}

export interface ChainlinkFeedState {
  priceUsd: number;
  updatedAtSec: number;
  roundId: string;
  description: string;
  sourceAddress: Address;
  isAdapter: boolean;
}

export interface WalletProviderOption {
  id: string;
  name: string;
  rdns: string;
  icon?: string;
  provider: EIP1193Provider;
}

export type ProbeOutcome = 'pending' | 'false' | 'true' | 'expired' | 'cancelled';

export interface ProbeLogEntry {
  id: string;
  orderId: string;
  checkId: string;
  snapshotPriceUsd: number;
  outcome: ProbeOutcome;
  timestamp: number;
  blockNumber?: number;
  checkTxHash?: Hex;
  finalizeTxHash?: Hex;
  decryptLatencyMs?: number;
  triggeredHandle?: Hex;
  simulatedHunterCostUsd: number;
  source: 'onchain' | 'session' | 'archive';
}

export interface PricePoint {
  priceUsd: number;
  timestamp: number;
  label?: string;
  txHash?: Hex;
}

export interface PublicDemoOrder {
  amountCbnb: number;
  triggerPriceUsd: number;
  isStopLoss: boolean;
  hunted: boolean;
  huntedAtPriceUsd?: number;
  hunterSpentUsd?: number;
  hunterSlippageUsd?: number;
  huntedAt?: number;
}

export type StepState = 'idle' | 'active' | 'done' | 'error';

export interface ProgressStep {
  id: string;
  label: string;
  detail: string;
  state: StepState;
  durationMs?: number;
  txHash?: Hex;
}

export interface ActiveOperation {
  kind: 'createOrder' | 'checkOrder' | 'resumeCheck' | 'decryptBalances' | 'decryptOrder';
  title: string;
  subtitle: string;
  startedAt: number;
  finishedAt?: number;
  steps: ProgressStep[];
  error?: string;
  orderId?: string;
}

export interface TokenBalancesState {
  cBnbHandle: Hex | null;
  cUsdcHandle: Hex | null;
  cBnbClear: bigint | null;
  cUsdcClear: bigint | null;
  cBnbDecryptedAt: number | null;
  cUsdcDecryptedAt: number | null;
  vaultCUsdcHandle: Hex | null;
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
  txHash?: Hex;
}
