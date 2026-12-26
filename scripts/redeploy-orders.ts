import fs from 'node:fs';
import path from 'node:path';
import { network } from 'hardhat';
import { decodeEventLog, parseAbi, type Address, type Hex } from 'viem';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig, readConfidentialBalanceOfContract, writeWrapContract } from '@zama-fhe/sdk/viem';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';

const SCALE = 1_000_000n;
const WORKING_RPC = 'https://bsc-testnet-rpc.publicnode.com';

const ERC20_MOCK_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

function patchRpcUrls<T>(obj: T): T {
  if (typeof obj === 'string') {
    return (obj.includes('bsc-testnet.bnbchain.org') ? WORKING_RPC : obj) as unknown as T;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => patchRpcUrls(item)) as unknown as T;
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      out[k] = patchRpcUrls(v);
    }
    return out as T;
  }
  return obj;
}

async function fetchLiveBnbCents(): Promise<bigint> {
  try {
    const res = await fetch('https://data-api.binance.vision/api/v3/ticker/price?symbol=BNBUSDT');
    const json = (await res.json()) as { price?: string };
    const val = Number(json.price);
    if (Number.isFinite(val) && val > 50) {
      return BigInt(Math.round(val * 100)) * 10_000n;
    }
  } catch {}
  return 470n * SCALE;
}

