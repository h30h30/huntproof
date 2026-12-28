import { SCALE } from '../config/contracts';
import type { OrderStatus } from '../types/huntproof';

export function scaledToNumber(value: bigint): number {
  return Number(value) / Number(SCALE);
}

export function numberToScaled(value: number): bigint {
  if (!Number.isFinite(value) || value < 0) return 0n;
  return BigInt(Math.round(value * Number(SCALE)));
}

export function formatUsd(value: number | bigint, decimals = 2): string {
  const num = typeof value === 'bigint' ? scaledToNumber(value) : value;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatToken(value: bigint, decimals = 4): string {
  const num = scaledToNumber(value);
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatShortHex(value: string, head = 6, tail = 4): string {
  if (!value) return '';
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function formatTimeAgo(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function orderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 1:
      return 'OPEN';
    case 2:
      return 'SETTLED';
    case 3:
      return 'CANCELLED';
    default:
      return 'NONE';
  }
}

export function parseUserInputScaled(raw: string): bigint | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, '');
  if (!cleaned || !/^\d+(\.\d{0,6})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const padded = frac.padEnd(6, '0');
  const result = BigInt(whole) * SCALE + BigInt(padded);
  return result > 0n ? result : null;
}

export function friendlyErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Transaction or request failed.';
  const lower = raw.toLowerCase();

  if (
    lower.includes('user rejected') ||
    lower.includes('user denied') ||
    lower.includes('rejected the request') ||
    lower.includes('action_rejected')
  ) {
    return 'Signature or transaction was rejected in your wallet.';
  }
  if (lower.includes('checkstillactive')) {
    return 'An active pending check is in progress (cancel and re-check are locked). Resume finalization or wait for the 90s CHECK_TTL to expire.';
  }
  if (lower.includes('checkcooldownactive')) {
    return 'Non-trader re-check is locked during the 60s CHECK_COOLDOWN window so the trader can cancel unobstructed.';
  }
  if (lower.includes('checkexpired')) {
    return 'The pending check expired past its 90s CHECK_TTL window. Start a fresh checkOrder probe or cancel the order.';
  }
  if (lower.includes('ordernotopen')) {
    return 'This order is no longer open (it was already settled or cancelled).';
  }
  if (lower.includes('nottrader')) {
    return 'Only the original trader wallet that created this order can cancel it.';
  }
  if (lower.includes('invalidcheck')) {
    return 'This pending check ID is no longer active on-chain. Refresh orders to sync state.';
  }
  if (lower.includes('invalidkmssignatures')) {
    return 'KMS decryption proof verification failed on-chain. Retry publicDecrypt and finalizeCheck.';
  }
  if (lower.includes('invalidprice')) {
    return 'Oracle returned an invalid zero price. Set a positive BNB/USD oracle price first.';
  }
  if (lower.includes('unauthorizedspender')) {
    return 'Authorize ShieldedTriggerOrders as an operator on cBNB before creating an order.';
  }
  if (lower.includes('notentitled') || lower.includes('not entitled')) {
    return 'Connected wallet does not have ACL permission to decrypt this handle.';
  }
  if (lower.includes('insufficient funds') || lower.includes('exceeds balance')) {
    return 'Insufficient tBNB balance for gas on BSC Testnet.';
  }
  if (lower.includes('chain') && lower.includes('mismatch')) {
    return 'Please switch your wallet to BNB Smart Chain Testnet (Chain ID 97).';
  }
  if (lower.includes('fetch failed') || lower.includes('networkerror') || lower.includes('failed to fetch')) {
    return 'Network request failed while reaching RPC or Zama relayer. Check connection and retry.';
  }
  if (lower.includes('timeout')) {
    return 'Request timed out waiting for the relayer or RPC node. Please try again.';
  }
  if (lower.includes('worker')) {
    return 'Encryption worker could not initialize. Refresh the page and retry.';
  }
  const short = raw.split('\n')[0].trim();
  return short.length > 180 ? `${short.slice(0, 177)}...` : short;
}
