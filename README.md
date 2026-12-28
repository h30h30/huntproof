# Huntproof

**Your stop-loss, invisible to hunters.**

Huntproof v3 is a confidential **Stop-Loss**, **Take-Profit**, and **Stop-Limit** protocol ("Shielded Trigger Orders") built with the Zama Protocol (FHEVM + ERC-7984) on BNB Smart Chain Testnet. Order size, trigger price, optional limit floor price, and direction remain encrypted on-chain so MEV bots and whales cannot inspect resting stops and push prices to hunt them.

- **Repository:** [github.com/h30h30/huntproof](https://github.com/h30h30/huntproof)
- **Live App:** [huntproof.vercel.app](https://huntproof.vercel.app/)
- **Demo Video:** [Google Drive](https://drive.google.com/file/d/1jIn0RsXxNPEA4IwUF6nGgqKD6NnQu1SB/view)
- **Network:** BNB Smart Chain Testnet (Chain ID `97`)

---

## Why This Exists

On transparent blockchains, conditional exit orders sit in plaintext. Any market participant can inspect stop levels, estimate liquidation clusters, sweep resting orders with targeted wicks, and profit from forced exits.

Huntproof v3 keeps trigger orders inside FHEVM ciphertexts end-to-end:
- Traders lock confidential `cBNB` (ERC-7984) and encrypt four fields in the browser: `amount` (`euint64`), `triggerPrice` (`euint64`), optional `limitPrice` floor (`euint64`, `0` = market fill), and `isStopLoss` (`ebool`).
- Order direction (Stop-Loss `price <= trigger` vs Take-Profit `price >= trigger`), size, trigger, and limit floor stay encrypted on-chain even after settlement.
- Keepers call `checkOrder(orderId)`. The contract reads `oracle.getPrice()` (Chainlink AggregatorV3 adapter with staleness and round-completeness checks), evaluates trigger and limit conditions homomorphically, and exposes only a single 1-bit boolean (`triggered: true/false`) via Zama KMS `publicDecrypt`.
- On `triggered == true`, `finalizeCheck` verifies the KMS proof via `FHE.checkSignatures`, re-reads the oracle, settles at the conservative price `min(snapshotPrice, currentPrice)`, re-verifies `limitPrice` branchlessly, and pays confidential `cUSDCMock` from the internal vault.

---

## Architectural Trade-Offs

| Settlement Model | Post-Fill Order Size | Trigger Privacy | Execution Latency | Primary Trade-Off |
| :--- | :--- | :--- | :--- | :--- |
| **Confidential Vault Settlement (Huntproof v3)** | **Encrypted** (never revealed in swap logs) | Encrypted (`euint64` + `ebool`) | Single-order pull (~10s KMS proof) | Requires funded ERC-7984 liquidity vault & LP risk management |
| **Public DEX Swap** | **Revealed** on-chain via swap amounts | Encrypted until fill | Single tx | Public AMM trade size exposes exact order size & slippage |
| **k-Threshold Batching** | Batch total revealed | Delayed across batch | High (waits for `k` orders / epoch) | Slow stop-loss protection during sharp sell-offs; leaks aggregate flow |

Huntproof deliberately chooses **confidential vault settlement** over public DEX swaps and `k`-batch delays so individual traders retain fast single-order exits without exposing order size post-fill.

---

## Oracle Integrity Assumption

Privacy against low-cost binary-search probing depends on **oracle integrity**:
- If an attacker can freely overwrite the on-chain oracle price (as with an unlocked mock oracle), they can binary-search `triggerPrice` in `O(log N)` probes.
- In Huntproof v3, **`MockPriceOracle.sol` is owner-locked (`NotOwner`) and reserved strictly for local unit tests**.
- Live deployments wrap **Chainlink `AggregatorV3Interface`** via `ChainlinkPriceOracle.sol`, verifying `answer > 0`, `updatedAt > 0`, `updatedAt <= block.timestamp`, `block.timestamp - updatedAt <= maxStaleAge`, and `answeredInRound >= roundId`, normalizing decimals dynamically to 6-decimal `uint64`.
- **`CHECK_COOLDOWN = 60s`** further rate-limits non-trader probing after every finalized `false` check or expired check.

---

## v3 Architecture & Execution Flow

1. **Client-Side Encryption (`createOrder`):** Encrypts `(amount, triggerPrice, limitPrice, isStopLoss)` inside a Web Worker via `@zama-fhe/sdk` with a single ZK input proof. The contract pulls `cBNB` via `confidentialTransferFrom` and stores the returned `receivedAmount` ciphertext.
2. **Permissionless Homomorphic Check (`checkOrder`):** Enforces `CHECK_TTL` and `CHECK_COOLDOWN`, reads `oracle.getPrice()`, and computes:

```solidity
euint64 encPrice = FHE.asEuint64(currentPrice);
ebool hitStop = FHE.le(encPrice, order.triggerPrice);
ebool hitTakeProfit = FHE.ge(encPrice, order.triggerPrice);
ebool hitTrigger = FHE.select(order.isStopLoss, hitStop, hitTakeProfit);
ebool noLimit = FHE.eq(order.limitPrice, FHE.asEuint64(0));
ebool withinLimit = FHE.or(noLimit, FHE.ge(encPrice, order.limitPrice));
ebool triggered = FHE.and(hitTrigger, withinLimit);
```

3. **Single-Bit KMS Decryption (`publicDecrypt`):** Keeper or UI requests public decryption for `triggeredHandle` (~9 to 12s on BSC Testnet) and receives `(cleartextTriggered, decryptionProof)`.
4. **Proof Verification & Branchless Settlement (`finalizeCheck`):**
   - Verifies the exact stored handle with `FHE.checkSignatures`.
   - If `false`: clears `active`, sets `cooldownUntil = block.timestamp + CHECK_COOLDOWN` (`60s`), and leaves the order `OPEN`.
   - If `true`: re-reads `oracle.getPrice()`, computes `execPrice = min(snapshotPrice, currentPrice)`, marks the order `SETTLED`, and runs `_settleOrder(order, execPrice)`:
     - Re-checks `withinLimit` (`limitPrice == 0 || execPrice >= limitPrice`) branchlessly.
     - Sends `transferPayout = withinLimit ? payout : 0` in `cUSDCMock`.
     - Computes `paidInFull = withinLimit && (actualPaid == payout)` and refunds `order.amount` in `cBNB` if either a flash crash broke `limitPrice` or vault liquidity was insufficient.

---

## v3 Security Properties

- **Confidential Stop-Limit (Scam-Wick Protection):** Optional encrypted `limitPrice` (`0` = market fill) prevents filling during flash crashes below a trader's floor, both at `checkOrder` time and branchlessly during `_settleOrder` if price crashes inside the 90-second decryption window. Full `cBNB` is refunded and the order closes as `SETTLED` without leaking `limitPrice`.
- **Cancel-Griefing Protection (`CHECK_COOLDOWN = 60s`):** After any finalized `false` check or expired unfinalized check, non-traders revert with `CheckCooldownActive()` for 60 seconds. Traders are guaranteed an unobstructed window to call `cancelOrder` and may bypass cooldown for their own checks.
- **No Free Option Against the Vault (`min` Price + Active-Check Cancel Lock):** `cancelOrder` reverts with `CheckStillActive()` while `pending.active && block.timestamp < pending.expiresAt`. Settlement uses `min(snapshotPrice, currentPrice)` so traders cannot wait for deeper drops to sell above market into the vault.
- **90-Second Pending Check TTL (`CHECK_TTL = 90s`):** Abandoned checks expire after 90s, reject `finalizeCheck` with `CheckExpired()`, unlock trader `cancelOrder`, and allow external keeper overwrite after `TTL + CHECK_COOLDOWN` (150s).
- **Branchless Vault-Shortfall Refund (ERC-7984 Silent-Zero Guard):** If the vault lacks `cUSDCMock`, `confidentialTransfer` returns `0` instead of reverting. `FHE.select` refunds full `cBNB` automatically and still transitions the order to `SETTLED` so vault balances and `order.amount` do not leak through status branching.
- **Owner-Locked Test Oracle:** `MockPriceOracle.setPrice` reverts with `NotOwner()` for non-owners and is strictly limited to local unit tests.

---

## Confidentiality Matrix: What Stays Encrypted

| Field / State | On-Chain Type | Order Owner (Trader) | Public / MEV Hunter |
| :--- | :--- | :--- | :--- |
| Order size (`cBNB`) | `euint64` | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only, even after `SETTLED`) |
| Trigger price (`USD`) | `euint64` | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only, even after `SETTLED`) |
| Limit floor price (`Stop-Limit`) | `euint64` | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only; `0` = market) |
| Order direction (Stop-Loss vs Take-Profit) | `ebool` | Decryptable via EIP-712 permit | Never directly decrypted (may be inferred from prior probes) |
| Trader `cBNB` & `cUSDCMock` balances | `euint64` (ERC-7984) | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only) |
| Settlement payout amount | `euint128 -> euint64` | Inside decrypted `cUSDCMock` balance | Hidden (`confidentialTransfer`) |
| Check boolean result | `1-bit bool` | Public after KMS reveal | Public (`triggered: true/false`) |
| Execution price at settlement | `uint64` | Public | Public (`min(snapshotPrice, currentPrice)`) |

