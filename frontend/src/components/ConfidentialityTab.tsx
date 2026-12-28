import { ArrowRight, ExternalLink, Eye, Lock, Shield, AlertCircle } from 'lucide-react';
import { CONTRACT_DIRECTORY, explorerAddressUrl } from '../config/contracts';
import { CopyButton } from './CopyButton';
import { StatusBadge } from './StatusBadge';

export function ConfidentialityTab() {
  return (
    <div className="space-y-6">
      <section className="max-w-3xl">
        <StatusBadge tone="yellow">Honest Disclosure Model</StatusBadge>
        <h1 className="hp-display mt-2 text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          Confidentiality &amp; Bounded Range Disclosure
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
          Huntproof does not claim zero leakage. It replaces exact plaintext stop levels with
          encrypted FHEVM ciphertexts and makes every information boundary explicit so traders and
          auditors know exactly what is hidden and what a probe reveals.
        </p>
      </section>

      {/* Protocol Flow */}
      <section className="hp-card rounded-2xl p-5 sm:p-6">
        <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
          How Shielded Trigger Orders Execute
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
          {[
            {
              step: '01',
              title: 'Client Encryption',
              body: 'Order amount (euint64), trigger price (euint64), and side (ebool) are encrypted in a Web Worker with a ZK input proof via @zama-fhe/sdk.',
            },
            {
              step: '02',
              title: 'Homomorphic Check',
              body: 'Anyone calls checkOrder(orderId). The contract computes price <= trigger or price >= trigger on encrypted state without decrypting inputs.',
            },
            {
              step: '03',
              title: 'Single-Bit KMS Reveal',
              body: 'Only the 1-bit triggered handle is marked publicly decryptable. Zama KMS signs the boolean result (true or false) via publicDecrypt.',
            },
            {
              step: '04',
              title: 'Proof & Confidential Pay',
              body: 'finalizeCheck verifies FHE.checkSignatures on-chain. If true, the contract settles payout in official cUSDCMock from its vault.',
            },
          ].map((item, idx) => (
            <div key={item.step} className="hp-inset relative rounded-xl p-4">
              <div className="flex items-center justify-between">
                <span className="hp-mono rounded-md bg-[#FFD208] px-1.5 py-0.5 text-[10px] font-bold text-[#0A0A0A]">
                  {item.step}
                </span>
                {idx < 3 && (
                  <ArrowRight className="hidden h-3.5 w-3.5 text-[var(--text-muted)] md:block" />
                )}
              </div>
              <h3 className="hp-display mt-2.5 text-xs font-semibold text-[var(--text-primary)]">
                {item.title}
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Who can decrypt what Matrix */}
      <section className="hp-card rounded-2xl p-5 sm:p-6">
        <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
          Visibility Matrix: Who Sees What?
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2.5 pr-4 font-medium">Data Field</th>
                <th className="py-2.5 pr-4 font-medium">Order Owner (Trader)</th>
                <th className="py-2.5 pr-4 font-medium">MEV Hunter / Public</th>
                <th className="py-2.5 font-medium">Storage Type</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {[
                {
                  field: 'Order size (cBNB)',
                  owner: 'Yes (via EIP-712 permit)',
                  publicView: 'Hidden (bytes32 handle only)',
                  type: 'euint64',
                },
                {
                  field: 'Trigger price (USD)',
                  owner: 'Yes (via EIP-712 permit)',
                  publicView: 'Hidden (bytes32 handle only)',
                  type: 'euint64',
                },
                {
                  field: 'Limit floor price (Stop-Limit)',
                  owner: 'Yes (via EIP-712 permit)',
                  publicView: 'Hidden (bytes32 handle only, 0 = market)',
                  type: 'euint64',
                },
                {
                  field: 'Direction (Stop-Loss vs Take-Profit)',
                  owner: 'Yes (via EIP-712 permit)',
                  publicView: 'Hidden (not decrypted; may be inferred from prior probes)',
                  type: 'ebool',
                },
                {
                  field: 'cBNB and cUSDCMock balances',
                  owner: 'Yes (via EIP-712 permit)',
                  publicView: 'Hidden (bytes32 handle only)',
                  type: 'euint64 (ERC-7984)',
                },
                {
                  field: 'Settlement payout amount',
                  owner: 'Yes (inside cUSDCMock balance)',
                  publicView: 'Hidden (confidentialTransfer)',
                  type: 'euint64',
                },
                {
                  field: 'Trader address and order status',
                  owner: 'Public',
                  publicView: 'Public (OPEN / SETTLED / CANCELLED)',
                  type: 'address / uint8',
                },
                {
                  field: 'Check boolean result',
                  owner: 'Public after KMS reveal',
                  publicView: 'Public (triggered: true or false)',
                  type: '1-bit bool',
                },
                {
                  field: 'Execution price at settlement',
                  owner: 'Public',
                  publicView: 'Public (min(snapshotPrice, currentPrice))',
                  type: 'uint64',
                },
              ].map((row) => (
                <tr key={row.field}>
                  <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                    {row.field}
                  </td>
                  <td className="py-2.5 pr-4 text-[var(--text-secondary)]">{row.owner}</td>
                  <td className="py-2.5 pr-4">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        row.publicView.startsWith('Hidden')
                          ? 'text-[var(--success-ink)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {row.publicView.startsWith('Hidden') ? (
                        <Lock className="h-3 w-3" />
                      ) : (
                        <Eye className="h-3 w-3" />
                      )}
                      {row.publicView}
                    </span>
                  </td>
                  <td className="hp-mono py-2.5 text-[11px] text-[var(--text-muted)]">
                    {row.type}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Explicit Bounded Range Disclosure & Safety Mechanics */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="hp-card rounded-2xl border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--warn-ink)]">
            <AlertCircle className="h-4 w-4" />
            <span>Bounded Range Disclosure</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
            Every finalized probe that returns <strong>triggered: false</strong> reveals one bound:
            the order did not trigger at that specific oracle snapshot price. Narrowing the trigger
            further requires actually moving the on-chain oracle price and paying real execution,
            slippage, and gas costs across repeated probes. Order direction is never directly
            decrypted on-chain, though it may be inferred from the sequence of prior failed checks
            relative to the final settlement price. At settlement,{' '}
            <code>OrderSettled</code> reveals only <code>min(snapshotPrice, currentPrice)</code>,
            while order size and exact trigger price remain encrypted.
          </p>
        </div>

        <div className="hp-card rounded-2xl p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Shield className="h-4 w-4 text-[var(--success-ink)]" />
            <span>Safety &amp; Anti-DoS Mechanics</span>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            <li>
              <strong>Confidential Stop-Limit (scam-wick shield):</strong> Optional encrypted
              limitPrice (0 = market fill) is enforced in both checkOrder and branchlessly inside
              _settleOrder against min(snapshotPrice, currentPrice). If a flash crash breaks the
              floor during the 90s decrypt window, full cBNB is refunded and the order closes as
              SETTLED without leaking limitPrice.
            </li>
            <li>
              <strong>Cancel-griefing cooldown (CHECK_COOLDOWN = 60s):</strong> After any
              finalized false check or expired check, non-traders cannot call checkOrder for 60
              seconds, guaranteeing traders an unobstructed cancel window while still letting them
              bypass cooldown for their own checks.
            </li>
            <li>
              <strong>Conservative min(snapshotPrice, currentPrice) settlement &amp; cancel lock:</strong>{' '}
              finalizeCheck re-reads the oracle and settles at min(snapshotPrice, currentPrice),
              while cancelOrder is locked during active checks so traders cannot extract a free
              option against the vault.
            </li>
            <li>
              <strong>90-second CHECK_TTL:</strong> Any abandoned check can be finalized directly
              or cancelled by the trader after 90s (overwritable by keepers after TTL + 60s
              cooldown).
            </li>
            <li>
              <strong>ERC-7984 silent-zero vault guard:</strong> If the vault lacks cUSDCMock,
              FHE.select refunds full cBNB automatically and still marks the order SETTLED so
              vault balances do not leak via status branching (the trader reclaims collateral and
              must place a new order).
            </li>
            <li>
              <strong>Chainlink oracle integrity:</strong> ChainlinkPriceOracle validates answer
              &gt; 0, answeredInRound &gt;= roundId, and staleness (maxStaleAge) before converting
              decimals to 6-decimal uint64. MockPriceOracle is owner-locked for unit tests only.
            </li>
          </ul>
        </div>
      </section>

      {/* Deployed Contract Addresses */}
      <section className="hp-card rounded-2xl p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
              Live Contracts on BNB Smart Chain Testnet (Chain ID 97)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              All amounts and oracle prices use 6 decimal precision (SCALE = 1,000,000).
            </p>
          </div>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {CONTRACT_DIRECTORY.map((item) => (
            <div
              key={item.key}
              className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {item.label}
                  </span>
                  <StatusBadge tone="neutral">{item.standard}</StatusBadge>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.role}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="hp-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
                  {item.address}
                </span>
                <CopyButton value={item.address} label={`Copy ${item.label} address`} />
                <a
                  href={explorerAddressUrl(item.address)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${item.label} on BscScan`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
