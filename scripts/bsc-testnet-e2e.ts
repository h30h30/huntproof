import fs from 'node:fs';
import path from 'node:path';
import { network } from 'hardhat';
import { decodeEventLog, parseAbi, type Address, type Hex } from 'viem';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig, readConfidentialBalanceOfContract, writeWrapContract } from '@zama-fhe/sdk/viem';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';

const SCALE = 1_000_000n;
const OFFICIAL_CUSDC: Address = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const OFFICIAL_USDC: Address = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';

const ERC20_MOCK_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

async function main() {
  const connection = await network.connect();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();
  const user = walletClient.account.address;

  console.log('=== BSC TESTNET E2E DEPLOY & VERIFY ===');
  console.log('Deployer / Trader:', user);
  const tBnbBal = await publicClient.getBalance({ address: user });
  console.log('tBNB Balance:', Number(tBnbBal) / 1e18, 'tBNB');

  // 1) Deploy contracts
  console.log('\n[1/7] Deploying MockPriceOracle ($600), TestConfidentialToken (cBNB), ShieldedTriggerOrders...');
  const oracle = await viem.deployContract('MockPriceOracle', [600n * SCALE]);
  const cBNB = await viem.deployContract('TestConfidentialToken', ['Confidential BNB (Test)', 'cBNB', '']);
  const orders = await viem.deployContract('ShieldedTriggerOrders', [
    cBNB.address,
    OFFICIAL_CUSDC,
    oracle.address,
  ]);

  console.log('  MockPriceOracle:      ', oracle.address);
  console.log('  TestConfidentialBNB:  ', cBNB.address);
  console.log('  Official cUSDCMock:   ', OFFICIAL_CUSDC);
  console.log('  ShieldedTriggerOrders:', orders.address);

  fs.writeFileSync(
    path.join(process.cwd(), 'deployments', 'bscTestnet.json'),
    JSON.stringify(
      {
        chainId: 97,
        deployer: user,
        oracle: oracle.address,
        cBNB: cBNB.address,
        cUSDC: OFFICIAL_CUSDC,
        USDC: OFFICIAL_USDC,
        orders: orders.address,
        deployedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  // 2) Fund Vault with 50,000 official cUSDCMock + mint 10 cBNB to trader
  console.log('\n[2/7] Minting 50,000 USDCMock, wrapping into Vault cUSDCMock, and minting 10 cBNB...');
  const vaultAmount = 50_000n * SCALE;
  const mintUsdcTx = await walletClient.writeContract({
    address: OFFICIAL_USDC,
    abi: ERC20_MOCK_ABI,
    functionName: 'mint',
    args: [user, vaultAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintUsdcTx });

  const approveTx = await walletClient.writeContract({
    address: OFFICIAL_USDC,
    abi: ERC20_MOCK_ABI,
    functionName: 'approve',
    args: [OFFICIAL_CUSDC, vaultAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveTx });

  const wrapTx = await writeWrapContract(walletClient, OFFICIAL_CUSDC, orders.address, vaultAmount);
  await publicClient.waitForTransactionReceipt({ hash: wrapTx });
  console.log('  Vault funded with 50,000 official cUSDCMock. Wrap tx:', wrapTx);

  const mintBnbTx = await cBNB.write.faucetMint([user, 10n * SCALE]);
  await publicClient.waitForTransactionReceipt({ hash: mintBnbTx });

  const latestBlock = await publicClient.getBlock();
  const opTx = await cBNB.write.setOperator([orders.address, Number(latestBlock.timestamp) + 86_400]);
  await publicClient.waitForTransactionReceipt({ hash: opTx });
  console.log('  Trader minted 10 cBNB & authorized operator.');

  // 3) Init Zama SDK for BSC Testnet
  console.log('\n[3/7] Initializing @zama-fhe/sdk on BSC Testnet...');
  const sdkConfig = createConfig({
    chains: [zamaBscTestnet],
    publicClient,
    walletClient,
    relayers: { [zamaBscTestnet.id]: node() },
  });
  const sdk = new ZamaSDK(sdkConfig);

  // Read trader initial cUSDC handle (in case wallet already held some)
  const initialCusdcHandle = await readConfidentialBalanceOfContract(publicClient, OFFICIAL_CUSDC, user);
  let initialCusdc = 0n;
  if (initialCusdcHandle !== '0x0000000000000000000000000000000000000000000000000000000000000000') {
    const decInit = await sdk.decryption.decryptValues([
      { encryptedValue: initialCusdcHandle, contractAddress: OFFICIAL_CUSDC },
    ]);
    initialCusdc = BigInt(decInit[initialCusdcHandle] as bigint);
  }
  console.log('  Initial trader cUSDCMock balance:', Number(initialCusdc) / 1e6);

  // 4) Encrypt & createOrder (2 cBNB, trigger $550, stop-loss = true)
  console.log('\n[4/7] Encrypting order (2 cBNB, stop <= $550) and calling createOrder...');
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
  console.log(`  Encrypted in ${Date.now() - tEnc0} ms`);

  const createTx = await orders.write.createOrder([
    encrypted.encryptedValues[0],
    encrypted.encryptedValues[1],
    encrypted.encryptedValues[2],
    encrypted.encryptedValues[3],
    encrypted.inputProof,
  ]);
  await publicClient.waitForTransactionReceipt({ hash: createTx });
  console.log('  createOrder tx:', createTx);

  async function runCheckAndFinalize(priceUsd: bigint, label: string) {
    console.log(`\n${label} -> Setting oracle to $${priceUsd}...`);
    const setTx = await oracle.write.setPrice([priceUsd * SCALE]);
    await publicClient.waitForTransactionReceipt({ hash: setTx });

    const checkTx = await orders.write.checkOrder([1n]);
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

    const finTx = await orders.write.finalizeCheck([1n, checkId, triggered, pubDec.decryptionProof]);
    await publicClient.waitForTransactionReceipt({ hash: finTx });
    const orderState = await orders.read.orders([1n]);
    console.log(`  finalizeCheck tx: ${finTx} | OrderStatus=${orderState[5]} (1=OPEN, 2=SETTLED)`);
    return { triggered, decMs, status: orderState[5] };
  }

  // 5) Check #1 at $580 (should stay OPEN)
  const r1 = await runCheckAndFinalize(580n, '[5/7] Test Check #1 (Above Stop)');

  // 6) Check #2 at $540 (should SETTLE at $540 -> +$1,080 cUSDCMock)
  const r2 = await runCheckAndFinalize(540n, '[6/7] Test Check #2 (Below Stop)');

  // 7) User-decrypt final cUSDCMock balance
  console.log('\n[7/7] Decrypting final trader cUSDCMock balance...');
  const finalHandle = await readConfidentialBalanceOfContract(publicClient, OFFICIAL_CUSDC, user);
  const decFinal = await sdk.decryption.decryptValues([
    { encryptedValue: finalHandle, contractAddress: OFFICIAL_CUSDC },
  ]);
  const finalCusdc = BigInt(decFinal[finalHandle] as bigint);
  const delta = finalCusdc - initialCusdc;

  console.log('=== E2E SUMMARY ===');
  console.log('  Check #1 ($580): triggered =', r1.triggered, '| latency =', r1.decMs, 'ms');
  console.log('  Check #2 ($540): triggered =', r2.triggered, '| latency =', r2.decMs, 'ms');
  console.log('  cUSDCMock received:', Number(delta) / 1e6, '(expected: 1080)');
  console.log('  Saved deployment info to deployments/bscTestnet.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});