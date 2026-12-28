import { useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { Header } from './components/Header';
import { SetupChecklist } from './components/SetupChecklist';
import { OverviewTab } from './components/OverviewTab';
import { OrdersTab } from './components/OrdersTab';
import { WalletTab } from './components/WalletTab';
import { ConfidentialityTab } from './components/ConfidentialityTab';
import { WalletModal } from './components/WalletModal';
import { ToastStack } from './components/ToastStack';
import { CONTRACTS, explorerAddressUrl } from './config/contracts';
import { useTheme } from './hooks/useTheme';
import { useSpotPrice } from './hooks/useSpotPrice';
import { useWallet } from './hooks/useWallet';
import { useHuntproof } from './hooks/useHuntproof';
import { formatTimeAgo } from './lib/format';
import type { NavTab } from './types/huntproof';

export function App() {
  const { theme, toggleTheme } = useTheme();
  const spot = useSpotPrice();
  const wallet = useWallet();
  const app = useHuntproof({
    address: wallet.address,
    walletClient: wallet.walletClient,
    ethereum: wallet.selectedWallet?.provider,
    isWrongChain: wallet.isWrongChain,
    onRefreshNativeBalance: wallet.refreshNativeBalance,
  });

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [walletModalOpen, setWalletModalOpen] = useState(false);

  const openOrdersCount = useMemo(
    () => app.orders.filter((o) => o.status === 1).length,
    [app.orders],
  );

  const hasAnyUserOrder = useMemo(() => {
    if (!wallet.address) return false;
    return app.orders.some(
      (o) => o.trader.toLowerCase() === wallet.address!.toLowerCase(),
    );
  }, [app.orders, wallet.address]);

  const handleTabChange = (nextTab: NavTab) => {
    if (
      nextTab !== activeTab &&
      app.activeOperation &&
      (app.activeOperation.finishedAt || app.activeOperation.error)
    ) {
      app.dismissOperation();
    }
    setActiveTab(nextTab);
  };

  const handleOpenWalletModal = () => {
    void wallet.refreshWallets();
    wallet.setError(null);
    setWalletModalOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        activeTab={activeTab}
        onTabChange={handleTabChange}
        theme={theme}
        onToggleTheme={toggleTheme}
        oraclePriceUsd={app.oraclePriceUsd}
        openOrdersCount={openOrdersCount}
        isRefreshing={app.isRefreshing}
        onRefresh={() => void app.refreshChainState(false)}
        address={wallet.address}
        isWrongChain={wallet.isWrongChain}
        isSwitchingChain={wallet.isSwitchingChain}
        onSwitchChain={() => void wallet.switchToBscTestnet()}
        onOpenWalletModal={handleOpenWalletModal}
        onDisconnect={wallet.disconnect}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-6 sm:px-6">
        {/* RPC Error Notice */}
        {app.rpcError && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-xs text-[var(--danger-ink)]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">BSC Testnet RPC notice</div>
                <div className="mt-0.5 opacity-90">{app.rpcError}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void app.refreshChainState(false)}
              className="shrink-0 rounded-lg border border-[var(--danger-border)] px-2.5 py-1 text-[11px] font-medium hover:opacity-80"
            >
              Retry
            </button>
          </div>
        )}

        {/* Wrong Chain Banner */}
        {wallet.isConnected && wallet.isWrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <AlertTriangle className="h-4 w-4 text-[var(--warn-ink)]" />
              <span>
                Your wallet is connected to Chain ID {wallet.chainId ?? 'unknown'}. Switch to BNB
                Smart Chain Testnet (Chain ID 97) to send transactions or decrypt handles.
              </span>
            </div>
            <button
              type="button"
              disabled={wallet.isSwitchingChain}
              onClick={() => void wallet.switchToBscTestnet()}
              className="rounded-lg bg-[#FFD208] px-3 py-1.5 text-xs font-semibold text-[#0A0A0A]"
            >
              {wallet.isSwitchingChain ? 'Switching...' : 'Switch to Chain 97'}
            </button>
          </div>
        )}

        {/* Single-wallet onboarding strip */}
        {wallet.isConnected && !wallet.isWrongChain && activeTab !== 'confidentiality' && (
          <SetupChecklist
            cBnbHandle={app.balances.cBnbHandle}
            isOperator={app.isOperator}
            hasAnyUserOrder={hasAnyUserOrder}
            isMinting={app.isMinting}
            isAuthorizing={app.isAuthorizing}
            onMint={() => void app.faucetMint(10)}
            onAuthorize={() => void app.authorizeOperator(30)}
            onGoToOrders={() => handleTabChange('orders')}
          />
        )}

        {/* Tab Views */}
        {activeTab === 'overview' && (
          <OverviewTab
            theme={theme}
            oraclePriceUsd={app.oraclePriceUsd}
            chainlinkFeed={app.chainlinkFeed}
            spotPriceUsd={spot.spotPriceUsd}
            spotSource={spot.spotSource}
            isFetchingSpot={spot.isFetchingSpot}
            onRefreshSpot={() => void spot.refreshSpot()}
            orders={app.orders}
            settledPrices={app.settledPrices}
            nextOrderId={app.nextOrderId}
            checkTtlSeconds={app.checkTtlSeconds}
            nowChainSeconds={app.nowChainSeconds}
            priceHistory={app.priceHistory}
            publicDemo={app.publicDemo}
            probes={app.probes}
            isConnected={wallet.isConnected}
            isWrongChain={wallet.isWrongChain}
            isBusy={app.isBusy}
            activeOperation={app.activeOperation}
            sdkWarmed={app.sdkWarmed}
            onDismissOperation={app.dismissOperation}
            onRunCheck={app.runCheck}
            onResumeCheck={app.resumeCheck}
            onTriggerPublicHunt={app.triggerPublicHunt}
            onResetPublicDemo={app.resetPublicDemo}
            onUpdatePublicDemoParams={app.updatePublicDemoParams}
            onOpenWalletModal={handleOpenWalletModal}
            onTabChange={handleTabChange}
          />
        )}

        {activeTab === 'orders' && (
          <OrdersTab
            address={wallet.address}
            oraclePriceUsd={app.oraclePriceUsd}
            orders={app.orders}
            settledPrices={app.settledPrices}
            cBnbHandle={app.balances.cBnbHandle}
            isOperator={app.isOperator}
            isV3Contract={app.isV3Contract}
            checkTtlSeconds={app.checkTtlSeconds}
            checkCooldownSeconds={app.checkCooldownSeconds}
            nowChainSeconds={app.nowChainSeconds}
            isWrongChain={wallet.isWrongChain}
            isMinting={app.isMinting}
            isAuthorizing={app.isAuthorizing}
            isBusy={app.isBusy}
            cancellingOrderId={app.cancellingOrderId}
            activeOperation={app.activeOperation}
            decryptedOrders={app.decryptedOrders}
            onDismissOperation={app.dismissOperation}
            onOpenWalletModal={handleOpenWalletModal}
            onMint={app.faucetMint}
            onAuthorize={() => app.authorizeOperator(30)}
            onCreateOrder={app.createOrder}
            onRunCheck={app.runCheck}
            onResumeCheck={app.resumeCheck}
            onCancelOrder={app.cancelOrder}
            onDecryptOwnOrder={app.decryptOwnOrder}
          />
        )}

        {activeTab === 'wallet' && (
          <WalletTab
            address={wallet.address}
            chainId={wallet.chainId}
            nativeBalanceWei={wallet.nativeBalanceWei}
            balances={app.balances}
            isOperator={app.isOperator}
            isWrongChain={wallet.isWrongChain}
            isMinting={app.isMinting}
            isAuthorizing={app.isAuthorizing}
            isBusy={app.isBusy}
            activeOperation={app.activeOperation}
            onDismissOperation={app.dismissOperation}
            onOpenWalletModal={handleOpenWalletModal}
            onSwitchChain={() => void wallet.switchToBscTestnet()}
            onMint={app.faucetMint}
            onAuthorize={app.authorizeOperator}
            onDecryptBalances={app.decryptBalances}
          />
        )}

        {activeTab === 'confidentiality' && <ConfidentialityTab />}
      </main>

      <footer className="mt-8 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-2 px-4 py-4 text-[11px] text-[var(--text-muted)] sm:flex-row sm:items-center sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold text-[var(--text-primary)]">Huntproof</span>
            <span>Powered by Zama Protocol (FHEVM + ERC-7984)</span>
            <span className="hp-mono">
              {app.isLoadingChain
                ? 'Syncing chain...'
                : app.lastSyncedAt
                  ? `Synced ${formatTimeAgo(app.lastSyncedAt)}`
                  : 'BSC Testnet'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={explorerAddressUrl(CONTRACTS.orders)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
            >
              ShieldedTriggerOrders
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={explorerAddressUrl(CONTRACTS.oracle)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
            >
              Chainlink BNB/USD
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={explorerAddressUrl(CONTRACTS.cUSDC)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
            >
              cUSDCMock
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </footer>

      <WalletModal
        open={walletModalOpen}
        wallets={wallet.availableWallets}
        isConnecting={wallet.isConnecting}
        error={wallet.error}
        onClose={() => setWalletModalOpen(false)}
        onRefresh={() => void wallet.refreshWallets()}
        onSelect={(w) => {
          void wallet.connect(w).then((ok) => {
            if (ok) setWalletModalOpen(false);
          });
        }}
      />

      <ToastStack toasts={app.toasts} onDismiss={app.dismissToast} />
    </div>
  );
}

export default App;