---

## Information Leakage Model (Bounded Range Disclosure)

Huntproof does **not** claim zero leakage:
- Each finalized `triggered: false` probe reveals that the condition was not satisfied at that oracle price (note: for a stop-limit, `false` can mean either price did not reach `triggerPrice` OR price crashed below `limitPrice`).
- Narrowing the hidden trigger range requires moving a tamper-resistant oracle (e.g., Chainlink) while rate-limited by `CHECK_COOLDOWN = 60s`.
- `OrderSettled` reveals only `min(snapshotPrice, currentPrice)`; `amount`, `triggerPrice`, and `limitPrice` are never decrypted on-chain.
- Order direction is never directly decrypted, though observers may infer it from the sequence of prior failed checks relative to settlement price.

---

## Live v3 Deployment on BNB Smart Chain Testnet (Chain ID `97`)

Huntproof v3 is deployed live on BSC Testnet (recorded in `deployments/bscTestnet.json`). The vault in `ShieldedTriggerOrders v3` is seeded with **50,000 official `cUSDCMock`** ([vault wrap tx](https://testnet.bscscan.com/tx/0x4d223f6e37f22e4f31d21550f7031d2be1956f2e9929afae352611e655e3eaa3)).

| Contract | Role | Address (BscScan Testnet) |
| :--- | :--- | :--- |
| `ShieldedTriggerOrders` (v3) | FHEVM Stop-Loss, Take-Profit & Stop-Limit engine with `CHECK_COOLDOWN = 60s` & vault settlement | [`0xe226731d232cb6b801b6d683e481750af7aec440`](https://testnet.bscscan.com/address/0xe226731d232cb6b801b6d683e481750af7aec440) |
| `ChainlinkPriceOracle` | Read-only Chainlink adapter (6-decimal `uint64`, `maxStaleAge = 7200s`) | [`0xb09c4fa601c39c4882a199c4307473df9fb8223f`](https://testnet.bscscan.com/address/0xb09c4fa601c39c4882a199c4307473df9fb8223f) |
| Chainlink BNB/USD Feed (`AggregatorV3`) | Decentralized BNB/USD feed (`8` decimals, verified live snapshot `$458.75`) | [`0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526`](https://testnet.bscscan.com/address/0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526) |
| `TestConfidentialToken` (`cBNB`) | ERC-7984 base collateral (6 decimals) | [`0x5611b1621e76af2deffac8c6187d141e7ab029e9`](https://testnet.bscscan.com/address/0x5611b1621e76af2deffac8c6187d141e7ab029e9) |
| Official `cUSDCMock` | Zama ERC-7984 settlement quote token (6 decimals) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| Official `USDCMock` | Underlying ERC-20 wrapped for vault liquidity | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) |

---

## Automated Keeper CLI (`keeper/run-keeper.ts`)

Huntproof v3 includes a strictly typed keeper script that monitors `ChainlinkPriceOracle`, scans `OPEN` orders, respects `pending.active`, `expiresAt`, and `cooldownUntil`, executes `checkOrder`, fetches Zama KMS `publicDecrypt` proofs, and submits `finalizeCheck`.

```bash
# Safe read-only single pass (no private key required)
npm run keeper -- --once --dry-run

# Live single pass (requires KEEPER_PRIVATE_KEY or BSC_TESTNET_PRIVATE_KEY)
KEEPER_PRIVATE_KEY=0x... npm run keeper -- --once

# Continuous loop (default 15s polling; override via --interval=30000)
KEEPER_PRIVATE_KEY=0x... npm run keeper -- --interval=20000
```

Optional environment overrides: `BSC_TESTNET_RPC_URL`, `ORDERS_ADDRESS`, `ORACLE_ADDRESS`.

---

## Testing, Deployment & Frontend

### 1. Contracts & Hardhat Tests (`31` Passing)
```bash
npm install
npx hardhat compile
npx hardhat test
```

- **`test/Oracles.ts` (11 tests):** `MockPriceOracle` owner lock & zero-price guard; `ChainlinkPriceOracle` 4/6/8/18-decimal normalization, metadata readout, `answer <= 0`, stale/zero/future `updatedAt`, incomplete rounds, constructor validation, and `uint64` overflow.
- **`test/ShieldedTriggerOrders.ts` (20 tests):** Market stop-loss & take-profit fills, exact boundary checks, Stop-Limit scam-wick skipping & recovery fill, flash-crash during 90s decrypt window (branchless `cBNB` refund), `min(snapshotPrice, currentPrice)` free-option protection (stop-loss & take-profit), active-check cancel lock, 60s `CHECK_COOLDOWN` after false & expired checks, trader cancel guarantee & cooldown bypass, `CheckExpired` recovery, vault liquidity shortfall silent-zero refund, and access-control checks.

### 2. Deploy v3 to BSC Testnet (when ready)
```bash
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npm run deploy:v3:bscTestnet
```
Optional env flags: `CHAINLINK_FEED_ADDRESS`, `CHAINLINK_MAX_STALE_AGE` (default `7200`), `VAULT_SEED_USDC` (default `50000`), `FRESH_TOKENS=1`.

### 3. Frontend (`frontend/`)
```bash
cd frontend
npm install
npm run dev
```

Even before connecting a wallet, the frontend loads live **Chainlink BNB/USD** price & last-updated metadata, **All Orders** (showing encrypted handles for `amount`, `triggerPrice`, `limitPrice`, and `isStopLoss` even on `SETTLED` orders), **On-Chain Probe History**, and the **Visibility Map**. Set `VITE_ORDERS_ADDRESS` and `VITE_ORACLE_ADDRESS` after deploying v3 to point the UI at the new contracts.

---

## License

MIT
