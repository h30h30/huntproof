import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Address, EIP1193Provider } from 'viem';
import { BSC_TESTNET_CHAIN_ID } from '../config/contracts';
import { buildWalletClient, publicClient } from '../lib/clients';
import {
  clearWalletAutoConnect,
  loadWalletAutoConnect,
  saveWalletAutoConnect,
} from '../lib/storage';
import {
  discoverWallets,
  readWalletAccounts,
  readWalletChainId,
  requestWalletAccounts,
  switchOrAddBscTestnet,
} from '../lib/wallet';
import { resetZamaSdk } from '../lib/zama';
import type { WalletProviderOption } from '../types/huntproof';

type EventfulProvider = EIP1193Provider & {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

export function useWallet() {
  const [availableWallets, setAvailableWallets] = useState<WalletProviderOption[]>([]);
  const [selectedWallet, setSelectedWallet] = useState<WalletProviderOption | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [nativeBalanceWei, setNativeBalanceWei] = useState<bigint | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSwitchingChain, setIsSwitchingChain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userActedRef = useRef(false);

  const refreshWallets = useCallback(async () => {
    const wallets = await discoverWallets(220);
    setAvailableWallets(wallets);
    return wallets;
  }, []);

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      const wallets = await refreshWallets();
      if (cancelled || userActedRef.current) return;

      const savedWalletId = loadWalletAutoConnect();
      if (!savedWalletId) return;

      const candidate =
        wallets.find((w) => w.id === savedWalletId) ?? (wallets.length === 1 ? wallets[0] : null);
      if (!candidate) return;

      try {
        // Silent check only (never eth_requestAccounts on mount)
        const accounts = await readWalletAccounts(candidate.provider);
        if (cancelled || userActedRef.current || accounts.length === 0) return;

        const currentChain = await readWalletChainId(candidate.provider);
        if (cancelled || userActedRef.current) return;

        setSelectedWallet(candidate);
        setAddress(accounts[0]);
        setChainId(currentChain);
        resetZamaSdk();
      } catch {
        // Fail silently in read-only mode if provider rejects silent read
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [refreshWallets]);

  const refreshNativeBalance = useCallback(async (addr: Address | null) => {
    if (!addr) {
      setNativeBalanceWei(null);
      return;
    }
    try {
      const bal = await publicClient.getBalance({ address: addr });
      setNativeBalanceWei(bal);
    } catch {
      // Keep previous balance on transient RPC error
    }
  }, []);

  useEffect(() => {
    void refreshNativeBalance(address);
  }, [address, chainId, refreshNativeBalance]);

  useEffect(() => {
    if (!selectedWallet) return;
    const provider = selectedWallet.provider as EventfulProvider;
    if (!provider.on || !provider.removeListener) return;

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as Address[]) : [];
      if (list.length === 0) {
        clearWalletAutoConnect();
        setAddress(null);
        setSelectedWallet(null);
        setChainId(null);
        setNativeBalanceWei(null);
        resetZamaSdk();
      } else {
        setAddress(list[0]);
        resetZamaSdk();
      }
    };

    const handleChainChanged = (nextHex: unknown) => {
      if (typeof nextHex === 'string') {
        const parsed = nextHex.startsWith('0x') ? parseInt(nextHex, 16) : Number(nextHex);
        if (Number.isFinite(parsed)) {
          setChainId(parsed);
        }
      }
    };

    provider.on('accountsChanged', handleAccountsChanged);
    provider.on('chainChanged', handleChainChanged);
    return () => {
      provider.removeListener?.('accountsChanged', handleAccountsChanged);
      provider.removeListener?.('chainChanged', handleChainChanged);
    };
  }, [selectedWallet]);

  const connect = useCallback(async (wallet: WalletProviderOption) => {
    userActedRef.current = true;
    setIsConnecting(true);
    setError(null);
    try {
      const accounts = await requestWalletAccounts(wallet.provider);
      if (!accounts.length) {
        throw new Error('No account returned by wallet.');
      }
      let currentChain = await readWalletChainId(wallet.provider);
      if (currentChain !== BSC_TESTNET_CHAIN_ID) {
        try {
          await switchOrAddBscTestnet(wallet.provider);
          currentChain = await readWalletChainId(wallet.provider);
        } catch {
          // Allow connected state so user sees prominent Switch Network action
        }
      }
      saveWalletAutoConnect(wallet.id);
      setSelectedWallet(wallet);
      setAddress(accounts[0]);
      setChainId(currentChain);
      resetZamaSdk();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect wallet.';
      setError(msg);
      return false;
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const switchToBscTestnet = useCallback(async () => {
    if (!selectedWallet) return false;
    setIsSwitchingChain(true);
    setError(null);
    try {
      await switchOrAddBscTestnet(selectedWallet.provider);
      const next = await readWalletChainId(selectedWallet.provider);
      setChainId(next);
      return next === BSC_TESTNET_CHAIN_ID;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not switch to BSC Testnet.';
      setError(msg);
      return false;
    } finally {
      setIsSwitchingChain(false);
    }
  }, [selectedWallet]);

  const disconnect = useCallback(() => {
    userActedRef.current = true;
    clearWalletAutoConnect();
    setSelectedWallet(null);
    setAddress(null);
    setChainId(null);
    setNativeBalanceWei(null);
    setError(null);
    resetZamaSdk();
  }, []);

  const walletClient = useMemo(() => {
    if (!selectedWallet || !address) return null;
    return buildWalletClient(selectedWallet.provider, address);
  }, [selectedWallet, address]);

  const isConnected = Boolean(address && selectedWallet);
  const isWrongChain = isConnected && chainId !== BSC_TESTNET_CHAIN_ID;

  return {
    availableWallets,
    selectedWallet,
    address,
    chainId,
    nativeBalanceWei,
    walletClient,
    isConnected,
    isWrongChain,
    isConnecting,
    isSwitchingChain,
    error,
    setError,
    refreshWallets,
    refreshNativeBalance,
    connect,
    switchToBscTestnet,
    disconnect,
  };
}