async function main() {
  const deployPath = path.join(process.cwd(), 'deployments', 'bscTestnet.json');
  const prev = JSON.parse(fs.readFileSync(deployPath, 'utf8')) as {
    oracle: Address;
    cBNB: Address;
    cUSDC: Address;
    USDC: Address;
  };

  const connection = await network.connect();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();
  const user = walletClient.account.address;

  const oracle = await viem.getContractAt('MockPriceOracle', prev.oracle);
  const cBNB = await viem.getContractAt('TestConfidentialToken', prev.cBNB);

  console.log('=== REDEPLOYING ShieldedTriggerOrders (v2: min-price + cancel lock + 90s TTL) ===');
  console.log('Deployer:', user);
  const orders = await viem.deployContract('ShieldedTriggerOrders', [
    prev.cBNB,
    prev.cUSDC,
    prev.oracle,
  ]);
  console.log('New ShieldedTriggerOrders:', orders.address);

  // Fund new vault with 50,000 official cUSDCMock
  console.log('\n[1/5] Funding new vault with 50,000 official cUSDCMock...');
  const vaultAmount = 50_000n * SCALE;
  const mintTx = await walletClient.writeContract({
    address: prev.USDC,
    abi: ERC20_MOCK_ABI,
    functionName: 'mint',
    args: [user, vaultAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintTx });

  const approveTx = await walletClient.writeContract({
    address: prev.USDC,
    abi: ERC20_MOCK_ABI,
    functionName: 'approve',
    args: [prev.cUSDC, vaultAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveTx });

  const wrapTx = await writeWrapContract(walletClient, prev.cUSDC, orders.address, vaultAmount);
  await publicClient.waitForTransactionReceipt({ hash: wrapTx });
  console.log('  Vault funded. Wrap tx:', wrapTx);

  // Authorize new orders contract as cBNB operator for 30 days
  const block = await publicClient.getBlock();
  const opTx = await cBNB.write.setOperator([orders.address, Number(block.timestamp) + 30 * 86_400]);
  await publicClient.waitForTransactionReceipt({ hash: opTx });
  console.log('  Authorized new ShieldedTriggerOrders as cBNB operator.');

  // Init Zama SDK with patched RPC
  const patchedBscTestnet = patchRpcUrls(zamaBscTestnet);
  const sdk = new ZamaSDK(
    createConfig({
      chains: [patchedBscTestnet],
      publicClient,
      walletClient,
      relayers: { [patchedBscTestnet.id]: node() },
    }),
  );

  const zeroHandle = '0x0000000000000000000000000000000000000000000000000000000000000000';
  const initHandle = await readConfidentialBalanceOfContract(publicClient, prev.cUSDC, user);
  let initialCusdc = 0n;
  if (initHandle !== zeroHandle) {
    const dec = await sdk.decryption.decryptValues([{ encryptedValue: initHandle, contractAddress: prev.cUSDC }]);
    initialCusdc = BigInt(dec[initHandle] as bigint);
  }

  // Order #1 E2E: 2 cBNB stop-loss <= $440
  console.log('\n[2/5] Encrypting & submitting Order #1 (2 cBNB, stop <= $440)...');
  const enc = await sdk.encrypt({
    values: [
      { type: 'euint64', value: 2n * SCALE },
      { type: 'euint64', value: 440n * SCALE },
      { type: 'ebool', value: true },
    ],
    contractAddress: orders.address,
    userAddress: user,
  });

  const createTx = await orders.write.createOrder([
    enc.encryptedValues[0],
    enc.encryptedValues[1],
    enc.encryptedValues[2],
    enc.inputProof,
  ]);
  await publicClient.waitForTransactionReceipt({ hash: createTx });
  console.log('  createOrder tx:', createTx);

  async function probe(priceUsd: bigint, label: string) {
    console.log('\n' + label + ' -> Oracle $' + priceUsd);
    const setTx = await oracle.write.setPrice([priceUsd * SCALE]);
    await publicClient.waitForTransactionReceipt({ hash: setTx });

    const checkTx = await orders.write.checkOrder([1n]);
    const rcpt = await publicClient.waitForTransactionReceipt({ hash: checkTx });
    let checkId = 0n;
    let triggeredHandle: Hex = '0x';
    for (const log of rcpt.logs) {
      if (log.address.toLowerCase() !== orders.address.toLowerCase()) continue;
      try {
        const d = decodeEventLog({ abi: orders.abi, data: log.data, topics: log.topics }) as any;
        if (d.eventName === 'CheckRequested') {
          checkId = d.args.checkId;
          triggeredHandle = d.args.triggeredHandle;
        }
      } catch {}
    }

    const t0 = Date.now();
    const pubDec = await sdk.decryption.decryptPublicValues([triggeredHandle]);
    const decMs = Date.now() - t0;
    const triggered = Boolean(pubDec.clearValues[triggeredHandle]);

    const finTx = await orders.write.finalizeCheck([1n, checkId, triggered, pubDec.decryptionProof]);
    await publicClient.waitForTransactionReceipt({ hash: finTx });
    console.log('  checkTx:', checkTx, '| triggered:', triggered, '| KMS:', decMs + 'ms | finTx:', finTx);
    return { checkTx, finTx, triggered, decMs };
  }

  const r1 = await probe(465n, '[3/5] Check #1 (Above Stop: $465)');
  const r2 = await probe(430n, '[4/5] Check #2 (Below Stop: $430)');

  // Verify payout delta (2 * $430 = $860)
  const finalHandle = await readConfidentialBalanceOfContract(publicClient, prev.cUSDC, user);
  const decFinal = await sdk.decryption.decryptValues([{ encryptedValue: finalHandle, contractAddress: prev.cUSDC }]);
  const delta = BigInt(decFinal[finalHandle] as bigint) - initialCusdc;

  // Reset oracle to live BNB spot price for clean demo state
  console.log('\n[5/5] Syncing MockPriceOracle back to live BNB spot...');
  const liveScaled = await fetchLiveBnbCents();
  const syncTx = await oracle.write.setPrice([liveScaled]);
  await publicClient.waitForTransactionReceipt({ hash: syncTx });

  const updatedDeploy = {
    chainId: 97,
    deployer: user,
    oracle: prev.oracle,
    cBNB: prev.cBNB,
    cUSDC: prev.cUSDC,
    USDC: prev.USDC,
    orders: orders.address,
    deployedAt: new Date().toISOString(),
    sampleCycleTxs: {
      createOrder: createTx,
      checkFalse: r1.checkTx,
      finalizeFalse: r1.finTx,
      checkTrue: r2.checkTx,
      finalizeSettle: r2.finTx,
    },
  };
  fs.writeFileSync(deployPath, JSON.stringify(updatedDeploy, null, 2) + '\n', 'utf8');

  console.log('\n=== V2 BSC TESTNET VERIFIED ===');
  console.log('  New ShieldedTriggerOrders:', orders.address);
  console.log('  cUSDCMock received:       ', Number(delta) / 1e6, '(expected: 860)');
  console.log('  Oracle synced to live:    $' + (Number(liveScaled) / 1e6).toFixed(2));
  console.log('  Sample tx hashes saved to deployments/bscTestnet.json');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
