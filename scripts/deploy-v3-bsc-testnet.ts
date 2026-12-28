import fs from 'node:fs';
import path from 'node:path';
import { network } from 'hardhat';
import { parseAbi, type Address } from 'viem';
import { writeWrapContract } from '@zama-fhe/sdk/viem';

const SCALE = 1_000_000n;
// Verified live BSC Testnet Chainlink BNB/USD AggregatorV3 (8 decimals, description: "BNB / USD")
const CHAINLINK_BNB_USD_FEED: Address = '0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526';
const DEFAULT_MAX_STALE_AGE = 7_200n; // 2h safe upper bound (verified live age was ~1181s)
const OFFICIAL_CUSDC: Address = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const OFFICIAL_USDC: Address = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';

const ERC20_MOCK_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

interface PreviousDeployment {
  cBNB?: Address;
  cUSDC?: Address;
  USDC?: Address;
}

async function main(): Promise<void> {
  const deployPath = path.join(process.cwd(), 'deployments', 'bscTestnet.json');
  const prev: PreviousDeployment = fs.existsSync(deployPath)
    ? (JSON.parse(fs.readFileSync(deployPath, 'utf8')) as PreviousDeployment)
    : {};

  const feedAddress = (process.env.CHAINLINK_FEED_ADDRESS?.trim() ||
    CHAINLINK_BNB_USD_FEED) as Address;
  const maxStaleAge = process.env.CHAINLINK_MAX_STALE_AGE?.trim()
    ? BigInt(process.env.CHAINLINK_MAX_STALE_AGE.trim())
    : DEFAULT_MAX_STALE_AGE;
  const vaultUsdcAmount = process.env.VAULT_SEED_USDC?.trim()
    ? BigInt(process.env.VAULT_SEED_USDC.trim()) * SCALE
    : 50_000n * SCALE;

  const connection = await network.connect();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [walletClient] = await viem.getWalletClients();
  const deployer = walletClient.account.address;

  console.log('=== DEPLOYING HUNTPROOF v3 (ChainlinkPriceOracle + Stop-Limit + Cooldown) ===');
  console.log('Deployer:', deployer);
  console.log('Chainlink BNB/USD Feed:', feedAddress);
  console.log('Max Stale Age (s):', maxStaleAge.toString());

  // 1) Deploy ChainlinkPriceOracle adapter
  const oracle = await viem.deployContract('ChainlinkPriceOracle', [feedAddress, maxStaleAge]);
  const [normPrice, updatedAt, roundId] = await oracle.read.getPriceWithMetadata();
  console.log(
    `ChainlinkPriceOracle deployed: ${oracle.address} | price=$${(Number(normPrice) / 1e6).toFixed(2)} | round=${roundId.toString()} | updatedAt=${new Date(Number(updatedAt) * 1000).toISOString()}`,
  );

  // 2) Reuse existing cBNB / cUSDCMock unless FRESH_TOKENS=1
  const freshTokens = process.env.FRESH_TOKENS === '1';
  let cBnbAddress = !freshTokens ? prev.cBNB : undefined;
  const cUsdcAddress = prev.cUSDC ?? OFFICIAL_CUSDC;
  const usdcAddress = prev.USDC ?? OFFICIAL_USDC;

  if (!cBnbAddress) {
    const cBNB = await viem.deployContract('TestConfidentialToken', [
      'Confidential BNB (Test)',
      'cBNB',
      '',
    ]);
    cBnbAddress = cBNB.address;
    console.log('Deployed fresh TestConfidentialToken (cBNB):', cBnbAddress);
  } else {
    console.log('Reusing existing cBNB:', cBnbAddress);
  }

  // 3) Deploy ShieldedTriggerOrders v3
  const orders = await viem.deployContract('ShieldedTriggerOrders', [
    cBnbAddress,
    cUsdcAddress,
    oracle.address,
  ]);
  console.log('ShieldedTriggerOrders v3 deployed:', orders.address);

  // 4) Seed vault with official cUSDCMock
  if (vaultUsdcAmount > 0n) {
    const mintTx = await walletClient.writeContract({
      address: usdcAddress,
      abi: ERC20_MOCK_ABI,
      functionName: 'mint',
      args: [deployer, vaultUsdcAmount],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintTx });

    const approveTx = await walletClient.writeContract({
      address: usdcAddress,
      abi: ERC20_MOCK_ABI,
      functionName: 'approve',
      args: [cUsdcAddress, vaultUsdcAmount],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });

    const wrapTx = await writeWrapContract(walletClient, cUsdcAddress, orders.address, vaultUsdcAmount);
    await publicClient.waitForTransactionReceipt({ hash: wrapTx });
    console.log(
      `Vault funded with ${(vaultUsdcAmount / SCALE).toString()} cUSDCMock. Wrap tx: ${wrapTx}`,
    );
  }

  // 5) Authorize new orders contract as deployer's cBNB operator (30 days)
  const cBNBContract = await viem.getContractAt('TestConfidentialToken', cBnbAddress);
  const block = await publicClient.getBlock();
  const opTx = await cBNBContract.write.setOperator([
    orders.address,
    Number(block.timestamp) + 30 * 86_400,
  ]);
  await publicClient.waitForTransactionReceipt({ hash: opTx });
  console.log('Authorized ShieldedTriggerOrders v3 as deployer cBNB operator.');

  const out = {
    version: 'v3',
    chainId: 97,
    deployer,
    chainlinkFeed: feedAddress,
    maxStaleAgeSeconds: Number(maxStaleAge),
    oracle: oracle.address,
    cBNB: cBnbAddress,
    cUSDC: cUsdcAddress,
    USDC: usdcAddress,
    orders: orders.address,
    deployedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(deployPath), { recursive: true });
  fs.writeFileSync(deployPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log('Saved deployment manifest to deployments/bscTestnet.json');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
