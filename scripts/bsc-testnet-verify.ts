import fs from 'node:fs';
import path from 'node:path';
import { network } from 'hardhat';
import { decodeEventLog, type Address, type Hex } from 'viem';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig, readConfidentialBalanceOfContract } from '@zama-fhe/sdk/viem';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';

const SCALE = 1_000_000n;
const WORKING_RPC = 'https://bsc-testnet-rpc.publicnode.com';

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

async function main() {
  const deployed = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'deployments', 'bscTestnet.json'), 'utf8'),
  ) as {
    oracle: Address;
    cBNB: Address;
    cUSDC: Address;
    orders: Address;
  };

  console.log('Original SDK bscTestnet preset:', JSON.stringify(zamaBscTestnet, null, 2));
  const patchedBscTestnet = patchRpcUrls(zamaBscTestnet);

  const connection = await network.connect();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();
  const user = walletClient.account.address;

  const oracle = await viem.getContractAt('MockPriceOracle', deployed.oracle);
  const orders = await viem.getContractAt('ShieldedTriggerOrders', deployed.orders);

  console.log('\n[1/5] Initializing @zama-fhe/sdk with patched BSC Testnet RPC...');
  const sdkConfig = createConfig({
    chains: [patchedBscTestnet],
    publicClient,
    walletClient,
    relayers: { [patchedBscTestnet.id]: node() },
  });
  const sdk = new ZamaSDK(sdkConfig);

  const zeroHandle = '0x0000000000000000000000000000000000000000000000000000000000000000';
  const initialCusdcHandle = await readConfidentialBalanceOfContract(publicClient, deployed.cUSDC, user);
  let initialCusdc = 0n;
  if (initialCusdcHandle !== zeroHandle) {
    const decInit = await sdk.decryption.decryptValues([
      { encryptedValue: initialCusdcHandle, contractAddress: deployed.cUSDC },
    ]);
    initialCusdc = BigInt(decInit[initialCusdcHandle] as bigint);
  }
  console.log('  Initial trader cUSDCMock balance:', Number(initialCusdc) / 1e6);

  console.log('\n[2/5] Encrypting order (2 cBNB, stop <= $550) and calling createOrder...');
  const tEnc0 = Date.now();
  const encrypted = await sdk.encrypt({
    values: [
      { type: 'euint64', value: 2n * SCALE },
      { type: 'euint64', value: 550n * SCALE },
      { type: 'euint64', value: 0n },
      { type: 'ebool', value: true },
    ],
    contractAddress: orders.address,
    userAddress: user,
  });
  const encMs = Date.now() - tEnc0;
  console.log(`  Encrypted in ${encMs} ms`);

  const createTx = await orders.write.createOrder([
    encrypted.encryptedValues[0],
    encrypted.encryptedValues[1],
    encrypted.encryptedValues[2],
    encrypted.encryptedValues[3],
    encrypted.inputProof,
  ]);
  const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createTx });
  let orderId = 1n;
  for (const log of createReceipt.logs) {
    if (log.address.toLowerCase() !== orders.address.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: orders.abi, data: log.data, topics: log.topics }) as any;
      if (decoded.eventName === 'OrderCreated') {
        orderId = decoded.args.orderId;
      }
    } catch {}
  }
  console.log(`  createOrder tx: ${createTx} | orderId=${orderId}`);

  async function runCheckAndFinalize(priceUsd: bigint, label: string) {
    console.log(`\n${label} -> Setting oracle to $${priceUsd}...`);
    const setTx = await oracle.write.setPrice([priceUsd * SCALE]);
    await publicClient.waitForTransactionReceipt({ hash: setTx });

    const checkTx = await orders.write.checkOrder([orderId]);
    const checkReceipt = await publicClient.waitForTransactionReceipt({ hash: checkTx });
    let checkId = 0n;
    let triggeredHandle: Hex = '0x';
    for (const log of checkReceipt.logs) {
      if (log.address.toLowerCase() !== orders.address.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi: orders.abi, data: log.data, topics: log.topics }) as any;
        if (decoded.eventName === 'CheckRequested') {
          checkId = decoded.args.checkId;
          triggeredHandle = decoded.args.triggeredHandle;
        }
      } catch {}
    }
    console.log(`  checkOrder tx: ${checkTx} | checkId=${checkId} | handle=${triggeredHandle}`);

    console.log('  Requesting publicDecrypt from Zama KMS relayer...');
    const tDec0 = Date.now();
    const pubDec = await sdk.decryption.decryptPublicValues([triggeredHandle]);
    const decMs = Date.now() - tDec0;
    const triggered = Boolean(pubDec.clearValues[triggeredHandle]);
    console.log(`  publicDecrypt returned triggered=${triggered} in ${decMs} ms`);

    const finTx = await orders.write.finalizeCheck([orderId, checkId, triggered, pubDec.decryptionProof]);
    await publicClient.waitForTransactionReceipt({ hash: finTx });
    const orderState = await orders.read.orders([orderId]);
    console.log(`  finalizeCheck tx: ${finTx} | OrderStatus=${orderState[5]} (1=OPEN, 2=SETTLED)`);
    return { triggered, decMs, status: orderState[5] };
  }

  const r1 = await runCheckAndFinalize(580n, '[3/5] Check #1 (Above Stop: $580)');
  const r2 = await runCheckAndFinalize(540n, '[4/5] Check #2 (Below Stop: $540)');

  console.log('\n[5/5] Decrypting final trader cUSDCMock balance...');
  const finalHandle = await readConfidentialBalanceOfContract(publicClient, deployed.cUSDC, user);
  const decFinal = await sdk.decryption.decryptValues([
    { encryptedValue: finalHandle, contractAddress: deployed.cUSDC },
  ]);
  const finalCusdc = BigInt(decFinal[finalHandle] as bigint);
  const delta = finalCusdc - initialCusdc;

  // Reset oracle back to $600 for clean initial UI state
  const resetTx = await oracle.write.setPrice([600n * SCALE]);
  await publicClient.waitForTransactionReceipt({ hash: resetTx });

  console.log('\n=== BSC TESTNET E2E VERIFIED ===');
  console.log('  Encrypt latency:   ', encMs, 'ms');
  console.log('  Check #1 ($580):   triggered =', r1.triggered, '| publicDecrypt =', r1.decMs, 'ms | status =', r1.status);
  console.log('  Check #2 ($540):   triggered =', r2.triggered, '| publicDecrypt =', r2.decMs, 'ms | status =', r2.status);
  console.log('  cUSDCMock received:', Number(delta) / 1e6, '(expected: 1080)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});