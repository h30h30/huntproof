import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import type { Address, EIP1193Provider, WalletClient } from 'viem';
import { PATCHED_ZAMA_BSC_TESTNET } from '../config/contracts';
import { publicClient } from './clients';

let cachedKey = '';
let cachedSdk: ZamaSDK | null = null;

/**
 * Returns a memoized ZamaSDK instance configured for BSC Testnet (Chain 97)
 * using the deep-cloned preset with publicnode RPC and web worker offload.
 */
export function getZamaSdk(params: {
  walletClient: WalletClient;
  account: Address;
  ethereum?: EIP1193Provider;
}): ZamaSDK {
  const key = params.account.toLowerCase();
  if (cachedSdk && cachedKey === key) {
    return cachedSdk;
  }

  const config = createConfig({
    chains: [PATCHED_ZAMA_BSC_TESTNET],
    publicClient,
    walletClient: params.walletClient,
    ethereum: params.ethereum,
    relayers: {
      [PATCHED_ZAMA_BSC_TESTNET.id]: web({
        offloadEncrypt: 'auto',
        offloadWorker: '/encrypt.worker.js',
        timeout: 180_000,
      }),
    },
  });

  const sdk = new ZamaSDK(config);
  cachedKey = key;
  cachedSdk = sdk;
  return sdk;
}

export function resetZamaSdk(): void {
  cachedSdk = null;
  cachedKey = '';
}
