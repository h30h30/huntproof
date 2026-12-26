# Huntproof

**Your stop-loss, invisible to hunters.**

Huntproof is a confidential stop-loss and take-profit protocol ("Shielded Trigger Orders") built with the Zama Protocol (FHEVM + ERC-7984) on BNB Smart Chain Testnet. Order size, trigger price, and order direction stay encrypted on-chain so MEV bots and whales cannot read resting stops and push prices to hunt them.

- **Repository:** [github.com/h30h30/huntproof](https://github.com/h30h30/huntproof)
- **Live App:** [huntproof.vercel.app](https://huntproof.vercel.app/)
- **Demo Video:** [Google drive](https://drive.google.com/file/d/1jIn0RsXxNPEA4IwUF6nGgqKD6NnQu1SB/view)
- **Network:** BNB Smart Chain Testnet (Chain ID `97`)

---

## Why This Exists

On transparent blockchains, conditional exit orders sit in plaintext. Any market participant can inspect stop levels, estimate liquidation clusters, push price just past a trigger level, and sweep resting orders before price rebounds.

Huntproof moves trigger state into FHEVM ciphertexts:
- Traders lock confidential `cBNB` (ERC-7984) and submit encrypted `amount` (`euint64`), `triggerPrice` (`euint64`), and `isStopLoss` (`ebool`).
- Order direction (Stop-Loss `price <= trigger` vs Take-Profit `price >= trigger`) is stored encrypted and never directly decrypted on-chain.
- Any keeper or caller can run `checkOrder(orderId)`. The contract reads the current price from the on-chain oracle, evaluates the condition homomorphically, and exposes only a single 1-bit boolean (`triggered: true/false`) via Zama KMS `publicDecrypt`.
- When `triggered == true`, `finalizeCheck` verifies the KMS signature on-chain with `FHE.checkSignatures`, settles at the conservative price `min(snapshotPrice, currentPrice)`, and pays out confidential official `cUSDCMock` from the contract vault without ever decrypting the order size or exact trigger level.

---

## Architecture & Execution Flow

1. **Client-Side Encryption (`createOrder`):** The browser encrypts `(amount, triggerPrice, isStopLoss)` inside a Web Worker using `@zama-fhe/sdk` and submits a single ZK input proof to `ShieldedTriggerOrders`. The contract pulls `cBNB` via `confidentialTransferFrom` and stores the actual returned ciphertext (`receivedAmount`).
2. **Permissionless Homomorphic Check (`checkOrder`):** Anyone can call `checkOrder(orderId)`. The contract reads `oracle.getPrice()` directly (never trusting caller-supplied prices) and evaluates:

```solidity
ebool hitStop = FHE.le(encPrice, order.triggerPrice);
ebool hitTakeProfit = FHE.ge(encPrice, order.triggerPrice);
ebool triggered = FHE.select(order.isStopLoss, hitStop, hitTakeProfit);
FHE.makePubliclyDecryptable(triggered);
```

3. **Single-Bit KMS Decryption (`publicDecrypt`):** The client requests public decryption for `triggeredHandle` from the Zama KMS relayer (~9 to 12 seconds on BSC Testnet) and receives `(cleartextTriggered, decryptionProof)`.
4. **On-Chain Proof Verification & Confidential Settlement (`finalizeCheck`):** The contract verifies the exact stored handle for `(orderId, checkId)` with `FHE.checkSignatures`. If `false`, the order remains `OPEN`. If `true`, the contract re-reads `oracle.getPrice()`, settles at `min(snapshotPrice, currentPrice)` using `euint128` math to avoid overflow, and transfers official `cUSDCMock`.

---

## Confidentiality Design: What Stays Encrypted & Who Can Decrypt

| Field / State | On-Chain Type | Order Owner (Trader) | Public / MEV Hunter |
| :--- | :--- | :--- | :--- |
| Order size (`cBNB`) | `euint64` | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only) |
| Trigger price (`USD`) | `euint64` | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only) |
| Order direction (Stop-Loss vs Take-Profit) | `ebool` | Decryptable via EIP-712 permit | Never directly decrypted (may be inferred from probe history) |
| Trader `cBNB` and `cUSDCMock` balances | `euint64` (ERC-7984) | Decryptable via EIP-712 permit | Hidden (`bytes32` handle only) |
| Settlement payout amount | `euint128 -> euint64` | Visible inside decrypted `cUSDCMock` balance | Hidden (`confidentialTransfer`) |
| Trader address & order status | `address`, `uint8` | Public | Public (`OPEN`, `SETTLED`, `CANCELLED`) |
| Oracle check result | `1-bit bool` | Public after KMS reveal | Public (`triggered: true` or `false`) |
| Execution price at settlement | `uint64` | Public | Public (`executionPrice` in `OrderSettled`) |

---

## Information Leakage Model (Bounded Range Disclosure)

Huntproof does **not** claim zero information leakage. Making information boundaries explicit is essential for financial privacy systems:

- **What each `false` probe reveals:** If a check at oracle price `P` finalizes as `triggered: false`, observers learn one bound: the order did not trigger at `P`.
- **Why blind probing is expensive:** Because `checkOrder` reads only the on-chain oracle price (not an arbitrary user input), narrowing the trigger band further requires actually moving the real market oracle price and absorbing real execution slippage, market impact, and gas across repeated attempts.
- **What settlement reveals:** When an order executes, `OrderSettled` reveals the public `executionPrice` (`min(snapshotPrice, currentPrice)`), bounding the trigger relative to prior checks. Order size and exact trigger price are never decrypted on-chain.
- **Order direction inference:** While `isStopLoss` is never directly decrypted on-chain, an observer may infer the direction from check sequencing (for example, if an order triggers at a price lower than an earlier `false` probe, it was likely a stop-loss).

---

## Contract Safety & Edge-Case Protections

- **No Free Option Against the Vault (`min` Execution Price + Cancel Lock):** During an active pending check, `cancelOrder` reverts with `CheckStillActive()`, preventing a trader from seeing `triggered: true` off-chain and cancelling if price rebounds. In addition, `finalizeCheck` re-reads `oracle.getPrice()` and settles at `min(snapshotPrice, currentPrice)` so traders cannot wait for further price drops to sell above market into the vault.
- **Pending Check Expiry (`CHECK_TTL = 90s`):** Only one active check is allowed per order to prevent stale proof replays. If a caller starts `checkOrder` and abandons finalization, any keeper can overwrite it with a fresh `checkId` (or the trader can cancel) once the 90-second window expires. Anyone can also finalize the active check directly in ~10s.
- **Replay Protection on KMS Proofs:** `finalizeCheck` binds `FHE.checkSignatures` to the exact `triggeredHandle` stored in `pendingChecks[orderId]` for the current `checkId` and rejects expired checks (`block.timestamp >= expiresAt`).
- **Overflow-Safe Payout Math:** Both `cBNB` amounts and oracle prices use 6 decimals (`PRICE_SCALE = 1_000_000`). Settlement upcasts to `euint128` before multiplying (`FHE.mul(FHE.asEuint128(amount), uint128(execPrice))`) and divides by plaintext `PRICE_SCALE` before casting back to `euint64`.
- **ERC-7984 Silent-Zero Guards & Vault Liquidity Behavior:** ERC-7984 transfers return `0` instead of reverting on insufficient balance so balances do not leak:
  1. On `createOrder`, the contract stores `receivedAmount` returned by `confidentialTransferFrom`, preventing zero-collateral orders.
  2. On settlement, if the vault lacks `cUSDCMock` (`actualPaid != payout`), `FHE.select` automatically refunds the trader's full `cBNB` without reverting. Note that the order still transitions to `SETTLED` so vault liquidity cannot leak through a public status branch; in that edge case, the trader gets their `cBNB` back immediately and no longer has an active stop-loss until they place a new order.

---

## Live Deployment on BNB Smart Chain Testnet (Chain ID 97)

All contracts are deployed and verified end-to-end on BSC Testnet. The settlement vault in `ShieldedTriggerOrders` is funded with **50,000 official `cUSDCMock`** ([wrap tx](https://testnet.bscscan.com/tx/0x8d08a37562b5e30923bad3fb587fd0f9283bfcf9d55d3a395de9ce6b266862a9)).

| Contract | Role | Address (BscScan Testnet) |
| :--- | :--- | :--- |
| `ShieldedTriggerOrders` | Core FHEVM trigger engine, KMS proof verifier & settlement vault | [`0xc68984194910e4dd4062c6e5476b3b8aac2b6567`](https://testnet.bscscan.com/address/0xc68984194910e4dd4062c6e5476b3b8aac2b6567) |
| `MockPriceOracle` | Testnet BNB/USD oracle (6 decimals; `setPrice` is permissionless for demo testing) | [`0x249f5f738a6630ac43b4990ab41d88398e219a98`](https://testnet.bscscan.com/address/0x249f5f738a6630ac43b4990ab41d88398e219a98) |
| `TestConfidentialToken` (`cBNB`) | ERC-7984 confidential base collateral with testnet `faucetMint` | [`0x5611b1621e76af2deffac8c6187d141e7ab029e9`](https://testnet.bscscan.com/address/0x5611b1621e76af2deffac8c6187d141e7ab029e9) |
| Official `cUSDCMock` | Zama ERC-7984 confidential settlement token (6 decimals) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| Official `USDCMock` | Underlying ERC-20 wrapped into `cUSDCMock` for vault liquidity | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) |

### Verified On-Chain Full Cycle (Order #1 on BSC Testnet)

Full lifecycle executed for an encrypted stop-loss (`2 cBNB`, trigger `<= $440`):
1. **`createOrder`:** [`0x5cd9713f...2bef`](https://testnet.bscscan.com/tx/0x5cd9713f2db39d00676f5a3c966f91fcf37f2d49957106245d26e40242f72bef)
2. **Probe #1 at `$465` (above stop -> `triggered: false`, KMS 9.4s):**
   - `checkOrder`: [`0x969152c7...ff10`](https://testnet.bscscan.com/tx/0x969152c74ada956c1d8a59c8239e60258ccbb2bc0cdd089de514706baf2aff10)
   - `finalizeCheck`: [`0x88f5d192...12de`](https://testnet.bscscan.com/tx/0x88f5d1924d8284ed4431e725ebb5a875813bebc816767a1d48133506971812de)
3. **Probe #2 at `$430` (below stop -> `triggered: true`, KMS 11.0s, settled `860 cUSDCMock`):**
   - `checkOrder`: [`0x869524ba...586f`](https://testnet.bscscan.com/tx/0x869524ba327ad22a4c6ec21083d7c0b6286101e4fd3c83d24d02e7c8cb59586f)
   - `finalizeCheck`: [`0x606ce69f...d468`](https://testnet.bscscan.com/tx/0x606ce69f39a993407a8356b9f234acb838e5e5a71bcd4c21ac2d19170e73d468)

---

## Repository Structure

```text
.
|-- contracts/
|   |-- ShieldedTriggerOrders.sol   # Core FHEVM orderbook, check/finalize flow, vault settlement
|   |-- MockPriceOracle.sol         # Permissionless testnet BNB/USD oracle for demo & overrides
|   `-- TestConfidentialToken.sol   # ERC-7984 confidential cBNB test token with faucetMint
|-- test/
|   `-- ShieldedTriggerOrders.ts    # Hardhat 3 + FHEVM tests (5 tests covering all safety guards)
|-- scripts/
|   |-- bsc-testnet-e2e.ts          # Full fresh BSC Testnet deploy, vault funding, and E2E check
|   |-- redeploy-orders.ts          # Redeploy ShieldedTriggerOrders reusing oracle/cBNB + E2E check
|   `-- bsc-testnet-verify.ts       # Run live E2E cycle against existing deployments/bscTestnet.json
|-- deployments/
|   `-- bscTestnet.json             # Deployed contract addresses and sample tx hashes
`-- frontend/                       # Vite + React + TypeScript + viem + @zama-fhe/sdk web app
```

---

## Running Locally & E2E Verification

### Prerequisites
- Node.js `>= 22.23.4`
- A browser wallet (MetaMask, Rabby, OKX, Trust) with a small amount of BSC Testnet `tBNB` for gas

### 1. Contracts & Local FHEVM Tests
```bash
npm install
npx hardhat compile
npm test
```

The 5 tests in `test/ShieldedTriggerOrders.ts` verify:
1. Hidden stop-loss execution (`price <= trigger`) and confidential `cUSDC` settlement.
2. `min(snapshotPrice, currentPrice)` settlement on both further price drops and rebounds (eliminating free options against the vault).
3. Hidden take-profit execution (`price >= trigger`) via the encrypted direction flag.
4. Active-check cancel lock plus 90-second `CHECK_TTL` unlock for both trader cancel and keeper overwrite.
5. ERC-7984 silent-zero vault guard refunding full `cBNB` and closing the order as `SETTLED` when vault liquidity is insufficient.

### 2. Live BSC Testnet E2E Script
Configure Hardhat keystore variables (`BSC_TESTNET_RPC_URL=https://bsc-testnet-rpc.publicnode.com` and `BSC_TESTNET_PRIVATE_KEY` with `0x` prefix):
```bash
npx hardhat keystore set BSC_TESTNET_RPC_URL
npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY
npx hardhat run scripts/bsc-testnet-verify.ts --network bscTestnet
```

### 3. Live Web App (Connected to BSC Testnet)
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Even before connecting a wallet, the app reads live on-chain oracle prices, ciphertext handles, and probe history directly from BSC Testnet.

> **RPC Note:** The default `@zama-fhe/sdk` BSC Testnet chain preset points to `https://bsc-testnet.bnbchain.org/`, which fails in several regions. Both the verification scripts and frontend deep-clone the preset and route reads through `https://bsc-testnet-rpc.publicnode.com` (with fallback to `https://data-seed-prebsc-1-s1.bnbchain.org:8545`).

### 4. Testing with One Wallet (Judge Quickstart)
1. Connect any EIP-6963 wallet and approve the automatic switch to **BSC Testnet (Chain ID 97)**.
2. In **Wallet & Tokens**, click **Mint 10 test cBNB** and **Authorize operator** (`setOperator`).
3. In **Orders**, create a shielded Stop-Loss or Take-Profit order (browser WASM encryption takes ~12 to 18s).
4. In **Overview**, sync the simulated oracle to **Live BNB Spot** or shift it with the override slider, then run **Check & Finalize** (~9 to 12s KMS `publicDecrypt`) to compare blind encrypted probing against the exposed plaintext stop-loss on the left.
5. Return to **Wallet & Tokens** and click **Decrypt my balances** to verify your updated `cBNB` and `cUSDCMock` holdings locally via EIP-712 permit.

---

## Known Limitations & Path to Mainnet

- **Permissionless Testnet Oracle -> Decentralized Feeds:** Anyone can call `MockPriceOracle.setPrice()` on testnet so judges can simulate stop-hunting in under a minute. On mainnet, `ShieldedTriggerOrders` takes a production Chainlink or Pyth adapter address in its constructor with staleness (`updatedAt`) and heartbeat validation.
- **Check-Spamming / Griefing Protection:** Because `checkOrder` is permissionless and locks an order until finalized or expired (`90s`), a griefing caller could repeatedly open checks at non-trigger prices to temporarily delay an execution window (keepers can still finalize each check in ~10s, or wait out TTL). Production deployment should require a minimum oracle price delta since the previous check or a small refundable keeper bond forfeited if unfinalized.
- **Internal Settlement Vault -> Confidential Liquidity Pools:** Settling against a public AMM/DEX would leak exact swap sizes on-chain. Mainnet deployment pairs `ShieldedTriggerOrders` with LP-funded ERC-7984 liquidity vaults (earning spread/fees) or private RFQ market makers.
- **Keeper Execution & Price Rebounds:** Because trigger evaluation is pull-based (`checkOrder` -> `publicDecrypt` -> `finalizeCheck`), a brief wick that rebounds before a check lands can be missed, and fast keeper finalization is required so triggered orders do not expire unfinalized after 90s. Mainnet pairs this with incentivized automated keeper networks (Gelato / Chainlink Automation + KMS relayer workers).

- **Vault Governance, Withdrawals & Audit Path:** On testnet, depositLiquidity is owner-only without an LP withdrawal path or pause control. Production deployment requires audited LP accounting for confidential vault withdrawals, multisig/timelock administration, a non-custodial circuit breaker (pausing new orders without blocking user cancellations), and an external FHE ACL security audit.

---

## License

MIT
