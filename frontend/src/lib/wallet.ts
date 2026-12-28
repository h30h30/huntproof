import type { Address, EIP1193Provider } from 'viem';
import {
  BSC_TESTNET_CHAIN,
  BSC_TESTNET_CHAIN_ID,
  EXPLORER_URL,
  FALLBACK_RPC_URL,
  PRIMARY_RPC_URL,
} from '../config/contracts';
import type { WalletProviderOption } from '../types/huntproof';

interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface EIP6963AnnounceEvent extends Event {
  detail: {
    info: EIP6963ProviderInfo;
    provider: EIP1193Provider;
  };
}

declare global {
  interface Window {
    ethereum?: EIP1193Provider & {
      isMetaMask?: boolean;
      isRabby?: boolean;
      isOkxWallet?: boolean;
      isTrust?: boolean;
      isCoinbaseWallet?: boolean;
      providers?: EIP1193Provider[];
    };
  }
}

export function discoverWallets(timeoutMs = 250): Promise<WalletProviderOption[]> {
  return new Promise((resolve) => {
    const found = new Map<string, WalletProviderOption>();

    const onAnnounce = (event: Event) => {
      const detail = (event as EIP6963AnnounceEvent).detail;
      if (!detail?.provider || !detail?.info) return;
      const key = detail.info.rdns || detail.info.uuid;
      if (!found.has(key)) {
        found.set(key, {
          id: key,
          name: detail.info.name,
          rdns: detail.info.rdns,
          icon: detail.info.icon,
          provider: detail.provider,
        });
      }
    };

    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));

    window.setTimeout(() => {
      window.removeEventListener('eip6963:announceProvider', onAnnounce);

      if (found.size === 0 && window.ethereum) {
        const eth = window.ethereum;
        const name = eth.isRabby
          ? 'Rabby Wallet'
          : eth.isOkxWallet
            ? 'OKX Wallet'
            : eth.isTrust
              ? 'Trust Wallet'
              : eth.isCoinbaseWallet
                ? 'Coinbase Wallet'
                : eth.isMetaMask
                  ? 'MetaMask'
                  : 'Browser Wallet';
        found.set('injected', {
          id: 'injected',
          name,
          rdns: 'window.ethereum',
          provider: eth,
        });
      }

      resolve(Array.from(found.values()));
    }, timeoutMs);
  });
}

export async function readWalletAccounts(provider: EIP1193Provider): Promise<Address[]> {
  const result = (await provider.request({
    method: 'eth_accounts',
  })) as string[];
  return Array.isArray(result) ? (result as Address[]) : [];
}

export async function requestWalletAccounts(provider: EIP1193Provider): Promise<Address[]> {
  const result = (await provider.request({
    method: 'eth_requestAccounts',
  })) as string[];
  return result as Address[];
}

export async function readWalletChainId(provider: EIP1193Provider): Promise<number> {
  const hex = (await provider.request({ method: 'eth_chainId' })) as string;
  return parseInt(hex, 16);
}

export async function switchOrAddBscTestnet(provider: EIP1193Provider): Promise<void> {
  const chainIdHex = `0x${BSC_TESTNET_CHAIN_ID.toString(16)}`;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chainIdHex }],
    });
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? (err as { code: number }).code
        : undefined;
    if (code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: chainIdHex,
            chainName: BSC_TESTNET_CHAIN.name,
            nativeCurrency: BSC_TESTNET_CHAIN.nativeCurrency,
            rpcUrls: [PRIMARY_RPC_URL, FALLBACK_RPC_URL],
            blockExplorerUrls: [EXPLORER_URL],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}
