import {
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  http,
  type Address,
  type EIP1193Provider,
  type WalletClient,
} from 'viem';
import { BSC_TESTNET_CHAIN, FALLBACK_RPC_URL, PRIMARY_RPC_URL } from '../config/contracts';

export const publicClient = createPublicClient({
  chain: BSC_TESTNET_CHAIN,
  transport: fallback(
    [
      http(PRIMARY_RPC_URL, { timeout: 15_000, retryCount: 2 }),
      http(FALLBACK_RPC_URL, { timeout: 15_000, retryCount: 2 }),
    ],
    { rank: false },
  ),
});

export function buildWalletClient(provider: EIP1193Provider, account: Address): WalletClient {
  return createWalletClient({
    account,
    chain: BSC_TESTNET_CHAIN,
    transport: custom(provider),
  });
}
